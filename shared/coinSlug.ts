/**
 * One slug per coin, used everywhere (Telegram links, API routes, the market page URL).
 *   "BTCUSDT" -> "btc-usdt"      "1000PEPEUSDT" -> "1000pepe-usdt"
 * Same rule as src/market/symbol.ts normalizeSymbol, so any slug can be pasted into ?symbol=.
 */
const QUOTE = "USDT";
const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;

/** Slug, "BTC/USDT", "BTC" or "BTCUSDT" in, exchange symbol "BTCUSDT" out (null when it cannot be a USDT pair). */
export function slugToSymbol(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().toUpperCase().replace(/[-/_\s]/g, "");
  if (s === "" || s === QUOTE) return null;
  const pair = s.endsWith(QUOTE) ? s : s + QUOTE;
  return SYMBOL_RE.test(pair) ? pair : null;
}

/** Exchange symbol in, lowercase slug out. */
export function symbolToSlug(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  const base = s.endsWith(QUOTE) && s.length > QUOTE.length ? s.slice(0, -QUOTE.length) : s;
  return `${base.toLowerCase()}-usdt`;
}

export type CoinRef = { slug: string; symbol: string; base: string; pair: string };

export function coinRef(symbol: string): CoinRef {
  const base = symbol.replace(/USDT$/, "");
  return { slug: symbolToSlug(symbol), symbol, base, pair: `${base}/${QUOTE}` };
}
