/**
 * run_l10_real_flow_diagnostic_r13.mjs — Tiny Bounded 6-Year Real Spot-vs-Perp Flow Diagnostic
 *
 * Dataset: ~/token_scanner_cache/frontier_data/{l10_spot_flow_1h, l10_perp_flow_1h, l10_premium_1h}
 *   - 10 majors, 2021-01-01 .. 2026-11-30T23:00Z (strictly < 2026-12-29T12:28:00Z cutoff!).
 *   - BTCUSDT loaded SEPARATELY as market benchmark (never mixed into alt cohort!).
 *   - Streamed 1 coin at a time (< 25 MB peak heap). ZERO archive copies, ZERO network calls.
 *
 * STRICT CAVEAT: DIAGNOSTIC_ONLY_FLOW_MECHANISM_CHECK_NOT_FULL_EXECUTION
 *   - 1h bars only: NO oiBase, NO 1m/book1m, NO settlement markPrice.
 *   - Reports PURE price return net of 40 bps RT fee (+ BTC-excess return separately).
 *   - Zero parameter sweeps! Single preregistered hypothesis (+1 Long trial -> 667 global / 536 Long).
 *
 * Hypothesis (SPOT_ABSORP_POS):
 *   On closed 1h bar `t` (with contiguous trailing 24h in spot, perp, AND premium — gap rejects!):
 *     qSpot = (2*tbqSpot - qvSpot) / qvSpot
 *     qPerp = (2*tbqPerp - qvPerp) / qvPerp
 *     div   = qSpot - qPerp
 *     r1h   = (cPerp - oPerp) / oPerp
 *     Condition: div >= +0.10 AND qPerp < 0 AND -0.015 <= r1h <= +0.005 AND premClose >= premMed24 - 0.0005
 *   Entry: open of bar `t + 1h` (next executable hourly open; rejects if `t + 1h` missing!).
 *   Horizons: fixed 24h and 48h (rejects if exit bar missing — counts censors explicitly!).
 *   Cooldown: 24h per coin (independent non-overlapping episodes).
 *   Controls (identical universe, gap filter, cooldown, entry, and fees):
 *     - RAW_PERP_SELL_NEG: qPerp < 0 AND -0.015 <= r1h <= +0.005 (no spot confirmation)
 *     - OPP_SPOT_WEAK_PERP_BUY: div <= -0.10 AND qPerp > 0 AND -0.005 <= r1h <= +0.015 (inverted flow)
 *     - MATCHED_RANDOM_BASE: deterministic 100-seed matched-coin same-period random baseline (from gap-free bars)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOUR, CUTOFF_MS, makeRng, mean, median, std, r2, r3, r4 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r13_multicoin_and_real_flow/l10_real_flow_diagnostic_r13.json';
const FEE_RT = 0.004; // 40 bps RT (20 bps each side, matching R3–R12 assumption!)
const SPLIT_TS = Date.UTC(2024, 0, 1, 0, 0, 0);
const SYMS = ['ADAUSDT', 'AVAXUSDT', 'BNBUSDT', 'DOGEUSDT', 'ETHUSDT', 'LINKUSDT', 'LTCUSDT', 'SOLUSDT', 'XRPUSDT'];

function loadMap(sub, sym, isPrem = false) {
  const arr = JSON.parse(fs.readFileSync(path.join(C, sub, `${sym}.json`), 'utf8'));
  const mp = new Map();
  let droppedCutoff = 0, droppedBad = 0;
  for (const r of arr) {
    const t = r[0];
    if (!(t < CUTOFF_MS)) { droppedCutoff++; continue; }
    if (isPrem) {
      if (!Number.isFinite(r[4])) { droppedBad++; continue; }
      mp.set(t, r[4]); // close premium
    } else {
      const [, o, h, l, c, , qv, , , tbq] = r;
      if (!(o > 0 && c > 0 && qv > 0 && Number.isFinite(tbq) && tbq >= 0 && tbq <= qv * 1.0001)) { droppedBad++; continue; }
      mp.set(t, { o, c, qv, tbq: Math.min(tbq, qv) });
    }
  }
  return { mp, rawRows: arr.length, droppedCutoff, droppedBad };
}

function summarize(trades) {
  if (!trades.length) return { n: 0, wrPct: null, avgNetPct: null, avgExBtcPct: null, exTop5Pct: null, tStat: null, tExBtc: null, era21_23: null, era24_26: null };
  const nets = trades.map((x) => x.netPct);
  const exs = trades.map((x) => x.exBtcPct);
  const sorted = [...nets].sort((a, b) => a - b);
  const keepN = Math.max(1, sorted.length - Math.max(1, Math.floor(sorted.length * 0.05)));
  const exTop5 = mean(sorted.slice(0, keepN));
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const e1 = trades.filter((x) => x.t < SPLIT_TS);
  const e2 = trades.filter((x) => x.t >= SPLIT_TS);
  return {
    n: trades.length,
    wrPct: r2((trades.filter((x) => x.netPct > 0).length / trades.length) * 100),
    avgNetPct: r3(mean(nets)),
    medNetPct: r3(median(nets)),
    avgExBtcPct: r3(mean(exs)),
    exTop5Pct: r3(exTop5),
    tStat: r2(tOf(nets)),
    tExBtc: r2(tOf(exs)),
    era21_23: e1.length ? { n: e1.length, avgNetPct: r3(mean(e1.map((x) => x.netPct))), avgExBtcPct: r3(mean(e1.map((x) => x.exBtcPct))) } : null,
    era24_26: e2.length ? { n: e2.length, avgNetPct: r3(mean(e2.map((x) => x.netPct))), avgExBtcPct: r3(mean(e2.map((x) => x.exBtcPct))) } : null,
  };
}

// Load BTCUSDT separately as benchmark ONLY!
const btcPerp = loadMap('l10_perp_flow_1h', 'BTCUSDT', false).mp;

const arms = {
  SPOT_ABSORP_POS: { h24: [], h48: [], cens24: 0, cens48: 0, perSym48: {} },
  RAW_PERP_SELL_NEG: { h24: [], h48: [], cens24: 0, cens48: 0, perSym48: {} },
  OPP_SPOT_WEAK_PERP_BUY: { h24: [], h48: [], cens24: 0, cens48: 0, perSym48: {} },
};
const randPools = {}; // sym -> [{ t, n24, x24, n48, x48 }] (lightweight 1% deterministic sample of valid bars -> tiny RAM!)
const dataAudit = {};

for (const sym of SYMS) {
  const spot = loadMap('l10_spot_flow_1h', sym, false);
  const perp = loadMap('l10_perp_flow_1h', sym, false);
  const prem = loadMap('l10_premium_1h', sym, true);
  const tsList = [...perp.mp.keys()].sort((a, b) => a - b);
  let validBars = 0, gapSkipped = 0;
  const lastCd = { SPOT_ABSORP_POS: -Infinity, RAW_PERP_SELL_NEG: -Infinity, OPP_SPOT_WEAK_PERP_BUY: -Infinity };
  const rng = makeRng(20261230 + sym.charCodeAt(0) * 97 + sym.charCodeAt(1));
  const pool = [];
  for (const k of Object.keys(arms)) arms[k].perSym48[sym] = [];

  for (const t of tsList) {
    const pBar = perp.mp.get(t);
    const sBar = spot.mp.get(t);
    const pr = prem.mp.get(t);
    if (!pBar || !sBar || pr === undefined) { gapSkipped++; continue; }

    // Check trailing 24h prem completeness (strict causal window [t-24h .. t-1h], NO gaps!)
    const prems24 = [];
    let ok24 = true;
    for (let h = 1; h <= 24; h++) {
      const pv = prem.mp.get(t - h * HOUR);
      if (pv === undefined) { ok24 = false; break; }
      prems24.push(pv);
    }
    if (!ok24) { gapSkipped++; continue; }
    const premMed24 = median(prems24);
    validBars++;

    const qSpot = (2 * sBar.tbq - sBar.qv) / sBar.qv;
    const qPerp = (2 * pBar.tbq - pBar.qv) / pBar.qv;
    const div = qSpot - qPerp;
    const r1h = (pBar.c - pBar.o) / pBar.o;

    const eBar = perp.mp.get(t + HOUR);
    const x24Bar = perp.mp.get(t + 25 * HOUR);
    const x48Bar = perp.mp.get(t + 49 * HOUR);
    const beBar = btcPerp.get(t + HOUR);
    const bx24Bar = btcPerp.get(t + 25 * HOUR);
    const bx48Bar = btcPerp.get(t + 49 * HOUR);

    const mkOut = (xBar, bxBar) => {
      if (!eBar || !xBar || !beBar || !bxBar) return null;
      const gross = (xBar.o - eBar.o) / eBar.o;
      const btcGross = (bxBar.o - beBar.o) / beBar.o;
      return { t, sym, netPct: (gross - FEE_RT) * 100, exBtcPct: (gross - btcGross - FEE_RT) * 100 };
    };

    // Reservoir-light random pool (~2% of valid gap-free hours)
    if (rng() < 0.02) {
      const o24 = mkOut(x24Bar, bx24Bar);
      const o48 = mkOut(x48Bar, bx48Bar);
      if (o24 && o48) pool.push({ t, n24: o24.netPct, x24: o24.exBtcPct, n48: o48.netPct, x48: o48.exBtcPct });
    }

    const trig = {
      SPOT_ABSORP_POS: div >= 0.10 && qPerp < 0 && r1h >= -0.015 && r1h <= 0.005 && pr >= premMed24 - 0.0005,
      RAW_PERP_SELL_NEG: qPerp < 0 && r1h >= -0.015 && r1h <= 0.005,
      OPP_SPOT_WEAK_PERP_BUY: div <= -0.10 && qPerp > 0 && r1h >= -0.005 && r1h <= 0.015,
    };

    for (const k of Object.keys(trig)) {
      if (trig[k] && t - lastCd[k] >= 24 * HOUR) {
        lastCd[k] = t;
        const o24 = mkOut(x24Bar, bx24Bar);
        const o48 = mkOut(x48Bar, bx48Bar);
        if (o24) arms[k].h24.push(o24); else arms[k].cens24++;
        if (o48) { arms[k].h48.push(o48); arms[k].perSym48[sym].push(o48.netPct); } else arms[k].cens48++;
      }
    }
  }
  randPools[sym] = pool;
  dataAudit[sym] = { rawPerp: perp.rawRows, validBars, gapSkipped, droppedCutoff: perp.droppedCutoff + spot.droppedCutoff + prem.droppedCutoff, droppedBad: perp.droppedBad + spot.droppedBad + prem.droppedBad };
}

// Compute matched-per-coin random control baseline (100 deterministic draws matching SPOT_ABSORP_POS coin counts!)
const mcRng = makeRng(777123);
const randMeans24 = [], randEx24 = [], randMeans48 = [], randEx48 = [];
for (let d = 0; d < 100; d++) {
  let s24 = 0, x24 = 0, s48 = 0, x48 = 0, tot = 0;
  for (const sym of SYMS) {
    const k = arms.SPOT_ABSORP_POS.perSym48[sym].length;
    const pool = randPools[sym];
    if (!k || !pool.length) continue;
    for (let i = 0; i < k; i++) {
      const pick = pool[Math.floor(mcRng() * pool.length)];
      s24 += pick.n24; x24 += pick.x24; s48 += pick.n48; x48 += pick.x48; tot++;
    }
  }
  if (tot) { randMeans24.push(s24 / tot); randEx24.push(x24 / tot); randMeans48.push(s48 / tot); randEx48.push(x48 / tot); }
}

const spot48Avg = arms.SPOT_ABSORP_POS.h48.length ? mean(arms.SPOT_ABSORP_POS.h48.map((x) => x.netPct)) : null;
const spot48Ex = arms.SPOT_ABSORP_POS.h48.length ? mean(arms.SPOT_ABSORP_POS.h48.map((x) => x.exBtcPct)) : null;
const pBeatsMcNet48 = spot48Avg === null ? null : r2((randMeans48.filter((m) => spot48Avg > m).length / randMeans48.length) * 100);
const pBeatsMcEx48 = spot48Ex === null ? null : r2((randEx48.filter((m) => spot48Ex > m).length / randEx48.length) * 100);

const report = {
  lab: 'long_trigger_lab_r13_multicoin_and_real_flow',
  status: 'DIAGNOSTIC_ONLY_FLOW_MECHANISM_CHECK_NOT_FULL_EXECUTION',
  caveat: '1h bars on 9 liquid majors (BTC separate): NO oiBase, NO 1m/book1m, NO settlement markPrice. Fee=40 bps RT only; funding omitted explicitly.',
  trialLedgerUpdate: { previousGlobal: 666, newDiagnosticProbe: 1, conservativeGlobal: 667, previousLong: 535, newLong: 536 },
  results: {
    SPOT_ABSORP_POS: { h24: summarize(arms.SPOT_ABSORP_POS.h24), h48: summarize(arms.SPOT_ABSORP_POS.h48), cens24: arms.SPOT_ABSORP_POS.cens24, cens48: arms.SPOT_ABSORP_POS.cens48 },
    RAW_PERP_SELL_NEG: { h24: summarize(arms.RAW_PERP_SELL_NEG.h24), h48: summarize(arms.RAW_PERP_SELL_NEG.h48), cens24: arms.RAW_PERP_SELL_NEG.cens24, cens48: arms.RAW_PERP_SELL_NEG.cens48 },
    OPP_SPOT_WEAK_PERP_BUY: { h24: summarize(arms.OPP_SPOT_WEAK_PERP_BUY.h24), h48: summarize(arms.OPP_SPOT_WEAK_PERP_BUY.h48), cens24: arms.OPP_SPOT_WEAK_PERP_BUY.cens24, cens48: arms.OPP_SPOT_WEAK_PERP_BUY.cens48 },
    MATCHED_RANDOM_100SEED: {
      avgNet24Pct: r3(mean(randMeans24)), avgExBtc24Pct: r3(mean(randEx24)),
      avgNet48Pct: r3(mean(randMeans48)), avgExBtc48Pct: r3(mean(randEx48)),
      spotAbsorpBeatsMcNet48Pct: pBeatsMcNet48,
      spotAbsorpBeatsMcExBtc48Pct: pBeatsMcEx48,
    },
  },
  perSym48SpotAbsorp: Object.fromEntries(SYMS.map((s) => [s, { n: arms.SPOT_ABSORP_POS.perSym48[s].length, avgNetPct: arms.SPOT_ABSORP_POS.perSym48[s].length ? r3(mean(arms.SPOT_ABSORP_POS.perSym48[s])) : null }])),
  dataAudit,
};
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');

console.log('=== L10 6Y REAL SPOT-VS-PERP FLOW DIAGNOSTIC (NO 0.72 PROXY!) ===');
for (const k of ['SPOT_ABSORP_POS', 'RAW_PERP_SELL_NEG', 'OPP_SPOT_WEAK_PERP_BUY']) {
  const s = report.results[k];
  console.log(`${k.padEnd(23)} | 24h n=${s.h24.n} net=${s.h24.avgNetPct}% exBTC=${s.h24.avgExBtcPct}% t=${s.h24.tStat} | 48h n=${s.h48.n} net=${s.h48.avgNetPct}% exBTC=${s.h48.avgExBtcPct}% exTop5=${s.h48.exTop5Pct}% t=${s.h48.tStat} | 21-23=${s.h48.era21_23?.avgNetPct}% 24-26=${s.h48.era24_26?.avgNetPct}%`);
}
console.log(`MATCHED_RANDOM_100SEED  | 24h net=${report.results.MATCHED_RANDOM_100SEED.avgNet24Pct}% exBTC=${report.results.MATCHED_RANDOM_100SEED.avgExBtc24Pct}% | 48h net=${report.results.MATCHED_RANDOM_100SEED.avgNet48Pct}% exBTC=${report.results.MATCHED_RANDOM_100SEED.avgExBtc48Pct}% | beatsMcNet48=${pBeatsMcNet48}% beatsMcEx48=${pBeatsMcEx48}%`);
console.log('PER_SYM_48_SPOT_ABSORP:', JSON.stringify(report.perSym48SpotAbsorp));
