import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Inverted Cup & Handle. */
export function detectInverseCupHandle(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'inverse-cup-handle', name: 'Inverted Cup & Handle', minBars: 35, maxBars: 160,
    tolerancePct: 0.06, minHeightAtr: 3, minTouches: 3, breakoutAtr: 0.15,
  });
}
