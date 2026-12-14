export type PatternCandle = { time: number; open: number; high: number; low: number; close: number };
export type PatternPoint = { time: number; value: number };
export type ChartPattern = {
  name: string;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  lines: PatternPoint[][];
};

/** Finds one pattern in the last 60 candles and returns the lines to draw for it. */
export function findChartPattern(candles: PatternCandle[]): ChartPattern | null {
  const c = candles.slice(-60);
  if (c.length < 20) return null;

  const at = (i: number): PatternCandle => c[i]!;
  const end = c.length - 1;
  const atr = c.reduce((sum, x) => sum + x.high - x.low, 0) / c.length;
  if (!(atr > 0)) return null;

  // swing highs / lows: higher (or lower) than 3 candles on each side
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = 3; i < c.length - 3; i++) {
    const near = c.slice(i - 3, i + 4).filter((x) => x !== at(i));
    if (near.every((x) => at(i).high > x.high)) highs.push(i);
    if (near.every((x) => at(i).low < x.low)) lows.push(i);
  }

  const [h1, h2] = highs.slice(-2);
  const [l1, l2] = lows.slice(-2);
  const point = (i: number, value: number): PatternPoint => ({ time: at(i).time, value });

  // Double Top
  if (h1 !== undefined && h2 !== undefined && h2 - h1 >= 8 && Math.abs(at(h1).high - at(h2).high) <= atr * 0.6) {
    let mid = h1;
    for (let i = h1; i <= h2; i++) if (at(i).low < at(mid).low) mid = i;
    const top = Math.min(at(h1).high, at(h2).high);
    if (top - at(mid).low >= atr * 2 && c.slice(h2 + 1).every((x) => x.high <= Math.max(at(h1).high, at(h2).high))) {
      return {
        name: "Double Top",
        bias: "BEARISH",
        lines: [
          [point(h1, at(h1).high), point(mid, at(mid).low), point(h2, at(h2).high), point(end, at(end).close)],
          [point(mid, at(mid).low), point(end, at(mid).low)],
        ],
      };
    }
  }

  // Double Bottom
  if (l1 !== undefined && l2 !== undefined && l2 - l1 >= 8 && Math.abs(at(l1).low - at(l2).low) <= atr * 0.6) {
    let mid = l1;
    for (let i = l1; i <= l2; i++) if (at(i).high > at(mid).high) mid = i;
    const bottom = Math.max(at(l1).low, at(l2).low);
    if (at(mid).high - bottom >= atr * 2 && c.slice(l2 + 1).every((x) => x.low >= Math.min(at(l1).low, at(l2).low))) {
      return {
        name: "Double Bottom",
        bias: "BULLISH",
        lines: [
          [point(l1, at(l1).low), point(mid, at(mid).high), point(l2, at(l2).low), point(end, at(end).close)],
          [point(mid, at(mid).high), point(end, at(mid).high)],
        ],
      };
    }
  }

  // Trend lines: triangle, wedge, channel, range
  if (h1 === undefined || h2 === undefined || l1 === undefined || l2 === undefined) return null;

  const upSlope = (at(h2).high - at(h1).high) / (h2 - h1);
  const dnSlope = (at(l2).low - at(l1).low) / (l2 - l1);
  const upper = (i: number): number => at(h1).high + upSlope * (i - h1);
  const lower = (i: number): number => at(l1).low + dnSlope * (i - l1);
  const start = Math.min(h1, l1);

  // lines must not have crossed, and price must still be near the shape
  const last = at(end).close;
  if (upper(end) <= lower(end) || last > upper(end) + atr * 2 || last < lower(end) - atr * 2) return null;

  // a slope counts as flat if it moves less than 1.5 ATR over 30 candles
  const dir = (s: number): -1 | 0 | 1 => (s * 30 > atr * 1.5 ? 1 : s * 30 < -atr * 1.5 ? -1 : 0);
  const u = dir(upSlope);
  const d = dir(dnSlope);
  const narrowing = upper(end) - lower(end) < (upper(start) - lower(start)) * 0.75;

  let name = "";
  let bias: ChartPattern["bias"] = "NEUTRAL";
  if (u === -1 && d === 1) name = "Symmetrical Triangle";
  else if (u === 0 && d === 1) { name = "Ascending Triangle"; bias = "BULLISH"; }
  else if (u === -1 && d === 0) { name = "Descending Triangle"; bias = "BEARISH"; }
  else if (u === 1 && d === 1) {
    name = narrowing ? "Rising Wedge" : "Rising Channel";
    bias = narrowing ? "BEARISH" : "BULLISH";
  } else if (u === -1 && d === -1) {
    name = narrowing ? "Falling Wedge" : "Falling Channel";
    bias = narrowing ? "BULLISH" : "BEARISH";
  } else if (u === 0 && d === 0) name = "Range";
  else name = "Broadening";

  return {
    name,
    bias,
    lines: [
      [point(start, upper(start)), point(end, upper(end))],
      [point(start, lower(start)), point(end, lower(end))],
    ],
  };
}
