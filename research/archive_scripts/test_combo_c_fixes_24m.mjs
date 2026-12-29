/**
 * NO-CHEATING 24-MONTH TEST (2025 H1 | 2025 H2 | 2026 H1 | 2026 H2)
 * Applies ALL 4 backtestable fixes to COMBO C (12h|24h, -4%|-5%, 6h CD):
 *   1. Macro Regime Gate: BTC 7d return (simple round thresholds: <=+5%, <=+3%, <=0%)
 *                         AND altcoin breadth (% of active movers green in 24h <= 65%)
 *   2. Skip Late-Chasing Entries: max slDistPct <= 10% / <= 9% / <= 8% (NO artificial SL cap!)
 *   3. Conviction-Tiered Sizing: 24h_-5% = full risk (10% / 33%), 24h_-4% & 12h_-5% = half risk (5% / 16.5%)
 *   4. Horizon-Matched Exit for 12h_-5%: TP1 -6% / TP2 -14% / 12h (vs -8/-22/24h)
 *
 * Also checks:
 *   - Safe sizing (3x | 5% risk | 25% cap) vs Sweet Spot (3x | 10% risk | 33% cap)
 *   - Simple ORIG Control (+15%, OB>=70, v>=70, 12h CD) with the exact same regime gate!
 *
 * STRICT ANTI-CHEAT:
 *   - Same round thresholds applied identically to ALL 4 independent 6-month halves!
 *   - A fix ONLY counts as real if it improves BOTH 2025 H1 (hostile) AND 2025H2/2026H1/2026H2!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';
import { WALLET_K_CONFIG } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletK.js';

const execFileAsync = promisify(execFile);
const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const DAY_MS = 86_400_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function parseKlineCsv(csv) {
  const out = [];
  for (const raw of csv.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('open_time')) continue;
    const p = line.split(',');
    const ts = Number(p[0]);
    if (Number.isFinite(ts)) out.push([ts, Number(p[1]), Number(p[2]), Number(p[3]), Number(p[4]), Number(p[5]), Number(p[6]), Number(p[7])]);
  }
  return out;
}
function parseFundingCsv(csv) {
  const out = [];
  for (const raw of csv.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('calc_time')) continue;
    const p = line.split(',');
    const time = Number(p[0]), rate = Number(p[2]);
    if (Number.isFinite(time) && Number.isFinite(rate)) out.push({ time, rate });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}
async function readZipCsv(localZip, url = null) {
  try { await fs.access(localZip); } catch {
    if (!url) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      await fs.writeFile(localZip, Buffer.from(await res.arrayBuffer()));
    } catch { return null; }
  }
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', localZip], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch { return null; }
}
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m].time <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans].rate : 0;
}
function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (const b of k15) {
    const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v }); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
  return out;
}
function peakOver(k15, idx, bars) {
  let pk = -Infinity;
  for (let j = Math.max(0, idx - bars + 1); j <= idx; j++) if (k15[j][2] > pk) pk = k15[j][2];
  return pk;
}
function applyCooldown(events, cdHours) {
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) { out.push(e); lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS); }
  }
  return out;
}
function pfOf(arr, k) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
  const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}
function simWallet(trades, k, { baseRisk = 10, maxMarginFrac = 0.33, tiered = false, startEq = 1000 } = {}) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0, wins = 0;
  const open = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl; if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const scale = tiered && t.tag !== '24h_-5%' ? 0.5 : 1.0;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * maxMarginFrac * scale, (eq * (baseRisk * scale / 100)) / (slFrac * 3));
    const isLiq = t.maePct >= 32.8;
    const pnl = isLiq ? -margin : margin * 3 * (t[k].net / 100);
    if (t[k].net > 0) wins++;
    open.push({ exitTs: t[k].exitTs, pnl });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, roi: ((eq - startEq) / startEq) * 100, dd, n: sorted.length, wr: sorted.length ? (wins / sorted.length) * 100 : 0 };
}

async function buildBtcReturnsMap() {
  const byTs = new Map();
  const addBars = (arr) => { for (const b of arr) byTs.set(b[0], b[4]); };
  // 2025-01..2025-06 from data.binance.vision (cached in blind_q1_2025/zips)
  const btcDir = '/Users/tenebrisx/token_scanner_cache/btc_2025_h1';
  await fs.mkdir(btcDir, { recursive: true });
  for (const m of ['2024-12','2025-01','2025-02','2025-03','2025-04','2025-05','2025-06']) {
    const csv = await readZipCsv(path.join(btcDir, `BTCUSDT-15m-${m}.zip`), `https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-${m}.zip`);
    if (csv) addBars(parseKlineCsv(csv));
  }
  for (const d of ['token_scanner_2025_h2','token_scanner_2026_h1','token_scanner_90d_oos','token_scanner_90d']) {
    try {
      const k = JSON.parse(await fs.readFile(`/Users/tenebrisx/token_scanner_cache/${d}/klines15m/BTCUSDT.json`, 'utf8'));
      addBars(k);
    } catch {}
  }
  return {
    retDays(ts, days) {
      const c = byTs.get(ts);
      const p = byTs.get(ts - days * DAY_MS);
      return (c && p && p > 0) ? ((c - p) / p) * 100 : 0;
    }
  };
}

async function loadH12025Half(halfLabel, zipDir, months, startMs, endMs, btc) {
  const files = await fs.readdir(zipDir);
  const syms = [...new Set(files.filter((f) => f.includes('-15m-')).map((f) => f.split('-15m-')[0]))].filter((s) => s !== 'BTCUSDT' && s !== 'ETHUSDT');
  const k15BySym = new Map();
  for (const sym of syms) {
    const parts = [];
    for (const m of months) {
      const csv = await readZipCsv(path.join(zipDir, `${sym}-15m-${m}.zip`));
      if (csv) parts.push(...parseKlineCsv(csv));
    }
    if (parts.length >= 2000) { parts.sort((a, b) => a[0] - b[0]); k15BySym.set(sym, parts); }
  }

  // Rolling top-20 movers ($10M+ qvol) + exact 24h market breadth (% green)
  const moversByTs = new Map(), breadthByTs = new Map();
  for (const [sym, k15] of k15BySym.entries()) {
    let win = 0;
    for (let i = 0; i < k15.length; i++) {
      win += k15[i][7] || 0;
      if (i >= 96) win -= (k15[i - 96][7] || 0);
      const ts = k15[i][0];
      if (i >= 96 && ts >= startMs && ts <= endMs && win >= 10_000_000 && k15[i - 96][4] > 0) {
        const chg = ((k15[i][4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (!breadthByTs.has(ts)) breadthByTs.set(ts, [0, 0]);
        breadthByTs.get(ts)[1]++; if (chg > 0) breadthByTs.get(ts)[0]++;
        if (Math.abs(chg) >= 8) {
          if (!moversByTs.has(ts)) moversByTs.set(ts, []);
          moversByTs.get(ts).push([sym, Math.abs(chg)]);
        }
      }
    }
  }
  const rosterByTime = new Map();
  for (const [ts, arr] of moversByTs.entries()) { arr.sort((a, b) => b[1] - a[1]); rosterByTime.set(ts, new Set(arr.slice(0, 20).map((x) => x[0]))); }

  const out = [];
  for (const [sym, k15] of k15BySym.entries()) {
    const cands = [];
    for (let i = 98; i < k15.length - 120; i++) {
      const b = k15[i], ts = b[0];
      if (ts < startMs || ts > endMs || !rosterByTime.get(ts)?.has(sym)) continue;
      const c12 = ((b[4] - k15[i - 48][4]) / k15[i - 48][4]) * 100;
      const c24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
      if (c12 < 10 && c24 < 10) continue;
      const pk12 = peakOver(k15, i, 48), pk24 = peakOver(k15, i, 96);
      const f12 = c12 >= 10 && ((pk12 - b[4]) / pk12) * 100 >= 5 && ((pk12 - k15[i - 1][4]) / pk12) * 100 < 5;
      const f24_4 = c24 >= 10 && ((pk24 - b[4]) / pk24) * 100 >= 4 && ((pk24 - k15[i - 1][4]) / pk24) * 100 < 4;
      const f24_5 = c24 >= 10 && ((pk24 - b[4]) / pk24) * 100 >= 5 && ((pk24 - k15[i - 1][4]) / pk24) * 100 < 5;
      if (!f12 && !f24_4 && !f24_5) continue;
      cands.push({ ts, closeTs: ts + BAR15_MS, pk12, pk24, c12, c24, f12, f24_4, f24_5, month: new Date(ts).toISOString().slice(0, 7) });
    }
    if (!cands.length) continue;
    const needMonths = new Set(cands.map((c) => c.month));
    const k1Parts = [], fundParts = [];
    for (const m of needMonths) {
      const k1Csv = await readZipCsv(path.join(zipDir, `${sym}-1m-${m}.zip`));
      const fCsv = await readZipCsv(path.join(zipDir, `${sym}-fund-${m}.zip`));
      if (k1Csv) k1Parts.push(...parseKlineCsv(k1Csv));
      if (fCsv) fundParts.push(...parseFundingCsv(fCsv));
    }
    if (!k1Parts.length || !fundParts.length) continue;
    k1Parts.sort((a, b) => a[0] - b[0]); fundParts.sort((a, b) => a.time - b.time);
    const fMap = new Map(); for (const f of fundParts) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
    const p1Idx = new Map(); for (let z = 0; z < k1Parts.length; z++) p1Idx.set(k1Parts[z][0], z);
    const hBars = build1hBars(k15);
    const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);

    for (const c of cands) {
      const idx0 = p1Idx.get(c.closeTs);
      if (idx0 === undefined || idx0 + 80 >= k1Parts.length) continue;
      const p15 = k1Parts[idx0 + 14]?.[4]; if (!p15) continue;
      const fundRate = getLatestFunding(fundParts, c.ts);
      const fp = fundRate * 100; if (!(fp < 0 && fp > -0.05)) continue;
      const hi = hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
      if (hi === undefined || hi < 25) continue;
      const kr = computeKrutonsMetrics(hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
      if (!kr.ready || kr.volScore < 70 || kr.overboughtMR < 60) continue;

      const h12_5 = c.f12 && ((c.pk12 - p15) / c.pk12) * 100 >= 5;
      const h24_4 = c.f24_4 && ((c.pk24 - p15) / c.pk24) * 100 >= 4;
      const h24_5 = c.f24_5 && ((c.pk24 - p15) / c.pk24) * 100 >= 5;
      if (!h12_5 && !h24_4 && !h24_5) continue;

      const entryIdx = idx0 + 15, entryRef = k1Parts[entryIdx][1];
      const usePeak = (h24_5 || h24_4) ? c.pk24 : c.pk12;
      const sl005 = usePeak * 1.005;
      const slDistPct = ((sl005 - entryRef) / entryRef) * 100;
      if (!(slDistPct > 0)) continue;

      const tag = h24_5 ? '24h_-5%' : h24_4 ? '24h_-4%' : '12h_-5%';
      const is12Only = tag === '12h_-5%';
      const r = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const s = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const rH = is12Only ? simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 6, tp2Pct: 14, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: WALLET_K_CONFIG.slSniper }) : r;
      const sH = is12Only ? simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 6, tp2Pct: 14, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: WALLET_K_CONFIG.slSniper }) : s;
      const rO = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });
      const sO = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });

      let maePct = 0;
      for (let j = entryIdx; j < k1Parts.length && k1Parts[j][0] <= r.exitTs; j++) { const a = ((k1Parts[j][2] - entryRef) / entryRef) * 100; if (a > maePct) maePct = a; }
      const br = breadthByTs.get(c.ts) || [0, 1];
      out.push({
        half: halfLabel, sym, entryTs: k1Parts[entryIdx][0], tag, slDistPct, maePct,
        c24: c.c24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore, h24_5,
        btc7d: btc.retDays(c.ts, 7), btc14d: btc.retDays(c.ts, 14), btc24h: btc.retDays(c.ts, 1),
        breadthPct: (br[0] / br[1]) * 100,
        r, s, rH, sH, rO, sO
      });
    }
  }
  return out;
}

async function loadExistingVault(halfLabel, dir, rosterFile, mode, subList, isGzip, btc) {
  const roster = JSON.parse(await fs.readFile(path.join(dir, rosterFile), 'utf8'));
  const symsSet = new Set();
  for (const k of subList) { for (const s of (mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck]) || []) symsSet.add(s); }
  const staticCtx = new Map();
  for (const sym of symsSet) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(dir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      const c24Map = new Map(); for (let i = 96; i < k15.length; i++) c24Map.set(k15[i][0], ((k15[i][4] - k15[i - 96][4]) / k15[i - 96][4]) * 100);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx, c24Map });
    } catch {}
  }

  const out = [];
  const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
  for (let idx = 0; idx < subList.length; idx++) {
    const item = subList[idx];
    let cStart, cEnd, syms, chunkPathDir;
    if (mode === 'month') {
      const [yr, mo] = item.split('-').map(Number);
      cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
      syms = roster.monthSymbols[item] || []; chunkPathDir = path.join(dir, 'chunks_1m', item);
    } else {
      cStart = roster.startTs + idx * (totalSpan / 3); cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
      syms = roster.chunkSymbols[item.ck] || []; chunkPathDir = path.join(dir, item.chunkDir, item.sub);
    }

    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      for (let i = 98; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const c12 = ((b[4] - k15[i - 48][4]) / k15[i - 48][4]) * 100;
        const c24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (c12 < 10 && c24 < 10) continue;
        const pk12 = peakOver(k15, i, 48), pk24 = peakOver(k15, i, 96);
        const f12 = c12 >= 10 && ((pk12 - b[4]) / pk12) * 100 >= 5 && ((pk12 - k15[i - 1][4]) / pk12) * 100 < 5;
        const f24_4 = c24 >= 10 && ((pk24 - b[4]) / pk24) * 100 >= 4 && ((pk24 - k15[i - 1][4]) / pk24) * 100 < 4;
        const f24_5 = c24 >= 10 && ((pk24 - b[4]) / pk24) * 100 >= 5 && ((pk24 - k15[i - 1][4]) / pk24) * 100 < 5;
        if (!f12 && !f24_4 && !f24_5) continue;
        if (!cands.has(sym)) cands.set(sym, []);
        cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, pk12, pk24, c12, c24, f12, f24_4, f24_5 });
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        if (isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
        else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
      } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4]; if (!p15) continue;
        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fp = fundRate * 100; if (!(fp < 0 && fp > -0.05)) continue;
        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
        if (!kr.ready || kr.volScore < 70 || kr.overboughtMR < 60) continue;

        const h12_5 = c.f12 && ((c.pk12 - p15) / c.pk12) * 100 >= 5;
        const h24_4 = c.f24_4 && ((c.pk24 - p15) / c.pk24) * 100 >= 4;
        const h24_5 = c.f24_5 && ((c.pk24 - p15) / c.pk24) * 100 >= 5;
        if (!h12_5 && !h24_4 && !h24_5) continue;

        const entryIdx = idx0 + 15, entryRef = perp1m[entryIdx][1];
        const usePeak = (h24_5 || h24_4) ? c.pk24 : c.pk12;
        const sl005 = usePeak * 1.005;
        const slDistPct = ((sl005 - entryRef) / entryRef) * 100;
        if (!(slDistPct > 0)) continue;

        const rSyms = roster.rosterByTime[c.ts] || [];
        let g = 0, tot = 0;
        for (const rs of rSyms) { const cv = staticCtx.get(rs)?.c24Map.get(c.ts); if (cv !== undefined) { tot++; if (cv > 0) g++; } }
        const breadthPct = tot > 0 ? (g / tot) * 100 : 50;

        const tag = h24_5 ? '24h_-5%' : h24_4 ? '24h_-4%' : '12h_-5%';
        const is12Only = tag === '12h_-5%';
        const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
        const s = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
        const rH = is12Only ? simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 6, tp2Pct: 14, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: WALLET_K_CONFIG.slSniper }) : r;
        const sH = is12Only ? simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 6, tp2Pct: 14, atrPct: kr.atrPct, fundingMap: fMapFix(sc.fMap), friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: WALLET_K_CONFIG.slSniper }) : s;
        const rO = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });
        const sO = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });

        let maePct = 0;
        for (let j = entryIdx; j < perp1m.length && perp1m[j][0] <= r.exitTs; j++) { const a = ((perp1m[j][2] - entryRef) / entryRef) * 100; if (a > maePct) maePct = a; }
        out.push({
          half: halfLabel, sym, entryTs: perp1m[entryIdx][0], tag, slDistPct, maePct,
          c24: c.c24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore, h24_5,
          btc7d: btc.retDays(c.ts, 7), btc14d: btc.retDays(c.ts, 14), btc24h: btc.retDays(c.ts, 1),
          breadthPct, r, s, rH, sH, rO, sO
        });
      }
    }
  }
  return out;
}
function fMapFix(m) { return m; }

async function main() {
  const t0 = Date.now();
  const btc = await buildBtcReturnsMap();
  console.log('Loading all 24 months (2025 H1 blind + 2025 H2 + 2026 H1 + 2026 H2)...');

  const q1 = await loadH12025Half('2025_H1', '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips', ['2025-01','2025-02','2025-03'], Date.UTC(2025,0,4), Date.UTC(2025,2,30), btc);
  const q2 = await loadH12025Half('2025_H1', '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips', ['2025-04','2025-05','2025-06'], Date.UTC(2025,3,4), Date.UTC(2025,5,29), btc);
  const h2_25 = await loadExistingVault('2025_H2', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'month', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], true, btc);
  const h1_26 = await loadExistingVault('2026_H1', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'month', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], true, btc);
  const q3_26 = await loadExistingVault('2026_H2', '/tmp/token_scanner_90d_oos', 'roster_oos.json', 'chunk', [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], false, btc);
  const q4_26 = await loadExistingVault('2026_H2', '/tmp/token_scanner_90d', 'roster_90d.json', 'chunk', [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], false, btc);

  const pool = [...q1, ...q2, ...h2_25, ...h1_26, ...q3_26, ...q4_26];
  const halves = ['2025_H1', '2025_H2', '2026_H1', '2026_H2'];
  console.log(`Loaded pool=${pool.length} in ${((Date.now()-t0)/1000).toFixed(1)}s.\n`);

  const show = (lbl, pred, { cdH = 6, baseRisk = 10, maxMarginFrac = 0.33, tiered = false, useH = false, useO = false } = {}) => {
    const byH = halves.map((h) => {
      const sub = pool.filter((x) => x.half === h && pred(x)).map((x) => useO ? { ...x, r: x.rO, s: x.sO } : useH ? { ...x, r: x.rH, s: x.sH } : x);
      return applyCooldown(sub, cdH);
    });
    const all = byH.flat();
    const wAll = simWallet(all, 'r', { baseRisk, maxMarginFrac, tiered });
    const wAllS = simWallet(all, 's', { baseRisk, maxMarginFrac, tiered });
    const hStr = byH.map((arr) => {
      const w = simWallet(arr, 'r', { baseRisk, maxMarginFrac, tiered });
      return `${w.roi >= 0 ? '+' : ''}${w.roi.toFixed(0)}%`;
    }).join(' | ');
    const pfStr = byH.map((arr) => pfOf(arr, 'r').toFixed(2)).join(' ');
    const greenH = byH.filter((arr) => simWallet(arr, 'r', { baseRisk, maxMarginFrac, tiered }).roi > 0).length;
    console.log(
      `  ${lbl.padEnd(32)} | n=${String(all.length).padStart(3)} | WR:${wAll.wr.toFixed(1)}% PF:${pfOf(all,'r').toFixed(2)}(S:${pfOf(all,'s').toFixed(2)}) | 24M:$${wAll.endEq.toFixed(0).padStart(5)}(S:${wAllS.roi>=0?'+':''}${wAllS.roi.toFixed(0)}%) DD:${wAll.dd.toFixed(0)}% | ${greenH}/4 | [${pfStr}] | ${hStr}`
    );
  };

  const comboC = (x) => x.ob >= 60 && x.vol >= 80 && x.mom < 95;
  const orig = (x) => x.c24 >= 15 && x.ob >= 70 && x.vol >= 70 && x.h24_5;

  console.log('=== 24-MONTH NO-CHEATING TEST (Halves: [2025_H1* | 2025_H2 | 2026_H1 | 2026_H2] · * = TRUE BLIND!) ===\n');
  console.log('--- A. BASELINES ---');
  show('COMBO C RAW (10%/33%)',         comboC);
  show('COMBO C RAW (safe 5%/25%)',     comboC, { baseRisk: 5, maxMarginFrac: 0.25 });
  show('ORIG RAW (5%/25%, 12h CD)',     orig,   { cdH: 12, baseRisk: 5, maxMarginFrac: 0.25, useO: true });

  console.log('\n--- B. FIX 1: MACRO REGIME GATE (BTC 7d / 14d / 24h / Alt Breadth) ---');
  show('BTC 7d <= +5%',                 (x) => comboC(x) && x.btc7d <= 5);
  show('BTC 7d <= +3%',                 (x) => comboC(x) && x.btc7d <= 3);
  show('BTC 7d <= 0% (BTC down week)',  (x) => comboC(x) && x.btc7d <= 0);
  show('BTC 14d <= +5%',                (x) => comboC(x) && x.btc14d <= 5);
  show('BTC 14d <= 0%',                 (x) => comboC(x) && x.btc14d <= 0);
  show('BTC 24h <= +2%',                (x) => comboC(x) && x.btc24h <= 2);
  show('Alt Breadth <= 65% green',      (x) => comboC(x) && x.breadthPct <= 65);
  show('Alt Breadth <= 50% green',      (x) => comboC(x) && x.breadthPct <= 50);

  console.log('\n--- C. FIX 2: SKIP LATE-CHASING (max slDistPct, NOT hard SL cap) ---');
  show('slDistPct <= 10%',              (x) => comboC(x) && x.slDistPct <= 10);
  show('slDistPct <= 9%',               (x) => comboC(x) && x.slDistPct <= 9);
  show('slDistPct <= 8%',               (x) => comboC(x) && x.slDistPct <= 8);

  console.log('\n--- D. FIX 3: CONVICTION-TIERED SIZING & FIX 4: 12h HORIZON TP ---');
  show('Tiered (24h-5%=10%, else=5%)',  comboC, { tiered: true });
  show('12h_-5% tighter TP (-6/-14)',   comboC, { useH: true });
  show('Tiered + 12h TP (-6/-14)',      comboC, { tiered: true, useH: true });

  console.log('\n--- E. CLEAN COMBINED CANDIDATES (All Fixes Together) ---');
  show('BTC7<=3 + sl<=9 + Tiered',      (x) => comboC(x) && x.btc7d <= 3 && x.slDistPct <= 9,  { tiered: true });
  show('BTC7<=0 + sl<=10 + Tiered',     (x) => comboC(x) && x.btc7d <= 0 && x.slDistPct <= 10, { tiered: true });
  show('BTC14<=0 + sl<=10 + Tiered',    (x) => comboC(x) && x.btc14d <= 0 && x.slDistPct <= 10,{ tiered: true });
  show('Breadth<=50 + sl<=9 + Tiered',  (x) => comboC(x) && x.breadthPct <= 50 && x.slDistPct <= 9, { tiered: true });
  show('BTC7<=3 + Br<=65 + sl<=9 + T',  (x) => comboC(x) && x.btc7d <= 3 && x.breadthPct <= 65 && x.slDistPct <= 9, { tiered: true });
  show('ORIG + BTC7<=0 (5%/25%)',       (x) => orig(x) && x.btc7d <= 0, { cdH: 12, baseRisk: 5, maxMarginFrac: 0.25, useO: true });
  show('ORIG + BTC14<=0 (5%/25%)',      (x) => orig(x) && x.btc14d <= 0, { cdH: 12, baseRisk: 5, maxMarginFrac: 0.25, useO: true });
  show('ORIG + Breadth<=50 (5%/25%)',   (x) => orig(x) && x.breadthPct <= 50, { cdH: 12, baseRisk: 5, maxMarginFrac: 0.25, useO: true });
}

main().catch((e) => { console.error(e); process.exit(1); });
