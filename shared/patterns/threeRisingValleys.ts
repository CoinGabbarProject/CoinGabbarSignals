import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Three Rising Valleys. */
export function detectThreeRisingValleys(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'three-rising-valleys', name: 'Three Rising Valleys', minBars: 12, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
