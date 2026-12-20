import { Router } from "express";
import type { Request, Response } from "express";
import type { Timeframe } from "../../shared/market.js";
import { detectStrictPatterns } from "../../shared/strictPatterns.js";
import { coinRef, slugToSymbol } from "../../shared/coinSlug.js";
import { createMarketData } from "../engine/okxMarketData.js";
import type { MarketData } from "../engine/marketData.js";
import { coinLinks, compareCandidates, isImportant, loadPatternAlertConfig, patternPriority } from "../engine/patternAlerts.js";

// One address per coin, built from its slug (btc-usdt):
//   GET /api/v1/coins                     every tracked coin with its slug and links
//   GET /api/v1/coins/:slug               live patterns on every timeframe, best one first
//   GET /api/v1/coins/:slug/alerts        Telegram pattern alerts already sent for this coin

const ALL_TF: Timeframe[] = ["5m", "15m", "30m", "1H", "4H", "1D"];
const CACHE_MS = 60_000;

export type AlertRow = { timeframe?: string; pattern?: string; bias?: string; status?: string; price?: number; detectedAt?: number; sentAt: number };
export interface AlertReader { recent(slug: string, limit: number): Promise<AlertRow[]> }

/** Reads the alerts the pattern service saved in Mongo. Connects lazily, so a missing database never breaks the other routes. */
export function mongoAlertReader(): AlertReader {
  return {
    async recent(slug, limit) {
      const { getMongoDB } = await import("../db/mongodb.js");
      const rows = await getMongoDB().collection("pattern_alerts").find({ slug }).sort({ at: -1 }).limit(limit).toArray();
      return rows.map((r) => ({
        sentAt: r["at"] instanceof Date ? r["at"].getTime() : 0,
        ...(typeof r["timeframe"] === "string" ? { timeframe: r["timeframe"] } : {}),
        ...(typeof r["pattern"] === "string" ? { pattern: r["pattern"] } : {}),
        ...(typeof r["bias"] === "string" ? { bias: r["bias"] } : {}),
        ...(typeof r["status"] === "string" ? { status: r["status"] } : {}),
        ...(typeof r["price"] === "number" ? { price: r["price"] } : {}),
        ...(typeof r["detectedAt"] === "number" ? { detectedAt: r["detectedAt"] } : {}),
      }));
    },
  };
}

export interface CoinsRouterOptions { symbols: string[]; market?: MarketData; alerts?: AlertReader; linkBase?: string }

export function createCoinsRouter(opts: CoinsRouterOptions): Router {
  const router = Router();
  const market = opts.market ?? createMarketData();
  const alertCfg = loadPatternAlertConfig();
  const linkBase = opts.linkBase ?? alertCfg.linkBase;
  const allowed = new Set(opts.symbols);
  const cache = new Map<string, { at: number; body: unknown }>();

  const resolve = (req: Request, res: Response): { symbol: string; slug: string } | null => {
    const symbol = slugToSymbol(String(req.params["slug"] ?? ""));
    if (!symbol || !allowed.has(symbol)) {
      res.status(404).json({ success: false, error: "Unknown coin", hint: "GET /api/v1/coins lists every valid slug" });
      return null;
    }
    return { symbol, slug: coinRef(symbol).slug };
  };

  router.get("/coins", (_req, res) => {
    res.json({
      success: true,
      count: opts.symbols.length,
      coins: opts.symbols.map((symbol) => {
        const c = coinRef(symbol);
        return { ...c, links: coinLinks(symbol, "1H", linkBase), api: { detail: `/api/v1/coins/${c.slug}`, alerts: `/api/v1/coins/${c.slug}/alerts` } };
      }),
    });
  });

  router.get("/coins/:slug", async (req, res) => {
    const hit = resolve(req, res);
    if (!hit) return;
    const wanted = String(req.query["tf"] ?? "").split(",").map((t) => t.trim()).filter((t): t is Timeframe => (ALL_TF as string[]).includes(t));
    const tfs = wanted.length ? wanted : ALL_TF;

    const cacheKey = `${hit.symbol}|${tfs.join(",")}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_MS) return res.json(cached.body);

    const settled = await Promise.allSettled(tfs.map(async (tf) => {
      const candles = await market.getCandles(hit.symbol, tf, 220, Date.now());
      const last = candles[candles.length - 1];
      if (!last) return [];
      return detectStrictPatterns(candles).map((p) => ({ tf, p, price: last.close, detectedAt: last.timestamp }));
    }));
    const unavailable: string[] = [];
    const found = settled.flatMap((r, i) => { if (r.status === "fulfilled") return r.value; unavailable.push(tfs[i] as string); return []; });
    found.sort((a, b) => compareCandidates(a, b));

    const rows = found.map((f) => ({
      timeframe: f.tf, pattern: f.p.name, bias: f.p.bias, status: f.p.status,
      priority: patternPriority(f.p.name), important: isImportant(f.p, alertCfg),
      confirm: f.p.confirm, fail: f.p.fail, points: f.p.touches.length, price: f.price, detectedAt: f.detectedAt,
    }));
    const body = {
      success: true, ...coinRef(hit.symbol), links: coinLinks(hit.symbol, tfs[0] ?? "1H", linkBase),
      timeframes: tfs, unavailable, best: rows.find((r) => r.important) ?? null, count: rows.length, patterns: rows,
    };
    cache.set(cacheKey, { at: Date.now(), body });
    return res.json(body);
  });

  router.get("/coins/:slug/alerts", async (req, res) => {
    const hit = resolve(req, res);
    if (!hit) return;
    if (!opts.alerts) return res.status(503).json({ success: false, error: "Alert history is not available" });
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(req.query["limit"])) || 50));
    try {
      const alerts = await opts.alerts.recent(hit.slug, limit);
      return res.json({ success: true, ...coinRef(hit.symbol), count: alerts.length, alerts });
    } catch {
      return res.status(503).json({ success: false, error: "Alert history is not available" });
    }
  });

  return router;
}
