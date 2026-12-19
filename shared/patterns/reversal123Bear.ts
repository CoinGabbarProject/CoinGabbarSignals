import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for 1-2-3 Bearish Reversal. */
export function detectReversal123Bear(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: '123-bear', name: '1-2-3 Bearish Reversal', minBars: 12, maxBars: 100,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
