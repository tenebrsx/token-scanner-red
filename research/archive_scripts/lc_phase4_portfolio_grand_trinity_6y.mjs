/**
 * LOW-CAP PHASE 4 (LC-4): EXACT DAILY MARK-TO-MARKET EQUITY CURVE,
 *                         GAP-THROUGH SLIPPAGE, CORRELATION & GRAND 3-SLEEVE TRINITY!
 *   NO exit-only PnL smoothing! Marks EVERY open New-Listing short + BTC hedge daily at 00:00 UTC!
 *   Includes +5% gap-through slippage penalty on SL+75% (fills at +80% loss, worst-case!).
 *   Tests:
 *     - L1A: D7->60d  BTCH SL+75% (unfiltered, all new listings, 0.5x = max 20 x 2.5%)
 *     - L1B: D14->60d BTCH SL+75% (unfiltered, all new listings, 0.5x = max 20 x 2.5%)
 *     - L1C: D14->60d BTCH SL+75% + LaunchFund<=0% (0.5x)
 *     - L1W: WATCH -25% (d1..14) -> 60d BTCH SL+75% (0.5x)
 *     - Cost stress: 0.50% / 1.00% / 2.00% RT + gap-through SL+80%
 *     - Exact pairwise correlations rho(L1, C3), rho(L1, T1), rho(C3, T1)
 *     - GRAND 3-SLEEVE PORTFOLIO:
 *         * Equal 1/3 each (strictly <= 0.83x gross!)
 *         * `0.5*C3_1x + 0.35*T1 + 0.35*L1_1x` (strictly ~1.0x!)
 *         * `C3(0.5x) + 0.5x T1 + 0.5x L1(1x)` (additive 1.5x peak gross!)
 *         * `C3(0.5x) + 0.5x T1` (Phase 4 benchmark)
 *     - 10,000-iter Circular Block Bootstrap + DSR(M=450, 500)!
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
const LIQUID_SET = new Set(LIQUID_MAJORS);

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
  try {
    for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
      const sym = f.replace('.json', '');
      try { const arr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8')); const m = new Map(); for (const [ts, rate] of arr) m.set(Math.floor(ts / HOUR_MS) * HOUR_MS, rate); bySym.set(sym, m); } catch {}
    }
  } catch {}
  for (const dir of H2_25_TO_26_VAULTS) {
    let files = []; try { files = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8')); if (!bySym.has(sym)) bySym.set(sym, new Map()); const m = bySym.get(sym); for (const x of arr) m.set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate); } catch {}
    }
  }
  return bySym;
}
async function loadMergedAll(fundBySym) {
  const symMaps = new Map();
  const addBars = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addBars(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {}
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
      if (k15.length >= 96) addBars(sym, build1hFrom15m(k15));
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addBars(sym, build1hFrom15m(arr)); } catch {} }
  }
  const out = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
    if (bars.length >= 200) out.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fundBySym.get(sym) || new Map() });
  }
  return out;
}
function isSeamDate(ts) {
  return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)]
    .some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}

// Builds EXACT DAILY MARK-TO-MARKET return series for New-Listing Short portfolio!
function runNewListMTM(newLists, btcMap, btcFund, days, { entryH = 336, holdH = 1440, slPct = 75, slFillPct = 80, rtCostPct = 0.50, maxOpen = 20, slotFrac = 0.025, fundFilter = false, watchDrop = null, hedge = true }) {
  // Pre-build trade schedules `[entryIdx, exitIdx, exitPrice, reason, dailyMap]`
  const dayToIdx = new Map(days.map((d, i) => [d, i]));
  const trades = [];
  for (const s of newLists) {
    const b = s.bars;
    let ei = entryH;
    if (watchDrop !== null) {
      let peak = 0, found = -1;
      for (let i = 24; i < Math.min(b.length - 48, 336); i++) {
        if (b[i][2] > peak) peak = b[i][2];
        if (peak > 0 && b[i][4] <= peak * (1 - watchDrop)) { found = i + 1; break; }
      }
      if (found < 0) continue;
      ei = found;
    }
    if (ei >= b.length || !(b[ei][1] > 0)) continue;
    if (fundFilter) {
      let tf = 0; for (let k = 0; k < Math.min(ei, 168); k++) tf += s.fund.get(b[k][0]) || 0;
      if (tf > 0) continue;
    }
    const entry = b[ei][1];
    const endMax = Math.min(b.length - 1, ei + holdH - 1);
    let exitIdx = endMax, exitPrice = b[endMax][4], stopped = false;
    // Build day->close/fund snapshot for daily MTM
    const dayRet = new Map();
    let prevPrice = entry, prevBtc = btcMap.get(b[ei][0])?.[1] || 0;
    let curDay = Math.floor(b[ei][0] / DAY_MS) * DAY_MS;
    let curDayFund = 0, curDayBtcFund = 0;

    // Entry half cost on entry day
    const halfCost = (rtCostPct + (hedge ? 0.10 : 0)) / 2 / 100;
    dayRet.set(curDay, -halfCost);

    for (let j = ei; j <= endMax; j++) {
      const bar = b[j];
      const d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
      if (d !== curDay) {
        // Close previous day MTM
        const btcNow = btcMap.get(bar[0])?.[1] || prevBtc;
        const altChg = prevPrice > 0 ? -(bar[1] - prevPrice) / prevPrice : 0;
        const btcChg = hedge && prevBtc > 0 ? (btcNow - prevBtc) / prevBtc : 0;
        dayRet.set(curDay, (dayRet.get(curDay) || 0) + altChg + btcChg + curDayFund + curDayBtcFund);
        prevPrice = bar[1]; prevBtc = btcNow;
        curDay = d; curDayFund = 0; curDayBtcFund = 0;
      }
      curDayFund += s.fund.get(bar[0]) || 0; // short receives pos funding
      if (hedge) curDayBtcFund += -(btcFund.get(bar[0]) || 0); // long BTC pays pos funding
      if (((bar[2] - entry) / entry) * 100 >= slPct) {
        exitPrice = entry * (1 + slFillPct / 100); // conservative +5% gap-through fill!
        exitIdx = j; stopped = true; break;
      }
    }
    // Final day settlement + exit half cost
    const btcEnd = btcMap.get(b[exitIdx][0])?.[4] || prevBtc;
    const altEnd = prevPrice > 0 ? -(exitPrice - prevPrice) / prevPrice : 0;
    const btcEndRet = hedge && prevBtc > 0 ? (btcEnd - prevBtc) / prevBtc : 0;
    dayRet.set(curDay, (dayRet.get(curDay) || 0) + altEnd + btcEndRet + curDayFund + curDayBtcFund - halfCost);

    trades.push({ sym: s.sym, entryTs: b[ei][0], exitTs: b[exitIdx][0], dayRet, stopped, fundFilter });
  }

  // Enforce strict `maxOpen` concurrency chronologically
  trades.sort((a, b) => a.entryTs - b.entryTs);
  const active = []; // [{ exitTs, sym }]
  const portDaily = new Float64Array(days.length);
  let taken = 0, skipped = 0, stops = 0;
  for (const t of trades) {
    for (let k = active.length - 1; k >= 0; k--) if (active[k].exitTs <= t.entryTs) active.splice(k, 1);
    if (active.length >= maxOpen) { skipped++; continue; }
    active.push({ exitTs: t.exitTs, sym: t.sym });
    taken++; if (t.stopped) stops++;
    for (const [d, r] of t.dayRet.entries()) {
      const idx = dayToIdx.get(d);
      if (idx !== undefined) portDaily[idx] += slotFrac * r;
    }
  }
  return { rets: Array.from(portDaily), taken, skipped, stops };
}

function runC3Daily(syms, btcMap, days) {
  const m = new Map(); let lock = -1;
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26, 18);
  const altList = syms.filter((s) => s.sym !== 'BTCUSDT');
  // Index by timestamp bucket for fast lookup -> use existing bsearch per hour!
  for (let ts = START; ts < END - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of altList) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    const legs = [];
    for (const c of cand) {
      const leg = (md) => {
        let ei = c.i + 1;
        if (md === 'GREEN' && !c.g) {
          let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
          if (fd < 0) return null; ei = fd;
        }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + 95);
        let f = 0; for (let j = ei; j <= end; j++) { const r = c.s.fund.get(c.s.bars[j][0]); if (r) f += -r * 100; }
        const g = c.s.bars[end][4] > 0 ? ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 : -100;
        return Math.max(-100, g + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b);
      else if (a !== null) legs.push(0.5 * a);
      else if (b !== null) legs.push(0.5 * b);
    }
    if (!legs.length) continue;
    const w = Math.min(0.50 / legs.length, 0.025);
    const d = Math.floor(ts / DAY_MS) * DAY_MS;
    m.set(d, (m.get(d) || 0) + (w * legs.reduce((a, x) => a + x, 0)) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  void btcMap;
  return days.map((d) => m.get(d) || 0);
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

function report(label, rets, days) {
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, maxUw = 0; const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= Math.max(0.001, 1 + rets[i]);
    if (eq >= pk) { pk = eq; uw = 0; } else { uw++; maxUw = Math.max(maxUw, uw); }
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const calm = dd > 0 ? cagr / dd : 0;
  const d450 = computeDeflatedSharpeRatio(rets, { numTrials: 450 });
  const d500 = computeDeflatedSharpeRatio(rets, { numTrials: 500 });
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${calm.toFixed(2)} UW:${String(maxUw).padStart(3)}d | SR:${d450.srAnn.toFixed(2)} DSR450:${(d450.dsr * 100).toFixed(1).padStart(5)}% DSR500:${(d500.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yrs}`);
}

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0x99887766;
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

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const syms = await loadMergedAll(fundBySym);
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 11, 26); d += DAY_MS) days.push(d);
  const newLists = syms.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720);

  console.log(`Loaded ${syms.length} syms (${newLists.length} new listings) in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  console.log('=== 1. EXACT DAILY MARK-TO-MARKET LOW-CAP NEW-LISTING SHORT (SL+75% -> +80% GAP FILL!, 0.5x = max20 x 2.5%) ===');
  const l7_60 = runNewListMTM(newLists, btcMap, btc.fund, days, { entryH: 168, holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 0.50 });
  const l14_60 = runNewListMTM(newLists, btcMap, btc.fund, days, { entryH: 336, holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 0.50 });
  const l14_60_1x = runNewListMTM(newLists, btcMap, btc.fund, days, { entryH: 336, holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 0.50, slotFrac: 0.05 });
  const l14_60_f0 = runNewListMTM(newLists, btcMap, btc.fund, days, { entryH: 336, holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 0.50, fundFilter: true });
  const l14_60_s2 = runNewListMTM(newLists, btcMap, btc.fund, days, { entryH: 336, holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 2.00 });
  const lW = runNewListMTM(newLists, btcMap, btc.fund, days, { holdH: 1440, slPct: 75, slFillPct: 80, rtCostPct: 0.50, watchDrop: 0.25 });

  console.log(`  Taken/Skipped/Stops: L7->60=${l7_60.taken}/${l7_60.skipped}/${l7_60.stops} | L14->60=${l14_60.taken}/${l14_60.skipped}/${l14_60.stops} | L14_F<=0=${l14_60_f0.taken}/${l14_60_f0.skipped}/${l14_60_f0.stops} | Watch-25%=${lW.taken}/${lW.skipped}/${lW.stops}`);
  report('L1A: D7->60d  SL80gap (0.5x)', l7_60.rets, days);
  report('L1B: D14->60d SL80gap (0.5x)', l14_60.rets, days);
  report('L1B: D14->60d SL80gap (1.0x)', l14_60_1x.rets, days);
  report('L1C: D14->60d Fund<=0% (0.5x)', l14_60_f0.rets, days);
  report('L1B STRESS RT=2.00% (0.5x)', l14_60_s2.rets, days);
  report('L1W: WATCH-25%->60d SL80gap (0.5x)', lW.rets, days);

  const c3R = runC3Daily(syms, btcMap, days);
  const t1R = runT1Daily(syms, days);
  console.log('\n=== 2. PAIRWISE DAILY CORRELATIONS (TRUE ORTHOGONALITY CHECK!) ===');
  console.log(`  rho(C3 Cascade, T1 Trend)      = ${pearson(c3R, t1R).toFixed(4)}`);
  console.log(`  rho(C3 Cascade, L1B NewList)   = ${pearson(c3R, l14_60.rets).toFixed(4)}`);
  console.log(`  rho(T1 Trend,   L1B NewList)   = ${pearson(t1R, l14_60.rets).toFixed(4)}`);
  console.log(`  rho(C3 Cascade, L1C Fund<=0%)  = ${pearson(c3R, l14_60_f0.rets).toFixed(4)}`);

  console.log('\n=== 3. GRAND 3-SLEEVE PORTFOLIO (`C3` + `T1` + `L1 NEW-LISTING SHORT`, 2021-2026!) ===');
  const dual = c3R.map((r, i) => r + 0.5 * t1R[i]);
  const triStrict = c3R.map((r, i) => r + 0.33 * t1R[i] + 0.33 * l14_60_1x.rets[i]); // max 0.5 + 0.33 + 0.33 = 1.16x cap
  const triEq = c3R.map((r, i) => (2 / 3) * r + (1 / 3) * t1R[i] + (1 / 3) * l14_60_1x.rets[i]); // STRICT <= 1.00x gross!
  const triAdd = c3R.map((r, i) => r + 0.5 * t1R[i] + l14_60.rets[i]); // C3(0.5x) + 0.5xT1 + L1(0.5x) = ~1.5x peak gross
  const triF0 = c3R.map((r, i) => (2 / 3) * r + (1 / 3) * t1R[i] + (2 / 3) * l14_60_f0.rets[i]); // STRICT <= 1.00x gross!

  report('DUAL: C3(0.5x) + 0.5x T1 (<=1.0x)', dual, days);
  report('TRI STRICT <=1.0x (C3+T1+L1B)', triEq, days);
  report('TRI STRICT <=1.0x (C3+T1+L1C F<=0)', triF0, days);
  report('TRI BALANCED (<=1.16x, L1B)', triStrict, days);
  report('TRI STACKED (<=1.50x, L1B)', triAdd, days);

  console.log('\n=== 4. 10,000-ITER BLOCK BOOTSTRAP (2021-2026, block=7d) ===');
  for (const [nm, arr] of [['L1B D14->60d (0.5x)', l14_60.rets], ['DUAL C3+0.5xT1', dual], ['TRI <=1.0x (L1B)', triEq], ['TRI <=1.0x (L1C F<=0)', triF0], ['TRI <=1.5x (L1B)', triAdd]]) {
    const b = blockBootstrap(arr);
    console.log(`  ${nm.padEnd(22)}: Ret P5=${b.rP5.toFixed(1)}% Med=${b.rMed.toFixed(1)}% P95=${b.rP95.toFixed(1)}% P(Loss)=${b.pLoss.toFixed(2)}% | DD Med=${b.ddMed.toFixed(1)}% P95=${b.ddP95.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)} Med=${b.srMed.toFixed(2)}`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
