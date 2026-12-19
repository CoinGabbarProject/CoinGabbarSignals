import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Bull Flag. */
export function detectBullFlag(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'bull-flag', name: 'Bull Flag', minBars: 35, maxBars: 100,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
