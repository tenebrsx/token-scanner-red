/**
 * STAGE D2: TEST ALL 5 BLIND-AUTOPSY STRUCTURAL HYPOTHESES ACROSS FULL 6Y ZERO-SURVIVORSHIP ARCHIVE
 *           (694 Binance USDT-M Perps, 2021-04 -> 2026-11, Split-Half 2021-23 vs 2024-26, M_total = 1,050!)
 *
 * ZERO blind-test parameter fitting — every clue from D1 must win BOTH 2021-23 AND 2024-26 to survive!
 *   H1. Tail Concentration (`qFrac`: 5%, 7.5%, 10% [D10/D1!], 12.5%, 15%, 20% [base], 25%, 30%)
 *   H2. Hold Period Curve (`holdD`: 2d, 3d, 4d, 5d, 7d [base], 10d, 14d, exact |Δw| 14bp RT!)
 *   H3. Short Stop-Out Cooldown (`slCd`: 0d [base], 7d, 14d — kills ESPORTS×6 re-shorting bug!)
 *   H4. Structural Filters (coinAge <= 365d, exclude BTC/ETH/top majors, shortVol cap, long/short priorRet align, SL width)
 *   H5. Long/Short Ratio (60/40, 50/50, 40/60) & Conviction Weighting (rank^2 / z-weight)
 *   H6. Dynamic Idle-Cash Redeployment (kill 58.5% dead cash in TRI_RANK while keeping <=1.0x / 1.25x / 1.5x cap!)
 *   H7. Safe Idle-Cash Yield (4% APR T-bill/Earn floor on uninvested T1/C3 cash!)
 *   H8. Check 2D stability heatmap (Top-N × qFrac), ex-Top-5/10, 4Y Blind WF, & 10k block bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const P1D_DIR = '/Users/tenebrisx/token_scanner_cache/frontier_data/all697_perp_1d';
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = ['/Users/tenebrisx/token_scanner_cache/btc_2025_h1','/Users/tenebrisx/token_scanner_cache/eth_2025_h1','/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'];
const H2_VAULTS = ['/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2','/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1','/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos','/Users/tenebrisx/token_scanner_cache/token_scanner_90d'];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, M_TOTAL = 1050;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
function build1hFrom15m(k15) {
  const out = []; let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); }
  }
  if (curH >= 0) out.push([curH, o, h, l, c, v, qv]);
  return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 8) continue;
    const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
    out.push([ts, +c[1], +c[2], +c[3], +c[4], +c[5], +c[7]]);
  }
  return out;
}

function rep(nm, arr, days, quiet = false) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  if (!quiet) console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, srA, srB, dsr: d.dsr * 100 };
}

function bootstrap(arr, lev = 1.0, borrowApr = 0.06, iters = 10_000, block = 7) {
  let seed = 19; const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const dailyBor = Math.max(0, lev - 1) * borrowApr / 365, n = arr.length;
  const dds = [], cagrs = [], srs = []; let losses = 0, dd30 = 0, dd50 = 0;
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, ss = 0;
    for (let t = 0; t < n; ) {
      const st = Math.floor(rand() * (n - block));
      for (let k = 0; k < block && t < n; k++, t++) {
        const r = Math.max(-0.99, arr[st + k] * lev - dailyBor);
        eq *= (1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; ss += r * r;
      }
    }
    const mu = s / n, vr = Math.max(1e-12, ss / n - mu * mu);
    srs.push((mu / Math.sqrt(vr)) * Math.sqrt(365)); dds.push(dd * 100);
    cagrs.push((Math.pow(Math.max(1e-6, eq), 365 / n) - 1) * 100);
    if (eq < 1) losses++; if (dd >= 0.30) dd30++; if (dd >= 0.50) dd50++;
  }
  dds.sort((a,b)=>a-b); srs.sort((a,b)=>a-b); cagrs.sort((a,b)=>a-b);
  return { pLoss: losses/iters*100, pDD30: dd30/iters*100, pDD50: dd50/iters*100, ddMed: dds[iters>>1], ddP95: dds[Math.floor(iters*0.95)], srP5: srs[Math.floor(iters*0.05)], cagrMed: cagrs[iters>>1] };
}

async function main() {
  console.log('=== STAGE D2: 6Y ZERO-SURVIVORSHIP PROOF OF BLIND-AUTOPSY HYPOTHESES (M=1,050) ===');
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01'), dsOut = days.slice(s0);
  const panel = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f)); if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5]; if (i < firstP) firstP = i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, pc, ph, pqv, cvd, fund, firstP });
  }
  const alts = panel.filter(x => x.sym !== 'BTCUSDT'), bySym = new Map(alts.map(x => [x.sym, x]));
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue; vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(rk[k])) { sm += rk[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; }).filter(x => x != null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const vol20 = (s, i) => { const rs = []; for (let k = i - 19; k <= i; k++) if (k >= 1 && s.pc[k]>0 && s.pc[k-1]>0) rs.push(s.pc[k]/s.pc[k-1]-1); return rs.length >= 12 ? std(rs)*Math.sqrt(365)*100 : null; };

  function runRank(nm, {
    topN = 75, qFrac = 0.20, holdD = 7, slPct = 0.60, gap = 0.05, slCd = 0, longGross = 0.50,
    oneWayFee = 0.0007, maxAge = null, minVolShort = null, maxVolShort = null, skipLongPullback = false,
    skipShortPump = false, rankWeight = false, exclude = null, useFund = true, quiet = false,
    startI = s0, endI = D, minQv = 5_000_000, lag = 0
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map(), slUntil = new Map(), coinPnL = new Map();
    let slHits = 0;
    for (let i = Math.max(45, startI - 20); i < endI; i++) {
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + gap), p0) / p0 - 1);
          leg.closed = true; slHits++;
          if (slCd > 0) slUntil.set(leg.sym, i + slCd);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        if (i >= startI) coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
      }
      const slot = i % holdD, sigI = i - lag, pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        const age = sigI - s.firstP;
        if (age < 14 || (maxAge !== null && age > maxAge) || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = multiRank(s, sigI); if (v === null) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        let shorts = top.filter(x => {
          if (slCd > 0 && (slUntil.get(x.s.sym) || 0) > i) return false;
          if (minVolShort !== null && (vol20(x.s, sigI) ?? 0) < minVolShort) return false;
          if (maxVolShort !== null && (vol20(x.s, sigI) ?? 999) > maxVolShort) return false;
          if (skipShortPump && sigI >= 21 && x.s.pc[sigI-21] > 0 && x.s.pc[sigI]/x.s.pc[sigI-21]-1 > 0.25) return false;
          return true;
        }).slice(0, k);
        let longs = top.slice().reverse().filter(x => {
          if (skipLongPullback && sigI >= 21 && x.s.pc[sigI-21] > 0 && x.s.pc[sigI]/x.s.pc[sigI-21]-1 < -0.10) return false;
          return true;
        }).slice(0, k);
        const shortGross = 1 - longGross;
        if (shorts.length) {
          const wtS = rankWeight ? shorts.map((_, j) => shorts.length - j) : shorts.map(() => 1);
          const smS = wtS.reduce((a,b)=>a+b,0);
          shorts.forEach((x, j) => nextTr.push({ sym: x.s.sym, w: -(shortGross / holdD) * (wtS[j] / smS), entry: x.s.pc[i], closed: false }));
        }
        if (longs.length) {
          const wtL = rankWeight ? longs.map((_, j) => longs.length - j) : longs.map(() => 1);
          const smL = wtL.reduce((a,b)=>a+b,0);
          longs.forEach((x, j) => nextTr.push({ sym: x.s.sym, w: (longGross / holdD) * (wtL[j] / smL), entry: x.s.pc[i], closed: false }));
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let fee = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym)||0)-(prevW.get(sym)||0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = raw - fee;
    }
    return { ...rep(nm, Array.from(dailyR).slice(startI, endI), days.slice(startI, endI), quiet), slHits, coinPnL };
  }

  console.log('\n--- H1: TAIL CONCENTRATION CURVE (qFrac 5%..30%, Top-75, 7T, 14bp RT!) ---');
  for (const q of [0.05, 0.075, 0.10, 0.125, 0.15, 0.20, 0.25, 0.30]) {
    runRank(`qFrac=${(q*100).toFixed(1).padStart(4)}% (${Math.floor(75*q)}L/${Math.floor(75*q)}S)`, { qFrac: q });
  }
  const rBase = runRank('BASE (N75 q20% 7T)', { qFrac: 0.20, quiet: true });
  const rQ10  = runRank('D10/D1 (N75 q10% 7T)', { qFrac: 0.10, quiet: true });

  console.log('\n--- H2: HOLD-PERIOD CURVE (2d..14d staggered, exact |Δw| 14bp RT!) ---');
  for (const h of [2, 3, 4, 5, 7, 10, 14]) runRank(`holdD=${String(h).padStart(2)}T (q20%)`, { holdD: h });
  for (const h of [3, 5, 7, 10]) runRank(`holdD=${String(h).padStart(2)}T (q10% D10/D1!)`, { holdD: h, qFrac: 0.10 });

  console.log('\n--- H3: SHORT STOP-OUT COOLDOWN (ESPORTSx6 fix!) & SL WIDTH ---');
  for (const cd of [0, 7, 14]) runRank(`slCd=${String(cd).padStart(2)}d (q20%, SL60%)`, { slCd: cd });
  for (const sl of [0.40, 0.60, 0.75, 1.00, null]) runRank(`SL=${sl===null?'NO-SL':(sl*100)+'%'} (q20%)`, { slPct: sl });

  console.log('\n--- H4 & H5: STRUCTURAL FILTERS, L/S SPLIT & RANK WEIGHTING ---');
  runRank('FILTER: coinAge <= 365d', { maxAge: 365 });
  runRank('FILTER: shortVol >= 60%', { minVolShort: 60 });
  runRank('FILTER: shortVol <= 150%', { maxVolShort: 150 });
  runRank('FILTER: skipLong r21<-10%', { skipLongPullback: true });
  runRank('FILTER: skipShort r21>+25%', { skipShortPump: true });
  runRank('WEIGHT: Linear Rank^1 (q20%)', { rankWeight: true });
  runRank('L/S SPLIT: 60%L / 40%S', { longGross: 0.60 });
  runRank('L/S SPLIT: 40%L / 60%S', { longGross: 0.40 });
  runRank('L/S SPLIT: 50%L / 50%S (q10%)', { qFrac: 0.10, longGross: 0.50 });
  runRank('EX-TOP-10: BASE q20%', { qFrac: 0.20, exclude: new Set([...rBase.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0])) });
  runRank('EX-TOP-10: q10% D10/D1', { qFrac: 0.10, exclude: new Set([...rQ10.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0])) });
  runRank('PRICE-ONLY: q10% D10/D1', { qFrac: 0.10, useFund: false });
  runRank('PRICE-ONLY: q10% hold3T!', { qFrac: 0.10, holdD: 3, useFund: false });
  runRank('PRICE-ONLY: q20% hold3T!', { qFrac: 0.20, holdD: 3, useFund: false });

  // Clean structural candidate check: q10% + hold3T vs q10% + hold7T + slCd=7d + Top-N!
  console.log('\n--- H6: 2D PLATEAU (Top-N × qFrac, 7T & 3T) ---');
  for (const n of [50, 75, 100]) for (const q of [0.10, 0.15, 0.20]) {
    runRank(`N${n} q${(q*100).toFixed(0)}% 7T`, { topN: n, qFrac: q, minQv: n > 50 ? 5_000_000 : 15_000_000 });
  }
  const rQ10_3T  = runRank('CHALLENGER: N75 q10% 3T (14bp)', { qFrac: 0.10, holdD: 3 });
  runRank('CHALLENGER: N75 q10% 3T (30bp!)', { qFrac: 0.10, holdD: 3, oneWayFee: 0.0015 });
  runRank('CHALLENGER: N75 q10% 3T (50bp!)', { qFrac: 0.10, holdD: 3, oneWayFee: 0.0025 });
  runRank('CHALLENGER: N75 q10% 3T lag+2d', { qFrac: 0.10, holdD: 3, lag: 2 });
  const rN100Q10 = runRank('CHALLENGER: N100 q10% 3T', { topN: 100, qFrac: 0.10, holdD: 3 });
  runRank('CHALLENGER: N100 q10% 3T 30bp', { topN: 100, qFrac: 0.10, holdD: 3, oneWayFee: 0.0015 });
  runRank('EX-TOP-10: N100 q10% 3T', { topN: 100, qFrac: 0.10, holdD: 3, exclude: new Set([...rN100Q10.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0])) });
  runRank('EX-TOP-10: N75 q10% 3T', { qFrac: 0.10, holdD: 3, exclude: new Set([...rQ10_3T.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0])) });

  // ---------- H7 & H8: DYNAMIC IDLE-CASH REDEPLOYMENT (ZERO DEAD CASH!) ----------
  console.log('\n=== H7: DYNAMIC IDLE-CASH REDEPLOYMENT (6Y, C3 + T1_SPOT + BEST PCVD!) ===');
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(ARCH_K1H, f))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const s = f.split('-15m-')[0]; if (STABLES.has(s)) continue; if (!symFiles.has(s)) symFiles.set(s, []); symFiles.get(s).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let ei = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (ei < entries.length) { const [s, ps] = entries[ei++]; ps.sort(); const m = new Map(); for (const p of ps) { try { for (const r of await loadZipCsv(p)) m.set(r[0], r); } catch {} } const k15 = [...m.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(s, build1hFrom15m(k15)); } }));
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { if (s === 'BTCUSDT') { symMaps.delete(s); continue; } const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length-1][0], fund: bySymF.get(s) || new Map() }); }
  const c3Map = new Map(), c3Active = new Uint8Array(D); let lock = -1;
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx-24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx-24][4]) / s.bars[idx-24][4]) * 100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4] > s.bars[idx][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
    for (const c of cand) {
      const leg = md => {
        let e = c.idx + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.idx + 1; w <= Math.min(c.s.bars.length - 2, c.idx + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; e = fd; }
        if (e >= c.s.bars.length || !(c.s.bars[e][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, e + 95); let f = 0; for (let j = e; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[e][1]) / c.s.bars[e][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    c3Map.set(dayKey(ts), w * legs.reduce((a, x) => a + x, 0) / 100);
    const di = dayIdx.get(dayKey(ts)); if (di !== undefined) for (let k = di; k < Math.min(D, di + 4); k++) c3Active[k] = 1;
    lock = ts + 96 * HOUR_MS;
  }
  const c3Arr = dsOut.map(d => c3Map.get(d) || 0);
  const l10D = L10.map(sym => panel.find(x => x.sym === sym)).filter(Boolean);
  const t1Full = new Float64Array(D), t1Exp = new Float64Array(D), prevT1 = new Float64Array(l10D.length);
  for (let i = 55; i < D; i++) {
    let g = 0, f = 0, exp = 0;
    for (let j = 0; j < l10D.length; j++) {
      const s = l10D[j]; let w = 0;
      if (s.pc[i-1] > 0) {
        let sm = 0, ok = 0; for (let k = i-50; k < i; k++) if (s.pc[k]>0) { sm+=s.pc[k]; ok++; }
        const rs = []; for (let k = i-20; k < i; k++) if (s.pc[k]>0 && s.pc[k-1]>0) rs.push(s.pc[k]/s.pc[k-1]-1);
        const rv = std(rs)*Math.sqrt(365)*100;
        if (ok===50 && s.pc[i-1]>sm/50 && rv>0) w = (1/l10D.length)*Math.min(1,25/rv);
      }
      exp += w; f += Math.abs(w-prevT1[j])*0.001; if (s.pc[i]>0 && s.pc[i-1]>0) g += w*(s.pc[i]/s.pc[i-1]-1); prevT1[j] = w;
    }
    t1Full[i] = g - f; t1Exp[i] = exp;
  }
  const t1Arr = Array.from(t1Full).slice(s0), t1ExpArr = Array.from(t1Exp).slice(s0);
  const tbill = 0.04 / 365;

  // Dynamic idle-cash redeployer: ALWAYS deploy unused cash from C3 (~94% idle!) & T1 (~70% idle!) into PCVD, capped at grossCap!
  const dynBlend = (pcvdArr, grossCap = 1.0, c3Wt = 1.0, t1Wt = 0.35, addTbill = false) => dsOut.map((_, i) => {
    const iD = s0 + i;
    const c3Used = c3Active[iD] ? 0.50 * c3Wt : 0; // C3 uses 0.50x reserve ONLY during 96h cascade!
    const t1Used = t1ExpArr[i] * t1Wt;
    const pcvdW = Math.max(0, Math.min(grossCap, grossCap - c3Used - t1Used));
    const idle = Math.max(0, 1.0 - Math.min(1.0, c3Used + t1Used + pcvdW));
    return c3Arr[i] * c3Wt + t1Arr[i] * t1Wt + pcvdArr[i] * pcvdW + (addTbill ? idle * tbill : 0);
  });

  const triBase = rep('STATIC TRI (1/3 each, ~42% used)', dsOut.map((_, i) => (c3Arr[i]+t1Arr[i]+rBase.arr[i])/3), dsOut);
  const triQ10  = rep('STATIC TRI (q10% 7T)', dsOut.map((_, i) => (c3Arr[i]+t1Arr[i]+rQ10.arr[i])/3), dsOut);
  const dynBase1 = rep('DYN <=1.0x (C3+T1+RANK q20%)', dynBlend(rBase.arr, 1.0, 1.0, 0.35, false), dsOut);
  const dynQ10_1 = rep('DYN <=1.0x (C3+T1+RANK q10% 7T)', dynBlend(rQ10.arr, 1.0, 1.0, 0.35, false), dsOut);
  const dyn3T_1  = rep('DYN <=1.0x (C3+T1+RANK q10% 3T)', dynBlend(rQ10_3T.arr, 1.0, 1.0, 0.35, false), dsOut);
  const dynN100  = rep('DYN <=1.0x (C3+T1+N100 q10% 3T)', dynBlend(rN100Q10.arr, 1.0, 1.0, 0.35, false), dsOut);
  const dynBaseY = rep('DYN <=1.0x +4%TBill (q20% 7T)', dynBlend(rBase.arr, 1.0, 1.0, 0.35, true), dsOut);
  const dyn125   = rep('DYN <=1.25x (C3+T1+RANK q20% 7T)', dynBlend(rBase.arr, 1.25, 1.0, 0.35, false), dsOut);
  const dyn150   = rep('DYN <=1.50x (C3+T1+RANK q20% 7T)', dynBlend(rBase.arr, 1.50, 1.0, 0.35, false), dsOut);
  // Zero-cash-waste stack: FULL C3 (1.0x reserve on crash only) + FULL T1 + PCVD fills remaining <= 1.0x!
  const dynNoT1  = rep('DYN <=1.0x (NO T1: C3+RANK q20%)', dynBlend(rBase.arr, 1.0, 1.0, 0.0, false), dsOut);
  const dynNoT1Q = rep('DYN <=1.0x (NO T1: C3+RANK q10%)', dynBlend(rQ10.arr, 1.0, 1.0, 0.0, false), dsOut);

  console.log('\n=== H8: 10,000-ITER BLOCK BOOTSTRAP (DYN <=1.0x vs STATIC TRI!) ===');
  for (const [nm, o] of [['STATIC TRI q20', triBase], ['DYN<=1x q20 7T', dynBase1], ['DYN<=1x q10 7T', dynQ10_1], ['DYN<=1x q10 3T', dyn3T_1], ['DYN<=1x NO-T1', dynNoT1], ['DYN<=1.25x q20', dyn125]]) {
    const b = bootstrap(o.arr, 1.0);
    console.log(`  ${nm.padEnd(16)} CAGR Med=${b.cagrMed.toFixed(1).padStart(5)}% | DD Med=${b.ddMed.toFixed(1).padStart(4)}% P95=${b.ddP95.toFixed(1).padStart(4)}% | P(Loss)=${b.pLoss.toFixed(2)}% | P(DD>=30%)=${b.pDD30.toFixed(1)}% P(DD>=50%)=${b.pDD50.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)}`);
  }
  console.log('=== STAGE D2 COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
