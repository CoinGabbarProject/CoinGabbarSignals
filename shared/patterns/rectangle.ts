import type { Candle, Point, PatternResult } from './types.js';

/**
 * Textbook Rectangle: prior trend -> flat resistance + support with multiple touches -> breakout WITH the trend.
 * Bearish rectangles are detected on a price-mirrored series.
 */
const MIN_BARS = 15, MAX_BARS = 120;   // consolidation length
const MIN_TOUCHES = 4;                 // total swing contacts (at least 2 per side)
const POLE_LOOK = 40;                  // candles searched for the start of the prior trend
const MIN_SCORE = 55;

type Pivot = Point & { high: boolean };
type Found = { result: PatternResult; rank: number };

const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const fmt = (n: number) => {
  const s = String(Number(n.toPrecision(6)));
  return /e/i.test(s) ? n.toFixed(12).replace(/0+$/, '') : s;
};

function atrSeries(c: Candle[]): number[] {
  let a = 0;
  return c.map((x, i) => {
    const pc = i ? c[i - 1]!.close : x.close;
    const tr = Math.max(x.high - x.low, Math.abs(x.high - pc), Math.abs(x.low - pc));
    a = i < 14 ? (a * i + tr) / (i + 1) : (a * 13 + tr) / 14;
    return a;
  });
}

/** Alternating swing highs / lows, each swing at least 1.4 ATR. */
function swings(c: Candle[], atr: number[]): Pivot[] {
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

function breakoutCandle(c: Candle[], j: number): boolean {
  const x = c[j]!, range = x.high - x.low;
  if (range <= 0 || x.close <= x.open || (x.close - x.low) / range < 0.6) return false;
  const vols = c.slice(Math.max(0, j - 20), j).map(v => v.volume ?? 0);
  return j < 20 || !x.volume || vols.some(v => v <= 0) || x.volume >= avg(vols);
}

function scan(c: Candle[], sign: 1 | -1): Found | null {
  const last = c.length - 1, atr = atrSeries(c), A = atr[last]!;
  if (!(A > 0)) return null;
  const zz = swings(c, atr);
  let best: Found | null = null;

  for (let s = 0; s < zz.length; s++) {
    const first = zz[s]!;
    if (!first.high || last - first.i > MAX_BARS + 30) continue;   // box starts at the top of the prior trend

    let pole: Point = { i: first.i, price: first.price };
    for (let j = Math.max(0, first.i - POLE_LOOK); j < first.i; j++) {
      if (c[j]!.low < pole.price) pole = { i: j, price: c[j]!.low };
    }
    let path = 0;
    for (let j = pole.i + 1; j <= first.i; j++) path += Math.abs(c[j]!.close - c[j - 1]!.close);
    const efficiency = path > 0 ? (c[first.i]!.close - c[pole.i]!.close) / path : 0;
    if (first.i - pole.i < 3 || efficiency < 0.35) continue;

    for (let e = s + MIN_TOUCHES - 1; e < zz.length; e++) {
      const seg = zz.slice(s, e + 1), end = seg[seg.length - 1]!.i, bars = end - first.i;
      if (bars < MIN_BARS || bars > MAX_BARS) continue;
      const highs = seg.filter(p => p.high).map(p => p.price), lows = seg.filter(p => !p.high).map(p => p.price);
      if (highs.length < 2 || lows.length < 2) continue;
      const res = avg(highs), sup = avg(lows), height = res - sup;
      const Aw = avg(atr.slice(first.i, end + 1));
      if (height < 2.5 * Aw) continue;

      const tol = Math.min(0.18 * height, 0.9 * Aw);
      const error = Math.max(...highs.map(p => Math.abs(p - res)), ...lows.map(p => Math.abs(p - sup)));
      if (error > tol) continue;                                         // both lines must be flat
      const move = res - pole.price;
      if (move < Math.max(1.3 * height, 4 * Aw)) continue;               // real prior trend

      let inside = true;
      for (let j = first.i; j <= end && inside; j++) {
        const x = c[j]!;
        inside = x.close <= res + 0.4 * Aw && x.close >= sup - 0.4 * Aw && x.high <= res + Aw && x.low >= sup - Aw;
      }
      if (!inside) continue;

      let brk = -1, dead = false;
      for (let j = end + 1; j <= last; j++) {
        if (c[j]!.close < sup - 0.25 * atr[j]!) { dead = true; break; }  // broke against the trend
        if (c[j]!.close > res + 0.25 * atr[j]! && breakoutCandle(c, j)) { brk = j; break; }
      }
      if (dead) continue;
      const close = c[last]!.close;
      if (brk >= 0) {
        if (last - brk > 8 || close < res - 0.5 * A || close > res + height) continue;   // stale, failed or done
      } else if (last - end > 30 || close > res + 0.3 * A || close < sup - 0.3 * A) continue;

      const proximity = brk >= 0 ? 1 - (last - brk) / 16 : clamp(1 - (res - close) / height);
      const score = Math.round(100 * (0.4 * (1 - 0.5 * error / tol) + 0.2 * clamp(move / (2 * height))
        + 0.2 * clamp((seg.length - 2) / 3) + 0.2 * proximity));
      const rank = (brk >= 0 ? 1000 : 0) + score + seg.length;
      if (score < MIN_SCORE || (best && rank <= best.rank)) continue;

      const real = (i: number, price: number): Point => ({ i, price: sign * price });
      const zig = [pole, ...seg].map(p => real(p.i, p.price));
      if (brk >= 0) zig.push(real(last, close));                         // breakout leg
      best = {
        rank,
        result: {
          name: 'Rectangle / Trading Range',
          bias: sign === 1 ? 'BULLISH' : 'BEARISH',
          status: brk >= 0 ? 'CONFIRMED' : 'FORMING',
          lines: [[real(first.i, res), real(last, res)], [real(first.i, sup), real(last, sup)], zig],
          touches: seg.map(p => real(p.i, p.price)),
          confirm: `Close ${sign === 1 ? 'above' : 'below'} ${fmt(sign * res)}`,
          fail: `Close beyond invalidation ${fmt(sign * sup)}`,
          score,
          anchor: brk >= 0 ? brk : end,
        },
      };
    }
  }
  return best;
}

/** Dedicated validator for Rectangle / Trading Range. */
export function detectRectangle(candles: Candle[]): PatternResult[] {
  if (candles.length < 40) return [];
  if (candles.some(x => ![x.open, x.high, x.low, x.close].every(Number.isFinite) || x.high < x.low)) return [];
  const mirrored = candles.map(x => ({ open: -x.open, close: -x.close, high: -x.low, low: -x.high, volume: x.volume }));
  const found = [scan(candles, 1), scan(mirrored, -1)].filter((f): f is Found => f !== null);
  found.sort((a, b) => b.rank - a.rank);
  return found[0] ? [found[0].result] : [];
}
