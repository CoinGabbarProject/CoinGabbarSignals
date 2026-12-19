import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Ascending Channel. */
export function detectAscendingChannel(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'ascending-channel', name: 'Ascending Channel', minBars: 18, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
