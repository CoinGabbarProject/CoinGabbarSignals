// Turns a confirmed pattern Trading Call into a normal engine signal, so the existing tracker follows it.
import type { Timeframe } from "../../shared/market.js";
import type { TechnicalScore, TradingCall } from "../../shared/patternCall.js";
import type { FinalSignal } from "../models/signal.js";
import { EXECUTION_TF } from "./marketData.js";
import { sendPatternImage } from "./patternImage.js";
import { MAX_OPEN_PER_DIRECTION, serial } from "./scanner.js";
import type { SignalStore } from "./store.js";
import { tgPair, tgSend, usd } from "./tracker.js";

export const PATTERN_STRATEGY = "PATTERN-1";

const TF_MS: Record<Timeframe, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000, "1H": 3_600_000,
  "4H": 14_400_000, "1D": 86_400_000, "1W": 604_800_000, "1M": 2_592_000_000,
};
const ENTRY_WINDOW_CANDLES = 5; // entry must fill within this many candles
const ENTRY_ZONE_R = 0.25;      // entry zone = entry ± 0.25 × risk

export interface PatternCallInput {
  symbol: string;
  timeframe: Timeframe;
  pattern: string;
  price: number;
  technical: TechnicalScore;
    call: TradingCall;
    id?: string;
  shape?: { { touches: { t: number; price: number }[]; lines: { t: number; price: number }[][] };
}

/** Remembers which calls were already published. claim() returns false for a repeat. */
export interface CallClaims {
  claim(id: string): Promise<boolean>;
  release(id: string): Promise<void>;
}

export function toSignal(x: PatternCallInput, now: number): FinalSignal {
  const { call, technical, timeframe: tf } = x;
  const side = call.side === "LONG" ? 1 : -1;
  const risk = Math.abs(call.entry - call.stop);
  const tp3 = Number((call.entry + side * risk * 4).toPrecision(6));
  const zone = risk * ENTRY_ZONE_R;
  const at = new Date(now).toISOString();
  const reason = `${x.pattern} pattern confirmed (${tf}) · Technical score ${technical.score}/100`;
  return {
    id: `PAT-${x.symbol}-${tf}-${call.side}-${call.calledAt}`,
    symbol: x.symbol,
    exchange: "okx",
    marketType: "swap",
    direction: call.side,
    status: "ACTIVE",
    entered: false,
    timeframe: { primary: tf, confirmation: "none", execution: EXECUTION_TF[tf] },
    market: { currentPrice: x.price, "24hChange": 0, volume: 0, volatility: 0 },
    entry: {
      min: call.entry - zone,
      max: call.entry + zone,
      ideal: call.entry,
      trigger: `${x.pattern} breakout`,
      expiry: new Date(now + TF_MS[tf] * ENTRY_WINDOW_CANDLES).toISOString(),
    },
    stopLoss: { price: call.stop, method: "PATTERN", reason: "Pattern invalidation level" },
    takeProfit: { tp1: call.tp1, tp2: call.tp2, tp3: tp3 > 0 ? tp3 : null },
    riskReward: { tp1: 2, tp2: 3, tp3: 4, weighted: 3 },
    score: {
      total: call.confidence, marketContext: 0, trendMTF: 0, structure: 0, liquiditySR: 0,
      volumeMomentum: 0, derivativesOrderbook: 0, newsFundamentals: 0, riskExecution: 0,
    },
    technical: { pattern: x.pattern, ...technical },
    structure: {}, liquidity: {}, derivatives: {}, marketContext: {},
    reasoning: {
      primaryReason: reason,
      confirmations: [technical.trend, technical.rsi, technical.volume, technical.sr].map((p) => p.note),
      conflicts: [],
      warnings: [],
      invalidation: `Price beyond ${call.stop}`,
    },
    dataQuality: { status: "FRESH", timestamp: at, sources: ["okx"] },
    strategy: { version: PATTERN_STRATEGY, scoring: "pattern", core: "pattern", smc: "", liq: "", minScore: 60 },
    events: [],
    timestamps: { createdAt: at, updatedAt: at, closedAt: null },
  };
}

export function publishPatternSignal(
  x: PatternCallInput,
  store: SignalStore,
  claims: CallClaims,
  now = Date.now()
): Promise<boolean> {
  // serial(): never race the engine scanner for the same coin.
  return serial(async () => {
    const signal = toSignal(x, now);
    // Same rules as engine signals: one open trade per coin + timeframe, limited trades per direction.
    if ((await store.findActive(x.symbol, x.timeframe)).length > 0) return false;
    const sameSide = (await store.listTrackable()).filter(
      (s) => s.direction === signal.direction && s.timeframe.primary === x.timeframe && !s.outcome?.closed
    );
    if (sameSide.length >= MAX_OPEN_PER_DIRECTION) return false;
    if (!(await claims.claim(signal.id))) return false;
    try {
      await store.insertSignal(signal);
    } catch (e) {
      await claims.release(signal.id);
      throw e;
    }
        void sendPatternImage(x);
    void tgSend(`🧩 <b>NEW PATTERN SIGNAL</b>\n\n${tgPair(signal)}\n📐 ${x.pattern}\n⭐ Confidence: <b>${signal.score.total}%</b>\n\n📍 Entry: ${usd(signal.entry.min)} – ${usd(signal.entry.max)}\n🛑 SL: ${usd(signal.stopLoss.price)}\n🎯 TP1: ${usd(signal.takeProfit.tp1)}\n🎯 TP2: ${usd(signal.takeProfit.tp2)}\n🎯 TP3: ${usd(signal.takeProfit.tp3)}\n\n⚠️ Not financial advice. Use proper risk management.`);
    return true;
  });
}
