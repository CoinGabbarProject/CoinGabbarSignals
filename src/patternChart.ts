import { CandlestickSeries, LineSeries, createChart, createSeriesMarkers } from "lightweight-charts";
import type { IChartApi, UTCTimestamp } from "lightweight-charts";
import { detectStrictPatterns } from "../shared/strictPatterns";

type Candle = { timestamp: number; open: number; high: number; low: number; close: number };
type Formatters = { tick: (time: unknown, type: number) => string; time: (time: unknown) => string };

/** Tap a coin in Pattern Scanner to see its chart with the detected pattern. One chart at a time. */
export function initPatternCharts(
  fetchCandles: (symbol: string, tf: string) => Promise<Candle[]>,
  format: Formatters,
): void {
  let open: { btn: HTMLElement; row: HTMLTableRowElement; chart: IChartApi | null } | null = null;

  const close = (): void => {
    open?.chart?.remove();
    open?.row.remove();
    open = null;
  };

  const style = document.createElement("style");
  style.textContent =
    ".pat-chart table{display:table!important;min-width:0!important;width:100%!important}" +
    ".pat-chart tr{display:table-row!important}.pat-chart td{padding:0!important;border:0!important}";
  document.head.appendChild(style);

  document.addEventListener("click", async (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>(".pat-btn");
    if (!btn) return;
    const same = open?.btn === btn;
    close();
    const tr = btn.closest("tr");
    if (same || !tr) return;

    const { symbol = "", pattern = "", bias = "", tf = "1H", time = "" } = btn.dataset;
    const row = document.createElement("tr");
    const cell = row.insertCell();
    cell.colSpan = 6;
    cell.style.padding = "0";
    const wrap = document.createElement("div");
    // stays in view even though the table scrolls sideways
    wrap.className = "pat-chart";
    wrap.style.cssText = `position:sticky;left:0;width:${tr.closest("table")?.parentElement?.clientWidth ?? 320}px`;
    const title = document.createElement("div");
    title.style.cssText = "padding:8px 0;font-weight:700";
    title.textContent = `${symbol} · ${pattern} · ${tf}: loading…`;
    const host = document.createElement("div");
    host.style.height = "260px";
    const info = document.createElement("div");
    info.style.cssText = "padding:6px 0 10px;white-space:pre-line;line-height:1.6;font-size:12px";
    wrap.append(title, host, info);
    cell.appendChild(wrap);
    tr.after(row);
    const mine = { btn, row, chart: null as IChartApi | null };
    open = mine;

    let candles: Candle[];
    try {
      candles = (await fetchCandles(symbol, tf)).slice().sort((a, b) => a.timestamp - b.timestamp);
      if (!candles.length) throw new Error("no candles");
    } catch {
      title.textContent = `${symbol}: chart data failed to load. Tap the coin twice to retry.`;
      return;
    }
    if (open !== mine) return; // closed or another coin opened while loading
    title.textContent = `${symbol} · ${pattern} · ${tf}`;

    const light = document.documentElement.dataset.theme === "light";
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { color: light ? "#FFFFFF" : "#07182b" },
        textColor: light ? "#5B6B80" : "#8ea3b9",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: light ? "#E6EDF5" : "#10243b" },
        horzLines: { color: light ? "#E6EDF5" : "#10243b" },
      },
      timeScale: { timeVisible: true, tickMarkFormatter: format.tick },
      localization: { timeFormatter: format.time },
      handleScale: false,
      handleScroll: { vertTouchDrag: false, mouseWheel: false },
    });
    mine.chart = chart;

    const sec = (i: number): UTCTimestamp => Math.floor(candles[i]!.timestamp / 1000) as UTCTimestamp;
    const ref = candles[candles.length - 1]!.close;
    const precision = Math.min(12, Math.max(2, Math.ceil(-Math.log10(ref)) + 3));
    const series = chart.addSeries(CandlestickSeries, {
      priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) },
      upColor: "#3be39a",
      downColor: "#ff5c7c",
      wickUpColor: "#3be39a",
      wickDownColor: "#ff5c7c",
      borderVisible: false,
    });
    series.setData(candles.map((c, i) => ({ time: sec(i), open: c.open, high: c.high, low: c.low, close: c.close })));

    // same closed candles the server scanned, checked with the same rules
    const scanned = Number(time);
    const used = candles.filter((c) => c.timestamp <= scanned);
    const found = detectStrictPatterns(used).find((p) => p.name === pattern);
    let first = used.length - 45;

    if (!found) {
      title.textContent += " · NOT VERIFIED";
      info.textContent = "This pattern does not pass the strict rules on the candle data. Do not rely on it.";
    } else {
      const color = bias === "BULLISH" ? "#0f9f66" : bias === "BEARISH" ? "#e0405f" : "#7c5cff";
      for (const points of found.lines) {
        const s = chart.addSeries(LineSeries, {
          color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData(points.map((p) => ({ time: sec(p.i), value: p.price })));
      }
      // numbered dots on the exact candles that make the pattern
      createSeriesMarkers(series, found.touches.map((p, k) => ({
        time: sec(p.i),
        position: p.price >= (candles[p.i]!.high + candles[p.i]!.low) / 2 ? ("aboveBar" as const) : ("belowBar" as const),
        shape: "circle" as const,
        color,
        text: String(k + 1),
      })));
      first = Math.min(first, ...found.touches.map((p) => p.i - 5), ...found.lines.flat().map((p) => p.i - 5));
      info.textContent = [
        `Status: ${found.status === "CONFIRMED" ? "CONFIRMED" : "FORMING (not confirmed yet)"}`,
        `${found.status === "CONFIRMED" ? "Confirmation" : "Confirms on"}: ${found.confirm}`,
        `Invalid on: ${found.fail}`,
        `Points marked on chart: ${found.touches.length}`,
      ].join("\n");
    }

    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, first), to: candles.length + 2 });
  });
}
