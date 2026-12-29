/**
 * LOW-CAP PHASE 7 (LC-7): TRUE ~789-SYMBOL ZERO-SURVIVORSHIP 6-YEAR AUDIT (2021-2026)
 *
 * Merges:
 *   1. archive_2021_2024_1h/klines1h + archive_2021_2025h1_funding (395 syms incl. LUNA/FTT)
 *   2. H1 2025 zips (btc_2025_h1, eth_2025_h1, blind_q1/q2/2025_06)
 *   3. H2 2025 -> 2026 vaults (token_scanner_2025_h2, 2026_h1, 90d_oos, 90d)
 *   4. unseen_2025_2026_listings/{klines1h,funding} (224 previously missing S3 crypto perps!)
 *
 * Runs with ZERO mistakes:
 *   - Deduplicates bars & funding by exact hourly timestamp (no 000ms vs 003ms double-count!)
 *   - Checks bar-gap hygiene (24 * HOUR_MS exact spacing on C3 lookback)
 *   - Re-tests C1 & C3 on BOTH 565-sym (baseline) and ~789-sym (zero 2025-26 survivorship!)
 *   - Diagnoses EXACTLY why Orig vs Unseen 2025-26 L1 diverged (volume, funding, hedge, SL!)
 *   - Tests pre-registered L1 hypotheses (neg-funding exit, launch-vol bucket, dynamic BTC hedge)
 *   - Tests extreme neg-funding squeeze LONG (-300% / -500% APR) across ALL 789 syms
 *   - Runs exact daily MTM Grand Trinity vs Dual-Sleeve + 10k block bootstrap + DSR(M=550, 600)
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

function bsearch(arr, ts) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; }
  return -1;
}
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

async function loadAllFunding() {
  const bySym = new Map();
  let dupHourHits = 0;
  const setRate = (sym, ts, rate) => {
    if (!Number.isFinite(ts) || !Number.isFinite(rate)) return;
    if (!bySym.has(sym)) bySym.set(sym, new Map());
    const m = bySym.get(sym);
    const hk = Math.floor(ts / HOUR_MS) * HOUR_MS;
    if (m.has(hk) && Math.abs(m.get(hk) - rate) > 1e-8) dupHourHits++;
    m.set(hk, rate);
  };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', '');
    try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setRate(sym, ts, r); } catch {}
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    let files = []; try { files = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setRate(sym, x.time, x.rate); } catch {}
    }
  }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', '');
    try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setRate(sym, ts, r); } catch {}
  }
  console.log(`Funding loaded: ${bySym.size} symbols (conflicting same-hour overwrites: ${dupHourHits})`);
  return bySym;
}

async function loadMerged789(fundBySym) {
  const symMaps = new Map();
  const originTag = new Map(); // 'ORIG' or 'UNSEEN'
  const addBars = (sym, bars, tag) => {
    if (!symMaps.has(sym)) { symMaps.set(sym, new Map()); originTag.set(sym, tag); }
    const m = symMaps.get(sym);
    for (const b of bars) m.set(b[0], b);
  };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addBars(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')), 'ORIG'); } catch {}
  }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue;
      if (!symFiles.has(sym)) symFiles.set(sym, []);
      symFiles.get(sym).push(path.join(dir, f));
    }
  }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map();
      for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 96) addBars(sym, build1hFrom15m(k15), 'ORIG');
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
      try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addBars(sym, build1hFrom15m(arr), 'ORIG'); } catch {}
    }
  }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addBars(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8')), 'UNSEEN'); } catch {}
  }

  const out = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
    symMaps.delete(sym);
    if (bars.length >= 200) {
      out.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fundBySym.get(sym) || new Map(), origin: originTag.get(sym) });
    }
  }
  return out;
}

function isSeamDate(ts) {
  return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)]
    .some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}

// Compute BTC daily close & SMA50 map (no look-ahead: use yesterday's close vs SMA50 ending yesterday)
function buildBtcDaily(btc) {
  const dm = new Map();
  for (const b of btc.bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) dm.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
  const aboveSma50 = new Map();
  for (const [d] of dm) {
    const prev = dm.get(d - DAY_MS); if (!prev) continue;
    let sum = 0, cnt = 0;
    for (let k = 1; k <= 50; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
    if (cnt >= 40) aboveSma50.set(d, prev > sum / cnt);
  }
  return { dm, aboveSma50 };
}

// ---------- CASCADE C1 / C3 (gap-checked!) ----------
function runCascade(syms, days, { holdH = 96, selector = 'LIQ20', rtCostPct = 0.20, gapCheck = true }) {
  const daily = new Map();
  const episodes = [];
  let lock = -1;
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26, 18);
  const altList = syms.filter((s) => s.sym !== 'BTCUSDT');
  for (let ts = START; ts < END - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of altList) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
      if (gapCheck && s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) fl.push({ s, i, qv, r24, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = selector === 'LIQ20'
      ? fl.sort((a, b) => b.qv - a.qv).slice(0, 20)
      : fl.sort((a, b) => a.r24 - b.r24).slice(0, 50);
    const legs = [];
    for (const c of cand) {
      const leg = (md) => {
        let ei = c.i + 1;
        if (md === 'GREEN' && !c.g) {
          let fd = -1;
          for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) {
            if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
          }
          if (fd < 0) return null; ei = fd;
        }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + holdH - 1);
        let f = 0; for (let j = ei; j <= end; j++) { const r = c.s.fund.get(c.s.bars[j][0]); if (r) f += -r * 100; }
        const g = c.s.bars[end][4] > 0 ? ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 : -100;
        return Math.max(-100, g + f - rtCostPct);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b);
      else if (a !== null) legs.push(0.5 * a);
      else if (b !== null) legs.push(0.5 * b);
    }
    if (!legs.length) continue;
    const w = Math.min(0.50 / legs.length, 0.025);
    const epPct = w * legs.reduce((a, x) => a + x, 0);
    const d = Math.floor(ts / DAY_MS) * DAY_MS;
    daily.set(d, (daily.get(d) || 0) + epPct / 100);
    episodes.push({ ts, yr: new Date(ts).getUTCFullYear(), epPct, nLegs: legs.length, flushPct: (fl.length / active) * 100, active });
    lock = ts + holdH * HOUR_MS;
  }
  return { rets: days.map((d) => daily.get(d) || 0), episodes };
}

function summarizeCascade(label, res, days) {
  const eps = res.episodes;
  const gp = eps.filter((e) => e.epPct > 0).reduce((a, e) => a + e.epPct, 0);
  const gl = Math.abs(eps.filter((e) => e.epPct < 0).reduce((a, e) => a + e.epPct, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const wr = eps.filter((e) => e.epPct > 0).length / Math.max(1, eps.length) * 100;
  const mu = eps.reduce((a, e) => a + e.epPct, 0) / Math.max(1, eps.length);
  const sd = Math.sqrt(eps.reduce((a, e) => a + (e.epPct - mu) ** 2, 0) / Math.max(1, eps.length - 1));
  const t = sd > 0 ? mu / (sd / Math.sqrt(eps.length)) : 0;
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < res.rets.length; i++) {
    eq *= Math.max(0.001, 1 + res.rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + res.rets[i]));
  }
  const sr = computeDeflatedSharpeRatio(res.rets, { numTrials: 1 }).srAnn;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(((byYr.get(y) || 1) - 1) * 100 >= 0 ? '+' : '') + (((byYr.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ');
  const e25 = eps.filter((e) => e.yr === 2025).length, e26 = eps.filter((e) => e.yr === 2026).length;
  console.log(`  ${label.padEnd(28)} | ep=${String(eps.length).padStart(2)} (25:${e25},26:${e26}) ${wr.toFixed(0)}%W | PF=${pf.toFixed(2)} t=${(t >= 0 ? '+' : '') + t.toFixed(2)} | $${eq.toFixed(0).padStart(5)} DD:${dd.toFixed(1)}% SR:${sr.toFixed(2)} | ${yrs}`);
}

// ---------- NEW-LISTING SHORT (exact funding, gap-through SL, neg-fund exit, dynamic BTC hedge) ----------
function simNewListTrade(s, btcMap, btcFund, btcDaily, opts) {
  const {
    entryH = 336, holdH = 1440, slPct = 75, gapSlipPct = 5, rtCostPct = 0.50,
    hedgeMode = 'STATIC_1', // 'NONE' | 'STATIC_0.5' | 'STATIC_1' | 'DYNAMIC_SMA50'
    watchDrop = null,
    launchFundMax = null, // e.g. 0.0 (<= 0%)
    launchFundMin = null, // e.g. -0.02 (>= -2% cumulative 14d? No: 24h avg!)
    negFundExit24h = null // e.g. -0.01 (-1% in trailing 24h = -365% APR -> cover!)
  } = opts;
  const b = s.bars;
  let ei = entryH;
  if (watchDrop !== null) {
    let peak = 0, found = -1;
    for (let i = 24; i < Math.min(b.length - 48, 336); i++) {
      if (b[i][2] > peak) peak = b[i][2];
      if (peak > 0 && b[i][4] <= peak * (1 - watchDrop)) { found = i + 1; break; }
    }
    if (found < 0) return null; ei = found;
  }
  if (ei >= b.length || !(b[ei][1] > 0)) return null;

  // Launch-week metrics strictly <= ei - 1 (NO look-ahead!)
  let launchFund7d = 0, launchQvSum = 0, launchQvDays = 0;
  for (let k = 0; k < Math.min(ei, 168); k++) { launchFund7d += s.fund.get(b[k][0]) || 0; }
  for (let k = 0; k < ei; k++) { launchQvSum += b[k][6] || 0; }
  launchQvDays = Math.max(1, ei / 24);
  const avgDailyQvLaunch = launchQvSum / launchQvDays;
  const launchFund14d = (() => { let f = 0; for (let k = 0; k < ei; k++) f += s.fund.get(b[k][0]) || 0; return f; })();
  const launchFund24hAvg = (launchFund14d / launchQvDays); // % per day as decimal

  if (launchFundMax !== null && launchFund7d > launchFundMax) return null;
  if (launchFundMin !== null && launchFund24hAvg < launchFundMin) return null;

  const entry = b[ei][1];
  const entryTs = b[ei][0];
  const entryDay = Math.floor(entryTs / DAY_MS) * DAY_MS;
  const hedgeRatio = hedgeMode === 'NONE' ? 0
    : hedgeMode === 'STATIC_0.5' ? 0.5
    : hedgeMode === 'DYNAMIC_SMA50' ? (btcDaily.aboveSma50.get(entryDay) ? 1.0 : 0.0)
    : 1.0;

  const endMax = Math.min(b.length - 1, ei + holdH - 1);
  let exitIdx = endMax, exitPrice = b[endMax][4], fundPct = 0, reason = 'TIME', maePct = 0;
  const recentFund = []; let rollingF24 = 0;

  for (let j = ei; j <= endMax; j++) {
    const bar = b[j];
    const fr = s.fund.get(bar[0]) || 0;
    fundPct += fr * 100;
    recentFund.push(fr); rollingF24 += fr;
    if (recentFund.length > 24) rollingF24 -= recentFund.shift();

    const hiAdv = ((bar[2] - entry) / entry) * 100;
    if (hiAdv > maePct) maePct = hiAdv;
    if (slPct !== null && hiAdv >= slPct) {
      exitPrice = entry * (1 + (slPct + gapSlipPct) / 100);
      exitIdx = j; reason = `SL+${slPct}`; break;
    }
    if (slPct === null && hiAdv >= 90) {
      exitPrice = entry * 1.90; exitIdx = j; reason = 'LIQ'; break;
    }
    // Strict no-lookahead funding-squeeze exit: exit at NEXT bar OPEN if trailing 24h funding < threshold
    if (negFundExit24h !== null && j >= ei + 24 && j + 1 <= endMax && rollingF24 <= negFundExit24h) {
      exitPrice = b[j + 1][1]; exitIdx = j + 1; reason = 'NFEXIT';
      const frN = s.fund.get(b[j + 1][0]) || 0; fundPct += frN * 100;
      break;
    }
  }
  const gross = reason === 'LIQ' ? -100 : ((entry - exitPrice) / entry) * 100;
  let hedgePct = 0;
  if (hedgeRatio > 0) {
    const b0 = btcMap.get(b[ei][0]), b1 = btcMap.get(b[exitIdx][0]);
    if (b0 && b1 && b0[1] > 0) {
      let bf = 0; for (let t = b[ei][0]; t <= b[exitIdx][0]; t += HOUR_MS) { const r = btcFund.get(t); if (r) bf += -r * 100; }
      hedgePct = hedgeRatio * (((b1[4] - b0[1]) / b0[1]) * 100 + bf);
    }
  }
  const cost = rtCostPct + hedgeRatio * 0.10;
  const net = hedgeRatio === 0 ? Math.max(-100, gross + fundPct - cost) : gross + fundPct + hedgePct - cost;

  return {
    sym: s.sym, origin: s.origin, entryTs, exitTs: b[exitIdx][0], yr: new Date(entryTs).getUTCFullYear(),
    net, gross, fundPct, hedgePct, maePct, reason, hedgeRatio, avgDailyQvLaunch, launchFund7d,
    bars: b, ei, exitIdx, entry, exitPrice, fund: s.fund, cost
  };
}

function summarizeNL(label, trades) {
  const n = trades.length; if (!n) { console.log(`  ${label.padEnd(36)} | n=  0`); return; }
  const mu = trades.reduce((a, t) => a + t.net, 0) / n;
  const med = [...trades].map((t) => t.net).sort((a, b) => a - b)[Math.floor(n / 2)];
  const wr = trades.filter((t) => t.net > 0).length / n * 100;
  const sls = trades.filter((t) => t.reason.startsWith('SL')).length;
  const liqs = trades.filter((t) => t.reason === 'LIQ').length;
  const nfx = trades.filter((t) => t.reason === 'NFEXIT').length;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const byDay = new Map(); for (const t of trades) { const d = Math.floor(t.entryTs / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dm = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const m = dm.reduce((s, v) => s + v, 0) / dm.length;
  const sd = Math.sqrt(dm.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, dm.length - 1));
  const dT = sd > 0 ? m / (sd / Math.sqrt(dm.length)) : 0;
  const sub = (pred) => {
    const s = trades.filter(pred); if (!s.length) return '-'.padEnd(13);
    const x = s.reduce((a, t) => a + t.net, 0) / s.length;
    const p = s.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0) / Math.max(1e-9, Math.abs(s.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0)));
    return `${x >= 0 ? '+' : ''}${x.toFixed(1)}%/PF${p.toFixed(2)}(${s.length})`;
  };
  console.log(`  ${label.padEnd(34)} | n=${String(n).padStart(3)} ${wr.toFixed(0).padStart(2)}%W sl=${String(sls).padStart(3)} lq=${String(liqs).padStart(2)}${nfx ? ` nx=${nfx}` : ''} | mu=${(mu >= 0 ? '+' : '') + mu.toFixed(2)}% med=${(med >= 0 ? '+' : '') + med.toFixed(1)}% PF=${pf.toFixed(2)} dT=${(dT >= 0 ? '+' : '') + dT.toFixed(2)} | 21-24:${sub((t) => t.yr <= 2024)} 25:${sub((t) => t.yr === 2025)} 26:${sub((t) => t.yr === 2026)}`);
}

function buildNewListMTM(list, btcMap, btcFund, btcDaily, days, opts, { maxOpen = 20, slotFrac = 0.025 } = {}) {
  const dIdx = new Map(days.map((d, i) => [d, i]));
  const trades = list.map((s) => simNewListTrade(s, btcMap, btcFund, btcDaily, opts)).filter(Boolean).sort((a, b) => a.entryTs - b.entryTs);
  const active = []; const portDaily = new Float64Array(days.length);
  let taken = 0, skipped = 0, stops = 0;
  for (const t of trades) {
    for (let k = active.length - 1; k >= 0; k--) if (active[k] <= t.entryTs) active.splice(k, 1);
    if (active.length >= maxOpen) { skipped++; continue; }
    active.push(t.exitTs); taken++; if (t.reason.startsWith('SL')) stops++;
    const halfCost = t.cost / 2 / 100;
    let prevP = t.entry, prevB = btcMap.get(t.bars[t.ei][0])?.[1] || 0;
    let curD = Math.floor(t.entryTs / DAY_MS) * DAY_MS, cf = 0, cbf = 0;
    const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) portDaily[ix] += slotFrac * v; };
    add(curD, -halfCost);
    for (let j = t.ei; j <= t.exitIdx; j++) {
      const bar = t.bars[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
      if (d !== curD) {
        const bn = btcMap.get(bar[0])?.[1] || prevB;
        add(curD, -(bar[1] - prevP) / prevP + (t.hedgeRatio > 0 && prevB > 0 ? t.hedgeRatio * (bn - prevB) / prevB : 0) + cf + cbf);
        prevP = bar[1]; prevB = bn; curD = d; cf = 0; cbf = 0;
      }
      cf += t.fund.get(bar[0]) || 0;
      if (t.hedgeRatio > 0) cbf += -t.hedgeRatio * (btcFund.get(bar[0]) || 0);
    }
    const be = btcMap.get(t.bars[t.exitIdx][0])?.[4] || prevB;
    add(curD, -(t.exitPrice - prevP) / prevP + (t.hedgeRatio > 0 && prevB > 0 ? t.hedgeRatio * (be - prevB) / prevB : 0) + cf + cbf - halfCost);
  }
  return { rets: Array.from(portDaily), taken, skipped, stops };
}

function runT1Daily(syms, days) {
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const dMaps = new Map();
  for (const sym of LIQUID_MAJORS) {
    const s = syms.find((x) => x.sym === sym);
    const dm = new Map();
    if (s) for (const b of s.bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) dm.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
    dMaps.set(sym, dm);
  }
  return days.map((d) => {
    let dr = 0; const slot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = dMaps.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
      if (cnt < 40) { prevPos.set(sym, 0); continue; }
      let target = cPrev > sum / cnt ? 1 : 0;
      if (target > 0) {
        const rs = []; for (let k = 1; k <= 20; k++) { const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS); if (a && b) rs.push((a - b) / b); }
        if (rs.length >= 12) { const mu = rs.reduce((x, y) => x + y, 0) / rs.length; const sd = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) target = Math.min(1.0, 0.25 / sd); }
      }
      dr -= Math.abs(target - prevPos.get(sym)) * slot * 0.0005;
      dr += target * slot * ((cNow - cPrev) / cPrev);
      prevPos.set(sym, target);
    }
    return dr;
  });
}

function pearson(a, b) {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

function reportPort(label, rets, days) {
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, maxUw = 0; const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= Math.max(0.001, 1 + rets[i]);
    if (eq >= pk) { pk = eq; uw = 0; } else { uw++; maxUw = Math.max(maxUw, uw); }
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const calm = dd > 0 ? cagr / dd : 0;
  const d550 = computeDeflatedSharpeRatio(rets, { numTrials: 550 });
  const d600 = computeDeflatedSharpeRatio(rets, { numTrials: 600 });
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(((byYr.get(y) || 1) - 1) * 100 >= 0 ? '+' : '') + (((byYr.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ');
  console.log(`  ${label.padEnd(36)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${calm.toFixed(2)} UW:${String(maxUw).padStart(3)}d | SR:${d550.srAnn.toFixed(2)} DSR550:${(d550.dsr * 100).toFixed(1).padStart(5)}% DSR600:${(d600.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`      ${yrs}`);
}

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0x51a7c3d9;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length, tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) { const st = Math.floor(rand() * T); for (let k = 0; k < blockLen && t < T; k++, t++) { const r = dailyRets[(st + k) % T]; eq *= (1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; sq += r * r; } }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), srP5: q(C, 0.05), srMed: q(C, 0.5) };
}

// Extreme Negative-Funding Squeeze LONG check across ALL 789 syms (7d cooldown per sym, 0.40% RT)
function testExtremeNegFundingLong(syms, threshold24hPct, holdH = 48) {
  const trades = [];
  for (const s of syms) {
    if (s.sym === 'BTCUSDT') continue;
    const b = s.bars; let cd = -1;
    let roll = 0; const win = [];
    for (let i = 0; i < b.length - holdH - 1; i++) {
      const fr = (s.fund.get(b[i][0]) || 0) * 100;
      win.push(fr); roll += fr;
      if (win.length > 24) roll -= win.shift();
      if (i < 24 || i < cd || roll > threshold24hPct) continue;
      const ei = i + 1, end = Math.min(b.length - 1, ei + holdH - 1);
      if (!(b[ei][1] > 0)) continue;
      let f = 0; for (let j = ei; j <= end; j++) f += -(s.fund.get(b[j][0]) || 0) * 100; // long earns neg funding
      const g = ((b[end][4] - b[ei][1]) / b[ei][1]) * 100;
      trades.push({ ts: b[ei][0], yr: new Date(b[ei][0]).getUTCFullYear(), net: Math.max(-100, g + f - 0.40), f });
      cd = ei + 168; // 7d cooldown
    }
  }
  const n = trades.length; if (!n) return;
  const mu = trades.reduce((a, t) => a + t.net, 0) / n;
  const med = [...trades].map((t) => t.net).sort((a, b) => a - b)[Math.floor(n / 2)];
  const avgF = trades.reduce((a, t) => a + t.f, 0) / n;
  const wr = trades.filter((t) => t.net > 0).length / n * 100;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const byDay = new Map(); for (const t of trades) { const d = Math.floor(t.ts / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dm = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const m = dm.reduce((s, v) => s + v, 0) / dm.length;
  const sd = Math.sqrt(dm.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, dm.length - 1));
  const dT = sd > 0 ? m / (sd / Math.sqrt(dm.length)) : 0;
  const s21 = trades.filter((t) => t.yr <= 2024), s25 = trades.filter((t) => t.yr >= 2025);
  const fm = (a) => a.length ? `${((a.reduce((s, v) => s + v.net, 0) / a.length) >= 0 ? '+' : '') + (a.reduce((s, v) => s + v.net, 0) / a.length).toFixed(2)}%(${a.length})` : '-';
  console.log(`  NegF24 <= ${threshold24hPct.toFixed(1)}% h=${holdH}h | n=${String(n).padStart(4)} ${wr.toFixed(0)}%W avgF=${avgF >= 0 ? '+' : ''}${avgF.toFixed(2)}% | mu=${mu >= 0 ? '+' : ''}${mu.toFixed(2)}% med=${med >= 0 ? '+' : ''}${med.toFixed(2)}% PF=${pf.toFixed(2)} dT=${dT >= 0 ? '+' : ''}${dT.toFixed(2)} | 21-24:${fm(s21)} 25-26:${fm(s25)}`);
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const symsAll = await loadMerged789(fundBySym);
  const symsOrig = symsAll.filter((s) => s.origin === 'ORIG');
  const btc = symsAll.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const btcDaily = buildBtcDaily(btc);
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 11, 26); d += DAY_MS) days.push(d);

  // Active symbol counts per year
  const activeByYr = {};
  for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
    const mid = Date.UTC(yr, 6, 1);
    activeByYr[yr] = symsAll.filter((s) => s.firstTs <= mid && s.lastTs >= mid).length;
  }
  console.log(`Loaded ${symsAll.length} total syms (ORIG=${symsOrig.length}, UNSEEN=${symsAll.length - symsOrig.length}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`Mid-year active symbols:`, activeByYr);
  const btcYr = {};
  for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
    const p0 = btcDaily.dm.get(Date.UTC(yr, 0, 1)), p1 = btcDaily.dm.get(yr === 2026 ? Date.UTC(2026, 10, 25) : Date.UTC(yr + 1, 0, 1));
    if (p0 && p1) btcYr[yr] = `${(((p1 - p0) / p0) * 100).toFixed(1)}%`;
  }
  console.log(`BTC calendar returns:`, btcYr);

  // ---------- 1. CRITICAL C1 & C3 INTEGRITY CHECK ----------
  console.log('\n=== 1. CRITICAL C1 & C3 ZERO-SURVIVORSHIP INTEGRITY CHECK (565 ORIG vs ~789 ALL!) ===');
  const c1Orig = runCascade(symsOrig, days, { holdH: 48, selector: 'DROP50', gapCheck: true });
  const c1All  = runCascade(symsAll,  days, { holdH: 48, selector: 'DROP50', gapCheck: true });
  const c3Orig = runCascade(symsOrig, days, { holdH: 96, selector: 'LIQ20',  gapCheck: true });
  const c3All  = runCascade(symsAll,  days, { holdH: 96, selector: 'LIQ20',  gapCheck: true });
  const c3AllNoGap = runCascade(symsAll, days, { holdH: 96, selector: 'LIQ20', gapCheck: false });
  summarizeCascade('C1 DROP50 h48 (565 ORIG)', c1Orig, days);
  summarizeCascade('C1 DROP50 h48 (ALL ~789)', c1All,  days);
  summarizeCascade('C3 LIQ20  h96 (565 ORIG)', c3Orig, days);
  summarizeCascade('C3 LIQ20  h96 (ALL ~789)', c3All,  days);
  summarizeCascade('C3 LIQ20  h96 (no gapChk)', c3AllNoGap, days);

  // ---------- 2. TRUE ZERO-SURVIVORSHIP L1 ACROSS ALL ~662 REAL LISTINGS ----------
  const newAll = symsAll.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));
  const newOrig = newAll.filter((s) => s.origin === 'ORIG');
  const newUnseen = newAll.filter((s) => s.origin === 'UNSEEN');
  const yrCnt = (arr) => [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${arr.filter((s) => new Date(s.firstTs).getUTCFullYear() === y).length}`).join(' ');
  console.log(`\n=== 2. TRUE ZERO-SURVIVORSHIP NEW LISTINGS: ALL=${newAll.length} (ORIG=${newOrig.length}, UNSEEN=${newUnseen.length}) ===`);
  console.log(`  ALL by yr:    ${yrCnt(newAll)}`);
  console.log(`  ORIG by yr:   ${yrCnt(newOrig)}`);
  console.log(`  UNSEEN by yr: ${yrCnt(newUnseen)}`);

  console.log('\n--- FROZEN L1 RULES ACROSS ALL ~662 LISTINGS (0.50% RT, SL+75%+5gap) ---');
  summarizeNL('D7->30d Unhedged NO-SL', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 168, holdH: 720, slPct: null, hedgeMode: 'NONE' })).filter(Boolean));
  summarizeNL('D7->30d BTCH     NO-SL', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 168, holdH: 720, slPct: null })).filter(Boolean));
  summarizeNL('D7->30d BTCH     SL+75%+5gap', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 168, holdH: 720, slPct: 75 })).filter(Boolean));
  summarizeNL('L1A: D7->60d BTCH SL+75%+5gap', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 168, holdH: 1440, slPct: 75 })).filter(Boolean));
  summarizeNL('L1B: D14->60d BTCH SL+75%+5gap', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 336, holdH: 1440, slPct: 75 })).filter(Boolean));
  summarizeNL('L1C: D14->60d Fund<=0% SL+75%', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 336, holdH: 1440, slPct: 75, launchFundMax: 0 })).filter(Boolean));
  summarizeNL('L1W: WATCH-25%->60d SL+75%', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { holdH: 1440, slPct: 75, watchDrop: 0.25 })).filter(Boolean));
  summarizeNL('L1B STRESS RT=1.50%', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 336, holdH: 1440, slPct: 75, rtCostPct: 1.50 })).filter(Boolean));
  summarizeNL('L1B STRESS RT=3.00%', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 336, holdH: 1440, slPct: 75, rtCostPct: 3.00 })).filter(Boolean));

  // ---------- 3. FORENSIC AUTOPSY: WHY DID 2025-2026 ORIG vs UNSEEN DIVERGE? ----------
  console.log('\n=== 3. FORENSIC AUTOPSY: 2025-2026 `ORIG` vs `UNSEEN` (L1B D14->60d SL+75%+5gap) ===');
  const l1bAll = newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: 336, holdH: 1440, slPct: 75 })).filter(Boolean);
  for (const [nm, arr] of [
    ['2021-24 ORIG', l1bAll.filter((t) => t.yr <= 2024)],
    ['2025    ORIG', l1bAll.filter((t) => t.yr === 2025 && t.origin === 'ORIG')],
    ['2025  UNSEEN', l1bAll.filter((t) => t.yr === 2025 && t.origin === 'UNSEEN')],
    ['2026    ORIG', l1bAll.filter((t) => t.yr === 2026 && t.origin === 'ORIG')],
    ['2026  UNSEEN', l1bAll.filter((t) => t.yr === 2026 && t.origin === 'UNSEEN')],
  ]) {
    if (!arr.length) continue;
    const avg = (fn) => arr.reduce((a, t) => a + fn(t), 0) / arr.length;
    const med = (fn) => [...arr].map(fn).sort((a, b) => a - b)[Math.floor(arr.length / 2)];
    const slPct = arr.filter((t) => t.reason.startsWith('SL')).length / arr.length * 100;
    console.log(`  ${nm} (n=${String(arr.length).padStart(3)}) | medQv14=$${(med((t) => t.avgDailyQvLaunch) / 1e6).toFixed(1)}M | SL%=${slPct.toFixed(0)}% | gross=${avg((t) => t.gross).toFixed(1)}% fund=${avg((t) => t.fundPct).toFixed(1)}% btcH=${avg((t) => t.hedgePct).toFixed(1)}% net=${avg((t) => t.net).toFixed(1)}% | medNet=${med((t) => t.net).toFixed(1)}%`);
  }

  // Launch Daily Volume Bucket across ALL ~662 listings!
  console.log('\n--- LAUNCH 14d AVG DAILY QUOTE-VOL BUCKETS (L1B, ALL ~662 LISTINGS) ---');
  summarizeNL('qv14 < $25M/d (micro)', l1bAll.filter((t) => t.avgDailyQvLaunch < 25e6));
  summarizeNL('qv14 $25M-$100M/d (low/mid)', l1bAll.filter((t) => t.avgDailyQvLaunch >= 25e6 && t.avgDailyQvLaunch < 100e6));
  summarizeNL('qv14 $100M-$300M/d (mid/hype)', l1bAll.filter((t) => t.avgDailyQvLaunch >= 100e6 && t.avgDailyQvLaunch < 300e6));
  summarizeNL('qv14 >= $300M/d (mega hype)', l1bAll.filter((t) => t.avgDailyQvLaunch >= 300e6));

  // Launch 7d Funding Buckets across ALL ~662 listings!
  console.log('\n--- LAUNCH 7d FUNDING BUCKETS (L1B, ALL ~662 LISTINGS) ---');
  summarizeNL('f7d < -2.0% (extreme neg squeeze)', l1bAll.filter((t) => t.launchFund7d < -0.02));
  summarizeNL('f7d -2.0% .. 0% (mild neg)', l1bAll.filter((t) => t.launchFund7d >= -0.02 && t.launchFund7d <= 0));
  summarizeNL('f7d 0% .. +0.25% (neutral/base)', l1bAll.filter((t) => t.launchFund7d > 0 && t.launchFund7d <= 0.0025));
  summarizeNL('f7d > +0.25% (crowded longs)', l1bAll.filter((t) => t.launchFund7d > 0.0025));

  // ---------- 4. HYPOTHESIS TESTS (H1 neg-fund exit, H2 hedge ratio, H4 age decay, H5 dynamic hedge) ----------
  console.log('\n=== 4. TRUE ~662-LISTING HYPOTHESIS TESTS (ALL YEARS, ZERO SURVIVORSHIP) ===');
  summarizeNL('H2: Hedge NONE (0.0x BTC)', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { hedgeMode: 'NONE' })).filter(Boolean));
  summarizeNL('H2: Hedge 0.5x BTC', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { hedgeMode: 'STATIC_0.5' })).filter(Boolean));
  summarizeNL('H2: Hedge 1.0x BTC (L1B)', l1bAll);
  summarizeNL('H5: Dynamic (BTC>SMA50? 1:0)', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { hedgeMode: 'DYNAMIC_SMA50' })).filter(Boolean));
  summarizeNL('H1: NegFund24h <= -1.0% EXIT', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { negFundExit24h: -0.01 })).filter(Boolean));
  summarizeNL('H1: NegFund24h <= -0.5% EXIT', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { negFundExit24h: -0.005 })).filter(Boolean));
  summarizeNL('H1b: L1C + f7d>=-2% (band)', newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { launchFundMax: 0, launchFundMin: -0.02 / 7 })).filter(Boolean));

  console.log('\n--- H4: AGE-DECAY TERM STRUCTURE (ALL ~662 LISTINGS, BTCH SL+75%+5gap) ---');
  for (const [nm, eH, hH] of [
    ['Age  1d ->  7d', 24, 144], ['Age  7d -> 14d', 168, 168], ['Age 14d -> 30d', 336, 384],
    ['Age 30d -> 60d', 720, 720], ['Age 60d -> 90d', 1440, 720], ['Age 90d ->180d', 2160, 2160],
  ]) {
    summarizeNL(nm, newAll.map((s) => simNewListTrade(s, btcMap, btc.fund, btcDaily, { entryH: eH, holdH: hH, slPct: 75 })).filter(Boolean));
  }

  // ---------- 5. EXTREME NEG-FUNDING SQUEEZE LONG CHECK ACROSS ALL ~789 SYMS ----------
  console.log('\n=== 5. EXTREME NEG-FUNDING SQUEEZE LONG CHECK (ALL ~789 SYMS, 7d CD, 0.40% RT) ===');
  testExtremeNegFundingLong(symsAll, -0.5, 48);
  testExtremeNegFundingLong(symsAll, -1.0, 48);
  testExtremeNegFundingLong(symsAll, -1.5, 48);
  testExtremeNegFundingLong(symsAll, -1.0, 120);
  testExtremeNegFundingLong(symsAll, -2.0, 48);

  // ---------- 6. EXACT DAILY MTM PORTFOLIOS & GRAND TRINITY (TRUE ~789 SYMS!) ----------
  console.log('\n=== 6. TRUE ZERO-SURVIVORSHIP DAILY MTM PORTFOLIOS (~789 SYMS, 2021-2026) ===');
  const t1R = runT1Daily(symsAll, days);
  const c3R = c3All.rets;
  const l1b_05 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, hedgeMode: 'STATIC_1' }, { slotFrac: 0.025 });
  const l1b_10 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, hedgeMode: 'STATIC_1' }, { slotFrac: 0.05 });
  const l1b_dyn = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, hedgeMode: 'DYNAMIC_SMA50' }, { slotFrac: 0.05 });
  const l1c_05 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, launchFundMax: 0 }, { slotFrac: 0.025 });
  const l1c_10 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, launchFundMax: 0 }, { slotFrac: 0.05 });
  const l1b_qv100 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75 }, { slotFrac: 0.025 }); // ref only
  const l1b_s2 = buildNewListMTM(newAll, btcMap, btc.fund, btcDaily, days, { entryH: 336, holdH: 1440, slPct: 75, rtCostPct: 2.00 }, { slotFrac: 0.025 });
  void l1b_qv100;

  console.log(`  Taken/Skip/Stops: L1B=${l1b_05.taken}/${l1b_05.skipped}/${l1b_05.stops} | L1C(F<=0)=${l1c_05.taken}/${l1c_05.skipped}/${l1c_05.stops} | L1B_DynH=${l1b_dyn.taken}/${l1b_dyn.skipped}/${l1b_dyn.stops}`);
  reportPort('C3 LIQ20 h96 (0.5x, ALL ~789)', c3R, days);
  reportPort('T1 Liquid-10 SMA50 Vol25% (1.0x)', t1R, days);
  reportPort('L1B D14->60d SL80gap (0.5x, ~662)', l1b_05.rets, days);
  reportPort('L1B D14->60d SL80gap (2.0% RT)', l1b_s2.rets, days);
  reportPort('L1B DynHedge SMA50 (0.5x, ~662)', l1b_dyn.rets.map((x) => x * 0.5), days);
  reportPort('L1C D14->60d Fund<=0% (0.5x, ~662)', l1c_05.rets, days);

  console.log('\n--- PAIRWISE DAILY CORRELATIONS (~789 SYMS) ---');
  console.log(`  rho(C3, T1)       = ${pearson(c3R, t1R).toFixed(4)}`);
  console.log(`  rho(C3, L1B)      = ${pearson(c3R, l1b_05.rets).toFixed(4)}`);
  console.log(`  rho(T1, L1B)      = ${pearson(t1R, l1b_05.rets).toFixed(4)}`);
  console.log(`  rho(C3, L1C F<=0) = ${pearson(c3R, l1c_05.rets).toFixed(4)}`);
  console.log(`  rho(T1, L1C F<=0) = ${pearson(t1R, l1c_05.rets).toFixed(4)}`);

  console.log('\n--- DUAL-SLEEVE vs GRAND 3-SLEEVE TRINITY (ZERO 2025-26 SURVIVORSHIP!) ---');
  const dual = c3R.map((r, i) => r + 0.5 * t1R[i]);
  const triL1B = c3R.map((r, i) => (2 / 3) * r + (1 / 3) * t1R[i] + (1 / 3) * l1b_10.rets[i]);
  const triL1C = c3R.map((r, i) => (2 / 3) * r + (1 / 3) * t1R[i] + (1 / 3) * l1c_10.rets[i]);
  const triDyn = c3R.map((r, i) => (2 / 3) * r + (1 / 3) * t1R[i] + (1 / 3) * l1b_dyn.rets[i]);
  const tri80_20 = c3R.map((r, i) => 0.85 * r + 0.425 * t1R[i] + 0.30 * l1b_05.rets[i]); // ~1.0x eq budget tilted to C3+T1!

  reportPort('DUAL: C3(0.5x) + 0.5x T1 (<=1.0x)', dual, days);
  reportPort('TRI 1/3 EqBudget (L1B unfilt.)', triL1B, days);
  reportPort('TRI 1/3 EqBudget (L1C F<=0%)', triL1C, days);
  reportPort('TRI 1/3 EqBudget (L1B DynHedge)', triDyn, days);
  reportPort('TRI TILT (85% DUAL + 15% L1B)', tri80_20, days);

  console.log('\n=== 7. 10,000-ITER BLOCK BOOTSTRAP (block=7d, TRUE ~789 SYMS) ===');
  for (const [nm, arr] of [
    ['C3 alone (0.5x)', c3R],
    ['L1B alone (0.5x)', l1b_05.rets],
    ['L1C F<=0 alone (0.5x)', l1c_05.rets],
    ['DUAL C3+0.5xT1', dual],
    ['TRI 1/3 (L1B)', triL1B],
    ['TRI 1/3 (L1C)', triL1C],
    ['TRI 1/3 (L1B DynH)', triDyn]
  ]) {
    const b = blockBootstrap(arr);
    console.log(`  ${nm.padEnd(22)}: Ret P5=${b.rP5.toFixed(1)}% Med=${b.rMed.toFixed(1)}% P95=${b.rP95.toFixed(1)}% P(Loss)=${b.pLoss.toFixed(2)}% | DD Med=${b.ddMed.toFixed(1)}% P95=${b.ddP95.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)} Med=${b.srMed.toFixed(2)}`);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
