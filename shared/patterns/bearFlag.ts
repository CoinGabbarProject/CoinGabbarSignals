import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Bear Flag. */
export function detectBearFlag(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'bear-flag', name: 'Bear Flag', minBars: 35, maxBars: 100,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
