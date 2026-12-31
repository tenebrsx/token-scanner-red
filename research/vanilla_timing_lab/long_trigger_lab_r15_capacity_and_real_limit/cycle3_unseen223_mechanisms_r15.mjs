/**
 * cycle3_unseen223_mechanisms_r15.mjs — R15 Cycle 3: 3 Orthogonal Mechanisms on 223 Non-Equity
 * Unseen 2025-2026 Listings (2.41M 1h bars, 566k dynamic 1/2/4/8h funding rows, k=48 honest start!)
 *
 * STRICT CAVEATS:
 *   - DIAGNOSTIC_1H_NO_1M_WICK_PARITY_NO_EXACT_SETTLE_MARK (previously used in repo -> NOT fresh!).
 *   - Rate-only funding uses 1h barClose as approximate markPrice (reported SEPARATELY from pure dirNet!).
 *   - Zero threshold sweeps! 3 preregistered mechanisms (+3 trials -> 671 global / 540 Long).
 *   - Guards: qv<=0 dead bars rejected, h/l>=5x fat-finger wicks rejected, BTCUSDT loaded separately,
 *     1 real duplicate-rate conflict settlement skipped, FRED VIXCLS lagged >= 2d & '.' -> null.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOUR, DAY, CUTOFF_MS, isExcludedLongSym, makeRng, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { parseFredCsvCausal, lookupFredAsOf } from '../long_trigger_lab_r12_data_and_cracks/r12_crack_fixes.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const UK = path.join(C, 'unseen_2025_2026_listings', 'klines1h');
const UF = path.join(C, 'unseen_2025_2026_listings', 'funding');
const FD = path.join(C, 'frontier_data');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r15_capacity_and_real_limit/cycle3_unseen223_results.json';

const HOLD_H = 48;
const SL_FRAC = 0.15;
const FEE_RT = 0.004;
const SL_OVER = 0.02;
const CD_H = 24;
const SPLIT_H1_26 = Date.UTC(2026, 0, 1, 0, 0, 0);
const SPLIT_H2_26 = Date.UTC(2026, 6, 1, 0, 0, 0);

// 1. Load BTCUSDT benchmark SEPARATELY (never through isExcludedLongSym!)
const btcRaw = JSON.parse(fs.readFileSync(path.join(FD, 'l10_perp_flow_1h', 'BTCUSDT.json'), 'utf8'));
const btcClose = new Map();
for (const r of btcRaw) if (r[0] < CUTOFF_MS && r[4] > 0) btcClose.set(r[0], r[4]);

// 2. Load lagged macro context (dvol >= 1d lag, VIXCLS >= 2d lag '.'->null, fng >= 1d lag)
const dvolArr = JSON.parse(fs.readFileSync(path.join(FD, 'dvol_BTC.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const fngArr = JSON.parse(fs.readFileSync(path.join(FD, 'fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const vixParsed = parseFredCsvCausal(fs.readFileSync(path.join(FD, 'fred_VIXCLS.csv'), 'utf8'), { pubLagMs: 2 * DAY }).rows;
const lagLookup = (arr, ts, lagMs) => {
  let lo = 0, hi = arr.length - 1, best = null;
  const lim = ts - lagMs;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid][0] <= lim) { best = arr[mid]; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best ? best[best.length - 1] : null;
};

// 3. Arms (+3 new mechanisms, 3 controls)
const ARMS = [
  'M1_NEG_FUND_FLUSH_RECLAIM',
  'M2_VOL_COMPRESS_RS_BREAK',
  'M3_POST_LISTING_BASE_BREAK',
  'C_RAW_NEG_FUND',
  'C_SIMPLE_MOM_24H',
  'C_AGE_3_45_ALL',
];
const trades = Object.fromEntries(ARMS.map((k) => [k, []]));
const invTrades = Object.fromEntries(['M1_NEG_FUND_FLUSH_RECLAIM', 'M2_VOL_COMPRESS_RS_BREAK', 'M3_POST_LISTING_BASE_BREAK'].map((k) => [k, []]));
const hourPools = new Map(); // entryTs -> reservoir of { sym, dirNet, fundRate, totNet } (tiny random sample!)
const poolRng = makeRng(20261231);
const statsSkip = { excluded: 0, deadEntry: 0, wickSkip: 0, fundConflicts: 0, shortCoin: 0 };

function parseFunding(sym) {
  const p = path.join(UF, `${sym}.json`);
  if (!fs.existsSync(p)) return [];
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const mp = new Map();
  const conflictKeys = new Set();
  for (const e of raw) {
    const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
    const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / 60000) * 60000;
    if (mp.has(bk)) {
      if (Math.abs(mp.get(bk) - rr) > 1e-8) { conflictKeys.add(bk); statsSkip.fundConflicts++; }
    } else mp.set(bk, rr);
  }
  for (const ck of conflictKeys) mp.delete(ck);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]); // [[ts, rate]]
}

function sim1hTrade(arr, i, fArr, side = 1, feeRt = FEE_RT, slOver = SL_OVER) {
  // Enter at i+1 open (must exist, non-dead, no 5x wick!)
  const e = arr[i + 1];
  if (!e || !(e[1] > 0 && e[6] > 0) || e[3] <= 0 || e[2] / e[3] >= 5) return null;
  const entryTs = e[0], entryPx = e[1];
  const stopPx = side === 1 ? entryPx * (1 - SL_FRAC) : entryPx * (1 + SL_FRAC);
  let exitIdx = Math.min(i + 1 + HOLD_H, arr.length - 1);
  if (exitIdx - (i + 1) < HOLD_H) return null; // incomplete hold horizon -> censor!
  let exitReason = 'TIME', exitPx = arr[exitIdx][1]; // exit at bar open of i+1+48
  let exitTs = arr[exitIdx][0];
  let badMid = false;

  for (let k = i + 1; k < i + 1 + HOLD_H; k++) {
    const b = arr[k];
    if (!(b[1] > 0 && b[2] >= b[3] && b[3] > 0)) { badMid = true; break; }
    if (side === 1 && b[3] <= stopPx) {
      exitReason = 'SL';
      exitPx = Math.min(b[1], stopPx) * (1 - slOver);
      exitTs = b[0] + HOUR;
      exitIdx = k;
      break;
    }
    if (side === -1 && b[2] >= stopPx) {
      exitReason = 'SL';
      exitPx = Math.max(b[1], stopPx) * (1 + slOver);
      exitTs = b[0] + HOUR;
      exitIdx = k;
      break;
    }
  }
  if (badMid) return null;
  const grossPct = side * ((exitPx - entryPx) / entryPx) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (exitPx / entryPx) * 100;
  const dirNetPct = grossPct - feePct;

  // Approximate rate-only funding using latest close <= fundingTs (explicitly NOT exact mark!)
  let fundPct = 0;
  let fIdx = 0;
  // binary search first settlement >= entryTs
  let lo = 0, hi = fArr.length - 1, pos = fArr.length;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (fArr[m][0] >= entryTs) { pos = m; hi = m - 1; } else lo = m + 1; }
  for (fIdx = pos; fIdx < fArr.length && fArr[fIdx][0] < exitTs; fIdx++) {
    const [ft, fr] = fArr[fIdx];
    const barOff = Math.max(i + 1, Math.min(exitIdx, Math.floor((ft - entryTs) / HOUR) + i + 1));
    const proxyMark = arr[barOff]?.[4] || entryPx;
    // LONG pays qty*mark*rate; SHORT receives qty*mark*rate! (qty = 1/entryPx)
    fundPct += (-side) * (proxyMark / entryPx) * fr * 100;
  }
  return { entryTs, exitTs, entryPx, exitPx, exitReason, dirNetPct, fundPct, totalNetPct: dirNetPct + fundPct };
}

// 4. Stream ALL 223 non-equity unseen listings one coin at a time!
const files = fs.readdirSync(UK).filter((f) => f.endsWith('.json')).sort();
for (const f of files) {
  const sym = f.replace('.json', '');
  if (isExcludedLongSym(sym)) { statsSkip.excluded++; continue; }
  const arr = JSON.parse(fs.readFileSync(path.join(UK, f), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
  if (arr.length < 100) { statsSkip.shortCoin++; continue; }
  const fArr = parseFunding(sym);

  // Compute listing high so far, qvFirst48, and per-bar helpers
  let listHigh = arr[0][2];
  let qvFirst48 = 0;
  for (let j = 0; j < 48; j++) qvFirst48 += arr[j][6] > 0 ? arr[j][6] : 0;
  let fPtr = 0;
  const lastCd = Object.fromEntries(ARMS.map((k) => [k, -9999]));

  // HONEST k=48 START (48h listing age!)
  for (let i = 48; i < arr.length - HOLD_H - 1; i++) {
    const b = arr[i];
    if (b[2] > listHigh) listHigh = b[2];
    // Advance strictly causal prior funding pointer (settlement <= barCloseTs = b[0]+HOUR)
    const barCloseTs = b[0] + HOUR;
    while (fPtr < fArr.length && fArr[fPtr][0] <= barCloseTs) fPtr++;
    const prevFund = fPtr > 0 && (barCloseTs - fArr[fPtr - 1][0]) <= 12 * HOUR ? fArr[fPtr - 1][1] : null;

    if (!(b[6] > 0 && b[1] > 0 && b[4] > 0 && b[3] > 0) || b[2] / b[3] >= 5) { statsSkip.wickSkip++; continue; }
    // Ensure contiguous 24h prior & no dead entry bar
    const eNext = arr[i + 1];
    if (!eNext || eNext[0] !== barCloseTs || !(eNext[6] > 0)) { statsSkip.deadEntry++; continue; }

    // 24h trailing qv & return
    let qv24 = 0, dead24 = 0;
    let low24 = Infinity;
    for (let k = i - 23; k <= i; k++) {
      if (!(arr[k][6] > 0)) dead24++;
      else qv24 += arr[k][6];
      if (arr[k][3] < low24) low24 = arr[k][3];
    }
    if (dead24 > 0) continue; // skip dead-flatline windows!
    const ret24 = (b[4] - arr[i - 24][4]) / arr[i - 24][4];
    const ret4 = (b[4] - arr[i - 4][4]) / arr[i - 4][4];
    const rng4 = Math.max(...arr.slice(i - 3, i + 1).map((x) => x[2])) - Math.min(...arr.slice(i - 3, i + 1).map((x) => x[3]));
    const rngPrev12 = Math.max(...arr.slice(i - 15, i - 3).map((x) => x[2])) - Math.min(...arr.slice(i - 15, i - 3).map((x) => x[3]));
    const mid24 = (arr[i - 24][4] + low24) / 2;

    // Sample into same-hour random pool (tiny ~0.8% sample -> < 15k entries!)
    if (poolRng() < 0.008) {
      const rndSim = sim1hTrade(arr, i, fArr, 1, FEE_RT, SL_OVER);
      if (rndSim) {
        const key = eNext[0];
        let lst = hourPools.get(key);
        if (!lst) { lst = []; hourPools.set(key, lst); }
        if (lst.length < 25) lst.push({ tot: rndSim.totalNetPct, dir: rndSim.dirNetPct });
      }
    }

    // M2: Vol compression + RS break (needs i >= 72)
    let m2 = false;
    if (i >= 72) {
      const atr = (s, e) => { let sum = 0; for (let k = s; k < e; k++) sum += (arr[k][2] - arr[k][3]) / arr[k][4]; return sum / (e - s); };
      const atr12 = atr(i - 11, i + 1), atr72 = atr(i - 71, i + 1);
      const btcNow = btcClose.get(b[0]), btc24 = btcClose.get(b[0] - 24 * HOUR);
      if (atr72 > 0 && atr12 / atr72 <= 0.65 && btcNow > 0 && btc24 > 0) {
        const ret24Btc = (btcNow - btc24) / btc24;
        let hi24Prev = -Infinity;
        for (let k = i - 24; k < i; k++) if (arr[k][2] > hi24Prev) hi24Prev = arr[k][2];
        const qv4s = [];
        for (let k = i - 71; k <= i - 4; k += 4) qv4s.push(arr[k][6] + arr[k + 1][6] + arr[k + 2][6] + arr[k + 3][6]);
        const qv4Now = arr[i][6] + arr[i - 1][6] + arr[i - 2][6] + arr[i - 3][6];
        const medQv4 = median(qv4s) || 0;
        if (ret24 - ret24Btc >= 0.02 && b[4] > hi24Prev && medQv4 > 0 && qv4Now >= 1.5 * medQv4) m2 = true;
      }
    }

    // M3: Post-listing base break (age 3d..45d = 72..1080)
    let m3 = false;
    const isAge3_45 = i >= 72 && i <= 1080;
    if (isAge3_45 && qvFirst48 > 0) {
      let low72 = Infinity, qv48Now = 0;
      for (let k = i - 71; k <= i; k++) if (arr[k][3] < low72) low72 = arr[k][3];
      for (let k = i - 47; k <= i; k++) qv48Now += arr[k][6];
      if (b[4] <= 0.65 * listHigh && b[4] >= 1.05 * low72 && qv48Now < 0.70 * qvFirst48 && ret24 > 0) m3 = true;
    }

    const trig = {
      M1_NEG_FUND_FLUSH_RECLAIM: prevFund !== null && prevFund <= -0.0005 && ret24 <= -0.10 && ret4 > 0.01 && b[4] >= mid24 && rng4 < rngPrev12,
      M2_VOL_COMPRESS_RS_BREAK: m2,
      M3_POST_LISTING_BASE_BREAK: m3,
      C_RAW_NEG_FUND: prevFund !== null && prevFund <= -0.0005,
      C_SIMPLE_MOM_24H: ret24 >= 0.05,
      C_AGE_3_45_ALL: isAge3_45,
    };

    for (const k of ARMS) {
      if (trig[k] && i - lastCd[k] >= CD_H) {
        lastCd[k] = i;
        const sim = sim1hTrade(arr, i, fArr, 1, FEE_RT, SL_OVER);
        if (!sim) continue;
        const sim2x = sim1hTrade(arr, i, fArr, 1, FEE_RT * 2, SL_OVER * 2);
        const rec = {
          sym, ageH: i, qv24,
          t: sim.entryTs, exitTs: sim.exitTs, sl: sim.exitReason === 'SL',
          dirNet: sim.dirNetPct, fund: sim.fundPct, tot: sim.totalNetPct,
          tot2x: sim2x ? sim2x.totalNetPct : sim.totalNetPct,
        };
        trades[k].push(rec);
        if (k in invTrades) {
          const inv = sim1hTrade(arr, i, fArr, -1, FEE_RT, SL_OVER);
          if (inv) invTrades[k].push({ t: inv.entryTs, dirNet: inv.dirNetPct, fund: inv.fundPct, tot: inv.totalNetPct });
        }
      }
    }
  }
}

// 5. Portfolio re-sim ($1,000, 1.0x gross, $50 fixed slot, maxConc=20, 15% permanent MTM kill [approx close/exit!])
function portfolioSim(list, use2x = false, dropSyms = new Set()) {
  const f = list.filter((x) => !dropSyms.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, maxDd = 0, killed = false;
  const open = [];
  let n = 0;
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift();
      eq += (use2x ? c.tot2x : c.tot) * 0.50; // $50 slot * pct/100
      if (eq > peak) peak = eq;
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
      if (eq <= 850 || dd >= 15) killed = true;
    }
    if (killed || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift();
    eq += (use2x ? c.tot2x : c.tot) * 0.50;
    if (eq > peak) peak = eq;
    const dd = ((peak - eq) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    if (eq <= 850 || dd >= 15) killed = true;
  }
  return { n, finalEq: r2(eq), maxDdPct: r2(maxDd), killed };
}

function summarize(name, list) {
  if (!list.length) return { n: 0 };
  const byDay = new Map();
  const byCoinPnl = new Map();
  for (const x of list) {
    const d = Math.floor(x.t / DAY);
    let b = byDay.get(d); if (!b) { b = [0, 0, 0]; byDay.set(d, b); }
    b[0] += x.tot; b[1] += x.dirNet; b[2]++;
    byCoinPnl.set(x.sym, (byCoinPnl.get(x.sym) || 0) + x.tot * 0.50);
  }
  const dayTot = [...byDay.values()].map(([s, , c]) => s / c);
  const dayDir = [...byDay.values()].map(([, s, c]) => s / c);
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const sortedTot = list.map((x) => x.tot).sort((a, b) => a - b);
  const exTop5 = mean(sortedTot.slice(0, Math.max(1, sortedTot.length - Math.max(1, Math.floor(sortedTot.length * 0.05)))));
  const top10 = [...byCoinPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s);
  const top10Set = new Set(top10);

  const eraOf = (fn) => {
    const s = list.filter(fn);
    return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dirNet))), fund: r3(mean(s.map((x) => x.fund))) } : null;
  };
  const qvBucket = (lo, hi) => {
    const s = list.filter((x) => x.qv24 >= lo && x.qv24 < hi);
    return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dirNet))) } : null;
  };
  const macroSplit = (fn) => {
    const lo = [], hi = [];
    for (const x of list) { const r = fn(x.t); if (r === 'LO') lo.push(x.tot); else if (r === 'HI') hi.push(x.tot); }
    return { lo: lo.length ? { n: lo.length, tot: r3(mean(lo)) } : null, hi: hi.length ? { n: hi.length, tot: r3(mean(hi)) } : null };
  };

  // Same-hour matched random control
  const mcRng = makeRng(444111 + name.charCodeAt(0) * 31);
  let mcHits = 0, mcSumTot = 0, mcSumDir = 0, mcCnt = 0;
  const listAvg = mean(list.map((x) => x.tot));
  const matchedPools = list.map((x) => hourPools.get(x.t)).filter((p) => p && p.length);
  for (let d = 0; d < 50; d++) {
    let st = 0, sd = 0, c = 0;
    for (const p of matchedPools) { const pick = p[Math.floor(mcRng() * p.length)]; st += pick.tot; sd += pick.dir; c++; }
    if (c) { const avg = st / c; mcSumTot += avg; mcSumDir += sd / c; mcCnt++; if (listAvg > avg) mcHits++; }
  }

  return {
    n: list.length, coins: byCoinPnl.size, nDays: dayTot.length,
    slPct: r2((list.filter((x) => x.sl).length / list.length) * 100),
    wrPct: r2((list.filter((x) => x.tot > 0).length / list.length) * 100),
    avgTotPct: r3(mean(list.map((x) => x.tot))),
    avgDirPct: r3(mean(list.map((x) => x.dirNet))),
    avgFundPct: r3(mean(list.map((x) => x.fund))),
    avg2xPct: r3(mean(list.map((x) => x.tot2x))),
    exTop5Pct: r3(exTop5),
    dayT_Tot: r2(tOf(dayTot)),
    dayT_Dir: r2(tOf(dayDir)),
    k336_avgTotPct: (() => { const s = list.filter((x) => x.ageH >= 336); return s.length ? r3(mean(s.map((x) => x.tot))) : null; })(),
    portfolio: portfolioSim(list, false),
    portfolio2x: portfolioSim(list, true),
    portfolioExTop10: portfolioSim(list, false, top10Set),
    top10Coins: top10,
    eras: {
      H2_25: eraOf((x) => x.t < SPLIT_H1_26),
      H1_26: eraOf((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_H2_26),
      H2_26: eraOf((x) => x.t >= SPLIT_H2_26),
    },
    qvBuckets: { lt1M: qvBucket(0, 1e6), b1_5M: qvBucket(1e6, 5e6), b5_25M: qvBucket(5e6, 25e6), gt25M: qvBucket(25e6, Infinity) },
    macro: {
      dvol55: macroSplit((t) => { const v = lagLookup(dvolArr, t, DAY); return v == null ? null : (v < 55 ? 'LO' : 'HI'); }),
      vix20: macroSplit((t) => { const v = lookupFredAsOf(vixParsed, t); return !v ? null : (v.value < 20 ? 'LO' : 'HI'); }),
      fng40: macroSplit((t) => { const v = lagLookup(fngArr, t, DAY); return v == null ? null : (v < 40 ? 'LO' : 'HI'); }),
    },
    matchedRand: mcCnt ? { avgTotPct: r3(mcSumTot / mcCnt), avgDirPct: r3(mcSumDir / mcCnt), beatsPct: r2((mcHits / mcCnt) * 100), covered: matchedPools.length } : null,
  };
}

const results = Object.fromEntries(ARMS.map((k) => [k, summarize(k, trades[k])]));
const inverted = Object.fromEntries(Object.entries(invTrades).map(([k, list]) => [k, list.length ? {
  n: list.length,
  avgTotPct: r3(mean(list.map((x) => x.tot))),
  avgDirPct: r3(mean(list.map((x) => x.dirNet))),
  avgFundPct: r3(mean(list.map((x) => x.fund))),
} : { n: 0 }]));

const out = {
  cycle: 'R15_CYCLE3_UNSEEN223_ORTHOGONAL_MECHANISMS',
  status: 'DIAGNOSTIC_1H_NO_1M_WICK_PARITY_NO_EXACT_SETTLE_MARK',
  trialLedgerUpdate: { previousGlobal: 668, newMechanisms: 3, conservativeGlobal: 671, previousLong: 537, newLong: 540 },
  statsSkip,
  results,
  invertedShortCheck: inverted,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R15 CYCLE 3: 223 UNSEEN 2025-2026 LISTINGS (k=48, 48h hold, SL-15%, 40bps RT + 2% SL over) ===');
console.log('SKIP:', JSON.stringify(statsSkip));
for (const k of ARMS) {
  const s = results[k];
  console.log(`${k.padEnd(27)} | n=${String(s.n).padStart(5)} c=${String(s.coins).padStart(3)} SL=${s.slPct}% | tot=${s.avgTotPct}% (dir=${s.avgDirPct}% fund=${s.avgFundPct}%) dayT=${s.dayT_Tot}/${s.dayT_Dir} | exTop5=${s.exTop5Pct}% 2x=${s.avg2xPct}% | PF=$${s.portfolio?.finalEq}(dd${s.portfolio?.maxDdPct}%,k=${s.portfolio?.killed}) exT10=$${s.portfolioExTop10?.finalEq} 2xPF=$${s.portfolio2x?.finalEq} | H25=${s.eras?.H2_25?.tot}% H1_26=${s.eras?.H1_26?.tot}% H2_26=${s.eras?.H2_26?.tot}% | mc=${s.matchedRand?.avgTotPct}%(${s.matchedRand?.beatsPct}%)`);
}
console.log('INVERTED_SHORT:', JSON.stringify(inverted));
