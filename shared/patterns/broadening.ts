import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Broadening Formation. */
export function detectBroadening(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
        kind: 'broadening', name: 'Broadening Formation', minBars: 12, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 5, breakoutAtr: 0.15, minScore: 65,
  });
}
