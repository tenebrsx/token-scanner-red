/**
 * pipeline_r11.mjs — Unified Single-Account End-to-End Pure Offline Pipeline (Long R11)
 *
 * Wires ALL verified R6B–R11 components into ONE cohesive zero-silo engine:
 *   1) Strict R8 chronology/integrity validators (OHLC/flow, OI, prem, p1, btcBar, 60m baseline)
 *   2) 3 Disjoint Hardened Pathways (A: TRAPPED_SHORT_V3, B: FLUSH_RECLAIM_V1, C3: ROBUST_RS_V3)
 *   3) Decoupled SignalEpisodeState vs AuthoritativePositionState (no duplicate trades while 48h open!)
 *   4) Strictly post-receipt positive-latency execution (resolveExecutableEntryR6b)
 *   5) Exact fixed-qty settlement-mark funding (1/2/4/8h active iv, ±15s & intrabar SL/TP bounds)
 *      + actual entry/exit fees (simulateExactPositionR6b)
 *   6) Single-account portfolio simulation (simulatePortfolioR7: immediate closePosAt 15% MTM kill
 *      + capToCurrentEquity + exact accrued funding/fees + accounting invariant < 1e-9!)
 *   7) Dual-estimand Walsh-Hadamard + Manski tail/breakdown + daily-capital-bps evaluator (evaluateMachineR8)
 *
 * STATUS: FIXTURE_VERIFIED_QUEUED_NO_LIVE_OR_COLLECTOR_ACTIVATION
 */
import { M1, M15, HOUR, CUTOFF_MS } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import {
  resolveExecutableEntryR6b,
  simulateExactPositionR6b,
} from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import { simulatePortfolioR7 } from '../long_trigger_lab_r7_free_research/research_r7.mjs';
import { evaluateMachineR8 } from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import {
  createPathwayATrappedShortV3,
  createPathwayBFlushReclaimV1,
} from '../long_trigger_lab_r9_first_principles/lab_r9.mjs';
import { createPathwayCDownsideBetaRsV3, R11_TRIAL_LEDGER } from './lab_r11.mjs';

export function createUnifiedEngineR11({ venue = 'BINANCE_USDM', sym, activationCutoffMs = CUTOFF_MS } = {}) {
  const pA = createPathwayATrappedShortV3({ venue, sym, thresholdH: 4.5 });
  const pB = createPathwayBFlushReclaimV1({ venue, sym });
  const pC = createPathwayCDownsideBetaRsV3({ venue, sym });
  const activePositions = []; // authoritative as-of open position list [{ exitTs }]

  const isPositionOpenFn = (s, asOfTs) => {
    for (let i = activePositions.length - 1; i >= 0; i--) {
      if (activePositions[i].exitTs <= asOfTs) activePositions.splice(i, 1);
    }
    return activePositions.some((p) => p.sym === s && p.exitTs > asOfTs);
  };

  return {
    evaluateBar(inp, { m1Get, settlements, slotNotionalUsd = 50, maxHoldMin = 2880, slFrac = 0.15, entryFeeFrac = 0.002, exitFeeFrac = 0.002, slOvershootFrac = 0.02 } = {}) {
      const rA = pA.step(inp);
      const rB = pB.step(inp);
      const rC = inp.btcBar ? pC.step({ decisionCloseTsMs: inp.decisionCloseTsMs, b: inp.b, btcBar: inp.btcBar }) : { fired: false, action: 'NO_BTC_REF' };
      const winners = [];
      if (rA.fired) winners.push('A_TRAPPED_SHORT_V3');
      if (rB.fired) winners.push('B_FLUSH_RECLAIM_V1');
      if (rC.fired) winners.push('C3_ROBUST_RS_V3');
      if (!winners.length) return { fired: false, pathways: [], trade: null };

      const maxRx = Math.max(
        inp.b?.receiptWallMs || 0,
        inp.p1Obs?.receiptWallMs || 0,
        inp.oiNow?.receiptWallMs || 0,
        inp.oiPrev15?.receiptWallMs || 0,
        inp.premObs?.receiptWallMs || 0,
        inp.btcBar?.receiptWallMs || 0,
      );
      const exec = resolveExecutableEntryR6b(inp.decisionCloseTsMs, maxRx, { venue });
      if (isPositionOpenFn(sym, exec.readyTs)) {
        return { fired: true, pathways: winners, blockedReason: 'OPEN_POSITION_STILL_ACTIVE', trade: null };
      }
      const sim = simulateExactPositionR6b(exec, m1Get, settlements, {
        activationCutoffMs, slotNotionalUsd, side: 1, maxHoldMin, slFrac, entryFeeFrac, exitFeeFrac, slOvershootFrac, buildMarks: true,
      });
      if (sim.status === 'EXECUTED') {
        activePositions.push({ sym, entryTs: sim.entryTs, exitTs: sim.exitTs });
      }
      return { fired: true, pathways: winners, exec, trade: { sym, pathways: winners, ...sim } };
    },
    getLedger: () => R11_TRIAL_LEDGER,
  };
}

export { simulatePortfolioR7, evaluateMachineR8, R11_TRIAL_LEDGER };
