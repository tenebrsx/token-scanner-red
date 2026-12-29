/**
 * FINAL 1M BACKTEST vs BLINDTEST SHOWDOWN (2025-07-01 -> 2026-12-25, ~18 FULL MONTHS!)
 *
 * Three cleanly separated 1-minute windows ($10,000 start equity EACH, <= 1.0x cap):
 *   A. 12M 1m BACKTEST   : 2025-07-01 -> 2026-06-30
 *   B.  5M 1m HOLDOUT    : 2026-07-01 -> 2026-11-25 (time-split; previously scanned on 1d)
 *   C. 30D TRUE BLIND 1m : 2026-11-26 -> 2026-12-25 (100% UNSEEN — never touched by F0-F5D/M1-M2!)
 *   + Full 18M 1m Combined (2025-07-01 -> 2026-12-25)
 *
 * Real 1-minute execution:
 *   - Every leg with 1m tape executes entry at 00:00Z open, checks SL+60% / SL+75% on EVERY 1m bar HIGH,
 *     fills SL at realistic NEXT-MINUTE OPEN (fallback hit close).
 *   - Exact dynamic 8h/4h/1h funding, exact 14bp RT (PCVD/RM50) / 20bp RT (C3/T1_SPOT) fees.
 *   - Note: for 2026-11-26 -> 2026-12-25 (past all697_perp_1d), daily CVD/OHLC built directly from
 *     cached 1m chunks_v2/c3 (col[6]=takerBuyBase) + token_scanner_90d/klines15m (BTC) + funding!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gunzipP = promisify(zlib.gunzip);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_K = `${BASE}/unseen_2025_2026_listings/klines1h`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`,`${BASE}/token_scanner_2026_h1`,`${BASE}/token_scanner_90d_oos`,`${BASE}/token_scanner_90d`];
const CHUNK_DIRS = [
  ...['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'].map(m => `${BASE}/token_scanner_2025_h2/chunks_1m/${m}`),
  ...['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map(m => `${BASE}/token_scanner_2026_h1/chunks_1m/${m}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d_oos/chunks_1m/${c}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d/chunks_v2/${c}`),
];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const MIN_MS = 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const START_ALL = Date.UTC(2025, 4, 1); // 2025-05-01 warmup
const END_ALL   = Date.UTC(2026, 11, 25); // 2026-12-25 inclusive!

const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
function bsearchGE(arr, ts) { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid][0] < ts) lo = mid + 1; else hi = mid; } return lo; }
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

async function indexChunkFiles() {
  const idx = new Map();
  for (const dir of CHUNK_DIRS) {
    let files = []; try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json') && !f.endsWith('.json.gz')) continue;
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!idx.has(sym)) idx.set(sym, []);
      idx.get(sym).push(path.join(dir, f));
    }
  }
  return idx;
}

async function load1mForSymbol(paths, minTs, maxTs) {
  const map = new Map();
  for (const p of paths) {
    const mMatch = p.match(/\/(202[56]-\d\d)\//);
    if (mMatch) {
      const [y, m] = mMatch[1].split('-').map(Number);
      if (Date.UTC(y, m, 1) < minTs - DAY_MS || Date.UTC(y, m - 1, 1) > maxTs + DAY_MS) continue;
    }
    try {
      const buf = await fs.readFile(p);
      const arr = JSON.parse(p.endsWith('.gz') ? (await gunzipP(buf)).toString('utf8') : buf.toString('utf8'));
      for (let i = 0; i < arr.length; i++) { const b = arr[i]; if (b[0] >= minTs - 2 * HOUR_MS && b[0] <= maxTs + 2 * HOUR_MS) map.set(b[0], b); }
    } catch {}
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}

function summarizeWindow(nm, dailyArr, legs, wStart, wEnd) {
  const i0 = Math.max(0, wStart), i1 = Math.min(dailyArr.length, wEnd);
  const seg = dailyArr.slice(i0, i1);
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const r of seg) { eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
  const retPct = (eq / 10_000 - 1) * 100;
  const sr = std(seg) > 0 ? mean(seg) / std(seg) * Math.sqrt(365) : 0;
  const wLegs = legs.filter(l => l.exitDayI >= i0 && l.entryDayI < i1);
  const wins = wLegs.filter(l => l.finalRet > 0).length;
  const gp = wLegs.filter(l => l.finalRet > 0).reduce((s, l) => s + l.finalRet, 0);
  const gl = Math.abs(wLegs.filter(l => l.finalRet <= 0).reduce((s, l) => s + l.finalRet, 0));
  const wr = wLegs.length ? wins / wLegs.length * 100 : 0;
  const pf = gl > 0 ? gp / gl : (gp > 0 ? 99 : 0);
  return { nm, eq, retPct, dd, sr, n: wLegs.length, wr, pf };
}

function printTable(title, rows) {
  console.log(`\n=== ${title} ===`);
  console.log(`  ${'Model'.padEnd(28)} | ${'End Eq'.padStart(8)} | ${'Ret%'.padStart(7)} | ${'MaxDD'.padStart(6)} | ${'SR'.padStart(5)} | ${'Legs'.padStart(5)} | ${'WR%'.padStart(5)} | ${'PF'.padStart(5)}`);
  console.log('  ' + '-'.repeat(92));
  for (const r of rows) {
    console.log(`  ${r.nm.padEnd(28)} | $${String(Math.round(r.eq)).padStart(7)} | ${(r.retPct>=0?'+':'')+r.retPct.toFixed(1).padStart(6)}% | ${r.dd.toFixed(1).padStart(5)}% | ${r.sr.toFixed(2).padStart(5)} | ${String(r.n).padStart(5)} | ${r.wr.toFixed(1).padStart(4)}% | ${r.pf.toFixed(2).padStart(5)}`);
  }
}

async function main() {
  console.log('=== FINAL 1M BACKTEST (12M) vs HOLDOUT (5M) vs TRUE UNSEEN BLIND (30D) ===');
  const chunkIdx = await indexChunkFiles();
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = START_ALL; ms <= END_ALL; ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const iBT0 = dayIdx.get('2025-07-01'), iBT1 = dayIdx.get('2026-07-01');
  const iHO1 = dayIdx.get('2026-11-26'), iBL1 = D;
  console.log(`Timeline: ${D} days | BT=${days[iBT0]}..${days[iBT1-1]} (${iBT1-iBT0}d) | HO=${days[iBT1]}..${days[iHO1-1]} (${iHO1-iBT1}d) | TRUE BLIND=${days[iHO1]}..${days[iBL1-1]} (${iBL1-iHO1}d)`);

  // Build daily panel: all697_perp_1d through 2026-11-25, extended through 2026-12-25 via chunks_v2/c3 (1m takerBuyBase!) + 90d klines15m (BTC!)
  const pFiles = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const panelMap = new Map();
  for (const f of pFiles) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f));
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstTs = arr[0]?.[0] ?? Infinity;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
    }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panelMap.set(s, { sym: s, po, pc, ph, pqv, cvd, fund, firstTs, fundMap: fm || new Map() });
  }
  // Extend 2026-11-26 -> 2026-12-25 from cached chunks_v2/c3 1m (sanity-check takerBuyBase/vol vs all697_perp_1d!)
  const c3Dir = `${BASE}/token_scanner_90d/chunks_v2/c3`;
  const c3Files = (await fs.readdir(c3Dir)).filter(x => x.endsWith('.json'));
  let c3Matched = 0, c3Check = [];
  for (const f of c3Files) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const obj = panelMap.get(s); if (!obj) continue;
    const arr = await loadJson(path.join(c3Dir, f));
    const agg = new Map();
    for (let k = 0; k < arr.length; k++) {
      const b = arr[k]; const ds = dayKey(b[0]); const i = dayIdx.get(ds); if (i === undefined) continue;
      let a = agg.get(i);
      const qv = b[4] * (b[5] || 0);
      if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], v: b[5] || 0, tb: b[6] || 0, qv, n: 1 });
      else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.v += b[5] || 0; a.tb += b[6] || 0; a.qv += qv; a.n++; }
    }
    for (const [i, a] of agg) {
      if (a.n < 1200) continue;
      if (i < iHO1 && Number.isFinite(obj.cvd[i]) && a.v > 0) c3Check.push(Math.abs(((2 * a.tb - a.v) / a.v) - obj.cvd[i]));
      if (i >= iHO1) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; obj.cvd[i] = a.v > 0 ? (2 * a.tb - a.v) / a.v : NaN; }
    }
    c3Matched++;
  }
  // Extend BTC & L10 majors through 2026-12-25 using token_scanner_90d/klines15m
  for (const sym of L10) {
    const obj = panelMap.get(sym); if (!obj) continue;
    try {
      const k15 = await loadJson(`${BASE}/token_scanner_90d/klines15m/${sym}.json`);
      const agg = new Map();
      for (const b of k15) {
        const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < iHO1) continue;
        let a = agg.get(i); const qv = b[6] || b[4] * (b[5] || 0);
        if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], qv, n: 1 });
        else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.qv += qv; a.n++; }
      }
      for (const [i, a] of agg) if (a.n >= 80) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; }
    } catch {}
  }
  console.log(`Extended 2026-11-26..2026-12-25 via ${c3Matched} c3 1m coins (takerBuyBase vs 1d tbq sanity mean|Δ|=${mean(c3Check).toFixed(5)})`);

  const panel = [...panelMap.values()];
  const btc = panelMap.get('BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');
  const bySym = new Map(alts.map(x => [x.sym, x]));

  // Precompute daily cross-sectional rank for PCVD_RANK_DAILY
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = [];
    for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue;
    vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const eqCVD = (s, i, n) => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { sm += s.cvd[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; };
  const multiCVD = (s, i) => { const vs = [7,14,21,28].map(n => eqCVD(s, i, n)).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null; };
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(rk[k])) { sm += rk[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; }).filter(x => x != null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const rmScore = (s, i, lb = 21, sk = 2) => {
    const xs = [], ys = [];
    for (let k = i - sk - 29; k <= i - sk; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k-1] > 0) { xs.push(btcR[k]); ys.push(s.pc[k]/s.pc[k-1] - 1); }
    if (xs.length < 20) return null;
    const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let j = 0; j < xs.length; j++) { cov += (xs[j]-mx)*(ys[j]-my); vx += (xs[j]-mx)**2; }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
    const p0 = s.pc[i - sk - lb], p1 = s.pc[i - sk]; if (!(p0 > 0 && p1 > 0)) return null;
    let bc = 1; for (let k = i - sk - lb + 1; k <= i - sk; k++) bc *= (1 + btcR[k]);
    return (p1 / p0 - 1) - beta * (bc - 1);
  };

  // Build exact trade/leg objects for all CS models (using ONLY universe with 1m coverage for TRUE BLIND fairness,
  // while comparing full universe in BT/HO!) — keep exact daily-PnL array for every model!
  const models = {}; // name -> { legs: [], daily: Float64Array(D) }
  const genCS = (nm, fn, { topN = 75, minQv = 5_000_000, holdD = 7, lag = 0, slPct = 0.60, feeOneWay = 0.0007, only1m = false } = {}) => {
    const legs = [], tranches = Array.from({ length: holdD }, () => []), daily = new Float64Array(D);
    for (let i = iBT0 - 1; i < D; i++) {
      // Mark open tranches daily (replaced by exact 1m return once streamed!)
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = s.fund[i] || 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + 0.05), p0) / p0 - 1); leg.closed = true;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        daily[i] += dp + df;
        leg.dailyLog.push([i, dp + df]);
      }
      const slot = i % holdD, sigI = i - lag;
      const pool = [];
      for (const s of alts) {
        if (only1m && !chunkIdx.has(s.sym)) continue;
        const dayTs = Date.parse(days[sigI] + 'T00:00:00Z');
        if (dayTs - s.firstTs < 14 * DAY_MS || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = fn(s, sigI); if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN);
      const nextTr = [];
      if (top.length >= 15 && i + 1 < D) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * 0.2));
        const picks = [...top.slice(0, k).map(x => [x.s, -1]), ...top.slice(top.length - k).map(x => [x.s, 1])];
        for (const [s, side] of picks) {
          const w = side * (0.5 / k / holdD);
          const eTs = Date.parse(days[i + 1] + 'T00:00:00Z');
          const xDay = Math.min(D - 1, i + holdD);
          const xTs = Date.parse(days[xDay] + 'T23:59:00Z');
          const leg = { model: nm, sym: s.sym, side, w, absW: Math.abs(w), entryDayI: i + 1, exitDayI: xDay, entryTs: eTs, exitTs: xTs, entry: s.pc[i], slPct: side === -1 ? slPct : null, feePct: feeOneWay * 2 * 100, fundPct: 0, closed: false, dailyLog: [], finalRet: 0, is1m: false };
          for (let d = i + 1; d <= xDay; d++) leg.fundPct += -side * (s.fund[d] || 0) * 100;
          nextTr.push(leg); legs.push(leg);
          daily[i + 1] -= Math.abs(w) * feeOneWay * 2;
        }
      }
      tranches[slot] = nextTr;
    }
    models[nm] = { legs, daily };
  };

  genCS('PCVD_RANK_DAILY', multiRank, { topN: 75, minQv: 5_000_000, holdD: 7 });
  genCS('PCVD_EQ75_MULTI', multiCVD, { topN: 75, minQv: 5_000_000, holdD: 7 });
  genCS('PCVD_RANK_LAG2D (S3!)', multiRank, { topN: 75, minQv: 5_000_000, holdD: 7, lag: 2 });
  genCS('RM50_7T (Wallet R1)', (s, i) => rmScore(s, i, 21, 2), { topN: 50, minQv: 15_000_000, holdD: 7 });

  // T1_SPOT
  const t1Legs = [], t1Daily = new Float64Array(D), t1Prev = new Float64Array(L10.length);
  const t1Open = new Array(L10.length).fill(null);
  for (let i = iBT0; i < D; i++) {
    for (let j = 0; j < L10.length; j++) {
      const s = panelMap.get(L10[j]); if (!s) continue;
      let w = 0;
      if (s.pc[i - 1] > 0) {
        let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (k >= 0 && s.pc[k] > 0) { sm += s.pc[k]; ok++; }
        const rs = []; for (let k = i - 20; k < i; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k-1] > 0) rs.push(s.pc[k]/s.pc[k-1] - 1);
        const rv = std(rs) * Math.sqrt(365) * 100;
        if (ok === 50 && s.pc[i - 1] > sm / 50 && rv > 0) w = (1 / L10.length) * Math.min(1, 25 / rv);
      }
      t1Daily[i] -= Math.abs(w - t1Prev[j]) * 0.001;
      if (s.pc[i] > 0 && s.pc[i-1] > 0) t1Daily[i] += w * (s.pc[i]/s.pc[i-1] - 1);
      if (w > 0 && !t1Open[j]) t1Open[j] = { model: 'T1_SPOT (Wallet T1)', sym: s.sym, side: 1, entryDayI: i, entryTs: Date.parse(days[i]+'T00:00:00Z'), entry: s.pc[i-1], feePct: 0.20, fundPct: 0 };
      if ((w === 0 || i === D - 1) && t1Open[j]) {
        const l = t1Open[j]; l.exitDayI = i; l.exitTs = Date.parse(days[i]+'T00:00:00Z');
        l.finalRet = (s.pc[i] / l.entry - 1) * 100 - 0.20;
        t1Legs.push(l); t1Open[j] = null;
      }
      t1Prev[j] = w;
    }
  }
  models['T1_SPOT (Wallet T1)'] = { legs: t1Legs, daily: t1Daily };

  // C3_LIQ20 (exact 1h episode detection across 2025-07 -> 2026-12-25!)
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length-1][0], fund: bySymF.get(s) || new Map() }); }
  const c3Legs = [], c3Daily = new Float64Array(D); let lock = -1;
  for (let ts = Date.UTC(2025, 6, 1); ts < END_ALL - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx-24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx-24][4]) / s.bars[idx-24][4]) * 100 <= -15) fl.push({ s, idx, qv });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    const w = Math.min(0.50 / cand.length, 0.025);
    const di = dayIdx.get(dayKey(ts));
    for (const c of cand) {
      const ei = c.idx + 1, end = Math.min(c.s.bars.length - 1, ei + 95);
      const me = c.s.bars[ei][1], mx = c.s.bars[end][4]; if (!(me > 0 && mx > 0)) continue;
      let fSum = 0; for (let j = ei; j <= end; j++) fSum += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
      const retPct = (mx / me - 1) * 100 + fSum - 0.20;
      const leg = { model: 'C3_LIQ20 (Wallet C1/C3)', sym: c.s.sym, side: 1, w, entryDayI: di, exitDayI: Math.min(D-1, dayIdx.get(dayKey(c.s.bars[end][0])) ?? di), entryTs: c.s.bars[ei][0], exitTs: c.s.bars[end][0] + 59 * MIN_MS, entry: me, slPct: null, feePct: 0.20, fundPct: fSum, finalRet: retPct, is1m: false };
      c3Legs.push(leg);
      if (di !== undefined) c3Daily[di] += w * retPct / 100;
    }
    lock = ts + 96 * HOUR_MS;
  }
  models['C3_LIQ20 (Wallet C1/C3)'] = { legs: c3Legs, daily: c3Daily };

  // Stream ALL 1m tapes ONCE per symbol and overwrite modeled leg returns with EXACT 1m fills & next-min-open SL!
  const allLegs = Object.values(models).flatMap(m => m.legs);
  const byL = new Map();
  for (const l of allLegs) { if (!byL.has(l.sym)) byL.set(l.sym, []); byL.get(l.sym).push(l); }
  console.log(`Streaming real 1m tapes across ${byL.size} symbols (${allLegs.length} total legs)...`);

  let patched = 0;
  for (const [sym, legs] of byL.entries()) {
    const paths = chunkIdx.get(sym); if (!paths || !paths.length) continue;
    let minTs = Infinity, maxTs = -Infinity;
    for (const l of legs) { if (l.entryTs < minTs) minTs = l.entryTs; if (l.exitTs > maxTs) maxTs = l.exitTs; }
    const bars = await load1mForSymbol(paths, minTs, maxTs); if (!bars.length) continue;
    for (const l of legs) {
      const ei = bsearchGE(bars, l.entryTs), xi = bsearchGE(bars, l.exitTs);
      if (ei >= bars.length || Math.abs(bars[ei][0] - l.entryTs) > 5 * MIN_MS || xi <= ei || bars[Math.min(xi, bars.length-1)][0] < l.exitTs - 2 * HOUR_MS) continue;
      const xEnd = Math.min(xi, bars.length - 1), ep = bars[ei][1]; if (!(ep > 0)) continue;
      let xp = bars[xEnd][4], hit = -1;
      if (l.side === -1 && l.slPct) {
        const sp = ep * (1 + l.slPct);
        for (let k = ei; k <= xEnd; k++) if (bars[k][2] >= sp) { hit = k; break; }
        if (hit >= 0) xp = bars[Math.min(bars.length - 1, hit + 1)][1] || bars[hit][4];
      }
      const r1m = l.side * (xp / ep - 1) * 100 + l.fundPct - l.feePct;
      // Patch daily curve delta onto exitDayI (for CS models) or entryDayI (for C3)
      const oldContrib = l.dailyLog ? l.dailyLog.reduce((a, x) => a + x[1], 0) : (l.w ? l.w * l.finalRet / 100 : 0);
      const newContrib = l.w ? l.absW ? (l.absW * r1m / 100) : (l.w * r1m / 100) : 0;
      l.finalRet = r1m; l.is1m = true;
      if (l.dailyLog && l.dailyLog.length) {
        const delta = newContrib - oldContrib;
        models[l.model].daily[l.exitDayI] += delta;
      } else if (l.model.startsWith('C3') && l.entryDayI !== undefined) {
        models[l.model].daily[l.entryDayI] += (newContrib - oldContrib);
      }
      patched++;
    }
  }
  // Compute finalRet for any unpatched CS legs
  for (const m of Object.values(models)) for (const l of m.legs) if (!l.is1m && l.dailyLog) {
    l.finalRet = (l.dailyLog.reduce((a, x) => a + x[1], 0) / Math.max(1e-9, l.absW)) * 100 - l.feePct;
  }
  console.log(`Patched ${patched}/${allLegs.length} legs with exact 1-minute fills & next-minute-open SLs!`);

  // Add portfolio blends (<= 1.0x eq budget!)
  const addBlend = (nm, parts) => {
    const daily = new Float64Array(D);
    for (let i = 0; i < D; i++) for (const [k, w] of parts) daily[i] += w * models[k].daily[i];
    models[nm] = { legs: [], daily };
  };
  addBlend('TRI_EQ75M (C3+T1+EQ75)', [['C3_LIQ20 (Wallet C1/C3)', 1/3], ['T1_SPOT (Wallet T1)', 1/3], ['PCVD_EQ75_MULTI', 1/3]]);
  addBlend('TRI_RANK (C3+T1+RANK)', [['C3_LIQ20 (Wallet C1/C3)', 1/3], ['T1_SPOT (Wallet T1)', 1/3], ['PCVD_RANK_DAILY', 1/3]]);
  addBlend('TRI_LAG2D (S3 live-ready!)', [['C3_LIQ20 (Wallet C1/C3)', 1/3], ['T1_SPOT (Wallet T1)', 1/3], ['PCVD_RANK_LAG2D (S3!)', 1/3]]);
  addBlend('TRI_OLD (C3+T1+RM50_7T)', [['C3_LIQ20 (Wallet C1/C3)', 1/3], ['T1_SPOT (Wallet T1)', 1/3], ['RM50_7T (Wallet R1)', 1/3]]);
  addBlend('2-SLEEVE (50% C3+50% RANK)', [['C3_LIQ20 (Wallet C1/C3)', 0.5], ['PCVD_RANK_DAILY', 0.5]]);

  const order = [
    'PCVD_EQ75_MULTI', 'PCVD_RANK_DAILY', 'PCVD_RANK_LAG2D (S3!)',
    'RM50_7T (Wallet R1)', 'C3_LIQ20 (Wallet C1/C3)', 'T1_SPOT (Wallet T1)',
    '2-SLEEVE (50% C3+50% RANK)', 'TRI_EQ75M (C3+T1+EQ75)',
    'TRI_RANK (C3+T1+RANK)', 'TRI_LAG2D (S3 live-ready!)', 'TRI_OLD (C3+T1+RM50_7T)'
  ];
  for (const [title, i0, i1] of [
    ['A. 12M 1m BACKTEST (2025-07-01 -> 2026-06-30)', iBT0, iBT1],
    ['B. 5M 1m HOLDOUT (2026-07-01 -> 2026-11-25)', iBT1, iHO1],
    ['C. 30D TRUE UNSEEN PURE-BLIND 1m (2026-11-26 -> 2026-12-25)', iHO1, iBL1],
    ['D. FULL 18M 1m COMBINED (2025-07-01 -> 2026-12-25)', iBT0, iBL1],
  ]) {
    const rows = order.map(k => summarizeWindow(k, models[k].daily, models[k].legs, i0, i1));
    printTable(title, rows);
  }
  console.log('\n=== DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
