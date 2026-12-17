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
  found.push(...detectClassicalPatterns(c, swingHighs, swingLows, atr).filter((d) => !/Head|Cup/.test(d.name)));
  found.push(...headShoulders(c, swingHighs, swingLows, atr), ...cupHandle(c, swingHighs, swingLows, atr));

  for (const top of [true, false]) {
    const d = doublePattern(c, top ? swingHighs : swingLows, top, atr);
    if (d) found.push(d);
  }
  found.push(...detectCandlePatterns(c, atr));
  found.push(...detectRounding(c, atr));
    found.push(...detectSwingSeries(c, swingHighs, swingLows, atr));

  // Additional classical structures: V reversals, broadening and diamonds
  found.push(
    ...detectExpansionPatterns(c, swingHighs, swingLows, atr)
  );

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

// ======================================================================
// MULTI-CANDLE PATTERNS (2 to 5 candles). Single-candle patterns are not used.
// ======================================================================
function detectCandlePatterns(c: PCandle[], atr: number): Detected[] {
  const end = c.length - 1;
  const out: Detected[] = [];
  const body = (x: PCandle): number => Math.abs(x.close - x.open);

  // Every rule is written once for the bullish side. For the bearish side the prices are mirrored.
  for (const s of [1, -1]) {
    const m: PCandle[] = s === 1 ? c : c.map((x) => ({ open: -x.open, close: -x.close, high: -x.low, low: -x.high }));
    const k = m[end]!, p = m[end - 1]!, q = m[end - 2]!, r = m[end - 4]!;
    const green = (x: PCandle): boolean => x.close > x.open;
    const red = (x: PCandle): boolean => x.close < x.open;
    const long = (x: PCandle): boolean => body(x) >= atr * 0.8;
    const mid = (x: PCandle): number => (x.open + x.close) / 2;
    // move of the 6 candles before the pattern, seen from the mirrored side
    const prior = (first: number): number => m[first - 1]!.close - m[first - 7]!.close;
    const fell = (first: number): boolean => prior(first) < -atr * 1.5;
    const rose = (first: number): boolean => prior(first) > atr * 1.5;

    const add = (bull: string, bear: string, bars: number, stopLow: number): void => {
      const touches: Pt[] = [];
      for (let i = end - bars + 1; i <= end; i++) touches.push({ i, price: c[i]!.close });
      out.push({
        name: s === 1 ? bull : bear, bias: s === 1 ? "BULLISH" : "BEARISH", status: "CONFIRMED",
        lines: [], touches, confirm: "candle has closed",
        fail: `close ${s === 1 ? "below" : "above"} ${price(Math.abs(stopLow))}`,
      });
    };

    // 2 candles
    if (red(p) && green(k) && k.open <= p.close && k.close >= p.open &&
        body(k) >= body(p) * 1.2 && long(k) && body(p) >= atr * 0.2 && fell(end - 1)) {
      add("Bullish Engulfing", "Bearish Engulfing", 2, Math.min(k.low, p.low));
    }
    // Crypto trades 24/7, so there is no real gap: the open only has to be at or below the last close.
    if (red(p) && long(p) && green(k) && k.open <= p.close + atr * 0.05 &&
        k.close > mid(p) && k.close < p.open && fell(end - 1)) {
      add("Piercing Line", "Dark Cloud Cover", 2, Math.min(k.low, p.low));
    }

    // 3 candles
    if (red(q) && long(q) && body(p) <= body(q) * 0.3 && Math.max(p.open, p.close) <= q.close + atr * 0.1 &&
        green(k) && body(k) >= atr * 0.6 && k.close > mid(q) && fell(end - 2)) {
      add("Morning Star", "Evening Star", 3, Math.min(q.low, p.low, k.low));
    }
    if ([q, p, k].every((x) => green(x) && body(x) >= atr * 0.5 && x.high - x.close <= body(x) * 0.3) &&
        p.close > q.close && k.close > p.close &&
        p.open > q.open && p.open <= q.close && k.open > p.open && k.open <= p.close && !rose(end - 2)) {
      add("Three White Soldiers", "Three Black Crows", 3, q.low);
    }
    if (red(q) && long(q) && green(p) && p.open >= q.close && p.close <= q.open &&
        body(p) <= body(q) * 0.6 && green(k) && k.close > q.open && fell(end - 2)) {
      add("Three Inside Up", "Three Inside Down", 3, Math.min(q.low, p.low));
    }
    if (red(q) && body(q) >= atr * 0.2 && green(p) && p.open <= q.close && p.close >= q.open &&
        body(p) >= body(q) * 1.2 && long(p) && green(k) && k.close > p.close && fell(end - 2)) {
      add("Three Outside Up", "Three Outside Down", 3, Math.min(q.low, p.low));
    }

    // 5 candles
    const pause = m.slice(end - 3, end);
    if (green(r) && long(r) && pause.every((x) => body(x) <= body(r) * 0.5 && x.high <= r.high && x.low >= r.low) &&
        pause[2]!.close < pause[0]!.open && green(k) && long(k) && k.close > r.high && rose(end - 4)) {
      add("Rising Three Methods", "Falling Three Methods", 5, Math.min(...pause.map((x) => x.low)));
    }
  }
  return out;
}


// ======================================================================
// V-TOP / V-BOTTOM / BROADENING / DIAMOND PATTERNS
// ======================================================================

function detectExpansionPatterns(
  c: PCandle[],
  highs: Pt[],
  lows: Pt[],
  atr: number
): Detected[] {
  const end = c.length - 1;
  const last = c[end]!;
  const out: Detected[] = [];

  // --------------------------------------------------
  // V-TOP / V-BOTTOM
  // --------------------------------------------------
  const recentHigh = highs.filter(p => p.i >= end - 15).slice(-1)[0];
  const recentLow = lows.filter(p => p.i >= end - 15).slice(-1)[0];

  if (recentHigh) {
    const from = Math.max(0, recentHigh.i - 12);
    const startPrice = c[from]!.low;
    const rise = recentHigh.price - startPrice;
    const fall = recentHigh.price - last.close;

    if (
      recentHigh.i < end &&
      rise >= atr * 3 &&
      fall >= atr * 2 &&
      fall >= rise * 0.35
    ) {
      const trigger = recentHigh.price - rise * 0.5;
      const confirmed = last.close < trigger;

      out.push({
        name: "V-Top",
        bias: "BEARISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [[
          { i: from, price: startPrice },
          recentHigh,
          { i: end, price: last.close }
        ]],
        touches: [
          { i: from, price: startPrice },
          recentHigh,
          { i: end, price: last.close }
        ],
        confirm: confirmed
          ? `closed below reversal level ${price(trigger)}`
          : `close below ${price(trigger)}`,
        fail: `close above ${price(recentHigh.price + atr * 0.25)}`
      });
    }
  }

  if (recentLow) {
    const from = Math.max(0, recentLow.i - 12);
    const startPrice = c[from]!.high;
    const fall = startPrice - recentLow.price;
    const rise = last.close - recentLow.price;

    if (
      recentLow.i < end &&
      fall >= atr * 3 &&
      rise >= atr * 2 &&
      rise >= fall * 0.35
    ) {
      const trigger = recentLow.price + fall * 0.5;
      const confirmed = last.close > trigger;

      out.push({
        name: "V-Bottom",
        bias: "BULLISH",
        status: confirmed ? "CONFIRMED" : "FORMING",
        lines: [[
          { i: from, price: startPrice },
          recentLow,
          { i: end, price: last.close }
        ]],
        touches: [
          { i: from, price: startPrice },
          recentLow,
          { i: end, price: last.close }
        ],
        confirm: confirmed
          ? `closed above reversal level ${price(trigger)}`
          : `close above ${price(trigger)}`,
        fail: `close below ${price(recentLow.price - atr * 0.25)}`
      });
    }
  }

  // --------------------------------------------------
  // BROADENING FORMATION
  // Higher highs + lower lows
  // --------------------------------------------------
  const bh = highs.filter(p => p.i >= end - 55).slice(-3);
  const bl = lows.filter(p => p.i >= end - 55).slice(-3);

  if (bh.length === 3 && bl.length === 3) {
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
      if (Math.abs(L.v - R.v) > height * 0.3 || H.v - Math.max(L.v, R.v) < atr * 1.2) continue;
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
      const where = (B.i - L.i) / width;
      if (depth < atr * 4 || Math.abs(L.v - R.v) > depth * 0.25 || where < 0.25 || where > 0.75) continue;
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
