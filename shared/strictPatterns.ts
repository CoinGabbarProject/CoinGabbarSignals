/**
 * Strict chart pattern rules. Used by BOTH the scanner (server) and the charts (browser),
 * so the list and the drawing always agree. Pass CLOSED candles only.
 * If the rules are not all met, nothing is reported.
 */
export type PCandle = { high: number; low: number; open: number; close: number };
export type Pt = { i: number; price: number };
export type Detected = {
  name: string;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  status: "CONFIRMED" | "FORMING";
  lines: Pt[][];
  touches: Pt[];
  /** candle close beyond this price confirms the pattern */
  confirm: string;
  /** candle close beyond this price cancels it */
  fail: string;
};

const WINDOW = 80;
const price = (n: number): string => String(Number(n.toPrecision(5)));

export function detectStrictPatterns(all: PCandle[]): Detected[] {
  const offset = Math.max(0, all.length - WINDOW);
  const c = all.slice(offset);
  if (c.length < 40) return [];
  const end = c.length - 1;
  const at = (i: number): PCandle => c[i]!;
  const atr = c.reduce((s, x) => s + x.high - x.low, 0) / c.length;
  if (!(atr > 0)) return [];

  // swing point: highest / lowest of 3 candles on each side
  const swingHighs: Pt[] = [];
  const swingLows: Pt[] = [];
  for (let i = 3; i <= end - 3; i++) {
    const near = c.slice(i - 3, i + 4).filter((x) => x !== at(i));
    if (near.every((x) => at(i).high > x.high)) swingHighs.push({ i, price: at(i).high });
    if (near.every((x) => at(i).low < x.low)) swingLows.push({ i, price: at(i).low });
  }

  const found: Detected[] = [];
    const shape = trendShape(c, swingHighs, swingLows, atr);
  if (shape) found.push(shape);

  // Additional classical price patterns
  found.push(...detectClassicalPatterns(c, swingHighs, swingLows, atr));

  for (const top of [true, false]) {
    const d = doublePattern(c, top ? swingHighs : swingLows, top, atr);
    if (d) found.push(d);
  }
  const e = engulfing(c, atr);
  if (e) found.push(e);

  const shift = (p: Pt): Pt => ({ i: p.i + offset, price: p.price });
  return found.map((f) => ({ ...f, lines: f.lines.map((l) => l.map(shift)), touches: f.touches.map(shift) }));
}

type Line = { a: Pt; slope: number; touches: Pt[]; breakAt: number | null; dir: 1 | -1 };

/** Best trend line through swing points: price must not close through it before a fresh breakout. */
function bestLine(c: PCandle[], swings: Pt[], dir: 1 | -1, atr: number): Line | null {
  const end = c.length - 1;
  let best: Line | null = null;
  let bestScore = 0;
  for (let x = 0; x < swings.length; x++) {
    for (let y = x + 1; y < swings.length; y++) {
      const a = swings[x]!;
      const b = swings[y]!;
      if (b.i - a.i < 8) continue;
      const slope = (b.price - a.price) / (b.i - a.i);
      const val = (i: number): number => a.price + slope * (i - a.i);
      let breakAt: number | null = null;
      for (let i = a.i; i <= end; i++) {
        if ((c[i]!.close - val(i)) * dir > atr * 0.25) { breakAt = i; break; }
      }
      if (breakAt !== null && end - breakAt > 4) continue; // broken long ago
      const touches = swings.filter(
        (p) => p.i >= a.i && (breakAt === null || p.i < breakAt) && Math.abs(p.price - val(p.i)) <= atr * 0.3,
      );
      if (touches.length < 2) continue;
      const score = touches.length * 100 + touches[touches.length - 1]!.i - a.i;
      if (score > bestScore) {
        bestScore = score;
        best = { a, slope, touches, breakAt, dir };
      }
    }
  }
  return best;
}

function trendShape(c: PCandle[], highs: Pt[], lows: Pt[], atr: number): Detected | null {
  const end = c.length - 1;
  const up = bestLine(c, highs, 1, atr);
  const dn = bestLine(c, lows, -1, atr);
  if (!up || !dn) return null;
  if (up.touches.length + dn.touches.length < 5) return null; // at least 3 + 2 touches

  const upper = (i: number): number => up.a.price + up.slope * (i - up.a.i);
  const lower = (i: number): number => dn.a.price + dn.slope * (i - dn.a.i);
  const start = Math.max(up.a.i, dn.a.i);
  if (end - start < 20) return null;
  const startWidth = upper(start) - lower(start);
  const endWidth = upper(end) - lower(end);
  if (startWidth < atr * 2 || endWidth <= atr * 0.5) return null;

  const dirOf = (s: number): -1 | 0 | 1 => (s * 20 > atr ? 1 : s * 20 < -atr ? -1 : 0);
  const u = dirOf(up.slope);
  const d = dirOf(dn.slope);
  const ratio = endWidth / startWidth;
  const narrowing = ratio < 0.7;
  const parallel = ratio > 0.8 && ratio < 1.25;

  let name: string;
  let expect: -1 | 0 | 1 = 0; // side the breakout should happen on
  if (u === -1 && d === 1 && narrowing) name = "Symmetrical Triangle";
  else if (u === 0 && d === 1 && narrowing) { name = "Ascending Triangle"; expect = 1; }
  else if (u === -1 && d === 0 && narrowing) { name = "Descending Triangle"; expect = -1; }
  else if (u === 1 && d === 1 && narrowing) { name = "Rising Wedge"; expect = -1; }
  else if (u === -1 && d === -1 && narrowing) { name = "Falling Wedge"; expect = 1; }
    else if (u === 1 && d === 1 && parallel) {
    name = "Ascending Channel";
  }
  else if (u === -1 && d === -1 && parallel) {
    name = "Descending Channel";
  }
  else if (u === 0 && d === 0 && parallel) {
    name = "Rectangle / Trading Range";
  }
  else if (u === 1 && d === -1 && ratio > 1.35) {
    name = "Broadening Formation";
  }
  else return null;

  const broke: -1 | 0 | 1 = up.breakAt !== null ? 1 : dn.breakAt !== null ? -1 : 0;
  if (broke !== 0) {
    if (expect !== 0 && broke !== expect) return null; // broke the wrong way: pattern failed
    const edge = broke === 1 ? upper(end) : lower(end);
    if ((c[end]!.close - edge) * broke <= 0) return null; // false breakout, back inside
  }

  const side = broke !== 0 ? broke : expect;
  const bias = side === 1 ? "BULLISH" : side === -1 ? "BEARISH" : "NEUTRAL";
  const above = `close above ${price(upper(end))}`;
  const below = `close below ${price(lower(end))}`;
  return {
    name,
    bias,
    status: broke !== 0 ? "CONFIRMED" : "FORMING",
    lines: [
      [{ i: up.a.i, price: up.a.price }, { i: end, price: upper(end) }],
      [{ i: dn.a.i, price: dn.a.price }, { i: end, price: lower(end) }],
    ],
    touches: [...up.touches, ...dn.touches].sort((a, b) => a.i - b.i),
    confirm: broke !== 0
      ? `closed ${broke === 1 ? "above the upper" : "below the lower"} line`
      : expect === 1 ? above : expect === -1 ? below : `${above} or ${below}`,
    fail: broke === 1 || (broke === 0 && expect === 1) ? below
      : broke === -1 || expect === -1 ? above : "a breakout that closes back inside",
  };
}

function doublePattern(c: PCandle[], swings: Pt[], top: boolean, atr: number): Detected | null {
  const end = c.length - 1;
  const s = top ? 1 : -1; // flips every comparison for Double Bottom
  const [p1, p2] = swings.slice(-2);
  if (!p1 || !p2 || p2.i - p1.i < 10 || Math.abs(p1.price - p2.price) > atr * 0.5) return null;

  let mid: Pt = { i: p1.i, price: top ? c[p1.i]!.low : c[p1.i]!.high };
  for (let i = p1.i; i <= p2.i; i++) {
    const v = top ? c[i]!.low : c[i]!.high;
    if ((mid.price - v) * s > 0) mid = { i, price: v };
  }
  const outer = top ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price);
  const depth = (Math.min(p1.price * s, p2.price * s) - mid.price * s);
  if (depth < atr * 2.5) return null;

  // needs a real move into the first peak / trough
  const before = c.slice(Math.max(0, p1.i - 20), p1.i);
  if (!before.some((x) => (p1.price - (top ? x.low : x.high)) * s >= depth)) return null;
  // nothing may go past the two peaks / troughs
  for (let i = p1.i; i <= end; i++) {
    if (((top ? c[i]!.high : c[i]!.low) - outer) * s > atr * 0.25) return null;
  }

  let breakAt: number | null = null;
  for (let i = p2.i + 1; i <= end; i++) {
    if ((mid.price - c[i]!.close) * s > 0) { breakAt = i; break; }
  }
  if (breakAt !== null && (end - breakAt > 4 || (mid.price - c[end]!.close) * s <= 0)) return null;
  if (breakAt === null && end - p2.i > 20) return null; // too old, never confirmed

  const neck = `close ${top ? "below" : "above"} ${price(mid.price)}`;
  return {
    name: top ? "Double Top" : "Double Bottom",
    bias: top ? "BEARISH" : "BULLISH",
    status: breakAt !== null ? "CONFIRMED" : "FORMING",
    lines: [
      [p1, mid, p2, { i: end, price: c[end]!.close }].filter((p, k, a) => k === 0 || p.i > a[k - 1]!.i),
      [mid, { i: end, price: mid.price }],
    ],
    touches: [p1, p2],
    confirm: breakAt !== null ? `closed ${top ? "below" : "above"} neckline ${price(mid.price)}` : neck,
    fail: `close ${top ? "above" : "below"} ${price(outer)}`,
  };
}

function engulfing(c: PCandle[], atr: number): Detected | null {
  const end = c.length - 1;
  const p = c[end - 1]!;
  const k = c[end]!;
  const s = k.close > k.open ? 1 : -1;
  const body = Math.abs(k.close - k.open);
  const prevBody = Math.abs(p.close - p.open);
  if ((p.close - p.open) * s >= 0) return null; // previous candle must be the opposite colour
  if ((k.open - p.close) * s > 0 || (k.close - p.open) * s < 0) return null; // body not engulfed
  if (body < prevBody * 1.2 || body < atr * 0.8 || prevBody < atr * 0.2) return null;
  if ((c[end - 8]!.close - p.close) * s < atr * 1.5) return null; // needs a prior move to reverse

  const extreme = s === 1 ? Math.min(k.low, p.low) : Math.max(k.high, p.high);
  return {
    name: s === 1 ? "Bullish Engulfing" : "Bearish Engulfing",
    bias: s === 1 ? "BULLISH" : "BEARISH",
    status: "CONFIRMED",
    lines: [],
    touches: [{ i: end - 1, price: p.close }, { i: end, price: k.close }],
    confirm: "candle has closed",
    fail: `close ${s === 1 ? "below" : "above"} ${price(extreme)}`,
  };
}
