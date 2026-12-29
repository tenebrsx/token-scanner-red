/**
 * FRONTIER F5B: DEFINITIVE 696-SYMBOL ZERO-SURVIVORSHIP MASTER AUDIT OF `PERP_CVD`
 *               + GRAND PORTFOLIO FRONTIER (`C3`, `T1_SPOT`, `RM50_7T`, `SEMI_VAR`, `PERP_CVD`, `M_total=920`)
 *
 * Zero cheating, zero survivorship, exact dynamic 8h/4h/1h funding, strict <= i lookback,
 * intra-day HIGH SL+60%+5gap (or NO-SL liq100), exact |Δw| turnover fees, 10k block bootstrap!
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
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000;
const M_TOTAL = 920;

const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i]-ma)*(b[i]-mb); da += (a[i]-ma)**2; db += (b[i]-mb)**2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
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
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, mUw = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]);
    if (eq >= pk) { pk = eq; uw = 0; } else { uw++; mUw = Math.max(mUw, uw); }
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  if (!quiet) console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, mUw, sr: d.srAnn, srA, srB, dsr: d.dsr * 100, byYr };
}

function bootstrap(arr, iters = 10_000, block = 7) {
  let seed = 42; const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const n = arr.length, dds = [], srs = []; let losses = 0, dd30 = 0, dd50 = 0;
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, ss = 0;
    for (let t = 0; t < n; ) {
      const st = Math.floor(rand() * (n - block));
      for (let k = 0; k < block && t < n; k++, t++) {
        const r = arr[st + k]; eq *= Math.max(0.001, 1 + r);
        if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; ss += r * r;
      }
    }
    const mu = s / n, vr = Math.max(1e-12, ss / n - mu * mu);
    srs.push((mu / Math.sqrt(vr)) * Math.sqrt(365)); dds.push(dd * 100);
    if (eq < 1) losses++; if (dd >= 0.30) dd30++; if (dd >= 0.50) dd50++;
  }
  dds.sort((a, b) => a - b); srs.sort((a, b) => a - b);
  return { pLoss: losses / iters * 100, pDD30: dd30 / iters * 100, pDD50: dd50 / iters * 100, ddMed: dds[iters >> 1], ddP95: dds[Math.floor(iters * 0.95)], srP5: srs[Math.floor(iters * 0.05)], srMed: srs[iters >> 1] };
}

async function main() {
  console.log('=== FRONTIER F5B: Loading ZERO-SURVIVORSHIP 696-symbol taker-flow + funding ===');
  const files = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const syms = files.map(x => x.replace('.json', ''));
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01');
  const dsOut = days.slice(s0);

  const panel = [];
  for (const s of syms) {
    if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, `${s}.json`));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptbq[i] = r[7]; if (i < firstP) firstP = i;
    }
    const fm = bySymF.get(s);
    if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, pc, ph, pqv, ptbq, fund, firstP });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');
  const bySym = new Map(alts.map(x => [x.sym, x]));
  console.log(`Loaded ${alts.length} ZERO-SURVIVORSHIP alt perps (${D} days, s0=2021-04-01)`);

  // Helpers
  const rollCVD = (s, endI, n) => {
    let q = 0, t = 0, c = 0;
    for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { q += s.pqv[k]; t += s.ptbq[k]; c++; }
    return (c >= Math.ceil(n * 0.8) && q > 0) ? (2 * t - q) / q : null;
  };
  const rollAvgCVD = (s, endI, n) => {
    let sm = 0, c = 0;
    for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { sm += (2 * s.ptbq[k] - s.pqv[k]) / s.pqv[k]; c++; }
    return c >= Math.ceil(n * 0.8) ? sm / c : null;
  };
  const resMom = (s, endI, lb = 21, sk = 2) => {
    const xs = [], ys = [];
    for (let k = endI - sk - 29; k <= endI - sk; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k-1] > 0) { xs.push(btcR[k]); ys.push(s.pc[k]/s.pc[k-1] - 1); }
    if (xs.length < 20) return null;
    const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0;
    for (let k = 0; k < xs.length; k++) { cov += (xs[k]-mx)*(ys[k]-my); vx += (xs[k]-mx)**2; }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
    const p0 = s.pc[endI - sk - lb], p1 = s.pc[endI - sk]; if (!(p0 > 0 && p1 > 0)) return null;
    let bc = 1; for (let k = endI - sk - lb + 1; k <= endI - sk; k++) bc *= (1 + btcR[k]);
    return (p1 / p0 - 1) - beta * (bc - 1);
  };
  const rollRet = (s, endI, lb) => (endI >= lb && s.pc[endI] > 0 && s.pc[endI - lb] > 0) ? s.pc[endI] / s.pc[endI - lb] - 1 : null;

  // General zero-lookahead k-tranche runner with Rank-Band, Funding Decomp, VT, SkipNegF, CoinPnL, DropDraw!
  function runCS(label, scoreFn, {
    rankLo = 0, rankHi = 50, qFrac = 0.2, holdD = 7, lag = 0, oneWayFee = 0.0007,
    slPct = 0.60, gap = 0.05, useFund = true, legMode = 'LS', skipNegFShort = null,
    vtPct = null, exclude = null, minQv = 15_000_000, minAge = 14, dropProb = 0, seed = 1,
    quiet = false, startDayI = s0, endDayI = D
  } = {}) {
    let rs = seed; const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs / 4294967296; };
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map(), eqHist = [];
    const coinPnL = new Map(), yrP = {}, yrF = {};
    const advLegs = [];
    let slHits = 0, liqs = 0;
    for (let i = Math.max(45, startDayI - 20); i < endDayI; i++) {
      let rawDay = 0, dpDay = 0, dfDay = 0;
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
        rawDay += dp + df; dpDay += dp; dfDay += df;
        if (i >= startDayI) coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
      }
      const slot = i % holdD, sigI = i - lag;
      const skipRebal = dropProb > 0 && rnd() < dropProb;
      if (!skipRebal) {
        const pool = [];
        for (const s of alts) {
          if (exclude && exclude.has(s.sym)) continue;
          if (sigI - s.firstP < minAge || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
          let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
          const v = scoreFn(s, sigI);
          if (v === null || !Number.isFinite(v)) continue;
          pool.push({ s, q7, v });
        }
        pool.sort((a, b) => b.q7 - a.q7);
        const top = pool.slice(rankLo, rankHi);
        const nextTr = [];
        if (top.length >= 10) {
          top.sort((a, b) => a.v - b.v);
          const k = Math.max(2, Math.floor(top.length * qFrac));
          let shorts = top.slice(0, k);
          if (skipNegFShort !== null) shorts = top.filter(x => { let f3 = 0; for (let d = sigI - 2; d <= sigI; d++) if (d >= 0) f3 += x.s.fund[d] || 0; return f3 > skipNegFShort; }).slice(0, k);
          const longs = top.slice(top.length - k);
          if (legMode === 'LS' || legMode === 'SHORT') {
            const w = -(legMode === 'LS' ? 0.5 : 1.0) / shorts.length / holdD;
            for (const x of shorts) { nextTr.push({ sym: x.s.sym, w, entry: x.s.pc[i], closed: false }); if (i >= startDayI && i % 7 === 0) advLegs.push(x.s.pqv[i]); }
          }
          if (legMode === 'LS' || legMode === 'LONG') {
            const w = (legMode === 'LS' ? 0.5 : 1.0) / longs.length / holdD;
            for (const x of longs) { nextTr.push({ sym: x.s.sym, w, entry: x.s.pc[i], closed: false }); if (i >= startDayI && i % 7 === 0) advLegs.push(x.s.pqv[i]); }
          }
        }
        tranches[slot] = nextTr;
      }
      let scale = 1;
      if (vtPct !== null && eqHist.length >= 20) {
        const rv = std(eqHist.slice(-30)) * Math.sqrt(365) * 100;
        if (rv > 0) scale = Math.min(1, vtPct / rv);
      }
      const newW = new Map();
      for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w * scale);
      let fee = 0;
      for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      eqHist.push(rawDay);
      dailyR[i] = rawDay * scale - fee;
      if (i >= startDayI) {
        const y = days[i].slice(0, 4);
        yrP[y] = (yrP[y] || 0) + dpDay * scale;
        yrF[y] = (yrF[y] || 0) + dfDay * scale;
      }
    }
    const r = rep(label, Array.from(dailyR).slice(startDayI, endDayI), days.slice(startDayI, endDayI), quiet);
    advLegs.sort((a, b) => a - b);
    const p10Adv = advLegs.length ? advLegs[Math.floor(advLegs.length * 0.1)] : 0;
    return { ...r, coinPnL, yrP, yrF, slHits, liqs, p10Adv };
  }

  console.log('\n=== PART 1: ZERO-SURVIVORSHIP 696-SYMBOL PERP_CVD VERIFICATION ===');
  const p21 = runCS('PCVD_21 Top50 7T (14bp)', (s, i) => rollCVD(s, i, 21));
  const p21PO = runCS('PCVD_21 PRICE-ONLY (0% fund!)', (s, i) => rollCVD(s, i, 21), { useFund: false });
  runCS('PCVD_21 lag+1d', (s, i) => rollCVD(s, i, 21), { lag: 1 });
  runCS('PCVD_21 lag+2d', (s, i) => rollCVD(s, i, 21), { lag: 2 });
  runCS('PCVD_21 lag+3d', (s, i) => rollCVD(s, i, 21), { lag: 3 });
  runCS('PCVD_21 lag+7d', (s, i) => rollCVD(s, i, 21), { lag: 7 });
  runCS('PCVD_21 NO-SL (liq100)', (s, i) => rollCVD(s, i, 21), { slPct: null });
  runCS('PCVD_21 LONG-ONLY', (s, i) => rollCVD(s, i, 21), { legMode: 'LONG' });
  runCS('PCVD_21 SHORT-ONLY', (s, i) => rollCVD(s, i, 21), { legMode: 'SHORT' });
  runCS('PCVD_21 eq-day meanCVD', (s, i) => rollAvgCVD(s, i, 21));
  runCS('PCVD_21 SKIP_NEGF_S (<-0.5%)', (s, i) => rollCVD(s, i, 21), { skipNegFShort: -0.005 });
  const p21VT = runCS('PCVD_21 VT=25% (<=1x)', (s, i) => rollCVD(s, i, 21), { vtPct: 25 });
  const p21VT30 = runCS('PCVD_21 VT=30% (<=1x)', (s, i) => rollCVD(s, i, 21), { vtPct: 30 });
  runCS('PCVD_21 30bp RT', (s, i) => rollCVD(s, i, 21), { oneWayFee: 0.0015 });
  runCS('PCVD_21 50bp RT', (s, i) => rollCVD(s, i, 21), { oneWayFee: 0.0025 });
  runCS('PCVD_21 100bp RT', (s, i) => rollCVD(s, i, 21), { oneWayFee: 0.0050 });
  runCS('PCVD_21 150bp RT', (s, i) => rollCVD(s, i, 21), { oneWayFee: 0.0075 });
  runCS('PCVD_21 SL+60% gap+30%!', (s, i) => rollCVD(s, i, 21), { gap: 0.30 });
  console.log('  Yearly Price vs Funding (PCVD_21):', ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:P=${((p21.yrP[y]||0)*100).toFixed(0)}%/F=${((p21.yrF[y]||0)*100).toFixed(0)}%`).join(' | '));
  console.log(`  P10 24h ADV per leg: $${(p21.p10Adv/1e6).toFixed(1)}M -> 1% ADV cap @ 5%/leg = $${(p21.p10Adv*0.01/0.05/1e6).toFixed(1)}M`);

  const topC = [...p21.coinPnL.entries()].sort((a, b) => b[1] - a[1]);
  console.log('  Top 10 coins:', topC.slice(0, 10).map(([k, v]) => `${k}:${(v*100).toFixed(1)}%`).join(' '));
  console.log('  Bot 5 coins:', topC.slice(-5).map(([k, v]) => `${k}:${(v*100).toFixed(1)}%`).join(' '));
  runCS('PCVD_21 ex-TOP-5 coins', (s, i) => rollCVD(s, i, 21), { exclude: new Set(topC.slice(0, 5).map(x => x[0])) });
  runCS('PCVD_21 ex-TOP-10 coins', (s, i) => rollCVD(s, i, 21), { exclude: new Set(topC.slice(0, 10).map(x => x[0])) });

  console.log('\n=== PART 2: RANK-BAND & TOP-N PLATEAU (ZERO SURVIVORSHIP!) ===');
  runCS('RANK 1-20 (MEGA, 10bp RT)', (s, i) => rollCVD(s, i, 21), { rankLo: 0, rankHi: 20, oneWayFee: 0.0005 });
  runCS('RANK 21-50 (MID, 16bp RT)', (s, i) => rollCVD(s, i, 21), { rankLo: 20, rankHi: 50, oneWayFee: 0.0008 });
  runCS('RANK 51-100 (LOW, 24bp RT)', (s, i) => rollCVD(s, i, 21), { rankLo: 50, rankHi: 100, oneWayFee: 0.0012, minQv: 5_000_000 });
  runCS('RANK 101-200 (MICRO, 40bp RT)', (s, i) => rollCVD(s, i, 21), { rankLo: 100, rankHi: 200, oneWayFee: 0.0020, minQv: 1_000_000 });
  for (const n of [20, 30, 50, 75, 100]) runCS(`PCVD_21 Top-${n} (14bp RT)`, (s, i) => rollCVD(s, i, 21), { rankLo: 0, rankHi: n, minQv: n > 50 ? 5_000_000 : 15_000_000 });
  for (const lb of [3, 7, 14, 21, 28, 42]) runCS(`PCVD lb=${String(lb).padStart(2)}d Top50 (7T)`, (s, i) => rollCVD(s, i, lb));
  const pMulti = runCS('PCVD_MULTI (7/14/21/28d) Top50', (s, i) => {
    const a = rollCVD(s, i, 7), b = rollCVD(s, i, 14), c = rollCVD(s, i, 21), d = rollCVD(s, i, 28);
    const vs = [a, b, c, d].filter(x => x != null); return vs.length >= 3 ? mean(vs) : null;
  });

  // Check pure orthogonal combo: z-independent residual PERP_CVD + RM50_7T!
  const rm50 = runCS('CONTROL: RM50_7T (696 syms)', (s, i) => resMom(s, i, 21, 2));
  const rm50NFVT = runCS('CONTROL: RM50_NONF_VT30', (s, i) => resMom(s, i, 21, 2), { skipNegFShort: -0.005, vtPct: 30 });
  runCS('CONTROL: RET_21d (696 syms)', (s, i) => rollRet(s, i, 21));
  // Combine rank-z(PCVD) + rank-z(RM50)
  const pRMCombo = runCS('PCVD_21+RM50 (0.5/0.5 z-blend)', (s, i) => {
    const c = rollCVD(s, i, 21), r = resMom(s, i, 21, 2);
    return (c != null && r != null) ? (c / 0.03) + (r / 0.35) : null; // scale ~1 std each
  });
  // PURE ORTHOGONAL PCVD: Top50 where we exclude extreme ret21? NO, simple residual check: PCVD - 0.1*ret21!
  runCS('PCVD_21_ORTHO (CVD - 0.05*r21)', (s, i) => {
    const c = rollCVD(s, i, 21), r = rollRet(s, i, 21);
    return (c != null && r != null) ? c - 0.05 * Math.max(-1, Math.min(2, r)) : null;
  });

  console.log('\n=== PART 3: BLIND EXPANDING WALK-FORWARD (2023-2026) & 20% API-DROP STRESS ===');
  const grid = [[30,14],[30,21],[50,7],[50,14],[50,21],[50,28],[75,21]];
  const wfR = []; const wfD = [];
  for (const yr of [2023, 2024, 2025, 2026]) {
    const trainEnd = dayIdx.get(`${yr}-01-01`);
    const testEnd = yr === 2026 ? D : dayIdx.get(`${yr + 1}-01-01`);
    let best = null, bestSR = -99;
    for (const [n, lb] of grid) {
      const r = runCS('', (s, i) => rollCVD(s, i, lb), { rankLo: 0, rankHi: n, quiet: true, startDayI: s0, endDayI: trainEnd });
      if (r.sr > bestSR) { bestSR = r.sr; best = [n, lb]; }
    }
    const oos = runCS(`BLIND ${yr} (picked N${best[0]}_L${best[1]})`, (s, i) => rollCVD(s, i, best[1]), { rankLo: 0, rankHi: best[0], startDayI: trainEnd, endDayI: testEnd });
    wfR.push(...oos.arr); wfD.push(...days.slice(trainEnd, testEnd));
  }
  rep('STITCHED 4Y BLIND WF (PCVD)', wfR, wfD);
  const dropSRs = [];
  for (let d = 0; d < 20; d++) dropSRs.push(runCS('', (s, i) => rollCVD(s, i, 21), { dropProb: 0.2, seed: 100 + d, quiet: true }).sr);
  dropSRs.sort((a, b) => a - b);
  console.log(`  20% Random API-Drops (20 draws): SR P10=${dropSRs[2].toFixed(2)} Med=${dropSRs[10].toFixed(2)} P90=${dropSRs[18].toFixed(2)}`);

  console.log('\n=== PART 4: GRAND ZERO-SURVIVORSHIP PORTFOLIO SHOWDOWN (<= 1.0x EQ BUDGET, M=920!) ===');
  // Reconstruct exact C3 (0.5x reserve) & T1_SPOT (20bp RT) on our 697-symbol 1h archive!
  const c3Map = new Map();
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
  for (const [s, m] of symMaps.entries()) {
    if (s === 'BTCUSDT') { symMaps.delete(s); continue; }
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s);
    if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySymF.get(s) || new Map() });
  }
  let lock = -1;
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx - 24][4]) / s.bars[idx - 24][4]) * 100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4] > s.bars[idx][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
    for (const c of cand) {
      const leg = md => {
        let e = c.idx + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.idx + 1; w <= Math.min(c.s.bars.length - 2, c.idx + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; e = fd; }
        if (e >= c.s.bars.length || !(c.s.bars[e][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, e + 95);
        let f = 0; for (let j = e; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[e][1]) / c.s.bars[e][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    c3Map.set(dayKey(ts), w * legs.reduce((a, x) => a + x, 0) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3Arr = dsOut.map(d => c3Map.get(d) || 0);
  // T1_SPOT (20bp RT)
  const l10D = L10.map(sym => panel.find(x => x.sym === sym)).filter(Boolean);
  const t1Full = new Float64Array(D), prevT1 = new Float64Array(l10D.length);
  for (let i = 55; i < D; i++) {
    let g = 0, f = 0;
    for (let j = 0; j < l10D.length; j++) {
      const s = l10D[j]; let w = 0;
      if (s.pc[i - 1] > 0) {
        let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (s.pc[k] > 0) { sm += s.pc[k]; ok++; }
        const rs = []; for (let k = i - 20; k < i; k++) if (s.pc[k] > 0 && s.pc[k-1] > 0) rs.push(s.pc[k]/s.pc[k-1] - 1);
        const rv = std(rs) * Math.sqrt(365) * 100;
        if (ok === 50 && s.pc[i - 1] > sm / 50 && rv > 0) w = (1 / l10D.length) * Math.min(1, 25 / rv);
      }
      f += Math.abs(w - prevT1[j]) * 0.001;
      if (s.pc[i] > 0 && s.pc[i - 1] > 0) g += w * (s.pc[i] / s.pc[i - 1] - 1);
      prevT1[j] = w;
    }
    t1Full[i] = g - f;
  }
  const t1Arr = Array.from(t1Full).slice(s0);

  console.log('\n  PAIRWISE CORRELATIONS (2021-04..2026-11):');
  console.log(`    ρ(C3, PCVD_21)=${pearson(c3Arr, p21.arr).toFixed(3)} | ρ(T1, PCVD_21)=${pearson(t1Arr, p21.arr).toFixed(3)} | ρ(RM50, PCVD_21)=${pearson(rm50.arr, p21.arr).toFixed(3)} | ρ(C3, RM50)=${pearson(c3Arr, rm50.arr).toFixed(3)}`);

  const blend = (arrs, ws) => arrs[0].map((_, i) => ws.reduce((s, w, k) => s + w * arrs[k][i], 0));
  rep('BENCH: C3 alone (0.5x res)', c3Arr, dsOut);
  rep('BENCH: T1_SPOT alone', t1Arr, dsOut);
  const triOld = rep('TRI_OLD (C3+T1+RM50_7T)', blend([c3Arr, t1Arr, rm50.arr], [1/3,1/3,1/3]), dsOut);
  const triNew = rep('TRI_NEW (C3+T1+PCVD_21)', blend([c3Arr, t1Arr, p21.arr], [1/3,1/3,1/3]), dsOut);
  const quadZ  = rep('QUAD_ZERO (C3+T1+RM50+PCVD21)', blend([c3Arr, t1Arr, rm50.arr, p21.arr], [0.25,0.25,0.25,0.25]), dsOut);
  const quadP  = rep('QUAD_PLUS (+NF_VT30 & PMULT)', blend([c3Arr, t1Arr, rm50NFVT.arr, pMulti.arr], [0.25,0.25,0.25,0.25]), dsOut);
  const quadVT = rep('QUAD_VT (C3+T1+RM50NF+PCVDVT)', blend([c3Arr, t1Arr, rm50NFVT.arr, p21VT.arr], [0.25,0.25,0.25,0.25]), dsOut);
  const quadPO = rep('QUAD_ZERO (PCVD PRICE-ONLY!)', blend([c3Arr, t1Arr, rm50.arr, p21PO.arr], [0.25,0.25,0.25,0.25]), dsOut);
  const b5050  = rep('2-SLEEVE: 50% C3 + 50% PCVD21', blend([c3Arr, p21.arr], [0.5, 0.5]), dsOut);

  console.log('\n  10,000-ITER BLOCK BOOTSTRAP (block=7d, <=1.0x eq budget):');
  for (const [nm, o] of [['TRI_OLD', triOld], ['TRI_NEW', triNew], ['QUAD_ZERO', quadZ], ['QUAD_PLUS', quadP], ['QUAD_ZERO_PO', quadPO], ['PCVD_21_ALONE', p21]]) {
    const b = bootstrap(o.arr);
    console.log(`    ${nm.padEnd(14)} P(Loss)=${b.pLoss.toFixed(2)}% | P(DD>=30%)=${b.pDD30.toFixed(2)}% | P(DD>=50%)=${b.pDD50.toFixed(2)}% | DD Med=${b.ddMed.toFixed(1)}% P95=${b.ddP95.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)} Med=${b.srMed.toFixed(2)}`);
  }
  console.log('=== FRONTIER F5B COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
