import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Triple Top. */
export function detectTripleTop(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'triple-top', name: 'Triple Top', minBars: 6, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2.5, minTouches: 3, breakoutAtr: 0.15,
  });
}
