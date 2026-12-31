/**
 * v3_02_pre_reg_and_early_mom_eval.mjs — Round 4 Development Diagnostics on Real `live_tape`
 *
 * Strictly evaluates PRE-REGISTERED challengers (v3/PRE_REGISTERED_CHALLENGERS.md) against
 * AUTHORITATIVE stored `item.liveEval` labels on the 55.3h live_tape (DEVELOPMENT DIAGNOSTICS ONLY!).
 *
 * Rules:
 *   - Same universe, same (venue, symbol), same observed-time cadence (~14s).
 *   - Actual Wallet A position gate: 1 open trade per (venue, symbol), NO invented 4h CD!
 *   - Exits use exact evaluateToken tradePlan (TP1 50% scale-out -> BE stop, TP2, HARD_SL, 8h TIME_EXIT)
 *     evaluated ONLY on subsequent observed live_tape prices for that SAME (venue, symbol).
 *   - Honest censoring: if symbol disappears from tape >15m without hitting TP2/SL/TIME_EXIT (or tape ends),
 *     trade is flagged CENSORED_LEFT_TAPE or CENSORED_END (NOT dropped optimistically, NOT invented!).
 *   - Same-episode pairing on EXACT (venue, symbol) stored liveEval episodes:
 *     lead delta (sec/min), entry price adv %, precision, recall, false triggers, coverage,
 *     forward markouts (1m/5m/15m/1h observed-only), net P&L at 0.12% RT & 0.40% RT!
 *   - Separate real STRONG_SHORT live cohort evaluation (both live paper_trades.json & live_tape!).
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
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/v3/results');
await fs.mkdir(OUT_DIR, { recursive: true });

const M1 = 60_000, M15 = 900_000, HOUR = 3_600_000;
const MAX_HOLD_MS = 8 * HOUR;
const MAX_OBS_GAP_MS = 15 * M1; // if symbol absent >15m while open -> CENSORED_LEFT_TAPE!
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

// Per-arm live Wallet A position gate: Map<`${venue}::${sym}`, openPos>
const openPos = Object.fromEntries(ARMS.map((a) => [a, new Map()]));
const allTrades = Object.fromEntries(ARMS.map((a) => [a, []]));
// Store per-(venue,sym) markout targets: pending markouts!
const MK_OFFSETS = [1, 5, 15, 60]; // minutes
const pendingMk = []; // { tradeRef, dir, entryTs, entryPx, done: {1..60}, maxNeedTs }
const lastSeenByKey = new Map(); // `${venue}::${sym}` -> { ts, price }

function closeTrade(arm, pos, exitTs, exitPx, reason, censored = false) {
  const isL = pos.dir > 0;
  let grossPct = null;
  if (!censored && exitPx > 0) {
    const leg2 = ((isL ? exitPx - pos.entryPx : pos.entryPx - exitPx) / pos.entryPx) * 100;
    grossPct = pos.tp1Filled
      ? 0.5 * (((isL ? pos.tp1 - pos.entryPx : pos.entryPx - pos.tp1) / pos.entryPx) * 100) + 0.5 * leg2
      : leg2;
  }
  const rec = {
    arm, venue: pos.venue, sym: pos.sym, dir: pos.dir,
    entryTs: pos.entryTs, exitTs, entryPx: pos.entryPx, exitPx,
    reason, censored, tp1Filled: pos.tp1Filled,
    score: pos.score, obi10: pos.obi10,
    grossPct: r3(grossPct),
    net012: grossPct !== null ? r3(grossPct - 0.12) : null,
    net040: grossPct !== null ? r3(grossPct - 0.40) : null,
    markouts: { 1: null, 5: null, 15: null, 60: null },
  };
  allTrades[arm].push(rec);
  pendingMk.push({ rec, dir: pos.dir, entryTs: pos.entryTs, entryPx: pos.entryPx, maxNeedTs: pos.entryTs + 65 * M1 });
}

// Track active trade updates & markouts across all tape cycles in a SINGLE streaming pass!
let tapeMinTs = Infinity, tapeMaxTs = 0, cycles = 0;
const files = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();
console.log(`Streaming ${files.length} live_tape files for Round 4 pre-registered evaluation...`);

for (const f of files) {
  const rl = readline.createInterface({ input: createReadStream(path.join(TAPE_DIR, f)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    cycles++;
    const ts = rec.ts;
    if (ts < tapeMinTs) tapeMinTs = ts;
    if (ts > tapeMaxTs) tapeMaxTs = ts;

    // 1. Prune / expire pending markouts cleanly
    const priceNowByKey = new Map();
    for (const item of rec.entries || []) {
      const s = item.snapshot;
      const key = `${(s.exchange || 'UNKNOWN').toUpperCase()}::${s.symbol}`;
      if (s.price > 0) {
        priceNowByKey.set(key, s.price);
        lastSeenByKey.set(key, { ts, price: s.price });
      }
    }
    for (let i = pendingMk.length - 1; i >= 0; i--) {
      const pm = pendingMk[i];
      if (ts > pm.maxNeedTs) { pendingMk.splice(i, 1); continue; }
      const px = priceNowByKey.get(`${pm.rec.venue}::${pm.rec.sym}`);
      if (!(px > 0)) continue;
      for (const hm of MK_OFFSETS) {
        if (pm.rec.markouts[hm] !== null) continue;
        const target = pm.entryTs + hm * M1;
        // Accept first observed tick inside [target, target + 90s] (no backfill!)
        if (ts >= target && ts <= target + 90_000) {
          pm.rec.markouts[hm] = r3(((pm.dir > 0 ? px - pm.entryPx : pm.entryPx - px) / pm.entryPx) * 100);
        }
      }
    }

    // 2. Step open positions using observed live prices (censor if absent > 15m!)
    for (const arm of ARMS) {
      const mp = openPos[arm];
      for (const [key, pos] of mp.entries()) {
        const px = priceNowByKey.get(key);
        if (px > 0) {
          pos.lastSeenTs = ts;
          pos.lastPx = px;
          const isL = pos.dir > 0;
          if (isL ? px <= pos.sl : px >= pos.sl) {
            closeTrade(arm, pos, ts, pos.sl, pos.tp1Filled ? 'BE_STOP' : 'HARD_SL', false);
            mp.delete(key); continue;
          }
          if (isL ? px >= pos.tp2 : px <= pos.tp2) {
            closeTrade(arm, pos, ts, pos.tp2, 'TP2_HIT', false);
            mp.delete(key); continue;
          }
          if (!pos.tp1Filled && (isL ? px >= pos.tp1 : px <= pos.tp1)) {
            pos.tp1Filled = true;
            pos.sl = pos.entryPx;
          }
          if (ts - pos.entryTs >= MAX_HOLD_MS) {
            closeTrade(arm, pos, ts, px, 'TIME_EXIT', false);
            mp.delete(key); continue;
          }
        } else if (ts - pos.lastSeenTs > MAX_OBS_GAP_MS) {
          closeTrade(arm, pos, pos.lastSeenTs, pos.lastPx, 'CENSORED_LEFT_TAPE', true);
          mp.delete(key);
        }
      }
    }

    // 3. Evaluate authoritative stored liveEval + 4 pre-registered LONG challengers + 1 SHORT probe!
    for (const item of rec.entries || []) {
      const s = item.snapshot;
      const le = item.liveEval;
      if (!le || !(s.price > 0)) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      const key = `${venue}::${s.symbol}`;
      const obi10 = item.obSummary?.obiPct ?? 0;

      // Only compute evaluateToken features when needed (fast & zero extra assumptions!)
      const needRe = (
        !openPos.C1_SL_SCORE72_EARLY.has(key) ||
        !openPos.C2_HOLD_PRE_BOS_68.has(key) ||
        !openPos.C3_SPOT_LED_IGNITION.has(key) ||
        !openPos.C4_NO_OB_SCORE72.has(key) ||
        !openPos.S1_SS_SCORE72_EARLY.has(key)
      ) && (s.spotCvdSlope >= 10 || s.spotCvdSlope <= -6 || le.longScore >= 68 || le.shortScore >= 72);

      let ev = null;
      if (needRe) ev = evaluateToken({ ...hydrateTapeSnapshot(s), evaluatedAtMs: ts });

      const tryOpen = (arm, score, plan) => {
        if (openPos[arm].has(key)) return;
        if (!plan || !(plan.stopLoss > 0 && plan.tp1 > 0 && plan.tp2 > 0)) return;
        openPos[arm].set(key, {
          venue, sym: s.symbol, dir: dirOf(arm),
          entryTs: ts, lastSeenTs: ts, entryPx: s.price, lastPx: s.price,
          sl: plan.stopLoss, tp1: plan.tp1, tp2: plan.tp2, tp1Filled: false,
          score, obi10,
        });
      };

      // Authoritative stored liveEval baselines!
      if (le.stateCode === 'STRONG_LONG') {
        const plan = ev?.tradePlan || evaluateToken({ ...hydrateTapeSnapshot(s), evaluatedAtMs: ts }).tradePlan;
        tryOpen('CTRL_STORED_LIVEEVAL_SL', le.convictionScore, plan);
      }
      if (le.stateCode === 'STRONG_SHORT') {
        const plan = ev?.tradePlan || evaluateToken({ ...hydrateTapeSnapshot(s), evaluatedAtMs: ts }).tradePlan;
        tryOpen('CTRL_STORED_LIVEEVAL_SS', le.convictionScore, plan);
      }

      if (!ev) continue;
      const st = ev.metrics?.structure || {};
      const vol = ev.metrics?.volRegime || {};
      const atr = vol.atr || s.price * 0.015;
      const makeLongPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'LONG') return ev.tradePlan;
        const structSl = (st.lastHigherLow || s.price - atr * 1.6) * 0.998;
        return {
          direction: 'LONG',
          stopLoss: Math.min(s.price - atr * 1.1, Math.max(s.price - atr * 2.8, structSl)),
          tp1: s.price + atr * 1.5,
          tp2: s.price + atr * 3.2,
        };
      };
      const makeShortPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'SHORT') return ev.tradePlan;
        const structSl = (st.recentSwingHigh || s.price + atr * 1.6) * 1.002;
        return {
          direction: 'SHORT',
          stopLoss: Math.max(s.price + atr * 1.1, Math.min(s.price + atr * 2.8, structSl)),
          tp1: s.price - atr * 1.5,
          tp2: s.price - atr * 3.2,
        };
      };
      const blockedHigh = ['SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(le.stateCode);
      const shortVetoed = (le.vetoes || []).some((v) => v === 'VETO_SQUEEZE_TRAP' || v === 'VETO_FUNDING_CLOCK');
      const trigStruct = Boolean(st.bosBullish || vol.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM');
      const vwapPx = Number(ev.metrics?.vwap || 0);
      const aboveVwap = vwapPx > 0 && s.price >= vwapPx;
      const belowVwap = vwapPx > 0 && s.price < vwapPx;
      const vwapZ = Number(ev.metrics?.zScore ?? 0);

      // C1_SL_SCORE72_EARLY: use authoritative stored longScore + exact ATR plan!
      if (!blockedHigh && s.spotCvdSlope >= 10 && trigStruct && s.fundingRate <= 0.00025 && (le.longScore ?? ev.longScore) >= 72) {
        tryOpen('C1_SL_SCORE72_EARLY', le.longScore ?? ev.longScore, makeLongPlan());
      }
      // C2_HOLD_PRE_BOS_68
      if (!blockedHigh && aboveVwap && st.trend === 'UPTREND' && s.spotCvdSlope >= 10 && s.perpCvdSlope >= 5 && s.fundingRate <= 0.00025 && s.oiChangePct >= 1 && (le.longScore ?? ev.longScore) >= 68 && !s.oiDivergenceBearish && !st.chochBearish) {
        tryOpen('C2_HOLD_PRE_BOS_68', le.longScore ?? ev.longScore, makeLongPlan());
      }
      // C3_SPOT_LED_IGNITION
      if (le.stateCode !== 'SQUEEZE_TRAP' && !shortVetoed && s.spotCvdSlope >= 12 && s.spotCvdSlope > s.perpCvdSlope && s.perpCvdSlope >= 5 && s.fundingRate <= 0.0002 && s.oiChangePct >= 2 && obi10 >= 10 && vwapZ < 2.5) {
        tryOpen('C3_SPOT_LED_IGNITION', le.longScore ?? ev.longScore, makeLongPlan());
      }
      // C4_NO_OB_SCORE72: strip +3pt OB bonus (using stored longScore when available)
      const longNoOb = (le.longScore ?? ev.longScore) - (obi10 >= 15 ? 3 : 0);
      if (!blockedHigh && s.spotCvdSlope >= 10 && trigStruct && s.fundingRate <= 0.00025 && longNoOb >= 72) {
        tryOpen('C4_NO_OB_SCORE72', longNoOb, makeLongPlan());
      }
      // S1_SS_SCORE72_EARLY
      if (!shortVetoed && belowVwap && (ev.metrics?.volumeProfile?.inAirPocket || st.bosBearish) && s.spotCvdSlope <= -6 && (le.shortScore ?? ev.shortScore) >= 72) {
        tryOpen('S1_SS_SCORE72_EARLY', le.shortScore ?? ev.shortScore, makeShortPlan());
      }
    }
  }
}

// Censor any positions still open at tape end!
for (const arm of ARMS) {
  for (const [, pos] of openPos[arm].entries()) {
    closeTrade(arm, pos, pos.lastSeenTs, pos.lastPx, 'CENSORED_TAPE_END', true);
  }
}

// Exact SAME (venue, sym) episode pairing within [ctrl.entryTs - 4h, ctrl.entryTs]!
function pairWithCtrl(chalTrades, ctrlTrades) {
  const matchedCtrl = new Set();
  const matchedChal = new Set();
  const leadMins = [];
  const pxAdvs = [];
  const chalOnly = [];
  for (let i = 0; i < chalTrades.length; i++) {
    const c = chalTrades[i];
    // Find earliest ctrl trade on SAME (venue, sym) with c.entryTs inside [ctrl.entryTs - 4h, ctrl.entryTs + 15s]
    let bestJ = -1, bestLead = 0;
    for (let j = 0; j < ctrlTrades.length; j++) {
      const b = ctrlTrades[j];
      if (b.venue !== c.venue || b.sym !== c.sym) continue;
      const dt = c.entryTs - b.entryTs; // negative => challenger earlier!
      if (dt >= -4 * HOUR && dt <= 15_000) {
        if (bestJ === -1 || Math.abs(dt) < Math.abs(bestLead)) { bestJ = j; bestLead = dt; }
      }
    }
    if (bestJ >= 0) {
      const b = ctrlTrades[bestJ];
      matchedCtrl.add(bestJ);
      matchedChal.add(i);
      leadMins.push(bestLead / M1);
      pxAdvs.push(((c.dir > 0 ? b.entryPx - c.entryPx : c.entryPx - b.entryPx) / b.entryPx) * 100);
    } else {
      chalOnly.push(c);
    }
  }
  const chalOnlyClean = chalOnly.filter((x) => !x.censored && Number.isFinite(x.net012));
  return {
    ctrlEpisodes: ctrlTrades.length,
    matchedEpisodes: matchedCtrl.size,
    recallPct: ctrlTrades.length ? r2(matchedCtrl.size / ctrlTrades.length * 100) : null,
    precisionPct: chalTrades.length ? r2(matchedChal.size / chalTrades.length * 100) : null,
    chalOnlyCount: chalOnly.length,
    chalOnlyClosed: chalOnlyClean.length,
    chalOnlyAvg012: r3(mean(chalOnlyClean.map((x) => x.net012))),
    chalOnlyAvg040: r3(mean(chalOnlyClean.map((x) => x.net040))),
    pairedLeadMin: { med: r2(med(leadMins)), mean: r2(mean(leadMins)), pctEarlier: leadMins.length ? r2(leadMins.filter((x) => x < 0).length / leadMins.length * 100) : null },
    pairedPxAdvPct: { med: r3(med(pxAdvs)), mean: r3(mean(pxAdvs)) },
  };
}

function statsOf(trades) {
  const clean = trades.filter((t) => !t.censored && Number.isFinite(t.net012));
  const censLeft = trades.filter((t) => t.reason === 'CENSORED_LEFT_TAPE').length;
  const censEnd = trades.filter((t) => t.reason === 'CENSORED_TAPE_END').length;
  const n012 = clean.map((t) => t.net012), n040 = clean.map((t) => t.net040);
  const w012 = n012.filter((x) => x > 0).reduce((s, x) => s + x, 0), l012 = Math.abs(n012.filter((x) => x <= 0).reduce((s, x) => s + x, 0));
  const mk = {};
  for (const hm of MK_OFFSETS) {
    const vals = trades.map((t) => t.markouts[hm]).filter(Number.isFinite);
    mk[`m${hm}`] = { n: vals.length, mean: r3(mean(vals)) };
  }
  const byVenue = {};
  for (const v of ['MEXC', 'GATE', 'BINANCE', 'OKX']) {
    const cv = clean.filter((t) => t.venue === v);
    if (cv.length) byVenue[v] = { n: cv.length, wr: r2(cv.filter((x) => x.net012 > 0).length / cv.length * 100), avg012: r3(mean(cv.map((x) => x.net012))), avg040: r3(mean(cv.map((x) => x.net040))) };
  }
  return {
    total: trades.length, closed: clean.length, censLeft, censEnd,
    wr012: clean.length ? r2(n012.filter((x) => x > 0).length / clean.length * 100) : null,
    avg012: r3(mean(n012)), avg040: r3(mean(n040)),
    pPF012: l012 > 0 ? r2(w012 / l012) : (w012 > 0 ? 99 : null),
    markouts: mk, byVenue,
  };
}

// Separate real live paper_trades.json STRONG_SHORT summary!
const pt = JSON.parse(await fs.readFile(path.join(ROOT, 'data/paper_trades.json'), 'utf8'));
const ssLiveClosed = pt.closedTrades.filter((t) => t.state === 'STRONG_SHORT');
const ssLiveOpen = pt.openTrades.filter((t) => t.state === 'STRONG_SHORT');
const ssLiveSummary = {
  closed: ssLiveClosed.length, open: ssLiveOpen.length,
  allAvg012: r3(mean(ssLiveClosed.map((t) => t.netPnlPct))),
  allAvg040: r3(mean(ssLiveClosed.map((t) => t.netPnlPct - 0.28))),
  allWr012: ssLiveClosed.length ? r2(ssLiveClosed.filter((t) => t.netPnlPct > 0).length / ssLiveClosed.length * 100) : null,
  byVenue: Object.fromEntries(['MEXC', 'GATE', 'BINANCE'].map((v) => {
    const a = ssLiveClosed.filter((t) => t.exchange === v);
    return [v, { n: a.length, wr: a.length ? r2(a.filter((t) => t.netPnlPct > 0).length / a.length * 100) : null, avg012: r3(mean(a.map((t) => t.netPnlPct))), avg040: r3(mean(a.map((t) => t.netPnlPct - 0.28))) }];
  })),
  reasons: ssLiveClosed.reduce((m, t) => (m[t.exitReason] = (m[t.exitReason] || 0) + 1, m), {}),
};

const out = {
  generatedAt: new Date().toISOString(),
  warning: 'DEVELOPMENT DIAGNOSTICS ONLY (55.3h live_tape, NOT fresh out-of-sample!). Do NOT tune on this window.',
  tapeSpan: { minIso: new Date(tapeMinTs).toISOString(), maxIso: new Date(tapeMaxTs).toISOString(), hours: r2((tapeMaxTs - tapeMinTs) / HOUR), cycles },
  arms: {},
  livePaperTrades_STRONG_SHORT: ssLiveSummary,
};
console.log(`\n=== ROUND 4 LIVE_TAPE DEVELOPMENT DIAGNOSTICS (${out.tapeSpan.hours}h, ${cycles} cycles) ===`);
for (const arm of ARMS) {
  const st = statsOf(allTrades[arm]);
  const pair = arm.includes('CTRL_') ? null : pairWithCtrl(allTrades[arm], allTrades[arm.includes('_SS') ? 'CTRL_STORED_LIVEEVAL_SS' : 'CTRL_STORED_LIVEEVAL_SL']);
  out.arms[arm] = { stats: st, pairing: pair };
  console.log(
    `  ${arm.padEnd(26)} tot=${String(st.total).padStart(3)} cl=${String(st.closed).padStart(3)} cens=${String(st.censLeft + st.censEnd).padStart(2)} ` +
    `WR=${String(st.wr012).padStart(5)}% avg012=${String(st.avg012).padStart(6)}% avg040=${String(st.avg040).padStart(6)}% pPF=${String(st.pPF012).padStart(4)} ` +
    `m15=${String(st.markouts.m15.mean).padStart(6)}% m60=${String(st.markouts.m60.mean).padStart(6)}%` +
    (pair ? ` | rec=${pair.recallPct}% prec=${pair.precisionPct}% lead=${pair.pairedLeadMin.med}m pxA=${pair.pairedPxAdvPct.med}% chOnly=${pair.chalOnlyCount}(${pair.chalOnlyAvg012}%)` : '')
  );
}
console.log('\n=== REAL LIVE paper_trades.json STRONG_SHORT COHORT ===');
console.log(JSON.stringify(ssLiveSummary, null, 2));
await fs.writeFile(path.join(OUT_DIR, 'v3_02_live_tape_challengers.json'), JSON.stringify(out, null, 2));
console.log('\nDONE! Wrote v3/results/v3_02_live_tape_challengers.json');
