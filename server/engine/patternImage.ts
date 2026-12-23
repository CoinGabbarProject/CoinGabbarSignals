// Draws the confirmed pattern on a candle chart (PNG) and sends it to Telegram.
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import type { Candle } from "../../shared/market.js";
import { createMarketData } from "./okxMarketData.js";
import type { PatternCallInput } from "./patternSignals.js";
import { siteShot } from "./siteShot.js";

const require = createRequire(import.meta.url);
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");

export function patternPng(
  x: PatternCallInput,
  all: Candle[],
  alert?: { label: string; levels: (readonly [string, number, string])[] }
): Uint8Array<ArrayBuffer> {
  const touches = x.shape?.touches ?? [];
  const lines = x.shape?.lines ?? [];
  const times = [...touches, ...lines.flat()].map((p) => p.t);
  let from = all.length - 80;
  if (times.length) {
    const i = all.findIndex((c) => c.timestamp >= Math.min(...times));
    if (i >= 0) from = Math.min(from, i - 10);
  }
  const candles = all.slice(Math.max(0, from));
    const levels: (readonly [string, number, string])[] = alert?.levels ?? [
    ["Entry", x.call.entry, "#2f6fed"],
    ["SL", x.call.stop, "#e5484d"],
    ["TP1", x.call.tp1, "#12a875"],
    ["TP2", x.call.tp2, "#12a875"],
  ];
  const prices = [...candles.flatMap((c) => [c.high, c.low]), ...levels.map((l) => l[1])];
  const max = Math.max(...prices);
  const min = Math.min(...prices);
  const pad = (max - min) * 0.04 || 1;
  const step = 850 / (candles.length + 4);
  const y = (p: number) => 70 + ((max + pad - p) / (max - min + pad * 2)) * 500;
  const xi = (t: number) => {
    let i = candles.findIndex((c) => c.timestamp >= t);
    if (i < 0) i = candles.length - 1;
    return 20 + (i + 0.5) * step;
  };
  const num = (p: number) => String(Number(p.toPrecision(6)));
  const color = x.call.side === "LONG" ? "#12a875" : "#e5484d";

  const body = candles.map((c, i) => {
    const cx = 20 + (i + 0.5) * step;
    const col = c.close >= c.open ? "#26a69a" : "#ef5350";
    return `<line x1="${cx}" x2="${cx}" y1="${y(c.high)}" y2="${y(c.low)}" stroke="${col}"/><rect x="${cx - step * 0.35}" y="${y(Math.max(c.open, c.close))}" width="${step * 0.7}" height="${Math.max(1, Math.abs(y(c.open) - y(c.close)))}" fill="${col}"/>`;
  }).join("");
  const shape = lines.map((l) =>
    `<polyline points="${l.map((p) => `${xi(p.t)},${y(p.price)}`).join(" ")}" fill="none" stroke="#7c5cff" stroke-width="3"/>`
  ).join("") + touches.map((p, i) =>
    `<circle cx="${xi(p.t)}" cy="${y(p.price)}" r="6" fill="#7c5cff"/><text x="${xi(p.t)}" y="${y(p.price) - 10}" font-size="14" text-anchor="middle" fill="#7c5cff">${i + 1}</text>`
  ).join("");
  const marks = levels.map(([name, p, col]) =>
    `<line x1="20" x2="870" y1="${y(p)}" y2="${y(p)}" stroke="${col}" stroke-dasharray="6 4"/><text x="876" y="${y(p) + 5}" font-size="13" fill="${col}">${name} ${num(p)}</text>`
  ).join("");

  const title = `${x.symbol} · ${x.timeframe} · ${x.pattern}`.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600" font-family="DejaVu Sans"><rect width="1000" height="600" fill="#fff"/><text x="20" y="34" font-size="22" fill="#142235">${title}</text><text x="980" y="34" font-size="20" text-anchor="end" fill="${color}">${alert?.label ?? x.call.side}</text>${body}${shape}${marks}<text x="20" y="592" font-size="12" fill="#888">CoinGabbar Signals · Not financial advice</text></svg>`;

  const png = new Resvg(svg, {
    font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" },
  }).render().asPng();
  return new Uint8Array(png);
}

export async function sendPatternImage(x: PatternCallInput): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  const chat = process.env.TELEGRAM_CHAT_ID ?? "";
  if (!token || !chat) return;
  try {
        const exact = x.id ? await siteShot(x.id) : null;
    const image = exact ?? patternPng(x, await createMarketData().getCandles(x.symbol, x.timeframe, 220, Date.now()));
    const form = new FormData();
    form.append("chat_id", chat);
    form.append("caption", `📐 ${x.symbol} · ${x.timeframe} · ${x.pattern} · ${x.call.side}`);
    form.append("photo",new Blob([image], { type: "image/png" }), "pattern.png");
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) console.warn(`[pattern image] Telegram HTTP ${res.status}: ${await res.text()}`);
  } catch (e) {
    console.warn("[pattern image] failed:", e instanceof Error ? e.message : String(e));
  }
}

// Backup image for a pattern alert, drawn from the same candles that found the pattern.
export function alertPng(
  symbol: string,
  timeframe: PatternCallInput["timeframe"],
  p: {
    name: string; bias: string; confirm: string; fail: string;
    touches: { i: number; price: number }[]; lines: { i: number; price: number }[][];
  },
  candles: Candle[]
): Uint8Array<ArrayBuffer> {
  const point = (q: { i: number; price: number }) => ({
    t: candles[Math.min(candles.length - 1, Math.max(0, q.i))]!.timestamp,
    price: q.price,
  });
  const level = (text: string) => Number(text.match(/\d+(?:\.\d+)?(?:e-?\d+)?/gi)?.pop() ?? NaN);
  const levels = ([
    ["Confirm", level(p.confirm), "#2f6fed"],
    ["Invalid", level(p.fail), "#e5484d"],
  ] as const).filter((l) => Number.isFinite(l[1]) && l[1] > 0);
  const input = {
    symbol, timeframe, pattern: p.name,
    shape: { touches: p.touches.map(point), lines: p.lines.map((l) => l.map(point)) },
    call: { side: p.bias === "BEARISH" ? "SHORT" : "LONG" },
  } as unknown as PatternCallInput;
  return patternPng(input, candles, { label: p.bias, levels });
}
