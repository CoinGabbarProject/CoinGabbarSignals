import { detectStrictPatterns } from "../shared/strictPatterns";

export type PatternCandle = { time: number; open: number; high: number; low: number; close: number };
export type ChartPattern = {
  name: string;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  lines: { time: number; value: number }[][];
};

/** Strongest strict pattern on the signal chart, using closed candles only. */
export function findChartPattern(candles: PatternCandle[]): ChartPattern | null {
  const n = candles.length;
  if (n < 2) return null;
  const interval = candles[n - 1]!.time - candles[n - 2]!.time;
  const closed = candles.filter((x) => x.time + interval <= Date.now() / 1000);
  const p = detectStrictPatterns(closed)[0];
  if (!p) return null;
  return {
    name: `${p.name} · ${p.status === "CONFIRMED" ? "Confirmed" : "Forming"}`,
    bias: p.bias,
    lines: p.lines.map((l) => l.map((x) => ({ time: closed[x.i]!.time, value: x.price }))),
  };
}
