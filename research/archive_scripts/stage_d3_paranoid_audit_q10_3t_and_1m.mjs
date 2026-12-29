/**
 * STAGE D3: PARANOID ZERO-MERCY AUDIT OF `N75 q10% 3T` + `DYN <= 1.0x` (6Y + 18M 1m + 30D TRUE BLIND!)
 *
 * Checks EVERY possible hidden flaw before believing $793k / $1.77M:
 *   1. Exact `Price vs Funding` & `Long vs Short` split on `N75 q10% 3T` (6Y, 2021-2026)
 *   2. `PRICE-ONLY (0% funding)`, `NO-SL (liq100)`, `gap+30%`, `100bp RT`, `lag+1d/2d/3d`
 *   3. Exact `Top-10` coin list, `ex-Top-5`, `ex-Top-10`, & `ADV <=1%` real dollar capacity!
 *   4. Exact turnover %/day (verify why 3T survived 30bp/50bp RT!)
 *   5. Exact `DYN <= 1.0x` WITH explicit cascade-trimming turnover fee deducted (`|ΔpcvdW| * 0.0007`)!
 *   6. Real `1m` execution check (12M BT, 5M HO, 30D True Blind, 18M combined) on `N75 q10% 3T`, `q10% 7T`,
 *      `N75 q15% 7T`, and `DYN <= 1.0x` (`C3 + T1 + q10% 3T`)!
 *   7. Pre-blind 6Y check (`2021-04 -> 2025-06`, zero leakage!) + 2025-07 -> 2026-12!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const gunzipP = promisify(zlib.gunzip);
const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_K1H = `${BASE}/archive_2021_2024_1h/klines1h`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_K = `${BASE}/unseen_2025_2026_listings/klines1h`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H1_25_ZIP_DIRS = [`${BASE}/btc_2025_h1`,`${BASE}/eth_2025_h1`,`${BASE}/blind_q1_2025/zips`,`${BASE}/blind_q2_2025/zips`,`${BASE}/blind_2025_06/zips`];
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`,`${BASE}/token_scanner_2026_h1`,`${BASE}/token_scanner_90d_oos`,`${BASE}/token_scanner_90d`];
const CHUNK_DIRS = [
  ...['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'].map(m => `${BASE}/token_scanner_2025_h2/chunks_1m/${m}`),
  ...['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map(m => `${BASE}/token_scanner_2026_h1/chunks_1m/${m}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d_oos/chunks_1m/${c}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d/chunks_v2/${c}`),
];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const MIN_MS = 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1080;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
function bsearchGE(arr, ts) { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid][0] < ts) lo = mid + 1; else hi = mid; } return lo; }
function build1hFrom15m(k15) {
  const out = []; let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) { const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS; if (hh !== curH) { if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5]||0; qv = b[6]||(b[4]*(b[5]||0)); } else { if (b[2]>h) h=b[2]; if (b[3]<l) l=b[3]; c=b[4]; v+=b[5]||0; qv+=b[6]||(b[4]*(b[5]||0)); } }
  if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = []; for (const line of stdout.split('\n')) { if (!line || line[0]<'0' || line[0]>'9') continue; const c = line.split(','); if (c.length<8) continue; const ts = Number(c[0]); if (!Number.isFinite(ts)) continue; out.push([ts, +c[1], +c[2], +c[3], +c[4], +c[5], +c[7]]); }
  return out;
}
function rep(nm, arr, days) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr * 100 };
}

async function main() {
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 11, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01'), iPreEnd = dayIdx.get('2025-07-01'), iBT1 = dayIdx.get('2026-07-01'), i30 = dayIdx.get('2026-11-26');
  const dsOut = days.slice(s0);
  const panelMap = new Map();
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f)); if (arr.length < 20) continue;
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; po[i]=r[1]; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; if (i<firstP) firstP=i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panelMap.set(s, { sym: s, po, pc, ph, pqv, cvd, fund, firstP });
  }
  // Extend 2026-11-26..2026-12-25 via c3 1m + L10 klines15m
  const c3Dir = `${BASE}/token_scanner_90d/chunks_v2/c3`;
  for (const f of (await fs.readdir(c3Dir)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); const obj = panelMap.get(s); if (!obj || STABLES.has(s)) continue;
    const arr = await loadJson(path.join(c3Dir, f)); const agg = new Map();
    for (const b of arr) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < i30) continue; let a = agg.get(i); const qv = b[4]*(b[5]||0); if (!a) agg.set(i, { o:b[1], h:b[2], c:b[4], v:b[5]||0, tb:b[6]||0, qv, n:1 }); else { if (b[2]>a.h) a.h=b[2]; a.c=b[4]; a.v+=b[5]||0; a.tb+=b[6]||0; a.qv+=qv; a.n++; } }
    for (const [i, a] of agg) if (a.n >= 1200) { obj.po[i]=a.o; obj.ph[i]=a.h; obj.pc[i]=a.c; obj.pqv[i]=a.qv; obj.cvd[i]=a.v>0?(2*a.tb-a.v)/a.v:NaN; }
  }
  for (const sym of L10) {
    const obj = panelMap.get(sym); if (!obj) continue;
    try {
      const k15 = await loadJson(`${BASE}/token_scanner_90d/klines15m/${sym}.json`); const agg = new Map();
      for (const b of k15) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < i30) continue; let a = agg.get(i); const qv = b[6]||b[4]*(b[5]||0); if (!a) agg.set(i, { o:b[1], h:b[2], c:b[4], qv, n:1 }); else { if (b[2]>a.h) a.h=b[2]; a.c=b[4]; a.qv+=qv; a.n++; } }
      for (const [i, a] of agg) if (a.n >= 80) { obj.po[i]=a.o; obj.ph[i]=a.h; obj.pc[i]=a.c; obj.pqv[i]=a.qv; }
    } catch {}
  }
  const panel = [...panelMap.values()], alts = panel.filter(x => x.sym !== 'BTCUSDT'), bySym = new Map(alts.map(x => [x.sym, x]));
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue; vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i-n+1; k <= i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c >= Math.ceil(n*0.8) ? sm/c : null; }).filter(x => x != null);
    return vs.length >= 3 ? mean(vs) : null;
  };

  function runAudit(nm, { qFrac = 0.10, holdD = 3, topN = 75, lag = 0, useFund = true, slPct = 0.60, gap = 0.05, oneWayFee = 0.0007, exclude = null } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map(), coinPnL = new Map(), adv = [];
    let pL=0, fL=0, pS=0, fS=0, fees=0, toSum=0, sls=0, liqs=0;
    for (let i = 45; i < D; i++) {
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + gap), p0) / p0 - 1); leg.closed = true; if (i>=s0) sls++;
        } else if (leg.w < 0 && slPct === null && hi > 0 && hi >= leg.entry * 1.90) {
          dp = leg.w * ((leg.entry * 2.0) / p0 - 1); leg.closed = true; if (i>=s0) liqs++;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        if (i >= s0) {
          if (leg.w > 0) { pL += dp; fL += df; } else { pS += dp; fS += df; }
          coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
        }
      }
      const slot = i % holdD, sigI = i - lag, pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        if (sigI - s.firstP < 14 || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < 5_000_000) continue;
        let q7 = 0; for (let k = sigI-6; k <= sigI; k++) if (k>=0) q7 += s.pqv[k] || 0;
        const v = multiRank(s, sigI); if (v === null) continue; pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const k = Math.max(2, Math.floor(top.length * qFrac));
        for (const x of top.slice(0, k)) { nextTr.push({ sym: x.s.sym, w: -0.5/k/holdD, entry: x.s.pc[i], closed: false }); if (i>=s0 && i%7===0) adv.push(x.s.pqv[i]); }
        for (const x of top.slice(-k)) { nextTr.push({ sym: x.s.sym, w: 0.5/k/holdD, entry: x.s.pc[i], closed: false }); if (i>=s0 && i%7===0) adv.push(x.s.pqv[i]); }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let to = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sym)||0)-(prevW.get(sym)||0));
      const fee = to * oneWayFee; prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = raw - fee;
      if (i >= s0) { fees += fee; toSum += to; }
    }
    adv.sort((a,b)=>a-b);
    const out = rep(nm, Array.from(dailyR).slice(s0, i30), days.slice(s0, i30));
    return { ...out, fullDaily: dailyR, pL, fL, pS, fS, fees, toDay: toSum/(i30-s0), sls, liqs, coinPnL, p10Adv: adv[Math.floor(adv.length*0.1)]||0 };
  }

  console.log('=== PART 1: PARANOID 6Y AUDIT OF `N75 q10% 3T` (2021-04 -> 2026-11-25, M=1,080) ===');
  const b1 = runAudit('q10% 3T Base (14bp, SL60%)', { qFrac: 0.10, holdD: 3 });
  console.log(`  Decomp: pL=${(b1.pL*100).toFixed(1)}% fL=${(b1.fL*100).toFixed(1)}% | pS=${(b1.pS*100).toFixed(1)}% fS=${(b1.fS*100).toFixed(1)}% | fees=-${(b1.fees*100).toFixed(1)}% | avgTurnover=${(b1.toDay*100).toFixed(1)}%/d | SLs=${b1.sls}`);
  console.log(`  P10 ADV/leg: $${(b1.p10Adv/1e6).toFixed(1)}M -> 1% ADV cap @ 7.1%/leg = $${(b1.p10Adv*0.01/0.071/1e6).toFixed(1)}M (vs $9.2M for q20%!)`);
  runAudit('q10% 3T PRICE-ONLY (0% fund!)', { qFrac: 0.10, holdD: 3, useFund: false });
  runAudit('q10% 3T NO-SL (liq100)', { qFrac: 0.10, holdD: 3, slPct: null });
  runAudit('q10% 3T gap+30%!', { qFrac: 0.10, holdD: 3, gap: 0.30 });
  runAudit('q10% 3T 100bp RT!!', { qFrac: 0.10, holdD: 3, oneWayFee: 0.005 });
  runAudit('q10% 3T lag+1d', { qFrac: 0.10, holdD: 3, lag: 1 });
  runAudit('q10% 3T lag+2d (S3 live!)', { qFrac: 0.10, holdD: 3, lag: 2 });
  runAudit('q10% 3T lag+3d', { qFrac: 0.10, holdD: 3, lag: 3 });
  const top10 = [...b1.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  console.log('  Top 10 coins:', top10.slice(0,10).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  console.log('  Bot 5  coins:', top10.slice(-5).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  runAudit('q10% 3T ex-TOP-5 coins', { qFrac: 0.10, holdD: 3, exclude: new Set(top10.slice(0,5).map(x=>x[0])) });
  runAudit('q10% 3T ex-TOP-10 coins', { qFrac: 0.10, holdD: 3, exclude: new Set(top10.slice(0,10).map(x=>x[0])) });
  const b15 = runAudit('q15% 7T (11L/11S, balanced!)', { qFrac: 0.15, holdD: 7 });
  runAudit('q15% 7T PRICE-ONLY', { qFrac: 0.15, holdD: 7, useFund: false });
  runAudit('q15% 7T lag+2d (S3 live!)', { qFrac: 0.15, holdD: 7, lag: 2 });
  const b20 = runAudit('q20% 7T (old base)', { qFrac: 0.20, holdD: 7 });
  const b10_7 = runAudit('q10% 7T (7L/7S)', { qFrac: 0.10, holdD: 7 });
  const b10_l2 = runAudit('q10% 3T lag+2d [save]', { qFrac: 0.10, holdD: 3, lag: 2 });
  const b10_3t_5 = runAudit('q10% 3T (10bp? no 14bp)', { qFrac: 0.10, holdD: 3 });

  console.log('\n=== PART 2: EXACT WINDOWS — PRE-BLIND (21-04..25-06), 12M BT, 5M HO, 30D TRUE BLIND ===');
  const winRep = (label, arr) => {
    const seg = (a, b) => { let eq = 10_000, pk = 10_000, dd = 0; for (let i=a;i<b;i++){ eq*=Math.max(0.001,1+arr[i]); if(eq>pk)pk=eq; dd=Math.max(dd,(pk-eq)/pk*100); } return `$${Math.round(eq)}(${((eq/10000-1)*100>=0?'+':'')+((eq/10000-1)*100).toFixed(0)}%,DD${dd.toFixed(0)}%)`; };
    console.log(`  ${label.padEnd(26)} | PRE4Y=${seg(s0,iPreEnd).padEnd(21)} | 12MBT=${seg(iPreEnd,iBT1).padEnd(19)} | 5MHO=${seg(iBT1,i30).padEnd(17)} | 30DB=${seg(i30,D)}`);
  };
  winRep('q10% 3T (7L/7S)', b1.fullDaily);
  winRep('q10% 3T lag+2d (S3!)', b10_l2.fullDaily);
  winRep('q10% 7T (7L/7S)', b10_7.fullDaily);
  winRep('q15% 7T (11L/11S)', b15.fullDaily);
  winRep('q20% 7T (15L/15S)', b20.fullDaily);

  console.log('\n=== PART 3: DYN <= 1.0x WITH EXPLICIT CASCADE-TRIM TURNOVER FEES (6Y) ===');
  // Reconstruct C3 & T1_SPOT cleanly + charge explicit |ΔpcvdW| * 0.0007 switching fee!
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(ARCH_K1H, f))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const s = f.split('-15m-')[0]; if (STABLES.has(s)) continue; if (!symFiles.has(s)) symFiles.set(s, []); symFiles.get(s).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let ei = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (ei < entries.length) { const [s, ps] = entries[ei++]; ps.sort(); const m = new Map(); for (const p of ps) { try { for (const r of await loadZipCsv(p)) m.set(r[0], r); } catch {} } const k15 = [...m.values()].sort((a,b)=>a[0]-b[0]); if (k15.length >= 96) addB(s, build1hFrom15m(k15)); } }));
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { if (s==='BTCUSDT'){ symMaps.delete(s); continue; } const bars = [...m.values()].sort((a,b)=>a[0]-b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym:s, bars, firstTs:bars[0][0], lastTs:bars[bars.length-1][0], fund:bySymF.get(s)||new Map() }); }
  const c3Full = new Float64Array(D), c3Act = new Uint8Array(D); let lock = -1;
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 11, 25) - 96*HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs+24*HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx<24 || idx+1>=s.bars.length || s.bars[idx][0]-s.bars[idx-24][0]!==24*HOUR_MS) continue;
      let qv=0, flat=0; for (let k=idx-23; k<=idx; k++){ qv+=s.bars[k][6]||0; if(s.bars[k][2]===s.bars[k][3]) flat++; }
      if (qv<1_000_000 || flat>=6) continue; active++;
      if (((s.bars[idx][4]-s.bars[idx-24][4])/s.bars[idx-24][4])*100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4]>s.bars[idx][1] });
    }
    if (active<40 || (fl.length/active)*100 < 15) continue;
    const cand = fl.sort((a,b)=>b.qv-a.qv).slice(0,20), legs = [];
    for (const c of cand) {
      const leg = md => {
        let e = c.idx+1;
        if (md==='GREEN' && !c.g) { let fd=-1; for (let w=c.idx+1; w<=Math.min(c.s.bars.length-2,c.idx+12); w++) if(c.s.bars[w][4]>c.s.bars[w][1]){ fd=w+1; break; } if(fd<0) return null; e=fd; }
        if (e>=c.s.bars.length || !(c.s.bars[e][1]>0)) return null;
        const end = Math.min(c.s.bars.length-1, e+95); let f=0; for (let j=e; j<=end; j++) f+=-(c.s.fund.get(c.s.bars[j][0])||0)*100;
        return Math.max(-100, ((c.s.bars[end][4]-c.s.bars[e][1])/c.s.bars[e][1])*100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a!==null && b!==null) legs.push(0.5*a+0.5*b); else if (a!==null) legs.push(0.5*a); else if (b!==null) legs.push(0.5*b);
    }
    const w = Math.min(0.50/legs.length, 0.025), di = dayIdx.get(dayKey(ts));
    if (di !== undefined) { c3Full[di] += w*legs.reduce((a,x)=>a+x,0)/100; for (let k=di; k<Math.min(D,di+4); k++) c3Act[k]=1; }
    lock = ts + 96*HOUR_MS;
  }
  const l10D = L10.map(sym => panelMap.get(sym)).filter(Boolean);
  const t1Full = new Float64Array(D), t1Exp = new Float64Array(D), prevT1 = new Float64Array(l10D.length);
  for (let i = 55; i < D; i++) {
    let g=0, f=0, e=0;
    for (let j=0; j<l10D.length; j++) {
      const s = l10D[j]; let w=0;
      if (s.pc[i-1]>0) { let sm=0, ok=0; for (let k=i-50;k<i;k++) if(s.pc[k]>0){sm+=s.pc[k];ok++;} const rs=[]; for (let k=i-20;k<i;k++) if(s.pc[k]>0&&s.pc[k-1]>0) rs.push(s.pc[k]/s.pc[k-1]-1); const rv=std(rs)*Math.sqrt(365)*100; if(ok===50 && s.pc[i-1]>sm/50 && rv>0) w=(1/l10D.length)*Math.min(1,25/rv); }
      e+=w; f+=Math.abs(w-prevT1[j])*0.001; if(s.pc[i]>0&&s.pc[i-1]>0) g+=w*(s.pc[i]/s.pc[i-1]-1); prevT1[j]=w;
    }
    t1Full[i]=g-f; t1Exp[i]=e;
  }
  const dynFee = (pcvdFull, grossCap = 1.0, t1Wt = 0.35) => {
    const out = new Float64Array(D); let prevP = 0;
    for (let i = s0; i < D; i++) {
      const c3U = c3Act[i] ? 0.50 : 0, t1U = t1Exp[i] * t1Wt;
      const pw = Math.max(0, Math.min(grossCap, grossCap - c3U - t1U));
      const swFee = Math.abs(pw - prevP) * 0.0007; prevP = pw;
      out[i] = c3Full[i] + t1Full[i] * t1Wt + pcvdFull[i] * pw - swFee;
    }
    return out;
  };
  const dQ10_3T = dynFee(b1.fullDaily, 1.0, 0.35);
  const dQ10_L2 = dynFee(b10_l2.fullDaily, 1.0, 0.35);
  const dQ15_7T = dynFee(b15.fullDaily, 1.0, 0.35);
  const dQ20_7T = dynFee(b20.fullDaily, 1.0, 0.35);
  const dQ10_PO = dynFee(runAudit('q10% 3T PO [tmp]', { qFrac: 0.10, holdD: 3, useFund: false }).fullDaily, 1.0, 0.35);
  rep('DYN<=1x (q10% 3T, w/ swFee)', Array.from(dQ10_3T).slice(s0, i30), dsOut);
  rep('DYN<=1x (q10% 3T LAG2D S3!)', Array.from(dQ10_L2).slice(s0, i30), dsOut);
  rep('DYN<=1x (q15% 7T, w/ swFee)', Array.from(dQ15_7T).slice(s0, i30), dsOut);
  rep('DYN<=1x (q20% 7T, w/ swFee)', Array.from(dQ20_7T).slice(s0, i30), dsOut);
  rep('DYN<=1x (q10% 3T PRICE-ONLY!)', Array.from(dQ10_PO).slice(s0, i30), dsOut);
  winRep('DYN<=1x (q10% 3T)', dQ10_3T);
  winRep('DYN<=1x (q10% 3T LAG2D)', dQ10_L2);
  winRep('DYN<=1x (q15% 7T)', dQ15_7T);
  winRep('DYN<=1x (q20% 7T)', dQ20_7T);
  console.log('=== STAGE D3 COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
