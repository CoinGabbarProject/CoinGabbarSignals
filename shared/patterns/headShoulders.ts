import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Head & Shoulders. */
export function detectHeadShoulders(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'head-shoulders', name: 'Head & Shoulders', minBars: 5, maxBars: 120,
    tolerancePct: 0.15, minHeightAtr: 3, minTouches: 3, breakoutAtr: 0.15,
  });
}
