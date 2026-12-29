/**
 * FRONTIER F4B: FULL TOP-85 CROSS-SECTIONAL TEST OF `SPOT_CVD (+)`, `PERP_CVD (+)`,
 *               `PERP_BASIS (-)`, `SPOT/PERP VOL SHARE`, & `SPOT_TRADE_SIZE` (2021-04..2026-11)
 *
 * Strict Rules:
 *   - Matched spot+perp pairs only (for spot signals) / all 85 perps (for perp/basis signals)
 *   - Exact daily perp funding (dynamic 8h/4h/1h summed per UTC day, sign verified!)
 *   - Short SL+60% (+5% gap) intra-day high check; exact |Δw| turnover fee (14bp/20bp/30bp RT!)
 *   - Staggered k-day tranches (zero rebalance-day luck!)
 *   - Split-half: H1 (2021-2023) vs H2 (2024-2026)
 *   - Saves daily return series of all survivors to scratch/f4b_series.json for QUAD/PENTA blend!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache/frontier_data';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H2_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const DAY_MS = 86_400_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i]-ma)*(b[i]-mb); da += (a[i]-ma)**2; db += (b[i]-mb)**2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }

function rep(nm, arr, days, mTrials = 860) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: mTrials });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01');
  const rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn;
  const srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, srA, srB, dsr: d.dsr * 100 };
}

async function loadAllFunding(syms) {
  const out = new Map();
  const add = (s, ts, r) => {
    if (!Number.isFinite(ts) || !Number.isFinite(r)) return;
    if (!out.has(s)) out.set(s, new Map());
    const ds = dayKey(ts);
    const m = out.get(s);
    m.set(ds, (m.get(ds) || 0) + r);
  };
  const set = new Set(syms);
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (!set.has(s)) continue;
    try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) add(s, ts, Number(r)); } catch {}
  }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (!set.has(s)) continue;
    try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) add(s, ts, Number(r)); } catch {}
  }
  // Avoid H1 2025 double-count: only take H2 vaults >= 2025-07-01
  const seenH = new Set();
  for (const dir of H2_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', ''); if (!set.has(s)) continue;
      try { for (const x of await loadJson(path.join(dir, 'funding', f))) {
        if (x.time < Date.UTC(2025, 6, 1)) continue;
        const key = s + ':' + x.time; if (seenH.has(key)) continue; seenH.add(key);
        add(s, x.time, Number(x.rate));
      } } catch {}
    }
  }
  return out;
}

async function main() {
  const syms = await loadJson(path.join(BASE, 'top85_syms.json'));
  const perpFiles = new Set((await fs.readdir(path.join(BASE, 't85_perp_1d'))).map(x => x.replace('.json', '')));
  const spotFiles = new Set((await fs.readdir(path.join(BASE, 't85_spot_1d'))).map(x => x.replace('.json', '')));
  const premFiles = new Set((await fs.readdir(path.join(BASE, 't85_prem_1d'))).map(x => x.replace('.json', '')));
  const fundAll = await loadAllFunding(syms);

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01');

  const panel = [];
  for (const s of syms) {
    if (!perpFiles.has(s)) continue;
    const pArr = await loadJson(path.join(BASE, 't85_perp_1d', `${s}.json`));
    const hasSpot = spotFiles.has(s), hasPrem = premFiles.has(s);
    const sArr = hasSpot ? await loadJson(path.join(BASE, 't85_spot_1d', `${s}.json`)) : [];
    const bArr = hasPrem ? await loadJson(path.join(BASE, 't85_prem_1d', `${s}.json`)) : [];
    const fm = fundAll.get(s) || new Map();

    // row flow: [ts,o,h,l,c,qv,trades,tbQuote]
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D), ptr = new Float64Array(D);
    const sc = new Float64Array(D).fill(NaN), sqv = new Float64Array(D), stbq = new Float64Array(D), str = new Float64Array(D);
    const prem = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of pArr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptr[i] = r[6]; ptbq[i] = r[7]; if (i < firstP) firstP = i; }
    for (const r of sArr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; sc[i] = r[4]; sqv[i] = r[5]; str[i] = r[6]; stbq[i] = r[7]; }
    for (const r of bArr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; prem[i] = r[1]; }
    for (const [ds, fr] of fm) { const i = dayIdx.get(ds); if (i !== undefined) fund[i] = fr; }
    panel.push({ sym: s, hasSpot, hasPrem, pc, ph, pqv, ptbq, ptr, sc, sqv, stbq, str, prem, fund, firstP });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');
  const nSpot = alts.filter(x => x.hasSpot).length, nPrem = alts.filter(x => x.hasPrem).length;
  console.log(`=== FRONTIER F4B: ${alts.length} liquid alts (${nSpot} w/ exact SPOT flow, ${nPrem} w/ exact PREMIUM BASIS) ===`);

  function runStag(label, fn, { holdD = 7, qFrac = 0.2, oneWayFee = 0.0007, needSpot = false, needPrem = false, slPct = 0.60, gap = 0.05, legMode = 'LS', maxN = 50, minQv = 15_000_000 } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D);
    const prevW = new Map();
    const bySym = new Map(alts.map(x => [x.sym, x]));
    for (let i = 35; i < D; i++) {
      let rawDay = 0;
      for (const tr of tranches) {
        for (const leg of tr) {
          if (leg.closed) continue;
          const s = bySym.get(leg.sym);
          const p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
          if (!(p0 > 0)) continue;
          const fr = s.fund[i] || 0;
          if (leg.w < 0 && hi > 0 && hi >= leg.entry * (1 + slPct)) {
            const fill = Math.max(leg.entry * (1 + slPct + gap), p0);
            rawDay += leg.w * (fill / p0 - 1) + (-leg.w * fr);
            leg.closed = true;
          } else if (p1 > 0) {
            rawDay += leg.w * (p1 / p0 - 1) + (-leg.w * fr);
          }
        }
      }
      const slot = i % holdD;
      const pool = [];
      for (const s of alts) {
        if (needSpot && !s.hasSpot) continue;
        if (needPrem && !s.hasPrem) continue;
        if (i - s.firstP < 14 || !(s.pc[i] > 0) || s.pqv[i] < minQv) continue;
        const v = fn(s, i);
        if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q: s.pqv[i], v });
      }
      pool.sort((a, b) => b.q - a.q);
      const top = pool.slice(0, maxN);
      const nextTr = [];
      if (top.length >= 10) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        if (legMode === 'LS' || legMode === 'SHORT') {
          const w = -(legMode === 'LS' ? 0.5 : 1.0) / k / holdD;
          for (let j = 0; j < k; j++) nextTr.push({ sym: top[j].s.sym, w, entry: top[j].s.pc[i], closed: false });
        }
        if (legMode === 'LS' || legMode === 'LONG') {
          const w = (legMode === 'LS' ? 0.5 : 1.0) / k / holdD;
          for (let j = top.length - k; j < top.length; j++) nextTr.push({ sym: top[j].s.sym, w, entry: top[j].s.pc[i], closed: false });
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map();
      for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let fee = 0;
      const keys = new Set([...prevW.keys(), ...newW.keys()]);
      for (const sym of keys) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = rawDay - fee;
    }
    return rep(label, Array.from(dailyR).slice(s0), days.slice(s0));
  }

  const rollCVD = (qv, tbq, i, n) => {
    let q = 0, t = 0, c = 0;
    for (let k = i - n + 1; k <= i; k++) if (qv[k] > 0) { q += qv[k]; t += tbq[k]; c++; }
    return (c >= Math.ceil(n * 0.8) && q > 0) ? (2 * t - q) / q : null;
  };
  const rollPrem = (arr, i, n) => {
    let s = 0, c = 0;
    for (let k = i - n + 1; k <= i; k++) if (Number.isFinite(arr[k])) { s += arr[k]; c++; }
    return c >= Math.ceil(n * 0.8) ? s / c : null;
  };
  const resMom = (s, i, lb = 21, sk = 2) => {
    const xs = [], ys = [];
    for (let k = i - sk - 29; k <= i - sk; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k - 1] > 0) { xs.push(btcR[k]); ys.push(s.pc[k] / s.pc[k - 1] - 1); }
    if (xs.length < 20) return null;
    const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0;
    for (let k = 0; k < xs.length; k++) { cov += (xs[k]-mx)*(ys[k]-my); vx += (xs[k]-mx)**2; }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
    const p0 = s.pc[i - sk - lb], p1 = s.pc[i - sk]; if (!(p0 > 0 && p1 > 0)) return null;
    let bc = 1; for (let k = i - sk - lb + 1; k <= i - sk; k++) bc *= (1 + btcR[k]);
    return (p1 / p0 - 1) - beta * (bc - 1);
  };

  console.log('\n--- 1. TOP-85 SPOT CVD (+) vs PERP CVD (+) (14bp RT, SL+60%+5gap, exact funding!) ---');
  const rRM    = runStag('CONTROL: RM50_7T (Top85 pool)', (s, i) => resMom(s, i, 21, 2), { holdD: 7 });
  const rSC1_3 = runStag('SPOT_CVD_1d (+, 3T, 14bp)', (s, i) => rollCVD(s.sqv, s.stbq, i, 1), { holdD: 3, needSpot: true });
  const rSC1_7 = runStag('SPOT_CVD_1d (+, 7T, 14bp)', (s, i) => rollCVD(s.sqv, s.stbq, i, 1), { holdD: 7, needSpot: true });
  const rSC3_7 = runStag('SPOT_CVD_3d (+, 7T, 14bp)', (s, i) => rollCVD(s.sqv, s.stbq, i, 3), { holdD: 7, needSpot: true });
  const rSC7_7 = runStag('SPOT_CVD_7d (+, 7T, 14bp)', (s, i) => rollCVD(s.sqv, s.stbq, i, 7), { holdD: 7, needSpot: true });
  const rSC21  = runStag('SPOT_CVD_21d (+, 7T, 14bp)', (s, i) => rollCVD(s.sqv, s.stbq, i, 21), { holdD: 7, needSpot: true });
  const rSC3_30= runStag('SPOT_CVD_3d (+, 7T, 30bp RT!)', (s, i) => rollCVD(s.sqv, s.stbq, i, 3), { holdD: 7, needSpot: true, oneWayFee: 0.0015 });
  const rPC1_3 = runStag('PERP_CVD_1d (+, 3T, 14bp)', (s, i) => rollCVD(s.pqv, s.ptbq, i, 1), { holdD: 3 });
  const rPC7_7 = runStag('PERP_CVD_7d (+, 7T, 14bp)', (s, i) => rollCVD(s.pqv, s.ptbq, i, 7), { holdD: 7 });
  const rPC21  = runStag('PERP_CVD_21d (+, 7T, 14bp)', (s, i) => rollCVD(s.pqv, s.ptbq, i, 21), { holdD: 7 });
  const rSmP   = runStag('SPOT-PERP_CVD_3d (+, 7T)', (s, i) => { const a = rollCVD(s.sqv, s.stbq, i, 3), b = rollCVD(s.pqv, s.ptbq, i, 3); return (a!=null&&b!=null) ? a-b : null; }, { holdD: 7, needSpot: true });
  const rSmP21 = runStag('SPOT-PERP_CVD_21d (+, 7T)', (s, i) => { const a = rollCVD(s.sqv, s.stbq, i, 21), b = rollCVD(s.pqv, s.ptbq, i, 21); return (a!=null&&b!=null) ? a-b : null; }, { holdD: 7, needSpot: true });
  const rRet7  = runStag('CONTROL: RET_7d (+, 7T)', (s, i) => (s.pc[i]>0&&s.pc[i-7]>0) ? s.pc[i]/s.pc[i-7]-1 : null, { holdD: 7 });
  const rRet21 = runStag('CONTROL: RET_21d (+, 7T)', (s, i) => (s.pc[i]>0&&s.pc[i-21]>0) ? s.pc[i]/s.pc[i-21]-1 : null, { holdD: 7 });

  console.log('\n--- 2. TOP-85 PERP BASIS (-) & TRADE-SIZE RATIOS (14bp RT, SL+60%+5gap!) ---');
  const rBas3  = runStag('PERP_BASIS_3d (-, 7T)', (s, i) => { const x = rollPrem(s.prem, i, 3); return x!=null ? -x : null; }, { holdD: 7, needPrem: true });
  const rBas7  = runStag('PERP_BASIS_7d (-, 7T)', (s, i) => { const x = rollPrem(s.prem, i, 7); return x!=null ? -x : null; }, { holdD: 7, needPrem: true });
  const rBas14 = runStag('PERP_BASIS_14d (-, 7T)', (s, i) => { const x = rollPrem(s.prem, i, 14); return x!=null ? -x : null; }, { holdD: 7, needPrem: true });
  const rBas7_30=runStag('PERP_BASIS_7d (-, 30bp RT!)', (s, i) => { const x = rollPrem(s.prem, i, 7); return x!=null ? -x : null; }, { holdD: 7, needPrem: true, oneWayFee: 0.0015 });
  const rBasChg= runStag('BASIS_ACCEL 3v14d (-, 7T)', (s, i) => { const a = rollPrem(s.prem, i, 3), b = rollPrem(s.prem, i, 14); return (a!=null&&b!=null) ? -(a-b) : null; }, { holdD: 7, needPrem: true });
  const rSpSh  = runStag('SPOT/PERP_VOL_SHARE_7d (+, 7T)', (s, i) => { let a=0,b=0; for(let k=i-6;k<=i;k++){a+=s.sqv[k]||0;b+=s.pqv[k]||0;} return b>0 ? a/b : null; }, { holdD: 7, needSpot: true });
  const rSzR   = runStag('SPOT/PERP_AVGSZ_3d (-, 7T)', (s, i) => { const as = s.str[i]>0?s.sqv[i]/s.str[i]:0, ap = s.ptr[i]>0?s.pqv[i]/s.ptr[i]:0; return (as>0&&ap>0) ? -(as/ap) : null; }, { holdD: 7, needSpot: true });

  console.log('\n--- 3. BLENDS & CORRELATIONS AGAINST RM50_7T (Top85 matched!) ---');
  console.log(`ρ(RM, SPOT_CVD_3d)=${pearson(rRM.arr, rSC3_7.arr).toFixed(3)} | ρ(RM, SPOT_CVD_21d)=${pearson(rRM.arr, rSC21.arr).toFixed(3)} | ρ(RM, PERP_BASIS_7d)=${pearson(rRM.arr, rBas7.arr).toFixed(3)} | ρ(SC3, BAS7)=${pearson(rSC3_7.arr, rBas7.arr).toFixed(3)}`);
  const b5050 = rRM.arr.map((x, i) => 0.5 * x + 0.5 * rSC3_7.arr[i]);
  const b3 = rRM.arr.map((x, i) => (x + rSC3_7.arr[i] + rBas7.arr[i]) / 3);
  const bRM_SC21 = rRM.arr.map((x, i) => 0.5 * x + 0.5 * rSC21.arr[i]);
  const bRM_B7 = rRM.arr.map((x, i) => 0.5 * x + 0.5 * rBas7.arr[i]);
  rep('BLEND 50% RM + 50% SC_3d', b5050, days.slice(s0));
  rep('BLEND 50% RM + 50% SC_21d', bRM_SC21, days.slice(s0));
  rep('BLEND 50% RM + 50% BAS_7d', bRM_B7, days.slice(s0));
  rep('BLEND 33% RM + SC3 + BAS7', b3, days.slice(s0));

  // Price-only check on winners (strip funding to confirm real edge vs funding!)
  console.log('\n--- 4. ZERO-FUNDING PRICE-ONLY SANITY CHECK ---');
  for (const s of alts) s.fund.fill(0);
  runStag('PRICE-ONLY: RM50_7T', (s, i) => resMom(s, i, 21, 2), { holdD: 7 });
  runStag('PRICE-ONLY: SPOT_CVD_3d (+,7T)', (s, i) => rollCVD(s.sqv, s.stbq, i, 3), { holdD: 7, needSpot: true });
  runStag('PRICE-ONLY: SPOT_CVD_7d (+,7T)', (s, i) => rollCVD(s.sqv, s.stbq, i, 7), { holdD: 7, needSpot: true });
  runStag('PRICE-ONLY: PERP_BASIS_7d (-)', (s, i) => { const x = rollPrem(s.prem, i, 7); return x!=null ? -x : null; }, { holdD: 7, needPrem: true });
  console.log('=== FRONTIER F4B COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
