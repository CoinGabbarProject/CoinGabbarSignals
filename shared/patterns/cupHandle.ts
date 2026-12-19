import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Cup & Handle. */
export function detectCupHandle(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'cup-handle', name: 'Cup & Handle', minBars: 35, maxBars: 160,
    tolerancePct: 0.06, minHeightAtr: 3, minTouches: 3, breakoutAtr: 0.15,
  });
}
