/**
 * 03_cycle3_autopsy_r19.mjs — R19 Cycle 3: Deep Autopsy of Cycle 1 (178c, 93.5M bars) + Cycle 2 (329c paired)
 *
 * Answers the 3 biggest questions raised by Cycle 1:
 *   1) Was C4/C1/C2's `-3.2%..-5.2%` directional bleed really an "efficient carry equilibrium"
 *      where Shorts win on price (`C5 dir=+0.855%`, `C4 inv dir≈+4.5%`) and pay funding?
 *      Check `prevN8` vs `realizedDir`, `realizedFund`, and `realizedTot` bucket-by-bucket!
 *   2) WHY did C6_LIQ_FLUSH_RECLAIM_LONG (`n=1,396`, `174c`, `tot=+0.541%`, `dir=+0.469%`, `INV=-2.769%`,
 *      `H1_26=+1.348%`, `Q3_26=+0.654%`) get killed by `LOW=$864.65` and `d1=$856.69`?
 *      Dissect C6 by:
 *        - Simultaneous market flush clustering (`flushesInPrior30m` across all 178 coins!)
 *        - `BTCUSDT` 24h return bucket (`btcR24 < -3%`, `-3..0%`, `>0%`)
 *        - Liquidity (`qv24M`) & lagged `FNG` (`<40` vs `>=40`)
 *        - Single-day & single-coin concentration (`top 10 days`, `worst 10 days`, `top 10 coins`)
 *        - Isolated vs market-wide flushes across ALL 3 eras (`H2_25`, `H1_26`, `Q3_26`)!
 *   3) Check `C1–C6` `byPrevInterval` (`1h` vs `4h` vs `8h`), `monthly 30d` returns, and kill timestamps!
 *
 * Read-only diagnostic (+0 new strategy trials -> global ledger stays 692 / 561 Long!).
 */
import fs from 'node:fs';
import { DAY, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm';
const RES1 = JSON.parse(fs.readFileSync(`${DIR}/r19_cycle1_15m_results.json`, 'utf8'));
const OUT = `${DIR}/r19_cycle3_autopsy.json`;
const lines = fs.readFileSync(`${DIR}/r19_cycle1_15m_results_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const byArm = {};
for (const x of lines) (byArm[x.arm] ||= []).push(x);

const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const dayT = (list) => {
  const mp = new Map();
  for (const x of list) { const dy = Math.floor(x.t / DAY); let b = mp.get(dy); if (!b) { b = [0, 0]; mp.set(dy, b); } b[0] += x.tot; b[1]++; }
  return r2(tOf([...mp.values()].map(([s, c]) => s / c)));
};
const summ = (s) => s.length ? {
  n: s.length, wr: r2((s.filter((x) => x.tot > 0).length / s.length) * 100),
  tot: r3(mean(s.map((x) => x.tot))), med: r3(median(s.map((x) => x.tot))),
  dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))),
  dayT: dayT(s),
} : null;

// 1. C1 ex-ante prevN8 bucket curve (proves carry-vs-decay equilibrium!)
const c1 = byArm.C1_EXANTE_RAW_30BP || [];
const c1Buckets = {
  '-0.5%..-0.3%': summ(c1.filter((x) => x.prevN8 > -0.5 && x.prevN8 <= -0.3)),
  '-1.0%..-0.5%': summ(c1.filter((x) => x.prevN8 > -1.0 && x.prevN8 <= -0.5)),
  '-2.0%..-1.0%': summ(c1.filter((x) => x.prevN8 > -2.0 && x.prevN8 <= -1.0)),
  '<=-2.0%': summ(c1.filter((x) => x.prevN8 <= -2.0)),
};
// Check realized funding vs ex-ante prevN8 correlation on C1
const c1PosRealFund = c1.filter((x) => x.fund > 2).length;
const c1NegRealDir = c1.filter((x) => x.dir < 0).length;

// 2. Deep C6_LIQ_FLUSH_RECLAIM_LONG autopsy
const c6 = (byArm.C6_LIQ_FLUSH_RECLAIM_LONG || []).sort((a, b) => a.t - b.t);
// Strictly causal backward count of OTHER coins flushing within [t - 30m, t]
for (let i = 0; i < c6.length; i++) {
  let sim30 = 0, sim24h = 0;
  for (let j = i - 1; j >= 0 && c6[i].t - c6[j].t <= DAY; j--) {
    if (c6[j].sym !== c6[i].sym) {
      sim24h++;
      if (c6[i].t - c6[j].t <= 30 * 60_000) sim30++;
    }
  }
  c6[i].otherFlush30m = sim30;
  c6[i].otherFlush24h = sim24h;
}

const c6ByCluster = {
  isolated_0: summ(c6.filter((x) => x.otherFlush30m === 0)),
  cluster_1_3: summ(c6.filter((x) => x.otherFlush30m >= 1 && x.otherFlush30m <= 3)),
  cascade_4plus: summ(c6.filter((x) => x.otherFlush30m >= 4)),
};
const c6ByClusterEra = {};
for (const [nm, fn] of [['isolated_0', (x) => x.otherFlush30m === 0], ['cluster_1plus', (x) => x.otherFlush30m >= 1]]) {
  c6ByClusterEra[nm] = {
    H2_25: summ(c6.filter((x) => fn(x) && x.t < SPLIT_H1_26)),
    H1_26: summ(c6.filter((x) => fn(x) && x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26)),
    Q3_26: summ(c6.filter((x) => fn(x) && x.t >= SPLIT_Q3_26)),
  };
}
const c6ByBtc = {
  btc_lt_m3: summ(c6.filter((x) => x.btcR24 !== null && x.btcR24 < -3)),
  btc_m3_to_0: summ(c6.filter((x) => x.btcR24 !== null && x.btcR24 >= -3 && x.btcR24 < 0)),
  btc_ge_0: summ(c6.filter((x) => x.btcR24 !== null && x.btcR24 >= 0)),
};
const c6ByFng = {
  lt40: summ(c6.filter((x) => x.fng !== null && x.fng < 40)),
  ge40: summ(c6.filter((x) => x.fng !== null && x.fng >= 40)),
};
const c6ByQv = {
  lt10M: summ(c6.filter((x) => x.qv24M < 10)),
  '10_50M': summ(c6.filter((x) => x.qv24M >= 10 && x.qv24M < 50)),
  ge50M: summ(c6.filter((x) => x.qv24M >= 50)),
};
// Day concentration on C6
const c6Days = new Map();
for (const x of c6) { const dk = new Date(x.t).toISOString().slice(0, 10); let b = c6Days.get(dk); if (!b) { b = [0, 0]; c6Days.set(dk, b); } b[0] += x.tot; b[1]++; }
const c6DayArr = [...c6Days.entries()].map(([dk, [s, n]]) => ({ day: dk, n, meanTot: r2(s / n), sumUsd30: r2(s * 0.3) })).sort((a, b) => a.sumUsd30 - b.sumUsd30);

// 3. C6 coin distribution + exit reason + exTop5% trades
const c6SortedRet = [...c6].sort((a, b) => b.tot - a.tot);
const c6Drop5Pct = c6SortedRet.slice(Math.floor(c6.length * 0.05));
const c6ExTop5Pct = summ(c6Drop5Pct);
const c6Trim5Pct = summ(c6SortedRet.slice(Math.floor(c6.length * 0.05), c6.length - Math.floor(c6.length * 0.05)));
const c6MedAll = r3(median(c6.map((x) => x.tot)));

// 4. C6 isolated-only portfolio closed check (simulating maxConc=5 vs 20 & per-day cap?) — pure diagnostic!
const c6DayCap = [];
const dayUsed = new Map();
for (const x of c6) {
  const dk = new Date(x.t).toISOString().slice(0, 10);
  const u = dayUsed.get(dk) || 0;
  if (u >= 3) continue;
  dayUsed.set(dk, u + 1);
  c6DayCap.push(x);
}
const c6Iso = c6.filter((x) => x.otherFlush30m === 0);
const pfClosed = (list, slot = 0.03) => {
  const f = [...list].sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); eq += (1000 * slot) * (c.tot / 100);
      if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift(); eq += (1000 * slot) * (c.tot / 100);
    if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  return { n, eq: r2(eq), dd: r2(dd), kill };
};

// 5. Funding-interval splits + kill timestamps from Cycle 1
const ivTable = {};
const killInfo = {};
for (const [k, a] of Object.entries(RES1.arms)) {
  if (!a.byPrevInterval) continue;
  ivTable[k] = a.byPrevInterval;
  killInfo[k] = {
    closeEq: a.pf3_mtmClose1m.finalEq, closeDd: a.pf3_mtmClose1m.maxDdPct, closeKill: a.pf3_mtmClose1m.kill, closeKillTs: a.pf3_mtmClose1m.killTs,
    lowEq: a.pf3_mtmWorstLow1m.finalEq, lowDd: a.pf3_mtmWorstLow1m.maxDdPct, lowKill: a.pf3_mtmWorstLow1m.kill, lowKillTs: a.pf3_mtmWorstLow1m.killTs,
    monthly30d: a.monthly30dStats,
  };
}

// 6. C6 isolated-only era + coin drop1/3/10 check
const c6IsoCoins = new Map(); for (const x of c6Iso) c6IsoCoins.set(x.sym, (c6IsoCoins.get(x.sym) || 0) + x.tot * 0.3);
const c6IsoTop = [...c6IsoCoins.entries()].sort((a, b) => b[1] - a[1]);

const out = {
  cycle: 'R19_CYCLE3_AUTOPSY',
  c1CarryEquilibrium: { buckets: c1Buckets, nRealFundGt2: c1PosRealFund, nRealDirNeg: c1NegRealDir, nTotal: c1.length },
  c6FlushAutopsy: {
    overall: { ...summ(c6), med: c6MedAll },
    exTop5PctTrades: c6ExTop5Pct,
    trimmed5PctEachSide: c6Trim5Pct,
    byCluster: c6ByCluster,
    byClusterEra: c6ByClusterEra,
    byBtc24h: c6ByBtc,
    byFng40: c6ByFng,
    byQv24M: c6ByQv,
    worst5Days: c6DayArr.slice(0, 5),
    best5Days: c6DayArr.slice(-5).reverse(),
    diagClosedPf_All: pfClosed(c6, 0.03),
    diagClosedPf_Iso0: pfClosed(c6Iso, 0.03),
    diagClosedPf_Iso0_d1: pfClosed(c6Iso.filter((x) => x.sym !== c6IsoTop[0]?.[0]), 0.03),
    diagClosedPf_Iso0_d5: pfClosed(c6Iso.filter((x) => !c6IsoTop.slice(0, 5).map(([s]) => s).includes(x.sym)), 0.03),
    diagClosedPf_DayCap3: pfClosed(c6DayCap, 0.03),
    dayCap3Summ: summ(c6DayCap),
  },
  byPrevInterval: ivTable,
  mtmKillComparison: killInfo,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
