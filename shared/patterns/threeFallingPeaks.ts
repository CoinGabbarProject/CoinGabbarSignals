import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Three Falling Peaks. */
export function detectThreeFallingPeaks(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'three-falling-peaks', name: 'Three Falling Peaks', minBars: 12, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
