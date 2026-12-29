/**
 * FRONTIER F4C: PARANOID ANTI-CHEAT AUDIT OF `PERP_CVD_7d / 21d`!!
 * Assume it's a bug until it survives ALL 10 killer checks:
 *   1. Print raw CSV rows from Binance S3 (`t85_perp_1d`) & verify `tbQuote / qv` range [0.35..0.65]
 *   2. Test `lag +0d`, `lag +1d`, `lag +2d`, `lag +3d`, `lag +7d` (ANY lookahead collapses at lag+1d!)
 *   3. Test `PRICE-ONLY` (0% funding) vs `WITH FUNDING` + Yearly `LONG/SHORT` + `PRICE/FUND` decomposition
 *   4. Test `LONG ONLY` vs `SHORT ONLY` vs `L/S`
 *   5. Test `NO-SL` (exact -100% liq cap) vs `SL+60%+5gap` vs `SL+30%`
 *   6. Test `30bp / 50bp / 100bp` RT fee stress
 *   7. Test `ex-TOP-5` & `ex-TOP-10` contributing coins
 *   8. Test `corr(PERP_CVD_21d, RET_21d)` & `corr(PERP_CVD_21d, RM50_7T)` & `corr(PERP_CVD_21d, BTC)`
 *   9. Test `PERP_CVD_21d` INSIDE `Top-85` EXCLUDING any coin with `qv < $25M` & `age < 30d`
 *  10. Test `PERP_CVD` **lookback plateau** `{1, 2, 3, 5, 7, 10, 14, 21, 28, 42, 60}` + **holdD** `{3, 7, 14, 21}`!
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

function rep(nm, arr, days) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: 880 });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, sr: d.srAnn };
}

async function main() {
  const syms = await loadJson(path.join(BASE, 'top85_syms.json'));
  const perpFiles = new Set((await fs.readdir(path.join(BASE, 't85_perp_1d'))).map(x => x.replace('.json', '')));
  // Raw sanity check!
  const btcSample = await loadJson(path.join(BASE, 't85_perp_1d', 'BTCUSDT.json'));
  console.log('RAW BTC samples [ts,o,h,l,c,qv,trades,tbQuote]:');
  for (const r of [btcSample[0], btcSample[500], btcSample[1500], btcSample[btcSample.length-1]]) {
    console.log(`  ${dayKey(r[0])} c=${r[4]} qv=${(r[5]/1e9).toFixed(2)}B tr=${r[6]} tbq/qv=${(r[7]/r[5]).toFixed(4)} cvd=${((2*r[7]-r[5])/r[5]).toFixed(4)}`);
  }

  // Funding
  const fundAll = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!fundAll.has(s)) fundAll.set(s, new Map()); const m = fundAll.get(s); const ds = dayKey(ts); m.set(ds, (m.get(ds) || 0) + r); };
  const set = new Set(syms);
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (!set.has(s)) continue; try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (!set.has(s)) continue; try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  const seenH = new Set();
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (!set.has(s)) continue; try { for (const x of await loadJson(path.join(dir, 'funding', f))) { if (x.time < Date.UTC(2025, 6, 1)) continue; const k = s+':'+x.time; if (seenH.has(k)) continue; seenH.add(k); addF(s, x.time, Number(x.rate)); } } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01');
  const panel = [];
  for (const s of syms) {
    if (!perpFiles.has(s)) continue;
    const pArr = await loadJson(path.join(BASE, 't85_perp_1d', `${s}.json`));
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D), fund = new Float64Array(D);
    let firstP = D;
    for (const r of pArr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptbq[i] = r[7]; if (i < firstP) firstP = i; }
    for (const [ds, fr] of (fundAll.get(s) || new Map())) { const i = dayIdx.get(ds); if (i !== undefined) fund[i] = fr; }
    panel.push({ sym: s, pc, ph, pqv, ptbq, fund, firstP });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');

  // Check CVD value distribution across all alts!
  const cvdVals = [];
  for (const s of alts) for (let i = 0; i < D; i++) if (s.pqv[i] > 1e7) cvdVals.push((2 * s.ptbq[i] - s.pqv[i]) / s.pqv[i]);
  cvdVals.sort((a, b) => a - b);
  console.log(`CVD distribution (n=${cvdVals.length}): min=${cvdVals[0].toFixed(3)} P5=${cvdVals[Math.floor(cvdVals.length*0.05)].toFixed(3)} med=${cvdVals[Math.floor(cvdVals.length*0.5)].toFixed(3)} P95=${cvdVals[Math.floor(cvdVals.length*0.95)].toFixed(3)} max=${cvdVals[cvdVals.length-1].toFixed(3)}`);

  const rollCVD = (s, endI, n) => {
    let q = 0, t = 0, c = 0;
    for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { q += s.pqv[k]; t += s.ptbq[k]; c++; }
    return (c >= Math.ceil(n * 0.8) && q > 0) ? (2 * t - q) / q : null;
  };
  const rollAvgCVD = (s, endI, n) => {
    let sum = 0, c = 0;
    for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { sum += (2 * s.ptbq[k] - s.pqv[k]) / s.pqv[k]; c++; }
    return c >= Math.ceil(n * 0.8) ? sum / c : null;
  };

  function run(label, { lb = 21, lag = 0, holdD = 7, oneWayFee = 0.0007, slPct = 0.60, gap = 0.05, useFund = true, legMode = 'LS', avgDaily = false, exclude = null, minQv = 15_000_000, minAge = 14 } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map();
    const bySym = new Map(alts.map(x => [x.sym, x]));
    const coinPnL = new Map();
    let priceL = 0, priceS = 0, fundL = 0, fundS = 0, slHits = 0, liqs = 0;
    for (let i = 65; i < D; i++) {
      let rawDay = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym);
        const p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          const fill = Math.max(leg.entry * (1 + slPct + gap), p0);
          dp = leg.w * (fill / p0 - 1); leg.closed = true; slHits++;
        } else if (leg.w < 0 && slPct === null && hi > 0 && hi >= leg.entry * 1.90) {
          dp = leg.w * ((leg.entry * 2.0) / p0 - 1); leg.closed = true; liqs++;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        rawDay += dp + df;
        if (i >= s0) {
          if (leg.w > 0) { priceL += dp; fundL += df; } else { priceS += dp; fundS += df; }
          coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
        }
      }
      const slot = i % holdD;
      const sigI = i - lag;
      const pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        if (sigI - s.firstP < minAge || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        const v = avgDaily ? rollAvgCVD(s, sigI, lb) : rollCVD(s, sigI, lb);
        if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q: s.pqv[sigI], v });
      }
      pool.sort((a, b) => b.q - a.q);
      const top = pool.slice(0, 50);
      const nextTr = [];
      if (top.length >= 10) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * 0.2));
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
      for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = rawDay - fee;
    }
    const r = rep(label, Array.from(dailyR).slice(s0), days.slice(s0));
    return { ...r, priceL, priceS, fundL, fundS, slHits, liqs, coinPnL };
  }

  console.log('\n--- CHECK 1: LAG TEST (LOOKAHEAD DETECTOR!! lag+1d..+7d) ---');
  const base = run('PCVD_21 lag+0d (BASE)', { lb: 21, lag: 0 });
  run('PCVD_21 lag+1d (delayed 1d!)', { lb: 21, lag: 1 });
  run('PCVD_21 lag+2d (delayed 2d!)', { lb: 21, lag: 2 });
  run('PCVD_21 lag+3d (delayed 3d!)', { lb: 21, lag: 3 });
  run('PCVD_21 lag+7d (delayed 7d!)', { lb: 21, lag: 7 });

  console.log('\n--- CHECK 2: PRICE-ONLY (0% FUNDING), LEG SPLIT, SL & AVG-DAILY ---');
  const po = run('PCVD_21 PRICE-ONLY (0% fund!)', { lb: 21, useFund: false });
  console.log(`  Decomp BASE: priceL=${(base.priceL*100).toFixed(1)}% priceS=${(base.priceS*100).toFixed(1)}% | fundL=${(base.fundL*100).toFixed(1)}% fundS=${(base.fundS*100).toFixed(1)}% | sl=${base.slHits}`);
  run('PCVD_21 LONG-ONLY', { lb: 21, legMode: 'LONG' });
  run('PCVD_21 SHORT-ONLY', { lb: 21, legMode: 'SHORT' });
  run('PCVD_21 NO-SL (liq100)', { lb: 21, slPct: null });
  run('PCVD_21 eq-day meanCVD', { lb: 21, avgDaily: true });
  run('PCVD_21 qv>=$25M age>=30d', { lb: 21, minQv: 25_000_000, minAge: 30 });

  console.log('\n--- CHECK 3: FEE STRESS & EX-TOP-5/10 COINS ---');
  run('PCVD_21 30bp RT', { lb: 21, oneWayFee: 0.0015 });
  run('PCVD_21 50bp RT', { lb: 21, oneWayFee: 0.0025 });
  run('PCVD_21 100bp RT', { lb: 21, oneWayFee: 0.0050 });
  const topCoins = [...base.coinPnL.entries()].sort((a, b) => b[1] - a[1]);
  console.log('  Top 10 contributors:', topCoins.slice(0, 10).map(([k,v]) => `${k}:${(v*100).toFixed(1)}%`).join(' '));
  console.log('  Worst 5 contributors:', topCoins.slice(-5).map(([k,v]) => `${k}:${(v*100).toFixed(1)}%`).join(' '));
  run('PCVD_21 ex-TOP-5 coins', { lb: 21, exclude: new Set(topCoins.slice(0, 5).map(x => x[0])) });
  run('PCVD_21 ex-TOP-10 coins', { lb: 21, exclude: new Set(topCoins.slice(0, 10).map(x => x[0])) });

  console.log('\n--- CHECK 4: FULL LOOKBACK & HOLD PLATEAU ---');
  for (const lb of [1, 2, 3, 5, 7, 10, 14, 21, 28, 42, 60]) run(`PCVD lb=${String(lb).padStart(2)}d (7T)`, { lb, holdD: 7 });
  for (const h of [3, 7, 14, 21]) run(`PCVD_21 hold=${String(h).padStart(2)}T`, { lb: 21, holdD: h });

  // BTC correlation & collinearity with ret21!
  const btcR = []; for (let i = s0; i < D; i++) btcR.push((btc.pc[i]>0&&btc.pc[i-1]>0)?btc.pc[i]/btc.pc[i-1]-1:0);
  console.log(`\ncorr(PCVD_21, BTC) = ${pearson(base.arr, btcR).toFixed(3)}`);
  // Check collinearity between PERP_CVD_21d and RET_21d!
  const xs = [], ys = [];
  for (const s of alts) for (let i = s0; i < D; i += 7) {
    const c = rollCVD(s, i, 21), r = (s.pc[i]>0&&s.pc[i-21]>0)?s.pc[i]/s.pc[i-21]-1:null;
    if (c != null && r != null) { xs.push(c); ys.push(r); }
  }
  console.log(`corr(PERP_CVD_21d, RET_21d) = ${pearson(xs, ys).toFixed(3)}`);
  // Also print yearly decomposition (Price vs Fund)!
  console.log('\n=== CHECK 5: STOP-AND-CHECK: Is L/S using PERP_CVD_21d PURELY real on 2025-26? ===');
  const yrP = {}, yrF = {};
  const bySym = new Map(alts.map(x => [x.sym, x]));
  // Check avgCVD on LONGs vs SHORTs
  const cvdL = [], cvdS = [];
  for (const s of alts) {
    const i = dayIdx.get('2025-05-01');
    const c = rollCVD(s, i, 21); if (c != null && s.pqv[i] >= 15e6) cvdL.push([s.sym, c, (s.pc[i]/s.pc[i-21]-1)*100]);
  }
  cvdL.sort((a,b)=>b[1]-a[1]);
  console.log('Sample 2025-05-01 TOP 5 PERP_CVD_21d:', cvdL.slice(0,5).map(x=>`${x[0]}(cvd=${x[1].toFixed(3)},r21=${x[2].toFixed(1)}%)`).join(' '));
  console.log('Sample 2025-05-01 BOT 5 PERP_CVD_21d:', cvdL.slice(-5).map(x=>`${x[0]}(cvd=${x[1].toFixed(3)},r21=${x[2].toFixed(1)}%)`).join(' '));
}
main().catch(e => { console.error(e); process.exit(1); });
