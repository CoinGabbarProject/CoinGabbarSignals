export type Candle = { high:number; low:number; open:number; close:number; volume?:number };
export type Point = { i:number; price:number };
export type PatternResult = {
  name:string; bias:'BULLISH'|'BEARISH'|'NEUTRAL'; status:'CONFIRMED'|'FORMING';
  lines:Point[][]; touches:Point[]; confirm:string; fail:string;
  /** Quality score 0-100 (geometry fit, prior trend, touches, duration, volume, proximity). */
  score?:number;
  /** Candle index that "dates" the pattern: breakout candle if CONFIRMED, else the last swing point. */
  anchor?:number;
};
export type PatternKind = 'double-top'|'double-bottom'|'triple-top'|'triple-bottom'|'head-shoulders'|'inverse-head-shoulders'|'ascending-triangle'|'descending-triangle'|'symmetrical-triangle'|'rising-wedge'|'falling-wedge'|'ascending-channel'|'descending-channel'|'rectangle'|'broadening'|'bull-flag'|'bear-flag'|'bull-pennant'|'bear-pennant'|'cup-handle'|'inverse-cup-handle'|'123-bull'|'123-bear'|'three-rising-valleys'|'three-falling-peaks'|'v-bottom'|'v-top'|'rounding-bottom'|'rounding-top';
/**
 * Per-pattern options. Geometry thresholds live inside core.ts (one strict profile per kind);
 * only the fields below are honoured. Older fields (minBars, tolerancePct, minTouches) are accepted but ignored.
 */
export type Rule = {
  kind:PatternKind; name:string;
  maxBars?:number; minHeightAtr?:number; breakoutAtr?:number;
  /** Minimum quality score (0-100) for a detection to be returned. Default 60. */
  minScore?:number;
  minBars?:number; tolerancePct?:number; minTouches?:number;
};
