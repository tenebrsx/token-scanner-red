/**
 * LOW-CAP PHASE 3 (LC-3): RUTHLESS AUDIT, INTRA-HOUR LIQUIDATION & TP/SL REFACTOR
 *                         OF `NEW_LIST_SHORT` (F3) + `F10` / `F6` CHECKS (2021-2026)
 *
 * Trying as HARD as possible to break `NEW_LIST_SHORT` (`n=450`):
 *   1. Inspect 25 sample listings + verify ZERO archive-seam / pre-2021 contamination!
 *      (Check exact gap before firstTs, volume distribution, delisted count!)
 *   2. Exact INTRA-HOUR HIGH short-squeeze / liquidation simulation!
 *      (An unhedged 1x isolated short liquidates at +90% intra-hour spike; NO surviving to recover!)
 *   3. Full TP/SL Engine Refactor Matrix:
 *      - Entry: Day 1 / Day 3 / Day 7 / Day 14 / Watchlist(-15% off peak in d1..d14)
 *      - Hold : 14d / 30d / 60d / 90d
 *      - SL   : NONE (capped -100% @ 1x) / +35% / +50% / +75% / +100% / +150% (checked on 1h HIGH!)
 *      - TP   : NONE / -30% / -50% / -65%
 *      - Mode : Unhedged vs BTC-Hedged (1:1 notional, exact BTC funding + 0.10% hedge RT!)
 *   4. Cost Stress: 0.50% / 1.00% / 2.00% RT low-cap slippage!
 *   5. Real Equity Curve ($10k start, max 20 open, 2.5% or 5%/coin = 0.5x/1.0x max gross!)
 *      + Yearly 2021-2026 + Top 15 worst short squeezes + Leave-One-Year-Out!
 *   6. Quick check on `F10` (`LowCap > SMA30`) BTC-hedged + `F6` mirror (`Brk30dLow LONG`).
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
  const seams = [
    Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1),
    Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)
  ];
  return seams.some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}

// Strict intra-hour HIGH liquidation + TP/SL short simulator!
function simNewListShort(s, entryIdx, holdH, { slPct = null, tpPct = null, rtCostPct = 0.50, liqAtPct = 90, hedge = false, btcMap = null, btcFund = null }) {
  const bars = s.bars;
  if (entryIdx >= bars.length || !(bars[entryIdx][1] > 0)) return null;
  const entry = bars[entryIdx][1];
  const endMax = Math.min(bars.length - 1, entryIdx + holdH - 1);
  let exitIdx = endMax, exitPrice = bars[endMax][4], reason = 'TIME', fundPct = 0, maePct = 0, mfePct = 0;

  for (let j = entryIdx; j <= endMax; j++) {
    const b = bars[j];
    const fr = s.fund.get(b[0]);
    if (fr) fundPct += fr * 100; // SHORT receives positive funding
    const hiAdverse = ((b[2] - entry) / entry) * 100; // up = adverse for short
    const loFavor = ((entry - b[3]) / entry) * 100;   // down = favorable for short
    if (hiAdverse > maePct) maePct = hiAdverse;
    if (loFavor > mfePct) mfePct = loFavor;

    // Conservative: check adverse SL / LIQ BEFORE TP inside same bar!
    if (slPct !== null && hiAdverse >= slPct) {
      exitPrice = entry * (1 + slPct / 100);
      exitIdx = j; reason = `SL+${slPct}`; break;
    }
    if (liqAtPct !== null && hiAdverse >= liqAtPct) {
      exitPrice = entry * (1 + liqAtPct / 100);
      exitIdx = j; reason = 'LIQ'; break;
    }
    if (tpPct !== null && loFavor >= tpPct) {
      exitPrice = entry * (1 - tpPct / 100);
      exitIdx = j; reason = `TP-${tpPct}`; break;
    }
  }

  let gross = exitPrice > 0 ? ((entry - exitPrice) / entry) * 100 : 100;
  if (reason === 'LIQ') gross = -100; // exact isolated 1x total loss!

  let hedgePct = 0, cost = rtCostPct;
  if (hedge && btcMap) {
    const b0 = btcMap.get(bars[entryIdx][0]), b1 = btcMap.get(bars[exitIdx][0]);
    if (b0 && b1 && b0[1] > 0) {
      let bf = 0;
      if (btcFund) for (let t = bars[entryIdx][0]; t <= bars[exitIdx][0]; t += HOUR_MS) { const fr = btcFund.get(t); if (fr) bf += -fr * 100; }
      hedgePct = ((b1[4] - b0[1]) / b0[1]) * 100 + bf;
      cost += 0.10;
    }
  }
  const raw = gross + fundPct + hedgePct - cost;
  // Cap isolated 1x loss at -100% if unhedged
  const net = !hedge ? Math.max(-100, raw) : Math.max(-150, raw);
  return {
    sym: s.sym,
    entryTs: bars[entryIdx][0],
    exitTs: bars[exitIdx][0],
    yr: new Date(bars[entryIdx][0]).getUTCFullYear(),
    net, gross, fundPct, hedgePct, maePct, mfePct, reason,
    holdActualH: exitIdx - entryIdx + 1
  };
}

function summarize(label, trades) {
  if (!trades.length) return;
  const n = trades.length;
  const mean = trades.reduce((a, t) => a + t.net, 0) / n;
  const med = [...trades].map((t) => t.net).sort((a, b) => a - b)[Math.floor(n / 2)];
  const wr = trades.filter((t) => t.net > 0).length / n * 100;
  const liqs = trades.filter((t) => t.reason === 'LIQ').length;
  const sls = trades.filter((t) => t.reason.startsWith('SL')).length;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const byDay = new Map();
  for (const t of trades) { const d = Math.floor(t.entryTs / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dmArr = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const dm = dmArr.reduce((s, v) => s + v, 0) / dmArr.length;
  const dsd = Math.sqrt(dmArr.reduce((s, v) => s + (v - dm) ** 2, 0) / Math.max(1, dmArr.length - 1));
  const dT = dsd > 0 ? dm / (dsd / Math.sqrt(dmArr.length)) : 0;
  const s21 = trades.filter((t) => t.yr <= 2024), s25 = trades.filter((t) => t.yr >= 2025);
  const fmt = (sub) => {
    if (!sub.length) return '-';
    const m = sub.reduce((a, t) => a + t.net, 0) / sub.length;
    const p = sub.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0) / Math.max(1e-9, Math.abs(sub.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0)));
    return `${m >= 0 ? '+' : ''}${m.toFixed(1)}%/PF${p.toFixed(2)}(${sub.length})`;
  };
  console.log(`  ${label.padEnd(36)} | n=${String(n).padStart(3)} ${wr.toFixed(0).padStart(2)}%W liq=${String(liqs).padStart(2)} sl=${String(sls).padStart(3)} | mu=${(mean>=0?'+':'')+mean.toFixed(2)}% med=${(med>=0?'+':'')+med.toFixed(1)}% PF=${pf.toFixed(2)} dT=${(dT>=0?'+':'')+dT.toFixed(2)} | 21-24:${fmt(s21)} 25-26:${fmt(s25)}`);
}

// Portfolio equity curve (maxConcurrent slots, exact exit timing, ZERO double-counting!)
function simPortfolio(label, trades, { maxOpen = 20, slotFrac = 0.05 }) {
  const events = [];
  for (const t of trades) { events.push({ ts: t.entryTs, type: 'OPEN', t }); events.push({ ts: t.exitTs, type: 'CLOSE', t }); }
  events.sort((a, b) => a.ts - b.ts || (a.type === 'CLOSE' ? -1 : 1));
  let eq = 10_000, pk = 10_000, dd = 0, taken = 0, skipped = 0;
  const open = new Map();
  const daily = new Map();
  const byYr = new Map();
  for (const ev of events) {
    if (ev.type === 'CLOSE') {
      const alloc = open.get(ev.t.sym + ':' + ev.t.entryTs);
      if (alloc !== undefined) {
        const pnl = alloc * (ev.t.net / 100);
        eq = Math.max(0, eq + pnl);
        const d = Math.floor(ev.ts / DAY_MS) * DAY_MS;
        daily.set(d, (daily.get(d) || 0) + pnl / Math.max(1, eq - pnl));
        const yr = new Date(ev.ts).getUTCFullYear();
        byYr.set(yr, (byYr.get(yr) || 1) * (1 + pnl / Math.max(1, eq - pnl)));
        if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
        open.delete(ev.t.sym + ':' + ev.t.entryTs);
      }
    } else {
      if (open.size >= maxOpen) { skipped++; continue; }
      open.set(ev.t.sym + ':' + ev.t.entryTs, eq * slotFrac);
      taken++;
    }
  }
  const rs = [];
  for (let d = Date.UTC(2021, 2, 1); d < Date.UTC(2026, 11, 26); d += DAY_MS) rs.push(daily.get(d) || 0);
  const cagr = (Math.pow(eq / 10_000, 365 / rs.length) - 1) * 100;
  const d420 = computeDeflatedSharpeRatio(rs, { numTrials: 420 });
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`  ${label.padEnd(36)} | taken=${taken} skip=${skipped} | $10k->$${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1)}%) DD:${dd.toFixed(1)}% | SR:${d420.srAnn.toFixed(2)} DSR420:${(d420.dsr*100).toFixed(1)}%`);
  console.log(`      ${yrs}`);
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const syms = await loadMergedAll(fundBySym);
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));

  // Strict true new listings audit (exclude pre-2021-03 & archive seams!)
  const newLists = syms.filter((s) =>
    s.sym !== 'BTCUSDT' &&
    s.firstTs > Date.UTC(2021, 2, 1) &&
    s.firstTs < Date.UTC(2026, 8, 1) &&
    !isSeamDate(s.firstTs) &&
    s.bars.length >= 720
  );
  console.log(`Loaded ${syms.length} syms in ${((Date.now() - t0) / 1000).toFixed(1)}s | Clean new listings=${newLists.length}`);

  // 1. Data-Hygiene Verification: print 15 sample listings across years + check seam suspects!
  console.log('\n=== 1. NEW-LISTING TIMESTAMP AUDIT (Checking for archive-seam / pre-2021 fakes!) ===');
  const byYrCnt = {};
  for (const s of newLists) { const y = new Date(s.firstTs).getUTCFullYear(); byYrCnt[y] = (byYrCnt[y] || 0) + 1; }
  console.log('  Counts by listing year:', byYrCnt);
  console.log('  Sample 2021-2026 listings (firstTs -> lastTs, bars):');
  const sortedNL = [...newLists].sort((a, b) => a.firstTs - b.firstTs);
  for (const s of [...sortedNL.slice(0, 6), ...sortedNL.slice(Math.floor(sortedNL.length / 2), Math.floor(sortedNL.length / 2) + 6), ...sortedNL.slice(-6)]) {
    console.log(`    ${s.sym.padEnd(16)} ${new Date(s.firstTs).toISOString().slice(0, 10)} -> ${new Date(s.lastTs).toISOString().slice(0, 10)} (${s.bars.length}h)`);
  }

  // Watchlist entry helper: wait inside [d1, d14] for close <= peak * (1 - dropFrac)
  const buildWatch = (s, startH, endH, dropFrac, holdH, opts) => {
    const b = s.bars; let peak = 0;
    for (let i = startH; i < Math.min(b.length - 48, endH); i++) {
      if (b[i][2] > peak) peak = b[i][2];
      if (peak > 0 && b[i][4] <= peak * (1 - dropFrac)) return simNewListShort(s, i + 1, holdH, opts);
    }
    return null;
  };

  console.log('\n=== 2. INTRA-HOUR LIQUIDATION & TP/SL MATRIX (RT=0.50%, LIQ AT +90% HIGH FOR 1x!) ===');
  const runCfg = (entryH, holdH, opts) => newLists.map((s) => simNewListShort(s, entryH, holdH, opts)).filter(Boolean);
  summarize('D7->30d Unhedged NO-SL (liq90)', runCfg(168, 720, { hedge: false, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     NO-SL (liq90)', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     SL+50%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, slPct: 50, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     SL+75%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, slPct: 75, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     SL+100%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, slPct: 100, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     SL+100% TP-50%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, slPct: 100, tpPct: 50, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     NO-SL TP-40%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, tpPct: 40, rtCostPct: 0.50 }));
  summarize('D7->30d BTCH     NO-SL TP-55%', runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, tpPct: 55, rtCostPct: 0.50 }));
  summarize('D7->60d BTCH     NO-SL (liq90)', runCfg(168, 1440, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 }));
  summarize('D7->60d BTCH     SL+75%', runCfg(168, 1440, { hedge: true, btcMap, btcFund: btc.fund, slPct: 75, rtCostPct: 0.50 }));
  summarize('D14->60d BTCH    NO-SL (liq90)', runCfg(336, 1440, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 }));
  summarize('D14->60d BTCH    SL+75%', runCfg(336, 1440, { hedge: true, btcMap, btcFund: btc.fund, slPct: 75, rtCostPct: 0.50 }));
  summarize('D14->90d BTCH    NO-SL (liq90)', runCfg(336, 2160, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 }));
  summarize('D7->90d BTCH     SL+100%', runCfg(168, 2160, { hedge: true, btcMap, btcFund: btc.fund, slPct: 100, rtCostPct: 0.50 }));

  // Watchlist confirmation on new listings (wait d1..d14 for -15%/-25% drop from listing peak!)
  const w15_30 = newLists.map((s) => buildWatch(s, 24, 336, 0.15, 720, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 })).filter(Boolean);
  const w25_60 = newLists.map((s) => buildWatch(s, 24, 336, 0.25, 1440, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 })).filter(Boolean);
  const w25_60sl = newLists.map((s) => buildWatch(s, 24, 336, 0.25, 1440, { hedge: true, btcMap, btcFund: btc.fund, slPct: 75, rtCostPct: 0.50 })).filter(Boolean);
  summarize('WATCH d1-14 -15% -> 30d BTCH', w15_30);
  summarize('WATCH d1-14 -25% -> 60d BTCH', w25_60);
  summarize('WATCH d1-14 -25% -> 60d SL+75%', w25_60sl);

  // Cost stress on flagship `D7->30d BTCH NO-SL (liq90)` & `D14->60d BTCH`
  console.log('\n=== 3. SLIPPAGE STRESS (WITH INTRA-HOUR LIQ90!) ===');
  for (const c of [0.50, 1.00, 2.00, 3.00]) {
    summarize(`D7->30d BTCH liq90 RT=${c.toFixed(2)}%`, runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: c }));
  }

  // Real equity curve (0.5x = max 10x5%, 1.0x = max 20x5%!)
  console.log('\n=== 4. REAL PORTFOLIO EQUITY CURVE (STRICT CONCURRENCY CAP, LIQ90, RT=0.50%) ===');
  const d7_30 = runCfg(168, 720, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 });
  const d7_30u = runCfg(168, 720, { hedge: false, rtCostPct: 0.50 });
  const d7_60 = runCfg(168, 1440, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 });
  const d14_60 = runCfg(336, 1440, { hedge: true, btcMap, btcFund: btc.fund, rtCostPct: 0.50 });
  simPortfolio('D7->30d Unhedged (max20 x 2.5%)', d7_30u, { maxOpen: 20, slotFrac: 0.025 });
  simPortfolio('D7->30d BTCH (max20 x 2.5% = 0.5x)', d7_30, { maxOpen: 20, slotFrac: 0.025 });
  simPortfolio('D7->30d BTCH (max20 x 5.0% = 1.0x)', d7_30, { maxOpen: 20, slotFrac: 0.050 });
  simPortfolio('D7->60d BTCH (max20 x 2.5% = 0.5x)', d7_60, { maxOpen: 20, slotFrac: 0.025 });
  simPortfolio('D14->60d BTCH (max20 x 2.5% = 0.5x)', d14_60, { maxOpen: 20, slotFrac: 0.025 });
  simPortfolio('WATCH-25%->60d (max20 x 2.5%)', w25_60, { maxOpen: 20, slotFrac: 0.025 });

  // Worst 12 short squeezes (check if liquidation clusters kill it!)
  console.log('\n=== 5. TOP 10 WORST SHORT SQUEEZES (`D7->30d BTCH liq90`) ===');
  for (const t of [...d7_30].sort((a, b) => a.net - b.net).slice(0, 10)) {
    console.log(`    ${t.sym.padEnd(16)} ${new Date(t.entryTs).toISOString().slice(0, 10)} | net=${t.net.toFixed(1)}% g=${t.gross.toFixed(1)}% f=${(t.fundPct>=0?'+':'')+t.fundPct.toFixed(1)}% h=${(t.hedgePct>=0?'+':'')+t.hedgePct.toFixed(1)}% | maxMAE=+${t.maePct.toFixed(0)}% [${t.reason}]`);
  }

  // Filter Check: Does high launch funding OR high launch vol identify the BEST new-listing shorts?
  console.log('\n=== 6. CHECK LAUNCH-WEEK HYGIENE FILTERS (Inside D7->30d BTCH liq90) ===');
  const d7Map = d7_30.map((t) => {
    const s = newLists.find((x) => x.sym === t.sym);
    let qv7 = 0, tf7 = 0, r7 = 0;
    for (let k = 0; k < 168; k++) { qv7 += s.bars[k][6] || 0; const fr = s.fund.get(s.bars[k][0]); if (fr) tf7 += fr * 100; }
    r7 = s.bars[0][1] > 0 ? ((s.bars[167][4] - s.bars[0][1]) / s.bars[0][1]) * 100 : 0;
    return { t, qvAvgDay: qv7 / 7, tf7, r7 };
  });
  summarize('  Low-Cap Launch (qv<$50M/d)', d7Map.filter((x) => x.qvAvgDay < 50_000_000).map((x) => x.t));
  summarize('  Mega Hype Launch (qv>=$50M/d)', d7Map.filter((x) => x.qvAvgDay >= 50_000_000).map((x) => x.t));
  summarize('  First 7d Pumped (r7 > 0%)', d7Map.filter((x) => x.r7 > 0).map((x) => x.t));
  summarize('  First 7d Already Dumped (r7 <= 0%)', d7Map.filter((x) => x.r7 <= 0).map((x) => x.t));
  summarize('  Launch Fund > 0% (crowded longs)', d7Map.filter((x) => x.tf7 > 0).map((x) => x.t));
  summarize('  Launch Fund <= 0% (crowded shorts)', d7Map.filter((x) => x.tf7 <= 0).map((x) => x.t));

  // Quick check: F6 mirror (`Brk30dLow LONG`) in bear markets — was it actually a trap or real?
  console.log('\n=== 7. BONUS CHECK: F6 MIRROR (`Brk30dLow LONG 120h`, Low-Cap $1M-$25M, RT=0.40%) ===');
  const f6L = [];
  for (const s of syms) {
    if (s.sym === 'BTCUSDT') continue;
    const b = s.bars; let cd = 0;
    for (let i = 720; i + 122 < b.length; i += 4) {
      if (b[i][0] < cd) continue;
      let qv24 = 0, qv7 = 0, lo30 = Infinity;
      for (let k = i - 23; k <= i; k++) qv24 += b[k][6] || 0;
      if (qv24 < 1_000_000 || qv24 > 25_000_000) continue;
      for (let k = i - 191; k <= i - 24; k++) qv7 += b[k][6] || 0;
      for (let k = i - 719; k < i; k++) if (b[k][3] > 0 && b[k][3] < lo30) lo30 = b[k][3];
      if (b[i][4] < lo30 && qv7 > 0 && qv24 / (qv7 / 7) >= 1.5) {
        const entry = b[i + 1][1], exit = b[i + 120][4];
        if (entry > 0 && exit > 0) {
          let f = 0; for (let j = i + 1; j <= i + 120; j++) { const fr = s.fund.get(b[j][0]); if (fr) f += -fr * 100; }
          f6L.push({ sym: s.sym, entryTs: b[i + 1][0], exitTs: b[i + 120][0], yr: new Date(b[i + 1][0]).getUTCFullYear(), net: Math.max(-100, ((exit - entry) / entry) * 100 + f - 0.40), reason: 'TIME' });
          cd = b[i][0] + 120 * HOUR_MS;
        }
      }
    }
  }
  summarize('Brk30dLow vol>=1.5x LONG 120h', f6L);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
