
import { Router } from "express";
import type { Candle, Timeframe } from "../../shared/market.js";
import { createMarketData } from "../engine/okxMarketData.js";

const router = Router();
const market = createMarketData();

const TIMEFRAMES: Timeframe[] = [
  "5m", "15m", "30m", "1H", "4H", "1D"
];

type FoundPattern = {
  symbol: string;
  pattern: string;
  bias: "BULLISH" | "BEARISH";
  timeframe: string;
  confidence: number;
  price: number;
  detectedAt: number;
};

function detectPatterns(
  symbol: string,
  candles: Candle[],
  timeframe: Timeframe
): FoundPattern[] {
  const c = candles.slice(-80);
  if (c.length < 30) return [];

  const found: FoundPattern[] = [];
  const last = c[c.length - 1];

  const add = (
    pattern: string,
    bias: "BULLISH" | "BEARISH",
    confidence: number
  ) => {
    found.push({
      symbol,
      pattern,
      bias,
      timeframe,
      confidence,
      price: last.close,
      detectedAt: Date.now()
    });
  };

  const highs = c.slice(-30).map(x => x.high);
  const lows = c.slice(-30).map(x => x.low);

  const max = Math.max(...highs);
  const min = Math.min(...lows);

  const highRange = (max - min) / Math.max(min, 1e-12);

  // Double Top / Double Bottom
  const peaks: number[] = [];
  const bottoms: number[] = [];

  for (let i = 2; i < c.length - 2; i++) {
    if (
      c[i].high > c[i - 1].high &&
      c[i].high > c[i - 2].high &&
      c[i].high > c[i + 1].high &&
      c[i].high > c[i + 2].high
    ) peaks.push(i);

    if (
      c[i].low < c[i - 1].low &&
      c[i].low < c[i - 2].low &&
      c[i].low < c[i + 1].low &&
      c[i].low < c[i + 2].low
    ) bottoms.push(i);
  }

  const p1 = peaks.at(-2);
  const p2 = peaks.at(-1);

  if (p1 !== undefined && p2 !== undefined && p2 - p1 >= 5) {
    const a = c[p1].high;
    const b = c[p2].high;
    const tolerance = Math.abs(a - b) / ((a + b) / 2);

    if (tolerance <= 0.015 && last.close < Math.min(a, b)) {
      add("Double Top", "BEARISH", 75);
    }
  }

  const b1 = bottoms.at(-2);
  const b2 = bottoms.at(-1);

  if (b1 !== undefined && b2 !== undefined && b2 - b1 >= 5) {
    const a = c[b1].low;
    const b = c[b2].low;
    const tolerance = Math.abs(a - b) / ((a + b) / 2);

    if (tolerance <= 0.015 && last.close > Math.max(a, b)) {
      add("Double Bottom", "BULLISH", 75);
    }
  }

  // Triangle / wedge detection
  const first = c.slice(-20, -10);
  const second = c.slice(-10);

  const avg = (arr: Candle[], key: "high" | "low") =>
    arr.reduce((sum, x) => sum + x[key], 0) / arr.length;

  const highChange =
    (avg(second, "high") - avg(first, "high")) / last.close;

  const lowChange =
    (avg(second, "low") - avg(first, "low")) / last.close;

  if (highChange < -0.004 && lowChange > 0.004) {
    add("Symmetrical Triangle", "BULLISH", 65);
  } else if (
    Math.abs(highChange) < 0.004 &&
    lowChange > 0.004
  ) {
    add("Ascending Triangle", "BULLISH", 70);
  } else if (
    highChange < -0.004 &&
    Math.abs(lowChange) < 0.004
  ) {
    add("Descending Triangle", "BEARISH", 70);
  } else if (
    highChange < -0.004 &&
    lowChange < -0.004 &&
    highChange > lowChange
  ) {
    add("Falling Wedge", "BULLISH", 65);
  } else if (
    highChange > 0.004 &&
    lowChange > 0.004 &&
    highChange < lowChange
  ) {
    add("Rising Wedge", "BEARISH", 65);
  }

  // Bullish / Bearish Engulfing
  const prev = c[c.length - 2];

  const bullishEngulfing =
    prev.close < prev.open &&
    last.close > last.open &&
    last.open <= prev.close &&
    last.close >= prev.open;

  const bearishEngulfing =
    prev.close > prev.open &&
    last.close < last.open &&
    last.open >= prev.close &&
    last.close <= prev.open;

  if (bullishEngulfing) {
    add("Bullish Engulfing", "BULLISH", 80);
  }

  if (bearishEngulfing) {
    add("Bearish Engulfing", "BEARISH", 80);
  }

  return found;
}

// GET /api/v1/patterns?timeframe=1H
router.get("/patterns", async (req, res) => {
  const timeframe = String(req.query.timeframe || "1H") as Timeframe;

  if (!TIMEFRAMES.includes(timeframe)) {
    return res.status(400).json({
      success: false,
      error: "Invalid timeframe"
    });
  }

  const symbols = [
    ...new Set(
      (process.env.SCAN_SYMBOLS || "")
        .split(",")
        .map(x => x.trim().toUpperCase())
        .filter(x => /^[A-Z0-9]{5,20}$/.test(x))
    )
  ];

  if (!symbols.length) {
    return res.status(503).json({
      success: false,
      error: "No scan symbols configured"
    });
  }

  const patterns: FoundPattern[] = [];

  // Limit concurrency to protect exchange API rate limits.
  for (let i = 0; i < symbols.length; i += 3) {
    const batch = symbols.slice(i, i + 3);

    const results = await Promise.allSettled(
      batch.map(async symbol => {
        const candles = await market.getCandles(
          symbol,
          timeframe,
          100,
          Date.now()
        );

        return detectPatterns(symbol, candles, timeframe);
      })
    );

    for (const result of results) {
      if (result.status === "fulfilled") {
        patterns.push(...result.value);
      }
    }
  }

  patterns.sort(
    (a, b) => b.confidence - a.confidence
  );

  return res.json({
    success: true,
    scanned: symbols.length,
    timeframe,
    count: patterns.length,
    patterns
  });
});

export default router;
