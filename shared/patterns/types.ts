export type Candle = { high:number; low:number; open:number; close:number };
export type Point = { i:number; price:number };
export type PatternResult = {
  name:string; bias:'BULLISH'|'BEARISH'|'NEUTRAL'; status:'CONFIRMED'|'FORMING';
  lines:Point[][]; touches:Point[]; confirm:string; fail:string;
};
export type PatternKind = 'double-top'|'double-bottom'|'triple-top'|'triple-bottom'|'head-shoulders'|'inverse-head-shoulders'|'ascending-triangle'|'descending-triangle'|'symmetrical-triangle'|'rising-wedge'|'falling-wedge'|'ascending-channel'|'descending-channel'|'rectangle'|'broadening'|'bull-flag'|'bear-flag'|'bull-pennant'|'bear-pennant'|'cup-handle'|'inverse-cup-handle'|'123-bull'|'123-bear'|'three-rising-valleys'|'three-falling-peaks'|'v-bottom'|'v-top'|'rounding-bottom'|'rounding-top';
export type Rule = { kind:PatternKind; name:string; minBars?:number; maxBars?:number; tolerancePct?:number; minHeightAtr?:number; minTouches?:number; breakoutAtr?:number };
