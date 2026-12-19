import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for V-Bottom. */
export function detectVBottom(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'v-bottom', name: 'V-Bottom', minBars: 12, maxBars: 80,
    tolerancePct: 0.03, minHeightAtr: 3, minTouches: 3, breakoutAtr: 0.15,
  });
}
