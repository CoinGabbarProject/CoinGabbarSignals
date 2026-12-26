import { BaselineSeries, CandlestickSeries, LineSeries, createChart, createSeriesMarkers } from "lightweight-charts";
import type { IChartApi, UTCTimestamp } from "lightweight-charts";
import { detectStrictPatterns } from "../shared/strictPatterns";

type Candle = { timestamp: number; open: number; high: number; low: number; close: number };
type Formatters = { tick: (time: unknown, type: number) => string; time: (time: unknown) => string };
type Found = {
  symbol: string;
  pattern: string;
  bias: string;
  status: string;
  timeframe: string;
  price: number;
    detectedAt: number;
  formingAt?: string | number;
  confirmedAt?: string | number;
  confirm?: string;
  fail?: string;
  points?: number;
    analysis?: any;
  shape?: { touches: { t: number; price: number }[]; lines: { t: number; price: number }[][] };
};

const CSS = `
.pc-list{
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:18px;
  width:100%;
  align-items:start;
}
.pc-card{
  min-width:0;
  width:100%;
  box-sizing:border-box;
  border:1px solid #e3eaf2;
  border-radius:16px;
  background:#fff;
  margin:0;
  padding:16px;
  color:#172b45;
  box-shadow:0 3px 14px rgba(24,50,80,.045);
  transition:border-color .2s,box-shadow .2s;
}
.pc-card:hover{
  border-color:#b8cbe0;
  box-shadow:0 8px 25px rgba(24,50,80,.08);
}
.pc-grid{
  display:grid;
  grid-template-columns:repeat(4,minmax(0,1fr));
  gap:14px 12px;
}
.pc-grid>div{
  min-width:0;
  font-size:12px;
  line-height:1.5;
  font-weight:650;
  word-break:break-word;
  color:#172b45;
}
.pc-grid label{
  display:block;
  margin-bottom:5px;
  color:#8190a4;
  font-size:10px;
  font-weight:650;
  text-transform:uppercase;
  letter-spacing:.055em;
}
.pc-grid small{
  color:#8291a4;
  font-weight:500;
  margin-left:5px;
}
.pc-2{grid-column:span 2}
.pc-4{grid-column:span 4}
.pc-up{color:#07966a}
.pc-down{color:#e34e61}
.pc-flat{color:#65758b}

.pc-chart{
  display:block;
  width:100%;
  height:520px;
  min-width:0;
  margin:0 0 16px;
  border:1px solid #e5ebf2;
  border-radius:12px;
  overflow:hidden;
  background:#fff;
}
.pc-chart table{
  display:table!important;
  width:100%!important;
  min-width:0!important;
  font-size:inherit!important;
}
.pc-chart tbody{display:table-row-group!important}
.pc-chart tr{
  display:table-row!important;
  margin:0!important;
  padding:0!important;
  border:0!important;
  background:none!important;
}
.pc-chart td:nth-child(n){
  display:table-cell!important;
  padding:0!important;
  border:0!important;
}
.pc-chart td:nth-child(n)::before{
  content:none!important;
  display:none!important;
}
.pc-verify{
  margin:0 0 12px;
  font-size:12px;
  font-weight:700;
  color:#07966a;
}
.pc-btn{
  width:100%;
  margin-top:16px;
  padding:12px;
  border:1px solid #dce6f1;
  border-radius:10px;
  background:#f2f6fb;
  color:#245c94;
  font-size:13px;
  font-weight:750;
  cursor:pointer;
  transition:.2s;
}
.pc-btn:hover{
  background:#e7f0fb;
  border-color:#b8cee6;
}
.pc-tech{margin-top:10px;padding:10px;border-radius:10px;background:rgba(127,150,180,.08);font-size:11px}
.pc-tech-head,.pc-call-head{display:flex;justify-content:space-between;gap:8px;font-weight:800;margin-bottom:6px}
.pc-call{margin-top:10px;padding:10px;border-radius:10px;border:1.5px solid currentColor}
.pc-call .pcx-grid>div,.pc-tech .pcx-grid>div{color:#172b45}
.pc-note{margin-top:8px;font-size:10px;font-weight:650;color:#65758b}
.pc-analysis{
  margin-top:16px;
  padding:14px;
  border:1px solid #e5ebf2;
  border-radius:12px;
  background:#f8fafd;
}
.pc-analysis summary{
  cursor:pointer;
  font-size:13px;
  font-weight:750;
  color:#2368a5;
  padding:5px;
}
.pc-analysis h4{
  font-size:12px;
  margin:18px 0 10px;
  padding-bottom:8px;
  border-bottom:1px solid #e2e9f1;
  color:#263b56;
}
.pc-analysis .pcx-grid{
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:9px;
}
.pc-analysis .pcx-grid>div{
  min-width:0;
  padding:11px;
  background:#fff;
  border:1px solid #e8edf4;
  border-radius:9px;
  font-size:12px;
  font-weight:700;
  color:#263b56;
  overflow-wrap:anywhere;
}
.pc-analysis .pcx-grid span{
  display:block;
  margin-bottom:5px;
  color:#8291a4;
  font-size:9px;
  text-transform:uppercase;
  letter-spacing:.05em;
}
.pc-expanded{
  grid-column:1/-1;
}
.pc-empty{
  padding:35px 15px;
  text-align:center;
  border:1px dashed #d5dfeb;
  border-radius:14px;
  background:#f8fafd;
  color:#718198;
  font-size:13px;
}
@media(min-width:1400px){
  .pc-list{gap:20px}
  .pc-card{padding:20px}
  .pc-chart{height:580px}
}
@media(max-width:900px){
  .pc-list{grid-template-columns:1fr}
  .pc-expanded{grid-column:auto}
  .pc-analysis .pcx-grid{
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
}
@media(max-width:600px){
  .pc-card{
    padding:12px;
    border-radius:13px;
  }
  .pc-grid{
    grid-template-columns:repeat(2,minmax(0,1fr));
    gap:12px 9px;
  }
  .pc-grid .pc-4{grid-column:span 2}
  .pc-chart{height:370px}
  .pc-analysis{padding:10px}
  .pc-analysis .pcx-grid{
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
  .pc-btn{padding:13px}
}
`;




const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const keyOf = (p: Found): string => `${p.symbol}|${p.pattern}|${p.timeframe}`;
const fmtTime = (ms: number): string =>
  new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) + " IST";

/** Technical score + Trading Call box shown on every pattern card. */
function callHtml(p: Found): string {
  const t = p.analysis?.technical;
  if (!t) return "";
  const c = p.analysis.call;
      <div class="pc-tech-head"><span>Technical Score ${esc(t.score)}/100</span><span class="${cls(t.direction)}">${esc(t.direction)}</span></div>
    <div class="pcx-grid">${row("Trend", t.trend)}${row("RSI", t.rsi)}${row("Volume", t.volume)}${row("S/R", t.sr)}</div>
  const cls = (d: string): string => (d === "BULLISH" ? "pc-up" : d === "BEARISH" ? "pc-down" : "pc-flat");
  const tech = `<div class="pc-tech">
    <div class="pc-tech-head"><span>Technical Score ${esc(t.score)}/100</span><span class="${cls(t.direction)}">${esc(t.direction)}</span></div>
    <div class="pcx-grid">${row("Trend", t.trend)}${row("RSI", t.rsi)}${row("Volume", t.volume)}${row("S/R", t.sr)}</div>
    ${c ? "" : `<div class="pc-note">No Trading Call: ${esc(p.analysis.callNote)}</div>`}
  </div>`;
  if (!c) return tech;
  return `${tech}<div class="pc-call ${c.side === "LONG" ? "pc-up" : "pc-down"}">
    <div class="pc-call-head"><span>🎯 Trading Call · ${esc(c.side)}</span><span>Confidence ${esc(c.confidence)}%</span></div>
    <div class="pcx-grid">
      <div><span>Entry</span>${esc(c.entry)}</div>
      <div><span>Stop Loss</span>${esc(c.stop)}</div>
      <div><span>TP1 · 2R</span>${esc(c.tp1)}</div>
      <div><span>TP2 · 3R</span>${esc(c.tp2)}</div>
    </div>
    <div class="pc-note">Breakout candle: ${esc(fmtTime(Number(c.calledAt)))} · Not financial advice</div>
  </div>`;
}

type Pt2 = { i: number; price: number };
type Shape = { pts: Pt2[]; dashed?: boolean; w?: number };

/** Chart-safe points: finite, integer candle index, one point per candle, ascending. */
function cleanPts(pts: Pt2[]): Pt2[] {
  const byI = new Map<number, number>();
  for (const x of pts) {
    if (Number.isFinite(x.i) && Number.isFinite(x.price) && x.price > 0) byI.set(Math.round(x.i), x.price);
  }
  return [...byI.entries()].sort((a, b) => a[0] - b[0]).map(([i, price]) => ({ i, price }));
}
/** Smooth rounded dome (or bowl, when the peak is below the base) from candle a to b, passing through `peak`. */
function dome(a: number, peak: Pt2, b: number, base: (i: number) => number): Pt2[] {
  const out: Pt2[] = [];
  const off = peak.price - base(peak.i);
  for (let i = a; i <= b; i++) {
    const s = i <= peak.i ? (peak.i === a ? 1 : (i - a) / (peak.i - a)) : (b === peak.i ? 1 : 1 - (i - peak.i) / (b - peak.i));
    out.push({ i, price: base(i) + off * Math.sin((s * Math.PI) / 2) });
  }
  return out;
}

/** U-shaped parabola from `from` to `to` with its lowest (or highest) point at `mid`. */
function bowl(from: Pt2, mid: Pt2, to: Pt2): Pt2[] {
  const out: Pt2[] = [];
  for (let i = from.i; i <= to.i; i++) {
    const left = i <= mid.i, w = left ? mid.i - from.i : to.i - mid.i;
    const u = w > 0 ? (i - mid.i) / w : 0;
    out.push({ i, price: mid.price + ((left ? from.price : to.price) - mid.price) * u * u });
  }
  return out;
}

/** Textbook outlines: 3 rounded humps on a neckline (Head & Shoulders), a U-cup plus a small handle (Cup & Handle). */
function shapeFor(name: string, t: Pt2[], lines: Pt2[][], last: number, lastClose: number, cs?: { high: number; low: number }[]): Shape[] | null {
  // Triangles & wedges: thick zigzag through pivots + both boundary lines extended towards the apex
  if (/triangle|wedge/i.test(name) && t.length >= 4 && lines.length >= 2) {
    const l0 = lines[0]!, l1 = lines[1]!;
    if (l0.length < 2 || l1.length < 2) return null;
    const slope = (l: Pt2[]): number => {
      const a = l[0]!, b = l[l.length - 1]!;
      return b.i === a.i ? 0 : (b.price - a.price) / (b.i - a.i);
    };
    const m0 = slope(l0), m1 = slope(l1);
    const at = (l: Pt2[], m: number, i: number): number => l[0]!.price + m * (i - l[0]!.i);
    const zig = [...t].sort((x, y) => x.i - y.i);
    const firstI = zig[0]!.i, lastP = zig[zig.length - 1]!.i, span = Math.max(1, lastP - firstI);
    let ext = 0.6 * span;
    if (m0 !== m1) {
      const apex = (l1[0]!.price - l0[0]!.price + m0 * l0[0]!.i - m1 * l1[0]!.i) / (m0 - m1);
      if (apex > lastP) ext = Math.min(ext, apex - lastP);
    }
    const end = Math.round(lastP + Math.max(3, ext));
    const ray = (l: Pt2[], m: number): Shape => ({
      pts: [{ i: l[0]!.i, price: l[0]!.price }, { i: end, price: at(l, m, end) }],
    });
    return [ray(l0, m0), ray(l1, m1), { pts: zig, w: 3 }];
  }
  // Double Top / Double Bottom: short lead-in + thick zigzag + final leg to price + dashed support/resistance
  if (/double (top|bottom)/i.test(name) && t.length >= 3) {
    const [a, p, b] = t as [Pt2, Pt2, Pt2];
    const top = /top/i.test(name);
    const h = Math.abs(p.price - a.price);
    let zig: Pt2[] = lines[0] && lines[0].length >= 4 ? [...lines[0]] : [a, p, b];
    if (zig.length < 4 && cs) {
      const from = Math.max(0, a.i - Math.max(8, b.i - a.i));
      let bi = -1, bp = top ? Infinity : -Infinity;
      for (let i = from; i < a.i && i < cs.length; i++) {
        const v = top ? cs[i]!.low : cs[i]!.high;
        if (top ? v < a.price - 1.5 * h : v > a.price + 1.5 * h) continue; // ignore spikes far outside the pattern
        if (top ? v < bp : v > bp) { bp = v; bi = i; }
      }
      if (bi >= 0 && (top ? bp < p.price : bp > p.price)) zig = [{ i: bi, price: bp }, a, p, b];
    }
    // final leg: bottom 2 -> current price (only when price moved the right way)
    if (last > b.i + 1 && (top ? lastClose < b.price : lastClose > b.price)) zig.push({ i: last, price: lastClose });
    const x0 = zig[0]!.i;
    const levels: Shape[] = lines.slice(1).filter((l) => l.length > 1).map((l) => ({
      pts: [{ i: Math.min(l[0]!.i, x0), price: l[0]!.price }, { i: Math.max(l[l.length - 1]!.i, last), price: l[l.length - 1]!.price }],
      dashed: true,
    }));
    return [{ pts: zig, w: 3 }, ...levels];
  }
    // Rectangle: lead-in leg + zigzag + breakout leg between two flat solid lines
  if (/rectangle/i.test(name) && t.length >= 5 && lines.length >= 2) {
    const top = lines[0]![0]!.price, bot = lines[1]![0]!.price;
    const first = t[0]!, end = t[t.length - 1]!;
    const fromTop = first.price > (top + bot) / 2;
    const zig: Pt2[] = [...t];
    let lead: Pt2 | null = null;
    for (let i = Math.max(0, first.i - 25); cs && i < first.i; i++) {
      const v = fromTop ? cs[i]!.low : cs[i]!.high;
      if (!lead || (fromTop ? v < lead.price : v > lead.price)) lead = { i, price: v };
    }
    if (lead && (fromTop ? lead.price < bot : lead.price > top)) zig.unshift(lead);
    if (last > end.i && (lastClose > top || lastClose < bot)) zig.push({ i: last, price: lastClose });
    const flat = (price: number): Shape => ({ pts: [{ i: first.i, price }, { i: last, price }], w: 3 });
    return [{ pts: zig }, flat(top), flat(bot)];
  }
  if (/head & shoulders/i.test(name) && t.length >= 5) {
    const [ls, n1, hd, n2, rs] = t as [Pt2, Pt2, Pt2, Pt2, Pt2];
    if (n2.i === n1.i) return null;
    const neckAt = (i: number): number => n1.price + ((n2.price - n1.price) * (i - n1.i)) / (n2.i - n1.i);
        const a = ls.i - Math.max(2, n1.i - ls.i);
    const b = Math.min(last, rs.i + Math.max(2, rs.i - n2.i));
    const merged = new Map<number, Pt2>();
    for (const q of [...dome(a, ls, n1.i, neckAt), ...dome(n1.i, hd, n2.i, neckAt), ...dome(n2.i, rs, b, neckAt)]) merged.set(q.i, q);
    return [
      { pts: [...merged.values()].sort((x, y) => x.i - y.i) },
      { pts: [{ i: a, price: neckAt(a) }, { i: last, price: neckAt(last) }], dashed: true },
    ];
  }
  if (/cup & handle/i.test(name) && t.length >= 4) {
    const [l, bot, r, h] = t as [Pt2, Pt2, Pt2, Pt2];
    const rimAt = (i: number): number => (r.i === l.i ? l.price : l.price + ((r.price - l.price) * (i - l.i)) / (r.i - l.i));
    const cup: Pt2[] = [];
    for (let i = l.i; i <= r.i; i++) {
      const w = i <= bot.i ? bot.i - l.i : r.i - bot.i;
      const u = w > 0 ? (i - bot.i) / w : 0;
      cup.push({ i, price: bot.price + (rimAt(i) - bot.price) * u * u });
    }
    const lo = Math.min(h.price, r.price), hi = Math.max(h.price, r.price);
    const neckline = lines[lines.length - 1]?.[0]?.price ?? r.price;
    const inverted = /inverted/i.test(name);
    const brk = (cs as Candle[] | undefined)?.findIndex((c, i) => i > h.i && (inverted ? c.close < neckline : c.close > neckline)) ?? -1;
    const end = brk >= 0 ? { i: brk, price: neckline } : { i: last, price: Math.min(hi, Math.max(lo, lastClose)) };
    const handle = h.i > r.i ? bowl(r, h, h.i < last ? end : h) : [];
    const rim = lines[lines.length - 1];
    return [{ pts: cup }, ...(handle.length ? [{ pts: handle, w: 3 }] : []), ...(rim && rim.length > 1 ? [{ pts: rim, dashed: true }] : [])];
  }
    if (/rounding (bottom|top)/i.test(name) && t.length >= 3) {
    const [l, mid, r] = t as [Pt2, Pt2, Pt2];
    if (!(l.i < mid.i && mid.i < r.i)) return null;
    const neck = lines[lines.length - 1];
    return [
      { pts: bowl(l, mid, r) },
      ...(neck && neck.length > 1 ? [{ pts: neck, dashed: true }] : []),
    ];
  }
  return null;
}
/** Pattern Scanner cards: same look as Recent Signals (chart on top, data below). One chart open at a time. */
export function initPatternCharts(
  fetchCandles: (symbol: string, tf: string) => Promise<Candle[]>,
  format: Formatters,
): void {
    // Default scanner theme: LIGHT
  if (!document.documentElement.dataset.theme) {
    document.documentElement.dataset.theme = "light";
  }

  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);

  let list: Found[] = [];
  let box: HTMLElement | null = null;
  let openKey: string | null | undefined; // undefined = first card, null = all closed
  let live: { key: string; chart: IChartApi } | null = null;

  const card = (key: string): HTMLElement | null =>
    [...(box?.querySelectorAll<HTMLElement>(".pc-card") ?? [])].find((c) => c.dataset.key === key) ?? null;

  const closeChart = (): void => {
    if (!live) return;
    const c = card(live.key);
        live.chart.remove();
    c?.classList.remove("pc-expanded");
    c?.querySelector(".pc-chart")?.remove();
    c?.querySelector(".pc-verify")?.remove();
    const b = c?.querySelector(".pc-btn");
    if (b) b.textContent = "Show chart";
    live = null;
  };

      // Section 08: trend on higher timeframes (close vs EMA20 vs EMA50)
  async function loadMtf(p: Found, el: Element): Promise<void> {
    const status = el.querySelector<HTMLElement>('[data-mtf="status"]');
    const align = el.querySelector<HTMLElement>('[data-mtf="align"]');
    if (!status || !align) return;
    const ema = (v: number[], n: number): number => v.reduce((e, x) => e + (x - e) * (2 / (n + 1)), v[0] ?? 0);
    const trends = await Promise.all(["15m", "1H", "4H", "1D"].map(async (tf) => {
      try {
        const rows = (await fetchCandles(p.symbol, tf)).slice().sort((a, b) => a.timestamp - b.timestamp);
        if (rows.length < 50) return { tf, trend: "N/A" };
        const closes = rows.map((c) => c.close);
        const last = closes[closes.length - 1] ?? 0;
        const fast = ema(closes, 20);
        const slow = ema(closes, 50);
        const trend = last > fast && fast > slow ? "BULLISH" : last < fast && fast < slow ? "BEARISH" : "SIDEWAYS";
        return { tf, trend };
      } catch {
        return { tf, trend: "N/A" };
      }
    }));
    status.textContent = trends.map((t) => `${t.tf}: ${t.trend}`).join(" · ");
    const known = trends.filter((t) => t.trend !== "N/A");
    const same = known.filter((t) => t.trend === p.bias).length;
    align.textContent = !known.length || (p.bias !== "BULLISH" && p.bias !== "BEARISH")
      ? "Not available"
      : `${same}/${known.length} match ${p.bias} · ${same >= 3 ? "Strong" : same === 2 ? "Partial" : "Weak"}`;
  }

    // Section 09: OKX futures data from our server
  async function loadDerivatives(p: Found, el: Element): Promise<void> {
    const show = (key: string, text: string): void => {
      const cell = el.querySelector(`[data-der="${key}"]`);
      if (cell) cell.textContent = text;
    };
    let d: { fundingRate?: number | null; oiChangePct?: number | null; longShortRatio?: number | null; longLiquidationPct?: number | null } = {};
    try {
      const res = await fetch(`https://coingabbarsignals-1.onrender.com/api/v1/patterns/derivatives?symbol=${encodeURIComponent(p.symbol)}`);
      if (res.ok) d = await res.json();
    } catch { /* cells show "Not available" */ }
    const na = "Not available";
    show("oi", d.oiChangePct == null ? na : `${d.oiChangePct >= 0 ? "+" : ""}${d.oiChangePct.toFixed(2)}% (14h)`);
    show("funding", d.fundingRate == null ? na : `${(d.fundingRate * 100).toFixed(4)}%`);
    show("ls", d.longShortRatio == null ? na : d.longShortRatio.toFixed(2));
    show("liq", d.longLiquidationPct == null ? na : `Longs ${d.longLiquidationPct.toFixed(0)}% · Shorts ${(100 - d.longLiquidationPct).toFixed(0)}%`);
  }

    // Section 10: closed signals of this pattern (R = profit / initial risk)
  type Trade = {
    strategyVersion?: string | null; rationale?: string; status?: string; side?: string;
    entry?: number; stop?: number; exit?: number; outcomeClosed?: boolean; outcomeAt?: number;
  };
  async function loadPerformance(p: Found, el: Element): Promise<void> {
    const show = (key: string, text: string): void => {
      const cell = el.querySelector(`[data-perf="${key}"]`);
      if (cell) cell.textContent = text;
    };
    const all = (text: string): void => ["win", "exp", "dd", "avg"].forEach((k) => show(k, text));
    try {
      const res = await fetch("https://coingabbarsignals-1.onrender.com/api/v1/signals?limit=2000");
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Trade[] | { signals?: Trade[]; data?: Trade[] };
      const list = Array.isArray(body) ? body : (body.signals ?? body.data ?? []);
      const results = list
        .filter((t) =>
          t.strategyVersion?.startsWith("PATTERN") &&
          t.rationale?.startsWith(`${p.pattern} pattern`) &&
          (["SL_HIT", "BE_HIT", "TP3_HIT", "CLOSED"].includes(t.status ?? "") || t.outcomeClosed === true))
        .sort((a, b) => (a.outcomeAt ?? 0) - (b.outcomeAt ?? 0))
        .flatMap((t) => {
          const { entry, stop, exit } = t;
          if (typeof entry !== "number" || typeof stop !== "number" || typeof exit !== "number" || entry === stop) return [];
          return [((t.side === "SHORT" ? entry - exit : exit - entry)) / Math.abs(entry - stop)];
        });
      if (!results.length) return all("No closed trades yet");
      const wins = results.filter((r) => r > 0);
      let equity = 0, peak = 0, drawdown = 0;
      for (const r of results) {
        equity += r;
        peak = Math.max(peak, equity);
        drawdown = Math.max(drawdown, peak - equity);
      }
      const expectancy = equity / results.length;
      show("win", `${((wins.length / results.length) * 100).toFixed(0)}% (${results.length} trades)`);
      show("exp", `${expectancy >= 0 ? "+" : ""}${expectancy.toFixed(2)}R`);
      show("dd", `${drawdown.toFixed(2)}R`);
      show("avg", wins.length ? `+${(wins.reduce((a, b) => a + b, 0) / wins.length).toFixed(2)}R` : "No wins yet");
    } catch {
      all("Not available");
    }
  }

  async function openChart(p: Found, offscreen?: HTMLElement): Promise<IChartApi | undefined> {
    const key = keyOf(p);
        const el = offscreen ?? card(key);
    if (!el) return;
    if (!offscreen) closeChart();
        if (!offscreen) void loadMtf(p, el);
    if (!offscreen) void loadDerivatives(p, el);
    if (!offscreen) void loadPerformance(p, el);
    el.classList.add("pc-expanded");
    const host = document.createElement("div");
    host.className = "pc-chart";
    const verify = document.createElement("div");
    verify.className = "pc-verify";
    verify.textContent = "Loading chart…";
    el.prepend(host);
    host.after(verify);
    const toggle = el.querySelector(".pc-btn");
    if (toggle) toggle.textContent = "Hide chart";

    let candles: Candle[];
    try {
      candles = (await fetchCandles(p.symbol, p.timeframe)).slice().sort((a, b) => a.timestamp - b.timestamp);
      if (!candles.length) throw new Error("no candles");
    } catch {
      verify.textContent = "Chart data failed to load. Tap Hide chart, then Show chart to retry.";
      return;
    }
    if (!host.isConnected) return; // closed while loading

    
    const chart = createChart(host, {
      autoSize: true,

      layout: {
        background: { color: "#FFFFFF" },
        textColor: "#526277",
        fontSize: 12,
        fontFamily: "Inter, system-ui, sans-serif",
      },

      grid: {
        vertLines: { color: "#EDF1F6" },
        horzLines: { color: "#EDF1F6" },
      },

      rightPriceScale: {
        borderColor: "#E2E8F0",
        scaleMargins: {
          top: 0.12,
          bottom: 0.12,
        },
      },

      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: "#E2E8F0",
        tickMarkFormatter: format.tick,
      },

      localization: {
        timeFormatter: format.time,
      },

      crosshair: {
        vertLine: {
          color: "#94A3B8",
          width: 1,
          style: 2,
        },
        horzLine: {
          color: "#94A3B8",
          width: 1,
          style: 2,
        },
      },

      handleScale: true,
      handleScroll: true,
    });


    const sec = (i: number): UTCTimestamp => Math.floor(candles[i]!.timestamp / 1000) as UTCTimestamp;
    const ref = candles[candles.length - 1]!.close;
    const precision = Math.min(12, Math.max(2, Math.ceil(-Math.log10(ref)) + 3));
    const series = chart.addSeries(CandlestickSeries, {
      priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) },
      upColor: "#3be39a", downColor: "#ff5c7c", wickUpColor: "#3be39a", wickDownColor: "#ff5c7c", borderVisible: false,
    });
    series.setData(candles.map((c, i) => ({ time: sec(i), open: c.open, high: c.high, low: c.low, close: c.close })));

    // same closed candles the server scanned, checked with the same rules
        const used = candles.filter((c) => c.timestamp <= p.detectedAt);
    // The server scans exactly the last 100 closed candles. Window-sensitive shapes (Rectangle, Triangle, Channel,
    // The server scans the last 220 closed candles, so verify on that exact window first, then on smaller ones.
    type Hit = NonNullable<ReturnType<typeof detectStrictPatterns>[number]>;
    const shifted = (d: Hit | undefined, by: number): Hit | undefined =>
      d && { ...d, lines: d.lines.map((l) => l.map((x) => ({ ...x, i: x.i + by }))), touches: d.touches.map((x) => ({ ...x, i: x.i + by })) };
    const tryWindow = (n: number): Hit | undefined => {
      const base = Math.max(0, used.length - n);
      return shifted(detectStrictPatterns(used.slice(base)).find((d) => d.name === p.pattern), base);
    };
        // Best source: the exact shape the server saved at scan time. It can always be drawn, even for old patterns.
    type Geo = { lines: { i: number; price: number }[][]; touches: { i: number; price: number }[] };
    const t0 = sec(0);
    const step0 = candles.length > 1 ? sec(candles.length - 1) - sec(candles.length - 2) : 0;
    const timeAt = (i: number): UTCTimestamp => (t0 + i * step0) as UTCTimestamp;
        let approx = false;
    // Last resort: rebuild an outline from the swing points of the candles the scan used.
    const approxGeo = (): Geo | undefined => {
      const n = used.length, k = 3;
      if (n < 2 * k + 6) return undefined;
      const raw: { i: number; price: number; hi: boolean }[] = [];
      for (let i = Math.max(k, n - 160); i < n - k; i++) {
        let hi = true, lo = true;
        for (let j = 1; j <= k; j++) {
          if (!(used[i]!.high > used[i - j]!.high && used[i]!.high >= used[i + j]!.high)) hi = false;
          if (!(used[i]!.low < used[i - j]!.low && used[i]!.low <= used[i + j]!.low)) lo = false;
        }
        if (hi) raw.push({ i, price: used[i]!.high, hi: true });
        else if (lo) raw.push({ i, price: used[i]!.low, hi: false });
      }
      const alt: typeof raw = [];
      for (const x of raw) {
        const prev = alt[alt.length - 1];
        if (prev && prev.hi === x.hi) {
          if (x.hi ? x.price > prev.price : x.price < prev.price) alt[alt.length - 1] = x;
        } else alt.push(x);
      }
            const dbl = /double (top|bottom)/i.exec(p.pattern);
      if (dbl) {
        const top = dbl[1]!.toLowerCase() === "top";
        for (let i = alt.length - 3; i >= 0; i--) {
          const [a, m, b] = [alt[i]!, alt[i + 1]!, alt[i + 2]!];
          const h = Math.abs(m.price - (a.price + b.price) / 2);
          if (a.hi !== top || b.hi !== top || m.hi === top || Math.abs(a.price - b.price) > 0.25 * h) continue;
          // skip if a later close already broke past the two tops / bottoms
          const edge = top ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
          if (used.slice(b.i + 1).some((c) => (top ? c.close > edge : c.close < edge))) continue;
          const pts = [a, m, b].map(({ i, price }) => ({ i, price }));
          return { touches: pts, lines: [pts, [{ i: a.i, price: m.price }, { i: n - 1, price: m.price }]] };
        }
        return undefined;
      }
      if (/wedge|triangle/i.test(p.pattern)) {
        type P = { i: number; price: number };
        const fit = (q: P[]) => {
          const mx = q.reduce((v, x) => v + x.i, 0) / q.length, my = q.reduce((v, x) => v + x.price, 0) / q.length;
          const m = q.reduce((v, x) => v + (x.i - mx) * (x.price - my), 0) / q.reduce((v, x) => v + (x.i - mx) ** 2, 0);
          return { m, at: (i: number) => my + m * (i - mx) };
        };
        for (let count = 8; count >= 5; count--) {
          if (alt.length < count) continue;
          const seg = alt.slice(-count), hs = seg.filter((x) => x.hi), ls = seg.filter((x) => !x.hi);
          const u = fit(hs), d = fit(ls), from = seg[0]!.i, to = seg[count - 1]!.i;
          const w0 = u.at(from) - d.at(from), w1 = u.at(to) - d.at(to);
          if (!(w0 > 0 && w1 > 0)) continue;
          // change of each line over the pattern, compared with its starting width
          const up = (u.m * (to - from)) / w0, dn = (d.m * (to - from)) / w0, flat = 0.15, narrow = w1 / w0 < 0.8;
          const ok =
            /falling wedge/i.test(p.pattern) ? up < -flat && dn < -flat && narrow :
            /rising wedge/i.test(p.pattern) ? up > flat && dn > flat && narrow :
            /ascending/i.test(p.pattern) ? Math.abs(up) <= flat && dn > flat :
            /descending/i.test(p.pattern) ? up < -flat && Math.abs(dn) <= flat :
            up < -flat && dn > flat;
          const near = (q: P[], l: typeof u) => q.every((x) => Math.abs(x.price - l.at(x.i)) <= 0.15 * w0);
          if (!ok || !near(hs, u) || !near(ls, d)) continue;
          const line = (l: typeof u) => [{ i: from, price: l.at(from) }, { i: to, price: l.at(to) }];
          return { touches: seg.map(({ i, price }) => ({ i, price })), lines: [line(u), line(d)] };
        }
        return undefined;
      }
      const want = Math.max(4, Math.min(8, p.points ?? 5));
      const tail = alt.slice(-want).map(({ i, price }) => ({ i, price }));
      return tail.length >= 3 ? { touches: tail, lines: [tail] } : undefined;
    };
    const fromSaved = (): Geo | undefined => {
      const sh = p.shape;
      if (!sh || step0 <= 0 || sh.touches.length < 3) return undefined;
      const conv = (x: { t: number; price: number }) => ({ i: Math.round((x.t / 1000 - t0) / step0), price: x.price });
      return { lines: sh.lines.map((l) => l.map(conv)), touches: sh.touches.map(conv) };
    };
    const found: Geo | undefined =
      fromSaved() ?? tryWindow(300) ?? tryWindow(220) ?? tryWindow(180) ?? tryWindow(150) ?? tryWindow(120) ?? tryWindow(100) ?? tryWindow(80) ??
      detectStrictPatterns(used).find((d) => d.name === p.pattern) ?? ((approx = true), approxGeo());
        // Show the complete fetched candle history by default
        let first = Math.max(0, candles.length - 80);

    if (!found) {
            verify.textContent = "ℹ Pattern outline is not drawn: the live candles moved after this scan. Tap Scan Now to refresh.";
      verify.style.color = "#65758b";
    } else {
      const color = p.bias === "BULLISH" ? "#0f9f66" : p.bias === "BEARISH" ? "#e0405f" : "#7c5cff";
      const shapes: Shape[] =
        shapeFor(approx && !/double|wedge|triangle/i.test(p.pattern) ? "" : p.pattern, found.touches, found.lines, candles.length - 1, candles[candles.length - 1]!.close, candles) ??
        found.lines.map((pts) => ({ pts, dashed: /double|triple|rising valleys|falling peaks/i.test(p.pattern) && pts.length === 2 }));
      for (const sh of shapes) {
        const s = chart.addSeries(LineSeries, { color, lineWidth: (sh.w ?? 2) as 1 | 2 | 3 | 4, lineStyle: sh.dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
                const cp = cleanPts(sh.pts);
        if (cp.length >= 2) s.setData(cp.map((x) => ({ time: timeAt(x.i), value: x.price })));
      }

            // Triple Top / Bottom: shade the area between the three swings and the neckline
      const neck = found.lines[2]?.[0]?.price, lead = found.lines[0];
      if (/triple (top|bottom)/i.test(p.pattern) && neck !== undefined && lead && found.touches.length === 5) {
        const a = lead[0]!, b = found.touches[0]!, z = found.touches[4]!;
        const cross = (x: Pt2, y: Pt2): Pt2 => ({ i: Math.round(x.i + ((y.i - x.i) * (neck - x.price)) / (y.price - x.price || 1)), price: neck });
        const end = lead.length > 6 ? [cross(z, lead[6]!)] : [];
        const fill = cleanPts([cross(a, b), ...found.touches, ...end]);
        const rgb = p.bias === "BEARISH" ? "224,64,95" : "15,159,102";
        const area = chart.addSeries(BaselineSeries, {
          baseValue: { type: "price", price: neck },
          topFillColor1: `rgba(${rgb},.16)`, topFillColor2: `rgba(${rgb},.16)`, bottomFillColor1: `rgba(${rgb},.16)`, bottomFillColor2: `rgba(${rgb},.16)`,
          topLineColor: "rgba(0,0,0,0)", bottomLineColor: "rgba(0,0,0,0)", priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        });
        area.setData(fill.map((x) => ({ time: timeAt(x.i), value: x.price })));
      }
            // Double Top / Bottom: mark the first close through the neckline
      const nl = /double (top|bottom)/i.test(p.pattern) ? found.touches[1]?.price : undefined;
      const down = /top/i.test(p.pattern);
      const brk = nl === undefined ? -1 : candles.findIndex((c, i) => i > found.touches[2]!.i && (down ? c.close < nl : c.close > nl));
      const brkMark = brk < 0 ? [] : [{ time: sec(brk), position: down ? ("aboveBar" as const) : ("belowBar" as const), shape: "square" as const, color: "#f97316", text: "Breakout" }];
      createSeriesMarkers(series, found.touches.map((x, k) => ({ x, k })).filter(({ x }) => x.i >= 0 && x.i < candles.length).map(({ x, k }) => ({
        time: sec(x.i),
        position: x.price >= (candles[x.i]!.high + candles[x.i]!.low) / 2 ? ("aboveBar" as const) : ("belowBar" as const),
        shape: "circle" as const,
        color,
                        text: /cup & handle/i.test(p.pattern) && (k === 1 || k === 3) ? (k === 1 ? "Cup" : "Handle") : String(k + 1),
      })).concat(brkMark as never[]).sort((a, b) => a.time - b.time));
            // zoom to the pattern: a little room on the left, never fewer than 40 candles
      const start = Math.min(...found.touches.map((x) => x.i), ...found.lines.flat().map((x) => x.i));
      first = Math.max(0, Math.min(start - 8, candles.length - 40));
      verify.textContent = approx
        ? `≈ Approximate outline from this scan's swing points (${found.touches.length} points)`
        : `✔ Verified on chart · numbered dots = ${found.touches.length} pattern points`;
      verify.style.color = "#19df91";
    }
            // pattern name, time and tapped candle's OHLC on top of the chart
    host.style.position = "relative";
        const light = document.documentElement.dataset.theme === "light";
    const tag = document.createElement("div");
    tag.style.cssText = "position:absolute;left:8px;top:6px;z-index:3;pointer-events:none;font-size:10px;font-weight:800;line-height:1.5;padding:4px 8px;border-radius:6px;background:rgba(127,150,180,.18)";
    tag.style.color = light ? "#142235" : "#dbe8f5";
    tag.textContent = `${p.symbol.replace(/USDT$/, "/USDT")} · ${p.timeframe} · ${p.pattern}`;
    const ohlc = document.createElement("div");
    ohlc.style.cssText = "font-size:9px;font-weight:600;white-space:pre";
    tag.append(ohlc);
        host.append(tag);
    // live Indian time, updated every second
    const clock = document.createElement("div");
    clock.style.cssText = "font-size:9px;font-weight:700";
    tag.append(clock);
    const tick = (): void => { clock.textContent = `🕒 Now: ${fmtTime(Date.now())}`; };
    tick();
    const timer = setInterval(() => { if (host.isConnected) tick(); else clearInterval(timer); }, 1000);
    const num = (v: number): string => String(Number(v.toPrecision(6)));
    const showCandle = (time?: unknown): void => {
      const c = candles.find((_, i) => sec(i) === time) ?? candles[candles.length - 1]!;
      ohlc.textContent = `Candle: ${fmtTime(c.timestamp)}\nO ${num(c.open)}  H ${num(c.high)}  L ${num(c.low)}  C ${num(c.close)}`;
    };
    showCandle();
    chart.subscribeCrosshairMove((e) => showCandle(e.time));
    chart.subscribeClick((e) => showCandle(e.time));

    // entry, target and invalidation zones; target = pattern height measured from the breakout level
    let extraBars = 2;
    if (found && found.touches.length) {
      const level = (text: string | undefined, side: "above" | "below"): number | undefined => {
        const m = new RegExp(`${side}\\D*?(\\d+(?:\\.\\d+)?)`, "i").exec(text ?? "");
        return m ? Number(m[1]) : undefined;
      };
            const span = candles.slice(Math.max(0, Math.min(...found.touches.map((x) => x.i))), Math.max(...found.touches.map((x) => x.i)) + 1);
      const spanHeight = span.length
        ? Math.max(...span.map((c) => c.high)) - Math.min(...span.map((c) => c.low))
        : Math.max(...found.touches.map((x) => x.price)) - Math.min(...found.touches.map((x) => x.price));
      // Measured move per pattern: distance from the tested level (tops/bottoms/valleys) to the neckline / resistance.
      const tp = found.touches.map((x) => x.price), mean = (a: number[]): number => a.reduce((q, v) => q + v, 0) / a.length;
      const bear = p.bias === "BEARISH";
      const pick = (a: number, b: number): number => (bear ? Math.min(a, b) : Math.max(a, b));
      const measured =
        /double (top|bottom)/i.test(p.pattern) && tp.length >= 3 ? Math.abs(tp[1]! - mean([tp[0]!, tp[2]!])) :
        /triple (top|bottom)/i.test(p.pattern) && tp.length >= 5 ? Math.abs(pick(tp[1]!, tp[3]!) - mean([tp[0]!, tp[2]!, tp[4]!])) :
        /three (rising valleys|falling peaks)/i.test(p.pattern) && tp.length >= 5 ? Math.abs(pick(tp[1]!, tp[3]!) - tp[0]!) :
        /cup & handle/i.test(p.pattern) && tp.length >= 4 ? Math.abs(pick(tp[0]!, tp[2]!) - tp[1]!) : 0;
      const height = measured > 0 ? measured : spanHeight;
      const n = candles.length;
      const step = sec(n - 1) - sec(n - 2);
      const times = Array.from({ length: 16 }, (_, k) => (k < 8 ? sec(n - 8 + k) : (sec(n - 1) + step * (k - 7)) as UTCTimestamp));
      const zone = (from: number, to: number, rgb: string, title: string): void => {
        if (Math.min(from, to) <= 0 || from === to) return;
        const band = chart.addSeries(BaselineSeries, {
          baseValue: { type: "price", price: Math.min(from, to) },
          topFillColor1: `rgba(${rgb},.25)`, topFillColor2: `rgba(${rgb},.25)`, topLineColor: `rgba(${rgb},.8)`,
          lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        });
        band.setData(times.map((time) => ({ time, value: Math.max(from, to) })));
        series.createPriceLine({ price: from, color: `rgb(${rgb})`, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title });
      };
      const info = document.createElement("div");
      info.style.color = light ? "#142235" : "#dbe8f5";
      for (const [bias, side, dir] of [["BULLISH", "above", 1], ["BEARISH", "below", -1]] as const) {
        if (p.bias !== bias && p.bias !== "NEUTRAL") continue;
        // candle patterns have no price in "confirm": use the last close
        const entry = level(p.confirm, side) ?? (p.bias === "NEUTRAL" ? undefined : candles[n - 1]!.close);
        if (entry === undefined) continue;
        const entryEnd = entry + dir * height * 0.1;
        const target = entry + dir * height;
        const failNum = /(\d+(?:\.\d+)?)\s*$/.exec(p.fail ?? "");
        const stop = level(p.fail, dir === 1 ? "below" : "above") ?? (failNum ? Number(failNum[1]) : entry - dir * height * 0.1); // no price: back inside the pattern
        zone(entry, entryEnd, "59,130,246", "Entry");
        zone(target, target + dir * height * 0.1, "16,185,129", "Target");
        if (stop !== undefined) zone(stop, stop - dir * height * 0.1, "239,68,68", "Invalid");
        const line = document.createElement("div");
        line.textContent = `${dir === 1 ? "▲" : "▼"} Entry ${num(entry)}–${num(entryEnd)} · Target ${target > 0 ? num(target) : "—"} · Invalid ${stop !== undefined ? num(stop) : "back inside"}`;
        info.append(line);
      }
      verify.append(info);
      extraBars = 9;
    }
                chart.timeScale().setVisibleLogicalRange({ from: first, to: candles.length + extraBars });
    return chart;
  }
    function render(container: HTMLElement, items: Found[]): void {
    closeChart();
        box = container;
    box.classList.add("pc-list");
    list = items;
    if (!items.length) {
      container.innerHTML = '<div class="pc-empty">No matching patterns found.</div>';
      return;
    }
    const css = `<style>
      .pcx-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px}
      .pcx-pair{font-size:16px;font-weight:800}.pcx-pair small{font-size:10px;opacity:.6;margin-left:5px}
      .pcx-name{font-size:12px;font-weight:700;opacity:.8}
      .pcx-tags{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
      .pcx-tag{font-size:9px;font-weight:800;padding:3px 9px;border-radius:99px;background:rgba(127,150,180,.15)}
      .pcx-tag.pc-up{background:rgba(25,223,145,.15)}.pcx-tag.pc-down{background:rgba(255,82,102,.15)}
      .pcx-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      .pcx-grid>div{min-width:0;padding:7px 9px;border-radius:8px;background:rgba(127,150,180,.1);font-size:11px;font-weight:700;line-height:1.4;overflow-wrap:anywhere}
      .pcx-grid span{display:block;font-size:8px;letter-spacing:.6px;text-transform:uppercase;opacity:.6}
    </style>`;
    container.innerHTML = css + items.map((p) => {
      const cls = p.bias === "BULLISH" ? "pc-up" : p.bias === "BEARISH" ? "pc-down" : "pc-flat";
      const n = Number(p.price);
      const dec = n > 0 && n < 1 ? Math.min(12, Math.ceil(-Math.log10(n)) + 3) : 2;
      const done = p.status === "CONFIRMED";
      return `<div class="pc-card" data-key="${esc(keyOf(p))}">
        <div class="pcx-head">
          <div><div class="pcx-pair">${esc(p.symbol.replace(/USDT$/, "/USDT"))}<small>${esc(p.timeframe)}</small></div><div class="pcx-name">${esc(p.pattern)}</div></div>
          <div class="pcx-tags"><b class="pcx-tag ${cls}">${esc(p.bias)}</b><b class="pcx-tag">${done ? "✅ Confirmed" : "⏳ Forming"}</b></div>
        </div>
        <div class="pcx-grid">
          <div><span>Price</span>${Number.isFinite(n) ? "$" + n.toFixed(dec) : "—"}</div>
                    <div><span>Last candle</span>${esc(fmtTime(Number(p.detectedAt)))}</div>
          ${p.formingAt ? `<div><span>Forming since</span>${esc(fmtTime(new Date(p.formingAt).getTime()))}</div>` : ""}
          ${p.confirmedAt ? `<div><span>Confirmed at</span>${esc(fmtTime(new Date(p.confirmedAt).getTime()))}</div>` : ""}
          <div><span>${done ? "Confirmed by" : "Confirms on"}</span>${esc(p.confirm ?? "—")}</div>
          <div><span>Invalid on</span>${esc(p.fail ?? "—")}</div>
                </div>

                ${callHtml(p)}

        ${p.analysis ? `
        <details class="pc-analysis">
          <summary>▤ Complete Technical Analysis</summary>

          <h4>01 · Pattern Intelligence</h4>
          <div class="pcx-grid">
            <div><span>Category</span>${esc(p.analysis.category)}</div>
            <div><span>Formation points</span>${esc(p.points ?? 0)}</div>
            <div><span>Strength score</span>${esc(p.analysis.strength)}/100</div>
            <div><span>Pattern duration</span>${esc(p.analysis.duration)} candles</div>
          </div>

          <h4>02 · Technical Indicators</h4>
          <div class="pcx-grid">
            <div><span>RSI (14)</span>${esc(p.analysis.indicators.rsi?.toFixed(2) ?? "N/A")} · ${esc(p.analysis.indicators.rsiZone)}</div>
            <div><span>MACD</span>${esc(p.analysis.indicators.macd)}</div>
            <div><span>EMA 20</span>${esc(p.analysis.indicators.ema20 ?? "N/A")}</div>
            <div><span>EMA 50</span>${esc(p.analysis.indicators.ema50 ?? "N/A")}</div>
            <div><span>SMA 200</span>${esc(p.analysis.indicators.sma200 ?? "N/A")}</div>
            <div><span>ADX</span>${esc(p.analysis.indicators.adx?.toFixed(2) ?? "N/A")} · ${esc(p.analysis.indicators.adxStrength)}</div>
            <div><span>ATR</span>${esc(p.analysis.indicators.atr ?? "N/A")}</div>
            <div><span>VWAP</span>${esc(p.analysis.indicators.vwap ?? "N/A")}</div>
            <div><span>Bollinger Bands</span>${esc(p.analysis.indicators.bollinger)}</div>
            <div><span>Stoch RSI</span>${esc(p.analysis.indicators.stochRsi ?? "N/A")}</div>
          </div>

          <h4>03 · Volume Analysis</h4>
          <div class="pcx-grid">
            <div><span>Current volume</span>${esc(p.analysis.volume.current)}</div>
            <div><span>Average volume</span>${esc(p.analysis.volume.average20.toFixed(2))}</div>
            <div><span>Volume ratio</span>${esc(p.analysis.volume.ratio.toFixed(2))}×</div>
            <div><span>Volume status</span>${esc(p.analysis.volume.status)}</div>
            <div><span>OBV</span>${esc(p.analysis.volume.obv ?? "N/A")}</div>
            <div><span>OBV divergence</span>${esc(p.analysis.volume.divergence)}</div>
          </div>

          <h4>04 · Market Structure / SMC</h4>
          <div class="pcx-grid">
            <div><span>Structure trend</span>${esc(p.analysis.structure?.trend ?? "Unavailable")}</div>
            <div><span>Premium / Discount</span>${esc(p.analysis.structure?.zone ?? "Unavailable")}</div>
            <div><span>Last structure break</span>${esc(p.analysis.structure?.lastBreak?.type ?? "None")}</div>
            <div><span>Liquidity sweep</span>${esc(p.analysis.structure?.sweep?.side ?? "None")}</div>
            <div><span>Order block</span>${p.analysis.structure?.orderBlock ? "Detected" : "None"}</div>
            <div><span>Fair Value Gap</span>${p.analysis.structure?.fvg ? "Detected" : "None"}</div>
          </div>

          <h4>05 · Support & Resistance</h4>
          <div class="pcx-grid">
            <div><span>Nearest support</span>${esc(p.analysis.supportResistance.support ?? "N/A")}</div>
            <div><span>Nearest resistance</span>${esc(p.analysis.supportResistance.resistance ?? "N/A")}</div>
          </div>

          <h4>06 · Fibonacci Analysis</h4>
          <div class="pcx-grid">
            <div><span>Golden pocket low</span>${esc(p.analysis.fibonacci?.pocketMin ?? "N/A")}</div>
            <div><span>Golden pocket high</span>${esc(p.analysis.fibonacci?.pocketMax ?? "N/A")}</div>
            <div><span>Retracement</span>${p.analysis.fibonacci ? (p.analysis.fibonacci.retrace * 100).toFixed(2) + "%" : "N/A"}</div>
            <div><span>In golden pocket</span>${p.analysis.fibonacci?.inPocket ? "YES" : "NO"}</div>
          </div>

          <h4>07 · Risk Management</h4>
          <div class="pcx-grid">
            <div><span>Entry reference</span>${esc(p.analysis.risk.entry)}</div>
            <div><span>Stop reference</span>${esc(p.analysis.risk.stop)}</div>
            <div><span>Target 1 · 2R</span>${esc(p.analysis.risk.target1)}</div>
            <div><span>Target 2 · 3R</span>${esc(p.analysis.risk.target2)}</div>
            <div><span>Risk percentage</span>${p.analysis.risk.riskPercent.toFixed(2)}%</div>
            <div><span>Reward percentage</span>${p.analysis.risk.rewardPercent.toFixed(2)}%</div>
            <div><span>Risk / Reward</span>1 : ${esc(p.analysis.risk.riskReward)}</div>
          </div>

          <h4>08 · Multi-Timeframe Analysis</h4>
          <div class="pcx-grid">
            <div><span>MTF status</span><span data-mtf="status">Loading…</span></div>
            <div><span>Alignment</span><span data-mtf="align">—</span></div>
          </div>

          <h4>09 · Derivatives Analysis</h4>
          <div class="pcx-grid">
                        <div><span>Open Interest</span><span data-der="oi">Loading…</span></div>
            <div><span>Funding Rate</span><span data-der="funding">Loading…</span></div>
            <div><span>Long / Short</span><span data-der="ls">Loading…</span></div>
            <div><span>Liquidations</span><span data-der="liq">Loading…</span></div>
          </div>

          <h4>10 · Historical Performance</h4>
          <div class="pcx-grid">
                        <div><span>Historical win rate</span><span data-perf="win">Loading…</span></div>
            <div><span>Expectancy</span><span data-perf="exp">Loading…</span></div>
            <div><span>Maximum drawdown</span><span data-perf="dd">Loading…</span></div>
            <div><span>Average profit</span><span data-perf="avg">Loading…</span></div>
          </div>

        </details>
        ` : ""}

        <button type="button" class="pc-btn">Show chart</button>
      </div>`;
    }).join("");
    openKey = undefined; // each inline open always shows its own chart
    const key = keyOf(items[0]!);
    const target = items.find((p) => keyOf(p) === key);
    if (target) void openChart(target);
  }

  document.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>(".pc-btn");
    const el = btn?.closest<HTMLElement>(".pc-card");
    if (!btn || !el) return;
    const key = el.dataset.key ?? "";
    if (live?.key === key) {
      openKey = null;
      closeChart();
    } else {
      openKey = key;
      const p = list.find((x) => keyOf(x) === key);
      if (p) void openChart(p);
    }
  });

  // ---- auto download the chart image when a pattern is confirmed ----
  const SHOT_API = "https://coingabbarsignals-1.onrender.com/api/v1";
  const SHOT_TFS = ["5m", "15m", "1H", "4H", "1D"]; // remove the ones you don't want
  const since = Date.now() - 10 * 60_000; // never download old patterns
  const read = (k: string): string => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
  const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
  let on = read("cgs-shot-on") === "1";
  const done = new Set(read("cgs-shot-done").split("\n").filter(Boolean));
  let busy = false;

  async function saveShot(p: Found): Promise<boolean> {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:900px";
    document.body.append(host);
    let chart: IChartApi | undefined;
    try {
      chart = await openChart(p, host);
      if (!chart) return false;
      await new Promise((r) => setTimeout(r, 800)); // let the chart paint
      const shot = chart.takeScreenshot();
      const k = shot.width / (host.querySelector<HTMLElement>(".pc-chart")?.clientWidth || shot.width);
      const lines = [
        `${p.symbol} · ${p.timeframe} · ${p.pattern} · ${p.bias}`,
        `${p.status}: ${fmtTime((p as Found & { at: number }).at)}`,
        ...[...host.querySelectorAll(".pc-verify div div")].map((d) => d.textContent ?? ""),
      ];
      const out = document.createElement("canvas");
      const head = Math.round((lines.length * 22 + 16) * k);
      out.width = shot.width;
      out.height = shot.height + head;
      const g = out.getContext("2d");
      if (!g) return false;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, out.width, out.height);
      g.fillStyle = "#142235";
      g.font = `bold ${Math.round(15 * k)}px system-ui, sans-serif`;
      lines.forEach((t, i) => g.fillText(t, 12 * k, (26 + i * 22) * k));
      g.drawImage(shot, 0, head);
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/png"));
      if (!blob) return false;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${p.symbol}_${p.timeframe}_${p.pattern.replace(/\W+/g, "-")}_${p.status}_${Date.now()}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      return true;
    } finally {
      chart?.remove();
      host.remove();
    }
  }

  async function checkConfirmed(): Promise<void> {
    if (!on || busy || document.visibilityState !== "visible") return;
    busy = true;
    try {
            const fresh: (Found & { id: string; key: string; at: number })[] = [];
      for (const tf of SHOT_TFS) {
        for (const status of ["FORMING", "CONFIRMED"]) {
          const res = await fetch(`${SHOT_API}/patterns/history?status=${status}&timeframe=${tf}&days=3&limit=100`);
          if (!res.ok) continue;
          const body = (await res.json()) as { patterns?: (Found & { id: string; formingAt?: string })[] };
          for (const p of body.patterns ?? []) {
            const at = new Date((status === "CONFIRMED" ? p.confirmedAt : p.formingAt) ?? 0).getTime();
            const key = `${p.id}:${status}`;
            if (at >= since && !done.has(key)) fresh.push({ ...p, key, at });
          }
        }
      }
      fresh.sort((a, b) => a.at - b.at); // same order as the calls came
      for (const p of fresh) {
        if (!on) return;
        if (!(await saveShot(p))) continue;
        done.add(p.key);
        write("cgs-shot-done", [...done].slice(-500).join("\n"));
      }
    } catch (e) {
      console.error("auto chart download:", e);
    } finally {
      busy = false;
    }
  }

  const shotBtn = document.createElement("button");
  shotBtn.type = "button";
  shotBtn.style.cssText = "position:fixed;left:10px;bottom:10px;z-index:9999;padding:8px 12px;border-radius:99px;border:1px solid #245c94;background:#fff;color:#245c94;font:700 12px system-ui,sans-serif;cursor:pointer";
  const label = (): void => { shotBtn.textContent = `📥 Auto image: ${on ? "ON" : "OFF"}`; };
  label();
  shotBtn.addEventListener("click", () => {
    on = !on;
    write("cgs-shot-on", on ? "1" : "0");
    label();
    void checkConfirmed();
  });
  document.body.append(shotBtn);
  setInterval(() => void checkConfirmed(), 20_000);
  void checkConfirmed();

  (window as unknown as { CGSRenderPatterns: typeof render }).CGSRenderPatterns = render;
}
