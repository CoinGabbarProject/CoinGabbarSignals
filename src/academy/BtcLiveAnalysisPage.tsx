
import React, { useEffect, useMemo, useState } from "react";
import { MarketSymbolApp } from "../market/MarketSymbolApp.js";
import { API_BASE, fetchCandles } from "../market/marketApi.js";
import {
  calcIndicators,
  calcLevels,
  emaSeries
} from "../../shared/indicators.js";
import type { Candle, Timeframe } from "../../shared/market.js";

type FrameData = {
  candles: Candle[];
  status: "loading" | "ready" | "error";
};

type Ticker = {
  price: number;
  change: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  updated: number;
};

const frames: Timeframe[] = ["15m", "1H", "4H", "1D"];

const money = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n)
    ? "Unavailable"
    : "$" + n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });

const pct = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n)
    ? "Unavailable"
    : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

const metric = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n)
    ? "Unavailable"
    : n.toFixed(digits);

const panel: React.CSSProperties = {
  background: "#08182b",
  border: "1px solid #1b3552",
  borderRadius: 10,
  padding: 16,
  minWidth: 0
};

const heading: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 800,
  color: "#e7f1fb",
  margin: "0 0 12px"
};

function Stat({
  label,
  value,
  note
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div style={{
      ...panel,
      padding: 13
    }}>
      <div style={{ color: "#8298b1", fontSize: 11 }}>
        {label}
      </div>
      <div style={{
        color: "#edf6ff",
        fontSize: 19,
        fontWeight: 800,
        marginTop: 7,
        overflowWrap: "anywhere"
      }}>
        {value}
      </div>
      {note && (
        <div style={{
          color: "#8298b1",
          fontSize: 10,
          marginTop: 5
        }}>
          {note}
        </div>
      )}
    </div>
  );
}

export function BtcLiveAnalysisPage() {
  const [ticker, setTicker] = useState<Ticker | null>(null);
  const [tickerStatus, setTickerStatus] =
    useState<"loading" | "ready" | "error">("loading");

  const [data, setData] = useState<
    Record<string, FrameData>
  >({});

  const [selected, setSelected] = useState<Timeframe>("4H");
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadTicker = async () => {
      try {
        setTickerStatus("loading");

        const [priceResponse, statsResponse] =
          await Promise.all([
            fetch(`${API_BASE}/prices?symbols=BTCUSDT`, {
              signal: controller.signal
            }),
            fetch(
              "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT",
              { signal: controller.signal }
            )
          ]);

        if (!priceResponse.ok || !statsResponse.ok) {
          throw new Error("Market data unavailable");
        }

        const priceJson = await priceResponse.json();
        const stats = await statsResponse.json();

        const price = Number(
          priceJson?.data?.BTCUSDT
        );

        if (!Number.isFinite(price) || price <= 0) {
          throw new Error("Invalid BTC price");
        }

        if (!active) return;

        setTicker({
          price,
          change: Number.isFinite(Number(stats.priceChangePercent))
            ? Number(stats.priceChangePercent)
            : null,
          high: Number(stats.highPrice) || null,
          low: Number(stats.lowPrice) || null,
          volume: Number(stats.quoteVolume) || null,
          updated: Date.now()
        });

        setTickerStatus("ready");
        setLastUpdated(Date.now());
      } catch {
        if (active && !controller.signal.aborted) {
          setTickerStatus("error");
        }
      }
    };

    void loadTicker();

    const interval = window.setInterval(
      loadTicker,
      15000
    );

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadFrames() {
      const results = await Promise.all(
        frames.map(async (tf) => {
          try {
            const candles = await fetchCandles(
              "BTCUSDT",
              tf,
              500,
              controller.signal
            );

            return [tf, {
              candles,
              status: candles.length >= 30 ? "ready" : "error"
            }] as const;
          } catch {
            return [tf, {
              candles: [],
              status: "error"
            }] as const;
          }
        })
      );

      if (!active) return;

      setData(Object.fromEntries(results));
    }

    void loadFrames();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const current = data[selected];

  const indicators = useMemo(() => {
    if (!current || current.status !== "ready") {
      return null;
    }

    return calcIndicators(current.candles);
  }, [current]);

  const levels = useMemo(() => {
    if (!current || current.status !== "ready") {
      return null;
    }

    return calcLevels(current.candles);
  }, [current]);

  const price = ticker?.price ?? null;

  const ema100 = useMemo(() => {
  if (!current || current.status !== "ready") return null;
  return emaSeries(
    current.candles.map(c => c.close),
    100
  ).at(-1) ?? null;
}, [current]);

const ema200 = useMemo(() => {
  if (!current || current.status !== "ready") return null;
  return emaSeries(
    current.candles.map(c => c.close),
    200
  ).at(-1) ?? null;
}, [current]);
    const nearestSupport = levels?.nearestSupport?.price ?? null;
  const nearestResistance = levels?.nearestResistance?.price ?? null;
  const bullishConfirmed =
    price !== null &&
    nearestResistance !== null &&
    price > nearestResistance;

  const bearishConfirmed =
    price !== null &&
    nearestSupport !== null &&
    price < nearestSupport;

  const updatedText = lastUpdated
    ? new Date(lastUpdated).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "UTC"
      }) + " UTC"
    : "Awaiting data";

  return (
    <article className="btc-research" style={{
      color: "#dce8f5",
      fontSize: 13,
      lineHeight: 1.7,
      display: "grid",
      gap: 15,
      maxWidth: 1100,
      margin: "0 auto",
      paddingBottom: 30
    }}>

      <style>{`
        .btc-research * { box-sizing:border-box; }
        .btc-research .btc-grid {
          display:grid;
          grid-template-columns:repeat(3,minmax(0,1fr));
          gap:10px;
        }
        .btc-research .btc-two {
          display:grid;
          grid-template-columns:repeat(2,minmax(0,1fr));
          gap:10px;
        }
        .btc-research .btc-table {
          width:100%;
          border-collapse:collapse;
          font-size:12px;
        }
        .btc-research .btc-table th,
        .btc-research .btc-table td {
          text-align:left;
          padding:10px 8px;
          border-bottom:1px solid #1b3552;
        }
        .btc-research .btc-table th { color:#91a7bd; }
        .btc-research .btc-positive { color:#19df91; }
        .btc-research .btc-negative { color:#ff6576; }
        .btc-research .btc-muted { color:#8298b1; }
        .btc-research .btc-section { margin-top:3px; }
        .btc-research .btc-section p { color:#b1c2d3; }
        .btc-research .btc-tag {
          display:inline-block;
          border:1px solid #284665;
          padding:3px 8px;
          border-radius:20px;
          color:#9fc6e8;
          font-size:10px;
        }
        .btc-research button {
          cursor:pointer;
        }
        @media(max-width:650px) {
          .btc-research .btc-grid {
            grid-template-columns:repeat(2,minmax(0,1fr));
          }
          .btc-research .btc-two {
            grid-template-columns:1fr;
          }
          .btc-research .btc-table {
            font-size:11px;
          }
          .btc-research .btc-table th,
          .btc-research .btc-table td {
            padding:8px 5px;
          }
        }
      `}</style>

      <header style={{
        ...panel,
        background: "linear-gradient(135deg,#0c2946,#071426)",
        padding: 22
      }}>
        <div style={{
          color:"#f1ae37",
          fontSize:11,
          fontWeight:800,
          letterSpacing:2
        }}>
          COINGABBAR RESEARCH · BITCOIN
        </div>

        <h1 style={{
          fontSize:"clamp(25px,5vw,38px)",
          lineHeight:1.2,
          margin:"12px 0",
          color:"#fff"
        }}>
          Bitcoin Price Today: Live BTC Analysis,
          Support, Resistance and Price Prediction
        </h1>

        <p style={{color:"#a5b9ce",fontSize:13}}>
          Live market data, multi-timeframe technical
          analysis and conditional bullish, bearish
          and neutral scenarios.
        </p>

        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          <span className="btc-tag">BTC / USDT</span>
          <span className="btc-tag">Technical Research</span>
          <span className="btc-tag">Continuously refreshed data</span>
        </div>
      </header>

      <section style={panel}>
        <div style={{
          display:"flex",
          justifyContent:"space-between",
          gap:10,
          flexWrap:"wrap"
        }}>
          <div>
            <div className="btc-muted">BITCOIN LIVE PRICE</div>
            <div style={{
              fontSize:"clamp(28px,6vw,40px)",
              fontWeight:900,
              color:"#fff"
            }}>
              {tickerStatus === "ready"
                ? money(price)
                : tickerStatus === "loading"
                  ? "Loading..."
                  : "Price unavailable"}
            </div>
            <div className={
              (ticker?.change ?? 0) >= 0
                ? "btc-positive"
                : "btc-negative"
            }>
              24H change: {pct(ticker?.change)}
            </div>
          </div>
          <div style={{textAlign:"right",fontSize:11,color:"#8ba2b9"}}>
            <div>Market: BTC/USDT</div>
            <div>Provider: OKX + Binance</div>
            <div>Updated: {updatedText}</div>
          </div>
        </div>

        {tickerStatus === "error" && (
          <p className="btc-negative">
            Live market data could not be loaded.
            Please retry later. No cached price is presented
            as live data.
          </p>
        )}

        <div className="btc-grid" style={{marginTop:16}}>
          <Stat label="24H HIGH" value={money(ticker?.high)} />
          <Stat label="24H LOW" value={money(ticker?.low)} />
          <Stat
            label="24H QUOTE VOLUME"
            value={ticker?.volume == null
              ? "Unavailable"
              : money(ticker.volume)}
            note="Binance BTC/USDT"
          />
        </div>

        <p className="btc-muted" style={{fontSize:10}}>
          Price source: OKX ticker API. 24-hour statistics:
          Binance public ticker. Provider prices may differ
          slightly. Market capitalization, BTC dominance,
          circulating supply and INR conversion are not
          supplied by these endpoints.
        </p>
      </section>

      <section className="btc-section" style={panel}>
        <h2 style={heading}>Bitcoin Live Technical Chart</h2>
        <div id="market-symbol-root">
          <MarketSymbolApp />
        </div>
        <p className="btc-muted" style={{fontSize:10}}>
          Chart and available overlays use the existing
          CoinGabbarSignals market-data implementation.
        </p>
      </section>

      <section style={panel}>
        <h2 style={heading}>Multi-Timeframe Technical Analysis</h2>

        <div style={{
          display:"flex",
          gap:7,
          flexWrap:"wrap",
          marginBottom:14
        }}>
          {frames.map(tf => (
            <button
              key={tf}
              onClick={() => setSelected(tf)}
              style={{
                border:"1px solid #284665",
                borderRadius:6,
                padding:"8px 13px",
                background:selected===tf?"#126ba3":"#0a2037",
                color:"#fff",
                fontWeight:700
              }}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="btc-muted">
          {current?.status === "loading"
            ? "Loading candles..."
            : current?.status === "error"
              ? "Timeframe data unavailable"
              : `${current?.candles.length ?? 0} candles analysed`}
        </div>

        <div className="btc-grid" style={{marginTop:12}}>
          <Stat
            label="RSI (14)"
            value={metric(indicators?.rsi.value)}
            note={indicators?.rsi.zone ?? "Unavailable"}
          />
          <Stat
            label="EMA 20"
            value={money(indicators?.ema20)}
          />
          <Stat
  label="EMA 50"
  value={money(indicators?.ema50)}
/>
<Stat
  label="EMA 100"
  value={money(ema100)}
/>
<Stat
  label="EMA 200"
  value={money(ema200)}
/>
          <Stat
            label="SMA 200"
            value={money(indicators?.sma200)}
          />
          <Stat
            label="MACD"
            value={metric(indicators?.macd.macd, 4)}
            note={indicators?.macd.crossover ?? "Unavailable"}
          />
          <Stat
            label="MACD Histogram"
            value={metric(indicators?.macd.histogram, 4)}
            note={indicators?.macd.histogramState ?? "Unavailable"}
          />
          <Stat
            label="Bollinger Upper"
            value={money(indicators?.bollinger.upper)}
          />
          <Stat
            label="Bollinger Lower"
            value={money(indicators?.bollinger.lower)}
          />
          <Stat
            label="ATR (14)"
            value={money(indicators?.atr.value)}
          />
          <Stat
            label="VWAP"
            value={money(indicators?.vwap.value)}
          />
        </div>

        <p className="btc-muted" style={{fontSize:10}}>
          Indicator calculations use the existing shared
          technical-analysis engine. Values are unavailable
          when the required candle history is insufficient.
        </p>
      </section>

      <section style={panel}>
        <h2 style={heading}>BTC Support and Resistance</h2>

        <table className="btc-table">
          <thead>
            <tr>
              <th>Level</th>
              <th>Price</th>
              <th>Basis</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Nearest resistance</td>
              <td>{money(nearestResistance)}</td>
              <td>Swing-high pivot cluster</td>
            </tr>
            <tr>
              <td>Nearest support</td>
              <td>{money(nearestSupport)}</td>
              <td>Swing-low pivot cluster</td>
            </tr>
            {(levels?.resistances ?? []).slice(1).map((x,i)=>(
              <tr key={`r${i}`}>
                <td>Additional resistance {i+2}</td>
                <td>{money(x.price)}</td>
                <td>{x.touches} pivot touches</td>
              </tr>
            ))}
            {(levels?.supports ?? []).slice(1).map((x,i)=>(
              <tr key={`s${i}`}>
                <td>Additional support {i+2}</td>
                <td>{money(x.price)}</td>
                <td>{x.touches} pivot touches</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="btc-muted" style={{fontSize:10}}>
          Levels are derived from confirmed swing pivots
          clustered using ATR-based tolerance. They are not
          guaranteed reversal points.
        </p>
      </section>

      <section style={panel}>
        <h2 style={heading}>Bitcoin Price Prediction: Three Scenarios</h2>

        <div className="btc-two">
          <div style={{
            ...panel,
            borderColor:"#147b5b"
          }}>
            <h3 className="btc-positive">Bullish Scenario</h3>
            <p>
              BTC needs a confirmed candle close above the
              nearest resistance, followed by sustained
              participation and improving volume.
            </p>
            <div className="btc-muted">Confirmation</div>
            <strong>{money(nearestResistance)}</strong>
            <p>
              Confirmation requires a close above resistance
              on the selected timeframe.
            </p>
            <div className="btc-muted">Invalidation</div>
            <strong>{money(nearestSupport)}</strong>
            <p>
              A loss of the nearest support weakens this
              bullish setup.
            </p>
            <div className="btc-muted">
              Current status: {bullishConfirmed
                ? "Price is above nearest resistance"
                : "Breakout not confirmed"}
            </div>
          </div>

          <div style={{
            ...panel,
            borderColor:"#9d3949"
          }}>
            <h3 className="btc-negative">Bearish Scenario</h3>
            <p>
              BTC needs a confirmed close below the nearest
              support with expanding selling activity.
            </p>
            <div className="btc-muted">Confirmation</div>
            <strong>{money(nearestSupport)}</strong>
            <p>
              Confirmation requires a close below support.
            </p>
            <div className="btc-muted">Invalidation</div>
            <strong>{money(nearestResistance)}</strong>
            <p>
              Recovery above resistance weakens this
              bearish setup.
            </p>
            <div className="btc-muted">
              Current status: {bearishConfirmed
                ? "Price is below nearest support"
                : "Breakdown not confirmed"}
            </div>
          </div>
        </div>

        <div style={{...panel,marginTop:10}}>
          <h3 style={{color:"#e8c56b"}}>Neutral Scenario</h3>
          <p>
            If BTC remains between the nearest support and
            resistance without a confirmed breakout or
            breakdown, the market may continue consolidating.
          </p>
          <p>
            Range: {money(nearestSupport)} to {money(nearestResistance)}
          </p>
          <p className="btc-muted">
            Neutral invalidation: a confirmed close outside
            this range, supported by volume.
          </p>
        </div>
      </section>

      <section style={panel}>
        <h2 style={heading}>Derivatives and Market Positioning</h2>
        <p>
          Open Interest, funding rates, long/short positioning,
          liquidations and spot-versus-futures CVD are important
          inputs for understanding leveraged positioning.
        </p>
        <p className="btc-muted">
          These metrics are not currently exposed through
          the article's verified data endpoints. They are
          intentionally marked unavailable rather than
          populated with estimated values.
        </p>
        <div className="btc-grid">
          {[
            "Open Interest",
            "Funding Rate",
            "Long / Short Ratio",
            "Liquidations",
            "Liquidation Heatmap",
            "Spot / Futures CVD"
          ].map(label=>(
            <Stat key={label} label={label} value="Unavailable" />
          ))}
        </div>
      </section>

      <section style={panel}>
        <h2 style={heading}>ETF and On-Chain Research</h2>
        <div className="btc-two">
          <div>
            <h3>Spot Bitcoin ETFs</h3>
            <p>
              Daily net inflows, outflows and fund-level
              activity should be checked against the latest
              dated reporting session.
            </p>
            <p className="btc-muted">Current verified flow: Unavailable</p>
          </div>
          <div>
            <h3>On-Chain Metrics</h3>
            <p>
              Exchange reserves, whale transfers, long-term
              holder supply, SOPR and MVRV can add context
              to the price structure.
            </p>
            <p className="btc-muted">Current verified metrics: Unavailable</p>
          </div>
        </div>
      </section>

      <section style={panel}>
        <h2 style={heading}>Market Sentiment and Macro Factors</h2>
        <p>
          Bitcoin's broader direction can also respond to
          dollar strength, Treasury yields, Federal Reserve
          expectations, inflation releases, Nasdaq performance,
          regulation and geopolitical developments.
        </p>
        <p className="btc-muted">
          No unverified current event is presented as a
          confirmed BTC price catalyst.
        </p>
      </section>

      <section style={panel}>
        <h2 style={heading}>What Traders Should Watch Next</h2>
        <ul>
          <li>4H candle close around the nearest support or resistance.</li>
          <li>Volume expansion during any breakout attempt.</li>
          <li>RSI and MACD momentum confirmation.</li>
          <li>Changes in funding rates and open interest when verified data is available.</li>
          <li>Latest dated US spot Bitcoin ETF flows.</li>
          <li>Upcoming Federal Reserve and US economic releases.</li>
        </ul>
      </section>

      <section style={panel}>
        <h2 style={heading}>Bitcoin Price Analysis: FAQs</h2>

        <h3>What is the Bitcoin price today?</h3>
        <p>
          The latest available BTC/USDT price is shown in
          the live market statistics section above.
        </p>

        <h3>Why is Bitcoin going up or down?</h3>
        <p>
          Price direction can reflect spot demand, derivatives
          positioning, liquidity, macroeconomic conditions
          and market sentiment.
        </p>

        <h3>What are the major BTC support and resistance levels?</h3>
        <p>
          The article calculates the nearest support and
          resistance from recent confirmed chart pivots.
        </p>

        <h3>Is Bitcoin bullish or bearish right now?</h3>
        <p>
          The bullish and bearish scenarios require
          confirmation beyond the relevant chart levels.
          Until then, the market may remain neutral.
        </p>

        <h3>What is the Bitcoin outlook for the next 24 hours?</h3>
        <p>
          The short-term outlook depends on whether BTC
          confirms a breakout, breaks support or remains
          within its current trading range.
        </p>

        <h3>Which indicators are important for BTC analysis?</h3>
        <p>
          EMA, RSI, MACD, Bollinger Bands, ATR, VWAP and
          volume provide complementary information about
          trend, momentum and volatility.
        </p>

        <h3>Is Bitcoin a good investment at the current price?</h3>
        <p>
          Bitcoin involves substantial volatility and risk.
          This research is informational and does not
          constitute personal investment advice.
        </p>
      </section>

      <section style={panel}>
        <h2 style={heading}>Methodology and Data Sources</h2>
        <ul>
          <li>Live price: existing CoinGabbarSignals OKX price API.</li>
          <li>24-hour statistics: Binance public market ticker.</li>
          <li>Technical candles: existing market candle API.</li>
          <li>Technical calculations: shared/indicators.ts.</li>
          <li>Support and resistance: ATR-clustered swing pivots.</li>
        </ul>
        <p className="btc-muted">
          Analysis timeframe: {selected}. Last data refresh:
          {" "}{updatedText}.
        </p>
        <p className="btc-muted">
          Risk disclaimer: Cryptocurrency markets are highly
          volatile. Technical scenarios are conditional,
          not guaranteed predictions. This content is
          educational and is not financial advice.
        </p>
      </section>

    </article>
  );
}

export default BtcLiveAnalysisPage;
