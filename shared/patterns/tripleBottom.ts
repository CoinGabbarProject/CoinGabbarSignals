import type { Candle, Point, PatternResult } from './types.js';

/**
 * Textbook Triple Bottom: long prior trend -> 3 level bottoms with 2 level peaks -> close beyond the neckline.
 * Triple Top reuses this on a price-mirrored series.
 */
const LEAD_LOOK = 80;   // candles searched for the origin of the prior trend
const MIN_SCORE = 60;

type Pivot = Point & { high: boolean };

const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const fmt = (n: number) => {
  const s = String(Number(n.toPrecision(6)));
  return /e/i.test(s) ? n.toFixed(12).replace(/0+$/, '') : s;
};

export function atrSeries(c: Candle[]): number[] {
  let a = 0;
  return c.map((x, i) => {
    const pc = i ? c[i - 1]!.close : x.close;
    const tr = Math.max(x.high - x.low, Math.abs(x.high - pc), Math.abs(x.low - pc));
    a = i < 14 ? (a * i + tr) / (i + 1) : (a * 13 + tr) / 14;
    return a;
  });
}

export function swings(c: Candle[], atr: number[]): Pivot[] {
  const out: Pivot[] = [], k = 3;
  for (let i = k; i < c.length - k; i++) {
    let h = true, l = true;
    for (let j = 1; j <= k; j++) {
      if (!(c[i]!.high > c[i - j]!.high && c[i]!.high >= c[i + j]!.high)) h = false;
      if (!(c[i]!.low < c[i - j]!.low && c[i]!.low <= c[i + j]!.low)) l = false;
    }
    if (h === l) continue;
    const p: Pivot = { i, price: h ? c[i]!.high : c[i]!.low, high: h }, prev = out[out.length - 1];
    if (!prev) out.push(p);
    else if (prev.high === h) { if (h ? p.price > prev.price : p.price < prev.price) out[out.length - 1] = p; }
    else if (Math.abs(p.price - prev.price) >= 1.4 * atr[i]!) out.push(p);
  }
  return out;
}

export function breakoutCandle(c: Candle[], j: number): boolean {
  const x = c[j]!, range = x.high - x.low;
  if (range <= 0 || x.close <= x.open || (x.close - x.low) / range < 0.6) return false;
  const vols = c.slice(Math.max(0, j - 20), j).map(v => v.volume ?? 0);
  return j < 20 || !x.volume || vols.some(v => v <= 0) || x.volume >= avg(vols);
}

export function scanTriple(candles: Candle[], sign: 1 | -1): PatternResult[] {
  if (candles.length < 40) return [];
  if (candles.some(x => ![x.open, x.high, x.low, x.close].every(Number.isFinite) || x.high < x.low)) return [];
  const c = sign === 1 ? candles : candles.map(x => ({ open: -x.open, close: -x.close, high: -x.low, low: -x.high, volume: x.volume }));
  const last = c.length - 1, atr = atrSeries(c), A = atr[last]!;
  if (!(A > 0)) return [];
  const zz = swings(c, atr);
  let best: PatternResult | null = null, bestRank = -1;

  for (let k = 0; k + 4 < zz.length; k++) {
    const seg = zz.slice(k, k + 5) as [Pivot, Pivot, Pivot, Pivot, Pivot];
    const [l1, h1, l2, h2, l3] = seg;
    if (l1.high) continue;
    const span = l3.i - l1.i, gap1 = l2.i - l1.i, gap2 = l3.i - l2.i;
    if (span < 20 || span > 120 || gap1 < 6 || gap2 < 6 || gap1 / gap2 > 2.5 || gap2 / gap1 > 2.5) continue;

    const lows = [l1.price, l2.price, l3.price], base = avg(lows);
    const neck = Math.max(h1.price, h2.price), height = neck - base;
    if (height < 2.5 * A) continue;
    const spread = Math.max(...lows) - Math.min(...lows);
    const tol = Math.min(0.15 * height, 0.9 * atr[l3.i]!);
    if (spread > tol || Math.abs(h1.price - h2.price) > 0.2 * height) continue;   // level bottoms AND level peaks
    const floor = Math.min(...lows);
    if (c.slice(l1.i, l3.i + 1).some(x => x.low < floor - 0.1 * A)) continue;

    // prior trend: start of the long leg that leads into the first bottom
    let origin: Point | null = null;
    for (let j = Math.max(0, l1.i - LEAD_LOOK); j < l1.i; j++) {
      if (!origin || c[j]!.high > origin.price) origin = { i: j, price: c[j]!.high };
    }
    if (!origin || origin.price - neck < height || l1.i - origin.i < 8) continue;

    let brk = -1, dead = false, left = false;
    for (let j = l3.i + 1; j <= last; j++) {
      const x = c[j]!;
      if (x.close < floor - 0.1 * A) { dead = true; break; }
      if (x.close > neck + 0.25 * atr[j]! && breakoutCandle(c, j)) { brk = j; break; }
      if (x.high > base + 0.5 * height) left = true;
      else if (left && x.low < base + 0.15 * height) { dead = true; break; }        // back at the lows: now a range
    }
    if (dead) continue;
    const close = c[last]!.close;
    if (brk >= 0) {
      if (last - brk > 8 || close < neck - 0.5 * A || close > neck + height) continue;
    } else if (last - l3.i > Math.max(8, span / 2) || close > neck + 0.3 * A) continue;

    const proximity = brk >= 0 ? 1 - (last - brk) / 16 : clamp(1 - (neck - close) / height);
    const score = Math.round(100 * (0.4 * (1 - 0.6 * spread / tol) + 0.25 * clamp((origin.price - l1.price) / (3 * height))
      + 0.15 + 0.2 * proximity));
    const rank = (brk >= 0 ? 1000 : 0) + score;
    if (score < MIN_SCORE || rank < bestRank) continue;
    bestRank = rank;

    const real = (i: number, price: number): Point => ({ i, price: sign * price });
    const zig = [origin, ...seg].map(p => real(p.i, p.price));
    if (brk >= 0) zig.push(real(brk, c[brk]!.close));                               // final leg through the neckline
    best = {
      name: sign === 1 ? 'Triple Bottom' : 'Triple Top',
      bias: sign === 1 ? 'BULLISH' : 'BEARISH',
      status: brk >= 0 ? 'CONFIRMED' : 'FORMING',
      lines: [zig, [real(l1.i, base), real(l3.i, base)], [real(l1.i, neck), real(last, neck)]],
      touches: seg.map(p => real(p.i, p.price)),
      confirm: `Close ${sign === 1 ? 'above' : 'below'} ${fmt(sign * neck)}`,
      fail: `Close beyond invalidation ${fmt(sign * (floor - 0.1 * A))}`,
      score,
      anchor: brk >= 0 ? brk : l3.i,
    };
  }
  return best ? [best] : [];
}

/** Dedicated validator for Triple Bottom. */
export function detectTripleBottom(candles: Candle[]): PatternResult[] {
  return scanTriple(candles, 1);
}
