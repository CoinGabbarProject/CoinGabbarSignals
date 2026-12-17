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
  confirm?: string;
  fail?: string;
  points?: number;
  analysis?: any;
};


const CSS = `
.pc-toolbar{
  display:grid;
  grid-template-columns:repeat(4,minmax(0,1fr));
  gap:10px;
  margin:14px 0;
  padding:14px;
  border:1px solid var(--line,#18314e);
  border-radius:12px;
  background:var(--panel2,#07182b);
}
.pc-filter{min-width:0}
.pc-filter label{
  display:block;
  margin-bottom:6px;
  font-size:9px;
  font-weight:800;
  letter-spacing:.8px;
  color:var(--muted,#8ea3b9);
}
.pc-filter .tin{
  width:100%;
  min-width:0;
  box-sizing:border-box;
}
.pc-search{grid-column:span 4}
.pc-card{
  border:1px solid var(--line,#18314e);
  border-radius:12px;
  background:var(--panel2,#07182b);
  margin:10px 0;
  padding:13px;
  color:var(--text,#dbe8f5);
  box-shadow:0 5px 18px rgba(0,0,0,.12);
  transition:border-color .2s,transform .2s;
}
.pc-card:hover{
  border-color:#3773a5;
  transform:translateY(-1px);
}
.pc-grid{
  display:grid;
  grid-template-columns:repeat(4,minmax(0,1fr));
  gap:13px 9px;
}
.pc-grid>div{
  min-width:0;
  font-size:11px;
  line-height:1.5;
  font-weight:700;
  overflow-wrap:anywhere;
}
.pc-grid label{
  display:block;
  margin-bottom:3px;
  color:var(--muted,#8ea3b9);
  font-size:8px;
  letter-spacing:.65px;
  font-weight:700;
}
.pc-grid small{
  color:var(--muted,#8ea3b9);
  font-weight:500;
  margin-left:4px;
}
.pc-2{grid-column:span 2}
.pc-4{grid-column:span 4}
.pc-up{color:#19df91}
.pc-down{color:#ff5266}
.pc-flat{color:#8ea3b9}
.pc-chart{
  width:100%;
  height:300px;
  margin-bottom:10px;
  border-radius:9px;
  overflow:hidden;
}
.pc-chart table{display:table!important;width:100%!important;min-width:0!important;font-size:inherit!important}
.pc-chart tbody{display:table-row-group!important}
.pc-chart tr{display:table-row!important;margin:0!important;padding:0!important;border:0!important;background:none!important}
.pc-chart td:nth-child(n){display:table-cell!important;padding:0!important;border:0!important}
.pc-chart td:nth-child(n)::before{content:none!important;display:none!important}
.pc-verify{
  margin:0 0 10px;
  font-size:10px;
  font-weight:700;
}
.pc-btn{
  width:100%;
  margin-top:13px;
  padding:11px;
  border:1px solid #244565;
  border-radius:8px;
  background:rgba(40,110,160,.12);
  color:#80bfff;
  font-size:11px;
  font-weight:800;
  cursor:pointer;
  transition:.2s;
}
.pc-btn:hover{
  background:rgba(40,110,160,.25);
  border-color:#4388c0;
}
.pc-empty{
  padding:28px 12px;
  text-align:center;
  color:var(--muted,#8ea3b9);
  font-size:12px;
}

.pc-analysis{
  margin-top:12px;
  border:1px solid var(--line,#18314e);
  border-radius:10px;
  background:rgba(100,130,160,.06);
  padding:10px;
}
.pc-analysis summary{
  cursor:pointer;
  font-size:11px;
  font-weight:800;
  color:var(--accent,#36b8ff);
  padding:5px;
}
.pc-analysis h4{
  font-size:10px;
  margin:16px 0 8px;
  padding-bottom:7px;
  border-bottom:1px solid var(--line,#18314e);
  color:var(--text,#dbe8f5);
}
.pc-analysis .pcx-grid{
  margin-bottom:10px;
}
.pc-analysis .pcx-grid>div{
  background:rgba(100,130,160,.09);
  border:1px solid rgba(120,150,180,.08);
}
.pc-analysis[open]{
  padding-bottom:14px;
}
@media(max-width:600px){
  .pc-analysis .pcx-grid{
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
}

@media(max-width:600px){
  .pc-toolbar{grid-template-columns:repeat(2,minmax(0,1fr));padding:10px;gap:10px}
  .pc-search{grid-column:span 2}
  .pc-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:11px 8px}
  .pc-chart{height:260px}
}
html[data-theme=light] .pc-card{
  background:#fff;
  border-color:#d9e2ec;
  color:#142235;
}
html[data-theme=light] .pc-toolbar{
  background:#f7fafd;
  border-color:#d9e2ec;
}
html[data-theme=light] .pc-grid label,
html[data-theme=light] .pc-grid small{color:#5b6b80}
html[data-theme=light] .pc-up{color:#0a9b62}
html[data-theme=light] .pc-down{color:#d6304a}
html[data-theme=light] .pc-btn{
  border-color:#d9e2ec;
  color:#1767a5;
}
`;

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const keyOf = (p: Found): string => `${p.symbol}|${p.pattern}|${p.timeframe}`;
const fmtTime = (ms: number): string =>
  new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) + " IST";

/** Pattern Scanner cards: same look as Recent Signals (chart on top, data below). One chart open at a time. */
export function initPatternCharts(
  fetchCandles: (symbol: string, tf: string) => Promise<Candle[]>,
  format: Formatters,
): void {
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
    c?.querySelector(".pc-chart")?.remove();
    c?.querySelector(".pc-verify")?.remove();
    const b = c?.querySelector(".pc-btn");
    if (b) b.textContent = "Show chart";
    live = null;
  };

  async function openChart(p: Found): Promise<void> {
    const key = keyOf(p);
    const el = card(key);
    if (!el) return;
    closeChart();
    const host = document.createElement("div");
    host.className = "pc-chart";
    const verify = document.createElement("div");
    verify.className = "pc-verify";
    verify.textContent = "Loading chart…";
    el.prepend(host);
    host.after(verify);
    (el.querySelector(".pc-btn") as HTMLElement).textContent = "Hide chart";

    let candles: Candle[];
    try {
      candles = (await fetchCandles(p.symbol, p.timeframe)).slice().sort((a, b) => a.timestamp - b.timestamp);
      if (!candles.length) throw new Error("no candles");
    } catch {
      verify.textContent = "Chart data failed to load. Tap Hide chart, then Show chart to retry.";
      return;
    }
    if (!host.isConnected) return; // closed while loading

    const light = document.documentElement.dataset.theme === "light";
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: light ? "#FFFFFF" : "#07182b" }, textColor: light ? "#5B6B80" : "#8ea3b9", fontSize: 10 },
      grid: { vertLines: { color: light ? "#E6EDF5" : "#10243b" }, horzLines: { color: light ? "#E6EDF5" : "#10243b" } },
      timeScale: { timeVisible: true, tickMarkFormatter: format.tick },
      localization: { timeFormatter: format.time },
      handleScale: false,
      handleScroll: { vertTouchDrag: false, mouseWheel: false },
    });
    live = { key, chart };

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
    const found = detectStrictPatterns(used).find((d) => d.name === p.pattern);
    let first = used.length - 45;

    if (!found) {
      verify.textContent = "✖ NOT VERIFIED: this pattern does not pass the strict rules on the chart data. Do not rely on it.";
      verify.style.color = "#ff5266";
    } else {
      const color = p.bias === "BULLISH" ? "#0f9f66" : p.bias === "BEARISH" ? "#e0405f" : "#7c5cff";
      for (const points of found.lines) {
        const s = chart.addSeries(LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        s.setData(points.map((x) => ({ time: sec(x.i), value: x.price })));
      }
      createSeriesMarkers(series, found.touches.map((x, k) => ({
        time: sec(x.i),
        position: x.price >= (candles[x.i]!.high + candles[x.i]!.low) / 2 ? ("aboveBar" as const) : ("belowBar" as const),
        shape: "circle" as const,
        color,
        text: String(k + 1),
      })));
      first = Math.min(first, ...found.touches.map((x) => x.i - 5), ...found.lines.flat().map((x) => x.i - 5));
      verify.textContent = `✔ Verified on chart · numbered dots = ${found.touches.length} pattern points`;
      verify.style.color = "#19df91";
    }
            // pattern name, time and tapped candle's OHLC on top of the chart
    host.style.position = "relative";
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
      const span = candles.slice(Math.min(...found.touches.map((x) => x.i)), Math.max(...found.touches.map((x) => x.i)) + 1);
      const height = Math.max(...span.map((c) => c.high)) - Math.min(...span.map((c) => c.low));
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
        const stop = level(p.fail, dir === 1 ? "below" : "above") ?? entry - dir * height * 0.1; // no price: back inside the pattern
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
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, first), to: candles.length + extraBars });
  }
    function render(container: HTMLElement, items: Found[]): void {
    closeChart();
    box = container;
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
          <div><span>${done ? "Confirmed by" : "Confirms on"}</span>${esc(p.confirm ?? "—")}</div>
          <div><span>Invalid on</span>${esc(p.fail ?? "—")}</div>
                </div>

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
            <div><span>MTF status</span>Not loaded yet</div>
            <div><span>Alignment</span>Awaiting MTF calculation</div>
          </div>

          <h4>09 · Derivatives Analysis</h4>
          <div class="pcx-grid">
            <div><span>Open Interest</span>Separate market snapshot required</div>
            <div><span>Funding Rate</span>Separate market snapshot required</div>
            <div><span>Long / Short</span>Separate market snapshot required</div>
            <div><span>Liquidations</span>Separate market snapshot required</div>
          </div>

          <h4>10 · Historical Performance</h4>
          <div class="pcx-grid">
            <div><span>Historical win rate</span>Backtest required</div>
            <div><span>Expectancy</span>Backtest required</div>
            <div><span>Maximum drawdown</span>Backtest required</div>
            <div><span>Average profit</span>Backtest required</div>
          </div>

        </details>
        ` : ""}

        <button type="button" class="pc-btn">Show chart</button>
      </div>`;
    }).join("");
    const key = openKey === undefined ? keyOf(items[0]!) : openKey;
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

  (window as unknown as { CGSRenderPatterns: typeof render }).CGSRenderPatterns = render;
}
