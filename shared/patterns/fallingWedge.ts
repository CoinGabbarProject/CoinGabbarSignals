import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Falling Wedge. */
export function detectFallingWedge(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'falling-wedge', name: 'Falling Wedge', minBars: 18, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
