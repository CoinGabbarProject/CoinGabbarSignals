/**
 * Central pattern registry. Every formation has its own validator module under shared/patterns/.
 * Scanner and chart consume this same registry so detection and drawings remain consistent.
 */
import type { Candle, PatternResult } from './patterns/types.js';
import { detectDoubleTop } from './patterns/doubleTop.js';
import { detectDoubleBottom } from './patterns/doubleBottom.js';
import { detectTripleTop } from './patterns/tripleTop.js';
import { detectTripleBottom } from './patterns/tripleBottom.js';
import { detectHeadShoulders } from './patterns/headShoulders.js';
import { detectInverseHeadShoulders } from './patterns/inverseHeadShoulders.js';
import { detectAscendingTriangle } from './patterns/ascendingTriangle.js';
import { detectDescendingTriangle } from './patterns/descendingTriangle.js';
import { detectSymmetricalTriangle } from './patterns/symmetricalTriangle.js';
import { detectRisingWedge } from './patterns/risingWedge.js';
import { detectFallingWedge } from './patterns/fallingWedge.js';
import { detectAscendingChannel } from './patterns/ascendingChannel.js';
import { detectDescendingChannel } from './patterns/descendingChannel.js';
import { detectRectangle } from './patterns/rectangle.js';
import { detectBroadening } from './patterns/broadening.js';
import { detectBullFlag } from './patterns/bullFlag.js';
import { detectBearFlag } from './patterns/bearFlag.js';
import { detectBullPennant } from './patterns/bullPennant.js';
import { detectBearPennant } from './patterns/bearPennant.js';
import { detectCupHandle } from './patterns/cupHandle.js';
import { detectInverseCupHandle } from './patterns/inverseCupHandle.js';
import { detectReversal123Bull } from './patterns/reversal123Bull.js';
import { detectReversal123Bear } from './patterns/reversal123Bear.js';
import { detectThreeRisingValleys } from './patterns/threeRisingValleys.js';
import { detectThreeFallingPeaks } from './patterns/threeFallingPeaks.js';
import { detectVBottom } from './patterns/vBottom.js';
import { detectVTop } from './patterns/vTop.js';
import { detectRoundingBottom } from './patterns/roundingBottom.js';
import { detectRoundingTop } from './patterns/roundingTop.js';

export type PCandle = Candle;
export type Pt = { i:number; price:number };
export type Detected = PatternResult;

export function detectStrictPatterns(all: PCandle[]): Detected[] {
  if (all.length < 40) return [];
  // Only closed candles should be passed by callers. Bound compute cost while retaining long formations.
  const WINDOW = 220;
  const offset = Math.max(0, all.length - WINDOW);
  const candles = all.slice(offset);
  const found: PatternResult[] = [
  ...detectDoubleTop(candles),
  ...detectDoubleBottom(candles),
  ...detectTripleTop(candles),
  ...detectTripleBottom(candles),
  ...detectHeadShoulders(candles),
  ...detectInverseHeadShoulders(candles),
  ...detectAscendingTriangle(candles),
  ...detectDescendingTriangle(candles),
  ...detectSymmetricalTriangle(candles),
  ...detectRisingWedge(candles),
  ...detectFallingWedge(candles),
  ...detectAscendingChannel(candles),
  ...detectDescendingChannel(candles),
  ...detectRectangle(candles),
  ...detectBroadening(candles),
  ...detectBullFlag(candles),
  ...detectBearFlag(candles),
  ...detectBullPennant(candles),
  ...detectBearPennant(candles),
  ...detectCupHandle(candles),
  ...detectInverseCupHandle(candles),
  ...detectReversal123Bull(candles),
  ...detectReversal123Bear(candles),
  ...detectThreeRisingValleys(candles),
  ...detectThreeFallingPeaks(candles),
  ...detectVBottom(candles),
  ...detectVTop(candles),
  ...detectRoundingBottom(candles),
  ...detectRoundingTop(candles),
  ];
  // Best instance per pattern name: CONFIRMED beats FORMING, then higher quality score, then more recent.
  const rank = (p: PatternResult) => (p.status === 'CONFIRMED' ? 1000 : 0) + (p.score ?? 0);
  const newest = (p: PatternResult) => Math.max(-1, ...p.touches.map(t => t.i));
  const unique = new Map<string, PatternResult>();
  for (const item of found) {
    const prev = unique.get(item.name);
    if (!prev || rank(item) > rank(prev) || (rank(item) === rank(prev) && newest(item) > newest(prev))) unique.set(item.name, item);
  }
  // One structure must not be reported under three names (e.g. Triple Bottom + Double Bottom + V-Bottom).
  // Walk best-first and drop any pattern that shares >= 50% of its swing points with one already kept.
  const shared = (a: PatternResult, b: PatternResult) => {
    const hit = a.touches.filter(p => b.touches.some(q => Math.abs(q.i - p.i) <= 2)).length;
    return hit / Math.max(1, Math.min(a.touches.length, b.touches.length));
  };
  const strength = (p: PatternResult) => (p.score ?? 0) + (p.status === 'CONFIRMED' ? 4 : 0) + 3 * p.touches.length;
  const kept: PatternResult[] = [];
  for (const item of [...unique.values()].sort((a, b) => strength(b) - strength(a))) {
    if (!kept.some(k => shared(item, k) >= 0.5)) kept.push(item);
  }
  const shift = (p: Pt): Pt => ({ ...p, i:p.i+offset });
  return kept.map(item => ({
    ...item, lines:item.lines.map(line => line.map(shift)), touches:item.touches.map(shift),
    ...(item.anchor === undefined ? {} : { anchor:item.anchor+offset }),
  }));
}
