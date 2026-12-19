import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Bear Pennant. */
export function detectBearPennant(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'bear-pennant', name: 'Bear Pennant', minBars: 35, maxBars: 100,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
