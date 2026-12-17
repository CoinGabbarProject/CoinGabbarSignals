
import { Router } from "express";
import type { Candle, Timeframe } from "../../shared/market.js";
import { createMarketData } from "../engine/okxMarketData.js";
import { loadScanConfig } from "../config/env.js";
import { detectStrictPatterns } from "../../shared/strictPatterns.js";

import {
  calcIndicators,
  calcAdvanced,
  calcFib,
  calcATR,
} from "../../shared/indicators.js";

import {
  calcSmc,
  describeSmc,
} from "../../shared/smc.js";

const router = Router();
const market = createMarketData(undefined, true); // wait out an exchange rate limit instead of failing

const TIMEFRAMES: Timeframe[] = [
  "5m", "15m", "30m", "1H", "4H", "1D"
];

const MAX_AGE = 10; // older patterns are not shown

type FoundPattern = {
  symbol: string;
  pattern: string;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  status: "CONFIRMED" | "FORMING";
  confirm: string;
  fail: string;
  points: number;
  timeframe: string;
  price: number;
    detectedAt: number;
  age: number;
};

function detectPatterns(
  symbol: string,
  candles: Candle[],
  timeframe: Timeframe
): FoundPattern[] {
  const last = candles[candles.length - 1];
  if (!last) return [];

    return detectStrictPatterns(candles)
    // age = candles closed since the pattern's last point (0 = latest candle)
    .map(p => ({ p, age: p.touches.length ? candles.length - 1 - Math.max(...p.touches.map(t => t.i)) : 0 }))
    .filter(x => x.age <= MAX_AGE)
    .map(({ p, age }) => ({
      symbol,
      pattern: p.name,
      bias: p.bias,
      status: p.status,
      confirm: p.confirm,
      fail: p.fail,
      points: p.touches.length,
      timeframe,
      price: last.close,
      // open time of the last closed candle: the chart rebuilds the same window from it
      detectedAt: last.timestamp,
      age
    }));
}

type Scan = { patterns: FoundPattern[]; failed: number; error: string };

const CACHE_MS = 3 * 60_000;
const cache = new Map<Timeframe, { at: number; scan: Promise<Scan> }>();

async function scanAll(symbols: string[], timeframe: Timeframe): Promise<Scan> {
  const out: Scan = { patterns: [], failed: 0, error: "" };

  // Limit concurrency to protect exchange API rate limits.
  for (let i = 0; i < symbols.length; i += 3) {
    const results = await Promise.allSettled(
      symbols.slice(i, i + 3).map(async symbol => {
        const candles = await market.getCandles(symbol, timeframe, 100, Date.now());
        return detectPatterns(symbol, candles, timeframe);
      })
    );

    for (const result of results) {
      if (result.status === "fulfilled") {
        out.patterns.push(...result.value);
      } else {
        out.failed++;
        out.error = result.reason instanceof Error ? result.reason.message : String(result.reason);
      }
    }
  }

  out.patterns.sort(
    (a, b) => a.age - b.age || Number(b.status === "CONFIRMED") - Number(a.status === "CONFIRMED")
  );
  if (out.failed) console.warn(`[patterns api] ${timeframe}: ${out.failed}/${symbols.length} coins failed: ${out.error}`);
  return out;
}

// GET /api/v1/patterns?timeframe=1H
router.get("/patterns", async (req, res) => {
  const timeframe = String(req.query.timeframe || "1H") as Timeframe;

  if (!TIMEFRAMES.includes(timeframe)) {
    return res.status(400).json({ success: false, error: "Invalid timeframe" });
  }

  const { symbols } = loadScanConfig();

  if (!symbols.length) {
    return res.status(503).json({ success: false, error: "No scan symbols configured" });
  }

  // Visitors arriving together share one scan.
  let entry = cache.get(timeframe);
  if (!entry || Date.now() - entry.at > CACHE_MS) {
    entry = { at: Date.now(), scan: scanAll(symbols, timeframe) };
    cache.set(timeframe, entry);
  }
  const { patterns, failed, error } = await entry.scan;
  if (failed) cache.delete(timeframe); // never keep an incomplete result

  if (failed === symbols.length) {
    return res.status(503).json({ success: false, error: `Market data unavailable: ${error}` });
  }

  return res.json({
    success: true,
    scanned: symbols.length - failed,
    failed,
    timeframe,
    count: patterns.length,
    patterns
  });
});

export default router;
