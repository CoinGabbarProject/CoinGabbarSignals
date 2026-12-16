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
  found.push(...detectBarPatterns(c, atr));
  found.push(...detectSwingSeries(c, swingHighs, swingLows, atr));

  const shift = (p: Pt): Pt => ({ i: p.i + offset, price: p.price });
  return found.map((f) => ({ ...f, lines: f.lines.map((l) => l.map(shift)), touches: f.touches.map(shift) }));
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
        (p) => p.i >= a.i && (breakAt === null || p.i < breakAt) && Math.abs(p.price - val(p.i)) <= atr * 0.3,
      );
      if (touches.length < 2) continue;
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
  if (pts.length < 3) return base;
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
  if (touches.length < 2) return base;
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
    // Wedge or channel is decided on the CENTRE fit of the swing points. The drawn boundary is pushed out to the
  // wicks, which adds the same width at both ends and makes every wedge look more like a channel.
  const centreStart = (up.center + up.slope * start) - (dn.center + dn.slope * start);
  const centreEnd = (up.center + up.slope * end) - (dn.center + dn.slope * end);
  if (centreStart <= 0 || centreEnd <= 0) return null;
  const ratio = centreEnd / centreStart;
  const shrink = legShrink(highs, lows, start, (up.slope + dn.slope) / 2);
  // Both measurements must agree before a shape is named. 0.65 to 0.90 is neither a wedge nor a channel: no label rather than a wrong one.
  const narrowing = ratio < 0.65 && (shrink === null || shrink < 0.85);
  const parallel = ratio >= 0.9 && ratio <= 1.2 && (shrink === null || shrink > 0.9);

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
  // TRIPLE TOP / TRIPLE BOTTOM
  // --------------------------------------------------
  for (const top of [true, false]) {
    const swings = top ? highs : lows;
    const p = swings.slice(-3);
if (p.length !== 3) continue;



    if (p.length === 3 &&
        p[2]!.i - p[0]!.i >= 15 &&
        near(p[0]!.price, p[1]!.price) &&
        near(p[1]!.price, p[2]!.price)) {

      const middle = betweenExtreme(p[0]!.i, p[2]!.i, top);
      const outer = top
        ? Math.max(...p.map(x => x.price))
        : Math.min(...p.map(x => x.price));

      const confirmed = top
        ? last.close < middle.price
        : last.close > middle.price;

      const stillValid = top
        ? last.high <= outer + atr * 0.25
        : last.low >= outer - atr * 0.25;

      if (stillValid && Math.abs(outer - middle.price) >= atr * 2) {
        add(
          top ? "Triple Top" : "Triple Bottom",
          top ? "BEARISH" : "BULLISH",
          p,
          middle.price,
          confirmed,
          outer,
          [
            p,
            [middle, { i: end, price: middle.price }]
          ]
        );
      }
    }
  }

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
  const h = highs.slice(-2);
  const l = lows.slice(-2);

  if (h.length === 2 && l.length === 2) {
    const high1 = h[0]!;
    const high2 = h[1]!;
    const low1 = l[0]!;
    const low2 = l[1]!;

    // Bearish: lower high after a previous high.
    if (
      high2.i > low1.i &&
      high2.price < high1.price - atr * 0.25 &&
      low1.i > high1.i &&
      end - high2.i <= 20
    ) {
      const confirmed = last.close < low1.price;
      add(
        "1-2-3 Bearish Reversal",
        "BEARISH",
        [high1, low1, high2],
        low1.price,
        confirmed,
        high2.price
      );
    }

    // Bullish: higher low after a previous low.
    if (
      low2.i > high1.i &&
      low2.price > low1.price + atr * 0.25 &&
      high1.i > low1.i &&
      end - low2.i <= 20
    ) {
      const confirmed = last.close > high1.price;
      add(
        "1-2-3 Bullish Reversal",
        "BULLISH",
        [low1, high1, low2],
        high1.price,
        confirmed,
        low2.price
      );
    }
  }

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
      const isTight = consRange <= impulseRange * 0.65;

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

// ======================================================================
// BAR / CANDLESTICK PATTERNS (rules from Crypto_Chart_Patterns.xlsm)
// ======================================================================
function detectBarPatterns(c: PCandle[], atr: number): Detected[] {
  const end = c.length - 1;
  if (end < 8) return [];
  const out: Detected[] = [];
  const k = c[end]!;
  const p = c[end - 1]!;
  const q = c[end - 2]!;

  const body = (x: PCandle): number => Math.abs(x.close - x.open);
  const range = (x: PCandle): number => x.high - x.low;
  const isUp = (x: PCandle): boolean => x.close > x.open;
  const isDown = (x: PCandle): boolean => x.close < x.open;
  const upWick = (x: PCandle): number => x.high - Math.max(x.open, x.close);
  const loWick = (x: PCandle): number => Math.min(x.open, x.close) - x.low;
  const mid = (x: PCandle): number => (x.open + x.close) / 2;
  const bodyHigh = (x: PCandle): number => Math.max(x.open, x.close);
  const bodyLow = (x: PCandle): number => Math.min(x.open, x.close);
  // move of the 6 candles BEFORE the pattern starts (negative = fall)
  const priorMove = (firstBar: number): number => c[firstBar - 1]!.close - c[Math.max(0, firstBar - 7)]!.close;
  const long = (x: PCandle): boolean => body(x) >= atr * 0.8;

  const add = (
    name: string,
    bias: "BULLISH" | "BEARISH" | "NEUTRAL",
    bars: number,
    status: "CONFIRMED" | "FORMING",
    confirm: string,
    fail: string,
  ): void => {
    const touches: Pt[] = [];
    for (let i = end - bars + 1; i <= end; i++) touches.push({ i, price: c[i]!.close });
    out.push({ name, bias, status, lines: [], touches, confirm, fail });
  };

  const downBefore1 = priorMove(end) < -atr * 1.5;
  const upBefore1 = priorMove(end) > atr * 1.5;

  // ---- 1 bar ----
  if (range(k) >= atr * 0.5 && body(k) <= range(k) * 0.1 && loWick(k) < range(k) * 0.6 && upWick(k) < range(k) * 0.6) {
    add("Doji", "NEUTRAL", 1, "FORMING",
      `close above ${price(k.high)} or below ${price(k.low)}`, "a close back inside the doji range");
  }
  if (downBefore1 && body(k) > 0 && range(k) >= atr * 0.6 && loWick(k) >= body(k) * 2 && upWick(k) <= body(k) * 0.5) {
    add("Hammer", "BULLISH", 1, k.close > p.high ? "CONFIRMED" : "FORMING",
      `close above ${price(k.high)}`, `close below ${price(k.low)}`);
  }
  if (upBefore1 && body(k) > 0 && range(k) >= atr * 0.6 && loWick(k) >= body(k) * 2 && upWick(k) <= body(k) * 0.5) {
    add("Hanging Man", "BEARISH", 1, k.close < p.low ? "CONFIRMED" : "FORMING",
      `close below ${price(k.low)}`, `close above ${price(k.high)}`);
  }
  if (upBefore1 && body(k) > 0 && range(k) >= atr * 0.6 && upWick(k) >= body(k) * 2 && loWick(k) <= body(k) * 0.5 && bodyLow(k) > p.close) {
    add("Shooting Star", "BEARISH", 1, k.close < p.low ? "CONFIRMED" : "FORMING",
      `close below ${price(k.low)}`, `close above ${price(k.high)}`);
  }
  if (downBefore1 && body(k) > 0 && range(k) >= atr * 0.6 && upWick(k) >= body(k) * 2 && loWick(k) <= body(k) * 0.5 && bodyHigh(k) < p.close) {
    add("Inverted Hammer", "BULLISH", 1, "FORMING",
      `close above ${price(k.high)}`, `close below ${price(k.low)}`);
  }

  // ---- 2 bars ----
  if (k.high < p.high && k.low > p.low) {
    add("Inside Bar", "NEUTRAL", 2, "FORMING",
      `close above ${price(p.high)} or below ${price(p.low)}`, "a close back inside the mother bar");
  }
  if (k.high > p.high && k.low < p.low) {
    const bull = k.close > p.close;
    add("Outside Bar", bull ? "BULLISH" : "BEARISH", 2, "CONFIRMED",
      "candle has closed", `close ${bull ? "below" : "above"} ${price(bull ? k.low : k.high)}`);
  }
  if (priorMove(end) < -atr * 1.5 && k.low < p.low && k.close > p.close) {
    add("Key Reversal Up", "BULLISH", 2, k.close > p.high ? "CONFIRMED" : "FORMING",
      `close above ${price(p.high)}`, `close below ${price(k.low)}`);
  }
  if (priorMove(end) > atr * 1.5 && k.high > p.high && k.close < p.close) {
    add("Key Reversal Down", "BEARISH", 2, k.close < p.low ? "CONFIRMED" : "FORMING",
      `close below ${price(p.low)}`, `close above ${price(k.high)}`);
  }
  const last7 = c.slice(-7).map(range);
  if (range(k) > 0 && range(k) === Math.min(...last7) && range(k) < atr * 0.6) {
    add("Narrow Range 7 (NR7)", "NEUTRAL", 1, "FORMING",
      `close above ${price(k.high)} or below ${price(k.low)}`, "a close back inside the NR7 range");
  }
  if (long(p) && body(k) > 0) {
    // Engulfing is handled by engulfing(); Harami and Piercing / Dark cloud here
    if (isDown(p) && isUp(k) && bodyHigh(k) < bodyHigh(p) && bodyLow(k) > bodyLow(p) && body(k) <= body(p) * 0.5 && priorMove(end - 1) < -atr * 1.5) {
      add("Bullish Harami", "BULLISH", 2, "FORMING",
        `close above ${price(p.open)}`, `close below ${price(p.close)}`);
    }
    if (isUp(p) && isDown(k) && bodyHigh(k) < bodyHigh(p) && bodyLow(k) > bodyLow(p) && body(k) <= body(p) * 0.5 && priorMove(end - 1) > atr * 1.5) {
      add("Bearish Harami", "BEARISH", 2, "FORMING",
        `close below ${price(p.open)}`, `close above ${price(p.close)}`);
    }
    if (isDown(p) && isUp(k) && k.open < p.low && k.close > mid(p) && k.close < p.open && priorMove(end - 1) < -atr * 1.5) {
      add("Piercing Line", "BULLISH", 2, "CONFIRMED", "candle has closed", `close below ${price(k.low)}`);
    }
    if (isUp(p) && isDown(k) && k.open > p.high && k.close < mid(p) && k.close > p.open && priorMove(end - 1) > atr * 1.5) {
      add("Dark Cloud Cover", "BEARISH", 2, "CONFIRMED", "candle has closed", `close above ${price(k.high)}`);
    }
  }
  const tol = atr * 0.1;
  if (upBefore1 && isUp(p) && isDown(k) && Math.abs(k.high - p.high) <= tol) {
    add("Tweezer Top", "BEARISH", 2, "FORMING", `close below ${price(k.low)}`, `close above ${price(Math.max(k.high, p.high))}`);
  }
  if (downBefore1 && isDown(p) && isUp(k) && Math.abs(k.low - p.low) <= tol) {
    add("Tweezer Bottom", "BULLISH", 2, "FORMING", `close above ${price(k.high)}`, `close below ${price(Math.min(k.low, p.low))}`);
  }

  // ---- 3 bars ----
  const small = (x: PCandle): boolean => body(x) <= atr * 0.35;
  if (long(q) && small(p) && priorMove(end - 2) < -atr * 1.5 && isDown(q) && isUp(k) && bodyHigh(p) < q.close && k.close > mid(q) && body(k) >= atr * 0.6) {
    add("Morning Star", "BULLISH", 3, "CONFIRMED", "candle has closed", `close below ${price(p.low)}`);
  }
  if (long(q) && small(p) && priorMove(end - 2) > atr * 1.5 && isUp(q) && isDown(k) && bodyLow(p) > q.close && k.close < mid(q) && body(k) >= atr * 0.6) {
    add("Evening Star", "BEARISH", 3, "CONFIRMED", "candle has closed", `close above ${price(p.high)}`);
  }
  const trio = [q, p, k];
  const strong = (x: PCandle): boolean => body(x) >= atr * 0.5;
  if (trio.every((x) => isUp(x) && strong(x) && upWick(x) <= body(x) * 0.3) &&
      p.close > q.close && k.close > p.close &&
      p.open > q.open && p.open <= q.close && k.open > p.open && k.open <= p.close) {
    add("Three White Soldiers", "BULLISH", 3, "CONFIRMED", "candle has closed", `close below ${price(q.low)}`);
  }
  if (trio.every((x) => isDown(x) && strong(x) && loWick(x) <= body(x) * 0.3) &&
      p.close < q.close && k.close < p.close &&
      p.open < q.open && p.open >= q.close && k.open < p.open && k.open >= p.close) {
    add("Three Black Crows", "BEARISH", 3, "CONFIRMED", "candle has closed", `close above ${price(q.high)}`);
  }

  return out;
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
    const step = atr * 0.25;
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

