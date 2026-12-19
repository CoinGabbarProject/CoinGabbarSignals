import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Double Top. */
export function detectDoubleTop(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'double-top', name: 'Double Top', minBars: 8, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2.5, minTouches: 3, breakoutAtr: 0.15,
  });
}
