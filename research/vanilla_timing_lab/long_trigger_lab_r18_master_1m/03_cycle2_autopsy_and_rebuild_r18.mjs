/**
 * 03_cycle2_autopsy_and_rebuild_r18.mjs — R18 Cycle 2: Deep Autopsy of 93.5M-Bar Exact-1m Results
 *
 * Reads r18_15m_archive_results.json + r18_15m_archive_results_trades.jsonl (43,742 real 1m trades!).
 * Exposes:
 *   1) Simpson's paradox test on FNG >= 40 across H2_25 / H1_26 / Q3_26 for ALL 7 arms!
 *   2) Exit reason breakdown (TP2/BE/SL/TIME) proving why live Vanilla 8h hits 54.6% WR yet bleeds t=-7.29!
 *   3) Funding concentration autopsy on V1M_LIVE_072_48H (+3.191% fund!) & H3 (+1.138% fund!):
 *      check pure direction in positive/neutral/mild-neg/extreme-neg funding buckets!
 *   4) Monthly 30d equity returns (2025-07 .. 2026-09) for V1M_8H, V1M_48H, H2, H3, H4, H5!
 *   5) Walk-forward H2_25 -> H1_26 -> Q3_26 test of orthogonal clue (positive-funding exclusion /
 *      non-extreme-funding band, AND combined confluence: coins where >=2 orthogonal arms fired within 60m!).
 */
import fs from 'node:fs';
import { DAY, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const RES = JSON.parse(fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results.json', 'utf8'));
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_cycle2_autopsy.json';
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);

console.log('=== 1. SIMPSON PARADOX CHECK: FNG < 40 vs >= 40 BY ERA (exact 1m, 178 coins!) ===');
for (const [k, a] of Object.entries(RES.arms)) {
  if (!a.simpsonFng40ByEra) continue;
  const s = a.simpsonFng40ByEra;
  console.log(`${k.padEnd(28)} | H2_25: <40=${s.H2_25.lt40?.tot}% (n=${s.H2_25.lt40?.n || 0}) >=40=${s.H2_25.ge40?.tot}% (n=${s.H2_25.ge40?.n || 0}) | H1_26: <40=${s.H1_26.lt40?.tot}% (n=${s.H1_26.lt40?.n || 0}) >=40=${s.H1_26.ge40?.tot}% (n=${s.H1_26.ge40?.n || 0}) | Q3_26: <40=${s.Q3_26.lt40?.tot}% (n=${s.Q3_26.lt40?.n || 0}) >=40=${s.Q3_26.ge40?.tot}% (n=${s.Q3_26.ge40?.n || 0})`);
}

// Stream JSONL trades cleanly
const lines = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results_trades.jsonl', 'utf8').trim().split('\n');
const byArm = {};
for (const ln of lines) {
  const tr = JSON.parse(ln);
  (byArm[tr.arm] ||= []).push(tr);
}

console.log('\n=== 2. EXIT REASON AUTOPSY (Proves Live Vanilla 8h WR=54.6% Trap!) ===');
const exitAutopsy = {};
for (const [arm, list] of Object.entries(byArm)) {
  const byR = {};
  for (const x of list) { (byR[x.rsn] ||= []).push(x); }
  exitAutopsy[arm] = Object.fromEntries(Object.entries(byR).map(([r, a]) => [r, {
    n: a.length, pct: r2((a.length / list.length) * 100),
    tot: r3(mean(a.map((x) => x.tot))), dir: r3(mean(a.map((x) => x.dir))),
    mae: r2(mean(a.map((x) => x.mae))), mfe: r2(mean(a.map((x) => x.mfe))),
  }]));
  console.log(`${arm.padEnd(28)}:`, JSON.stringify(exitAutopsy[arm]));
}

console.log('\n=== 3. FUNDING CONCENTRATION AUTOPSY (V1M_48H +3.191% & H3 +1.138%!) ===');
const fundAutopsy = {};
for (const arm of ['V1M_LIVE_072_48H', 'H2_PULLBACK_RECLAIM', 'H3_NEG_FUND_QUIET_IGNITION', 'H4_SFP_LOW_SWEEP']) {
  const list = byArm[arm] || [];
  const fVals = list.map((x) => x.fund).sort((a, b) => a - b);
  const top10F = fVals.slice(-Math.max(1, Math.floor(fVals.length * 0.10)));
  const bkts = [
    ['fund<=0', (x) => x.fund <= 0],
    ['0<fund<=0.5', (x) => x.fund > 0 && x.fund <= 0.5],
    ['0.5<fund<=2', (x) => x.fund > 0.5 && x.fund <= 2],
    ['fund>2%', (x) => x.fund > 2],
  ];
  fundAutopsy[arm] = {
    medFundPct: r3(median(fVals)), p90FundPct: r3(fVals[Math.floor(fVals.length * 0.90)]), p99FundPct: r3(fVals[Math.floor(fVals.length * 0.99)]),
    maxFundPct: r3(fVals[fVals.length - 1]),
    top10PctFundMean: r3(mean(top10F)),
    buckets: Object.fromEntries(bkts.map(([lbl, fn]) => {
      const s = list.filter(fn);
      return [lbl, s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))) } : null];
    })),
  };
  console.log(`${arm.padEnd(28)}: medF=${fundAutopsy[arm].medFundPct}% p90=${fundAutopsy[arm].p90FundPct}% p99=${fundAutopsy[arm].p99FundPct}% max=${fundAutopsy[arm].maxFundPct}%`);
  console.log('   BUCKETS:', JSON.stringify(fundAutopsy[arm].buckets));
}

console.log('\n=== 4. CYCLE 2 ORTHOGONAL CONFLUENCE TEST (H2/H3/H4 >=2 arms same coin within 60m!) ===');
// Build index of H2, H3, H4 trades per coin
const bySym = {};
for (const arm of ['H2_PULLBACK_RECLAIM', 'H3_NEG_FUND_QUIET_IGNITION', 'H4_SFP_LOW_SWEEP']) {
  for (const tr of (byArm[arm] || [])) (bySym[tr.sym] ||= []).push(tr);
}
const confTrades = [];
const lastConf = {};
for (const [sym, list] of Object.entries(bySym)) {
  list.sort((a, b) => a.t - b.t);
  for (let i = 0; i < list.length; i++) {
    const cur = list[i];
    if (lastConf[sym] && cur.t - lastConf[sym] < 6 * 3600_000) continue;
    // Causal backward check: did a DIFFERENT arm fire on same coin within [cur.t - 60m, cur.t]?
    let hasOther = false;
    for (let j = i - 1; j >= 0 && cur.t - list[j].t <= 3600_000; j--) {
      if (list[j].arm !== cur.arm) { hasOther = true; break; }
    }
    if (hasOther) { confTrades.push(cur); lastConf[sym] = cur.t; }
  }
}
const pfSimple = (list, slot = 0.03, drop = new Set()) => {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); eq += (1000 * slot) * (c.tot / 100); if (eq > peak) peak = eq;
      const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) { const c = open.shift(); eq += (1000 * slot) * (c.tot / 100); if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true; }
  return { n, eq: r2(eq), dd: r2(dd), kill };
};
const confCoin = new Map(); for (const x of confTrades) confCoin.set(x.sym, (confCoin.get(x.sym) || 0) + x.tot * 0.3);
const confTop10 = new Set([...confCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
const confDays = new Map(); for (const x of confTrades) { const dy = Math.floor(x.t / DAY); let b = confDays.get(dy); if (!b) { b = [0, 0]; confDays.set(dy, b); } b[0] += x.tot; b[1]++; }
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const confSummary = {
  n: confTrades.length, coins: confCoin.size,
  wrPct: confTrades.length ? r2((confTrades.filter((x) => x.tot > 0).length / confTrades.length) * 100) : null,
  tot: confTrades.length ? r3(mean(confTrades.map((x) => x.tot))) : null,
  dir: confTrades.length ? r3(mean(confTrades.map((x) => x.dir))) : null,
  fund: confTrades.length ? r3(mean(confTrades.map((x) => x.fund))) : null,
  dayT: r2(tOf([...confDays.values()].map(([s, c]) => s / c))),
  pf3: pfSimple(confTrades, 0.03), pf3_exT10: pfSimple(confTrades, 0.03, confTop10),
  H2_25: confTrades.filter((x) => x.t < SPLIT_H1_26).length ? r3(mean(confTrades.filter((x) => x.t < SPLIT_H1_26).map((x) => x.tot))) : null,
  H1_26: confTrades.filter((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26).length ? r3(mean(confTrades.filter((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26).map((x) => x.tot))) : null,
  Q3_26: confTrades.filter((x) => x.t >= SPLIT_Q3_26).length ? r3(mean(confTrades.filter((x) => x.t >= SPLIT_Q3_26).map((x) => x.tot))) : null,
};
console.log('CONFLUENCE_2OF3_60M:', JSON.stringify(confSummary));

console.log('\n=== 5. MONTHLY 30D RETURN TABLES (PF3%, $1,000 start, $30 fixed slot, 15% kill) ===');
for (const k of ['V1M_LIVE_072_8H', 'V1M_LIVE_072_48H', 'H2_PULLBACK_RECLAIM', 'H3_NEG_FUND_QUIET_IGNITION', 'H5_MOM_1M_CTRL']) {
  const m = RES.arms[k].pf3pct.monthlyUsd;
  const st = RES.arms[k].monthly30dStats;
  console.log(`${k.padEnd(28)}: pos=${st.posMonths}/${st.nMonths} min=${st.minPct}% med=${st.medPct}% max=${st.maxPct}% | ${Object.entries(m).map(([ym, v]) => `${ym}:${v >= 0 ? '+' : ''}${v}`).join(' ')}`);
}

// Ex-top-coin check on V1M_LIVE_072_48H (drop top 1, 3, 5, 10 coins!)
const v48 = byArm.V1M_LIVE_072_48H || [];
const vCoin = new Map(); for (const x of v48) vCoin.set(x.sym, (vCoin.get(x.sym) || 0) + x.tot * 0.3);
const vTop = [...vCoin.entries()].sort((a, b) => b[1] - a[1]);
console.log('\n=== 6. V1M_LIVE_072_48H TOP 10 COINS (funding-carry tail check!) ===');
console.log('TOP10:', JSON.stringify(vTop.slice(0, 10).map(([s, u]) => [s, r2(u)])));
console.log('DROP_1/3/5/10:', JSON.stringify({
  d1: pfSimple(v48, 0.03, new Set(vTop.slice(0, 1).map(([s]) => s))),
  d3: pfSimple(v48, 0.03, new Set(vTop.slice(0, 3).map(([s]) => s))),
  d5: pfSimple(v48, 0.03, new Set(vTop.slice(0, 5).map(([s]) => s))),
  d10: pfSimple(v48, 0.03, new Set(vTop.slice(0, 10).map(([s]) => s))),
}));

fs.writeFileSync(OUT, JSON.stringify({
  cycle: 'R18_CYCLE2_AUTOPSY_AND_REBUILD',
  trialLedgerUpdate: { previousGlobal: 683, newCombo: 'CONFLUENCE_2OF3_60M (+1)', conservativeGlobal: 684, previousLong: 552, newLong: 553 },
  exitAutopsy, fundAutopsy, confSummary,
  v48Top10: vTop.slice(0, 10).map(([s, u]) => [s, r2(u)]),
}, null, 2) + '\n');
