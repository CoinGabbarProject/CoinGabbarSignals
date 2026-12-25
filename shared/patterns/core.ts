/**
 * Strict chart-pattern engine (v2).
 *
 * What changed vs v1 (which flagged almost anything):
 *  - Pivots come from an ATR zig-zag (alternating H/L swings of at least 1.4 ATR), not raw 3-bar fractals.
 *  - Reversal patterns need a real prior trend, time symmetry and level tolerance relative to pattern height.
 *  - Trend-line patterns need 5+ pivot contacts, tight line fit, price contained between the lines and a
 *    projected apex still ahead of price.
 *  - Flags/pennants need a straight, impulsive pole and a shallow counter-trend consolidation.
 *  - Cup/rounding shapes are checked with a parabola fit (R^2, vertex position, time spent near the base).
 *  - Breakout = candle CLOSE beyond the level by `breakoutAtr` ATR; stale, failed, invalidated or
 *    "target already reached" setups are dropped.
 *  - Every detection gets a 0-100 quality score; only score >= minScore (default 60) is returned.
 * Bearish patterns reuse the bullish detectors on a price-mirrored series, so both sides are identical.
 */
import type { Candle, Point, PatternResult, PatternKind, Rule } from './types.js';

type Pv = Point & { type: 'H' | 'L' };
type Line = { m: number; b: number; r2: number; maxErr: number; at: (i: number) => number };
type Bias = PatternResult['bias'];

/** Geometry found by a detector, expressed in "bullish space" (bearish patterns are mirrored first). */
type Raw = {
  points: Point[]; lines: Point[][];
  edgeAt: (i: number) => number;   // breakout level
  fail: number;                    // invalidation level
  start: number; done: number;     // first / last structural candle
  height: number;                  // pattern height (measured-move size)
  reach: number;                   // how far below edge price may sit while still "forming"
  fit: number; prior: number; touches: number; // 0..1, 0..1, count
};
type Res = { status: PatternResult['status']; brk: number };

type Ctx = {
  c: Candle[]; atr: number[]; A: number; last: number;
  zz: Pv[]; fr: Pv[]; fr2: Pv[]; rule: Rule; brkAtr: number; minH: number; maxBars: number; hasVol: boolean;
};

const MIN_BARS = 40;
const SWING_ATR = 1.4;        // minimum zig-zag swing
const MAX_BREAK_AGE = 8;      // a breakout older than this many candles is stale
const MAX_IDLE = 30;          // forming setups must have a structural point this recent
const MAX_PCT_TOL = 0.03;     // hard cap on "equal level" tolerance (3% of price)
const DEFAULT_MIN_SCORE = 60;
const MIN_PROMINENCE = 0.18;  // pattern height must be >= 18% of the last-150-bar range
/** Weak / generic formations are down-weighted so a specific structure wins when both fit. */
const PENALTY: Partial<Record<PatternKind, number>> = {
  'three-rising-valleys': 12, 'three-falling-peaks': 12, '123-bull': 4, '123-bear': 4, 'v-bottom': 3, 'v-top': 3,
};

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const fmt = (n: number) => {
  const s = String(Number(n.toPrecision(6)));
  return /e/i.test(s) ? n.toFixed(12).replace(/0+$/, '') : s;
};

/* ------------------------------------------------------------------ primitives */

function atrSeries(c: Candle[], period = 14): number[] {
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i < c.length; i++) {
    const x = c[i]!, pc = i ? c[i - 1]!.close : x.close;
    const tr = Math.max(x.high - x.low, Math.abs(x.high - pc), Math.abs(x.low - pc));
    acc = i < period ? (acc * i + tr) / (i + 1) : (acc * (period - 1) + tr) / period;
    out.push(acc);
  }
  return out;
}

function fit(pts: Point[]): Line {
  const mx = avg(pts.map(p => p.i)), my = avg(pts.map(p => p.price));
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sxx += (p.i - mx) ** 2; sxy += (p.i - mx) * (p.price - my); syy += (p.price - my) ** 2; }
  const m = sxx ? sxy / sxx : 0, b = my - m * mx;
  let ssr = 0, maxErr = 0;
  for (const p of pts) { const e = p.price - (m * p.i + b); ssr += e * e; maxErr = Math.max(maxErr, Math.abs(e)); }
  return { m, b, r2: syy > 0 ? 1 - ssr / syy : 1, maxErr, at: (i: number) => m * i + b };
}

/** Quadratic least squares on x in [0,1]. Returns coefficients and R^2. */
function parabola(y: number[]): { a: number; b: number; c: number; r2: number } | null {
  const n = y.length; if (n < 8) return null;
  const xs = y.map((_, i) => i / (n - 1));
  let s0 = n, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!, v = y[i]!, x2 = x * x;
    s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; t0 += v; t1 += x * v; t2 += x2 * v;
  }
  // Solve [[s4 s3 s2][s3 s2 s1][s2 s1 s0]] [a b c]^T = [t2 t1 t0]^T (Cramer's rule)
  const M = [[s4, s3, s2], [s3, s2, s1], [s2, s1, s0]], R = [t2, t1, t0];
  const det = (m: number[][]) =>
    m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) -
    m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) +
    m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  const D = det(M); if (Math.abs(D) < 1e-12) return null;
  const col = (k: number) => det(M.map((row, r) => row.map((v, cIdx) => (cIdx === k ? R[r]! : v))));
  const a = col(0) / D, b = col(1) / D, c = col(2) / D;
  const mean = t0 / n; let ssr = 0, sst = 0;
  for (let i = 0; i < n; i++) { const x = xs[i]!, e = y[i]! - (a * x * x + b * x + c); ssr += e * e; sst += (y[i]! - mean) ** 2; }
  return { a, b, c, r2: sst > 0 ? 1 - ssr / sst : 0 };
}

function fractals(c: Candle[], k: number): Pv[] {
  const out: Pv[] = [];
  for (let i = k; i < c.length - k; i++) {
    const x = c[i]!; let h = true, l = true;
    for (let j = 1; j <= k; j++) {
      const a = c[i - j]!, b = c[i + j]!;
      if (!(x.high > a.high && x.high >= b.high)) h = false;
      if (!(x.low < a.low && x.low <= b.low)) l = false;
    }
    if (h && !l) out.push({ i, price: x.high, type: 'H' });
    else if (l && !h) out.push({ i, price: x.low, type: 'L' });
  }
  return out;
}

function zigzag(fr: Pv[], atr: number[], minSwing: number): Pv[] {
  const out: Pv[] = [];
  for (const p of fr) {
    const prev = out[out.length - 1];
    if (!prev) { out.push(p); continue; }
    if (prev.type === p.type) {
      if ((p.type === 'H' && p.price > prev.price) || (p.type === 'L' && p.price < prev.price)) out[out.length - 1] = p;
      continue;
    }
    if (Math.abs(p.price - prev.price) >= minSwing * atr[p.i]!) out.push(p);
  }
  return out;
}

const mirror = (c: Candle[]): Candle[] =>
  c.map(x => ({ open: -x.open, close: -x.close, high: -x.low, low: -x.high, volume: x.volume }));

function makeCtx(c: Candle[], rule: Rule): Ctx | null {
  const n = c.length;
  if (n < MIN_BARS) return null;
  for (const x of c) {
    if (![x.open, x.high, x.low, x.close].every(Number.isFinite) || x.high < x.low) return null;
  }
  const atr = atrSeries(c), A = atr[n - 1]!;
  if (!(A > 0)) return null;
  const fr = fractals(c, 3), fr2 = fractals(c, 2);
  return {
    c, atr, A, last: n - 1, fr, fr2, zz: zigzag(fr, atr, SWING_ATR), rule,
    brkAtr: Math.max(rule.breakoutAtr ?? 0, 0.25), minH: (rule.minHeightAtr ?? 2.5) * A,
    maxBars: Math.min(rule.maxBars ?? 120, 160),
    hasVol: c.every(x => Number.isFinite(x.volume) && (x.volume ?? 0) > 0),
  };
}

/** Rise (bull space: fall) leading into `idx`: highest high in the 40 bars before idx minus price at idx. */
const priorDrop = (x: Ctx, idx: number, price: number, look = 40) => {
  let hi = -Infinity;
  for (let j = Math.max(0, idx - look); j < idx; j++) hi = Math.max(hi, x.c[j]!.high);
  return Number.isFinite(hi) ? Math.max(0, hi - price) : 0;
};

function volumeFactor(x: Ctx, brk: number): number {
  if (!x.hasVol || brk < 21) return 0.5;
  let s = 0; for (let j = brk - 20; j < brk; j++) s += x.c[j]!.volume!;
  const r = x.c[brk]!.volume! / (s / 20);
  return r >= 1.5 ? 1 : r >= 1.1 ? 0.75 : r >= 0.8 ? 0.45 : 0.2;
}

function scoreOf(x: Ctx, r: Raw, res: Res, dist: number): number {
  const durF = clamp01((x.last - r.start) / 40);
  const touchF = clamp01((r.touches - 1) / 4);
  const volF = res.brk >= 0 ? volumeFactor(x, res.brk) : 0.5;
  const proxF = res.brk >= 0 ? 1 - 0.5 * ((x.last - res.brk) / MAX_BREAK_AGE) : clamp01(1 - dist / Math.max(r.reach, 1e-9));
  return Math.round(100 * (0.40 * clamp01(r.fit) + 0.15 * clamp01(r.prior) + 0.12 * touchF + 0.08 * durF + 0.10 * volF + 0.15 * proxF));
}

/** If volume data exists, a breakout candle needs at least average volume (20-bar). Missing volume = no gate. */
const volumeOk = (c: Candle[], j: number) => {
  if (j < 21) return true;
  let s = 0;
  for (let k = j - 20; k < j; k++) { const v = c[k]!.volume; if (!(Number.isFinite(v) && (v ?? 0) > 0)) return true; s += v!; }
  const v = c[j]!.volume; if (!(Number.isFinite(v) && (v ?? 0) > 0)) return true;
  return v! >= s / 20;
};

/** Decisive breakout candle: closes beyond the level, in the direction of the break, in the outer 40% of its range. */
const strongBreak = (c: Candle[], j: number, dir: 1 | -1) => {
  const x = c[j]!, rg = x.high - x.low; if (rg <= 0) return false;
  if (!volumeOk(c, j)) return false;
  return dir === 1 ? x.close > x.open && (x.close - x.low) / rg >= 0.6 : x.close < x.open && (x.high - x.close) / rg >= 0.6;
};

/* ------------------------------------------------------------------ status resolution */

/** Point/level style patterns: breakout above edge, invalidation below fail. */
function resolveLevel(x: Ctx, r: Raw): { res: Res; dist: number } | null {
  const { c, last, A } = x;
  let brk = -1;
  for (let j = r.done + 1; j <= last; j++) {
    const cl = c[j]!.close;
    if (cl < r.fail) return null;
    if (brk < 0 && cl > r.edgeAt(j) + x.brkAtr * x.atr[j]! && strongBreak(c, j, 1)) brk = j;
  }
  const cl = c[last]!.close, edge = r.edgeAt(last);
  if (brk >= 0) {
    if (last - brk > MAX_BREAK_AGE) return null;     // stale breakout
    if (cl < edge - 0.5 * A) return null;             // failed / faked breakout
    if (cl > edge + r.height) return null;            // measured move already done
    return { res: { status: 'CONFIRMED', brk }, dist: 0 };
  }
  if (last - r.done > MAX_IDLE) return null;
  const dist = Math.max(0, edge - cl);
  if (dist > r.reach) return null;
  return { res: { status: 'FORMING', brk: -1 }, dist };
}

/* ------------------------------------------------------------------ bullish point/level detectors */

const tolFor = (x: Ctx, at: number, height: number, price: number) =>
  Math.min(0.15 * height, 0.9 * x.atr[at]!, MAX_PCT_TOL * Math.abs(price));

/** Horizontal segment (used for support / resistance / neckline drawings). */
const hline = (from: number, to: number, price: number): Point[] => [{ i: from, price }, { i: to, price }];

/** Swing high that started the move into `first` (the prior trend leg), or undefined when there is none. */
const leadIn = (zz: Pv[], first: Pv, above: number): Point | undefined => {
  const k = zz.indexOf(first), pv = k > 0 ? zz[k - 1] : undefined;
  return pv && pv.type === 'H' && pv.price > above ? { i: pv.i, price: pv.price } : undefined;
};

const holdsLow = (x: Ctx, from: number, to: number, floor: number) => {
  for (let j = from; j <= to; j++) if (x.c[j]!.low < floor - 0.1 * x.atr[j]!) return false;
  return true;
};

function doubleBottom(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz } = x;
  for (let k = 0; k + 2 < zz.length; k++) {
    const a = zz[k]!, p = zz[k + 1]!, b = zz[k + 2]!;
    if (a.type !== 'L' || p.type !== 'H' || b.type !== 'L') continue;
    const span = b.i - a.i; if (span < 12 || span > x.maxBars) continue;
    const base = (a.price + b.price) / 2, height = p.price - base;
    if (height < Math.max(x.minH, 3 * x.A)) continue;
    if (Math.abs(a.price - b.price) > tolFor(x, b.i, height, base)) continue;
    const l = p.i - a.i, rgt = b.i - p.i; if (l < 4 || rgt < 4 || l / rgt > 3 || rgt / l > 3) continue;
    if (!holdsLow(x, a.i, b.i, Math.min(a.price, b.price))) continue;
    const drop = priorDrop(x, a.i, a.price); if (drop < Math.max(4 * x.A, height)) continue;
    const tol = tolFor(x, b.i, height, base);
    const lead = leadIn(zz, a, p.price);
    out.push({
      // W outline (with the prior down-leg), dashed support through both bottoms, dashed neckline through the middle peak
      points: [a, p, b],
      lines: [lead ? [lead, a, p, b] : [a, p, b], hline(a.i, Math.min(x.last, b.i + 6), base), hline(a.i, x.last, p.price)],
      edgeAt: () => p.price, fail: Math.min(a.price, b.price) - 0.1 * x.A, start: a.i, done: b.i, height, reach: 0.55 * height,
      fit: 1 - Math.abs(a.price - b.price) / Math.max(tol, 1e-9) * 0.6, prior: drop / (1.5 * height), touches: 3,
    });
  }
  return out;
}

function tripleBottom(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz } = x;
  for (let k = 0; k + 4 < zz.length; k++) {
    const [l1, h1, l2, h2, l3] = [zz[k]!, zz[k + 1]!, zz[k + 2]!, zz[k + 3]!, zz[k + 4]!];
    if (l1.type !== 'L' || h1.type !== 'H' || l2.type !== 'L' || h2.type !== 'H' || l3.type !== 'L') continue;
    const span = l3.i - l1.i; if (span < 20 || span > x.maxBars) continue;
    if (l2.i - l1.i < 6 || l3.i - l2.i < 6) continue;
    const lows = [l1.price, l2.price, l3.price], base = avg(lows), neck = Math.max(h1.price, h2.price), height = neck - base;
    if (height < x.minH) continue;
    const tol = tolFor(x, l3.i, height, base);
    if (Math.max(...lows) - Math.min(...lows) > tol) continue;
    if (Math.abs(h1.price - h2.price) > 0.35 * height) continue;
    if (!holdsLow(x, l1.i, l3.i, Math.min(...lows))) continue;
    const drop = priorDrop(x, l1.i, l1.price); if (drop < Math.max(4 * x.A, height)) continue;
    const lead = leadIn(zz, l1, Math.max(h1.price, h2.price));
    out.push({
      // zig-zag with the prior down-leg, dashed support through the 3 bottoms, dashed neckline through the highest middle peak
      points: [l1, h1, l2, h2, l3],
      lines: [lead ? [lead, l1, h1, l2, h2, l3] : [l1, h1, l2, h2, l3], hline(l1.i, Math.min(x.last, l3.i + 6), base), hline(l1.i, x.last, neck)],
      edgeAt: () => neck, fail: Math.min(...lows) - 0.1 * x.A, start: l1.i, done: l3.i, height, reach: 0.55 * height,
      fit: 1 - (Math.max(...lows) - Math.min(...lows)) / Math.max(tol, 1e-9) * 0.6, prior: drop / (1.5 * height), touches: 5,
    });
  }
  return out;
}

function inverseHeadShoulders(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz } = x;
  for (let k = 0; k + 4 < zz.length; k++) {
    const [ls, h1, hd, h2, rs] = [zz[k]!, zz[k + 1]!, zz[k + 2]!, zz[k + 3]!, zz[k + 4]!];
    if (ls.type !== 'L' || h1.type !== 'H' || hd.type !== 'L' || h2.type !== 'H' || rs.type !== 'L') continue;
    const span = rs.i - ls.i; if (span < 20 || span > x.maxBars) continue;
    const a = hd.i - ls.i, b = rs.i - hd.i; if (a < 6 || b < 6 || a / b > 2 || b / a > 2) continue;
    const neckAt = (i: number) => h1.price + (h2.price - h1.price) * (i - h1.i) / (h2.i - h1.i);
    const neckHead = neckAt(hd.i), height = neckHead - hd.price;
    if (height < Math.max(3.5 * x.A, x.minH)) continue;
    const shoulderLow = Math.min(ls.price, rs.price);
    if (shoulderLow - hd.price < 0.3 * height) continue;                 // head must be clearly deeper
    if (Math.abs(ls.price - rs.price) > 0.25 * height) continue;          // shoulders roughly level
    if (Math.abs(h1.price - h2.price) > 0.3 * height) continue;           // neckline not too steep
    if (!holdsLow(x, hd.i, rs.i, hd.price)) continue;
    const drop = priorDrop(x, ls.i, ls.price); if (drop < Math.max(4 * x.A, height)) continue;
    const shDiff = Math.abs(ls.price - rs.price) / (0.25 * height), tSym = Math.min(a / b, b / a);
    out.push({
      points: [ls, h1, hd, h2, rs], lines: [[ls, hd, rs], [{ i: h1.i, price: h1.price }, { i: x.last, price: neckAt(x.last) }]],
      edgeAt: neckAt, fail: hd.price - 0.1 * x.A, start: ls.i, done: rs.i, height, reach: 0.55 * height,
      fit: 0.6 * (1 - shDiff) + 0.4 * tSym, prior: drop / (1.5 * height), touches: 5,
    });
  }
  return out;
}

function cupHandle(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz, c, last } = x;
  const hs = zz.filter(p => p.type === 'H');
  for (let li = 0; li < hs.length; li++) for (let ri = li + 1; ri < hs.length; ri++) {
    const L = hs[li]!, R = hs[ri]!, len = R.i - L.i;
    if (len < 25 || len > x.maxBars) continue;
    if (last - R.i < 3 || last - R.i > Math.max(35, len * 0.5)) continue;
    let bottom = Infinity, bi = -1, ceil = -Infinity;
    for (let j = L.i; j <= R.i; j++) { if (c[j]!.low < bottom) { bottom = c[j]!.low; bi = j; } ceil = Math.max(ceil, c[j]!.high); }
    if (ceil > Math.max(L.price, R.price) + 0.3 * x.A) continue;           // rims must be the cup's highs
    const rim = (L.price + R.price) / 2, depth = rim - bottom;
    if (depth < Math.max(3 * x.A, x.minH) || depth / rim > 0.5) continue;
    if (Math.abs(L.price - R.price) > 0.25 * depth) continue;
    const frac = (bi - L.i) / len; if (frac < 0.25 || frac > 0.75) continue;
    const q = parabola(c.slice(L.i, R.i + 1).map(v => v.close)); if (!q || q.a <= 0) continue;
    const xv = -q.b / (2 * q.a); if (xv < 0.2 || xv > 0.8 || q.r2 < 0.85) continue;   // U-shaped, centred, smooth
    let near = 0; for (let j = L.i; j <= R.i; j++) if (c[j]!.low <= bottom + depth / 3) near++;
    if (near / (len + 1) < 0.35) continue;                                    // time spent at the base (not a V)
    const edge = Math.max(L.price, R.price);
    let brk = -1; for (let j = R.i + 1; j <= last; j++) if (c[j]!.close > edge + x.brkAtr * x.atr[j]! && strongBreak(c, j, 1)) { brk = j; break; }
    const hEnd = brk >= 0 ? brk - 1 : last, hLen = hEnd - R.i;
    if (hLen < 3 || hLen > Math.max(10, len / 3)) continue;
    let hLow = Infinity, hLowI = R.i; for (let j = R.i + 1; j <= hEnd; j++) if (c[j]!.low < hLow) { hLow = c[j]!.low; hLowI = j; }
    const retr = (R.price - hLow) / depth;
    if (retr < 0.1 || retr > 0.34 || hLow < bottom + 0.5 * depth) continue;  // shallow handle in upper half
    const p1 = { i: L.i, price: L.price }, p2 = { i: bi, price: bottom }, p3 = { i: R.i, price: R.price }, p4 = { i: hLowI, price: hLow };
    out.push({
      points: [p1, p2, p3, p4], lines: [[p1, p2, p3], [p3, p4], [{ i: L.i, price: edge }, { i: last, price: edge }]],
      edgeAt: () => edge, fail: hLow - 0.1 * x.A, start: L.i, done: Math.max(R.i, hLowI), height: depth, reach: 0.3 * depth,
      fit: 0.5 * q.r2 + 0.5 * (1 - Math.abs(L.price - R.price) / (0.25 * depth)), prior: priorDrop(x, L.i, L.price) > 0 ? 0.6 : 0.3, touches: 4,
    });
  }
  return out;
}

function roundingBottom(x: Ctx): Raw[] {
  const out: Raw[] = [], { c, last } = x;
  for (const len of [45, 60, 80, 100, 130]) for (let e = last; e >= last - 8; e -= 2) {
    const s = e - len + 1; if (s < 0 || len > x.maxBars + 10) continue;
    const seg = c.slice(s, e + 1), q = parabola(seg.map(v => v.close));
    if (!q || q.a <= 0 || q.r2 < 0.8) continue;
    const xv = -q.b / (2 * q.a); if (xv < 0.3 || xv > 0.7) continue;
    const edgeN = Math.max(6, Math.floor(len * 0.12));
    const leftHi = Math.max(...seg.slice(0, edgeN).map(v => v.high)), leftAvg = avg(seg.slice(0, edgeN).map(v => v.close));
    const rightAvg = avg(seg.slice(-edgeN).map(v => v.close));
    let bottom = Infinity, bi = 0; seg.forEach((v, j) => { if (v.low < bottom) { bottom = v.low; bi = j; } });
    const depth = Math.min(leftAvg, rightAvg) - bottom;
    if (depth < Math.max(3 * x.A, x.minH)) continue;
    if (Math.abs(leftAvg - rightAvg) > 0.35 * depth) continue;
    let near = 0; for (const v of seg) if (v.low <= bottom + depth / 3) near++;
    if (near / len < 0.42) continue;                                          // parabola ≈ 58% of width, V ≈ 33%
    const edge = leftHi;
    if (edge - Math.max(leftAvg, rightAvg) > 0.6 * depth) continue;
    const p1 = { i: s, price: leftHi }, p2 = { i: s + bi, price: bottom }, p3 = { i: e, price: seg[seg.length - 1]!.high };
    out.push({
      points: [p1, p2, p3], lines: [[p1, p2, p3], [{ i: s, price: edge }, { i: last, price: edge }]],
      edgeAt: () => edge, fail: bottom - 0.1 * x.A, start: s, done: e, height: edge - bottom, reach: 0.4 * depth,
      fit: q.r2, prior: priorDrop(x, s, c[s]!.close) > 1.5 * x.A ? 0.8 : 0.4, touches: 3,
    });
  }
  return out;
}

function vBottom(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz, c, last } = x;
  for (let k = 1; k < zz.length; k++) {
    const lo = zz[k]!, hi = zz[k - 1]!; if (lo.type !== 'L' || hi.type !== 'H') continue;
    const drop = hi.price - lo.price, dl = lo.i - hi.i;
    if (drop < Math.max(5 * x.A, x.minH) || dl > 18 || dl < 3) continue;
    let top = -Infinity, ti = lo.i; for (let j = lo.i + 1; j <= Math.min(last, lo.i + 22); j++) if (c[j]!.high > top) { top = c[j]!.high; ti = j; }
    const rise = top - lo.price, dr = ti - lo.i;
    if (dr < 3 || dr > 24 || rise < 0.7 * drop) continue;
    if (dl / dr > 2.5 || dr / dl > 2.5) continue;
    let base = 0; for (let j = hi.i; j <= ti; j++) if (c[j]!.low <= lo.price + 0.08 * drop) base++;
    if (base > 5) continue;                                                // must not sit sideways at the low
    if (!holdsLow(x, lo.i, last, lo.price)) continue;
    const eff = Math.abs(c[lo.i]!.close - c[hi.i]!.close) / Math.max(1e-9, sumAbsDiff(c, hi.i, lo.i));
    const p3 = { i: ti, price: top };
    out.push({
      points: [hi, lo, p3], lines: [[hi, lo, p3], [{ i: hi.i, price: hi.price }, { i: last, price: hi.price }]],
      edgeAt: () => hi.price, fail: lo.price - 0.1 * x.A, start: hi.i, done: ti, height: drop, reach: 0.4 * drop,
      fit: 0.5 * clamp01(eff) + 0.5 * Math.min(dl / dr, dr / dl), prior: 0.6, touches: 3,
    });
  }
  return out;
}

function sumAbsDiff(c: Candle[], a: number, b: number) {
  let s = 0; for (let j = a + 1; j <= b; j++) s += Math.abs(c[j]!.close - c[j - 1]!.close); return s;
}

function reversal123(x: Ctx): Raw[] {
  const out: Raw[] = [], { zz } = x;
  for (let k = 1; k + 2 < zz.length; k++) {
    const p1 = zz[k]!, p2 = zz[k + 1]!, p3 = zz[k + 2]!;
    if (p1.type !== 'L' || p2.type !== 'H' || p3.type !== 'L') continue;
    const prevH = zz[k - 1]!; if (prevH.type !== 'H') continue;
    const leg = p2.price - p1.price, retr = (p2.price - p3.price) / leg;
    if (leg < Math.max(3.5 * x.A, x.minH) || retr < 0.382 || retr > 0.7) continue;
    if (Math.abs(p2.price - p1.price) / Math.max(1e-9, sumAbsDiff(x.c, p1.i, p2.i)) < 0.45) continue;   // impulsive 1-2 leg
    if (p3.i - p2.i > 1.5 * (p2.i - p1.i)) continue;   // point 3 is a higher low
    if (p3.price <= p1.price + 0.1 * x.A) continue;
    if (p2.price <= prevH.price) continue;                                              // leg 1-2 must break the last lower high
    if (p2.i - p1.i < 3 || p3.i - p2.i < 3) continue;
    const drop = priorDrop(x, p1.i, p1.price); if (drop < Math.max(4 * x.A, leg)) continue;
    if (!holdsLow(x, p1.i, x.last, p1.price)) continue;
    out.push({
      points: [p1, p2, p3], lines: [[p1, p2, p3], [{ i: p2.i, price: p2.price }, { i: x.last, price: p2.price }]],
      edgeAt: () => p2.price, fail: p1.price - 0.1 * x.A, start: prevH.i, done: p3.i, height: leg, reach: 0.5 * leg,
      fit: 1 - Math.abs(retr - 0.5) / 0.3, prior: drop / (2 * leg), touches: 3,
    });
  }
  return out;
}

function threeRisingValleys(x: Ctx): Raw[] {
  // Rules (mirror of the textbook picture): 3 valleys each higher than the last, 2 peaks on ONE flat resistance,
  // breakout = close above that resistance, stop = below the 3rd (last) valley.
  const out: Raw[] = [], { zz } = x;
  for (let k = 0; k + 4 < zz.length; k++) {
    const [l1, h1, l2, h2, l3] = [zz[k]!, zz[k + 1]!, zz[k + 2]!, zz[k + 3]!, zz[k + 4]!];
    if (l1.type !== 'L' || h1.type !== 'H' || l2.type !== 'L' || h2.type !== 'H' || l3.type !== 'L') continue;
    if (l3.i - l1.i < 24 || l3.i - l1.i > x.maxBars || l2.i - l1.i < 6 || l3.i - l2.i < 6) continue;
    const r1 = l2.price - l1.price, r2 = l3.price - l2.price;
    if (r1 < 0.6 * x.A || r2 < 0.6 * x.A) continue;                                         // valleys must really rise
    const ratio = r1 / r2; if (ratio < 0.4 || ratio > 2.5) continue;                       // evenly rising
    const edge = Math.max(h1.price, h2.price), height = edge - l1.price;
    if (height < x.minH) continue;
    const resTol = Math.min(0.2 * height, 1.5 * x.atr[h2.i]!, MAX_PCT_TOL * Math.abs(edge));
    const flat = Math.abs(h1.price - h2.price);
    if (flat > resTol) continue;                                                            // both peaks on one flat resistance
    if (edge - l3.price < 0.08 * height) continue;                                          // 3rd valley still below resistance
    if (!holdsLow(x, l1.i, x.last, l1.price)) continue;
    if (!holdsLow(x, l3.i, x.last, l3.price)) continue;                                     // stop level (3rd valley) must hold
    const slope = (l3.price - l1.price) / (l3.i - l1.i);
    out.push({
      // zig-zag 1-5, dashed flat resistance through the 2 peaks, dashed rising support through the 3 valleys
      points: [l1, h1, l2, h2, l3],
      lines: [[l1, h1, l2, h2, l3], hline(h1.i, x.last, edge), [{ i: l1.i, price: l1.price }, { i: x.last, price: l1.price + slope * (x.last - l1.i) }]],
      edgeAt: () => edge, fail: l3.price - 0.1 * x.A, start: l1.i, done: l3.i, height, reach: 0.5 * height,
      fit: 0.5 * (1 - Math.abs(Math.log(ratio)) / Math.log(2.5)) + 0.5 * (1 - flat / Math.max(resTol, 1e-9)), prior: 0.5, touches: 5,
    });
  }
  return out;
}

/** Bull flag / pennant. `flag` = parallel channel, otherwise converging pennant. */
function bullFlagLike(x: Ctx, pennant: boolean): Raw[] {
  const out: Raw[] = [], { zz, c, last } = x;
  for (let k = 1; k < zz.length; k++) {
    const pe = zz[k]!, ps = zz[k - 1]!; if (pe.type !== 'H' || ps.type !== 'L') continue;
    const pole = pe.price - ps.price, poleBars = pe.i - ps.i;
    if (pole < 4 * x.atr[pe.i]! || poleBars < 3 || poleBars > 25) continue;
    const eff = (c[pe.i]!.close - c[ps.i]!.close) / Math.max(1e-9, sumAbsDiff(c, ps.i, pe.i));
    if (eff < 0.5) continue;                                                // straight, impulsive pole
    for (let fe = last; fe >= last - 6; fe--) {
      const len = fe - pe.i; if (len < 6 || len > 28) continue;
      const w = c.slice(pe.i, fe + 1);
      const highs = [{ i: pe.i, price: pe.price }, ...x.fr2.filter(p => p.type === 'H' && p.i > pe.i && p.i <= fe - 1)];
      const lows = x.fr2.filter(p => p.type === 'L' && p.i > pe.i && p.i <= fe - 1);
      if (highs.length < 2 || lows.length < 2) continue;
      const u = fit(highs), d = fit(lows);
      if (u.maxErr > 0.5 * x.A || d.maxErr > 0.5 * x.A) continue;
      const w0 = u.at(pe.i) - d.at(pe.i), w1 = u.at(fe) - d.at(fe);
      if (w0 < 0.8 * x.A || w1 < 0.3 * x.A) continue;
      const mu = u.m * len, md = d.m * len;
      if (pennant) { if (mu > 0.05 * pole || md > 0.25 * pole || w1 / w0 > 0.65 || !(mu < md)) continue; }
      else {
        if (mu > 0.1 * pole || md > 0.1 * pole) continue;                      // drifts down / flat, never up
        if (Math.abs(mu - md) > 0.25 * w0 + 0.4 * x.A || w1 / w0 < 0.7 || w1 / w0 > 1.35) continue;
      }
      let lowest = Infinity, viol = 0;
      for (let j = pe.i + 1; j <= fe; j++) {
        lowest = Math.min(lowest, c[j]!.low);
        if (c[j]!.close > u.at(j) + 0.4 * x.A || c[j]!.close < d.at(j) - 0.4 * x.A) viol++;
      }
      if (viol > 0) continue;
      if (Math.max(...w.map(v => v.high)) > pe.price + 0.3 * x.A) continue;  // no new highs beyond the pole top
      if (pe.price - lowest > 0.5 * pole) continue;                          // shallow retrace (<= 50% of pole)
      const dur = fe - pe.i;
      out.push({
        points: [ps, pe, ...lows, ...highs.slice(1)].sort((a, b) => a.i - b.i),
        lines: [[ps, pe], [{ i: pe.i, price: u.at(pe.i) }, { i: last, price: u.at(last) }], [{ i: pe.i, price: d.at(pe.i) }, { i: last, price: d.at(last) }]],
        edgeAt: (i: number) => u.at(i), fail: pe.price - 0.5 * pole, start: ps.i, done: fe, height: pole, reach: Math.max(w1, 0.5 * x.A) + 0.3 * x.A,
        fit: clamp01(1 - 0.5 * (u.maxErr + d.maxErr) / (0.5 * x.A)) * 0.6 + 0.4 * clamp01(eff), prior: clamp01(eff) * 0.5 + 0.5 * clamp01(dur / 8),
        touches: highs.length + lows.length,
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ trend-line (two boundary) patterns */

type BCand = { raw: Raw; bias: Bias; res: Res; dist: number };

function boundary(x: Ctx, kind: PatternKind): BCand[] {
  const { zz, c, last, A } = x, out: BCand[] = [];
  const lo = Math.max(0, zz.length - 12);
  for (let s = lo; s < zz.length - 4; s++) {
    const seg = zz.slice(s), H = seg.filter(p => p.type === 'H'), L = seg.filter(p => p.type === 'L');
    if (H.length < 3 || L.length < 3) continue;                              // >= 3 contacts on EACH boundary
    const start = seg[0]!.i, end = seg[seg.length - 1]!.i, D = end - start;
    if (D < 18 || last - start > x.maxBars + 15) continue;
    const Aw = avg(x.atr.slice(start, end + 1));
    const u = fit(H), d = fit(L);
    if (u.maxErr > 0.45 * Aw || d.maxErr > 0.45 * Aw) continue;
    const w0 = u.at(start) - d.at(start), wE = u.at(end) - d.at(end), w1 = u.at(last) - d.at(last);
    if (w0 < 2 * Aw || wE < 0.8 * Aw) continue;
    let bad = false;
    for (let j = start; j <= end && !bad; j++) {
      const cl = c[j]!.close;
      if (cl > u.at(j) + 0.4 * Aw || cl < d.at(j) - 0.4 * Aw) bad = true;
      if (c[j]!.high > u.at(j) + 1.0 * Aw || c[j]!.low < d.at(j) - 1.0 * Aw) bad = true;
    }
    if (bad) continue;
    const W = (w0 + wE) / 2, mu = u.m * D, md = d.m * D, ratio = wE / w0;
    const flat = (v: number) => Math.abs(v) <= 0.15 * W, up = (v: number) => v >= 0.3 * W, dn = (v: number) => v <= -0.3 * W;
    let ok = false, bias: Bias = 'NEUTRAL', conv = false;
    switch (kind) {
      case 'ascending-triangle': ok = flat(mu) && up(md) && ratio <= 0.72; bias = 'BULLISH'; conv = true; break;
      case 'descending-triangle': ok = flat(md) && dn(mu) && ratio <= 0.72; bias = 'BEARISH'; conv = true; break;
      case 'symmetrical-triangle': ok = dn(mu) && up(md) && ratio <= 0.72 && Math.abs(mu) / Math.abs(md) >= 0.4 && Math.abs(mu) / Math.abs(md) <= 2.5; conv = true; break;
      case 'rising-wedge': ok = mu >= 0.25 * W && md >= 0.25 * W && md > mu && ratio <= 0.72; bias = 'BEARISH'; conv = true; break;
      case 'falling-wedge': ok = mu <= -0.25 * W && md <= -0.25 * W && -mu > -md && ratio <= 0.72; bias = 'BULLISH'; conv = true; break;
      case 'ascending-channel': ok = mu >= 1.5 * Aw && md >= 1.5 * Aw && Math.abs(mu - md) <= 0.2 * W && ratio >= 0.8 && ratio <= 1.2; break;
      case 'descending-channel': ok = mu <= -1.5 * Aw && md <= -1.5 * Aw && Math.abs(mu - md) <= 0.2 * W && ratio >= 0.8 && ratio <= 1.2; break;
      case 'rectangle': ok = flat(mu) && flat(md) && ratio >= 0.8 && ratio <= 1.25; break;
      case 'broadening': ok = mu >= 0.2 * W && md <= -0.2 * W && ratio >= 1.35; break;
      default: break;
    }
        if (!ok) continue;
    if (kind === 'rectangle') {
      // flat lines; bias follows the move that led into the box
      const top = avg(H.map(p => p.price)), bot = avg(L.map(p => p.price));
      u.at = () => top; d.at = () => bot;
      const move = c[start]!.close - c[Math.max(0, start - 20)]!.close;
      bias = move > top - bot ? 'BULLISH' : move < bot - top ? 'BEARISH' : 'NEUTRAL';
    }
    if (conv) {
      const apex = (d.b - u.b) / (u.m - d.m);
      if (!(apex > last) || (last - start) / (apex - start) > 0.9) continue;     // not past the apex
    }
    // Breakout / invalidation scan after the last structural contact.
    let brk = -1, dir: 1 | -1 = 1;
    for (let j = end + 1; j <= last; j++) {
      const cl = c[j]!.close, aj = x.atr[j]!;
      if (cl > u.at(j) + x.brkAtr * aj && strongBreak(c, j, 1)) { brk = j; dir = 1; break; }
      if (cl < d.at(j) - x.brkAtr * aj && strongBreak(c, j, -1)) { brk = j; dir = -1; break; }
    }
    let res: Res, dist = 0, outBias = bias;
    const cl = c[last]!.close;
    if (brk >= 0) {
      if (bias === 'BULLISH' && dir === -1 || bias === 'BEARISH' && dir === 1) continue;   // pattern failed the wrong way
      if (last - brk > MAX_BREAK_AGE) continue;
      const line = dir === 1 ? u.at(last) : d.at(last);
      if (dir === 1 ? cl < line - 0.5 * A : cl > line + 0.5 * A) continue;                  // fake-out
      if (Math.abs(cl - line) > W) continue;                                                // measured move done
      res = { status: 'CONFIRMED', brk }; outBias = dir === 1 ? 'BULLISH' : 'BEARISH';
    } else {
      if (last - end > Math.max(12, 0.6 * D)) continue;
      if (cl > u.at(last) + 0.3 * A || cl < d.at(last) - 0.3 * A) continue;
      res = { status: 'FORMING', brk: -1 };
      dist = Math.min(Math.abs(u.at(last) - cl), Math.abs(cl - d.at(last)));
    }
    let lowBefore = Infinity;
    for (let j = Math.max(0, start - 40); j < start; j++) lowBefore = Math.min(lowBefore, c[j]!.low);
    const rose = Number.isFinite(lowBefore) && c[start]!.close - lowBefore > 2 * Aw, fell = priorDrop(x, start, c[start]!.close) > 2 * Aw;
    const prior = rose || fell ? 0.7 : 0.4;
    const fitQ = 1 - 0.5 * (u.maxErr + d.maxErr) / (0.45 * Aw);
    const pts = [...H, ...L].sort((a, b) => a.i - b.i);
    const up0 = { i: start, price: u.at(start) }, uL = { i: last, price: u.at(last) }, d0 = { i: start, price: d.at(start) }, dL = { i: last, price: d.at(last) };
    out.push({
      bias: outBias, res, dist,
      raw: {
        points: pts, lines: [[up0, uL], [d0, dL]], edgeAt: i => u.at(i), fail: d.at(last), start, done: end, height: W,
        reach: 0.35 * W, fit: clamp01(fitQ) * 0.8 + 0.2 * clamp01((u.r2 + d.r2) / 2 || 1), prior, touches: pts.length,
      },
    });
  }
  return out;
}

/* ------------------------------------------------------------------ broadening formation (megaphone) */

/**
 * Textbook broadening formation: >= 5 alternating pivots, every high higher than the last and
 * every low lower than the last, so the two trend lines DIVERGE.
 * Reversal pattern: price leaves through the line OPPOSITE the final touch
 * (last pivot = low -> up through upper line, last pivot = high -> down through lower line).
 * Minimum target = widest height of the formation.
 */
function broadening(x: Ctx): BCand[] {
  const { c, last, A } = x, out: BCand[] = [];
  const zz = zigzag(x.fr2, x.atr, 1.6);
  const lo = Math.max(0, zz.length - 14);
  for (let s = lo; s < zz.length - 4; s++) {
    for (let e = s + 4; e < zz.length; e++) {
      const seg = zz.slice(s, e + 1);
      const H = seg.filter(p => p.type === 'H'), L = seg.filter(p => p.type === 'L');
      if (H.length < 2 || L.length < 2) continue;
      const start = seg[0]!.i, end = seg[seg.length - 1]!.i, D = end - start;
      if (D < 12 || last - start > x.maxBars + 15) continue;
      const Aw = avg(x.atr.slice(start, end + 1)), tol = 0.3 * Aw;
      let hUp = 0, lDn = 0, shrink = false;
      for (let k = 1; k < H.length; k++) { const d = H[k]!.price - H[k - 1]!.price; if (d < -tol) shrink = true; if (d > tol) hUp++; }
      for (let k = 1; k < L.length; k++) { const d = L[k]!.price - L[k - 1]!.price; if (d > tol) shrink = true; if (d < -tol) lDn++; }
      if (shrink || hUp < 1 || lDn < 1) continue;
      if (H[H.length - 1]!.price - H[0]!.price < 0.5 * Aw || L[0]!.price - L[L.length - 1]!.price < 0.5 * Aw) continue;
      const sw = seg.slice(1).map((p, k) => Math.abs(p.price - seg[k]!.price));
      if (sw[sw.length - 1]! < 1.3 * sw[0]! || Math.min(...sw.slice(1)) < 0.6 * sw[0]!) continue;
      const u = fit(H), d = fit(L);
      if (u.maxErr > 0.3 * Aw || d.maxErr > 0.3 * Aw) continue;
      const w0 = u.at(start) - d.at(start), wE = u.at(end) - d.at(end);
      if (w0 < 0.5 * Aw || wE < 3.5 * Aw || wE / w0 < 1.3) continue;
      const W = (w0 + wE) / 2, mu = u.m * D, md = d.m * D, ratio = wE / w0;
      if (mu < 0.15 * W || md > -0.15 * W) continue;
      let bad = false;
      for (let j = start; j <= end && !bad; j++) {
        const cl = c[j]!.close;
        if (cl > u.at(j) + 0.4 * Aw || cl < d.at(j) - 0.4 * Aw) bad = true;
        if (c[j]!.high > u.at(j) + 1.0 * Aw || c[j]!.low < d.at(j) - 1.0 * Aw) bad = true;
      }
      if (bad) continue;
      const want: 1 | -1 = seg[seg.length - 1]!.type === 'L' ? 1 : -1;
      let brk = -1, dead = false;
      for (let j = end + 1; j <= last; j++) {
        const cl = c[j]!.close, aj = x.atr[j]!;
        if (want === 1) {
          if (cl < d.at(j) - 0.4 * aj) { dead = true; break; }
          if (cl > u.at(j) + x.brkAtr * aj && strongBreak(c, j, 1)) { brk = j; break; }
        } else {
          if (cl > u.at(j) + 0.4 * aj) { dead = true; break; }
          if (cl < d.at(j) - x.brkAtr * aj && strongBreak(c, j, -1)) { brk = j; break; }
        }
      }
      if (dead) continue;
      let res: Res, dist = 0, bias: Bias = 'NEUTRAL';
      const cl = c[last]!.close;
      if (brk >= 0) {
        if (last - brk > MAX_BREAK_AGE) continue;
        const line = want === 1 ? u.at(last) : d.at(last);
        if (want === 1 ? cl < line - 0.5 * A : cl > line + 0.5 * A) continue;
        if (Math.abs(cl - line) > wE) continue;
        res = { status: 'CONFIRMED', brk }; bias = want === 1 ? 'BULLISH' : 'BEARISH';
      } else {
        if (last - end > Math.max(20, D)) continue;
        if (cl > u.at(last) + 0.3 * A || cl < d.at(last) - 0.3 * A) continue;
        res = { status: 'FORMING', brk: -1 };
        dist = Math.min(Math.abs(u.at(last) - cl), Math.abs(cl - d.at(last)));
      }
      let lowBefore = Infinity;
      for (let j = Math.max(0, start - 40); j < start; j++) lowBefore = Math.min(lowBefore, c[j]!.low);
      const rose = Number.isFinite(lowBefore) && c[start]!.close - lowBefore > 2 * Aw, fell = priorDrop(x, start, c[start]!.close) > 2 * Aw;
      const prior = (want === 1 ? fell : rose) ? 0.9 : 0.4;
      const fitQ = 1 - 0.5 * (u.maxErr + d.maxErr) / (0.3 * Aw);
      const up0 = { i: start, price: u.at(start) }, uL = { i: last, price: u.at(last) }, d0 = { i: start, price: d.at(start) }, dL = { i: last, price: d.at(last) };
      out.push({
        bias, res, dist,
        raw: {
          points: seg, lines: [[up0, uL], [d0, dL]], edgeAt: i => u.at(i), fail: d.at(last), start, done: end,
          height: wE, reach: 0.6 * wE, fit: 0.75 * clamp01(fitQ) + 0.25 * clamp01((ratio - 1.3) / 1), prior, touches: seg.length,
        },
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ public API */

const MIRROR: Partial<Record<PatternKind, PatternKind>> = {
  'double-top': 'double-bottom', 'triple-top': 'triple-bottom', 'head-shoulders': 'inverse-head-shoulders',
  'inverse-cup-handle': 'cup-handle', '123-bear': '123-bull', 'three-falling-peaks': 'three-rising-valleys',
  'v-top': 'v-bottom', 'rounding-top': 'rounding-bottom', 'bear-flag': 'bull-flag', 'bear-pennant': 'bull-pennant',
};
const BOUNDARY = new Set<PatternKind>(['ascending-triangle', 'descending-triangle', 'symmetrical-triangle', 'rising-wedge', 'falling-wedge', 'ascending-channel', 'descending-channel', 'rectangle', 'broadening']);

function bullishCandidates(x: Ctx, kind: PatternKind): Raw[] {
  switch (kind) {
    case 'double-bottom': return doubleBottom(x);
    case 'triple-bottom': return tripleBottom(x);
    case 'inverse-head-shoulders': return inverseHeadShoulders(x);
    case 'cup-handle': return cupHandle(x);
    case 'rounding-bottom': return roundingBottom(x);
    case 'v-bottom': return vBottom(x);
    case '123-bull': return reversal123(x);
    case 'three-rising-valleys': return threeRisingValleys(x);
    case 'bull-flag': return bullFlagLike(x, false);
    case 'bull-pennant': return bullFlagLike(x, true);
    default: return [];
  }
}

export function detectRule(candles: Candle[], rule: Rule): PatternResult[] {
  const minScore = rule.minScore ?? DEFAULT_MIN_SCORE;
  const mirrored = MIRROR[rule.kind];
  const kind = mirrored ?? rule.kind;
  const penalty = PENALTY[rule.kind] ?? 0;
  const sign = mirrored ? -1 : 1;
  const base = makeCtx(sign === 1 ? candles : mirror(candles), rule);
  if (!base) return [];
  const unp = (p: Point): Point => ({ i: p.i, price: sign * p.price });
  const last = base.last;

  type Pick = { r: Raw; bias: Bias; res: Res; score: number };
  let best: Pick | null = null;
  let hi = -Infinity, lo = Infinity;
  for (let j = Math.max(0, last - 150); j <= last; j++) { hi = Math.max(hi, base.c[j]!.high); lo = Math.min(lo, base.c[j]!.low); }
  const minProminence = MIN_PROMINENCE * (hi - lo);
  const consider = (p: Pick) => {
    if (p.score < minScore || p.r.height < minProminence) return;   // must be a visible feature, not chart noise
    if (!best || Number(p.res.status === 'CONFIRMED') > Number(best.res.status === 'CONFIRMED') ||
      (p.res.status === best.res.status && (p.score > best.score || (p.score === best.score && p.r.done > best.r.done)))) best = p;
  };

  if (BOUNDARY.has(kind)) {
    for (const b of (kind === 'broadening' ? broadening(base) : boundary(base, kind))) consider({ r: b.raw, bias: b.bias, res: b.res, score: scoreOf(base, b.raw, b.res, b.dist) - penalty });
  } else {
    const bias: Bias = sign === 1 ? 'BULLISH' : 'BEARISH';
    for (const r of bullishCandidates(base, kind)) {
      const v = resolveLevel(base, r); if (!v) continue;
      consider({ r, bias, res: v.res, score: scoreOf(base, r, v.res, v.dist) - penalty });
    }
  }
  const pick = best as Pick | null;
  if (!pick) return [];

  const { r, res } = pick;
  const edge = sign * r.edgeAt(last), fail = sign * r.fail;
  const touches = r.points.map(unp);
  const lines = r.lines.map(l => l.map(unp));
  let confirm: string, failText: string;
  if (BOUNDARY.has(kind)) {
    const up = r.edgeAt(last), lowEdge = lines[1]![1]!.price;
    confirm = pick.bias === 'BULLISH' ? `Close above ${fmt(up)}` : pick.bias === 'BEARISH' ? `Close below ${fmt(lowEdge)}` : `Close above ${fmt(up)} or below ${fmt(lowEdge)}`;
    failText = `Close beyond invalidation ${fmt(pick.bias === 'BEARISH' ? up : lowEdge)}`;
  } else {
    confirm = `Close ${sign === 1 ? 'above' : 'below'} ${fmt(edge)}`;
    failText = `Close beyond invalidation ${fmt(fail)}`;
  }
  const lastTouch = touches.reduce((m, p) => Math.max(m, p.i), 0);
  return [{
    name: rule.name, bias: pick.bias, status: res.status, lines, touches, confirm, fail: failText,
    score: pick.score, anchor: res.brk >= 0 ? res.brk : lastTouch,
  }];
}
