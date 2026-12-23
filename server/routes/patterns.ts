
import { Router } from "express";
import { getMongoDB } from "../db/mongodb.js";
import type { Candle, Timeframe } from "../../shared/market.js";
import { createMarketData } from "../engine/okxMarketData.js";
import { loadScanConfig } from "../config/env.js";
import { detectStrictPatterns } from "../../shared/strictPatterns.js";
import type { Detected } from "../../shared/strictPatterns.js";
import { buildPatternCall } from "../../shared/patternCall.js";
import { createMarketData as createDerivativesData } from "../engine/okxMarketData.js";
import { publishPatternSignal } from "../engine/patternSignals.js";
import { MongoSignalStore } from "../engine/mongoStore.js";
import type { TechnicalScore, TradingCall } from "../../shared/patternCall.js";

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
  "5m", "15m", "30m", "1H", "4H", "1D", "1W", "1M"
];

const MAX_AGE = 10; // older patterns are not shown

type PatternAnalysis = {
  technical?: TechnicalScore;
  call?: TradingCall | null;
  callNote?: string;
  category: string;
  duration: number;
  strength: number;
  indicators: {
    rsi: number | null;
    rsiZone: string;
    macd: string;
    macdHistogram: number | null;
    ema20: number | null;
    ema50: number | null;
    sma200: number | null;
    adx: number | null;
    adxStrength: string;
    atr: number | null;
    vwap: number | null;
    bollinger: string;
    stochRsi: number | null;
  };
  volume: {
    current: number;
    average20: number;
    ratio: number;
    status: string;
    obv: number | null;
    divergence: string;
  };
  structure: Record<string, unknown> | null;
  supportResistance: {
    support: number | null;
    resistance: number | null;
  };
  fibonacci: {
    pocketMin: number;
    pocketMax: number;
    retrace: number;
    inPocket: boolean;
  } | null;
  risk: {
    entry: number;
    stop: number;
    target1: number;
    target2: number;
    riskPercent: number;
    rewardPercent: number;
    riskReward: number;
  };
};

type FoundPattern = {
  id: string;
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
    score: number;
  analysis: PatternAnalysis | null;
  /** Exact swing points and lines found at scan time (timestamps), so the chart can always redraw the pattern. */
  shape: { touches: { t: number; price: number }[]; lines: { t: number; price: number }[][] };
};

function getPatternCategory(name: string): string {
  const n = name.toLowerCase();

  if (/double|triple|head|shoulder|rounding|v-top|v-bottom|diamond|1-2-3/.test(n)) {
    return "REVERSAL";
  }

  if (/flag|pennant|cup|channel/.test(n)) {
    return "CONTINUATION";
  }

  if (/triangle|wedge|rectangle|broadening/.test(n)) {
    return "CONSOLIDATION";
  }

  return "CANDLE / OTHER";
}

function buildPatternAnalysis(
  candles: Candle[],
  bias: "BULLISH" | "BEARISH" | "NEUTRAL",
  confirm: string,
  fail: string,
  points: number
): PatternAnalysis | null {
  if (candles.length < 60) return null;

  const last = candles[candles.length - 1]!;

  const indicators = calcIndicators(candles);
  const advanced = calcAdvanced(candles);

  if (!indicators || !advanced) return null;

  const atr = indicators.atr.value;

  const smc = calcSmc(candles, atr);

  const side = bias === "BULLISH" ? 1 : -1;

  const fib = bias === "NEUTRAL"
    ? null
    : calcFib(candles, side);

  // Volume analysis
  const previousVolumes = candles
    .slice(-21, -1)
    .map(c => c.volume);

  const average20 = previousVolumes.length
    ? previousVolumes.reduce((a, b) => a + b, 0) / previousVolumes.length
    : 0;

  const volumeRatio = average20 > 0
    ? last.volume / average20
    : 0;

  // Confirmation / invalidation prices
  const extractPrice = (value: string): number | null => {
    const match = value.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;

    const n = Number(match[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const entry = extractPrice(confirm) ?? last.close;

  const support = advanced.levels.nearestSupport?.price ?? null;
  const resistance = advanced.levels.nearestResistance?.price ?? null;

  const stop = bias === "BULLISH"
    ? extractPrice(fail) ?? support ?? entry - atr * 1.5
    : bias === "BEARISH"
      ? extractPrice(fail) ?? resistance ?? entry + atr * 1.5
      : entry;

  const risk = Math.abs(entry - stop);

  const direction = bias === "BULLISH" ? 1 : bias === "BEARISH" ? -1 : 0;

  const target1 = entry + direction * risk * 2;
  const target2 = entry + direction * risk * 3;

  const riskPercent = entry > 0 ? risk / entry * 100 : 0;

  const rewardPercent = entry > 0
    ? Math.abs(target1 - entry) / entry * 100
    : 0;

  // Confluence score. This is NOT a historical win rate.
  let strength = 40;

  if (bias === "BULLISH" && indicators.ema20 > indicators.ema50) strength += 10;
  if (bias === "BEARISH" && indicators.ema20 < indicators.ema50) strength += 10;

  if (bias === "BULLISH" && indicators.macd.histogram > 0) strength += 10;
  if (bias === "BEARISH" && indicators.macd.histogram < 0) strength += 10;

  if (bias === "BULLISH" && indicators.rsi.value > 50 && indicators.rsi.value < 70) strength += 10;
  if (bias === "BEARISH" && indicators.rsi.value < 50 && indicators.rsi.value > 30) strength += 10;

  if (volumeRatio >= 1.5) strength += 10;
  if (advanced.adx.adx >= 25) strength += 5;

  if (bias !== "NEUTRAL" && smc && smc.trend === (bias === "BULLISH" ? "bullish" : "bearish")) {
    strength += 10;
  }

  strength = Math.max(0, Math.min(100, strength));

  const structure = smc
    ? describeSmc(smc, "PATTERN_SCANNER", 0, side as 1 | -1, last.close, atr)
    : null;

  return {
    category: "OTHER",
    duration: points,
    strength,

    indicators: {
      rsi: indicators.rsi.value,
      rsiZone: indicators.rsi.zone,
      macd: indicators.macd.crossover,
      macdHistogram: indicators.macd.histogram,
      ema20: indicators.ema20,
      ema50: indicators.ema50,
      sma200: indicators.sma200,
      adx: advanced.adx.adx,
      adxStrength: advanced.adx.strength,
      atr,
      vwap: indicators.vwap.value,
      bollinger: indicators.bollinger.context,
      stochRsi: advanced.stochRsi.k,
    },

    volume: {
      current: last.volume,
      average20,
      ratio: volumeRatio,
      status: volumeRatio >= 1.5
        ? "HIGH"
        : volumeRatio >= 1
          ? "NORMAL"
          : "LOW",
      obv: advanced.obv.value,
      divergence: advanced.obv.divergence,
    },

    structure,

    supportResistance: {
      support,
      resistance,
    },

    fibonacci: fib ? {
      pocketMin: fib.pocketMin,
      pocketMax: fib.pocketMax,
      retrace: fib.retrace,
      inPocket: fib.inPocket,
    } : null,

    risk: {
      entry,
      stop,
      target1,
      target2,
      riskPercent,
      rewardPercent,
      riskReward: risk > 0 ? 2 : 0,
    },
  };
}

function toShape(p: Detected, candles: Candle[]): FoundPattern["shape"] {
  const at = (i: number): number => candles[Math.min(candles.length - 1, Math.max(0, i))]!.timestamp;
  return {
    touches: p.touches.map(x => ({ t: at(x.i), price: x.price })),
    lines: p.lines.map(l => l.map(x => ({ t: at(x.i), price: x.price }))),
  };
}

function buildFound(
  symbol: string,
  candles: Candle[],
  timeframe: Timeframe,
  p: Detected
): FoundPattern {
  const last = candles[candles.length - 1]!;
  const anchorIndex = p.touches.length
    ? Math.max(...p.touches.map(t => t.i))
    : candles.length - 1;
  const age = candles.length - 1 - (p.anchor ?? anchorIndex);
  const anchorAt = candles[anchorIndex]?.timestamp ?? last.timestamp;

  const analysis = buildPatternAnalysis(
    candles,
    p.bias,
    p.confirm,
    p.fail,
    p.touches.length
  );

  if (analysis) {
        analysis.category = getPatternCategory(p.name);
    Object.assign(analysis, buildPatternCall(candles, p));
  }

  return {
    id: `${symbol}|${timeframe}|${p.name}|${p.bias}|${anchorAt}`,
    symbol,
    pattern: p.name,
    bias: p.bias,
    status: p.status,
    confirm: p.confirm,
    fail: p.fail,
    points: p.touches.length,
    timeframe,
    price: last.close,
    detectedAt: last.timestamp,
    age,
    score: p.score ?? 0,
    analysis,
    shape: toShape(p, candles),
  };
}

/** Used by the Telegram alerts: save the pattern (with its shape) before the alert goes out, so the link can draw it. */
export async function saveDetectedPattern(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  p: Detected
): Promise<void> {
  if (!candles.length) throw new Error("no candles");
  await savePatternHistory([buildFound(symbol, candles, timeframe, p)]);
}

function detectPatterns(
  symbol: string,
  candles: Candle[],
  timeframe: Timeframe
): FoundPattern[] {
  const last = candles[candles.length - 1];
  if (!last) return [];

  return detectStrictPatterns(candles)
    .map(p => buildFound(symbol, candles, timeframe, p))
    .filter(x => x.age <= MAX_AGE);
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
        const candles = await market.getCandles(symbol, timeframe, 220, Date.now());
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

// ==========================================
// PATTERN HISTORY - 30 DAY MONGODB RETENTION
// ==========================================

const HISTORY_DAYS = Math.max(
  1,
  Math.min(365, Number(process.env.PATTERN_HISTORY_DAYS) || 365)
);
const HISTORY_MS = HISTORY_DAYS * 24 * 60 * 60 * 1000;

let historyIndexesReady = false;

// Pattern ids are strings (not ObjectIds), so type the collection accordingly.
type PatternHistoryDoc = { _id: string } & Record<string, any>;
const historyCollection = () =>
  getMongoDB().collection<PatternHistoryDoc>("pattern_history");

const TF_MINUTES: Record<string, number> = {
  "5m": 5, "15m": 15, "30m": 30, "1H": 60, "4H": 240, "1D": 1440, "1W": 10080, "1M": 43200
};

async function savePatternHistory(patterns: FoundPattern[]) {
    const collection = historyCollection();
  if (!historyIndexesReady) {
    await collection.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0 }
    );

    await collection.createIndex({
      detectedAt: -1
    });

    await collection.createIndex({
      symbol: 1,
      timeframe: 1,
      status: 1
    });

    historyIndexesReady = true;
  }

  const now = new Date();

  for (const p of patterns) {
    const {
      id,
      detectedAt: candleTimestamp,
      ...patternData
    } = p;

        const existing = await collection.findOne(
      { _id: id },
      { projection: { status: 1, createdAt: 1, formingAt: 1, confirmedAt: 1 } }
    );

    // Once confirmed, a pattern stays confirmed (a later scan must not move it back to FORMING).
    const status =
      existing && (existing.status === "CONFIRMED" || existing.confirmedAt)
        ? "CONFIRMED"
        : patternData.status;

    // formingAt = when we first saw it forming, confirmedAt = when it turned CONFIRMED.
    let formingAt: Date | undefined = existing?.formingAt;
    let confirmedAt: Date | undefined = existing?.confirmedAt;

    if (existing && !formingAt && existing.status === "FORMING") {
      formingAt = existing.createdAt ?? now; // saved before this feature
    }

    if (!existing && !formingAt) {
      // The same pattern may have grown a new swing point (new id): carry over its forming time.
      const windowMs = (TF_MINUTES[patternData.timeframe] ?? 60) * 60000 * 12;
      const sibling = await collection.findOne(
        {
          _id: { $ne: id },
          symbol: patternData.symbol,
          timeframe: patternData.timeframe,
          pattern: patternData.pattern,
          bias: patternData.bias,
          status: "FORMING",
          lastSeenAt: { $gte: new Date(now.getTime() - windowMs) }
        },
        { sort: { createdAt: 1 }, projection: { formingAt: 1, createdAt: 1 } }
      );
      if (sibling) formingAt = sibling.formingAt ?? sibling.createdAt;
    }

    if (!existing && !formingAt && status === "FORMING") formingAt = now;
    if (status === "CONFIRMED" && !confirmedAt) {
      confirmedAt = existing ? (existing.status === "CONFIRMED" ? existing.createdAt ?? now : now) : now;
    }

    await collection.updateOne(
      { _id: id },
      {
        $set: {
          ...patternData,
          status,
          id,
          candleTimestamp,
          lastSeenAt: now,
          updatedAt: now,
          ...(formingAt ? { formingAt } : {}),
          ...(confirmedAt ? { confirmedAt } : {})
        },

        $setOnInsert: {
          detectedAt: now,
          expiresAt: new Date(now.getTime() + HISTORY_MS),
          createdAt: now
        }
      },
      { upsert: true }
    );
  }
}

// ==========================================
// CONFIRMED PATTERN CALLS -> ACTIVE SIGNALS
// ==========================================

async function publishCalls(symbols: string[], scannedTf: Timeframe, scanned: FoundPattern[]): Promise<void> {
  if (["false", "0", "no"].includes((process.env.PATTERN_SIGNALS_ENABLED || "true").toLowerCase())) return;

  const timeframes = (process.env.PATTERN_SIGNAL_TIMEFRAMES || "1H,4H,1D")
    .split(",")
    .map(t => t.trim() as Timeframe)
    .filter(t => TIMEFRAMES.includes(t));

  const store = new MongoSignalStore(getMongoDB());
  const sent = getMongoDB().collection<{ _id: string; at: Date }>("pattern_signal_sent");
  const claims = {
    async claim(id: string): Promise<boolean> {
      const r = await sent.updateOne({ _id: id }, { $setOnInsert: { at: new Date() } }, { upsert: true });
      return r.upsertedCount === 1;
    },
    async release(id: string): Promise<void> {
      await sent.deleteOne({ _id: id });
    },
  };

  let published = 0;
  for (const timeframe of timeframes) {
    let patterns = scanned;
    if (timeframe !== scannedTf) {
      patterns = (await scanAll(symbols, timeframe)).patterns;
      if (patterns.length) await savePatternHistory(patterns);
    }

    // Strongest call first, so it wins when one coin has several.
    const calls = patterns
      .flatMap(p => p.analysis?.call && p.analysis.technical
        ? [{ symbol: p.symbol, timeframe, pattern: p.pattern, price: p.price, id: p.id, shape: p.shape, call: p.analysis.call, technical: p.analysis.technical }]
        : [])
      .sort((a, b) => b.call.confidence - a.call.confidence);

    for (const x of calls) {
      try {
        if (await publishPatternSignal(x, store, claims)) published++;
      } catch (e) {
        console.error(`[pattern signals] ${x.symbol} ${timeframe} failed:`, e);
      }
    }
  }
  if (published) console.log(`[pattern signals] ${published} new signal(s) published`);
}

let historyCollectorRunning = false;

/**
 * Background pattern-history scan.
 * Uses the configured scan symbols and timeframe.
 */
export async function runPatternHistoryCollection(): Promise<void> {
  if (historyCollectorRunning) return;

  historyCollectorRunning = true;

  try {
    const config = loadScanConfig();
    const timeframe = (
      process.env.PATTERN_HISTORY_TIMEFRAME || config.timeframe
    ) as Timeframe;

    if (!TIMEFRAMES.includes(timeframe)) {
      throw new Error(`Invalid PATTERN_HISTORY_TIMEFRAME: ${timeframe}`);
    }

    if (!config.symbols.length) {
      throw new Error("No symbols configured for pattern history");
    }

    const result = await scanAll(config.symbols, timeframe);

    if (result.failed === config.symbols.length) {
      throw new Error(
        `All pattern-history market requests failed: ${result.error}`
      );
    }

        if (result.patterns.length > 0) {
      await savePatternHistory(result.patterns);
    }

    await publishCalls(config.symbols, timeframe, result.patterns);

    console.log(
      `[pattern history] timeframe=${timeframe}, ` +
      `scanned=${config.symbols.length - result.failed}, ` +
      `detected=${result.patterns.length}, failed=${result.failed}`
    );
  } finally {
    historyCollectorRunning = false;
  }
}

// GET /api/v1/patterns/history
// Returns the last 30 days of saved patterns.

router.get("/patterns/derivatives", async (req, res) => {
  const symbol = String(req.query.symbol || "").toUpperCase();
  if (!/^[A-Z0-9]{2,20}USDT$/.test(symbol)) {
    return res.status(400).json({ success: false, error: "Invalid symbol" });
  }
  const market = createDerivativesData();
  const [data, liquidations] = await Promise.all([
    market.getDerivatives(symbol, "1H").catch(() => null),
    market.getLiquidations?.(symbol).catch(() => null),
  ]);
  const size = (side: "long" | "short") =>
    (liquidations ?? []).filter(x => x.side === side).reduce((sum, x) => sum + x.quantity, 0);
  const total = size("long") + size("short");
  res.json({
    success: true,
    fundingRate: data?.fundingRate ?? null,
    oiChangePct: data?.oiChangePct ?? null,
    longShortRatio: data?.longShortRatio ?? null,
    longLiquidationPct: total > 0 ? (size("long") / total) * 100 : null,
  });
});

router.get("/patterns/history", async (req, res) => {
  try {
        const collection = historyCollection();
        const days = Math.min(
      HISTORY_DAYS,
      Math.max(1, Number(req.query.days) || HISTORY_DAYS)
    );

    const page = Math.max(1, Number(req.query.page) || 1);

        const limit = Math.min(
      10000,
      Math.max(1, Number(req.query.limit) || 50)
    );

    const filter: Record<string, any> = {
      detectedAt: {
        $gte: new Date(Date.now() - days * 86400000)
      }
    };

    if (req.query.symbol) {
      filter.symbol = String(req.query.symbol).toUpperCase();
    }

    if (req.query.timeframe) {
      filter.timeframe = String(req.query.timeframe);
    }

    if (req.query.bias) {
      filter.bias = String(req.query.bias).toUpperCase();
    }

    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }

    // No timeframe asked: take the newest patterns of EACH timeframe, so 5m/15m never push 1D out of the limit.
    const perTimeframe = !req.query.timeframe && page === 1;
    const [records, total] = perTimeframe ? await (async () => {
      const per = Math.max(100, Math.ceil(limit / TIMEFRAMES.length));
      const parts = await Promise.all(
        TIMEFRAMES.map(tf =>
          collection.find({ ...filter, timeframe: tf }).sort({ detectedAt: -1 }).limit(per).toArray()
        )
      );
      const merged = parts
        .flat()
        .sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime())
        .slice(0, limit);
      return [merged, await collection.countDocuments(filter)] as const;
    })() : await Promise.all([
      collection.find(filter)
        .sort({ detectedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),

      collection.countDocuments(filter)
    ]);

    res.json({
      success: true,
      days,
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
      patterns: records.map(record => ({
        ...record,
        id: String(record._id),
        detectedAt: record.candleTimestamp ?? new Date(record.detectedAt).getTime()
      }))
    });

  } catch (error) {
    console.error("[pattern history]", error);

    res.status(500).json({
      success: false,
      error: "Unable to load pattern history"
    });
  }
});

// GET /api/v1/patterns/history/:id
// Returns one exact pattern record.

router.get("/patterns/history/:id", async (req, res) => {
  try {
        const record = await historyCollection().findOne({ _id: req.params.id });

    if (!record) {
      return res.status(404).json({
        success: false,
        error: "Pattern not found or expired"
      });
    }

    res.json({
      success: true,
      pattern: {
        ...record,
        id: String(record._id),
        detectedAt: record.candleTimestamp ?? new Date(record.detectedAt).getTime()
      }
    });

  } catch (error) {
    console.error("[pattern detail]", error);

    res.status(500).json({
      success: false,
      error: "Unable to load pattern"
    });
  }
});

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

  // Save every detected pattern. Original detection date is preserved on updates.
  if (patterns.length) {
    try {
      await savePatternHistory(patterns);
    } catch (historyError) {
      console.error("[pattern history save failed]", historyError);
    }
  }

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
