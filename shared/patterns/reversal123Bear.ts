import { scan123 } from './reversal123Bull.js';
import type { Candle, PatternResult } from './types.js';

/** Dedicated validator for 1-2-3 Bearish Reversal (mirror of Bullish). */
export function detectReversal123Bear(candles: Candle[]): PatternResult[] {
  return scan123(candles, -1);
}
