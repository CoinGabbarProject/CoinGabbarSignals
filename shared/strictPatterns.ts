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

const price = (n: number): string => String(Number(n.toPrecision(5)));

/** A neckline break only counts when the candle CLOSES beyond it by at least this share of ATR (filters "touch" breakouts). */
const BREAK_ATR = 0.15;

export function detectStrictPatterns(all: PCandle[]): Detected[] {
  // Scan a larger fixed history so slow patterns (especially Cup & Handle) have room to form.
  const WINDOW = 160;
  const offset = Math.max(0, all.length - WINDOW);
  const c = all.slice(offset);
  if (c.length < 40) return [];
  const end = c.length - 1;

  // Wilder-style true-range inputs; use the latest 14 closed candles as the volatility scale.
  const trueRanges = c.map((x, i) => {
    const previousClose = i > 0 ? c[i - 1]!.close : x.close;
    return Math.max(x.high - x.low, Math.abs(x.high - previousClose), Math.abs(x.low - previousClose));
  });
  const atrWindow = trueRanges.slice(-14);
  const atr = atrWindow.reduce((sum, value) => sum + value, 0) / atrWindow.length;
  if (!(atr > 0) || !Number.isFinite(atr)) return [];

  // A pivot is only knowable after three candles have closed on its right side.
  const swingHighs: Pt[] = [];
  const swingLows: Pt[] = [];
  for (let i = 3; i <= end - 3; i++) {
    const window = c.slice(i - 3, i + 4);
    const center = c[i]!;
    if (window.every((x, j) => j === 3 || center.high > x.high)) {
      swingHighs.push({ i, price: center.high });
    }
    if (window.every((x, j) => j === 3 || center.low < x.low)) {
      swingLows.push({ i, price: center.low });
    }
  }

  const found: Detected[] = [];
  const shape = trendShape(c, swingHighs, swingLows, atr);
  if (shape) found.push(shape);

  // Dedicated implementations only. Avoid the older generic detector because it can
  // emit loosely matched duplicate H&S / Cup patterns and unrelated flag patterns.
  found.push(...headShoulders(c, swingHighs, swingLows, atr));
  found.push(...cupHandle(c, swingHighs, swingLows, atr));
  found.push(...vPatterns(c, atr).filter((p) => p.name === "V-Bottom"));
  found.push(...detectSwingSeries(c, swingHighs, swingLows, atr));
  found.push(...broadeningFormation(c, swingHighs, swingLows, atr));
  found.push(...reversal123(c, swingHighs, swingLows, atr));

  for (const top of [true, false]) {
    const d = doublePattern(c, top ? swingHighs : swingLows, top, atr);
    if (d) found.push(d);
    const t = triplePattern(c, top ? swingHighs : swingLows, top, atr);
    if (t) found.push(t);
  }

  // Only expose the 19 patterns requested for this scanner. Other legacy detections
  // remain unavailable instead of silently polluting the Latest Detected Patterns list.
  const allowed = new Set([
    "Double Top", "Rectangle / Trading Range", "Triple Top",
    "Inverse Head & Shoulders", "Triple Bottom", "V-Bottom",
    "Ascending Channel", "Broadening Formation", "Descending Triangle",
    "Falling Wedge", "Head & Shoulders", "Rising Wedge",
    "1-2-3 Bullish Reversal", "Three Rising Valleys", "Three Falling Peaks",
    "1-2-3 Bearish Reversal", "Ascending Triangle", "Cup & Handle",
    "Descending Channel",
  ]);

  // One result per pattern: prefer a confirmed instance, then the newest pivot set.
  const unique = new Map<string, Detected>();
  for (const item of found) {
    if (!allowed.has(item.name)) continue;
    const previous = unique.get(item.name);
    const newest = Math.max(0, ...item.touches.map((point) => point.i));
    const previousNewest = previous ? Math.max(0, ...previous.touches.map((point) => point.i)) : -1;
    if (!previous || (item.status === "CONFIRMED" && previous.status !== "CONFIRMED") ||
        (item.status === previous.status && newest > previousNewest)) {
      unique.set(item.name, item);
    }
  }

  const shift = (point: Pt): Pt => ({ i: point.i + offset, price: point.price });
  return [...unique.values()].map((item) => ({
    ...item,
    lines: item.lines.map((line) => line.map(shift)),
    touches: item.touches.map(shift),
  }));
}

/** center = intercept of the plain least-squares line (price = center + slope * i). The boundary itself may sit further out. */
type Line = { a: Pt; slope: number; touches: Pt[]; breakAt: number | null; dir: 1 | -1; center: number };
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
  (p) =>
    p.i >= a.i &&
    (breakAt === null || p.i < breakAt) &&
    Math.abs(p.price - val(p.i)) <= atr * 0.30
);

if (touches.length < 3) continue;

// Three distinct chronological swing points are mandatory.
const distinctTouches = touches.filter(
  (p, index) =>
    index === 0 || p.i !== touches[index - 1]!.i
);

if (distinctTouches.length < 3) continue;
      const score = touches.length * 100 + touches[touches.length - 1]!.i - a.i;
      if (score > bestScore) {
        bestScore = score;
                best = { a, slope, touches, breakAt, dir, center: a.price - slope * a.i };
      }
    }
  }
  return best;
}

/**
 * bestLine() fixes the pattern (where it starts, which side it breaks) from two swing points, which is
 * too noisy to tell a wedge from a channel. This refits the same boundary through ALL swing points since
 * the anchor (least squares for the slope), then shifts it outward so no swing point sits beyond the line.
 * Slope and width now come from the whole pattern, not from two candles.
 */
function refineLine(c: PCandle[], swings: Pt[], base: Line, atr: number): Line | null {
  const end = c.length - 1;
  const pts = swings.filter((p) => p.i >= base.a.i && (base.breakAt === null || p.i < base.breakAt));
if (pts.length < 3) return null;
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.i, 0) / n;
  const my = pts.reduce((s, p) => s + p.price, 0) / n;
  const sxx = pts.reduce((s, p) => s + (p.i - mx) * (p.i - mx), 0);
  if (sxx === 0) return base;
  const slope = pts.reduce((s, p) => s + (p.i - mx) * (p.price - my), 0) / sxx;
  const offsets = pts.map((p) => p.price - slope * p.i);
  const b = base.dir === 1 ? Math.max(...offsets) : Math.min(...offsets);
  const val = (i: number): number => b + slope * i;

  let breakAt: number | null = null;
  for (let i = base.a.i; i <= end; i++) {
    if ((c[i]!.close - val(i)) * base.dir > atr * 0.25) { breakAt = i; break; }
  }
  if (breakAt !== null && end - breakAt > 4) return null; // broken long ago
  const touches = pts.filter((p) => p.i < (breakAt ?? end + 1) && Math.abs(p.price - val(p.i)) <= atr * 0.45);
if (touches.length < 3) return null;
  const first = touches[0]!;
  return { a: { i: first.i, price: val(first.i) }, slope, touches, breakAt, dir: base.dir, center: my - slope * mx };
}

/**
 * Second opinion for wedge vs channel, from the swings themselves (not from the fitted lines).
 * Detrends the swings by the common slope, then compares the average leg size in the second half of the
 * pattern with the first half. Wedge: legs shrink (well below 1). Channel: legs stay about the same.
 * Returns null when there are too few legs to say anything.
 */
function legShrink(highs: Pt[], lows: Pt[], from: number, drift: number): number | null {
  const all = [
    ...highs.filter((p) => p.i >= from).map((p) => ({ ...p, top: true })),
    ...lows.filter((p) => p.i >= from).map((p) => ({ ...p, top: false })),
  ].sort((a, b) => a.i - b.i);
  const seq: { i: number; price: number; top: boolean }[] = [];
  for (const p of all) {
    const prev = seq[seq.length - 1];
    if (prev && prev.top === p.top) { if (p.top ? p.price > prev.price : p.price < prev.price) seq[seq.length - 1] = p; }
    else seq.push(p);
  }
  const legs: number[] = [];
  for (let k = 1; k < seq.length; k++) {
    const a = seq[k - 1]!;
    const b = seq[k]!;
    legs.push(Math.abs((a.price - drift * a.i) - (b.price - drift * b.i)));
  }
  if (legs.length < 4) return null;
  const half = Math.floor(legs.length / 2);
  const mean = (x: number[]): number => x.reduce((s, v) => s + v, 0) / x.length;
  const first = mean(legs.slice(0, half));
  return first > 0 ? mean(legs.slice(legs.length - half)) / first : null;
}

function trendShape(c: PCandle[], highs: Pt[], lows: Pt[], atr: number): Detected | null {
  const end = c.length - 1;
    const up0 = bestLine(c, highs, 1, atr);
  const dn0 = bestLine(c, lows, -1, atr);
  if (!up0 || !dn0) return null;
  const up = refineLine(c, highs, up0, atr);
  const dn = refineLine(c, lows, dn0, atr);
  if (!up || !dn) return null;
// Strict pattern validation: three touches on EACH boundary.
if (up.touches.length < 3) return null;
if (dn.touches.length < 3) return null; // at least 3 + 2 touches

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
    // Wedge or channel is decided on the CENTRE fit of the swing points. The drawn boundary is pushed out to the
  // wicks, which adds the same width at both ends and makes every wedge look more like a channel.
  const centreStart = (up.center + up.slope * start) - (dn.center + dn.slope * start);
  const centreEnd = (up.center + up.slope * end) - (dn.center + dn.slope * end);
  if (centreStart <= 0 || centreEnd <= 0) return null;
  const ratio = centreEnd / centreStart;
  const shrink = legShrink(highs, lows, start, (up.slope + dn.slope) / 2);
  // Both measurements must agree before a shape is named. 0.65 to 0.90 is neither a wedge nor a channel: no label rather than a wrong one.
  const narrowing = ratio <= 0.70 && (shrink === null || shrink < 0.85);
  const parallel = ratio >= 0.9 && ratio <= 1.1 && (shrink === null || shrink > 0.9);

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

function detectClassicalPatterns(
  c: PCandle[],
  highs: Pt[],
  lows: Pt[],
  atr: number
): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  const last = c[end]!;

  const add = (
    name: string,
    bias: "BULLISH" | "BEARISH" | "NEUTRAL",
    points: Pt[],
    neckline: number,
    confirmed: boolean,
    fail: number,
    lines: Pt[][] = []
  ) => {
    out.push({
      name,
      bias,
      status: confirmed ? "CONFIRMED" : "FORMING",
      lines: lines.length ? lines : [points],
      touches: points,
      confirm: confirmed
        ? "Pattern confirmation candle has closed"
        : `${bias === "BULLISH" ? "Close above" : bias === "BEARISH" ? "Close below" : "Close outside"} ${price(neckline)}`,
      fail: `Close ${bias === "BULLISH" ? "below" : "above"} ${price(fail)}`
    });
  };

  const near = (a: number, b: number, tolerance = atr * 0.65) =>
    Math.abs(a - b) <= tolerance;

  const betweenExtreme = (
    from: number,
    to: number,
    top: boolean
  ): Pt => {
    let result: Pt = {
      i: from,
      price: top ? c[from]!.low : c[from]!.high
    };

    for (let i = from; i <= to; i++) {
      const value = top ? c[i]!.low : c[i]!.high;
      if (top ? value < result.price : value > result.price) {
        result = { i, price: value };
      }
    }
    return result;
  };

  
  // --------------------------------------------------
  // HEAD & SHOULDERS / INVERSE HEAD & SHOULDERS
  // --------------------------------------------------
  for (const inverse of [false, true]) {
    const main = inverse ? lows : highs;
    const opposite = inverse ? highs : lows;
    const shoulders = main.slice(-3);
        if (shoulders.length !== 3) continue;
    const firstShoulder = shoulders[0]!;
    const lastShoulder = shoulders[2]!;
    const neckPoints = opposite.filter(
      x => x.i > firstShoulder.i && x.i < lastShoulder.i
    ).slice(-2);

    if (neckPoints.length !== 2) continue;

    if (shoulders.length !== 3 || neckPoints.length !== 2) continue;

const left = shoulders[0]!;
const head = shoulders[1]!;
const right = shoulders[2]!;
    const shoulderTolerance = atr * 1.0;
    const headDistance = inverse
      ? Math.min(left.price, right.price) - head.price
      : head.price - Math.max(left.price, right.price);

    const shouldersMatch =
      Math.abs(left.price - right.price) <= shoulderTolerance;

    if (
      !shouldersMatch ||
      headDistance < atr * 1.0 ||
      right.i - left.i < 12 ||
      end - right.i > 20
    ) continue;

    const neckSlope =
      (neckPoints[1]!.price - neckPoints[0]!.price) /
      (neckPoints[1]!.i - neckPoints[0]!.i);

    const neckline =
      neckPoints[1]!.price +
      neckSlope * (end - neckPoints[1]!.i);

    const confirmed = inverse
      ? last.close > neckline
      : last.close < neckline;

    const fail = inverse
      ? Math.min(left.price, right.price) - atr * 0.25
      : Math.max(left.price, right.price) + atr * 0.25;

    add(
      inverse ? "Inverse Head & Shoulders" : "Head & Shoulders",
      inverse ? "BULLISH" : "BEARISH",
      [left, head, right],
      neckline,
      confirmed,
      fail,
      [
        [left, head, right],
        [neckPoints[0]!, neckPoints[1]!, {
          i: end,
          price: neckline
        }]
      ]
    );
  }

  // --------------------------------------------------
  // 1-2-3 REVERSAL
  // --------------------------------------------------




  // --------------------------------------------------
  // BULL FLAG / BEAR FLAG / PENNANTS
  // --------------------------------------------------
  if (c.length >= 30) {
    const impulseStart = Math.max(0, end - 25);
    const consolidationStart = Math.max(impulseStart + 5, end - 12);

    const impulse = c.slice(impulseStart, consolidationStart);
    const consolidation = c.slice(consolidationStart, end + 1);

    if (impulse.length >= 5 && consolidation.length >= 6) {
      const impulseMove =
        impulse[impulse.length - 1]!.close - impulse[0]!.open;

      const impulseSize = Math.abs(impulseMove);
      const impulseRange = Math.max(
        ...impulse.map(x => x.high)
      ) - Math.min(...impulse.map(x => x.low));

      const consHigh = Math.max(...consolidation.map(x => x.high));
      const consLow = Math.min(...consolidation.map(x => x.low));
      const consRange = consHigh - consLow;

      const upperP = highs.filter(x => x.i >= consolidationStart);
      const lowerP = lows.filter(x => x.i >= consolidationStart);

      const isImpulse = impulseSize >= atr * 3;
      // pullback may give back at most half of the pole
      const isTight = consRange <= impulseRange * 0.5;

      if (isImpulse && isTight && upperP.length >= 2 && lowerP.length >= 2) {
        const bull = impulseMove > 0;
        const upperSlope =
          (upperP[upperP.length - 1]!.price - upperP[0]!.price) /
          Math.max(1, upperP[upperP.length - 1]!.i - upperP[0]!.i);
        const lowerSlope =
          (lowerP[lowerP.length - 1]!.price - lowerP[0]!.price) /
          Math.max(1, lowerP[lowerP.length - 1]!.i - lowerP[0]!.i);

        const converging =
          Math.abs(upperSlope - lowerSlope) > atr * 0.015 &&
          (upperSlope - lowerSlope) * (bull ? 1 : -1) < 0;

        const parallel =
          Math.abs(upperSlope - lowerSlope) <= atr * 0.025;

        const isPennant = converging;
        const isFlag = parallel ||
          (bull && upperSlope < 0 && lowerSlope < 0) ||
          (!bull && upperSlope > 0 && lowerSlope > 0);

        if (isPennant || isFlag) {
                const previousConsolidation = consolidation.slice(0, -1);
      const breakout = bull
        ? Math.max(...previousConsolidation.map(x => x.high))
        : Math.min(...previousConsolidation.map(x => x.low));
          const confirmed = bull
            ? last.close > breakout
            : last.close < breakout;

          add(
            bull
              ? (isPennant ? "Bull Pennant" : "Bull Flag")
              : (isPennant ? "Bear Pennant" : "Bear Flag"),
            bull ? "BULLISH" : "BEARISH",
            [
              { i: impulseStart, price: impulse[0]!.open },
              { i: consolidationStart, price: impulse[impulse.length - 1]!.close },
              { i: end, price: bull ? consLow : consHigh }
            ],
            breakout,
            confirmed,
            bull ? consLow : consHigh
          );
        }
      }
    }
  }

  // --------------------------------------------------
    // --------------------------------------------------

  // --------------------------------------------------
  // CUP & HANDLE / INVERTED CUP & HANDLE
  // --------------------------------------------------
  for (const inverse of [false, true]) {
    const rims = inverse ? lows.slice(-2) : highs.slice(-2);
    if (rims.length !== 2) continue;

    const left = rims[0]!;
    const right = rims[1]!;
    if (right.i - left.i < 18 || end - right.i > 12) continue;

    const centerCandidates = (inverse ? highs : lows).filter(
      x => x.i > left.i && x.i < right.i
    );
    if (!centerCandidates.length) continue;

    const middle = inverse
      ? centerCandidates.reduce((a, b) => a.price > b.price ? a : b)
      : centerCandidates.reduce((a, b) => a.price < b.price ? a : b);

    const rimDifference = Math.abs(left.price - right.price);
    const depth = inverse
      ? middle.price - Math.max(left.price, right.price)
      : Math.min(left.price, right.price) - middle.price;

    if (rimDifference > atr * 1.25 || depth < atr * 2) continue;

    const handle = c.slice(right.i, end + 1);
    if (handle.length < 3) continue;

    const handleExtreme = inverse
      ? Math.max(...handle.map(x => x.high))
      : Math.min(...handle.map(x => x.low));

    const handleSize = inverse
      ? handleExtreme - right.price
      : right.price - handleExtreme;

    if (handleSize < 0 || handleSize > depth * 0.5) continue;

    const trigger = (left.price + right.price) / 2;
    const confirmed = inverse
      ? last.close < trigger
      : last.close > trigger;

    add(
      inverse ? "Inverted Cup & Handle" : "Cup & Handle",
      inverse ? "BEARISH" : "BULLISH",
      [left, middle, right],
      trigger,
      confirmed,
      inverse
        ? handleExtreme + atr * 0.2
        : handleExtreme - atr * 0.2
    );
  }

  return out;
}

          

/**
 * 1-2-3 REVERSAL (bullish = "W" shape after a downtrend, bearish = "M" shape after an uptrend).
 *   Bullish: 1 = swing low (end of the downtrend), 2 = bounce high, 3 = HIGHER low that holds above 1.
 *   Confirmed when a candle closes beyond point 2 (the confirmation level). Bearish is the mirror image.
 * Rules: 1-2 is a real leg (>= 2 ATR); 3 retraces 15%..85% of that leg and never reaches 1;
 *        price actually trended into 1; nothing goes beyond 1 afterwards; a break is only valid if it is fresh.
 * Points 1-2-3 must be consecutive alternating swings, so unrelated swings cannot be mixed.
 */
function reversal123(c: PCandle[], highs: Pt[], lows: Pt[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];

  // alternating high / low swing sequence (two highs in a row -> keep the higher one, etc.)
  const seq: (Pt & { top: boolean })[] = [];
  const all = [...highs.map((p) => ({ ...p, top: true })), ...lows.map((p) => ({ ...p, top: false }))].sort((x, y) => x.i - y.i);
  for (const p of all) {
    const prev = seq[seq.length - 1];
    if (prev && prev.top === p.top) {
      if (p.top ? p.price > prev.price : p.price < prev.price) seq[seq.length - 1] = p;
    } else seq.push(p);
  }

  for (const bull of [true, false]) {
    const d = bull ? 1 : -1;
    for (let k = seq.length - 1; k >= Math.max(2, seq.length - 3); k--) {
      const p1 = seq[k - 2]!, p2 = seq[k - 1]!, p3 = seq[k]!;
      if (p1.top === bull || p2.top !== bull || p3.top === bull) continue;
      if (end - p3.i > 20) continue;

      const leg = (p2.price - p1.price) * d; // size of the 1 -> 2 move
      if (leg < atr * 2) continue;
      const held = (p3.price - p1.price) * d; // how far point 3 stays on the safe side of point 1
      if (held < Math.max(atr * 0.25, leg * 0.214) || held > leg * 0.618) continue;

      // price must have trended INTO point 1 (down for bullish, up for bearish)
      let start: Pt | null = null;
      for (let i = Math.max(0, p1.i - 30); i < p1.i; i++) {
        const v = bull ? c[i]!.high : c[i]!.low;
        if (!start || (v - start.price) * d > 0) start = { i, price: v };
      }
      if (!start || (start.price - p1.price) * d < leg * 0.8) continue;

      // point 1 must hold from then until now
      let pierced = false;
      for (let i = p1.i; i <= end; i++) {
        const v = bull ? c[i]!.low : c[i]!.high;
        if ((p1.price - v) * d > atr * 0.25) { pierced = true; break; }
      }
      if (pierced) continue;

      // confirmation = close beyond point 2 after point 3
      let breakAt = -1;
      for (let i = p3.i + 1; i <= end; i++) if ((c[i]!.close - p2.price) * d > 0) { breakAt = i; break; }
      if (breakAt >= 0 && (end - breakAt > 4 || (c[end]!.close - p2.price) * d <= 0)) continue;

      const path: Pt[] = [start, p1, p2, p3];
      if (breakAt >= 0 && end > p3.i) path.push({ i: end, price: c[end]!.close });
      out.push({
        name: bull ? "1-2-3 Bullish Reversal" : "1-2-3 Bearish Reversal",
        bias: bull ? "BULLISH" : "BEARISH",
        status: breakAt >= 0 ? "CONFIRMED" : "FORMING",
        lines: [path, [{ i: p2.i, price: p2.price }, { i: end, price: p2.price }]],
        touches: [p1, p2, p3],
        confirm: breakAt >= 0
          ? `closed ${bull ? "above" : "below"} confirmation level ${price(p2.price)}`
          : `close ${bull ? "above" : "below"} ${price(p2.price)}`,
        fail: `close ${bull ? "below" : "above"} ${price(p3.price)}`,
      });
      break; // latest valid set for this direction
    }
  }
  return out;
}

/**
 * TRIPLE BOTTOM / TRIPLE TOP (mirror image).
 * Shape: prior move -> bottom 1 -> peak -> bottom 2 -> peak -> bottom 3 -> breakout above the neckline.
 *  - the 3 bottoms sit on one level (spread <= 20% of the pattern height)
 *  - the 2 peaks between them form a flat neckline (spread <= 30% of the height)
 *  - bottoms are evenly spaced in time (gap ratio 0.4 .. 2.5)
 *  - nothing closes/wicks below the bottoms, price came DOWN into bottom 1
 * Any 3 of the last 7 swings may be used (not only the last 3), so small wiggles inside a bottom do not hide the pattern.
 */
function triplePattern(c: PCandle[], swings: Pt[], top: boolean, atr: number): Detected | null {
  const end = c.length - 1;
  const d = top ? -1 : 1; // +1 = bottoms, -1 = tops
  const ext = (i: number): number => (top ? c[i]!.high : c[i]!.low); // the three equal extremes
  const opp = (i: number): number => (top ? c[i]!.low : c[i]!.high); // the two swings between them
  const pick = (from: number, to: number): Pt => {
    let m: Pt = { i: from, price: opp(from) };
    for (let i = from + 1; i <= to; i++) if ((opp(i) - m.price) * d > 0) m = { i, price: opp(i) };
    return m;
  };

  const recent = swings.slice(-7);
  let best: { score: number; det: Detected } | null = null;

  for (let x = 0; x < recent.length - 2; x++) {
    for (let y = x + 1; y < recent.length - 1; y++) {
      for (let z = y + 1; z < recent.length; z++) {
        const b1 = recent[x]!, b2 = recent[y]!, b3 = recent[z]!;
        const gap1 = b2.i - b1.i;
        const gap2 = b3.i - b2.i;
        if (gap1 < 6 || gap2 < 6 || b3.i - b1.i < 15) continue;
        const gapRatio = gap1 / gap2;
        if (gapRatio < 0.4 || gapRatio > 2.5) continue;
        if (end - b3.i > 20) continue; // too old

        const pk1 = pick(b1.i + 1, b2.i - 1);
        const pk2 = pick(b2.i + 1, b3.i - 1);
        const neck = d === 1 ? Math.max(pk1.price, pk2.price) : Math.min(pk1.price, pk2.price);
        const levels = [b1.price, b2.price, b3.price];
        const mean = (levels[0]! + levels[1]! + levels[2]!) / 3;
        const height = Math.abs(neck - mean);
        if (height < atr * 2.5) continue;

        // THE RATIO: the 3 bottoms must be level, the 2 peaks must be level
                const spread = Math.max(...levels) - Math.min(...levels);
        if (spread > height * 0.20) continue;                       // 3 bottoms level: within 20% of pattern height
        if (spread > Math.abs(mean) * 0.015) continue;              // and within 1.5% of price
        const peakGap = Math.abs(pk1.price - pk2.price);
        if (peakGap > height * 0.30) continue;                      // neckline flat: within 30% of pattern height
        if (peakGap > Math.abs((pk1.price + pk2.price) / 2) * 0.015) continue;
        // both peaks are real rallies, not noise
        if (Math.abs(Math.min(pk1.price * d, pk2.price * d) - mean * d) < height * 0.6) continue;

        // nothing may break through the bottoms from bottom 1 until now
        const floor = d === 1 ? Math.min(...levels) : Math.max(...levels);
        let pierced = false;
        for (let i = b1.i; i <= end; i++) {
          if ((floor - ext(i)) * d > atr * 0.25) { pierced = true; break; }
        }
        if (pierced) continue;

        // price must have come down (up for the top) into bottom 1
        const from = Math.max(0, b1.i - 30);
        let start: Pt | null = null;
        for (let i = from; i < b1.i; i++) {
          if (!start || (opp(i) - start.price) * d > 0) start = { i, price: opp(i) };
        }
        if (!start || (start.price - (neck - d * height * 0.1)) * d < 0) continue;

        // breakout
        let breakAt = -1;
        for (let i = b3.i + 1; i <= end; i++) if ((c[i]!.close - neck) * d > atr * BREAK_ATR) { breakAt = i; break; }
        if (breakAt >= 0 && (end - breakAt > 4 || (c[end]!.close - neck) * d <= 0)) continue;

        const score = b3.i * 10 - (spread / height) * 100 + (breakAt >= 0 ? 5 : 0);
        if (best && score <= best.score) continue;

        const path: Pt[] = [start, b1, pk1, b2, pk2, b3];
        if (end > b3.i) path.push({ i: end, price: c[end]!.close });
        const neckLine: Pt[] = [{ i: Math.min(start.i, pk1.i), price: neck }, { i: end, price: neck }];
        best = {
          score,
          det: {
            name: top ? "Triple Top" : "Triple Bottom",
            bias: top ? "BEARISH" : "BULLISH",
            status: breakAt >= 0 ? "CONFIRMED" : "FORMING",
            lines: [path, neckLine],
            touches: [b1, pk1, b2, pk2, b3],
            confirm: breakAt >= 0
              ? `closed ${top ? "below" : "above"} neckline ${price(neck)}`
              : `close ${top ? "below" : "above"} ${price(neck)}`,
            fail: `close ${top ? "above" : "below"} ${price(floor)}`,
          },
        };
      }
    }
  }
  return best ? best.det : null;
}

function doublePattern(c: PCandle[], swings: Pt[], top: boolean, atr: number): Detected | null {
  const end = c.length - 1;
  const direction = top ? -1 : 1;
  const recent = swings.slice(-8);
  let best: { score: number; result: Detected } | null = null;

  for (let a = 0; a < recent.length - 1; a++) {
    for (let b = a + 1; b < recent.length; b++) {
      const p1 = recent[a]!;
      const p2 = recent[b]!;
      const separation = p2.i - p1.i;
      if (separation < 8 || separation > 100 || end - p2.i > 20) continue;

      // The opposite extreme between the two pivots is the neckline.
      let neckline: Pt = {
        i: p1.i,
        price: top ? c[p1.i]!.low : c[p1.i]!.high,
      };
      for (let i = p1.i + 1; i < p2.i; i++) {
        const value = top ? c[i]!.low : c[i]!.high;
        if ((value - neckline.price) * direction > 0) neckline = { i, price: value };
      }

      const level = (p1.price + p2.price) / 2;
      const height = Math.abs(level - neckline.price);
      if (height < atr * 2.5) continue;
      if (Math.abs(p1.price - p2.price) > height * 0.10) continue;

      // Require a meaningful incoming trend before the first test.
      const priorFrom = Math.max(0, p1.i - 30);
      let priorExtreme = top ? -Infinity : Infinity;
      for (let i = priorFrom; i < p1.i; i++) {
        const value = top ? c[i]!.low : c[i]!.high;
        priorExtreme = top ? Math.max(priorExtreme, value) : Math.min(priorExtreme, value);
      }
      if (!Number.isFinite(priorExtreme) || Math.abs(p1.price - priorExtreme) < height) continue;

      // A later wick through the equal-high/equal-low zone invalidates the structure.
      let invalidated = false;
      for (let i = p1.i + 1; i <= end; i++) {
        const extreme = top ? c[i]!.high : c[i]!.low;
        if ((extreme - level) * (top ? 1 : -1) > atr * 0.25) { invalidated = true; break; }
      }
      if (invalidated) continue;

      let breakAt = -1;
      for (let i = p2.i + 1; i <= end; i++) {
                if ((c[i]!.close - neckline.price) * (top ? 1 : -1) < -atr * BREAK_ATR) { breakAt = i; break; }
      }
      if (breakAt >= 0 && (end - breakAt > 4 || (c[end]!.close - neckline.price) * (top ? 1 : -1) >= 0)) continue;

      const result: Detected = {
        name: top ? "Double Top" : "Double Bottom",
        bias: top ? "BEARISH" : "BULLISH",
        status: breakAt >= 0 ? "CONFIRMED" : "FORMING",
        lines: [
          [p1, neckline, p2, { i: end, price: c[end]!.close }].filter((point, index, allPoints) =>
            index === 0 || point.i > allPoints[index - 1]!.i),
          [neckline, { i: end, price: neckline.price }],
        ],
        touches: [p1, neckline, p2],
        confirm: breakAt >= 0
          ? `closed ${top ? "below" : "above"} neckline ${price(neckline.price)}`
          : `close ${top ? "below" : "above"} ${price(neckline.price)}`,
        fail: `close ${top ? "above" : "below"} ${price(level)}`,
      };
      const score = p2.i * 100 + (breakAt >= 0 ? 10000 : 0) - Math.abs(p1.price - p2.price) / height;
      if (!best || score > best.score) best = { score, result };
    }
  }
  return best?.result ?? null;
}



// ======================================================================
// V-TOP / V-BOTTOM / BROADENING / DIAMOND PATTERNS
// ======================================================================

/**
 * BROADENING FORMATION (megaphone): the swings ALTERNATE high - low - high - low - high (5 or 6 pivots),
 * every new high is higher and every new low is lower, so the two boundary lines DIVERGE.
 *  - pivots must alternate (two lows in a row, e.g. 1-2 of a plain rally, are NOT a megaphone)
 *  - each high >= 0.3 ATR above the previous high, each low >= 0.3 ATR below the previous low
 *  - middle pivots sit on the line joining the first and last pivot of that side
 *  - swings get bigger: the last leg is at least 1.15x the first leg, width at the end >= 1.4x width at the start
 *  - price stays between the two lines (a break is only allowed in the last 4 candles)
 */
function broadeningFormation(c: PCandle[], highs: Pt[], lows: Pt[], atr: number): Detected[] {
  const end = c.length - 1;
  const from = Math.max(0, end - 70);
  const all = [...highs.map((p) => ({ ...p, top: true })), ...lows.map((p) => ({ ...p, top: false }))]
    .filter((p) => p.i >= from)
    .sort((a, b) => a.i - b.i);
  const seq: (Pt & { top: boolean })[] = [];
  for (const p of all) {
    const prev = seq[seq.length - 1];
    if (prev && prev.top === p.top) {
      if (p.top ? p.price > prev.price : p.price < prev.price) seq[seq.length - 1] = p;
    } else seq.push(p);
  }

  for (const n of [6, 5]) {
    if (seq.length < n) continue;
    const pts = seq.slice(seq.length - n);
    const hi = pts.filter((p) => p.top);
    const lo = pts.filter((p) => !p.top);
    const first = pts[0]!;
    const lastPt = pts[n - 1]!;
    if (end - lastPt.i > 20 || lastPt.i - first.i < 15) continue;
    if (hi.length < 2 || lo.length < 2 || hi.length + lo.length < 5) continue;

    const step = atr * 0.3;
    let widening = true;
    for (let k = 1; k < hi.length; k++) if (hi[k]!.price < hi[k - 1]!.price + step) widening = false;
    for (let k = 1; k < lo.length; k++) if (lo[k]!.price > lo[k - 1]!.price - step) widening = false;
    if (!widening) continue;

    // boundary lines through the first and last pivot of each side
    const line = (a: Pt, b: Pt) => (i: number): number => a.price + ((b.price - a.price) / (b.i - a.i)) * (i - a.i);
    const upper = line(hi[0]!, hi[hi.length - 1]!);
    const lower = line(lo[0]!, lo[lo.length - 1]!);
    let fits = true;
    for (const p of hi) if (Math.abs(p.price - upper(p.i)) > atr * 0.8) fits = false;
    for (const p of lo) if (Math.abs(p.price - lower(p.i)) > atr * 0.8) fits = false;
    if (!fits) continue;

    // swings grow
    const legs: number[] = [];
    for (let k = 1; k < n; k++) legs.push(Math.abs(pts[k]!.price - pts[k - 1]!.price));
    if (Math.min(...legs) < atr * 1.0) continue;
    if (legs[legs.length - 1]! < legs[0]! * 1.15) continue;
    const w0 = upper(first.i) - lower(first.i);
    const w1 = upper(lastPt.i) - lower(lastPt.i);
    if (w0 <= 0 || w1 < w0 * 1.4) continue;

    // price stays inside the lines, except a fresh break at the very end
    let inside = true;
    for (let i = first.i; i <= end - 4; i++) {
      if (c[i]!.close > upper(i) + atr * 0.3 || c[i]!.close < lower(i) - atr * 0.3) { inside = false; break; }
    }
    if (!inside) continue;

    const up = c[end]!.close > upper(end);
    const down = c[end]!.close < lower(end);
    const confirmed = up || down;
    const startI = Math.min(hi[0]!.i, lo[0]!.i);
    return [{
      name: "Broadening Formation",
      bias: up ? "BULLISH" : down ? "BEARISH" : "NEUTRAL",
      status: confirmed ? "CONFIRMED" : "FORMING",
      lines: [
        [{ i: startI, price: upper(startI) }, { i: end, price: upper(end) }],
        [{ i: startI, price: lower(startI) }, { i: end, price: lower(end) }],
        pts, // the zigzag through all alternating pivots
      ],
      touches: pts,
      confirm: confirmed
        ? up ? `closed above ${price(upper(end))}` : `closed below ${price(lower(end))}`
        : `close outside ${price(lower(end))} - ${price(upper(end))}`,
      fail: confirmed
        ? up ? `close below ${price(lower(end))}` : `close above ${price(upper(end))}`
        : "close outside the opposite boundary",
    }];
  }
  return [];
}

function detectExpansionPatterns(
  c: PCandle[],
  highs: Pt[],
  lows: Pt[],
  atr: number
): Detected[] {
  const end = c.length - 1;
  const last = c[end]!;
  const out: Detected[] = [];

  // ======================================================================
// V-BOTTOM: two tops at the same level, one sharp bottom. V-TOP is the mirror.
// ======================================================================
function vPatterns(c: PCandle[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  for (const inverse of [false, true]) {
    const s = inverse ? -1 : 1; // V-Top is the same test on a mirrored chart
    const hi = (i: number): number => (inverse ? -c[i]!.low : c[i]!.high);
    const lo = (i: number): number => (inverse ? -c[i]!.high : c[i]!.low);
    const close = (i: number): number => s * c[i]!.close;
    let best: Detected | null = null;
    let bestDepth = 0;
    for (let B = Math.max(3, end - 19); B <= end - 3; B++) {
      let max = hi(B - 1);
      for (let i = Math.max(0, B - 15); i < B; i++) max = Math.max(max, hi(i));
      // left top = the last candle before the drop that is still within 10% of the high
      let L = B - 1;
      while (L > Math.max(0, B - 15) && hi(L) < max - (max - lo(B)) * 0.1) L--;
      const depth = hi(L) - lo(B);
      if (B - L < 3 || depth < atr * 4 || depth <= bestDepth) continue;
      let lowest = true;
      for (let i = L; i <= end; i++) if (lo(i) < lo(B)) lowest = false;
      if (!lowest) continue;

      // right top: first candle that gets back to the left top (within 10% of depth)
      let R = B + 1;
      while (R <= end && hi(R) < hi(L) - depth * 0.1) R++;
      if (R > end || hi(R) > hi(L) + depth * 0.1 || end - R > 4) continue;
      const legs = (B - L) / (R - B);
      if (R - B < 3 || R - B > 15 || legs < 0.6 || legs > 1.67) continue;

      // sharp turn: little time near the bottom, no big move against either leg
      let near = 0;
      let extreme = close(L);
      let clean = true;
      for (let i = L + 1; i < R; i++) {
        if (close(i) < lo(B) + depth / 3) near++;
        if (i === B) extreme = close(B);
        extreme = i < B ? Math.min(extreme, close(i)) : Math.max(extreme, close(i));
        const against = i < B ? close(i) - extreme : extreme - close(i);
        if (against > depth * 0.35) clean = false;
      }
      for (let i = R; i <= end; i++) if (close(i) < lo(B) + depth * 0.5) clean = false;
      if (!clean || near / (R - L - 1) > 0.4) continue;

      const confirmed = close(end) > hi(L);
      const at = (i: number, v: number): Pt => ({ i, price: s * v });
      const points = [at(L, hi(L)), at(B, lo(B)), at(R, hi(R))];
      const rim = price(s * hi(L));
      bestDepth = depth;
      best = {
        name: inverse ? "V-Top" : "V-Bottom",
        bias: inverse ? "BEARISH" : "BULLISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [points, [at(L, hi(L)), at(end, hi(L))]],
        touches: points,
        confirm: `${confirmed ? "Closed" : "Close"} ${inverse ? "below" : "above"} ${rim}`,
        fail: `Close ${inverse ? "above" : "below"} ${price(s * (hi(L) - depth * 0.5))}`,
      };
    }
    if (best) out.push(best);
  }
  return out;
}

  // --------------------------------------------------
  // BROADENING FORMATION
  // Higher highs + lower lows
  // --------------------------------------------------
    out.push(...broadeningFormation(c, highs, lows, atr));
  const bh = highs.filter(p => p.i >= end - 55).slice(-3);
  const bl = lows.filter(p => p.i >= end - 55).slice(-3);

  if (false && bh.length === 3 && bl.length === 3) {
    const expanding =
      bh[1]!.price > bh[0]!.price + atr * 0.25 &&
      bh[2]!.price > bh[1]!.price + atr * 0.25 &&
      bl[1]!.price < bl[0]!.price - atr * 0.25 &&
      bl[2]!.price < bl[1]!.price - atr * 0.25;

    if (
      expanding &&
      bh[2]!.i - bh[0]!.i >= 12 &&
      bl[2]!.i - bl[0]!.i >= 12
    ) {
      const upperSlope =
        (bh[2]!.price - bh[0]!.price) /
        (bh[2]!.i - bh[0]!.i);

      const lowerSlope =
        (bl[2]!.price - bl[0]!.price) /
        (bl[2]!.i - bl[0]!.i);

      const upperNow =
        bh[2]!.price + upperSlope * (end - bh[2]!.i);

      const lowerNow =
        bl[2]!.price + lowerSlope * (end - bl[2]!.i);

      const bullishBreak = last.close > upperNow;
      const bearishBreak = last.close < lowerNow;
      const confirmed = bullishBreak || bearishBreak;

      out.push({
        name: "Broadening Formation",
        bias: bullishBreak
          ? "BULLISH"
          : bearishBreak
            ? "BEARISH"
            : "NEUTRAL",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [
          [bh[0]!, bh[1]!, bh[2]!, {
            i: end, price: upperNow
          }],
          [bl[0]!, bl[1]!, bl[2]!, {
            i: end, price: lowerNow
          }]
        ],
        touches: [...bh, ...bl].sort((a, b) => a.i - b.i),
        confirm: confirmed
          ? bullishBreak
            ? `close above ${price(upperNow)}`
            : `close below ${price(lowerNow)}`
          : `close outside ${price(lowerNow)} - ${price(upperNow)}`,
        fail: confirmed
          ? bullishBreak
            ? `close below ${price(lowerNow)}`
            : `close above ${price(upperNow)}`
          : "close outside the opposite boundary"
      });
    }
  }

  // --------------------------------------------------
  // DIAMOND TOP / DIAMOND BOTTOM
  // First expanding, then contracting
  // --------------------------------------------------
  const dh = highs.filter(p => p.i >= end - 65).slice(-4);
  const dl = lows.filter(p => p.i >= end - 65).slice(-4);

  if (dh.length === 4 && dl.length === 4) {
    const expansion =
      dh[1]!.price > dh[0]!.price + atr * 0.2 &&
      dl[1]!.price < dl[0]!.price - atr * 0.2;

    const contraction =
      dh[3]!.price < dh[2]!.price - atr * 0.2 &&
      dl[3]!.price > dl[2]!.price + atr * 0.2;

    const earlyWidth =
      Math.max(dh[0]!.price, dh[1]!.price) -
      Math.min(dl[0]!.price, dl[1]!.price);

    const lateWidth =
      Math.max(dh[2]!.price, dh[3]!.price) -
      Math.min(dl[2]!.price, dl[3]!.price);

    const validDiamond =
      expansion &&
      contraction &&
      earlyWidth > atr * 3 &&
      lateWidth > atr &&
      earlyWidth > lateWidth * 1.15 &&
      dh[3]!.i - dh[0]!.i >= 15 &&
      dl[3]!.i - dl[0]!.i >= 15;

    if (validDiamond) {
      const upperSlope =
        (dh[3]!.price - dh[0]!.price) /
        (dh[3]!.i - dh[0]!.i);

      const lowerSlope =
        (dl[3]!.price - dl[0]!.price) /
        (dl[3]!.i - dl[0]!.i);

      const upperNow =
        dh[3]!.price + upperSlope * (end - dh[3]!.i);

      const lowerNow =
        dl[3]!.price + lowerSlope * (end - dl[3]!.i);

      const priorStart = Math.max(0, dh[0]!.i - 12);
      const priorMove =
        c[dh[0]!.i]!.close - c[priorStart]!.close;

      const top = priorMove > atr * 2;
      const bottom = priorMove < -atr * 2;

      if (top || bottom) {
        const confirmed = top
          ? last.close < lowerNow
          : last.close > upperNow;

        out.push({
          name: top ? "Diamond Top" : "Diamond Bottom",
          bias: top ? "BEARISH" : "BULLISH",
          status: confirmed ? "CONFIRMED" : "FORMING",
          lines: [
            [dh[0]!, dh[1]!, dh[2]!, dh[3]!, {
              i: end, price: upperNow
            }],
            [dl[0]!, dl[1]!, dl[2]!, dl[3]!, {
              i: end, price: lowerNow
            }]
          ],
          touches: [...dh, ...dl].sort((a, b) => a.i - b.i),
          confirm: confirmed
            ? top
              ? `close below ${price(lowerNow)}`
              : `close above ${price(upperNow)}`
            : top
              ? `close below ${price(lowerNow)}`
              : `close above ${price(upperNow)}`,
          fail: top
            ? `close above ${price(upperNow)}`
            : `close below ${price(lowerNow)}`
        });
      }
    }
  }

  return out;
}
// ======================================================================
// ROUNDING TOP / ROUNDING BOTTOM (parabola fit on the last 40 closes)
// ======================================================================
function detectRounding(c: PCandle[], atr: number): Detected[] {
  const n = 40;
  const end = c.length - 1;
  const from = end - n + 1;
  if (from < 0) return [];
  const y = c.slice(from).map((v) => v.close);
  const x = y.map((_, i) => (i - (n - 1) / 2) / ((n - 1) / 2)); // -1 ... 1
  const sum = (f: (i: number) => number): number => x.reduce((t, _, i) => t + f(i), 0);
  const x2 = sum((i) => x[i]! ** 2), x4 = sum((i) => x[i]! ** 4);
  const sy = sum((i) => y[i]!), sxy = sum((i) => x[i]! * y[i]!), sx2y = sum((i) => x[i]! ** 2 * y[i]!);
  const a = (n * sx2y - x2 * sy) / (n * x4 - x2 * x2);
  const b = sxy / x2;
  const k0 = (sy - a * x2) / n;
  const mean = sy / n;
  const ssRes = sum((i) => (y[i]! - (a * x[i]! ** 2 + b * x[i]! + k0)) ** 2);
  const ssTot = sum((i) => (y[i]! - mean) ** 2);
  if (!(ssTot > 0) || 1 - ssRes / ssTot < 0.8 || a === 0) return [];
  const vertex = -b / (2 * a);
  if (Math.abs(vertex) > 0.4) return []; // the turn must be near the middle
  const s = a > 0 ? 1 : -1; // 1 = bottom, -1 = top
  if (Math.abs(a) < atr * 3) return []; // too shallow
  const rim = (s === 1 ? Math.max : Math.min)(...y.slice(0, 6));
  const last = y[n - 1]!;
  const confirmed = (last - rim) * s > 0;
  if (confirmed && y.slice(0, -4).slice(n / 2).some((v) => (v - rim) * s > 0)) return []; // old breakout
  if (!confirmed && Math.abs(last - rim) > atr * 2) return [];
  const touches: Pt[] = [0, Math.round(((vertex + 1) / 2) * (n - 1)), n - 1].map((i) => ({ i: i + from, price: y[i]! }));
  return [{
    name: s === 1 ? "Rounding Bottom" : "Rounding Top",
    bias: s === 1 ? "BULLISH" : "BEARISH",
    status: confirmed ? "CONFIRMED" : "FORMING",
    lines: [y.map((_, i) => ({ i: i + from, price: a * x[i]! ** 2 + b * x[i]! + k0 })), [{ i: from, price: rim }, { i: end, price: rim }]],
    touches,
    confirm: confirmed ? `closed ${s === 1 ? "above" : "below"} the rim ${price(rim)}` : `close ${s === 1 ? "above" : "below"} ${price(rim)}`,
    fail: `close ${s === 1 ? "below" : "above"} ${price(k0 - (b * b) / (4 * a))}`,
  }];
}

// ======================================================================
// THREE FALLING PEAKS / THREE RISING VALLEYS
// ======================================================================
function detectSwingSeries(c: PCandle[], highs: Pt[], lows: Pt[], atr: number): Detected[] {
  const end = c.length - 1;
  const last = c[end]!;
  const out: Detected[] = [];
  for (const top of [true, false]) {
    const p = (top ? highs : lows).slice(-3);
    if (p.length !== 3) continue;
    const a = p[0]!;
    const b = p[1]!;
    const d = p[2]!;
    if (d.i - a.i < 15 || end - d.i > 20) continue;
    const step = atr * 0.5;
    const stepped = top
      ? b.price < a.price - step && d.price < b.price - step
      : b.price > a.price + step && d.price > b.price + step;
    if (!stepped) continue;
    // "comparable" rallies: total slide is limited so it is not just a trend
    if (Math.abs(a.price - d.price) > atr * 6) continue;
    let ext = top ? Infinity : -Infinity;
    for (let i = a.i; i <= d.i; i++) {
      ext = top ? Math.min(ext, c[i]!.low) : Math.max(ext, c[i]!.high);
    }
    const confirmed = top ? last.close < ext : last.close > ext;
    out.push({
      name: top ? "Three Falling Peaks" : "Three Rising Valleys",
      bias: top ? "BEARISH" : "BULLISH",
      status: confirmed ? "CONFIRMED" : "FORMING",
      lines: [[a, b, d]],
      touches: p,
      confirm: confirmed ? "Pattern confirmation candle has closed" : `close ${top ? "below" : "above"} ${price(ext)}`,
      fail: `close ${top ? "above" : "below"} ${price(a.price)}`,
    });
  }
  return out;
}

// ---- Head & Shoulders and Cup & Handle: strict shape rules, drawn as arcs ----

/** U / dome from a to b whose tip is at p (one point per candle). */
function arc(a: Pt, p: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  for (let i = a.i; i <= b.i; i++) {
    const side = i <= p.i ? a : b;
    const t = side.i === p.i ? 0 : (i - p.i) / (side.i - p.i);
    out.push({ i, price: p.price + (side.price - p.price) * t * t });
  }
  return out;
}

function headShoulders(c: PCandle[], swingHighs: Pt[], swingLows: Pt[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  for (const inverse of [false, true]) {
    // the inverse pattern is the same test on a mirrored chart
    const s = inverse ? -1 : 1;
    const top = (i: number): number => (inverse ? -c[i]!.low : c[i]!.high);
    const bottom = (i: number): number => (inverse ? -c[i]!.high : c[i]!.low);
    const close = (i: number): number => s * c[i]!.close;
    const peaks = (inverse ? swingLows : swingHighs).map((p) => ({ i: p.i, v: s * p.price }));
    const lowest = (from: number, to: number): { i: number; v: number } => {
      let m = { i: from, v: bottom(from) };
      for (let i = from + 1; i <= to; i++) if (bottom(i) < m.v) m = { i, v: bottom(i) };
      return m;
    };
    let best: Detected | null = null;
    let bestScore = 0;
    for (const L of peaks) for (const H of peaks) for (const R of peaks) {
      if (!(L.i + 5 <= H.i && H.i + 5 <= R.i) || end - R.i > 10 || L.i < 8) continue;
      const ratio = (H.i - L.i) / (R.i - H.i);
      if (ratio < 0.5 || ratio > 2) continue;
      const n1 = lowest(L.i, H.i);
      const n2 = lowest(H.i, R.i);
      const slope = (n2.v - n1.v) / (n2.i - n1.i);
      const neck = (i: number): number => n1.v + slope * (i - n1.i);
      const height = H.v - neck(H.i);
      const left = L.v - neck(L.i);
      const right = R.v - neck(R.i);
      if (height < atr * 3 || Math.abs(n2.v - n1.v) > height * 0.35) continue;
      // both shoulders are real bumps, clearly below the head and close to each other
      if (Math.min(left, right) < height * 0.3 || Math.max(left, right) > height * 0.75) continue;
      if (Math.abs(L.v - R.v) > height * 0.15 || H.v - Math.max(L.v, R.v) < Math.max(atr * 1.2, H.v * 0.03)) continue;
      let clean = true;
      for (let i = L.i; i <= R.i; i++) if (i !== H.i && top(i) >= H.v) clean = false;
      // a reversal needs a trend to reverse
      if (!clean || lowest(Math.max(0, L.i - 25), L.i).v > Math.min(n1.v, n2.v) - height * 0.2) continue;

      let breakAt = -1;
      for (let i = R.i + 1; i <= end; i++) {
        if (top(i) > R.v + atr * 0.25) clean = false;
        if (breakAt < 0 && close(i) < neck(i)) breakAt = i;
      }
      if (!clean || (breakAt >= 0 && end - breakAt > 4)) continue;
      const score = height - Math.abs(L.v - R.v);
      if (score <= bestScore) continue;
      bestScore = score;

      let start = L.i - 1;
      while (start > Math.max(0, L.i - (n1.i - L.i) * 2) && bottom(start) > neck(start)) start--;
      let stop = R.i + 1;
      while (stop < end && bottom(stop) > neck(stop)) stop++;
      const at = (i: number, v: number): Pt => ({ i, price: s * v });
      const N1 = at(n1.i, n1.v);
      const N2 = at(n2.i, n2.v);
      const confirmed = breakAt >= 0 && close(end) < neck(end);
      best = {
        name: inverse ? "Inverse Head & Shoulders" : "Head & Shoulders",
        bias: inverse ? "BULLISH" : "BEARISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [
          arc(at(start, neck(start)), at(L.i, L.v), N1),
          arc(N1, at(H.i, H.v), N2),
          arc(N2, at(R.i, R.v), at(stop, neck(stop))),
          [at(start, neck(start)), at(end, neck(end))],
        ],
        touches: [at(L.i, L.v), N1, at(H.i, H.v), N2, at(R.i, R.v)],
        confirm: `${confirmed ? "Closed" : "Close"} ${inverse ? "above" : "below"} ${price(s * neck(end))}`,
        fail: `Close ${inverse ? "below" : "above"} ${price(s * R.v)}`,
      };
    }
    if (best) out.push(best);
  }
  return out;
}

function cupHandle(c: PCandle[], swingHighs: Pt[], swingLows: Pt[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  for (const inverse of [false, true]) {
    const s = inverse ? -1 : 1;
    const top = (i: number): number => (inverse ? -c[i]!.low : c[i]!.high);
    const bottom = (i: number): number => (inverse ? -c[i]!.high : c[i]!.low);
    const close = (i: number): number => s * c[i]!.close;
    const rims = (inverse ? swingLows : swingHighs).map((p) => ({ i: p.i, v: s * p.price }));
    let best: Detected | null = null;
    let bestScore = 0;
    for (const L of rims) for (const R of rims) {
      const width = R.i - L.i;
      const handle = end - R.i;
      if (width < 20 || handle < 4 || handle > Math.min(25, width * 0.6)) continue;
      let B = { i: L.i + 1, v: bottom(L.i + 1) };
      for (let i = L.i + 2; i < R.i; i++) if (bottom(i) < B.v) B = { i, v: bottom(i) };
      const rim = Math.min(L.v, R.v);
      const depth = rim - B.v;
      const depthRatio = depth / Math.max(Math.abs(rim), atr);
      const where = (B.i - L.i) / width;
      // Standard screening band: cup depth is 12%-33% of the rim price.
      if (depth < atr * 4 || depthRatio < 0.12 || depthRatio > 0.33 ||
          Math.abs(L.v - R.v) > Math.abs(rim) * 0.06 || where < 0.25 || where > 0.75) continue;
      // rounded, not V shaped: a V spends one third of its time in the bottom third, a cup much more
      let low = 0;
      let above = 0;
      for (let i = L.i + 1; i < R.i; i++) {
        if (close(i) < B.v + depth / 3) low++;
        if (close(i) > Math.max(L.v, R.v)) above++;
      }
      if (above > 0 || low / (width - 1) < 0.42) continue;

      let H = { i: R.i + 1, v: bottom(R.i + 1) };
      let breakAt = -1;
      for (let i = R.i + 1; i <= end; i++) {
        if (breakAt < 0 && close(i) > R.v) breakAt = i;
        if (breakAt < 0 && bottom(i) < H.v) H = { i, v: bottom(i) };
      }
      const drop = R.v - H.v;
      if (drop < depth * 0.1 || drop > depth * 0.5 || (breakAt >= 0 && end - breakAt > 4)) continue;
      if (close(end) < H.v) continue;
      const score = depth + width * atr * 0.05;
      if (score <= bestScore) continue;
      bestScore = score;

      const at = (i: number, v: number): Pt => ({ i, price: s * v });
      const confirmed = breakAt >= 0 && close(end) > R.v;
      best = {
        name: inverse ? "Inverted Cup & Handle" : "Cup & Handle",
        bias: inverse ? "BEARISH" : "BULLISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [
          arc(at(L.i, L.v), at(B.i, B.v), at(R.i, R.v)),
          arc(at(R.i, R.v), at(H.i, H.v), at(end, Math.max(H.v, Math.min(R.v, close(end))))),
          [at(L.i, R.v), at(end, R.v)],
        ],
        touches: [at(L.i, L.v), at(B.i, B.v), at(R.i, R.v), at(H.i, H.v)],
        confirm: `${confirmed ? "Closed" : "Close"} ${inverse ? "below" : "above"} ${price(s * R.v)}`,
        fail: `Close ${inverse ? "above" : "below"} ${price(s * H.v)}`,
      };
    }
    if (best) out.push(best);
  }
  return out;
                       }
// V-BOTTOM: two tops at the same level, one sharp bottom. V-TOP is the mirror.
function vPatterns(c: PCandle[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  for (const inverse of [false, true]) {
    const s = inverse ? -1 : 1; // V-Top is the same test on a mirrored chart
    const hi = (i: number): number => (inverse ? -c[i]!.low : c[i]!.high);
    const lo = (i: number): number => (inverse ? -c[i]!.high : c[i]!.low);
    const close = (i: number): number => s * c[i]!.close;
    let best: Detected | null = null;
    let bestDepth = 0;
    for (let B = Math.max(3, end - 19); B <= end - 3; B++) {
      let max = hi(B - 1);
      for (let i = Math.max(0, B - 15); i < B; i++) max = Math.max(max, hi(i));
      // left top = the last candle before the drop that is still within 10% of the high
      let L = B - 1;
      while (L > Math.max(0, B - 15) && hi(L) < max - (max - lo(B)) * 0.1) L--;
      const depth = hi(L) - lo(B);
      if (B - L < 3 || depth < atr * 4 || depth <= bestDepth) continue;
      let lowest = true;
      for (let i = L; i <= end; i++) if (lo(i) < lo(B)) lowest = false;
      if (!lowest) continue;

      // right top: first candle that gets back to the left top (within 10% of depth)
      let R = B + 1;
      while (R <= end && hi(R) < hi(L) - depth * 0.1) R++;
      if (R > end || hi(R) > hi(L) + depth * 0.1 || end - R > 4) continue;
      const legs = (B - L) / (R - B);
      if (R - B < 3 || R - B > 15 || legs < 0.6 || legs > 1.67) continue;

      // sharp turn: little time near the bottom, no big move against either leg
      let near = 0;
      let extreme = close(L);
      let clean = true;
      for (let i = L + 1; i < R; i++) {
        if (close(i) < lo(B) + depth / 3) near++;
        if (i === B) extreme = close(B);
        extreme = i < B ? Math.min(extreme, close(i)) : Math.max(extreme, close(i));
        const against = i < B ? close(i) - extreme : extreme - close(i);
        if (against > depth * 0.35) clean = false;
      }
      for (let i = R; i <= end; i++) if (close(i) < lo(B) + depth * 0.5) clean = false;
      if (!clean || near / (R - L - 1) > 0.4) continue;

      const confirmed = close(end) > hi(L);
      const at = (i: number, v: number): Pt => ({ i, price: s * v });
      const points = [at(L, hi(L)), at(B, lo(B)), at(R, hi(R))];
      const rim = price(s * hi(L));
      bestDepth = depth;
      best = {
        name: inverse ? "V-Top" : "V-Bottom",
        bias: inverse ? "BEARISH" : "BULLISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [points, [at(L, hi(L)), at(end, hi(L))]],
        touches: points,
        confirm: `${confirmed ? "Closed" : "Close"} ${inverse ? "below" : "above"} ${rim}`,
        fail: `Close ${inverse ? "above" : "below"} ${price(s * (hi(L) - depth * 0.5))}`,
      };
    }
    if (best) out.push(best);
  }
  return out;
        }
