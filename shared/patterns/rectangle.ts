import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Rectangle / Trading Range. */
export function detectRectangle(candles: Candle[]): PatternResult[] {
  return detectRule(candles, {
    kind: 'rectangle', name: 'Rectangle / Trading Range', minBars: 18, maxBars: 120,
    tolerancePct: 0.03, minHeightAtr: 2, minTouches: 3, breakoutAtr: 0.15,
  });
}
