import { loadConfig } from "./config/env.js";
import { createApp } from "./app.js";
import { connectMongoDB } from "./db/mongodb.js";
import { createMarketData } from "./engine/okxMarketData.js";
import { MongoSignalStore } from "./engine/mongoStore.js";
import { EngineService } from "./engine/scanner.js";
import { MongoSettingsRepo, SettingsService } from "./engine/settingsStore.js";
import { MongoPresetRepo, PresetService } from "./engine/presetStore.js";
import { PatternAlertService, MongoPatternSeen, loadPatternAlertConfig } from "./engine/patternAlerts.js";
import { saveDetectedPattern } from "./routes/patterns.js";
import { runPatternHistoryCollection } from "./routes/patterns.js";
const config = loadConfig();

const db = await connectMongoDB();

const store = new MongoSignalStore(db);
await store.ensureIndexes();

const settingsRepo = new MongoSettingsRepo(db);
await settingsRepo.ensureIndexes();
const settings = new SettingsService(settingsRepo);
const presets = new PresetService(new MongoPresetRepo(db));

const engine = new EngineService(
  {
     market: createMarketData(undefined, true),
    store,
    exchange: "okx",
    activeSettings: async () => {
      const a = await settings.getActive();
      return a ? { version: a.version, settings: a.settings, requiredData: a.preset?.requiredData ?? [] } : null;
    },
  },
  {
    symbols: config.scan.symbols,
    timeframe: config.scan.timeframe,
    minScore: config.scan.minScore,
    concurrency: config.scan.concurrency,
    candleLimit: 500,
  },
);
engine.startTracker(10_000);

// Automatic Pattern History Collector
const historyEnabled = !["false", "0", "no"].includes(
  (process.env.PATTERN_HISTORY_ENABLED || "true").toLowerCase()
);

const historyIntervalMs = Math.max(
  60_000,
  Math.min(
    3_600_000,
    Number(process.env.PATTERN_HISTORY_INTERVAL_MS) || 300_000
  )
);

const runHistoryCollector = (): void => {
  void runPatternHistoryCollection().catch((error) => {
    console.error(
      "[pattern history collector failed]",
      error instanceof Error ? error.message : String(error)
    );
  });
};

let historyFirstRun: ReturnType<typeof setTimeout> | null = null;
let historyTimer: ReturnType<typeof setInterval> | null = null;

if (historyEnabled) {
  historyFirstRun = setTimeout(runHistoryCollector, 15_000);
  historyTimer = setInterval(runHistoryCollector, historyIntervalMs);

  historyFirstRun.unref();
  historyTimer.unref();

  console.log(
    `[pattern history] automatic collection enabled: every ${Math.round(
      historyIntervalMs / 1000
    )} seconds`
  );
} else {
  console.log("[pattern history] automatic collection disabled");
}

const selfUrl = process.env.RENDER_EXTERNAL_URL;
if (selfUrl) {
  setInterval(() => {
    fetch(`${selfUrl}/api/v1/health`).catch(() => {});
  }, 4 * 60 * 1000).unref();
}

if (config.scan.enabled) {
  engine.start(config.scan.intervalMs);
  console.log(`[engine] auto-scan every ${Math.round(config.scan.intervalMs / 1000)}s: ${config.scan.symbols.join(",")} ${config.scan.timeframe}`);
} else {
  console.log("[engine] auto-scan disabled (set AUTO_SCAN_ENABLED=true to enable)");
}

const patternCfg = loadPatternAlertConfig();
let patternAlerts: PatternAlertService | null = null;
if (patternCfg.enabled) {
  const seen = new MongoPatternSeen(db);
  await seen.ensureIndexes();
  patternAlerts = new PatternAlertService({ market: createMarketData(undefined, true), seen, save: saveDetectedPattern }, patternCfg, config.scan.symbols);
  patternAlerts.start();
  console.log(`[patterns] Telegram alerts every ${Math.round(patternCfg.intervalMs / 1000)}s: ${patternCfg.timeframes.join(",")} ${patternCfg.statuses.join(",")}`);
} else {
  console.log("[patterns] Telegram alerts disabled (set PATTERN_ALERTS_ENABLED=true to enable)");
}

const server = createApp(config, { engine, store, settings, presets }).listen(config.port, config.host, () => {
  console.log(
    `[coingabbarsignals] ${config.appEnv} • http://${config.host}:${config.port}`
  );
});
const shutdown = (): void => {
  engine.stop();
  patternAlerts?.stop();

  if (historyFirstRun) clearTimeout(historyFirstRun);
  if (historyTimer) clearInterval(historyTimer);

  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
