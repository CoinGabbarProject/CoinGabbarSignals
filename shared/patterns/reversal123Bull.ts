import { atrSeries, swings, breakoutCandle } from './tripleBottom.js';
import type { Candle, Point, PatternResult } from './types.js';

/**
 * 1-2-3 reversal: trend leg into point 1 (the extreme) -> point 2 -> point 3 (higher low) -> close beyond point 2.
 * The bearish version reuses this on a price-mirrored series.
 */
const LEAD_LOOK = 80;
const MIN_SCORE = 60;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const fmt = (n: number) => {
  const s = String(Number(n.toPrecision(6)));
  return /e/i.test(s) ? n.toFixed(12).replace(/0+$/, '') : s;
};

export function scan123(candles: Candle[], sign: 1 | -1): PatternResult[] {
  if (candles.length < 40) return [];
  if (candles.some(x => ![x.open, x.high, x.low, x.close].every(Number.isFinite) || x.high < x.low)) return [];
  const c = sign === 1 ? candles : candles.map(x => ({ open: -x.open, close: -x.close, high: -x.low, low: -x.high, volume: x.volume }));
  const last = c.length - 1, atr = atrSeries(c), A = atr[last]!;
  if (!(A > 0)) return [];
  const zz = swings(c, atr);
  let best: PatternResult | null = null, bestRank = -1;

  for (let k = 0; k + 2 < zz.length; k++) {
    const p1 = zz[k]!, p2 = zz[k + 1]!, p3 = zz[k + 2]!;
    if (p1.high) continue;
    const leg = p2.price - p1.price, retr = (p2.price - p3.price) / leg;
    if (leg < 3 * A || retr < 0.3 || retr > 0.8) continue;
    if (p2.i - p1.i < 3 || p3.i - p2.i < 3 || p3.i - p1.i > 100) continue;

    // point 1 must be the extreme of a real prior trend
    const from = Math.max(0, p1.i - LEAD_LOOK);
    if (c.slice(from, p1.i).some(x => x.low < p1.price)) continue;
    let origin: Point | null = null;
    for (let j = from; j < p1.i; j++) if (!origin || c[j]!.high > origin.price) origin = { i: j, price: c[j]!.high };
    if (!origin || p1.i - origin.i < 8 || origin.price - p1.price < Math.max(4 * A, 1.5 * leg)) continue;

    let brk = -1, dead = false;
    for (let j = p3.i + 1; j <= last; j++) {
      const x = c[j]!;
      if (x.close > p2.price + 0.25 * atr[j]! && breakoutCandle(c, j)) { brk = j; break; }
      if (x.low < p3.price - 0.1 * A) { dead = true; break; }                       // point 3 broke before confirmation
    }
    if (dead || c.slice(p1.i + 1).some(x => x.low < p1.price - 0.1 * A)) continue;
    const close = c[last]!.close;
    if (brk >= 0) {
      if (last - brk > 8 || close < p2.price - 0.5 * A || close > p2.price + leg) continue;
    } else if (last - p3.i > Math.max(10, 1.5 * (p3.i - p1.i)) || close > p2.price + 0.3 * A) continue;

    const proximity = brk >= 0 ? 1 - (last - brk) / 16 : clamp(1 - (p2.price - close) / leg);
    const score = Math.round(100 * (0.35 * clamp(1 - Math.abs(retr - 0.55) / 0.5)
      + 0.3 * clamp((origin.price - p1.price) / (3 * leg)) + 0.15 + 0.2 * proximity));
    const rank = (brk >= 0 ? 1000 : 0) + score + p3.i / c.length;
    if (score < MIN_SCORE || rank < bestRank) continue;
    bestRank = rank;

    const real = (i: number, price: number): Point => ({ i, price: sign * price });
    const zig = [origin, p1, p2, p3].map(p => real(p.i, p.price));
    if (brk >= 0) zig.push(real(last, close));                                      // reversal leg through point 2
    best = {
      name: sign === 1 ? '1-2-3 Bullish Reversal' : '1-2-3 Bearish Reversal',
      bias: sign === 1 ? 'BULLISH' : 'BEARISH',
      status: brk >= 0 ? 'CONFIRMED' : 'FORMING',
      lines: [zig, [real(p2.i, p2.price), real(last, p2.price)], [real(p3.i, p3.price), real(last, p3.price)]],
      touches: [p1, p2, p3].map(p => real(p.i, p.price)),
      confirm: `Close ${sign === 1 ? 'above' : 'below'} ${fmt(sign * p2.price)}`,
      fail: `Close beyond invalidation ${fmt(sign * (p1.price - 0.1 * A))}`,
      score,
      anchor: brk >= 0 ? brk : p3.i,
    };
  }
  return best ? [best] : [];
}

/** Dedicated validator for 1-2-3 Bullish Reversal. */
export function detectReversal123Bull(candles: Candle[]): PatternResult[] {
  return scan123(candles, 1);
}
