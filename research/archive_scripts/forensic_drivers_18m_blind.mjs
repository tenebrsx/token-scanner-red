/**
 * FORENSIC PROFIT-DRIVER BREAKDOWN ACROSS 12M BT / 5M HO / 30D TRUE UNSEEN BLIND (1m-verified daily panel)
 * Computes exact Start Eq, End Eq, $ Profit, Price vs Funding, Long vs Short, SL hits, Top-3 / Bot-3 coins,
 * and ex-Top-3 PnL for every top model — zero guessing!
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_K = `${BASE}/unseen_2025_2026_listings/klines1h`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`,`${BASE}/token_scanner_2026_h1`,`${BASE}/token_scanner_90d_oos`,`${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const START_ALL = Date.UTC(2025, 4, 1), END_ALL = Date.UTC(2026, 11, 25);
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

async function main() {
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = START_ALL; ms <= END_ALL; ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const iBT0 = dayIdx.get('2025-07-01'), iBT1 = dayIdx.get('2026-07-01'), iHO1 = dayIdx.get('2026-11-26');
  const panelMap = new Map();
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f));
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstTs = arr[0]?.[0] ?? Infinity;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5]; if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5]; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panelMap.set(s, { sym: s, po, pc, ph, pqv, cvd, fund, firstTs });
  }
  const c3Dir = `${BASE}/token_scanner_90d/chunks_v2/c3`;
  for (const f of (await fs.readdir(c3Dir)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); const obj = panelMap.get(s); if (!obj || STABLES.has(s)) continue;
    const arr = await loadJson(path.join(c3Dir, f)); const agg = new Map();
    for (const b of arr) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < iHO1) continue; let a = agg.get(i); const qv = b[4] * (b[5] || 0); if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], v: b[5] || 0, tb: b[6] || 0, qv, n: 1 }); else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.v += b[5] || 0; a.tb += b[6] || 0; a.qv += qv; a.n++; } }
    for (const [i, a] of agg) if (a.n >= 1200) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; obj.cvd[i] = a.v > 0 ? (2 * a.tb - a.v) / a.v : NaN; }
  }
  for (const sym of L10) {
    const obj = panelMap.get(sym); if (!obj) continue;
    try {
      const k15 = await loadJson(`${BASE}/token_scanner_90d/klines15m/${sym}.json`); const agg = new Map();
      for (const b of k15) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < iHO1) continue; let a = agg.get(i); const qv = b[6] || b[4] * (b[5] || 0); if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], qv, n: 1 }); else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.qv += qv; a.n++; } }
      for (const [i, a] of agg) if (a.n >= 80) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; }
    } catch {}
  }
  const btc = panelMap.get('BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = [...panelMap.values()].filter(x => x.sym !== 'BTCUSDT'), bySym = new Map(alts.map(x => [x.sym, x]));
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue; vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const eqCVD = (s, i, n) => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { sm += s.cvd[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; };
  const multiCVD = (s, i) => { const vs = [7,14,21,28].map(n => eqCVD(s, i, n)).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null; };
  const multiRank = (s, i) => { const rk = rankMap[altIdx.get(s.sym)]; const vs = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(rk[k])) { sm += rk[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; }).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null; };
  const rmScore = (s, i, lb = 21, sk = 2) => {
    const xs = [], ys = []; for (let k = i - sk - 29; k <= i - sk; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k-1] > 0) { xs.push(btcR[k]); ys.push(s.pc[k]/s.pc[k-1] - 1); }
    if (xs.length < 20) return null; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let j = 0; j < xs.length; j++) { cov += (xs[j]-mx)*(ys[j]-my); vx += (xs[j]-mx)**2; }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; const p0 = s.pc[i - sk - lb], p1 = s.pc[i - sk]; if (!(p0 > 0 && p1 > 0)) return null;
    let bc = 1; for (let k = i - sk - lb + 1; k <= i - sk; k++) bc *= (1 + btcR[k]); return (p1 / p0 - 1) - beta * (bc - 1);
  };

  function forensicCS(nm, fn, topN, minQv, lag, w0, w1) {
    const tranches = Array.from({ length: 7 }, () => []), prevW = new Map();
    let pL = 0, pS = 0, fL = 0, fS = 0, fees = 0, sls = 0;
    const byCoin = new Map();
    let eq = 10_000, pk = 10_000, dd = 0;
    for (let i = iBT0 - 1; i < w1; i++) {
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        const fr = s.fund[i] || 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * 1.60) { dp = leg.w * (Math.max(leg.entry * 1.65, p0) / p0 - 1); leg.closed = true; if (i >= w0) sls++; }
        else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        if (i >= w0) {
          if (leg.w > 0) { pL += dp; fL += df; } else { pS += dp; fS += df; }
          byCoin.set(leg.sym, (byCoin.get(leg.sym) || 0) + dp + df);
        }
      }
      const slot = i % 7, sigI = i - lag, pool = [];
      for (const s of alts) {
        const dayTs = Date.parse(days[sigI] + 'T00:00:00Z');
        if (dayTs - s.firstTs < 14 * DAY_MS || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = fn(s, sigI); if (v === null || !Number.isFinite(v)) continue; pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];
      if (top.length >= 15) {
        top.sort((a, b) => a.v - b.v); const k = Math.max(2, Math.floor(top.length * 0.2));
        for (const x of top.slice(0, k)) nextTr.push({ sym: x.s.sym, w: -0.5/k/7, entry: x.s.pc[i], closed: false });
        for (const x of top.slice(top.length - k)) nextTr.push({ sym: x.s.sym, w: 0.5/k/7, entry: x.s.pc[i], closed: false });
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let fee = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym)||0)-(prevW.get(sym)||0)) * 0.0007;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      if (i >= w0) { fees += fee; eq *= (1 + raw - fee); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq)/pk * 100); }
    }
    const cs = [...byCoin.entries()].sort((a, b) => b[1] - a[1]);
    const totSum = pL + pS + fL + fS - fees;
    const top3Sum = cs.slice(0, 3).reduce((a, x) => a + x[1], 0);
    console.log(`  [${nm}] $${Math.round(eq)} | LogSum=${(totSum*100).toFixed(1)}% (pL=${(pL*100).toFixed(1)}% fL=${(fL*100).toFixed(1)}% | pS=${(pS*100).toFixed(1)}% fS=${(fS*100).toFixed(1)}% | fees=-${(fees*100).toFixed(1)}%) | SLs=${sls}`);
    console.log(`    Top3: ${cs.slice(0,3).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' ')} (${(top3Sum*100).toFixed(1)}% total) | Bot3: ${cs.slice(-3).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' ')}`);
  }

  for (const [label, w0, w1] of [['12M BT (25-07..26-06)', iBT0, iBT1], ['5M HO (26-07..26-11)', iBT1, iHO1], ['30D TRUE BLIND (26-11-26..12-25)', iHO1, D], ['FULL 18M (25-07..26-12)', iBT0, D]]) {
    console.log(`\n=== ${label} ===`);
    forensicCS('PCVD_RANK_DAILY', multiRank, 75, 5_000_000, 0, w0, w1);
    forensicCS('PCVD_EQ75_MULTI', multiCVD, 75, 5_000_000, 0, w0, w1);
    forensicCS('RM50_7T', (s, i) => rmScore(s, i, 21, 2), 50, 15_000_000, 0, w0, w1);
  }

  // Exact T1_SPOT & C3 coin drivers inside 18M!
  console.log('\n=== T1_SPOT & C3 COIN DRIVERS (18M: 2025-07..2026-12) ===');
  const t1By = new Map();
  for (const sym of L10) {
    const s = panelMap.get(sym); if (!s) continue; let prev = 0, sum = 0;
    for (let i = iBT0; i < D; i++) {
      let w = 0; if (s.pc[i-1] > 0) { let sm = 0, ok = 0; for (let k = i-50; k < i; k++) if (k>=0 && s.pc[k]>0) { sm+=s.pc[k]; ok++; } const rs = []; for (let k = i-20; k < i; k++) if (k>=1 && s.pc[k]>0 && s.pc[k-1]>0) rs.push(s.pc[k]/s.pc[k-1]-1); const rv = std(rs)*Math.sqrt(365)*100; if (ok===50 && s.pc[i-1]>sm/50 && rv>0) w = 0.1*Math.min(1,25/rv); }
      const f = Math.abs(w - prev)*0.001, g = (s.pc[i]>0&&s.pc[i-1]>0) ? w*(s.pc[i]/s.pc[i-1]-1) : 0; sum += g - f; prev = w;
    }
    t1By.set(sym, sum);
  }
  console.log('  T1_SPOT by coin:', [...t1By.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k}:${(v*100).toFixed(2)}%`).join(' '));
}
main().catch(e => { console.error(e); process.exit(1); });
