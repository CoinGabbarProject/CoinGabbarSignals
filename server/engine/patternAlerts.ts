import type { Db } from "mongodb";
import type { Candle, Timeframe } from "../../shared/market.js";
import { detectStrictPatterns } from "../../shared/strictPatterns.js";
import type { Detected } from "../../shared/strictPatterns.js";
import type { MarketData } from "./marketData.js";
import { tgSend, usd } from "./tracker.js";
import type { TgResult } from "./tracker.js";

type Status = "CONFIRMED" | "FORMING";

export type PatternAlertConfig = {
  enabled: boolean;
  intervalMs: number;
  timeframes: Timeframe[];
  statuses: Status[];
  exclude: string[];
  candlePatterns: boolean;
  maxPerRun: number;
};

const ALL_TF: readonly Timeframe[] = ["5m", "15m", "30m", "1H", "4H", "1D"];
const TF_WEIGHT: Record<string, number> = { "1D": 6, "4H": 5, "1H": 4, "30m": 3, "15m": 2, "5m": 1 };

const list = (raw: string | undefined, fallback: string): string[] =>
  (raw && raw.trim() ? raw : fallback).split(",").map((s) => s.trim()).filter(Boolean);

export function loadPatternAlertConfig(env: NodeJS.ProcessEnv = process.env): PatternAlertConfig {
  const tfs = list(env.PATTERN_ALERT_TIMEFRAMES, "1H,4H,1D").filter((t): t is Timeframe => (ALL_TF as readonly string[]).includes(t));
  const statuses = list(env.PATTERN_ALERT_STATUS, "CONFIRMED,FORMING").map((s) => s.toUpperCase()).filter((s): s is Status => s === "CONFIRMED" || s === "FORMING");
  const n = (raw: string | undefined, d: number, min: number, max: number): number => {
    const v = Number(raw);
    return raw !== undefined && raw !== "" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.trunc(v))) : d;
  };
  return {
    enabled: ["1", "true", "yes"].includes((env.PATTERN_ALERTS_ENABLED || "").toLowerCase()),
    intervalMs: n(env.PATTERN_ALERT_INTERVAL_MS, 300_000, 60_000, 86_400_000),
    timeframes: tfs.length ? tfs : ["1H", "4H", "1D"],
    statuses: statuses.length ? statuses : ["CONFIRMED", "FORMING"],
    exclude: list(env.PATTERN_ALERT_EXCLUDE, "Doji,Inside Bar,Outside Bar,Narrow Range 7 (NR7)").map((s) => s.toLowerCase()),
    candlePatterns: (env.PATTERN_ALERT_CANDLES ?? "true").toLowerCase() !== "false",
    maxPerRun: n(env.PATTERN_ALERT_MAX_PER_RUN, 8, 1, 50),
  };
}

/** Chart patterns have drawn lines. Candle patterns (Engulfing, Hammer, Morning Star ...) have none. */
export const isCandlePattern = (p: Detected): boolean => p.lines.length === 0;

export function isImportant(p: Detected, cfg: PatternAlertConfig): boolean {
  if (!cfg.statuses.includes(p.status)) return false;
  if (cfg.exclude.includes(p.name.toLowerCase())) return false;
  if (isCandlePattern(p)) return cfg.candlePatterns && p.status === "CONFIRMED";
  return true;
}

/** Same pattern on the same swing points = same key. A new status (FORMING then CONFIRMED) is a new alert. */
export function patternKey(symbol: string, tf: string, p: Detected, candles: Candle[]): string {
  const lastIdx = p.touches.length ? Math.max(...p.touches.map((t) => t.i)) : candles.length - 1;
  const ts = candles[lastIdx]?.timestamp ?? lastIdx;
  return `${symbol}|${tf}|${p.name}|${p.bias}|${p.status}|${ts}`;
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function formatPatternAlert(symbol: string, tf: string, p: Detected, lastPrice: number): string {
  const dot = p.bias === "BULLISH" ? "🟢" : p.bias === "BEARISH" ? "🔴" : "⚪";
  const state = p.status === "CONFIRMED" ? "✅ CONFIRMED" : "⏳ FORMING";
  return [
    `${dot} <b>${esc(symbol.replace(/USDT$/, ""))}/USDT</b> · ${esc(tf)}`,
    `📐 <b>${esc(p.name)}</b> · ${p.bias}`,
    state,
    `Price: ${usd(lastPrice)}`,
    `${p.status === "CONFIRMED" ? "Confirmed" : "Confirms on"}: ${esc(cap(p.confirm))}`,
    `Fails if: ${esc(cap(p.fail))}`,
    "Pattern alert only, not a trade signal.",
  ].join("\n");
}

/** Remembers which alerts were already delivered, so a restart or the next scan never repeats them. */
export interface PatternSeen {
  has(key: string): Promise<boolean>;
  add(key: string): Promise<void>;
}

export class MemoryPatternSeen implements PatternSeen {
  keys = new Set<string>();
  async has(key: string): Promise<boolean> { return this.keys.has(key); }
  async add(key: string): Promise<void> { this.keys.add(key); }
}

export class MongoPatternSeen implements PatternSeen {
  private readonly col;
  constructor(db: Db) { this.col = db.collection<{ _id: string; at: Date }>("pattern_alerts"); }
  /** Old keys expire after 14 days. */
  async ensureIndexes(): Promise<void> { await this.col.createIndex({ at: 1 }, { expireAfterSeconds: 14 * 86_400 }); }
  async has(key: string): Promise<boolean> { return (await this.col.countDocuments({ _id: key }, { limit: 1 })) > 0; }
  async add(key: string): Promise<void> { await this.col.updateOne({ _id: key }, { $setOnInsert: { at: new Date() } }, { upsert: true }); }
}

type Candidate = { symbol: string; tf: Timeframe; p: Detected; key: string; price: number };
type Log = { info: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };

export interface PatternAlertDeps {
  market: MarketData;
  seen: PatternSeen;
  send?: (text: string) => Promise<TgResult>;
  now?: () => number;
  log?: Log;
}

export class PatternAlertService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly local = new Set<string>();   // backup if the database write fails
  private readonly send: (text: string) => Promise<TgResult>;
  private readonly now: () => number;
  private readonly log: Log;

  constructor(private readonly deps: PatternAlertDeps, private readonly cfg: PatternAlertConfig, private readonly symbols: string[]) {
    this.send = deps.send ?? tgSend;
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? { info: (m) => console.log(m), warn: (m) => console.warn(m), error: (m) => console.error(m) };
  }

  private async isSeen(key: string): Promise<boolean> {
    if (this.local.has(key)) return true;
    try { return await this.deps.seen.has(key); } catch (e) { this.log.warn(`[patterns] seen-check failed: ${e instanceof Error ? e.message : String(e)}`); return false; }
  }

  private async markSeen(key: string): Promise<void> {
    this.local.add(key);
    if (this.local.size > 5000) this.local.delete(this.local.values().next().value as string);
    try { await this.deps.seen.add(key); } catch (e) { this.log.warn(`[patterns] could not save alert marker: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** One scan: detect, filter, send what is new. Returns counts, useful for tests and logs. */
  async runOnce(): Promise<{ found: number; sent: number; failed: number }> {
    const result = { found: 0, sent: 0, failed: 0 };
    if (this.running) return result;
    if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
      this.log.warn("[patterns] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID missing, pattern alerts are off");
      return result;
    }
    this.running = true;
    try {
      const candidates: Candidate[] = [];
      for (const tf of this.cfg.timeframes) {
        for (let i = 0; i < this.symbols.length; i += 3) {
          const batch = this.symbols.slice(i, i + 3);
          const settled = await Promise.allSettled(batch.map(async (symbol) => {
            const candles = await this.deps.market.getCandles(symbol, tf, 100, this.now());   // closed candles only
            const last = candles[candles.length - 1];
            if (!last) return [] as Candidate[];
            return detectStrictPatterns(candles)
              .filter((p) => isImportant(p, this.cfg))
              .map((p) => ({ symbol, tf, p, key: patternKey(symbol, tf, p, candles), price: last.close }));
          }));
          settled.forEach((r, k) => {
            if (r.status === "fulfilled") candidates.push(...r.value);
            else this.log.warn(`[patterns] ${batch[k]} ${tf}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
          });
        }
      }
      result.found = candidates.length;

      const fresh: Candidate[] = [];
      for (const c of candidates) if (!(await this.isSeen(c.key))) fresh.push(c);
      // Confirmed first, then the higher timeframe, then by symbol name
      fresh.sort((a, b) =>
        Number(b.p.status === "CONFIRMED") - Number(a.p.status === "CONFIRMED") ||
        (TF_WEIGHT[b.tf] ?? 0) - (TF_WEIGHT[a.tf] ?? 0) ||
        a.symbol.localeCompare(b.symbol));

      for (const c of fresh.slice(0, this.cfg.maxPerRun)) {
        const r = await this.send(formatPatternAlert(c.symbol, c.tf, c.p, c.price));
        if (r === "sent") { await this.markSeen(c.key); result.sent++; }
        else if (r === "off") break;
        else result.failed++;                       // not marked, so the next scan tries again
      }
      if (result.sent || result.failed) this.log.info(`[patterns] found ${result.found}, sent ${result.sent}, failed ${result.failed}`);
      return result;
    } finally {
      this.running = false;
    }
  }

  start(firstDelayMs = 15_000): void {
    if (this.timer) return;
    const tick = (): void => { void this.runOnce().catch((e) => this.log.error(`[patterns] scan failed: ${e instanceof Error ? e.message : String(e)}`)); };
    setTimeout(tick, firstDelayMs).unref();
    this.timer = setInterval(tick, this.cfg.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}
