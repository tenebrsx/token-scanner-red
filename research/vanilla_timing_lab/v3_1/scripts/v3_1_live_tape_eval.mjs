/**
 * v3_1_live_tape_eval.mjs — Round 4B Strict Signal-Proxy Evaluator (C1/C2 FROZEN UNCHANGED)
 *
 * Fixes ALL Round 4B audit findings from v3_02:
 *   1) Strict BIJECTIVE (one-to-one) episode matching on same (venue, symbol) within
 *      pre-registered causal boundary [ctrl.entryTs - 4h, ctrl.entryTs + 15s] — ZERO reuse of controls!
 *   2) Matches ACTUAL production paperLogger.js:249/279/321 per-SYMBOL position gate (`openSymbols` Set),
 *      NOT (venue, symbol)! Separates signal-level (venue, symbol) match from execution routing!
 *   3) Clearly labeled `SIGNAL_PROXY_EVAL` (NOT tradable P&L: production uses ML 1m monitor, 15% SL cap,
 *      funding; live_tape has sparse Top-18 ticks & UNAVAILABLE funding!).
 *   4) Strict NEXT-EXECUTABLE-OBSERVATION fill (t_fill > t_sig && t_fill - t_sig <= 60s, else NO_NEXT_OBS_FILL).
 *      Adverse market/gap fills (`px`, NOT optimistic `pos.sl` when gapped through stop!).
 *      Fixed coin qty (`qty = 1 / entryFillPx`). Explicit funding provenance: `UNAVAILABLE_IN_LIVE_TAPE`.
 *   5) Permanent gap censoring (`> 15m` absent while open => CENSORED_GAP_GT15M immediately; never resumes!).
 *   6) Worst-case / best-case bounds for censored trades AND identical outcome-coverage cohort comparisons
 *      (BOTH arms have clean observed closes on the exact same bijectively paired episodes!).
 *   7) C1/C2/C3/C4/S1 definitions are 100% FROZEN from Round 4 PRE_REGISTERED_CHALLENGERS.md!
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { hydrateTapeSnapshot } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/liveTape.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/v3_1/results');
await fs.mkdir(OUT_DIR, { recursive: true });

const M1 = 60_000, HOUR = 3_600_000;
const MAX_HOLD_MS = 8 * HOUR;
const MAX_OBS_GAP_MS = 15 * M1;
const MAX_FILL_WAIT_MS = 60_000;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

const ARMS = [
  'CTRL_STORED_LIVEEVAL_SL',
  'C1_SL_SCORE72_EARLY',
  'C2_HOLD_PRE_BOS_68',
  'C3_SPOT_LED_IGNITION',
  'C4_NO_OB_SCORE72',
  'CTRL_STORED_LIVEEVAL_SS',
  'S1_SS_SCORE72_EARLY',
];
const dirOf = (arm) => (arm.includes('_SS') ? -1 : 1);

// Actual production gate: PER-SYMBOL (paperLogger.js:249/279/321)!
const openBySym = Object.fromEntries(ARMS.map((a) => [a, new Map()]));     // sym -> active position
const pendingFill = Object.fromEntries(ARMS.map((a) => [a, new Map()]));  // sym -> signal awaiting next obs tick!
const execTrades = Object.fromEntries(ARMS.map((a) => [a, []]));          // filled/censored trades (per-sym gated)
// Separate signal-level raw events (venue, sym) with 15m debounce ONLY for signal-timing audit (not execution!)
const sigRaw = Object.fromEntries(ARMS.map((a) => [a, []]));
const sigOpenByVenueSym = Object.fromEntries(ARMS.map((a) => [a, new Map()])); // tracks signal-episode entry times (venue, sym)
let noNextObsFill = Object.fromEntries(ARMS.map((a) => [a, 0]));
let venueSwitchBlocked = Object.fromEntries(ARMS.map((a) => [a, 0]));

const closeExec = (arm, pos, exitTs, exitPx, reason, censored = false) => {
  const isL = pos.dir > 0;
  const qty = 1 / pos.entryFillPx;
  const slDistPct = ((isL ? pos.sl - pos.entryFillPx : pos.entryFillPx - pos.sl) / pos.entryFillPx) * 100;
  const tp1DistPct = ((isL ? pos.tp1 - pos.entryFillPx : pos.entryFillPx - pos.tp1) / pos.entryFillPx) * 100;
  const tp2DistPct = ((isL ? pos.tp2 - pos.entryFillPx : pos.entryFillPx - pos.tp2) / pos.entryFillPx) * 100;

  let grossPricePct = null;
  let worstPricePct = null;
  let bestPricePct = null;
  if (!censored && exitPx > 0) {
    // Fixed coin qty: leg 1 (0.5 qty @ tp1) + leg 2 (0.5 qty @ actual adverse exitPx) or full qty @ exitPx!
    const leg2 = qty * (isL ? exitPx - pos.entryFillPx : pos.entryFillPx - exitPx) * 100;
    const leg1 = pos.tp1Filled ? qty * (isL ? pos.tp1 - pos.entryFillPx : pos.entryFillPx - pos.tp1) * 100 : 0;
    grossPricePct = pos.tp1Filled ? 0.5 * leg1 + 0.5 * leg2 : leg2;
    worstPricePct = grossPricePct;
    bestPricePct = grossPricePct;
  } else {
    // Conservative censored bounds (excluding unavailable funding!)
    worstPricePct = pos.tp1Filled ? 0.5 * tp1DistPct + 0.5 * Math.min(0, -1.0) : Math.min(slDistPct - 1.0, -15);
    bestPricePct = pos.tp1Filled ? 0.5 * tp1DistPct + 0.5 * tp2DistPct : tp2DistPct;
  }
  execTrades[arm].push({
    arm, sym: pos.sym, venue: pos.venue, dir: pos.dir,
    sigTs: pos.sigTs, entryTs: pos.entryTs, exitTs,
    fillLagMs: pos.entryTs - pos.sigTs,
    entryFillPx: pos.entryFillPx, exitPx, reason, censored, tp1Filled: pos.tp1Filled,
    fundingProvenance: 'UNAVAILABLE_IN_LIVE_TAPE',
    grossPricePct: r3(grossPricePct),
    net012PriceOnly: grossPricePct !== null ? r3(grossPricePct - 0.12) : null,
    net040PriceOnly: grossPricePct !== null ? r3(grossPricePct - 0.40) : null,
    worst040PriceOnly: r3(worstPricePct - 0.40),
    best040PriceOnly: r3(bestPricePct - 0.40),
  });
};

let tapeMinTs = Infinity, tapeMaxTs = 0, cycles = 0;
const files = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();
for (const f of files) {
  const rl = readline.createInterface({ input: createReadStream(path.join(TAPE_DIR, f)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    cycles++;
    const ts = rec.ts;
    if (ts < tapeMinTs) tapeMinTs = ts;
    if (ts > tapeMaxTs) tapeMaxTs = ts;

    // Build lookup by exact (venue, sym) AND by sym!
    const byVenueSym = new Map();
    const bySymList = new Map();
    for (const item of rec.entries || []) {
      const s = item.snapshot;
      if (!(s.price > 0)) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      byVenueSym.set(`${venue}::${s.symbol}`, item);
      let a = bySymList.get(s.symbol); if (!a) { a = []; bySymList.set(s.symbol, a); }
      a.push(item);
    }

    // 1. Fill pending signals on STRICTLY SUBSEQUENT observed tick (same venue+sym, <= 60s)!
    for (const arm of ARMS) {
      const pend = pendingFill[arm];
      for (const [sym, p] of pend.entries()) {
        if (ts <= p.sigTs) continue;
        if (ts - p.sigTs > MAX_FILL_WAIT_MS) { noNextObsFill[arm]++; pend.delete(sym); continue; }
        const item = byVenueSym.get(`${p.venue}::${sym}`);
        if (!item) continue;
        const fillPx = item.snapshot.price;
        if (openBySym[arm].has(sym)) { pend.delete(sym); continue; }
        // Re-center SL/TP offsets around actual next-obs fill price (never future knowledge, exact delta from plan!)
        const ratio = fillPx / p.sigPx;
        openBySym[arm].set(sym, {
          sym, venue: p.venue, dir: p.dir, sigTs: p.sigTs, entryTs: ts, lastSeenTs: ts,
          entryFillPx: fillPx, lastPx: fillPx,
          sl: p.plan.stopLoss * ratio, tp1: p.plan.tp1 * ratio, tp2: p.plan.tp2 * ratio,
          tp1Filled: false,
        });
        pend.delete(sym);
      }
    }

    // 2. Step open positions (per-SYMBOL gate! Permanent gap censor > 15m; adverse market stop fill!)
    for (const arm of ARMS) {
      const mp = openBySym[arm];
      for (const [sym, pos] of mp.entries()) {
        const item = byVenueSym.get(`${pos.venue}::${sym}`);
        if (item) {
          const px = item.snapshot.price;
          pos.lastSeenTs = ts; pos.lastPx = px;
          const isL = pos.dir > 0;
          // Adverse market/gap fill: fill at actual observed `px` (NOT optimistic `pos.sl`!)
          if (isL ? px <= pos.sl : px >= pos.sl) {
            closeExec(arm, pos, ts, px, pos.tp1Filled ? 'BE_STOP_MKT' : 'HARD_SL_MKT', false);
            mp.delete(sym); continue;
          }
          if (isL ? px >= pos.tp2 : px <= pos.tp2) {
            // Limit TP2 fill (conservative min(px, tp2) or exact tp2)
            closeExec(arm, pos, ts, pos.tp2, 'TP2_LIMIT', false);
            mp.delete(sym); continue;
          }
          if (!pos.tp1Filled && (isL ? px >= pos.tp1 : px <= pos.tp1)) {
            pos.tp1Filled = true;
            pos.sl = pos.entryFillPx;
          }
          if (ts - pos.entryTs >= MAX_HOLD_MS) {
            closeExec(arm, pos, ts, px, 'TIME_EXIT_MKT', false);
            mp.delete(sym); continue;
          }
        } else if (ts - pos.lastSeenTs > MAX_OBS_GAP_MS) {
          // Permanent gap censor — NEVER resume even if coin reappears later!
          closeExec(arm, pos, pos.lastSeenTs, pos.lastPx, 'CENSORED_GAP_GT15M', true);
          mp.delete(sym);
        }
      }
    }

    // 3. Emit signals (frozen Round 4 C1..C4 & S1 + stored liveEval baselines!)
    for (const item of rec.entries || []) {
      const s = item.snapshot;
      const le = item.liveEval;
      if (!le || !(s.price > 0)) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      const sym = s.symbol;
      const vKey = `${venue}::${sym}`;
      const obi10 = item.obSummary?.obiPct ?? 0;

      const needRe = (s.spotCvdSlope >= 10 || s.spotCvdSlope <= -6 || (le.longScore ?? 0) >= 68 || (le.shortScore ?? 0) >= 72 || le.stateCode === 'STRONG_LONG' || le.stateCode === 'STRONG_SHORT');
      if (!needRe) continue;
      const ev = evaluateToken({ ...hydrateTapeSnapshot(s), evaluatedAtMs: ts });
      const st = ev.metrics?.structure || {}, vol = ev.metrics?.volRegime || {};
      const atr = vol.atr || s.price * 0.015;
      const makeLongPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'LONG') return ev.tradePlan;
        const structSl = (st.lastHigherLow || s.price - atr * 1.6) * 0.998;
        return { direction: 'LONG', stopLoss: Math.min(s.price - atr * 1.1, Math.max(s.price - atr * 2.8, structSl)), tp1: s.price + atr * 1.5, tp2: s.price + atr * 3.2 };
      };
      const makeShortPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'SHORT') return ev.tradePlan;
        const structSl = (st.recentSwingHigh || s.price + atr * 1.6) * 1.002;
        return { direction: 'SHORT', stopLoss: Math.max(s.price + atr * 1.1, Math.min(s.price + atr * 2.8, structSl)), tp1: s.price - atr * 1.5, tp2: s.price - atr * 3.2 };
      };
      const blockedHigh = ['SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(le.stateCode);
      const shortVetoed = (le.vetoes || []).some((v) => v === 'VETO_SQUEEZE_TRAP' || v === 'VETO_FUNDING_CLOCK');
      const trigStruct = Boolean(st.bosBullish || vol.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM');
      const vwapPx = Number(ev.metrics?.vwap || 0);
      const aboveVwap = vwapPx > 0 && s.price >= vwapPx;
      const belowVwap = vwapPx > 0 && s.price < vwapPx;
      const vwapZ = Number(ev.metrics?.zScore ?? 0);
      const longNoOb = (le.longScore ?? ev.longScore) - (obi10 >= 15 ? 3 : 0);

      const fire = (arm, plan) => {
        if (!plan || !(plan.stopLoss > 0 && plan.tp1 > 0 && plan.tp2 > 0)) return;
        // Record signal-level unique event (venue+sym, 15m episode debounce only for raw signal-timing count!)
        const prevSig = sigOpenByVenueSym[arm].get(vKey) || 0;
        if (ts - prevSig >= 15 * M1) {
          sigOpenByVenueSym[arm].set(vKey, ts);
          sigRaw[arm].push({ venue, sym, sigTs: ts, sigPx: s.price, dir: dirOf(arm) });
        }
        // Queue execution under TRUE per-SYMBOL Wallet A gate!
        const curOpen = openBySym[arm].get(sym);
        if (curOpen) {
          if (curOpen.venue !== venue) venueSwitchBlocked[arm]++;
          return;
        }
        if (pendingFill[arm].has(sym)) return;
        pendingFill[arm].set(sym, { venue, sym, dir: dirOf(arm), sigTs: ts, sigPx: s.price, plan });
      };

      if (le.stateCode === 'STRONG_LONG') fire('CTRL_STORED_LIVEEVAL_SL', makeLongPlan());
      if (le.stateCode === 'STRONG_SHORT') fire('CTRL_STORED_LIVEEVAL_SS', makeShortPlan());
      if (!blockedHigh && s.spotCvdSlope >= 10 && trigStruct && s.fundingRate <= 0.00025 && (le.longScore ?? ev.longScore) >= 72) fire('C1_SL_SCORE72_EARLY', makeLongPlan());
      if (!blockedHigh && aboveVwap && st.trend === 'UPTREND' && s.spotCvdSlope >= 10 && s.perpCvdSlope >= 5 && s.fundingRate <= 0.00025 && s.oiChangePct >= 1 && (le.longScore ?? ev.longScore) >= 68 && !s.oiDivergenceBearish && !st.chochBearish) fire('C2_HOLD_PRE_BOS_68', makeLongPlan());
      if (le.stateCode !== 'SQUEEZE_TRAP' && !shortVetoed && s.spotCvdSlope >= 12 && s.spotCvdSlope > s.perpCvdSlope && s.perpCvdSlope >= 5 && s.fundingRate <= 0.0002 && s.oiChangePct >= 2 && obi10 >= 10 && vwapZ < 2.5) fire('C3_SPOT_LED_IGNITION', makeLongPlan());
      if (!blockedHigh && s.spotCvdSlope >= 10 && trigStruct && s.fundingRate <= 0.00025 && longNoOb >= 72) fire('C4_NO_OB_SCORE72', makeLongPlan());
      if (!shortVetoed && belowVwap && (ev.metrics?.volumeProfile?.inAirPocket || st.bosBearish) && s.spotCvdSlope <= -6 && (le.shortScore ?? ev.shortScore) >= 72) fire('S1_SS_SCORE72_EARLY', makeShortPlan());
    }
  }
}

for (const arm of ARMS) {
  for (const [, pos] of openBySym[arm].entries()) closeExec(arm, pos, pos.lastSeenTs, pos.lastPx, 'CENSORED_TAPE_END', true);
}

/**
 * STRICT BIJECTIVE (ONE-TO-ONE) EPISODE MATCHING!
 * Each CTRL execution episode can match AT MOST ONE challenger execution episode on SAME (venue, sym)
 * inside pre-registered causal boundary [ctrl.entryTs - 4h, ctrl.entryTs + 15s].
 * Also reports IDENTICAL OUTCOME-COVERAGE cohort comparison (BOTH arms closed cleanly!).
 */
function bijectivePair(chalTrades, ctrlTrades) {
  const candidates = [];
  for (let i = 0; i < chalTrades.length; i++) {
    const c = chalTrades[i];
    for (let j = 0; j < ctrlTrades.length; j++) {
      const b = ctrlTrades[j];
      if (b.venue !== c.venue || b.sym !== c.sym) continue;
      const dt = c.entryTs - b.entryTs; // negative => challenger earlier
      if (dt >= -4 * HOUR && dt <= 15_000) {
        candidates.push({ i, j, dt, absDt: Math.abs(dt) });
      }
    }
  }
  // Greedy closest-in-time bijective match (each i and j used AT MOST ONCE!)
  candidates.sort((a, b) => a.absDt - b.absDt || a.j - b.j || a.i - b.i);
  const usedChal = new Set(), usedCtrl = new Set();
  const pairs = [];
  for (const p of candidates) {
    if (usedChal.has(p.i) || usedCtrl.has(p.j)) continue;
    usedChal.add(p.i); usedCtrl.add(p.j);
    const c = chalTrades[p.i], b = ctrlTrades[p.j];
    const pxAdv = ((c.dir > 0 ? b.entryFillPx - c.entryFillPx : c.entryFillPx - b.entryFillPx) / b.entryFillPx) * 100;
    pairs.push({ c, b, leadMin: p.dt / M1, pxAdvPct: pxAdv, bothClosed: !c.censored && !b.censored });
  }
  const chalOnly = chalTrades.filter((_, i) => !usedChal.has(i));
  const ctrlOnly = ctrlTrades.filter((_, j) => !usedCtrl.has(j));
  const bothClosedPairs = pairs.filter((p) => p.bothClosed);
  const leads = pairs.map((p) => p.leadMin);
  const pxAdvs = pairs.map((p) => p.pxAdvPct);
  const chalOnlyClean = chalOnly.filter((x) => !x.censored);
  const ctrlOnlyClean = ctrlOnly.filter((x) => !x.censored);
  return {
    ctrlTotal: ctrlTrades.length,
    chalTotal: chalTrades.length,
    bijectivePairs: pairs.length,
    ctrlOnlyCount: ctrlOnly.length,
    chalOnlyCount: chalOnly.length,
    recallPct: ctrlTrades.length ? r2(pairs.length / ctrlTrades.length * 100) : null,
    precisionPct: chalTrades.length ? r2(pairs.length / chalTrades.length * 100) : null,
    pairedLeadMin: {
      med: r2(med(leads)), mean: r2(mean(leads)),
      pctEarlier: leads.length ? r2(leads.filter((x) => x < 0).length / leads.length * 100) : null,
      pctExactSameTick: leads.length ? r2(leads.filter((x) => x === 0).length / leads.length * 100) : null,
    },
    pairedPxAdvPct: { med: r3(med(pxAdvs)), mean: r3(mean(pxAdvs)) },
    identicalCoverageCohort: {
      nBothClosed: bothClosedPairs.length,
      ctrlAvg012: r3(mean(bothClosedPairs.map((p) => p.b.net012PriceOnly))),
      chalAvg012: r3(mean(bothClosedPairs.map((p) => p.c.net012PriceOnly))),
      ctrlAvg040: r3(mean(bothClosedPairs.map((p) => p.b.net040PriceOnly))),
      chalAvg040: r3(mean(bothClosedPairs.map((p) => p.c.net040PriceOnly))),
    },
    chalOnlyClosed: chalOnlyClean.length,
    chalOnlyAvg040: r3(mean(chalOnlyClean.map((x) => x.net040PriceOnly))),
    ctrlOnlyClosed: ctrlOnlyClean.length,
    ctrlOnlyAvg040: r3(mean(ctrlOnlyClean.map((x) => x.net040PriceOnly))),
    // Verify bijection invariant!
    assertUniqueCtrl: usedCtrl.size === pairs.length,
    assertUniqueChal: usedChal.size === pairs.length,
  };
}

function summarizeArm(trades) {
  const clean = trades.filter((t) => !t.censored);
  const cens = trades.filter((t) => t.censored);
  const fillLags = trades.map((t) => t.fillLagMs / 1000);
  const n012 = clean.map((t) => t.net012PriceOnly);
  const n040 = clean.map((t) => t.net040PriceOnly);
  return {
    total: trades.length, closed: clean.length,
    censGap15m: cens.filter((t) => t.reason === 'CENSORED_GAP_GT15M').length,
    censEnd: cens.filter((t) => t.reason === 'CENSORED_TAPE_END').length,
    fillLagSecMed: r2(med(fillLags)),
    wr012: clean.length ? r2(n012.filter((x) => x > 0).length / clean.length * 100) : null,
    avg012PriceOnly: r3(mean(n012)),
    avg040PriceOnly: r3(mean(n040)),
    // Honest full-cohort bounds blending censored trades at worst/best!
    worstBound040All: r3(mean(trades.map((t) => t.worst040PriceOnly))),
    bestBound040All: r3(mean(trades.map((t) => t.best040PriceOnly))),
    fundingProvenance: 'UNAVAILABLE_IN_LIVE_TAPE',
  };
}

const out = {
  generatedAt: new Date().toISOString(),
  label: 'SIGNAL_PROXY_EVAL (NOT tradable P&L; no ML monitor, no 15% SL cap, funding UNAVAILABLE_IN_LIVE_TAPE, sparse Top-18 ticks)',
  frozenHypotheses: 'C1/C2/C3/C4/S1 frozen unchanged from v3/PRE_REGISTERED_CHALLENGERS.md (zero reranking/tuning).',
  tapeSpan: { minIso: new Date(tapeMinTs).toISOString(), maxIso: new Date(tapeMaxTs).toISOString(), hours: r2((tapeMaxTs - tapeMinTs) / HOUR), cycles },
  arms: {},
};

console.log(`\n=== ROUND 4B STRICT SIGNAL_PROXY_EVAL (1-to-1 Bijective, Per-Symbol Gate, Next-Obs Fill, Permanent Gap Censor) ===`);
for (const arm of ARMS) {
  const st = summarizeArm(execTrades[arm]);
  const pair = arm.includes('CTRL_') ? null : bijectivePair(execTrades[arm], execTrades[arm.includes('_SS') ? 'CTRL_STORED_LIVEEVAL_SS' : 'CTRL_STORED_LIVEEVAL_SL']);
  out.arms[arm] = {
    signalRawEvents15mDebounced: sigRaw[arm].length,
    noNextObsFill: noNextObsFill[arm],
    venueSwitchBlocked: venueSwitchBlocked[arm],
    stats: st,
    bijectivePairing: pair,
  };
  console.log(
    `  ${arm.padEnd(26)} tot=${String(st.total).padStart(3)} cl=${String(st.closed).padStart(2)} cens=${String(st.censGap15m + st.censEnd).padStart(2)} ` +
    `noFill=${String(noNextObsFill[arm]).padStart(2)} lagFill=${String(st.fillLagSecMed).padStart(4)}s ` +
    `cl@0.40=${String(st.avg040PriceOnly).padStart(6)}% [bnd:${st.worstBound040All}..${st.bestBound040All}]` +
    (pair ? ` | 1to1=${pair.bijectivePairs}/${pair.ctrlTotal}(${pair.recallPct}%) prec=${pair.precisionPct}% lead=${pair.pairedLeadMin.med}m(earl:${pair.pairedLeadMin.pctEarlier}%) pxA=${pair.pairedPxAdvPct.med}% sameCov(n=${pair.identicalCoverageCohort.nBothClosed}: ctrl=${pair.identicalCoverageCohort.ctrlAvg040}% vs ch=${pair.identicalCoverageCohort.chalAvg040}%)` : '')
  );
}
await fs.writeFile(path.join(OUT_DIR, 'v3_1_live_tape_eval.json'), JSON.stringify(out, null, 2));
console.log('\nDONE! Wrote v3_1/results/v3_1_live_tape_eval.json');
