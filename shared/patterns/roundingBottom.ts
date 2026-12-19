import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';
/** Dedicated validator for a rounded bullish base. */
export function detectRoundingBottom(candles:Candle[]):PatternResult[]{
 return detectRule(candles,{kind:'rounding-bottom',name:'Rounding Bottom',minBars:45,maxBars:160,tolerancePct:.045,minHeightAtr:2.5,minTouches:3,breakoutAtr:.15});
}
