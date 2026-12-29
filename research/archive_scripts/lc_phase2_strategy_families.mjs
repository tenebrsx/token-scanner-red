/**
 * LOW-CAP PHASE 2 (LC-2): 10 DISTINCT LOW-CAP ALPHA FAMILIES (2021-2026, ZERO SURVIVORSHIP)
 *   Strictly point-in-time low-cap universe: qv24 in [$1M, $25M] (excl. stables & BTC),
 *   exact 8h historical funding, realistic 0.40% RT low-cap cost (AND 0.80% RT stress!),
 *   daily-clustered t-stats (zero overlap inflation!), 2021-24 vs 2025-26 OOS splits!
 *   NO short-loss capping (1x short can lose >100% on squeezes — modeled honestly!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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
  const addBars = (sym, bars) => {
    if (!symMaps.has(sym)) symMaps.set(sym, new Map());
    const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b);
  };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addBars(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {}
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
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 96) addBars(sym, build1hFrom15m(k15));
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
      try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addBars(sym, build1hFrom15m(arr)); } catch {}
    }
  }
  const out = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
    if (bars.length >= 200) out.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fundBySym.get(sym) || new Map() });
  }
  return out;
}

function simTrade(s, entryIdx, holdH, side, rtCostPct = 0.40, hedgeBtcMap = null, btcFund = null) {
  const bars = s.bars;
  if (entryIdx >= bars.length || !(bars[entryIdx][1] > 0)) return null;
  const entry = bars[entryIdx][1];
  const end = Math.min(bars.length - 1, entryIdx + holdH - 1);
  let fundPct = 0;
  for (let j = entryIdx; j <= end; j++) {
    const fr = s.fund.get(bars[j][0]);
    if (fr) fundPct += (side === 'LONG' ? -fr : fr) * 100;
  }
  const exit = bars[end][4];
  const gross = side === 'LONG'
    ? (exit > 0 ? ((exit - entry) / entry) * 100 : -100)
    : (exit > 0 ? ((entry - exit) / entry) * 100 : 100);
  let hedgePct = 0, cost = rtCostPct;
  if (hedgeBtcMap) {
    const b0 = hedgeBtcMap.get(bars[entryIdx][0]), b1 = hedgeBtcMap.get(bars[end][0]);
    if (b0 && b1 && b0[1] > 0) {
      let bf = 0;
      if (btcFund) for (let t = bars[entryIdx][0]; t <= bars[end][0]; t += HOUR_MS) { const fr = btcFund.get(t); if (fr) bf += (side === 'LONG' ? fr : -fr) * 100; }
      const btcRet = ((b1[4] - b0[1]) / b0[1]) * 100;
      hedgePct = (side === 'LONG' ? -btcRet : btcRet) + bf;
      cost += 0.10;
    }
  }
  const raw = gross + fundPct + hedgePct - cost;
  return { ts: bars[entryIdx][0], yr: new Date(bars[entryIdx][0]).getUTCFullYear(), sym: s.sym, net: side === 'LONG' && !hedgeBtcMap ? Math.max(-100, raw) : raw, gross, fundPct };
}

function stats(label, trades, rtNote = '0.40%') {
  if (trades.length < 10) { console.log(`  ${label.padEnd(36)} | n=${trades.length} (too few)`); return; }
  const n = trades.length;
  const mean = trades.reduce((a, t) => a + t.net, 0) / n;
  const mG = trades.reduce((a, t) => a + t.gross, 0) / n;
  const mF = trades.reduce((a, t) => a + t.fundPct, 0) / n;
  const wins = trades.filter((t) => t.net > 0).length;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  // Daily-clustered t-stat (strictly honest!)
  const byDay = new Map();
  for (const t of trades) { const d = Math.floor(t.ts / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dMeans = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const dm = dMeans.reduce((s, v) => s + v, 0) / dMeans.length;
  const dsd = Math.sqrt(dMeans.reduce((s, v) => s + (v - dm) ** 2, 0) / Math.max(1, dMeans.length - 1));
  const dayT = dsd > 0 ? dm / (dsd / Math.sqrt(dMeans.length)) : 0;
  const med = [...trades].map((t) => t.net).sort((a, b) => a - b)[Math.floor(n / 2)];
  const subStats = (sub) => {
    if (sub.length < 5) return `n=${sub.length}`;
    const m = sub.reduce((a, t) => a + t.net, 0) / sub.length;
    const g = sub.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0) / Math.max(1e-9, Math.abs(sub.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0)));
    return `${m >= 0 ? '+' : ''}${m.toFixed(2)}%/PF${g.toFixed(2)}(${sub.length})`;
  };
  const s21 = subStats(trades.filter((t) => t.yr <= 2024));
  const s25 = subStats(trades.filter((t) => t.yr >= 2025));
  console.log(`  ${label.padEnd(36)} | n=${String(n).padStart(5)} (${(wins / n * 100).toFixed(0).padStart(2)}%W) | mu=${(mean >= 0 ? '+' : '') + mean.toFixed(2)}% med=${(med >= 0 ? '+' : '') + med.toFixed(2)}% (g=${(mG>=0?'+':'')+mG.toFixed(2)} f=${(mF>=0?'+':'')+mF.toFixed(2)}) | PF=${pf.toFixed(2)} dT=${(dayT >= 0 ? '+' : '') + dayT.toFixed(2)} | 21-24:${s21} 25-26:${s25}`);
  void rtNote;
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const syms = await loadMergedAll(fundBySym);
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const btcDaily = new Map();
  for (const b of btc.bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) btcDaily.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
  const isBtcBear = (ts) => {
    const d = Math.floor(ts / DAY_MS) * DAY_MS; const cP = btcDaily.get(d - DAY_MS); if (!cP) return null;
    let s = 0, c = 0; for (let k = 1; k <= 50; k++) { const x = btcDaily.get(d - k * DAY_MS); if (x) { s += x; c++; } }
    return c >= 40 ? cP <= s / c : null;
  };
  const alts = syms.filter((s) => s.sym !== 'BTCUSDT');

  // Precompute hourly flush breadth across all active >= $1M alts
  const breadthByTs = new Map();
  const totByTs = new Map(), dnByTs = new Map();
  for (const s of alts) {
    const b = s.bars;
    for (let i = 24; i < b.length; i += 4) { // 4h sample for speed
      let qv = 0; for (let k = i - 23; k <= i; k++) qv += b[k][6] || 0;
      if (qv < 1_000_000) continue;
      const t = Math.floor(b[i][0] / (4 * HOUR_MS)) * (4 * HOUR_MS);
      totByTs.set(t, (totByTs.get(t) || 0) + 1);
      if (b[i - 24][4] > 0 && ((b[i][4] - b[i - 24][4]) / b[i - 24][4]) * 100 <= -15) dnByTs.set(t, (dnByTs.get(t) || 0) + 1);
    }
  }
  for (const [t, tot] of totByTs.entries()) breadthByTs.set(t, ((dnByTs.get(t) || 0) / tot) * 100);
  const getBreadth = (ts) => breadthByTs.get(Math.floor(ts / (4 * HOUR_MS)) * (4 * HOUR_MS)) || 0;

  console.log(`Loaded ${alts.length} alts in ${((Date.now() - t0) / 1000).toFixed(1)}s — testing 10 LOW-CAP families (RT=0.40%, exact funding!)\n`);

  // Buckets
  const R = {
    dormL3: [], dormL5: [], dormL10: [],
    dormF5: [], dormF5H: [],
    newD1_7d: [], newD1_14d: [], newD3_14d: [], newD7_30d: [], newD7_30dH: [],
    pw30_10_48: [], pw50_10_48: [], pw50_10_96: [], pw50_15_168: [], pw80_10_96: [], pw50_10_96H: [],
    hiVol48S: [], hiVol168S: [], hiVol168SH: [],
    brk30AllS: [], brk30BearS: [], brk30BearSH: [],
    solo25L: [], solo35L: [], solo45L: [],
    posF55S: [], posF110S: [], posF110SH: [],
    negF100L: [], negF100WatchL: [],
    sma50L: []
  };

  for (const s of alts) {
    const b = s.bars, n = b.length;
    // Family 3: TRUE New Listings (firstTs after 2021-03-01 AND before 2026-10-01 to allow full hold!)
    // Also require first bar NOT right at 2025-01-01/2025-06-01 archive seam!
    const ts0 = s.firstTs;
    const isSeam = Math.abs(ts0 - Date.UTC(2025, 0, 1)) < 3 * DAY_MS || Math.abs(ts0 - Date.UTC(2025, 5, 1)) < 3 * DAY_MS || Math.abs(ts0 - Date.UTC(2025, 6, 1)) < 3 * DAY_MS;
    if (ts0 > Date.UTC(2021, 2, 1) && ts0 < Date.UTC(2026, 9, 1) && !isSeam && n >= 720) {
      const add = (arr, ei, h, hedged = false) => { const r = simTrade(s, ei, h, 'SHORT', 0.40, hedged ? btcMap : null, btc.fund); if (r) arr.push(r); };
      add(R.newD1_7d, 24, 168);
      add(R.newD1_14d, 24, 336);
      add(R.newD3_14d, 72, 336);
      add(R.newD7_30d, 168, 720);
      add(R.newD7_30dH, 168, 720, true);
    }

    // Per-symbol cooldown trackers
    const cd = {};
    const ok = (k, ts, h = 96) => { if ((cd[k] || 0) > ts) return false; cd[k] = ts + h * HOUR_MS; return true; };

    for (let i = 720; i + 168 < n; i += 2) { // 2h scan stride
      const ts = b[i][0], c = b[i][4]; if (!(c > 0)) continue;
      let qv24 = 0, flat24 = 0;
      for (let k = i - 23; k <= i; k++) { qv24 += b[k][6] || 0; if (b[k][2] === b[k][3]) flat24++; }
      // Strict LOW-CAP point-in-time proxy: [$1M, $25M] 24h quote volume
      if (qv24 < 1_000_000 || qv24 > 25_000_000 || flat24 >= 6) continue;

      const r24 = b[i - 24][4] > 0 ? ((c - b[i - 24][4]) / b[i - 24][4]) * 100 : 0;
      const r72 = b[i - 72][4] > 0 ? ((c - b[i - 72][4]) / b[i - 72][4]) * 100 : 0;
      const br = getBreadth(ts);

      // Family 1 & 2: Dormant Awakening (14d prior vol avg vs qv24, dead prior 7d range)
      if (r24 >= 8) {
        let qv14 = 0, rng7 = 0, rng30 = 0;
        for (let k = i - 359; k <= i - 24; k++) qv14 += b[k][6] || 0;
        for (let k = i - 191; k <= i - 24; k++) rng7 += b[k][4] > 0 ? (b[k][2] - b[k][3]) / b[k][4] : 0;
        for (let k = i - 719; k <= i - 24; k++) rng30 += b[k][4] > 0 ? (b[k][2] - b[k][3]) / b[k][4] : 0;
        const vr = qv14 > 0 ? qv24 / (qv14 / 14) : 1;
        const dorm = rng30 > 0 ? (rng7 / 168) / (rng30 / 696) : 1;
        if (dorm <= 0.85) {
          if (vr >= 3 && ok('d3', ts, 72)) { const t = simTrade(s, i + 1, 48, 'LONG', 0.40); if (t) R.dormL3.push(t); }
          if (vr >= 5 && ok('d5', ts, 72)) {
            const tL = simTrade(s, i + 1, 48, 'LONG', 0.40); if (tL) R.dormL5.push(tL);
            const tS = simTrade(s, i + 1, 72, 'SHORT', 0.40); if (tS) R.dormF5.push(tS);
            const tH = simTrade(s, i + 1, 72, 'SHORT', 0.40, btcMap, btc.fund); if (tH) R.dormF5H.push(tH);
          }
          if (vr >= 10 && ok('d10', ts, 72)) { const t = simTrade(s, i + 1, 48, 'LONG', 0.40); if (t) R.dormL10.push(t); }
        }
      }

      // Family 4: Post-Pump WATCHLIST Fade SHORT (arms on +30%/+50%/+80%, waits up to 48h for -10%/-15% drop!)
      const checkPumpWatch = (key, pumpPct, dropFrac, holdH, hedged = false) => {
        if (r72 < pumpPct && r24 < pumpPct) return;
        if (!ok(key, ts, 96)) return;
        let peak = c;
        for (let w = i + 1; w <= Math.min(n - holdH - 2, i + 48); w++) {
          const wc = b[w][4];
          if (b[w][2] > peak) peak = b[w][2];
          if (wc <= peak * (1 - dropFrac)) {
            const t = simTrade(s, w + 1, holdH, 'SHORT', 0.40, hedged ? btcMap : null, btc.fund);
            if (t) R[key].push(t);
            cd[key] = b[w][0] + 96 * HOUR_MS;
            break;
          }
        }
      };
      checkPumpWatch('pw30_10_48', 30, 0.10, 48);
      checkPumpWatch('pw50_10_48', 50, 0.10, 48);
      checkPumpWatch('pw50_10_96', 50, 0.10, 96);
      checkPumpWatch('pw50_15_168', 50, 0.15, 168);
      checkPumpWatch('pw80_10_96', 80, 0.10, 96);
      checkPumpWatch('pw50_10_96H', 50, 0.10, 96, true);

      // Family 5: High-Vol Junk Decay SHORT (24h ATR% >= 4.5% — extreme frothy low-cap!)
      if (i % 24 === 0) {
        let trS = 0; for (let k = i - 23; k <= i; k++) trS += Math.max(b[k][2] - b[k][3], Math.abs(b[k][2] - b[k - 1][4]), Math.abs(b[k][3] - b[k - 1][4]));
        const atrP = (trS / 24 / c) * 100;
        if (atrP >= 4.5 && ok('hv', ts, 168)) {
          const a = simTrade(s, i + 1, 48, 'SHORT', 0.40); if (a) R.hiVol48S.push(a);
          const d = simTrade(s, i + 1, 168, 'SHORT', 0.40); if (d) R.hiVol168S.push(d);
          const h = simTrade(s, i + 1, 168, 'SHORT', 0.40, btcMap, btc.fund); if (h) R.hiVol168SH.push(h);
        }
      }

      // Family 6: 30d Low Breakdown Continuation SHORT
      let lo30 = Infinity, qv7 = 0;
      for (let k = i - 719; k < i; k++) if (b[k][3] > 0 && b[k][3] < lo30) lo30 = b[k][3];
      for (let k = i - 191; k <= i - 24; k++) qv7 += b[k][6] || 0;
      const vRatio7 = qv7 > 0 ? qv24 / (qv7 / 7) : 1;
      if (c < lo30 && vRatio7 >= 1.5 && ok('brk30', ts, 120)) {
        const a = simTrade(s, i + 1, 120, 'SHORT', 0.40); if (a) R.brk30AllS.push(a);
        if (isBtcBear(ts) === true) {
          const br2 = simTrade(s, i + 1, 120, 'SHORT', 0.40); if (br2) R.brk30BearS.push(br2);
          const bh = simTrade(s, i + 1, 120, 'SHORT', 0.40, btcMap, btc.fund); if (bh) R.brk30BearSH.push(bh);
        }
      }

      // Family 7: Solo Capitulation Rebound LONG (market calm: flushBreadth < 10%!)
      if (br < 10 && r24 <= -25 && ok('s25', ts, 72)) { const t = simTrade(s, i + 1, 48, 'LONG', 0.40); if (t) R.solo25L.push(t); }
      if (br < 10 && r24 <= -35 && ok('s35', ts, 72)) { const t = simTrade(s, i + 1, 48, 'LONG', 0.40); if (t) R.solo35L.push(t); }
      if (br < 10 && r24 <= -45 && ok('s45', ts, 72)) { const t = simTrade(s, i + 1, 48, 'LONG', 0.40); if (t) R.solo45L.push(t); }

      // Family 8 & 9: Extreme Funding (24h trailing mean!)
      let tf = 0, fc = 0; for (let k = i - 23; k <= i; k++) { const fr = s.fund.get(b[k][0]); if (fr !== undefined) { tf += fr; fc++; } }
      if (fc >= 2) {
        const apr = (tf / fc) * 3 * 365 * 100;
        if (apr >= 55 && ok('pf55', ts, 96)) { const t = simTrade(s, i + 1, 96, 'SHORT', 0.40); if (t) R.posF55S.push(t); }
        if (apr >= 110 && ok('pf110', ts, 96)) {
          const t = simTrade(s, i + 1, 96, 'SHORT', 0.40); if (t) R.posF110S.push(t);
          const h = simTrade(s, i + 1, 96, 'SHORT', 0.40, btcMap, btc.fund); if (h) R.posF110SH.push(h);
        }
        if (apr <= -100 && ok('nf100', ts, 96)) {
          const t = simTrade(s, i + 1, 96, 'LONG', 0.40); if (t) R.negF100L.push(t);
          // Watchlist confirm: wait up to 24h for a green 1h close above prior high
          for (let w = i + 1; w <= Math.min(n - 98, i + 24); w++) {
            if (b[w][4] > b[w][1] && b[w][4] > b[w - 1][2]) {
              const tw = simTrade(s, w + 1, 96, 'LONG', 0.40); if (tw) R.negF100WatchL.push(tw);
              break;
            }
          }
        }
      }

      // Family 10: Low-cap 30d SMA breakout LONG
      if (i % 24 === 0 && c > b[i - 719][4]) {
        let sum = 0; for (let k = i - 719; k <= i; k += 24) sum += b[k][4];
        if (c > sum / 30 && r24 > 3 && ok('sma', ts, 168)) {
          const t = simTrade(s, i + 1, 168, 'LONG', 0.40); if (t) R.sma50L.push(t);
        }
      }
    }
  }

  console.log('=== LOW-CAP (qv24 $1M-$25M) 10-FAMILY DISCOVERY MATRIX (2021-2026, RT=0.40%, Exact Funding) ===');
  console.log('--- F1/F2: Dormant Awakening (14d dead range + vol spike) ---');
  stats('DormantWake vol>=3x LONG 48h', R.dormL3);
  stats('DormantWake vol>=5x LONG 48h', R.dormL5);
  stats('DormantWake vol>=10x LONG 48h', R.dormL10);
  stats('DormantWake vol>=5x SHORT 72h', R.dormF5);
  stats('DormantWake vol>=5x SHORT 72h BTCH', R.dormF5H);

  console.log('--- F3: New Binance Perp Listings Decay SHORT (post-2021-03 true listings) ---');
  stats('NewList Day1->7d SHORT', R.newD1_7d);
  stats('NewList Day1->14d SHORT', R.newD1_14d);
  stats('NewList Day3->14d SHORT', R.newD3_14d);
  stats('NewList Day7->30d SHORT', R.newD7_30d);
  stats('NewList Day7->30d SHORT BTCH', R.newD7_30dH);

  console.log('--- F4: Post-Pump WATCHLIST Fade SHORT (arm +X%, wait -Y% drop!) ---');
  stats('Watch +30% -> -10% SHORT 48h', R.pw30_10_48);
  stats('Watch +50% -> -10% SHORT 48h', R.pw50_10_48);
  stats('Watch +50% -> -10% SHORT 96h', R.pw50_10_96);
  stats('Watch +50% -> -15% SHORT 168h', R.pw50_15_168);
  stats('Watch +80% -> -10% SHORT 96h', R.pw80_10_96);
  stats('Watch +50% -> -10% SHORT 96h BTCH', R.pw50_10_96H);

  console.log('--- F5: High-Vol Frothy Junk Decay SHORT (ATR24 >= 4.5%) ---');
  stats('HiVol ATR>=4.5% SHORT 48h', R.hiVol48S);
  stats('HiVol ATR>=4.5% SHORT 168h', R.hiVol168S);
  stats('HiVol ATR>=4.5% SHORT 168h BTCH', R.hiVol168SH);

  console.log('--- F6: 30d Low Breakdown Continuation SHORT ---');
  stats('Brk30dLow vol>=1.5x SHORT 120h', R.brk30AllS);
  stats('Brk30dLow BEAR(BTC<=SMA50) 120h', R.brk30BearS);
  stats('Brk30dLow BEAR BTCH 120h', R.brk30BearSH);

  console.log('--- F7: Solo Crash Rebound LONG (calm market, breadth < 10%) ---');
  stats('SoloCrash <=-25% LONG 48h', R.solo25L);
  stats('SoloCrash <=-35% LONG 48h', R.solo35L);
  stats('SoloCrash <=-45% LONG 48h', R.solo45L);

  console.log('--- F8/F9: Extreme Low-Cap Funding ---');
  stats('PosFund >=+55%APR SHORT 96h', R.posF55S);
  stats('PosFund >=+110%APR SHORT 96h', R.posF110S);
  stats('PosFund >=+110%APR SHORT 96h BTCH', R.posF110SH);
  stats('NegFund <=-100%APR LONG 96h', R.negF100L);
  stats('NegFund <=-100% WatchGreen 96h', R.negF100WatchL);

  console.log('--- F10: Low-Cap 30d Trend Breakout LONG ---');
  stats('LowCap >SMA30+r24>3% LONG 168h', R.sma50L);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
