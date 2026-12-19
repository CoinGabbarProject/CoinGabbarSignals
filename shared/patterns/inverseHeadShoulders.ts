import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Inverse Head & Shoulders. */
export function detectInverseHeadShoulders(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'inverse-head-shoulders', name: 'Inverse Head & Shoulders', minBars: 5, maxBars: 120,
    tolerancePct: 0.15, minHeightAtr: 3, minTouches: 3, breakoutAtr: 0.15,
  });
}
