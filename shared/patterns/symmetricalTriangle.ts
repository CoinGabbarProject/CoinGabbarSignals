import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Symmetrical Triangle. */
export function detectSymmetricalTriangle(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'symmetrical-triangle', name: 'Symmetrical Triangle', minBars: 18, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
