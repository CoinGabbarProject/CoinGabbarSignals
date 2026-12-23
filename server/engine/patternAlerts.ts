import type { Db } from "mongodb";
import type { Candle, Timeframe } from "../../shared/market.js";
import { detectStrictPatterns } from "../../shared/strictPatterns.js";
import { symbolToSlug } from "../../shared/coinSlug.js";
import type { Detected } from "../../shared/strictPatterns.js";
import type { MarketData } from "./marketData.js";
import { tgSend, usd } from "./tracker.js";
import { sendAlertPhoto } from "./siteShot.js";
import { alertPng } from "./patternImage.js";
import type { TgResult } from "./tracker.js";

// Pattern alerts to Telegram. Uses the same TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID as the signal alerts.
//
// Render env (all optional except the first):
//   PATTERN_ALERTS_ENABLED=true          turn the feature on
//   PATTERN_ALERT_TIMEFRAMES=1H,4H,1D    which timeframes to scan (5m,15m,30m,1H,4H,1D)
//   PATTERN_ALERT_STATUS=CONFIRMED,FORMING
//   PATTERN_ALERT_EXCLUDE=Doji,Inside Bar,Outside Bar,Narrow Range 7 (NR7)
//   PATTERN_ALERT_CANDLES=true           single / multi candle patterns (sent only when CONFIRMED)
//   PATTERN_ALERT_INTERVAL_MS=300000     scan every 5 minutes
//   PATTERN_ALERT_MAX_PER_RUN=8          cap per scan, the rest follows on the next scan
//   PATTERN_ALERT_ONE_PER_COIN=true      one alert per coin, the highest priority pattern wins
//   PATTERN_ALERT_TZ=Asia/Kolkata        time zone for the time shown in the message
//   PATTERN_ALERT_LINK_BASE=https://your-site.com/   your web app address, adds an "Open chart" link

type Status = "CONFIRMED" | "FORMING";

export type PatternAlertConfig = {
  enabled: boolean;
  intervalMs: number;
  timeframes: Timeframe[];
  statuses: Status[];
  exclude: string[];
  candlePatterns: boolean;
  maxPerRun: number;
  onePerCoin: boolean;
    timeZone: string;
  linkBase: string;
};

const ALL_TF: readonly Timeframe[] = ["5m", "15m", "30m", "1H", "4H", "1D"];
const TF_WEIGHT: Record<string, number> = { "1D": 6, "4H": 5, "1H": 4, "30m": 3, "15m": 2, "5m": 1 };
const TF_MS: Record<string, number> = { "5m": 300_000, "15m": 900_000, "30m": 1_800_000, "1H": 3_600_000, "4H": 14_400_000, "1D": 86_400_000 };

/** Higher = more important. Reversal structures first, then continuation shapes, then ranges, then candles. */
const PRIORITY: Record<string, number> = {
  "head & shoulders": 100, "inverse head & shoulders": 100,
  "triple top": 95, "triple bottom": 95,
  "double top": 90, "double bottom": 90,
  "cup & handle": 90, "inverted cup & handle": 90,
  "ascending triangle": 85, "descending triangle": 85, "rising wedge": 85, "falling wedge": 85,
  "bull flag": 80, "bear flag": 80, "bull pennant": 80, "bear pennant": 80,
  "symmetrical triangle": 75, "rounding bottom": 80, "rounding top": 80,
  "1-2-3 bullish reversal": 60, "1-2-3 bearish reversal": 60,
  "three falling peaks": 58, "three rising valleys": 58,
  "ascending channel": 55, "descending channel": 55, "rectangle / trading range": 55,
  "morning star": 50, "evening star": 50, "three white soldiers": 50, "three black crows": 50,
  "bullish engulfing": 45, "bearish engulfing": 45,
};
export const patternPriority = (name: string): number => PRIORITY[name.toLowerCase()] ?? 30;
const stars = (score: number): string => (score >= 85 ? "⭐⭐⭐ High priority" : score >= 60 ? "⭐⭐ Medium priority" : "⭐ Low priority");

/** Accepts only a real http(s) address, anything else means "no app link". */
const validBase = (raw: string): string => {
  try { const u = new URL(raw.trim()); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : ""; } catch { return ""; }
};

const validZone = (tz: string): string => {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return tz; } catch { return "UTC"; }
};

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
    onePerCoin: (env.PATTERN_ALERT_ONE_PER_COIN ?? "true").toLowerCase() !== "false",
        timeZone: validZone((env.PATTERN_ALERT_TZ || "Asia/Kolkata").trim()),
    linkBase: validBase(env.PATTERN_ALERT_LINK_BASE || ""),
  };
}

/** Chart patterns have drawn lines. Candle patterns (Engulfing, Hammer, Morning Star ...) have none. */
export const isCandlePattern = (p: Detected): boolean => p.lines.length === 0;
/** A chart pattern is only alerted if its shape can be drawn: enough swing points and every point on a real candle. */
export function isDrawable(p: Detected, candles: Candle[]): boolean {
  if (p.touches.length < 3 || !p.lines.length) return false;
  const ok = (x: { i: number; price: number }): boolean => Number.isFinite(x.price) && Number.isInteger(x.i) && x.i >= 0 && x.i < candles.length;
  if (!p.touches.every(ok) || !p.lines.every((l) => l.length >= 2 && l.every(ok))) return false;
  if (/head & shoulders/i.test(p.name)) return p.touches.length >= 5;
  if (/cup & handle/i.test(p.name)) return p.touches.length >= 4;
  return true;
}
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
const NUM = /\d[\d,]*(?:\.\d+)?(?:e-?\d+)?/g;
/** "close above 111.2" -> "close above $111.2" */
export const withDollar = (s: string): string => s.replace(NUM, (m) => { const n = Number(m.replace(/,/g, "")); return Number.isFinite(n) ? usd(n) : m; });

const tzLabel = (tz: string): string => (tz === "Asia/Kolkata" ? "IST" : tz === "UTC" ? "UTC" : tz);
export function formatTime(ms: number, tz: string, withClock = true): string {
  try {
    const d = new Date(ms);
    const date = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "short", year: "numeric" }).format(d);
    if (!withClock) return date;
    const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
    return `${date}, ${time} ${tzLabel(tz)}`;
  } catch {
    return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
}

export type PatternTimes = { detected: number; start?: number };

/** Direct links for one coin: your own market page (when a base address is set) and the OKX perpetual page. */
export function coinLinks(symbol: string, tf: string, appBase = ""): { app?: string; okx: string } {
  const coin = symbol.replace(/USDT$/, "");
  const okx = `https://www.okx.com/trade-swap/${encodeURIComponent(coin.toLowerCase())}-usdt-swap`;
  if (!appBase) return { okx };
  const u = new URL(appBase);
    u.searchParams.set("page", "patterns");
  u.searchParams.set("symbol", symbolToSlug(symbol));
  u.searchParams.set("tf", tf);
  return { app: u.toString(), okx };
}
const attr = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function formatPatternAlert(symbol: string, tf: string, p: Detected, lastPrice: number, times?: PatternTimes, tz = "Asia/Kolkata", appBase = ""): string {
  const dot = p.bias === "BULLISH" ? "🟢" : p.bias === "BEARISH" ? "🔴" : "⚪";
  const biasIcon = p.bias === "BULLISH" ? "📈" : p.bias === "BEARISH" ? "📉" : "↔️";
  const done = p.status === "CONFIRMED";
  const trigger = /candle has closed/i.test(p.confirm) ? "Confirmation candle closed" : cap(withDollar(p.confirm));
  const line = "━━━━━━━━━━━━━━━";
  const out = [
    `${dot} <b>${esc(symbol.replace(/USDT$/, ""))}/USDT</b>  ·  <b>${esc(tf)}</b>`,
    line,
    `📐 <b>${esc(p.name)}</b>`,
    `${biasIcon} <b>${p.bias}</b>  ·  ${done ? "✅ <b>CONFIRMED</b>" : "⏳ <b>FORMING</b>"}`,
    stars(patternPriority(p.name)),
    "",
    `💰 Price: <code>${usd(lastPrice)}</code>`,
    `🎯 ${done ? "Confirmed" : "Confirms on"}: ${esc(trigger)}`,
    `🛑 Fails if: ${esc(cap(withDollar(p.fail)))}`,
  ];
  if (times) {
    out.push("");
    out.push(`🕒 Detected: ${formatTime(times.detected, tz)}`);
    if (times.start !== undefined && times.start < times.detected - (TF_MS[tf] ?? 0)) out.push(`📅 Started: ${formatTime(times.start, tz, false)}`);
  }
  const links = coinLinks(symbol, tf, appBase);
  const coin = esc(symbol.replace(/USDT$/, ""));
  out.push("");
  out.push(links.app
    ? `🔗 <a href="${attr(links.app)}">Open ${coin} chart</a>  ·  <a href="${attr(links.okx)}">OKX</a>`
        : `🔗 <a href="${attr(links.okx)}">Open ${coin} on OKX</a>`);
  out.push(`🏷 #${coin}`);   // tap it in Telegram to list every alert for this coin
  out.push(line, "<i>Pattern alert only, not a trade signal.</i>");
  return out.join("\n");
}

type Rankable = { tf: string; p: Detected };
/** Negative = a comes first. Confirmed beats forming, then pattern priority, then higher timeframe, then more touch points. */
export function compareCandidates(a: Rankable, b: Rankable): number {
  return Number(b.p.status === "CONFIRMED") - Number(a.p.status === "CONFIRMED") ||
    patternPriority(b.p.name) - patternPriority(a.p.name) ||
    (TF_WEIGHT[b.tf] ?? 0) - (TF_WEIGHT[a.tf] ?? 0) ||
    b.p.touches.length - a.p.touches.length;
}

/** Remembers which alerts were already delivered, so a restart or the next scan never repeats them. */
export type PatternAlertMeta = {
  slug: string; symbol: string; timeframe: string; pattern: string;
  bias: string; status: string; price: number; detectedAt: number;
};

export interface PatternSeen {
  has(key: string): Promise<boolean>;
  add(key: string, meta?: PatternAlertMeta): Promise<void>;
}

export class MemoryPatternSeen implements PatternSeen {
  keys = new Set<string>();
  async has(key: string): Promise<boolean> { return this.keys.has(key); }
  async add(key: string, _meta?: PatternAlertMeta): Promise<void> { this.keys.add(key); }
}

export class MongoPatternSeen implements PatternSeen {
  private readonly col;
  constructor(db: Db) { this.col = db.collection<{ _id: string; at: Date } & Partial<PatternAlertMeta>>("pattern_alerts"); }
  /** Old alerts expire after 14 days. A failed index never stops the server from starting. */
  async ensureIndexes(): Promise<void> {
    try { await this.col.createIndex({ at: 1 }, { expireAfterSeconds: 14 * 86_400 }); } catch (e) { console.warn(`[patterns] expiry index: ${e instanceof Error ? e.message : String(e)}`); }
    try { await this.col.createIndex({ slug: 1, at: -1 }); } catch (e) { console.warn(`[patterns] slug index: ${e instanceof Error ? e.message : String(e)}`); }
  }
  async has(key: string): Promise<boolean> { return (await this.col.countDocuments({ _id: key }, { limit: 1 })) > 0; }
  async add(key: string, meta?: PatternAlertMeta): Promise<void> {
    await this.col.updateOne({ _id: key }, { $setOnInsert: { at: new Date(), ...meta } }, { upsert: true });
  }
}

type Candidate = { symbol: string; tf: Timeframe; p: Detected; key: string; price: number; times: PatternTimes; candles: Candle[] };
type Log = { info: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };

export interface PatternAlertDeps {
  market: MarketData;
  seen: PatternSeen;
  send?: (text: string) => Promise<TgResult>;
  now?: () => number;
  log?: Log;
  /** Test hook: replaces the real pattern detector. */
    detect?: (candles: Candle[]) => Detected[];
  /** Saves the pattern (with its drawn shape) so the alert link can open the chart. If it fails, no alert is sent. */
  save?: (symbol: string, tf: Timeframe, candles: Candle[], p: Detected) => Promise<void>;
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

    private async markSeen(key: string, meta?: PatternAlertMeta): Promise<void> {
    this.local.add(key);
    if (this.local.size > 5000) this.local.delete(this.local.values().next().value as string);
    try { await this.deps.seen.add(key, meta); } catch (e) { this.log.warn(`[patterns] could not save alert marker: ${e instanceof Error ? e.message : String(e)}`); }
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
            const candles = await this.deps.market.getCandles(symbol, tf, 220, this.now());   // closed candles only
            const last = candles[candles.length - 1];
            if (!last) return [] as Candidate[];
            return (this.deps.detect ?? detectStrictPatterns)(candles)
              .filter((p) => isImportant(p, this.cfg) && (!p.touches.length || candles.length - 1 - (p.anchor ?? Math.max(...p.touches.map((t) => t.i))) <= 10))
              .map((p) => {
                const first = p.touches.length ? Math.min(...p.touches.map((t) => t.i)) : -1;
                const start = isCandlePattern(p) ? undefined : candles[first]?.timestamp;
                const times: PatternTimes = { detected: last.timestamp + (TF_MS[tf] ?? 0), ...(start !== undefined ? { start } : {}) };
                return { symbol, tf, p, key: patternKey(symbol, tf, p, candles), price: last.close, times, candles };
              });
          }));
          settled.forEach((r, k) => {
            if (r.status === "fulfilled") candidates.push(...r.value);
            else this.log.warn(`[patterns] ${batch[k]} ${tf}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
          });
        }
      }
      // One alert per coin: the best pattern across all timeframes wins. Picked BEFORE the seen-check,
      // so a weaker pattern never gets sent just because the winner was already delivered.
      let pool = candidates;
      if (this.cfg.onePerCoin) {
        const best = new Map<string, Candidate>();
        for (const c of candidates) {
          const cur = best.get(c.symbol);
          if (!cur || compareCandidates(c, cur) < 0) best.set(c.symbol, c);
        }
        pool = [...best.values()];
      }
      result.found = pool.length;

      const fresh: Candidate[] = [];
      for (const c of pool) if (!(await this.isSeen(c.key))) fresh.push(c);
      fresh.sort((a, b) => compareCandidates(a, b) || a.symbol.localeCompare(b.symbol));

            for (const c of fresh.slice(0, this.cfg.maxPerRun)) {
        // No drawable chart, no alert.
        if (!isCandlePattern(c.p)) {
          if (!isDrawable(c.p, c.candles)) continue;
          if (this.deps.save) {
            try { await this.deps.save(c.symbol, c.tf, c.candles, c.p); }
            catch (e) { this.log.warn(`[patterns] not saved, alert skipped ${c.symbol} ${c.tf}: ${e instanceof Error ? e.message : String(e)}`); continue; }
          }
        }
                        const text = formatPatternAlert(c.symbol, c.tf, c.p, c.price, c.times, this.cfg.timeZone, this.cfg.linkBase);
                const slug = isCandlePattern(c.p) ? null : symbolToSlug(c.symbol);
        const withImage = await sendAlertPhoto(slug, c.tf, text, () => alertPng(c.symbol, c.tf, c.p, c.candles));
        const r = withImage ? "sent" : await this.send(text);
                if (r === "sent") {
          await this.markSeen(c.key, { slug: symbolToSlug(c.symbol), symbol: c.symbol, timeframe: c.tf, pattern: c.p.name, bias: c.p.bias, status: c.p.status, price: c.price, detectedAt: c.times.detected });
                    result.sent++;
          
        }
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
