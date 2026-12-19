import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Ascending Triangle. */
export function detectAscendingTriangle(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'ascending-triangle', name: 'Ascending Triangle', minBars: 18, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
