import type { Candle } from "./market.js";
import { calcIndicators, calcLevels } from "./indicators.js";
import type { PatternResult } from "./patterns/types.js";

export type CallBias = "BULLISH" | "BEARISH" | "NEUTRAL";
export type TechnicalPart = { score: number; note: string }; // score: 0-25
export type TechnicalScore = {
  direction: CallBias;
  score: number; // 0-100, measured in the pattern's direction
  trend: TechnicalPart;
  rsi: TechnicalPart;
  volume: TechnicalPart;
  sr: TechnicalPart;
};
export type TradingCall = {
  side: "LONG" | "SHORT";
  entry: number;
  stop: number;
  tp1: number;
  tp2: number;
  confidence: number;
  /** Open time of the breakout candle. */
  calledAt: number;
};

const MIN_SCORE = 60;     // technical score needed for a call
const MAX_CALL_AGE = 5;   // candles since breakout
const MAX_RISK_ATR = 5;   // stop further than this = no call
const MIN_RISK_ATR = 0.5; // very tight stops are widened to this

const price = (n: number): number => Number(n.toPrecision(6));

/** Last number in the text, e.g. "Close beyond invalidation 1.2e-7". */
function levelFrom(text: string): number | null {
  const m = text.match(/\d+(?:\.\d+)?(?:e-?\d+)?/gi);
  const n = m ? Number(m[m.length - 1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function buildPatternCall(
  candles: Candle[],
  p: PatternResult
): { technical: TechnicalScore; call: TradingCall | null; callNote: string } | null {
  const ind = calcIndicators(candles);
  const last = candles[candles.length - 1];
  if (!ind || !last) return null;

  const lastIndex = candles.length - 1;
  const anchor = p.status === "CONFIRMED"
    ? Math.min(lastIndex, Math.max(0, p.anchor ?? lastIndex))
    : lastIndex;
  const breakout = candles[anchor]!;
  const atr = ind.atr.value;
  const levels = calcLevels(candles);

  const before = candles.slice(Math.max(0, anchor - 20), anchor);
  const avgVol = before.reduce((a, c) => a + c.volume, 0) / (before.length || 1);
  const volRatio = avgVol > 0 ? breakout.volume / avgVol : 0;

  const scoreSide = (side: 1 | -1): TechnicalScore => {
    const long = side === 1;

    // Trend
    let trend = 0;
    if ((last.close - ind.ema50) * side > 0) trend += 8;
    if ((ind.ema20 - ind.ema50) * side > 0) trend += 10;
    if (ind.sma200 === null) trend += 3;
    else if ((last.close - ind.sma200) * side > 0) trend += 7;

    // RSI (mirrored for shorts)
    const r = long ? ind.rsi.value : 100 - ind.rsi.value;
    const rsi = r >= 50 && r <= 70 ? 25 : r > 70 && r <= 80 ? 12 : r >= 45 && r < 50 ? 10 : r > 80 ? 5 : 0;

    // Volume of the breakout candle; halved if the candle closed against the side
    let volume = volRatio >= 1.5 ? 25 : volRatio >= 1.2 ? 18 : volRatio >= 1 ? 12 : volRatio >= 0.7 ? 6 : 0;
    if ((breakout.close - breakout.open) * side < 0) volume = Math.round(volume / 2);

    // Support / Resistance: room ahead (15) + backing behind (10)
    const ahead = long ? levels.nearestResistance?.price : levels.nearestSupport?.price;
    const behind = long ? levels.nearestSupport?.price : levels.nearestResistance?.price;
    const room = ahead === undefined ? Infinity : Math.abs(ahead - last.close) / atr;
    const back = behind === undefined ? Infinity : Math.abs(last.close - behind) / atr;
    const sr = (room >= 2 ? 15 : room >= 1 ? 10 : 3) + (back <= 2 ? 10 : back < Infinity ? 5 : 0);

    return {
      direction: "NEUTRAL",
      score: trend + rsi + volume + sr,
      trend: {
        score: trend,
        note: ind.ema20 > ind.ema50 ? "EMA20 above EMA50" : "EMA20 below EMA50",
      },
      rsi: { score: rsi, note: `RSI ${ind.rsi.value.toFixed(1)}` },
      volume: { score: volume, note: `${volRatio.toFixed(2)}x average` },
      sr: {
        score: sr,
        note: room === Infinity
          ? `No ${long ? "resistance" : "support"} ahead`
          : `${long ? "Resistance" : "Support"} ${room.toFixed(1)} ATR away`,
      },
    };
  };

  const bull = scoreSide(1);
  const bear = scoreSide(-1);
  const direction: CallBias =
    bull.score >= MIN_SCORE && bull.score > bear.score ? "BULLISH"
    : bear.score >= MIN_SCORE && bear.score > bull.score ? "BEARISH"
    : "NEUTRAL";

  const chosen = p.bias === "BULLISH" ? bull : p.bias === "BEARISH" ? bear : bull.score >= bear.score ? bull : bear;
  const technical: TechnicalScore = { ...chosen, direction };
  const none = (callNote: string) => ({ technical, call: null, callNote });

  if (p.bias === "NEUTRAL") return none("Pattern direction is neutral");
  if (p.status !== "CONFIRMED") return none("Waiting for pattern confirmation");
  if (direction !== p.bias) return none(`Technicals do not confirm ${p.bias.toLowerCase()} (${technical.score}/100)`);
  if (lastIndex - anchor > MAX_CALL_AGE) return none("Breakout is too old");

  const side = p.bias === "BULLISH" ? 1 : -1;
  const entry = breakout.close;
  const fail = levelFrom(p.fail);
  if (fail === null || (entry - fail) * side <= 0) return none("No valid stop level");

  const risk = Math.max(Math.abs(entry - fail), atr * MIN_RISK_ATR);
  if (risk > atr * MAX_RISK_ATR) return none("Stop is too far from entry");

  const stop = entry - side * risk;
  const tp1 = entry + side * risk * 2;
  const tp2 = entry + side * risk * 3;
  if (tp2 <= 0) return none("Target is not valid");

  // Do not give a call if price already reached SL or TP1 after the breakout.
  for (const c of candles.slice(anchor + 1)) {
    if ((side === 1 ? c.low <= stop : c.high >= stop)) return none("Stop loss already hit");
    if ((side === 1 ? c.high >= tp1 : c.low <= tp1)) return none("TP1 already reached");
  }

  const confidence = p.score ? Math.round(technical.score * 0.6 + p.score * 0.4) : technical.score;

  return {
    technical,
    call: {
      side: side === 1 ? "LONG" : "SHORT",
      entry: price(entry),
      stop: price(stop),
      tp1: price(tp1),
      tp2: price(tp2),
      confidence: Math.max(0, Math.min(100, confidence)),
      calledAt: breakout.timestamp,
    },
    callNote: "",
  };
}
