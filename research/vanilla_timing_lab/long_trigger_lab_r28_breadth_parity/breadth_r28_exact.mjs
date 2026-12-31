/**
 * breadth_r28_exact.mjs — Isolated Fail-Closed Breadth Parity Module (R28)
 *
 * Separates and explicitly labels BOTH definitions (NEVER equates them!):
 *   1) `M8_HIST_LEGACY` (`ch <= -8%`, `qv24 >= $5M` or all listed — matches R26 proxy, NO `33.3` default!)
 *   2) `NATIVE_M15`     (EXACT `src/engine/mathIndicators.js` `computeSystemicBreadth`:
 *                        `flushDropPct = -15`, `minQv24 = $1M`, `maxFlatBars = 6`!)
 *
 * FAIL-CLOSED missingness: when `activeCount < minActive` (default 20) OR input absent,
 * returns `{ valid: false, flushBreadthPct: null, altGreen24hPct: null, regime: 'UNKNOWN', reason }`.
 * NEVER defaults missing breadth to `33.3` (which manufactures a fake `>= 30%` flush veto!).
 */
import { computeSystemicBreadth } from '../../../src/engine/mathIndicators.js';

export function computeCausalBreadthR28(rows, {
  mode = 'NATIVE_M15', // 'NATIVE_M15' | 'M8_HIST_LEGACY'
  minActive = 20,
} = {}) {
  if (!Array.isArray(rows) || !rows.length) {
    return { mode, valid: false, activeCount: 0, flushCount: 0, flushBreadthPct: null, altGreen24hPct: null, regime: 'UNKNOWN', reason: 'EMPTY_ROWS' };
  }
  const flushDropPct = mode === 'NATIVE_M15' ? -15 : -8;
  const minQv24 = 1_000_000;
  const maxFlatBars = mode === 'NATIVE_M15' ? 6 : Infinity;

  const raw = computeSystemicBreadth(rows, { flushDropPct, minQv24, maxFlatBars });
  if (raw.activeCount < minActive) {
    return { mode, valid: false, activeCount: raw.activeCount, flushCount: raw.down15Count, flushBreadthPct: null, altGreen24hPct: null, regime: 'UNKNOWN', reason: 'INSUFFICIENT_ACTIVE_UNIVERSE' };
  }
  return {
    mode,
    valid: true,
    activeCount: raw.activeCount,
    flushCount: raw.down15Count,
    greenCount: raw.green24Count,
    flushBreadthPct: raw.flushBreadthPct,
    altGreen24hPct: raw.altGreen24hPct,
    regime: raw.regime,
    reason: null,
  };
}

/**
 * Pure fail-closed flush-short veto check.
 * Missing/invalid breadth returns `vetoed: false` (`fail-open` on veto, `provenanceOk: false`) — NEVER manufactures a veto!
 */
export function evaluateFlushShortVeto(breadthObj, direction, thresholdPct) {
  if (direction !== 'SHORT') return { vetoed: false, provenanceOk: Boolean(breadthObj?.valid), reason: 'NOT_SHORT' };
  if (!breadthObj?.valid || !Number.isFinite(breadthObj.flushBreadthPct)) {
    return { vetoed: false, provenanceOk: false, reason: 'BREADTH_UNKNOWN_FAIL_OPEN' };
  }
  const hit = breadthObj.flushBreadthPct >= thresholdPct;
  return { vetoed: hit, provenanceOk: true, reason: hit ? `FLUSH_${breadthObj.mode}_GE_${thresholdPct}` : 'BELOW_THRESHOLD' };
}
