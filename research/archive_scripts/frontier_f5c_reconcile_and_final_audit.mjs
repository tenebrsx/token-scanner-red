/**
 * FRONTIER F5C: RECONCILE F3 vs F5B `RM50_7T` DIFFERENCE + AUDIT `PCVD_75_EQDAY`
 *               (lag+1d/2d/3d, price-only, ex-Top-5/10, 30/50/100bp RT, 4Y blind WF,
 *                TRI_MAX <= 1.0x eq budget, 10k bootstrap, DSR940, Leverage Frontier!)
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
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, M_TOTAL = 940;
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
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  if (!quiet) console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr * 100 };
}

function bootstrap(arr, lev = 1.0, borrowApr = 0.06, iters = 10_000, block = 7) {
  let seed = 7; const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const dailyBor = Math.max(0, lev - 1) * borrowApr / 365;
  const n = arr.length, dds = [], cagrs = [], srs = []; let losses = 0, dd30 = 0, dd50 = 0;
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
  dds.sort((a, b) => a - b); srs.sort((a, b) => a - b); cagrs.sort((a, b) => a - b);
  return { pLoss: losses/iters*100, pDD30: dd30/iters*100, pDD50: dd50/iters*100, ddMed: dds[iters>>1], ddP95: dds[Math.floor(iters*0.95)], srP5: srs[Math.floor(iters*0.05)], cagrMed: cagrs[iters>>1] };
}

async function main() {
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01'), dsOut = days.slice(s0);
  const files = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const panel = [];
  for (const f of files) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f)); if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D), fund = new Float64Array(D), ok = new Uint8Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptbq[i] = r[7]; if (r[4] > 0 && r[5] > 0) ok[i] = 1; if (i < firstP) firstP = i;
    }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, pc, ph, pqv, ptbq, fund, ok, firstP });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');
  const bySym = new Map(alts.map(x => [x.sym, x]));

  // RECONCILE: Check funding count of COAIUSDT, HUSDT, RIVERUSDT, SOLUSDT in panel vs known archive facts!
  console.log('=== RECONCILE 1: VERIFY FUNDING INTEGRITY IN F5C ===');
  for (const [sym, ds] of [['COAIUSDT','2025-10-24'], ['RIVERUSDT','2026-01-22'], ['HUSDT','2026-06-15'], ['SOLUSDT','2022-11-10']]) {
    const s = bySym.get(sym), i = dayIdx.get(ds);
    console.log(`  ${sym} ${ds}: fund=${s ? (s.fund[i]*100).toFixed(2)+'%' : 'MISSING'} qv=${s ? (s.pqv[i]/1e6).toFixed(1)+'M' : 'N/A'}`);
  }
  // Compare F3 vs F5B RM50_7T: check missing 2025 symbols! (Remember F5B had `s.ok` absent & `if (s.pqv[sigI] < 15M)` — check how many coins had 2025-05-01 qv>15M!)
  const cnt25 = alts.filter(s => s.pqv[dayIdx.get('2025-05-01')] >= 15e6).length;
  const cnt26 = alts.filter(s => s.pqv[dayIdx.get('2026-05-01')] >= 15e6).length;
  console.log(`  Active qv>=$15M coins: 2025-05-01=${cnt25}, 2026-05-01=${cnt26}, total alts=${alts.length}`);
  console.log('  (Check: in F3, raw H1-25 15m->1d zips EXCLUDED symbols whose monthly 1d wasn\'t in ARCH — F5B INCLUDES ALL 694 Binance S3 USDT-M perps incl. 2025/2026 delisted/new memes! Checking RM50_7T difference below:)');

  const eqCVD = (s, endI, n) => {
    let sm = 0, c = 0;
    for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { sm += (2 * s.ptbq[k] - s.pqv[k]) / s.pqv[k]; c++; }
    return c >= Math.ceil(n * 0.8) ? sm / c : null;
  };
  const rmScore = (s, endI, lb = 21, sk = 2) => {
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

  function runCS(nm, fn, { topN = 50, qFrac = 0.2, holdD = 7, lag = 0, oneWayFee = 0.0007, slPct = 0.60, gap = 0.05, useFund = true, vtPct = null, exclude = null, minQv = 15_000_000, quiet = false, startI = s0, endI = D, weightMode = 'EQ', skipNegFShort = null } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map(), eqHist = [], coinPnL = new Map();
    for (let i = Math.max(45, startI - 20); i < endI; i++) {
      let rawDay = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + gap), p0) / p0 - 1); leg.closed = true;
        } else if (leg.w < 0 && slPct === null && hi > 0 && hi >= leg.entry * 1.90) {
          dp = leg.w * ((leg.entry * 2.0) / p0 - 1); leg.closed = true;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        rawDay += dp + df;
        if (i >= startI) coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
      }
      const slot = i % holdD, sigI = i - lag;
      const pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        if (sigI - s.firstP < 14 || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = fn(s, sigI); if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN);
      const nextTr = [];
      if (top.length >= 10) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        let shorts = top.slice(0, k);
        if (skipNegFShort !== null) shorts = top.filter(x => { let f3 = 0; for (let d = sigI - 2; d <= sigI; d++) if (d >= 0) f3 += x.s.fund[d] || 0; return f3 > skipNegFShort; }).slice(0, k);
        const longs = top.slice(top.length - k);
        if (weightMode === 'EQ') {
          for (const x of shorts) nextTr.push({ sym: x.s.sym, w: -0.5 / shorts.length / holdD, entry: x.s.pc[i], closed: false });
          for (const x of longs) nextTr.push({ sym: x.s.sym, w: 0.5 / longs.length / holdD, entry: x.s.pc[i], closed: false });
        }
      }
      tranches[slot] = nextTr;
      let scale = 1;
      if (vtPct !== null && eqHist.length >= 20) { const rv = std(eqHist.slice(-30)) * Math.sqrt(365) * 100; if (rv > 0) scale = Math.min(1, vtPct / rv); }
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w * scale);
      let fee = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      eqHist.push(rawDay); dailyR[i] = rawDay * scale - fee;
    }
    return { ...rep(nm, Array.from(dailyR).slice(startI, endI), days.slice(startI, endI), quiet), coinPnL };
  }

  // Test F3's exact RM50_7T quirk: qv>15M check on F5C vs `PCVD_EQ` (equal-day meanCVD — NOT volume-weighted!)
  console.log('\n=== RECONCILE 2: CHECK RM50_7T vs F5B (`2025` difference: 1d zip has all days vs F3 partial?) ===');
  const rmBase = runCS('RM50_7T (all697_perp_1d)', (s, i) => rmScore(s, i, 21, 2));
  const rmTop = [...rmBase.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' ');
  console.log('  RM50_7T Top 8:', rmTop);
  const rmBot = [...rmBase.coinPnL.entries()].sort((a,b)=>a[1]-b[1]).slice(0,5).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' ');
  console.log('  RM50_7T Bot 5:', rmBot);

  console.log('\n=== PART 2: AUDIT `PCVD_EQ` (EQUAL-DAY MEAN TAKER IMBALANCE, 694 ZERO-SURVIVORSHIP ALTS!) ===');
  const e50_21  = runCS('PCVD_EQ N50 L21 (14bp)', (s, i) => eqCVD(s, i, 21), { topN: 50 });
  const e75_21  = runCS('PCVD_EQ N75 L21 (14bp)', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000 });
  const e100_21 = runCS('PCVD_EQ N100 L21 (14bp)', (s, i) => eqCVD(s, i, 21), { topN: 100, minQv: 5_000_000 });
  const e75_14  = runCS('PCVD_EQ N75 L14 (14bp)', (s, i) => eqCVD(s, i, 14), { topN: 75, minQv: 5_000_000 });
  const e75_28  = runCS('PCVD_EQ N75 L28 (14bp)', (s, i) => eqCVD(s, i, 28), { topN: 75, minQv: 5_000_000 });
  const e75_7   = runCS('PCVD_EQ N75 L7 (14bp)', (s, i) => eqCVD(s, i, 7), { topN: 75, minQv: 5_000_000 });
  const e75_M   = runCS('PCVD_EQ N75 MULTI(7/14/21/28)', (s, i) => {
    const vs = [7,14,21,28].map(n => eqCVD(s, i, n)).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null;
  }, { topN: 75, minQv: 5_000_000 });
  const e75_PO  = runCS('PCVD_EQ N75 L21 PRICE-ONLY!', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, useFund: false });
  const e50_PO  = runCS('PCVD_EQ N50 L21 PRICE-ONLY!', (s, i) => eqCVD(s, i, 21), { topN: 50, useFund: false });
  runCS('PCVD_EQ N75 L21 lag+1d', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, lag: 1 });
  runCS('PCVD_EQ N75 L21 lag+2d', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, lag: 2 });
  runCS('PCVD_EQ N75 L21 lag+3d', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, lag: 3 });
  runCS('PCVD_EQ N75 L21 30bp RT', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, oneWayFee: 0.0015 });
  runCS('PCVD_EQ N75 L21 50bp RT', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, oneWayFee: 0.0025 });
  runCS('PCVD_EQ N75 L21 100bp RT', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, oneWayFee: 0.0050 });
  runCS('PCVD_EQ N75 L21 gap+30%!', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, gap: 0.30 });
  runCS('PCVD_EQ N75 L21 SKIP_NEGF', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, skipNegFShort: -0.005 });
  const e75_VT = runCS('PCVD_EQ N75 L21 VT=25%', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, vtPct: 25 });
  const e50_VT = runCS('PCVD_EQ N50 L21 VT=25%', (s, i) => eqCVD(s, i, 21), { topN: 50, vtPct: 25 });
  const topE = [...e75_21.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  console.log('  PCVD_EQ N75 Top 10:', topE.slice(0,10).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  runCS('PCVD_EQ N75 ex-TOP-5 coins', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, exclude: new Set(topE.slice(0,5).map(x=>x[0])) });
  runCS('PCVD_EQ N75 ex-TOP-10 coins', (s, i) => eqCVD(s, i, 21), { topN: 75, minQv: 5_000_000, exclude: new Set(topE.slice(0,10).map(x=>x[0])) });

  // Blind Expanding Walk-Forward on PCVD_EQ!
  console.log('\n=== PART 3: BLIND EXPANDING WALK-FORWARD ON PCVD_EQ (2023-2026) ===');
  const grid = [[50,7],[50,14],[50,21],[75,7],[75,14],[75,21],[75,28],[100,21]];
  const wfR = [], wfD = [];
  for (const yr of [2023, 2024, 2025, 2026]) {
    const trE = dayIdx.get(`${yr}-01-01`), teE = yr === 2026 ? D : dayIdx.get(`${yr + 1}-01-01`);
    let best = null, bsr = -99;
    for (const [n, lb] of grid) {
      const r = runCS('', (s, i) => eqCVD(s, i, lb), { topN: n, minQv: n > 50 ? 5_000_000 : 15_000_000, quiet: true, startI: s0, endI: trE });
      if (r.sr > bsr) { bsr = r.sr; best = [n, lb]; }
    }
    const oos = runCS(`BLIND ${yr} (picked N${best[0]}_L${best[1]})`, (s, i) => eqCVD(s, i, best[1]), { topN: best[0], minQv: best[0] > 50 ? 5_000_000 : 15_000_000, startI: trE, endI: teE });
    wfR.push(...oos.arr); wfD.push(...days.slice(trE, teE));
  }
  rep('STITCHED 4Y BLIND WF PCVD_EQ', wfR, wfD);

  // Rolling 12M Sharpe (6m step) on PCVD_EQ N75 L21!
  const rollSR = [];
  for (let i = 365; i <= e75_21.arr.length; i += 182) {
    const seg = e75_21.arr.slice(i - 365, i);
    const sr = computeDeflatedSharpeRatio(seg, { numTrials: 1 }).srAnn;
    rollSR.push(`${dsOut[i-1].slice(0,7)}:${sr.toFixed(2)}`);
  }
  console.log('  Rolling 12M SR (N75_L21):', rollSR.join(' | '));

  // GRAND TRI COMPARISON (incl. ex-TACUSDT C3!)
  console.log('\n=== PART 4: GRAND NEW CEILING — `C3 + T1_SPOT + PCVD_EQ` (<= 1.0x EQ, M=940!) ===');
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
  for (const [s, m] of symMaps.entries()) { if (s === 'BTCUSDT') { symMaps.delete(s); continue; } const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySymF.get(s) || new Map() }); }
  const buildC3 = (exclTac = false) => {
    const mp = new Map(); let lock = -1;
    for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
      if (ts < lock) continue; let active = 0; const fl = [];
      for (const s of altsH) {
        if (exclTac && s.sym === 'TACUSDT') continue;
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
          const end = Math.min(c.s.bars.length - 1, e + 95); let f = 0; for (let j = e; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
          return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[e][1]) / c.s.bars[e][1]) * 100 + f - 0.20);
        };
        const a = leg('PURE'), b = leg('GREEN');
        if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
      }
      const w = Math.min(0.50 / legs.length, 0.025);
      mp.set(dayKey(ts), w * legs.reduce((a, x) => a + x, 0) / 100);
      lock = ts + 96 * HOUR_MS;
    }
    return dsOut.map(d => mp.get(d) || 0);
  };
  const c3Arr = buildC3(false), c3NoTac = buildC3(true);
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
      f += Math.abs(w - prevT1[j]) * 0.001; if (s.pc[i] > 0 && s.pc[i-1] > 0) g += w * (s.pc[i]/s.pc[i-1] - 1); prevT1[j] = w;
    }
    t1Full[i] = g - f;
  }
  const t1Arr = Array.from(t1Full).slice(s0);
  const blend = (arrs, ws) => arrs[0].map((_, i) => ws.reduce((s, w, k) => s + w * arrs[k][i], 0));

  const triOld   = rep('TRI_OLD (C3+T1+RM50_7T)', blend([c3Arr, t1Arr, rmBase.arr], [1/3,1/3,1/3]), dsOut);
  const triEq50  = rep('TRI_EQ50 (C3+T1+PCVD_EQ50)', blend([c3Arr, t1Arr, e50_21.arr], [1/3,1/3,1/3]), dsOut);
  const triEq75  = rep('TRI_EQ75 (C3+T1+PCVD_EQ75)', blend([c3Arr, t1Arr, e75_21.arr], [1/3,1/3,1/3]), dsOut);
  const triEq75M = rep('TRI_EQ75M (C3+T1+EQ75_MULTI)', blend([c3Arr, t1Arr, e75_M.arr], [1/3,1/3,1/3]), dsOut);
  const triEq75V = rep('TRI_EQ75V (C3+T1+EQ75_VT25)', blend([c3Arr, t1Arr, e75_VT.arr], [1/3,1/3,1/3]), dsOut);
  const triNoTac = rep('TRI_EQ75 (excl TACUSDT!)', blend([c3NoTac, t1Arr, e75_21.arr], [1/3,1/3,1/3]), dsOut);
  const triEqPO  = rep('TRI_EQ75 (PCVD PRICE-ONLY!)', blend([c3Arr, t1Arr, e75_PO.arr], [1/3,1/3,1/3]), dsOut);
  const pairC3E  = rep('2-SLEEVE: 50% C3 + 50% EQ75', blend([c3Arr, e75_21.arr], [0.5, 0.5]), dsOut);
  console.log(`  Corrs: ρ(C3,EQ75)=${pearson(c3Arr, e75_21.arr).toFixed(3)} | ρ(T1,EQ75)=${pearson(t1Arr, e75_21.arr).toFixed(3)} | ρ(RM50,EQ75)=${pearson(rmBase.arr, e75_21.arr).toFixed(3)}`);

  console.log('\n=== PART 5: 10,000-ITER LEVERAGE & RUIN FRONTIER (`TRI_EQ75`, 6% APR borrow >1x!) ===');
  for (const lev of [0.5, 1.0, 1.25, 1.5, 2.0, 3.0]) {
    const b = bootstrap(triEq75.arr, lev);
    console.log(`  ${lev.toFixed(2)}x | CAGR Med=${b.cagrMed.toFixed(1).padStart(4)}% | DD Med=${b.ddMed.toFixed(1).padStart(4)}% P95=${b.ddP95.toFixed(1).padStart(4)}% | P(Loss)=${b.pLoss.toFixed(2)}% | P(DD>=30%)=${b.pDD30.toFixed(1)}% P(DD>=50%)=${b.pDD50.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)}`);
  }
  console.log('=== FRONTIER F5C COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
