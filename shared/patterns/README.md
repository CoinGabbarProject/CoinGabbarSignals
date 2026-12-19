# Dedicated chart-pattern validators

Each `*.ts` file is a dedicated entry point with its own pattern identity and calibration. `core.ts` contains shared pivot extraction and geometric primitives; `strictPatterns.ts` is the only registry used by scanner and chart consumers.

## Detection contract
- Input must contain closed OHLC candles only.
- Swing pivots use a 3-left / 3-right confirmation window; the final three candles cannot form a confirmed pivot.
- Trend formations require at least three swing contacts on each boundary, ATR-tolerant regression fits, and geometry-specific slope/width checks.
- Classical reversal formations use ordered swing points and structural neckline/level checks.
- Breakout status requires a candle close beyond the level by 0.15 ATR. Wick-only moves do not confirm.
- Each pattern returns the exact points/lines used by the chart overlay.

## Calibration warning
There are no universally authoritative Fibonacci ratios for every classical chart pattern. Percentages and ATR thresholds are engineering tolerances, not laws of markets. Validate each market/timeframe with out-of-sample data and synthetic positive/negative fixtures before treating detections as trading signals. Pattern detection is descriptive, not a guarantee of future price movement.
