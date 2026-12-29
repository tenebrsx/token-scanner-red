/**
 * DEFINITIVE 1-MINUTE BAR-BY-BAR EXECUTION AUDIT ON ALL MODELS (2025-07-01 -> 2026-11-25, ~17M)
 *
 * Uses ALL 18 months of cached 1m Binance Futures tapes ([ts, o, h, l, c, vol, takerBuyBase]):
 *   - token_scanner_2025_h2/chunks_1m/2025-07..2025-12 (.json.gz)
 *   - token_scanner_2026_h1/chunks_1m/2026-01..2026-06 (.json.gz)
 *   - token_scanner_90d_oos/chunks_1m/c1..c3 (.json)
 *   - token_scanner_90d/chunks_v2/c1..c3 (.json)
 *
 * Models Audited Leg-by-Leg on REAL 1-MINUTE OHLC:
 *   1. PCVD_RANK_DAILY (new #1 champion: Top-75, {7,14,21,28}d daily rank, 7T, SL+60%)
 *   2. PCVD_EQ75_MULTI (raw equal-day mean, Top-75, 7T, SL+60%)
 *   3. RM50_7T (live Wallet R1: Top-50 ResMom, 7T, SL+60%)
 *   4. C3 (live Wallet C1/C3: LIQ20 h96 — incl. exact 1m Oct 10 2025 Flash Crash MAE!)
 *   5. T1_SPOT (live Wallet T1: Liquid-10 SMA(50) Vol25% daily transitions)
 *   6. L1_BASE (new listings D14->60d f7d<=+0.21% SL+75%)
 *
 * Checks per model (100% honest, streaming 1 symbol at a time!):
 *   - Coverage (% of legs with full 1m tape)
 *   - Exact entry latency: 0m (open), +1m, +5m, +15m, +60m (mean bps slip vs 1d/1h open!)
 *   - Exact 1m SL stop-out count vs modeled 1d/1h SL count
 *   - Exact realistic 1m SL fill (next-minute open!) vs assumed +5% gap penalty
 *   - Worst intra-minute MAE & liquidation wick check (short >= +90%, long <= -90%)
 *   - Exact leg-level PnL delta (1m vs modeled!)
 *
 * Bonus Intraday Test:
 *   - Fast 15m / 1h / 4h taker-buy CVD L/S across 1m-cached coins (does fast CVD survive 14bp RT?)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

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
const MIN_MS = 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const WIN_START = Date.UTC(2025, 6, 1);  // 2025-07-01
const WIN_END   = Date.UTC(2026, 10, 25); // 2026-11-25 (within all697_perp_1d!)

const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m-1] + s[m]) / 2; };
const pctile = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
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

async function indexChunkFiles() {
  const idx = new Map(); // sym -> [filePaths]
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
  // Only load chunks that could overlap [minTs, maxTs] (fast filter by month folder name!)
  const map = new Map();
  for (const p of paths) {
    const mMatch = p.match(/\/(202[56]-\d\d)\//);
    if (mMatch) {
      const [y, m] = mMatch[1].split('-').map(Number);
      const ms0 = Date.UTC(y, m - 1, 1), ms1 = Date.UTC(y, m, 1);
      if (ms1 < minTs - DAY_MS || ms0 > maxTs + DAY_MS) continue;
    }
    try {
      const buf = await fs.readFile(p);
      const str = p.endsWith('.gz') ? (await gunzipP(buf)).toString('utf8') : buf.toString('utf8');
      const arr = JSON.parse(str);
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (b[0] >= minTs - 2 * HOUR_MS && b[0] <= maxTs + 2 * HOUR_MS) map.set(b[0], b);
      }
    } catch {}
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}

async function main() {
  console.log('=== 1M EXECUTION AUDIT ON ALL 6 CORE MODELS (2025-07-01 -> 2026-11-25) ===');
  const chunkIdx = await indexChunkFiles();
  console.log(`Indexed 1m tapes for ${chunkIdx.size} unique symbols across 18 monthly/chunk dirs`);

  // 1. Load funding + all697_perp_1d panel
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2025, 4, 1); ms <= WIN_END; ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const iStart = dayIdx.get('2025-07-01');
  const pFiles = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const panel = [];
  for (const f of pFiles) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f));
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pl = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstTs = arr[0]?.[0] ?? Infinity;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      po[i] = r[1]; ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
    }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, po, pc, ph, pl, pqv, cvd, fund, firstTs, fundMap: fm || new Map() });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btc.pc[i] > 0 && btc.pc[i-1] > 0) btcR[i] = btc.pc[i]/btc.pc[i-1] - 1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT');
  const bySym = new Map(alts.map(x => [x.sym, x]));

  // Daily cross-sectional rank for PCVD_RANK_DAILY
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

  // Collect legs for ALL 6 models!
  // leg = { model, sym, side: 1|-1, entryTs, exitTs, slPct, modEntry, modExit, modRetPct, fundPct, feePct, modSl }
  const allLegs = [];
  const genCSLegs = (model, fn, topN, minQv, slPct = 0.60, holdD = 7) => {
    for (let i = iStart; i + holdD < D; i++) {
      const pool = [];
      for (const s of alts) {
        const dayTs = Date.parse(days[i] + 'T00:00:00Z');
        if (dayTs - s.firstTs < 14 * DAY_MS || !(s.pc[i] > 0) || !(s.po[i+1] > 0) || s.pqv[i] < minQv) continue;
        let q7 = 0; for (let k = i - 6; k <= i; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = fn(s, i); if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN); if (top.length < 15) continue;
      top.sort((a, b) => a.v - b.v);
      const k = Math.max(2, Math.floor(top.length * 0.2));
      const picks = [...top.slice(0, k).map(x => [x.s, -1]), ...top.slice(top.length - k).map(x => [x.s, 1])];
      for (const [s, side] of picks) {
        // Trade enters at open of i+1 (00:00 UTC), holds holdD full days until close of i+holdD (exit open of i+holdD+1 or close of i+holdD)
        const eTs = Date.parse(days[i + 1] + 'T00:00:00Z');
        const xTs = Date.parse(days[i + holdD] + 'T23:59:00Z');
        const modEntry = s.pc[i]; // daily close = ~00:00 open
        let modSl = false, modExit = s.pc[i + holdD] || modEntry, fSum = 0;
        for (let d = i + 1; d <= i + holdD; d++) {
          fSum += -side * (s.fund[d] || 0) * 100;
          if (side === -1 && slPct && s.ph[d] >= modEntry * (1 + slPct)) {
            modSl = true; modExit = Math.max(modEntry * (1 + slPct + 0.05), s.po[d] || modEntry); break;
          }
        }
        const modRetPct = side * (modExit / modEntry - 1) * 100 + fSum - 0.14;
        allLegs.push({ model, sym: s.sym, side, entryTs: eTs, exitTs: xTs, slPct: side === -1 ? slPct : null, modEntry, modExit, modRetPct, fundPct: fSum, feePct: 0.14, modSl });
      }
    }
  };

  console.log('Generating daily/hourly trade ledgers across 2025-07-01 -> 2026-11-25...');
  genCSLegs('PCVD_RANK_DAILY', multiRank, 75, 5_000_000, 0.60, 7);
  genCSLegs('PCVD_EQ75_MULTI', multiCVD, 75, 5_000_000, 0.60, 7);
  genCSLegs('RM50_7T', (s, i) => rmScore(s, i, 21, 2), 50, 15_000_000, 0.60, 7);

  // T1_SPOT (Liquid-10, record every entry->exit swing inside 2025-07..2026-11!)
  for (const sym of L10) {
    const s = panel.find(x => x.sym === sym); if (!s) continue;
    let openI = -1;
    for (let i = iStart; i < D; i++) {
      let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (k >= 0 && s.pc[k] > 0) { sm += s.pc[k]; ok++; }
      const wantLong = ok === 50 && s.pc[i - 1] > sm / 50;
      if (wantLong && openI < 0) openI = i;
      else if ((!wantLong || i === D - 1) && openI >= 0) {
        const eTs = Date.parse(days[openI] + 'T00:00:00Z'), xTs = Date.parse(days[i] + 'T00:00:00Z');
        const me = s.pc[openI - 1], mx = s.pc[i - 1];
        if (me > 0 && mx > 0) allLegs.push({ model: 'T1_SPOT', sym, side: 1, entryTs: eTs, exitTs: xTs, slPct: null, modEntry: me, modExit: mx, modRetPct: (mx/me - 1)*100 - 0.20, fundPct: 0, feePct: 0.20, modSl: false });
        openI = -1;
      }
    }
  }

  // L1_BASE (New listings D14->60d, f7d <= +0.21%, SL+75%+5gap!)
  let l1Count = 0;
  for (const s of alts) {
    if (s.firstTs < WIN_START - 20 * DAY_MS || s.firstTs > WIN_END - 62 * DAY_MS) continue;
    let f7 = 0; for (let t = s.firstTs; t < s.firstTs + 7 * DAY_MS; t += HOUR_MS) f7 += s.fundMap.get(t) || 0;
    if (f7 > 0.0021) continue;
    const eTs = Math.floor((s.firstTs + 14 * DAY_MS) / DAY_MS) * DAY_MS;
    const xTs = eTs + 46 * DAY_MS;
    if (eTs < WIN_START || xTs > WIN_END) continue;
    const ei = dayIdx.get(dayKey(eTs)), xi = dayIdx.get(dayKey(xTs));
    if (ei == null || xi == null || !(s.po[ei] > 0)) continue;
    const modEntry = s.po[ei]; let modSl = false, modExit = s.pc[xi] || modEntry, fSum = 0;
    for (let d = ei; d <= xi; d++) {
      fSum += (s.fund[d] || 0) * 100; // short collects positive funding!
      if (s.ph[d] >= modEntry * 1.75) { modSl = true; modExit = Math.max(modEntry * 1.80, s.po[d] || modEntry); break; }
    }
    allLegs.push({ model: 'L1_BASE', sym: s.sym, side: -1, entryTs: eTs, exitTs: xTs, slPct: 0.75, modEntry, modExit, modRetPct: -(modExit/modEntry - 1)*100 + fSum - 0.50, fundPct: fSum, feePct: 0.50, modSl });
    l1Count++;
  }

  // C3 (LIQ20 h96) — generate exact 1h cascade episodes across 2025-07 -> 2026-11!
  console.log('Generating C3 (LIQ20 h96) cascade episodes across 2025-07 -> 2026-11...');
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length-1][0], fund: bySymF.get(s) || new Map() }); }
  let lock = -1, c3Eps = 0;
  for (let ts = WIN_START; ts < WIN_END - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx-24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx-24][4]) / s.bars[idx-24][4]) * 100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4] > s.bars[idx][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    c3Eps++;
    console.log(`  C3 Episode #${c3Eps}: ${new Date(ts).toISOString().slice(0,16)}Z | ${fl.length}/${active} (${(fl.length/active*100).toFixed(1)}%) down <=-15%`);
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    for (const c of cand) {
      const ei = c.idx + 1, end = Math.min(c.s.bars.length - 1, ei + 95);
      const me = c.s.bars[ei][1], mx = c.s.bars[end][4];
      if (!(me > 0 && mx > 0)) continue;
      let fSum = 0; for (let j = ei; j <= end; j++) fSum += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
      allLegs.push({ model: 'C3_LIQ20', sym: c.s.sym, side: 1, entryTs: c.s.bars[ei][0], exitTs: c.s.bars[end][0] + 59 * MIN_MS, slPct: null, modEntry: me, modExit: mx, modRetPct: (mx/me - 1)*100 + fSum - 0.20, fundPct: fSum, feePct: 0.20, modSl: false, ep: `${c3Eps}:${dayKey(ts)}` });
    }
    lock = ts + 96 * HOUR_MS;
  }

  // Group all legs by symbol and stream 1m tapes ONCE per symbol!
  const legsBySym = new Map();
  for (const l of allLegs) { if (!legsBySym.has(l.sym)) legsBySym.set(l.sym, []); legsBySym.get(l.sym).push(l); }
  console.log(`\nTotal legs queued: ${allLegs.length} across ${legsBySym.size} symbols (${c3Eps} C3 episodes, ${l1Count} L1_BASE listings). Streaming 1m tapes...`);

  const stats = {};
  const getSt = m => (stats[m] ||= { total: 0, cov: 0, modR: [], m1_0: [], m1_1: [], m1_5: [], m1_15: [], m1_60: [], modSl: 0, m1Sl: 0, slOnly1m: 0, slOnlyMod: 0, slSlipBps: [], liqWicks: 0, mae: [], c3Eps: {} });
  // Bonus: Collect intraday 15m/1h/4h taker-buy CVD IC & L/S across 1m-cached Liquid-50 coins!
  const fastBars = []; // { sym, bars1h } -> sample 40 liquid coins for intraday CVD test!
  const fastSet = new Set(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT','SUIUSDT','NEARUSDT','APTUSDT','ARBUSDT','OPUSDT','INJUSDT','TIAUSDT','SEIUSDT','WLDUSDT','ENAUSDT','ONDOUSDT','AAVEUSDT','UNIUSDT','FETUSDT','DOTUSDT','ATOMUSDT','FILUSDT','ETCUSDT','BCHUSDT','TRBUSDT','ZECUSDT','1000PEPEUSDT','1000BONKUSDT','1000SHIBUSDT','WIFUSDT','CRVUSDT','LDOUSDT','RUNEUSDT','GALAUSDT','MANAUSDT']);

  let symsDone = 0;
  for (const [sym, legs] of legsBySym.entries()) {
    for (const l of legs) getSt(l.model).total++;
    const paths = chunkIdx.get(sym);
    if (!paths || !paths.length) continue;
    let minTs = Infinity, maxTs = -Infinity;
    for (const l of legs) { if (l.entryTs < minTs) minTs = l.entryTs; if (l.exitTs > maxTs) maxTs = l.exitTs; }
    const needFast = fastSet.has(sym);
    if (needFast) { minTs = Math.min(minTs, WIN_START); maxTs = Math.max(maxTs, WIN_END); }
    const bars = await load1mForSymbol(paths, minTs, maxTs);
    if (!bars.length) continue;

    // Aggregate 1h taker-buy bars for intraday CVD test if selected
    if (needFast) {
      const hMap = new Map();
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
        let r = hMap.get(hh);
        const tb = b[6] || 0, v = b[5] || 0;
        if (!r) hMap.set(hh, [hh, b[1], b[2], b[3], b[4], v, tb]);
        else { if (b[2] > r[2]) r[2] = b[2]; if (b[3] < r[3]) r[3] = b[3]; r[4] = b[4]; r[5] += v; r[6] += tb; }
      }
      fastBars.push({ sym, hMap });
    }

    for (const l of legs) {
      const st = getSt(l.model);
      const ei = bsearchGE(bars, l.entryTs);
      const xi = bsearchGE(bars, l.exitTs);
      if (ei >= bars.length || Math.abs(bars[ei][0] - l.entryTs) > 5 * MIN_MS || xi <= ei || bars[Math.min(xi, bars.length - 1)][0] < l.exitTs - 2 * HOUR_MS) continue;
      const xEnd = Math.min(xi, bars.length - 1);
      st.cov++;
      st.modR.push(l.modRetPct);
      if (l.modSl) st.modSl++;

      // Check SL / MAE / Liq wick at 1m resolution from ei..xEnd!
      const e0 = bars[ei][1]; if (!(e0 > 0)) continue;
      let hitSlIdx = -1, worstMAE = 0, liqHit = false;
      const stopPx = l.slPct ? e0 * (1 + l.slPct) : Infinity;
      for (let k = ei; k <= xEnd; k++) {
        const b = bars[k];
        if (l.side === -1) {
          const adv = (b[2] / e0 - 1) * 100; if (adv > worstMAE) worstMAE = adv;
          if (b[2] >= e0 * 1.90) liqHit = true;
          if (hitSlIdx < 0 && l.slPct && b[2] >= stopPx) hitSlIdx = k;
        } else {
          const adv = (1 - b[3] / e0) * 100; if (adv > worstMAE) worstMAE = adv;
          if (b[3] <= e0 * 0.10) liqHit = true;
        }
      }
      st.mae.push(worstMAE);
      if (liqHit) st.liqWicks++;
      const m1Sl = hitSlIdx >= 0;
      if (m1Sl) st.m1Sl++;
      if (m1Sl && !l.modSl) st.slOnly1m++;
      if (!m1Sl && l.modSl) st.slOnlyMod++;

      // Exact next-minute open fill on SL (real stop-market fill!)
      let exitPxBase = bars[xEnd][4];
      if (m1Sl) {
        const nextIdx = Math.min(bars.length - 1, hitSlIdx + 1);
        const fill = bars[nextIdx][1] || bars[hitSlIdx][4];
        exitPxBase = fill;
        st.slSlipBps.push((fill / stopPx - 1) * 10000); // >0 = worse than stop price!
      }
      const retAtLag = lagMin => {
        const li = Math.min(xEnd, ei + lagMin);
        const ep = bars[li][1] || e0;
        let xp = exitPxBase;
        if (m1Sl) {
          // re-check stop vs ep
          const sp = ep * (1 + l.slPct);
          let hk = -1;
          for (let k = li; k <= xEnd; k++) if (bars[k][2] >= sp) { hk = k; break; }
          if (hk >= 0) xp = bars[Math.min(bars.length - 1, hk + 1)][1] || bars[hk][4];
          else xp = bars[xEnd][4];
        } else {
          xp = bars[Math.min(bars.length - 1, xEnd + lagMin)][4] || bars[xEnd][4];
        }
        return l.side * (xp / ep - 1) * 100 + l.fundPct - l.feePct;
      };
      const r0 = retAtLag(0);
      st.m1_0.push(r0);
      st.m1_1.push(retAtLag(1));
      st.m1_5.push(retAtLag(5));
      st.m1_15.push(retAtLag(15));
      st.m1_60.push(retAtLag(60));
      if (l.ep) {
        if (!st.c3Eps[l.ep]) st.c3Eps[l.ep] = { mod: [], m1: [], mae: [], liq: 0 };
        st.c3Eps[l.ep].mod.push(l.modRetPct); st.c3Eps[l.ep].m1.push(r0); st.c3Eps[l.ep].mae.push(worstMAE); if (liqHit) st.c3Eps[l.ep].liq++;
      }
    }
    symsDone++;
    if (symsDone % 30 === 0) console.log(`  ...streamed ${symsDone}/${legsBySym.size} symbols`);
  }

  console.log('\n=== 1M PARITY, ENTRY-LATENCY, WICK-STOP & MAE SCORECARD (2025-07 -> 2026-11) ===');
  for (const m of ['PCVD_RANK_DAILY','PCVD_EQ75_MULTI','RM50_7T','C3_LIQ20','T1_SPOT','L1_BASE']) {
    const st = stats[m]; if (!st || !st.cov) { console.log(`  ${m}: NO 1m coverage`); continue; }
    const mMod = mean(st.modR), m0 = mean(st.m1_0), m1 = mean(st.m1_1), m5 = mean(st.m1_5), m15 = mean(st.m1_15), m60 = mean(st.m1_60);
    const slip = st.slSlipBps.length ? `med=${median(st.slSlipBps).toFixed(0)}bp P95=${pctile(st.slSlipBps,0.95).toFixed(0)}bp max=${Math.max(...st.slSlipBps).toFixed(0)}bp` : 'n/a';
    console.log(`\n  [${m}] cov=${st.cov}/${st.total} (${(st.cov/st.total*100).toFixed(0)}%)`);
    console.log(`    Avg leg ret: MODELED=${mMod.toFixed(3)}% | 1m@0m=${m0.toFixed(3)}% | +1m=${m1.toFixed(3)}% | +5m=${m5.toFixed(3)}% | +15m=${m15.toFixed(3)}% | +60m=${m60.toFixed(3)}%`);
    console.log(`    1m vs Mod Δ: ${(m0 - mMod >= 0 ? '+' : '') + (m0 - mMod).toFixed(3)}%/leg (positive = 1m BETTER than conservative modeled!)`);
    console.log(`    SL checks  : modSL=${st.modSl} | 1mSL=${st.m1Sl} (only1m=${st.slOnly1m}, onlyMod=${st.slOnlyMod}) | next-min SL fill slip vs stopPx: ${slip}`);
    console.log(`    Risk/Wicks : MAE med=${median(st.mae).toFixed(1)}% P95=${pctile(st.mae,0.95).toFixed(1)}% MAX=${Math.max(...st.mae).toFixed(1)}% | liqWicks(>=90%)=${st.liqWicks}`);
    if (m === 'C3_LIQ20') {
      console.log('    C3 per-episode 1m audit:');
      for (const [ep, d] of Object.entries(st.c3Eps).sort()) {
        console.log(`      ep ${ep.padEnd(14)} n=${String(d.m1.length).padStart(2)} | Mod=${mean(d.mod).toFixed(2)}% vs 1m=${mean(d.m1).toFixed(2)}% | maxMAE=${Math.max(...d.mae).toFixed(1)}% | liqWicks=${d.liq}`);
      }
    }
  }

  // BONUS: Fast Intraday Taker-Buy CVD Test (40 Liquid Coins, 2025-07 -> 2026-11, 14bp RT!)
  console.log('\n=== BONUS: FAST INTRADAY TAKER-BUY CVD L/S (40 liquid coins, 14bp RT, 2025-07..2026-11) ===');
  const runFast = (lbH, holdH) => {
    const rets = []; let eq = 1, pk = 1, dd = 0;
    for (let ts = WIN_START + 24 * HOUR_MS; ts + holdH * HOUR_MS <= WIN_END; ts += holdH * HOUR_MS) {
      const scored = [];
      for (const { sym, hMap } of fastBars) {
        let sm = 0, c = 0;
        for (let k = 0; k < lbH; k++) {
          const b = hMap.get(ts - k * HOUR_MS);
          if (b && b[5] > 0) { sm += (2 * b[6] - b[5]) / b[5]; c++; }
        }
        const e = hMap.get(ts + HOUR_MS)?.[1], x = hMap.get(ts + holdH * HOUR_MS)?.[4];
        if (c >= lbH && e > 0 && x > 0) scored.push({ s: sm / c, r: x / e - 1 });
      }
      if (scored.length < 20) continue;
      scored.sort((a, b) => a.s - b.s);
      const k = Math.floor(scored.length * 0.2);
      const avgS = -mean(scored.slice(0, k).map(x => x.r));
      const avgL = mean(scored.slice(-k).map(x => x.r));
      const net = 0.5 * (avgL + avgS) - 0.0014; // exact 14bp RT taker fee!
      eq *= (1 + net); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
      rets.push(net);
    }
    const sr = std(rets) > 0 ? mean(rets) / std(rets) * Math.sqrt((365 * 24) / holdH) : 0;
    console.log(`  FAST_CVD lb=${String(lbH).padStart(2)}h hold=${String(holdH).padStart(2)}h | n=${String(rets.length).padStart(4)} | $10k->$${String(Math.round(10000*eq)).padStart(6)} | DD ${(dd*100).toFixed(1).padStart(5)}% | SR ${sr.toFixed(2).padStart(5)} | avg ${(mean(rets)*10000).toFixed(1)}bps/reb`);
  };
  for (const [lb, h] of [[1,1],[1,4],[4,4],[4,12],[4,24],[12,12],[12,24],[24,24],[24,72],[72,168]]) runFast(lb, h);
  console.log('\n=== 1M EXECUTION AUDIT COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
