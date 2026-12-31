/**
 * cycle1_l10_controls_and_coil.mjs — R14 Cycle 1: Destroy R13's OPP_SPOT_WEAK_PERP_BUY Mirage
 * & Test One Distinct Persistent 6h Spot-Led Coil (Typed-Array Streaming, Low RSS!)
 *
 * Trial ledger note:
 *   - Controls (`RAW_PERP_BUY_POS`, `SYM_FLAT_DIV_NEG`, `SYM_FLAT_DIV_POS`) are attribution checks on R13's probe (+0).
 *   - `COIL_6H_SPOT_LED_ACCUM` is +1 distinct preregistered mechanism probe (667 -> 668 global, 536 -> 537 Long).
 *
 * CAVEAT: DIAGNOSTIC_ONLY_FLOW_MECHANISM_CHECK_NOT_FULL_EXECUTION
 *   - 1h bars on 9 non-BTC majors (BTCUSDT loaded separately as benchmark!), 2021-01-01 .. 2026-11-30T23Z.
 *   - NO oiBase, NO 1m/book1m, NO settlement markPrice. Fee = 40 bps RT only; funding omitted explicitly.
 *   - Computes BOTH naive trade t-stat AND UTC day-clustered t-stat (fixes cross-sectional alt correlation!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOUR, DAY, CUTOFF_MS, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r14_roadmap_cycles/cycle1_l10_results.json';
const FEE_RT = 0.004;
const SPLIT_TS = Date.UTC(2024, 0, 1, 0, 0, 0);
const T0 = Date.UTC(2021, 0, 1, 0, 0, 0);
const MAX_H = 52000; // > 51,840 hours (2021-01-01 .. 2026-12-07)
const SYMS = ['ADAUSDT', 'AVAXUSDT', 'BNBUSDT', 'DOGEUSDT', 'ETHUSDT', 'LINKUSDT', 'LTCUSDT', 'SOLUSDT', 'XRPUSDT'];

// Compact dense Float64Arrays indexed by hour offset from T0 (tiny RAM vs Map<ts, Object>!)
function loadDense(sub, sym, isPrem = false) {
  const arr = JSON.parse(fs.readFileSync(path.join(C, sub, `${sym}.json`), 'utf8'));
  const o = isPrem ? null : new Float64Array(MAX_H).fill(NaN);
  const c = new Float64Array(MAX_H).fill(NaN);
  const qv = isPrem ? null : new Float64Array(MAX_H).fill(NaN);
  const tbq = isPrem ? null : new Float64Array(MAX_H).fill(NaN);
  let valid = 0, dropped = 0;
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    const t = r[0];
    if (!(t >= T0 && t < CUTOFF_MS)) { dropped++; continue; }
    const idx = Math.round((t - T0) / HOUR);
    if (idx < 0 || idx >= MAX_H || Math.abs((t - T0) - idx * HOUR) > 1000) { dropped++; continue; }
    if (isPrem) {
      if (!Number.isFinite(r[4])) { dropped++; continue; }
      c[idx] = r[4]; valid++;
    } else {
      const ov = r[1], cv = r[4], qvv = r[6], tbqv = r[9];
      if (!(ov > 0 && cv > 0 && qvv > 0 && Number.isFinite(tbqv) && tbqv >= 0 && tbqv <= qvv * 1.0001)) { dropped++; continue; }
      o[idx] = ov; c[idx] = cv; qv[idx] = qvv; tbq[idx] = Math.min(tbqv, qvv); valid++;
    }
  }
  return { o, c, qv, tbq, valid, dropped };
}

function makeStats() { return { nets: [], exs: [], ts: [], days: new Map(), sumE1: 0, nE1: 0, sumE2: 0, nE2: 0, cens: 0 }; }
function record(st, t, netPct, exBtcPct) {
  st.nets.push(netPct); st.exs.push(exBtcPct); st.ts.push(t);
  const day = Math.floor(t / DAY);
  let d = st.days.get(day);
  if (!d) { d = [0, 0, 0]; st.days.set(day, d); }
  d[0] += netPct; d[1] += exBtcPct; d[2]++;
  if (t < SPLIT_TS) { st.sumE1 += netPct; st.nE1++; } else { st.sumE2 += netPct; st.nE2++; }
}
function finalize(st) {
  const n = st.nets.length;
  if (!n) return { n: 0, cens: st.cens };
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const dayNets = [], dayExs = [];
  for (const [, [sn, sx, cnt]] of st.days) { dayNets.push(sn / cnt); dayExs.push(sx / cnt); }
  const sorted = [...st.nets].sort((a, b) => a - b);
  const keepN = Math.max(1, sorted.length - Math.max(1, Math.floor(sorted.length * 0.05)));
  return {
    n, cens: st.cens, nDays: dayNets.length,
    avgNetPct: r3(mean(st.nets)),
    grossPct: r3(mean(st.nets) + FEE_RT * 100),
    avgExBtcPct: r3(mean(st.exs)),
    dayMeanNetPct: r3(mean(dayNets)),
    dayMeanExBtcPct: r3(mean(dayExs)),
    exTop5Pct: r3(mean(sorted.slice(0, keepN))),
    naiveTNet: r2(tOf(st.nets)),
    dayClusterTNet: r2(tOf(dayNets)),
    dayClusterTExBtc: r2(tOf(dayExs)),
    era21_23Pct: st.nE1 ? r3(st.sumE1 / st.nE1) : null,
    era24_26Pct: st.nE2 ? r3(st.sumE2 / st.nE2) : null,
  };
}

// BTC loaded separately as benchmark ONLY (just open array needed!)
const btcFull = loadDense('l10_perp_flow_1h', 'BTCUSDT', false);
const btcO = btcFull.o;

const ARM_NAMES = [
  'OPP_SPOT_WEAK_PERP_BUY',  // R13's suspect lead: qPerp>0, r1h in [-0.5%,+1.5%], div<=-0.10
  'RAW_PERP_BUY_POS',        // EXACT r1h-matched control: qPerp>0, r1h in [-0.5%,+1.5%], NO spot filter!
  'SYM_FLAT_DIV_NEG',        // Symmetric flat-bar control: r1h in [-0.5%,+0.5%], div<=-0.10
  'SYM_FLAT_DIV_POS',        // Symmetric flat-bar control: r1h in [-0.5%,+0.5%], div>=+0.10
  'COIL_6H_SPOT_LED_ACCUM',  // NEW Cycle 1B hypothesis: 6h persistent spot buy + perp sell + coiled price
  'COIL_6H_PERP_ONLY_SELL',  // Matched control: 6h perp sell + coiled price (no spot buy req)
  'COIL_6H_PLAIN',           // Matched control: 6h coiled price only
];
const arms48 = Object.fromEntries(ARM_NAMES.map((k) => [k, makeStats()]));
const arms24 = Object.fromEntries(ARM_NAMES.map((k) => [k, makeStats()]));
const audit = {};
const premBuf = new Float64Array(24);

for (const sym of SYMS) {
  const spot = loadDense('l10_spot_flow_1h', sym, false);
  const perp = loadDense('l10_perp_flow_1h', sym, false);
  const prem = loadDense('l10_premium_1h', sym, true);
  const lastCd = Object.fromEntries(ARM_NAMES.map((k) => [k, -9999]));
  let validBars = 0;

  for (let i = 24; i < MAX_H - 49; i++) {
    const po = perp.o[i], pc = perp.c[i], pqv = perp.qv[i], ptb = perp.tbq[i];
    const sqv = spot.qv[i], stb = spot.tbq[i], pr = prem.c[i];
    if (!(po > 0 && pc > 0 && sqv > 0 && Number.isFinite(pr))) continue;

    // Require contiguous trailing 24h prem
    let ok24 = true;
    for (let h = 1; h <= 24; h++) {
      const pv = prem.c[i - h];
      if (!Number.isFinite(pv)) { ok24 = false; break; }
      premBuf[h - 1] = pv;
    }
    if (!ok24) continue;
    const premMed24 = median(Array.from(premBuf));
    validBars++;

    const qSpot = (2 * stb - sqv) / sqv;
    const qPerp = (2 * ptb - pqv) / pqv;
    const div = qSpot - qPerp;
    const r1h = (pc - po) / po;

    // 6h persistent accumulation check (contiguous i-5 .. i in spot & perp!)
    let ok6 = true, sumSqv = 0, sumSnet = 0, sumPqv = 0, sumPnet = 0;
    for (let h = 0; h < 6; h++) {
      const k = i - h;
      if (!(spot.qv[k] > 0 && perp.qv[k] > 0 && perp.o[k] > 0)) { ok6 = false; break; }
      sumSqv += spot.qv[k]; sumSnet += 2 * spot.tbq[k] - spot.qv[k];
      sumPqv += perp.qv[k]; sumPnet += 2 * perp.tbq[k] - perp.qv[k];
    }
    const qS6 = ok6 ? sumSnet / sumSqv : NaN;
    const qP6 = ok6 ? sumPnet / sumPqv : NaN;
    const r6h = ok6 ? (pc - perp.o[i - 5]) / perp.o[i - 5] : NaN;
    const isCoiled6 = ok6 && Math.abs(r6h) <= 0.015;

    const trig = {
      OPP_SPOT_WEAK_PERP_BUY: qPerp > 0 && r1h >= -0.005 && r1h <= 0.015 && div <= -0.10,
      RAW_PERP_BUY_POS: qPerp > 0 && r1h >= -0.005 && r1h <= 0.015,
      SYM_FLAT_DIV_NEG: r1h >= -0.005 && r1h <= 0.005 && div <= -0.10,
      SYM_FLAT_DIV_POS: r1h >= -0.005 && r1h <= 0.005 && div >= 0.10,
      COIL_6H_SPOT_LED_ACCUM: isCoiled6 && qS6 >= 0.08 && qP6 <= 0.0 && pr <= premMed24 + 0.0005,
      COIL_6H_PERP_ONLY_SELL: isCoiled6 && qP6 <= 0.0,
      COIL_6H_PLAIN: isCoiled6,
    };

    const eo = perp.o[i + 1], beo = btcO[i + 1];
    const x24 = perp.o[i + 25], bx24 = btcO[i + 25];
    const x48 = perp.o[i + 49], bx48 = btcO[i + 49];
    const t = T0 + i * HOUR;

    for (const k of ARM_NAMES) {
      if (trig[k] && i - lastCd[k] >= 24) {
        lastCd[k] = i;
        if (eo > 0 && x24 > 0 && beo > 0 && bx24 > 0) {
          const g = (x24 - eo) / eo, bg = (bx24 - beo) / beo;
          record(arms24[k], t, (g - FEE_RT) * 100, (g - bg - FEE_RT) * 100);
        } else arms24[k].cens++;
        if (eo > 0 && x48 > 0 && beo > 0 && bx48 > 0) {
          const g = (x48 - eo) / eo, bg = (bx48 - beo) / beo;
          record(arms48[k], t, (g - FEE_RT) * 100, (g - bg - FEE_RT) * 100);
        } else arms48[k].cens++;
      }
    }
  }
  audit[sym] = { validBars, spotDrop: spot.dropped, perpDrop: perp.dropped, premDrop: prem.dropped };
}

const out = {
  cycle: 'R14_CYCLE1_L10_CONTROLS_AND_COIL',
  status: 'DIAGNOSTIC_ONLY_FLOW_MECHANISM_CHECK_NOT_FULL_EXECUTION',
  trialLedgerUpdate: { previousGlobal: 667, newProbe: 'COIL_6H_SPOT_LED_ACCUM (+1)', conservativeGlobal: 668, previousLong: 536, newLong: 537 },
  results24h: Object.fromEntries(ARM_NAMES.map((k) => [k, finalize(arms24[k])])),
  results48h: Object.fromEntries(ARM_NAMES.map((k) => [k, finalize(arms48[k])])),
  audit,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R14 CYCLE 1: 6Y REAL FLOW — DAY-CLUSTERED T & R1H-MATCHED CONTROLS (48h) ===');
for (const k of ARM_NAMES) {
  const s = out.results48h[k];
  console.log(`${k.padEnd(23)} | n=${String(s.n).padStart(5)} days=${String(s.nDays).padStart(4)} | net=${s.avgNetPct}% gross=${s.grossPct}% exBTC=${s.avgExBtcPct}% | naiveT=${s.naiveTNet} dayT=${s.dayClusterTNet} dayExT=${s.dayClusterTExBtc} | 21-23=${s.era21_23Pct}% 24-26=${s.era24_26Pct}%`);
}
console.log('=== 24h KEY DIFFS ===');
for (const k of ['OPP_SPOT_WEAK_PERP_BUY', 'RAW_PERP_BUY_POS', 'SYM_FLAT_DIV_NEG', 'SYM_FLAT_DIV_POS', 'COIL_6H_SPOT_LED_ACCUM', 'COIL_6H_PLAIN']) {
  const s = out.results24h[k];
  console.log(`${k.padEnd(23)} | n=${String(s.n).padStart(5)} | net=${s.avgNetPct}% exBTC=${s.avgExBtcPct}% | naiveT=${s.naiveTNet} dayT=${s.dayClusterTNet} dayExT=${s.dayClusterTExBtc}`);
}
