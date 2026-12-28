/**
 * Live Tape Replay & Parity Verifier
 *
 * Replays recorded zero-proxy live snapshots from `~/token_scanner_cache/live_tape/`
 * through `evaluateToken()` and the shared `evaluateStrongLongSuite()` module,
 * checking exact live-vs-replay state & score parity.
 *
 * Usage:
 *   node src/backtest/replayLiveTape.js              # replays all recorded days
 *   node src/backtest/replayLiveTape.js 2026-12-27   # replays a specific UTC date
 */
import {
  DEFAULT_LIVE_TAPE_DIR,
  hydrateTapeSnapshot,
  listLiveTapeDays,
  readLiveTapeDay
} from '../engine/liveTape.js';
import { evaluateToken } from '../engine/stateMachine.js';
import { evaluateStrongLongSuite } from '../engine/strategies/strongLong.js';
import { evaluateMeanReversionV3 } from '../engine/meanReversionV3.js';

export async function verifyLiveTapeParity({ date = null, dir = DEFAULT_LIVE_TAPE_DIR } = {}) {
  const days = date
    ? [{ date }]
    : await listLiveTapeDays(dir);

  let cycles = 0;
  let totalTokens = 0;
  let stateMatches = 0;
  let scoreMatches = 0;
  let trend5LMatches = 0;
  let trend5LSignals = 0;
  let v3ComboMatches = 0;
  let v3ComboSignals = 0;
  let mrV3Matches = 0;
  let mrV3Recorded = 0;
  const mismatches = [];
  const signals = [];

  for (const d of days) {
    const records = await readLiveTapeDay(d.date, dir);
    for (const rec of records) {
      cycles++;
      for (const item of rec.entries || []) {
        totalTokens++;
        const snap = { ...hydrateTapeSnapshot(item.snapshot), evaluatedAtMs: rec.ts };
        const reEv = evaluateToken(snap);
        const reSl = evaluateStrongLongSuite(snap);
        const reMrV3 = evaluateMeanReversionV3(snap, reEv);

        if (item.liveEval) {
          if (reEv.state.code === item.liveEval.stateCode) stateMatches++;
          else if (mismatches.length < 10) {
            mismatches.push({
              iso: rec.iso,
              symbol: snap.symbol,
              live: item.liveEval.stateCode,
              replay: reEv.state.code
            });
          }
          if (reEv.convictionScore === item.liveEval.convictionScore) scoreMatches++;
          if (item.liveEval.strongLong) {
            if (reSl.trend5L.enter === item.liveEval.strongLong.trend5L?.enter) trend5LMatches++;
            if (reSl.v3Combo.enter === item.liveEval.strongLong.v3Combo?.enter) v3ComboMatches++;
          } else {
            trend5LMatches++;
            v3ComboMatches++;
          }
          if (item.liveEval.meanReversionV3) {
            mrV3Recorded++;
            if (reMrV3.stage === item.liveEval.meanReversionV3.stage) mrV3Matches++;
          }
        }

        if (reSl.trend5L.enter) {
          trend5LSignals++;
          signals.push({ iso: rec.iso, id: '5L_TREND_60', symbol: snap.symbol, score: reSl.trend5L.score, entry: reSl.trend5L.entry, sl: reSl.trend5L.stopLoss, tp1: reSl.trend5L.tp1, tp2: reSl.trend5L.tp2 });
        }
        if (reSl.v3Combo.enter) {
          v3ComboSignals++;
          signals.push({ iso: rec.iso, id: 'V3_COMBO_12H', symbol: snap.symbol, score: reSl.v3Combo.score, entry: reSl.v3Combo.entry, sl: reSl.v3Combo.stopLoss, tp1: reSl.v3Combo.tp1, tp2: reSl.v3Combo.tp2 });
        }
      }
    }
  }

  return {
    dir,
    days: days.map((d) => d.date),
    cycles,
    totalTokens,
    stateParityPct: totalTokens ? Number(((stateMatches / totalTokens) * 100).toFixed(2)) : 0,
    scoreParityPct: totalTokens ? Number(((scoreMatches / totalTokens) * 100).toFixed(2)) : 0,
    trend5LParityPct: totalTokens ? Number(((trend5LMatches / totalTokens) * 100).toFixed(2)) : 0,
    v3ComboParityPct: totalTokens ? Number(((v3ComboMatches / totalTokens) * 100).toFixed(2)) : 0,
    mrV3ParityPct: mrV3Recorded ? Number(((mrV3Matches / mrV3Recorded) * 100).toFixed(2)) : 100,
    mrV3Recorded,
    trend5LSignals,
    v3ComboSignals,
    mismatches,
    signals: signals.slice(-15)
  };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('replayLiveTape.js');
if (isDirectRun) {
  const dateArg = process.argv[2] || null;
  verifyLiveTapeParity({ date: dateArg })
    .then((report) => {
      console.log('\n=== Live Tape Replay & Parity Report ===');
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error('Replay failed:', err.message);
      process.exit(1);
    });
}
