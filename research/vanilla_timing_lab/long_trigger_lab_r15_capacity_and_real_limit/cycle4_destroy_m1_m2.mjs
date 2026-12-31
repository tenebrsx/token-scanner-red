/**
 * cycle4_destroy_m1_m2.mjs — R15 Cycle 4: Ruthless Autopsy of Cycle 3's M1 & M2
 *
 * Tests whether M1's +3.927% and M2's +1.758%-vs-random survive:
 *   1) EXHAUSTIVE same-hour cross-sectional excess (exact ALL-eligible-coin mean in the same entryTs hour — NO 0.8% pool!)
 *   2) Leave-top-1 / top-3 / top-5 UTC days out (single-crash-day mirage test!)
 *   3) Simpson's paradox split: vix20 (M1) and fng40 (M2) SEPARATELY inside H2_25, H1_26, H2_26!
 *   4) Multi-horizon structural curve (12h / 24h / 48h / 72h / 96h) — pure diagnostic, no cherry-picking!
 *   5) Exact actual-ADV capacity dollar limit via capacityFrontierR15!
 *
 * Pure autopsy (+0 new strategy trials; ledger stays 671 global / 540 Long).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { parseFredCsvCausal, lookupFredAsOf } from '../long_trigger_lab_r12_data_and_cracks/r12_crack_fixes.mjs';
import { capacityFrontierR15 } from './engine_r15_limit.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const UK = path.join(C, 'unseen_2025_2026_listings', 'klines1h');
const UF = path.join(C, 'unseen_2025_2026_listings', 'funding');
const FD = path.join(C, 'frontier_data');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r15_capacity_and_real_limit/cycle4_autopsy_results.json';

const SL_FRAC = 0.15, FEE_RT = 0.004, SL_OVER = 0.02, CD_H = 24;
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_H2_26 = Date.UTC(2026, 6, 1);
const HORIZONS = [12, 24, 48, 72, 96];

const btcRaw = JSON.parse(fs.readFileSync(path.join(FD, 'l10_perp_flow_1h', 'BTCUSDT.json'), 'utf8'));
const btcClose = new Map();
for (const r of btcRaw) if (r[0] < CUTOFF_MS && r[4] > 0) btcClose.set(r[0], r[4]);
const fngArr = JSON.parse(fs.readFileSync(path.join(FD, 'fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const vixParsed = parseFredCsvCausal(fs.readFileSync(path.join(FD, 'fred_VIXCLS.csv'), 'utf8'), { pubLagMs: 2 * DAY }).rows;
const lagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngArr.length - 1, b = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (fngArr[m][0] <= lim) { b = fngArr[m]; lo = m + 1; } else hi = m - 1; }
  return b ? b[1] : null;
};

function parseFunding(sym) {
  const p = path.join(UF, `${sym}.json`);
  if (!fs.existsSync(p)) return [];
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const mp = new Map(), bad = new Set();
  for (const e of raw) {
    const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
    const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / 60000) * 60000;
    if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
  }
  for (const ck of bad) mp.delete(ck);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]);
}

function simH(arr, i, fArr, holdH) {
  const e = arr[i + 1];
  if (!e || !(e[1] > 0 && e[6] > 0) || e[3] <= 0 || e[2] / e[3] >= 5) return null;
  if (i + 1 + holdH >= arr.length) return null;
  const entryTs = e[0], entryPx = e[1], stopPx = entryPx * (1 - SL_FRAC);
  let exitIdx = i + 1 + holdH, exitPx = arr[exitIdx][1], exitTs = arr[exitIdx][0];
  for (let k = i + 1; k < i + 1 + holdH; k++) {
    const b = arr[k];
    if (!(b[1] > 0 && b[2] >= b[3] && b[3] > 0)) return null;
    if (b[3] <= stopPx) { exitPx = Math.min(b[1], stopPx) * (1 - SL_OVER); exitTs = b[0] + HOUR; exitIdx = k; break; }
  }
  const gross = ((exitPx - entryPx) / entryPx) * 100;
  const fee = (FEE_RT / 2) * 100 + (FEE_RT / 2) * (exitPx / entryPx) * 100;
  const dirNet = gross - fee;
  let fund = 0, lo = 0, hi = fArr.length - 1, pos = fArr.length;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (fArr[m][0] >= entryTs) { pos = m; hi = m - 1; } else lo = m + 1; }
  for (let j = pos; j < fArr.length && fArr[j][0] < exitTs; j++) {
    const [ft, fr] = fArr[j];
    const bo = Math.max(i + 1, Math.min(exitIdx, Math.floor((ft - entryTs) / HOUR) + i + 1));
    fund += -((arr[bo]?.[4] || entryPx) / entryPx) * fr * 100;
  }
  return { dirNet, fund, tot: dirNet + fund };
}

// Pass 1: collect exact M1 & M2 events + exact set of entryTs hours needed!
const files = fs.readdirSync(UK).filter((f) => f.endsWith('.json')).sort().filter((f) => !isExcludedLongSym(f.replace('.json', '')));
const m1Ev = [], m2Ev = [];
const neededHours = new Set();

for (const f of files) {
  const sym = f.replace('.json', '');
  const arr = JSON.parse(fs.readFileSync(path.join(UK, f), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
  if (arr.length < 100) continue;
  const fArr = parseFunding(sym);
  let fPtr = 0, cd1 = -9999, cd2 = -9999;

  for (let i = 48; i < arr.length - 49; i++) {
    const b = arr[i], barCloseTs = b[0] + HOUR;
    while (fPtr < fArr.length && fArr[fPtr][0] <= barCloseTs) fPtr++;
    const prevFund = fPtr > 0 && (barCloseTs - fArr[fPtr - 1][0]) <= 12 * HOUR ? fArr[fPtr - 1][1] : null;
    if (!(b[6] > 0 && b[1] > 0 && b[4] > 0 && b[3] > 0) || b[2] / b[3] >= 5) continue;
    const eNext = arr[i + 1];
    if (!eNext || eNext[0] !== barCloseTs || !(eNext[6] > 0)) continue;

    let qv24 = 0, dead24 = 0, low24 = Infinity;
    for (let k = i - 23; k <= i; k++) {
      if (!(arr[k][6] > 0)) dead24++; else qv24 += arr[k][6];
      if (arr[k][3] < low24) low24 = arr[k][3];
    }
    if (dead24 > 0) continue;
    const ret24 = (b[4] - arr[i - 24][4]) / arr[i - 24][4];
    const ret4 = (b[4] - arr[i - 4][4]) / arr[i - 4][4];
    let hi4 = -Infinity, lo4 = Infinity, hi12 = -Infinity, lo12 = Infinity;
    for (let k = i - 3; k <= i; k++) { if (arr[k][2] > hi4) hi4 = arr[k][2]; if (arr[k][3] < lo4) lo4 = arr[k][3]; }
    for (let k = i - 15; k < i - 3; k++) { if (arr[k][2] > hi12) hi12 = arr[k][2]; if (arr[k][3] < lo12) lo12 = arr[k][3]; }
    const mid24 = (arr[i - 24][4] + low24) / 2;

    if (prevFund !== null && prevFund <= -0.0005 && ret24 <= -0.10 && ret4 > 0.01 && b[4] >= mid24 && (hi4 - lo4) < (hi12 - lo12) && i - cd1 >= CD_H) {
      cd1 = i;
      const hs = {}; for (const h of HORIZONS) { const s = simH(arr, i, fArr, h); if (s) hs[h] = s; }
      if (hs[48]) {
        m1Ev.push({ sym, t: eNext[0], qv24, era: eNext[0] < SPLIT_H1_26 ? 'H2_25' : (eNext[0] < SPLIT_H2_26 ? 'H1_26' : 'H2_26'), vix: lookupFredAsOf(vixParsed, eNext[0])?.value ?? null, fng: lagFng(eNext[0]), hs });
        neededHours.add(eNext[0]);
      }
    }

    if (i >= 72 && i - cd2 >= CD_H) {
      const atr = (s, e) => { let sm = 0; for (let k = s; k < e; k++) sm += (arr[k][2] - arr[k][3]) / arr[k][4]; return sm / (e - s); };
      const atr12 = atr(i - 11, i + 1), atr72 = atr(i - 71, i + 1);
      const btcNow = btcClose.get(b[0]), btc24 = btcClose.get(b[0] - 24 * HOUR);
      if (atr72 > 0 && atr12 / atr72 <= 0.65 && btcNow > 0 && btc24 > 0) {
        const ret24Btc = (btcNow - btc24) / btc24;
        let hi24Prev = -Infinity; for (let k = i - 24; k < i; k++) if (arr[k][2] > hi24Prev) hi24Prev = arr[k][2];
        const qv4s = []; for (let k = i - 71; k <= i - 4; k += 4) qv4s.push(arr[k][6] + arr[k + 1][6] + arr[k + 2][6] + arr[k + 3][6]);
        const qv4Now = arr[i][6] + arr[i - 1][6] + arr[i - 2][6] + arr[i - 3][6];
        const medQv4 = median(qv4s) || 0;
        if (ret24 - ret24Btc >= 0.02 && b[4] > hi24Prev && medQv4 > 0 && qv4Now >= 1.5 * medQv4) {
          cd2 = i;
          const hs = {}; for (const h of HORIZONS) { const s = simH(arr, i, fArr, h); if (s) hs[h] = s; }
          if (hs[48]) {
            m2Ev.push({ sym, t: eNext[0], qv24, era: eNext[0] < SPLIT_H1_26 ? 'H2_25' : (eNext[0] < SPLIT_H2_26 ? 'H1_26' : 'H2_26'), vix: lookupFredAsOf(vixParsed, eNext[0])?.value ?? null, fng: lagFng(eNext[0]), hs });
            neededHours.add(eNext[0]);
          }
        }
      }
    }
  }
}

// Pass 2: compute EXHAUSTIVE same-hour equal-weight 48h universe mean across ALL 223 eligible coins!
const hourSum = new Map(); // entryTs -> [sumTot, sumDir, cnt]
for (const f of files) {
  const sym = f.replace('.json', '');
  const arr = JSON.parse(fs.readFileSync(path.join(UK, f), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
  if (arr.length < 100) continue;
  const fArr = parseFunding(sym);
  for (let i = 48; i < arr.length - 49; i++) {
    const eNext = arr[i + 1];
    if (!eNext || !neededHours.has(eNext[0]) || !(eNext[6] > 0)) continue;
    const s = simH(arr, i, fArr, 48);
    if (!s) continue;
    let b = hourSum.get(eNext[0]); if (!b) { b = [0, 0, 0]; hourSum.set(eNext[0], b); }
    b[0] += s.tot; b[1] += s.dirNet; b[2]++;
  }
}

function autopsy(name, evs, macroKey, macroCut) {
  const xsTot = [], xsDir = [], daysMap = new Map(), rawTot = [], rawDir = [];
  for (const e of evs) {
    const u = hourSum.get(e.t);
    const uTot = u ? u[0] / u[2] : 0;
    const uDir = u ? u[1] / u[2] : 0;
    e.univTot = uTot; e.univDir = uDir;
    e.exUnivTot = e.hs[48].tot - uTot;
    e.exUnivDir = e.hs[48].dirNet - uDir;
    xsTot.push(e.exUnivTot); xsDir.push(e.exUnivDir);
    rawTot.push(e.hs[48].tot); rawDir.push(e.hs[48].dirNet);
    const d = Math.floor(e.t / DAY);
    let b = daysMap.get(d); if (!b) { b = { tot: 0, dir: 0, exT: 0, exD: 0, n: 0, date: new Date(d * DAY).toISOString().slice(0, 10) }; daysMap.set(d, b); }
    b.tot += e.hs[48].tot; b.dir += e.hs[48].dirNet; b.exT += e.exUnivTot; b.exD += e.exUnivDir; b.n++;
  }
  const dayList = [...daysMap.values()].sort((a, b) => (b.tot / b.n) - (a.tot / a.n));
  const leaveTopDays = (k) => {
    const drop = new Set(dayList.slice(0, k).map((x) => x.date));
    const rem = evs.filter((e) => !drop.has(new Date(Math.floor(e.t / DAY) * DAY).toISOString().slice(0, 10)));
    return rem.length ? { n: rem.length, tot: r3(mean(rem.map((e) => e.hs[48].tot))), dir: r3(mean(rem.map((e) => e.hs[48].dirNet))), exUnivTot: r3(mean(rem.map((e) => e.exUnivTot))) } : null;
  };
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const dayExT = [...daysMap.values()].map((d) => d.exT / d.n);
  const dayExD = [...daysMap.values()].map((d) => d.exD / d.n);

  // Simpson's paradox table: macro split INSIDE each era!
  const simpson = {};
  for (const era of ['H2_25', 'H1_26', 'H2_26']) {
    const sub = evs.filter((e) => e.era === era && e[macroKey] !== null);
    const lo = sub.filter((e) => e[macroKey] < macroCut), hi = sub.filter((e) => e[macroKey] >= macroCut);
    const fmt = (a) => (a.length ? { n: a.length, tot: r3(mean(a.map((e) => e.hs[48].tot))), exUnivTot: r3(mean(a.map((e) => e.exUnivTot))), exUnivDir: r3(mean(a.map((e) => e.exUnivDir))) } : null);
    simpson[era] = { lo: fmt(lo), hi: fmt(hi) };
  }

  // Horizon curve
  const horizons = {};
  for (const h of HORIZONS) {
    const sub = evs.filter((e) => e.hs[h]);
    horizons[`h${h}`] = { n: sub.length, tot: r3(mean(sub.map((e) => e.hs[h].tot))), dir: r3(mean(sub.map((e) => e.hs[h].dirNet))), fund: r3(mean(sub.map((e) => e.hs[h].fund))) };
  }

  const qvs = evs.map((e) => e.qv24).sort((a, b) => a - b);
  const p25Adv = qvs[Math.floor(qvs.length * 0.25)];
  const medAdv = qvs[Math.floor(qvs.length * 0.50)];
  const cap = capacityFrontierR15({ advBucketsUsd: [Math.round(p25Adv), Math.round(medAdv)], grossEdgeFrac: Math.max(0, mean(rawTot) / 100 + FEE_RT), feeRtFrac: FEE_RT, tradesPerMonth: Math.max(1, Math.round(evs.length / 18)), maxConc: 20 });

  return {
    n: evs.length, nDays: daysMap.size,
    raw48: { tot: r3(mean(rawTot)), dir: r3(mean(rawDir)), univTot: r3(mean(evs.map((e) => e.univTot))), univDir: r3(mean(evs.map((e) => e.univDir))) },
    exhaustiveExUniv48: {
      tot: r3(mean(xsTot)), dir: r3(mean(xsDir)),
      dayT_exTot: r2(tOf(dayExT)), dayT_exDir: r2(tOf(dayExD)),
      byEra: Object.fromEntries(['H2_25', 'H1_26', 'H2_26'].map((er) => {
        const s = evs.filter((e) => e.era === er);
        return [er, s.length ? { n: s.length, tot: r3(mean(s.map((e) => e.hs[48].tot))), exUnivTot: r3(mean(s.map((e) => e.exUnivTot))), exUnivDir: r3(mean(s.map((e) => e.exUnivDir))) } : null];
      })),
    },
    top5Days: dayList.slice(0, 5).map((d) => ({ date: d.date, n: d.n, avgTot: r2(d.tot / d.n), avgExUniv: r2(d.exT / d.n) })),
    leaveTopDays: { drop1: leaveTopDays(1), drop3: leaveTopDays(3), drop5: leaveTopDays(5) },
    simpson,
    horizons,
    advStats: { p25Usd: Math.round(p25Adv), medUsd: Math.round(medAdv) },
    impliedCapacity: cap.rows,
  };
}

const out = {
  cycle: 'R15_CYCLE4_EXHAUSTIVE_AUTOPSY_M1_M2',
  M1: autopsy('M1', m1Ev, 'vix', 20),
  M2: autopsy('M2', m2Ev, 'fng', 40),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

for (const [k, a] of [['M1_NEG_FUND_FLUSH_RECLAIM', out.M1], ['M2_VOL_COMPRESS_RS_BREAK', out.M2]]) {
  console.log(`\n=== ${k} (n=${a.n}, days=${a.nDays}, p25/medADV=$${(a.advStats.p25Usd / 1e6).toFixed(1)}M/$${(a.advStats.medUsd / 1e6).toFixed(1)}M) ===`);
  console.log(`  RAW48: tot=${a.raw48.tot}% dir=${a.raw48.dir}% | ALL-COIN SAME-HOUR UNIV: tot=${a.raw48.univTot}% dir=${a.raw48.univDir}%`);
  console.log(`  EXHAUSTIVE EX-UNIV48: exTot=${a.exhaustiveExUniv48.tot}% (dayT=${a.exhaustiveExUniv48.dayT_exTot}) | exDir=${a.exhaustiveExUniv48.dir}% (dayT=${a.exhaustiveExUniv48.dayT_exDir})`);
  console.log(`  BY ERA exUniv:`, JSON.stringify(a.exhaustiveExUniv48.byEra));
  console.log(`  TOP5 DAYS:`, JSON.stringify(a.top5Days));
  console.log(`  LEAVE-TOP-DAYS:`, JSON.stringify(a.leaveTopDays));
  console.log(`  SIMPSON (${k.startsWith('M1') ? 'vix<20 vs >=20' : 'fng<40 vs >=40'}):`, JSON.stringify(a.simpson));
  console.log(`  HORIZONS:`, JSON.stringify(a.horizons));
}
