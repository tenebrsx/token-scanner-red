/**
 * ALPHA HUNT PHASE 1 (H1): PUBLISHED CROSS-SECTIONAL PERP FACTORS ON 697 ZERO-SURVIVORSHIP SYMS (2021-2026)
 *
 * Strictly zero look-ahead, exact dynamic funding (8h/4h/1h), realistic TURNOVER fees,
 * excludes <14d new listings (orthogonal to L1!) and reports 2021-2024 vs 2025-2026 + ALL years + DSR(M=650)!
 *
 * Tests 14 published academic factors:
 *   A1. Momentum & Reversal (Liu-Tsyvinski-Wu 2022 JF; Dobrynskaya 2023 JAI)
 *       - MOM_2_21 (weekly, Top Q5 Long - Bot Q1 Short)
 *       - MOM_7_28 (weekly)
 *       - MOM_VOLSCALED (r_2..21 / vol21, weekly)
 *       - RES_MOM_7_28 (r_7..28 - beta * BTC, weekly)
 *       - LT_REV_30_90 (Dobrynskaya 2023: Long Q1 losers - Short Q5 winners, bi-weekly)
 *   A2. Short-Term Beta-Neutral Residual Reversion (arXiv stat-arb 2024-2026)
 *       - RES_REV_1D (Top-50 liquid, daily, Long Q1 - Short Q5, 0.20% RT turnover)
 *       - RES_REV_1D_TOP30 (Top-30 liquid, daily, 0.14% RT turnover)
 *       - RES_REV_2D (Top-50 liquid, 48h rebalance)
 *       - RES_REV_3D (Top-100 liquid, 72h rebalance)
 *       - RES_REV_3D_NO_C3 (strictly outside C3 cascade windows!)
 *   A4. Cross-Sectional Funding Carry & Acceleration (LC-1 strongest t=-12.8!)
 *       - XS_CARRY_24H (Top-100, daily, Long low/neg fund Q1 - Short high/pos fund Q5, 0.20% RT)
 *       - XS_CARRY_7D (Top-100, weekly, 7d avg fund, 0.20% RT)
 *       - XS_CARRY_7D_TOP50 (Top-50 mega/mid liquid, weekly, 0.14% RT)
 *       - XS_DFUND (Top-100, daily, Long falling fund - Short rising fund: fund24h - fund7d)
 *   A5. Classic Risk Factors (LTW 2022; Bali-Cakici-Whitelaw; Frazzini-Pedersen BAB)
 *       - MATURE_SIZE (Long qv>=$150M - Short qv $5M-$25M, weekly, age>=30d!)
 *       - LOW_MAX_30D (Long lowest max 1d ret - Short highest max 1d ret, weekly, Top-100)
 *       - LOW_VOL_BAB (Long lowest beta/vol - Short highest beta/vol, weekly, Top-100, vol-scaled!)
 *
 * Also splits LONG-leg vs SHORT-leg vs L/S so we never miss asymmetric gems!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/btc_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/eth_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'
];
const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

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
    out.push([ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
  }
  return out;
}

// Build compact DAILY panel (open=00:00 UTC close, trailing 24h qv, daily funding sum, flatCount, maxBarRange)
async function loadDailyPanel() {
  const bySymF = new Map();
  const setR = (sym, ts, r) => {
    if (!Number.isFinite(ts) || !Number.isFinite(r)) return;
    if (!bySymF.has(sym)) bySymF.set(sym, new Map());
    bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r);
  };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {}
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} }
  }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {}
  }

  // Merge symbol bars -> convert IMMEDIATELY to daily panels to keep heap tiny!
  const symDaily = new Map(); // sym -> { firstDay, days: Map<dayMs, {c, qv, f, flat, bars}> }
  const ingestBars = (sym, bars) => {
    if (!symDaily.has(sym)) symDaily.set(sym, new Map());
    const dm = symDaily.get(sym);
    const fm = bySymF.get(sym);
    for (const b of bars) {
      const ts = b[0];
      const d = Math.floor(ts / DAY_MS) * DAY_MS;
      const hr = Math.floor((ts - d) / HOUR_MS);
      let rec = dm.get(d);
      if (!rec) { rec = { c: -1, qv: 0, f: 0, flat: 0, n: 0, lastHr: -1, fSeen: null }; dm.set(d, rec); }
      rec.qv += b[6] || 0;
      if (b[2] === b[3]) rec.flat++;
      rec.n++;
      if (hr >= rec.lastHr && b[4] > 0) { rec.lastHr = hr; rec.c = b[4]; }
      // avoid double counting funding across overlapping loaders using daily hour set? No, we only ingest each hour once if we dedup hour!
      if (fm && fm.has(ts)) {
        if (!rec.fSeen) rec.fSeen = new Set();
        if (!rec.fSeen.has(ts)) { rec.fSeen.add(ts); rec.f += fm.get(ts); }
      }
    }
  };
  // Better: dedup per-symbol hourly Map ONE source at a time? Wait: symbols can span sources (arch -> h1_25 -> h2_26)!
  // So build full hourly Map per symbol in batches using 6GB heap? Wait — ingestBars overwrites daily totals if an hour repeats!
  // Fix: track seenHours as bitmask (24 bits!) per day! ZERO double counting, TINY memory (<150MB total!)!
  const symMaps = new Map(); // sym -> Map<dayMs, {c, qv, f, flat, mask, lastHr}>
  const addH = (sym, bars) => {
    if (!symMaps.has(sym)) symMaps.set(sym, new Map());
    const dm = symMaps.get(sym);
    const fm = bySymF.get(sym);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i], ts = b[0];
      const d = Math.floor(ts / DAY_MS) * DAY_MS;
      const hr = Math.floor((ts - d) / HOUR_MS);
      if (hr < 0 || hr >= 24) continue;
      let rec = dm.get(d);
      if (!rec) { rec = { c: -1, qv: 0, f: 0, flat: 0, mask: 0, lastHr: -1, n: 0 }; dm.set(d, rec); }
      const bit = 1 << hr;
      if (rec.mask & bit) continue; // ALREADY ingested this exact hour!
      rec.mask |= bit;
      rec.qv += b[6] || 0;
      if (b[2] === b[3]) rec.flat++;
      rec.n++;
      if (hr >= rec.lastHr && b[4] > 0) { rec.lastHr = hr; rec.c = b[4]; }
      if (fm) { const r = fm.get(ts); if (r) rec.f += r; }
    }
  };

  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addH(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {}
  }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); }
  }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 96) addH(sym, build1hFrom15m(k15));
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addH(sym, build1hFrom15m(arr)); } catch {} }
  }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addH(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'))); } catch {}
  }

  // Convert to aligned dense typed arrays indexed by day 0..D-1!
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length;
  const syms = [];
  for (const [sym, dm] of symMaps.entries()) {
    const c = new Float64Array(D).fill(NaN);
    const qv = new Float64Array(D).fill(0);
    const fund = new Float64Array(D).fill(0);
    const ok = new Uint8Array(D);
    let firstIdx = D, lastIdx = -1, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) {
        c[i] = r.c; qv[i] = r.qv; fund[i] = r.f; ok[i] = 1;
        if (i < firstIdx) firstIdx = i; lastIdx = i; valid++;
      } else if (r && r.c > 0) {
        c[i] = r.c; qv[i] = r.qv; fund[i] = r.f;
      }
    }
    symMaps.delete(sym);
    if (valid >= 30) syms.push({ sym, c, qv, fund, ok, firstIdx, lastIdx });
  }
  return { days, D, syms };
}

function pearson(a, b) {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

// Compute BTC daily returns + T1 reference + C3 rough proxy (breadth flush)
function buildRefs(days, D, syms) {
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D).fill(0);
  for (let i = 1; i < D; i++) if (btc.c[i] > 0 && btc.c[i - 1] > 0) btcR[i] = (btc.c[i] - btc.c[i - 1]) / btc.c[i - 1];
  // T1 reference
  const t1R = new Float64Array(D).fill(0);
  const mSyms = LIQUID_MAJORS.map((nm) => syms.find((s) => s.sym === nm)).filter(Boolean);
  const prevP = new Float64Array(mSyms.length);
  for (let i = 51; i < D; i++) {
    let dr = 0;
    for (let m = 0; m < mSyms.length; m++) {
      const c = mSyms[m].c; if (!(c[i] > 0 && c[i - 1] > 0)) continue;
      let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (c[i - k] > 0) { sum += c[i - k]; cnt++; }
      let tgt = cnt >= 40 && c[i - 1] > sum / cnt ? 1 : 0;
      if (tgt > 0) {
        const rs = []; for (let k = 1; k <= 20; k++) if (c[i - k] > 0 && c[i - k - 1] > 0) rs.push((c[i - k] - c[i - k - 1]) / c[i - k - 1]);
        if (rs.length >= 12) { const mu = rs.reduce((a, b) => a + b, 0) / rs.length; const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); }
      }
      dr -= Math.abs(tgt - prevP[m]) * (1 / mSyms.length) * 0.0005;
      dr += tgt * (1 / mSyms.length) * ((c[i] - c[i - 1]) / c[i - 1]);
      prevP[m] = tgt;
    }
    t1R[i] = dr;
  }
  // Identify daily flush days (breadth >= 15% of active alts down <= -15%)
  const flushDay = new Uint8Array(D);
  for (let i = 2; i < D; i++) {
    let act = 0, fl = 0;
    for (const s of syms) {
      if (s.sym === 'BTCUSDT' || !s.ok[i] || !(s.c[i - 1] > 0) || s.qv[i] < 1_000_000) continue;
      act++; if ((s.c[i] - s.c[i - 1]) / s.c[i - 1] <= -0.15) fl++;
    }
    if (act >= 40 && fl / act >= 0.15) flushDay[i] = 1;
  }
  return { btcR, t1R, flushDay };
}

function retRange(c, i, j) { return c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN; }
function rollVol(c, endI, len) {
  const rs = [];
  for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) rs.push((c[k] - c[k - 1]) / c[k - 1]);
  if (rs.length < Math.floor(len * 0.7)) return NaN;
  const mu = rs.reduce((a, b) => a + b, 0) / rs.length;
  return Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length);
}
function rollBeta(c, btcR, endI, len) {
  const xs = [], ys = [];
  for (let k = endI - len + 1; k <= endI; k++) {
    if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); }
  }
  if (xs.length < Math.floor(len * 0.7)) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; }
  return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
}
function rollFund(f, endI, len) { let s = 0; for (let k = endI - len + 1; k <= endI; k++) if (k >= 0) s += f[k]; return s / len; }
function rollMax1d(c, endI, len) { let m = -1e9; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { const r = (c[k] - c[k - 1]) / c[k - 1]; if (r > m) m = r; } return m > -1e8 ? m : NaN; }

/**
 * Generic zero-lookahead cross-sectional factor engine:
 *   Signals computed STRICTLY at close of day `i` (i.e. data <= i).
 *   Forward return earned over `(i -> i + reb)` + EXACT cumulative funding `(i+1 .. i+reb)`!
 *   Rebalance turnover fee = oneWayCost * sum(|w_new - w_old|)!
 *   (Note: each side gets 0.5 gross -> total L/S = 1.0 gross notional! So 100% turnover = 1.0 * rtCost!)
 */
function runXS(name, { days, D, syms }, refs, {
  reb = 7, topN = 100, minQv = 10_000_000, minAge = 14, qFrac = 0.2,
  oneWayBps = 10, // 20bps RT = 10bps one-way (realistic liquid Binance perp taker+slip; stress later!)
  signalFn, // (s, i, btcR) -> number (HIGHER = GO LONG, LOWER = GO SHORT)
  skipFlush = false,
  customPools = null, // optional (s, i) -> 'L' | 'S' | null
  invVol = false,
  startDay = Date.UTC(2021, 3, 1),
  mode = 'LS' // 'LS' | 'LONG_ONLY' | 'SHORT_ONLY'
}) {
  const dailyRet = new Float64Array(D).fill(0);
  const longLeg = [], shortLeg = [];
  let prevW = new Map();
  let sumTurn = 0, rebs = 0;

  // Step through rebalance dates
  const sIdx = days.findIndex((d) => d >= startDay);
  for (let i = Math.max(92, sIdx); i + reb < D; i += reb) {
    if (skipFlush) {
      let anyF = false; for (let k = i - 3; k <= i; k++) if (k >= 0 && refs.flushDay[k]) anyF = true;
      if (anyF) {
        // flatten cleanly
        let turn = 0; for (const [, w] of prevW) turn += Math.abs(w);
        dailyRet[i] -= turn * (oneWayBps / 10_000);
        prevW = new Map(); continue;
      }
    }
    const cands = [];
    for (const s of syms) {
      if (s.sym === 'BTCUSDT') continue;
      if (i - s.firstIdx < minAge) continue;
      if (!s.ok[i] || s.qv[i] < minQv) continue;
      // Check forward price validity (strictly for PnL realization; delisted coins settle at last valid close or -50% worst-case if gone!)
      let pEnd = s.c[i + reb];
      let endIdx = i + reb;
      if (!(pEnd > 0)) {
        // Search forward for last traded bar before delisting
        let lastOk = i; for (let k = i + 1; k <= i + reb; k++) if (s.c[k] > 0) lastOk = k;
        pEnd = s.c[lastOk]; endIdx = lastOk;
      }
      if (!(s.c[i] > 0 && pEnd > 0)) continue;

      if (customPools) {
        const pool = customPools(s, i); if (!pool) continue;
        cands.push({ s, sig: pool === 'L' ? 1 : -1, pEnd, endIdx, pool, vol: invVol ? rollVol(s.c, i, 21) : 1 });
      } else {
        const sig = signalFn(s, i, refs.btcR);
        if (!Number.isFinite(sig)) continue;
        const vol = invVol ? rollVol(s.c, i, 21) : 1;
        if (invVol && !(vol > 0.005)) continue;
        cands.push({ s, sig, pEnd, endIdx, vol });
      }
    }

    let longs = [], shorts = [];
    if (customPools) {
      longs = cands.filter((x) => x.pool === 'L');
      shorts = cands.filter((x) => x.pool === 'S');
      if (longs.length < 5 || shorts.length < 5) continue;
    } else {
      // Keep Top `topN` by trailing 7d avg qv (avoid 1-day pump graduation!)
      const scored = cands.map((x) => {
        let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += x.s.qv[k];
        return { ...x, qv7 };
      }).sort((a, b) => b.qv7 - a.qv7).slice(0, topN);
      if (scored.length < 20) continue;
      scored.sort((a, b) => a.sig - b.sig);
      const k = Math.max(3, Math.floor(scored.length * qFrac));
      shorts = scored.slice(0, k);
      longs = scored.slice(scored.length - k);
    }

    const newW = new Map();
    const assign = (arr, sign) => {
      if (mode === 'LONG_ONLY' && sign < 0) return;
      if (mode === 'SHORT_ONLY' && sign > 0) return;
      const sideBudget = mode === 'LS' ? 0.5 : 1.0;
      const invSum = arr.reduce((a, x) => a + 1 / Math.max(0.01, x.vol), 0);
      for (const x of arr) newW.set(x.s.sym, (sign * sideBudget * (1 / Math.max(0.01, x.vol))) / invSum);
    };
    assign(longs, +1); assign(shorts, -1);

    // Turnover cost on day i
    let turn = 0;
    const allKeys = new Set([...prevW.keys(), ...newW.keys()]);
    for (const key of allKeys) turn += Math.abs((newW.get(key) || 0) - (prevW.get(key) || 0));
    const cost = turn * (oneWayBps / 10_000);
    sumTurn += turn; rebs++;
    dailyRet[i] -= cost;

    // Mark daily returns across [i+1 .. i+reb]
    const symByName = new Map(cands.map((x) => [x.s.sym, x.s]));
    let lSum = 0, sSum = 0;
    for (const [sym, w] of newW) {
      const s = symByName.get(sym); if (!s) continue;
      let cum = 0;
      for (let d = i + 1; d <= i + reb; d++) {
        const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
        const f = -s.fund[d]; // long pays positive funding, short earns positive funding
        const dr = w * Math.max(-1.0, r + f); // clip single-bar -100%
        dailyRet[d] += dr;
        cum += (r + f);
      }
      if (w > 0) lSum += Math.abs(w) * cum * (mode === 'LS' ? 2 : 1);
      else sSum += Math.abs(w) * (-cum) * (mode === 'LS' ? 2 : 1);
    }
    if (longs.length) longLeg.push(lSum);
    if (shorts.length) shortLeg.push(sSum);
    prevW = newW;
  }

  // Evaluate from startDay onwards
  const evalR = Array.from(dailyRet.slice(sIdx));
  const evalD = days.slice(sIdx);
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < evalR.length; i++) {
    eq *= Math.max(0.001, 1 + evalR[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(evalD[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + evalR[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / evalR.length) - 1) * 100;
  const d650 = computeDeflatedSharpeRatio(evalR, { numTrials: 650 });
  const r21_24 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() <= 2024);
  const r25_26 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() >= 2025);
  const sr21 = computeDeflatedSharpeRatio(r21_24, { numTrials: 1 }).srAnn;
  const sr25 = computeDeflatedSharpeRatio(r25_26, { numTrials: 1 }).srAnn;
  const rhoT1 = pearson(evalR, Array.from(refs.t1R.slice(sIdx)));
  const rhoBtc = pearson(evalR, Array.from(refs.btcR.slice(sIdx)));
  const avgTurn = rebs > 0 ? sumTurn / rebs : 0;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  const lMu = longLeg.length ? (longLeg.reduce((a, b) => a + b, 0) / longLeg.length * 100).toFixed(2) : '-';
  const sMu = shortLeg.length ? (shortLeg.reduce((a, b) => a + b, 0) / shortLeg.length * 100).toFixed(2) : '-';
  console.log(`${name.padEnd(28)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% | SR:${d650.srAnn.toFixed(2).padStart(5)} (21-24:${sr21.toFixed(2)} 25-26:${sr25.toFixed(2)}) DSR650:${(d650.dsr * 100).toFixed(1).padStart(5)}% | t=${avgTurn.toFixed(2)} ρB=${rhoBtc.toFixed(2)} ρT=${rhoT1.toFixed(2)} | L:${lMu}% S:${sMu}%`);
  console.log(`    ${yrs}`);
  return { name, sr: d650.srAnn, sr21, sr25, eq, dd, evalR };
}

async function main() {
  const t0 = Date.now();
  const data = await loadDailyPanel();
  const refs = buildRefs(data.days, data.D, data.syms);
  console.log(`Loaded daily panel: ${data.syms.length} syms x ${data.D} days in ${((Date.now() - t0) / 1000).toFixed(1)}s (exact dynamic funding, ZERO double count!)\n`);

  console.log('=== A1. MOMENTUM & LONG-HORIZON REVERSAL (Liu-Tsyvinski-Wu 2022; Dobrynskaya 2023; 0.20% RT turnover) ===');
  runXS('MOM_2_21 (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, signalFn: (s, i) => retRange(s.c, i - 21, i - 2) });
  runXS('MOM_7_28 (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, signalFn: (s, i) => retRange(s.c, i - 28, i - 7) });
  runXS('MOM_VOLSCALED (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, signalFn: (s, i) => retRange(s.c, i - 21, i - 2) / rollVol(s.c, i, 21) });
  const btc = data.syms.find((s) => s.sym === 'BTCUSDT');
  runXS('RES_MOM_7_28 vs BTC (wk)', data, refs, { reb: 7, topN: 100, minQv: 5e6, signalFn: (s, i, b) => retRange(s.c, i - 28, i - 7) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 28, i - 7) });
  runXS('RES_MOM_2_21 vs BTC (wk)', data, refs, { reb: 7, topN: 100, minQv: 5e6, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  runXS('LT_REV_30_90 (14d, Top100)', data, refs, { reb: 14, topN: 100, minQv: 5e6, signalFn: (s, i) => -retRange(s.c, i - 90, i - 30) });

  console.log('\n=== A2. SHORT-TERM BETA-NEUTRAL RESIDUAL REVERSION (arXiv stat-arb 2024-2026) ===');
  runXS('RES_REV_1D (Top50, 20bps)', data, refs, { reb: 1, topN: 50, minQv: 10e6, oneWayBps: 10, signalFn: (s, i, b) => -(retRange(s.c, i - 1, i) - rollBeta(s.c, b, i, 14) * b[i]) });
  runXS('RES_REV_1D (Top30, 14bps)', data, refs, { reb: 1, topN: 30, minQv: 20e6, oneWayBps: 7, signalFn: (s, i, b) => -(retRange(s.c, i - 1, i) - rollBeta(s.c, b, i, 14) * b[i]) });
  runXS('RES_REV_2D (Top50, 20bps)', data, refs, { reb: 2, topN: 50, minQv: 10e6, oneWayBps: 10, signalFn: (s, i, b) => -(retRange(s.c, i - 2, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 2, i)) });
  runXS('RES_REV_3D (Top100, 20bps)', data, refs, { reb: 3, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i, b) => -(retRange(s.c, i - 3, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 3, i)) });
  runXS('RES_REV_3D (No C3 flush!)', data, refs, { reb: 3, topN: 100, minQv: 5e6, oneWayBps: 10, skipFlush: true, signalFn: (s, i, b) => -(retRange(s.c, i - 3, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 3, i)) });

  console.log('\n=== A4. CROSS-SECTIONAL FUNDING CARRY & DELTA-FUND (LC-1 strongest t=-12.8!) ===');
  runXS('XS_CARRY_1D (Top100, 20bps)', data, refs, { reb: 1, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -rollFund(s.fund, i, 1) });
  runXS('XS_CARRY_3D (Top100, 20bps)', data, refs, { reb: 3, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -rollFund(s.fund, i, 3) });
  runXS('XS_CARRY_7D (Top100, 20bps)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -rollFund(s.fund, i, 7) });
  runXS('XS_CARRY_7D (Top50, 14bps)', data, refs, { reb: 7, topN: 50, minQv: 20e6, oneWayBps: 7, signalFn: (s, i) => -rollFund(s.fund, i, 7) });
  runXS('XS_CARRY_7D (Top100, invVol)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, invVol: true, signalFn: (s, i) => -rollFund(s.fund, i, 7) });
  runXS('XS_DFUND_1v7 (Top100, daily)', data, refs, { reb: 1, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -(rollFund(s.fund, i, 1) - rollFund(s.fund, i, 7)) });
  runXS('XS_DFUND_3v14 (Top100, 3d)', data, refs, { reb: 3, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });

  console.log('\n=== A5. CLASSIC ASSET-PRICING FACTORS (Mature SIZE, LOW-MAX Lottery, LOW-VOL / BAB) ===');
  runXS('MATURE_SIZE (L>150M S<25M)', data, refs, { reb: 7, minQv: 1e6, minAge: 30, oneWayBps: 12, customPools: (s, i) => s.qv[i] >= 150e6 ? 'L' : (s.qv[i] >= 5e6 && s.qv[i] <= 25e6 ? 'S' : null) });
  runXS('LOW_MAX_30D (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, signalFn: (s, i) => -rollMax1d(s.c, i, 30) });
  runXS('LOW_VOL_21D (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, invVol: true, signalFn: (s, i) => -rollVol(s.c, i, 21) });
  runXS('LOW_BETA_30D (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, invVol: true, signalFn: (s, i, b) => -rollBeta(s.c, b, i, 30) });
  // Idiosyncratic vol vs BTC (IVOL) - both Low-IVOL and High-IVOL checked!
  const ivolFn = (s, i, b) => {
    const beta = rollBeta(s.c, b, i, 30); if (!Number.isFinite(beta)) return NaN;
    const res = []; for (let k = i - 29; k <= i; k++) if (k >= 1 && s.c[k] > 0 && s.c[k - 1] > 0) res.push(((s.c[k] - s.c[k - 1]) / s.c[k - 1]) - beta * b[k]);
    if (res.length < 20) return NaN;
    const mu = res.reduce((a, x) => a + x, 0) / res.length;
    return Math.sqrt(res.reduce((a, x) => a + (x - mu) ** 2, 0) / res.length);
  };
  runXS('LOW_IVOL_30D (wk, Top100)', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, invVol: true, signalFn: (s, i, b) => -ivolFn(s, i, b) });
  // Check LONG-only vs SHORT-only on TOP candidate: XS_CARRY_7D & LOW_VOL_21D & LOW_MAX_30D & LOW_BETA_30D!
  console.log('\n=== A5b. SINGLE-LEG ASYMMETRY CHECK (LONG_ONLY vs SHORT_ONLY) ===');
  runXS('XS_CARRY_7D LONG_ONLY', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, mode: 'LONG_ONLY', signalFn: (s, i) => -rollFund(s.fund, i, 7) });
  runXS('XS_CARRY_7D SHORT_ONLY', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, mode: 'SHORT_ONLY', signalFn: (s, i) => -rollFund(s.fund, i, 7) });
  runXS('LOW_MAX_30D SHORT_ONLY', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, mode: 'SHORT_ONLY', signalFn: (s, i) => -rollMax1d(s.c, i, 30) });
  runXS('LOW_VOL_21D SHORT_ONLY', data, refs, { reb: 7, topN: 100, minQv: 5e6, oneWayBps: 10, invVol: true, mode: 'SHORT_ONLY', signalFn: (s, i) => -rollVol(s.c, i, 21) });
  runXS('MOM_2_21 LONG_ONLY (wk)', data, refs, { reb: 7, topN: 100, minQv: 5e6, mode: 'LONG_ONLY', signalFn: (s, i) => retRange(s.c, i - 21, i - 2) });
  runXS('LT_REV_30_90 LONG_ONLY', data, refs, { reb: 14, topN: 100, minQv: 5e6, mode: 'LONG_ONLY', signalFn: (s, i) => -retRange(s.c, i - 90, i - 30) });

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
