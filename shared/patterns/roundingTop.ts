import { detectRule } from './core.js';
import type { Candle, PatternResult } from './types.js';
/** Dedicated validator for a rounded bearish top. */
export function detectRoundingTop(candles:Candle[]):PatternResult[]{
 return detectRule(candles,{kind:'rounding-top',name:'Rounding Top',minBars:45,maxBars:160,tolerancePct:.045,minHeightAtr:2.5,minTouches:3,breakoutAtr:.15});
}
