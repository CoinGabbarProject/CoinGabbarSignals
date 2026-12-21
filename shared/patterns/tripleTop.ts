import { scanTriple } from './tripleBottom.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for Triple Top (mirror of Triple Bottom). */
export function detectTripleTop(candles: Candle[]): PatternResult[] {
  return scanTriple(candles, -1);
}
