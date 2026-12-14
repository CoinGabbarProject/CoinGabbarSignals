import { CandlestickSeries, LineSeries, createChart, createSeriesMarkers } from "lightweight-charts";
import type { IChartApi, UTCTimestamp } from "lightweight-charts";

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
    wrap.append(title, host);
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

    // same candles the server scanned: the last 80 up to the scan time
    let end = candles.length - 1;
    const scanned = Number(time);
    while (end > 0 && scanned && candles[end]!.timestamp > scanned) end--;
    const from = Math.max(0, end - 79);
    const color = bias === "BULLISH" ? "#0f9f66" : "#e0405f";
    let first = end - 45;
    let drawn = false;

    const line = (points: [number, number][]): void => {
      const s = chart.addSeries(LineSeries, {
        color,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s.setData(points.map(([i, value]) => ({ time: sec(i), value })));
      first = Math.min(first, points[0]![0] - 5);
      drawn = true;
    };

    if (pattern.startsWith("Double")) {
      const top = pattern === "Double Top";
      const val = (i: number): number => (top ? candles[i]!.high : candles[i]!.low);
      const inner = (i: number): number => (top ? candles[i]!.low : candles[i]!.high);
      const beyond = (a: number, b: number): boolean => (top ? a > b : a < b);
      const swings: number[] = [];
      for (let i = from + 2; i <= end - 2; i++) {
        if ([i - 2, i - 1, i + 1, i + 2].every((j) => beyond(val(i), val(j)))) swings.push(i);
      }
      const [p1, p2] = swings.slice(-2);
      if (p1 !== undefined && p2 !== undefined) {
        let mid = p1;
        for (let i = p1; i <= p2; i++) if (beyond(inner(mid), inner(i))) mid = i;
        const points: [number, number][] = [[p1, val(p1)], [mid, inner(mid)], [p2, val(p2)]];
        if (end > p2) points.push([end, candles[end]!.close]);
        line(points);
        line([[mid, inner(mid)], [end, inner(mid)]]); // neckline
      }
    } else if (pattern.includes("Engulfing")) {
      if (end > 0) {
        const up = bias === "BULLISH";
        createSeriesMarkers(series, [end - 1, end].map((i) => ({
          time: sec(i),
          position: up ? ("belowBar" as const) : ("aboveBar" as const),
          shape: up ? ("arrowUp" as const) : ("arrowDown" as const),
          color,
        })));
        drawn = true;
      }
    } else if (end - from >= 19) {
      // triangles and wedges: trend lines through the two 10-candle averages the server compares
      for (const key of ["high", "low"] as const) {
        const avg = (start: number): number =>
          candles.slice(start, start + 10).reduce((sum, c) => sum + c[key], 0) / 10;
        const a = avg(end - 19);
        const slope = (avg(end - 9) - a) / 10;
        const at = (i: number): number => a + slope * (i - (end - 14.5));
        line([[end - 19, at(end - 19)], [end, at(end)]]);
      }
    }

    if (!drawn) title.textContent += " (shape no longer visible, scan again)";
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, first), to: candles.length + 2 });
  });
}
