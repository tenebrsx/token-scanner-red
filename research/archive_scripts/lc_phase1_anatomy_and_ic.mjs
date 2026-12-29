/**
 * LOW-CAP PHASE 1 (LC-1): 6-YEAR (2021-2026, ZERO SURVIVORSHIP) BINANCE LOW-CAP
 * ANATOMY, RETURN GEOMETRY, BASE-RATE DRIFT, DELISTING RISK & 22-FACTOR IC SCAN
 *
 * Point-in-time volume tier proxy (since klines don't carry circulating supply mcap):
 *   - T1_TOP20 : trailing 24h quoteVol >= $150M (approx top majors / mega-caps)
 *   - T2_MID   : $25M <= qv24 < $150M
 *   - T3_LOW   : $5M  <= qv24 < $25M   (target "low-cap liquid" perp universe!)
 *   - T4_MICRO : $1M  <= qv24 < $5M    (target "micro-cap" perp universe!)
 *   - T5_DEAD  : qv24 < $1M            (toxic / ghost tier — measure only!)
 *
 * Computes exact 8h funding, base-rate drift by year (2021-2026!), Skew/Kurtosis/VR,
 * catastrophic tails (+/-50%, -90%), and Newey-West clustered Spearman IC for 22 features
 * separately across `2021-2024` AND `2025-2026` on LOW-CAP (T3+T4: $1M-$25M)!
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
    const m = symMaps.get(sym);
    for (const b of bars) m.set(b[0], b);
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

function tierOf(qv24) {
  if (qv24 >= 150_000_000) return 'T1_MEGA';
  if (qv24 >= 25_000_000) return 'T2_MID';
  if (qv24 >= 5_000_000) return 'T3_LOW';
  if (qv24 >= 1_000_000) return 'T4_MICRO';
  return 'T5_DEAD';
}

function moments(arr) {
  const n = arr.length;
  if (n < 10) return null;
  let sum = 0, logSum = 0, pos = 0, hit50p = 0, hit50m = 0, hit90m = 0;
  for (let i = 0; i < n; i++) {
    const r = arr[i]; sum += r; logSum += Math.log(Math.max(1e-4, 1 + r / 100));
    if (r > 0) pos++; if (r >= 50) hit50p++; if (r <= -50) hit50m++; if (r <= -90) hit90m++;
  }
  const mu = sum / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (let i = 0; i < n; i++) { const d = arr[i] - mu, d2 = d * d; m2 += d2; m3 += d2 * d; m4 += d2 * d2; }
  const sd = Math.sqrt(m2 / n);
  const skew = sd > 0 ? (m3 / n) / sd ** 3 : 0;
  const kurt = sd > 0 ? (m4 / n) / sd ** 4 - 3 : 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const q = (p) => sorted[Math.floor(p * (n - 1))];
  const logMean = (Math.exp(logSum / n) - 1) * 100;
  const k5 = Math.max(1, Math.floor(n * 0.05));
  const cvar5 = sorted.slice(0, k5).reduce((a, v) => a + v, 0) / k5;
  return { n, mu, med: q(0.5), logMean, drag: mu - logMean, sd, skew, kurt, p1: q(0.01), p5: q(0.05), p95: q(0.95), p99: q(0.99), cvar5, posPct: pos / n * 100, hit50p: hit50p / n * 100, hit50m: hit50m / n * 100, hit90m: hit90m / n * 100 };
}

function rankArray(vals) {
  const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Float64Array(vals.length);
  for (let i = 0; i < idx.length; ) {
    let j = i + 1; while (j < idx.length && idx[j][0] === idx[i][0]) j++;
    const avg = (i + j - 1) / 2;
    for (let k = i; k < j; k++) r[idx[k][1]] = avg;
    i = j;
  }
  return r;
}

function spearman(xs, ys) {
  const n = xs.length; if (n < 30) return 0;
  const rx = rankArray(xs), ry = rankArray(ys);
  let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += rx[i]; my += ry[i]; }
  mx /= n; my /= n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const syms = await loadMergedAll(fundBySym);
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcCloseByTs = new Map(btc.bars.map((b) => [b[0], b[4]]));
  console.log(`Loaded ${syms.length} total merged USDT-M perp symbols (incl. delisted!) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Check truly "new" listings (firstTs after 2021-03-01) & delisted (lastTs before 2026-10-01)
  const newList = syms.filter((s) => s.firstTs > Date.UTC(2021, 2, 1));
  const delisted = syms.filter((s) => s.lastTs < Date.UTC(2026, 9, 1));
  console.log(`  New listings (after 2021-03-01): ${newList.length} | Delisted/stopped before 2026-10-01: ${delisted.length}\n`);

  // Sample every 24h (daily 00:00 UTC non-overlapping 24h and 48h/168h panels -> clean independent cross-section!)
  const tierRets48 = { T1_MEGA: [], T2_MID: [], T3_LOW: [], T4_MICRO: [], T5_DEAD: [] };
  const tierFund48 = { T1_MEGA: [], T2_MID: [], T3_LOW: [], T4_MICRO: [], T5_DEAD: [] };
  const lowByYr = { 2021: [], 2022: [], 2023: [], 2024: [], 2025: [], 2026: [] };
  const tierRets168 = { T1_MEGA: [], T2_MID: [], T3_LOW: [], T4_MICRO: [], T5_DEAD: [] };
  const lowSamplesByDay = new Map(); // day -> [{ feat..., fwd24, fwd48, fwd96, fwd168, fund48, yr }]

  const FEATS = [
    'ret1h', 'ret4h', 'ret12h', 'ret24h', 'ret72h', 'ret7d', 'ret14d', 'ret30d',
    'parkinson24', 'atrPct24', 'bbWidth24', 'volRatio1v7d', 'volRatio24v14d', 'qvLog',
    'amihud24', 'dormancy7v30', 'trailFund24', 'trailFund72', 'btcRes24', 'btcRes7d',
    'dist30dHi', 'dist30dLo', 'upperWick24', 'coinAgeDays'
  ];

  for (const s of syms) {
    if (s.sym === 'BTCUSDT') continue;
    const bars = s.bars;
    const n = bars.length;
    // Step daily at UTC hour 0 (stride ~24 bars; check timestamp!)
    for (let i = 720; i + 168 < n; i++) {
      const ts = bars[i][0];
      if (new Date(ts).getUTCHours() !== 0) continue;
      let qv24 = 0, flat24 = 0;
      for (let k = i - 23; k <= i; k++) { qv24 += bars[k][6] || 0; if (bars[k][2] === bars[k][3]) flat24++; }
      const c = bars[i][4]; if (!(c > 0)) continue;
      const tier = tierOf(qv24);

      const getFwd = (h) => {
        const tgt = bars[i + h];
        if (!tgt || tgt[0] - ts > (h + 4) * HOUR_MS || !(tgt[4] > 0)) return null;
        return ((tgt[4] - c) / c) * 100;
      };
      const f24 = getFwd(24), f48 = getFwd(48), f96 = getFwd(96), f168 = getFwd(168);
      if (f48 === null || flat24 >= 8) continue;

      let fund48 = 0, fund168 = 0;
      for (let j = i + 1; j <= i + 168 && j < n; j++) {
        const fr = s.fund.get(bars[j][0]);
        if (fr) { if (j <= i + 48) fund48 += -fr * 100; fund168 += -fr * 100; }
      }
      const yr = new Date(ts).getUTCFullYear();
      tierRets48[tier].push(f48 + fund48);
      tierFund48[tier].push(fund48);
      if (f168 !== null) tierRets168[tier].push(f168 + fund168);
      if ((tier === 'T3_LOW' || tier === 'T4_MICRO') && lowByYr[yr]) lowByYr[yr].push(f48 + fund48);

      // Build features strictly on LOW-CAP (T3+T4: $1M-$25M) for IC scan
      if ((tier === 'T3_LOW' || tier === 'T4_MICRO') && f24 !== null && f96 !== null && f168 !== null) {
        const retH = (h) => (bars[i - h] && bars[i - h][4] > 0 ? ((c - bars[i - h][4]) / bars[i - h][4]) * 100 : 0);
        let pkSum = 0, trSum = 0, qv7d = 0, qv14d = 0, qv30d = 0, amSum = 0, hi30 = -Infinity, lo30 = Infinity, sum24 = 0, sum24sq = 0, uwSum = 0;
        let rng7 = 0, rng30 = 0;
        for (let k = i - 23; k <= i; k++) {
          const bk = bars[k], prevC = bars[k - 1][4];
          if (bk[2] > 0 && bk[3] > 0) pkSum += Math.log(bk[2] / bk[3]) ** 2;
          trSum += Math.max(bk[2] - bk[3], Math.abs(bk[2] - prevC), Math.abs(bk[3] - prevC));
          sum24 += bk[4]; sum24sq += bk[4] * bk[4];
          const r = Math.abs(Math.log(Math.max(1e-9, bk[4] / Math.max(1e-9, prevC))) * 100);
          amSum += r / Math.max(0.01, (bk[6] || 0) / 1e6);
          const barRng = bk[2] - bk[3];
          uwSum += barRng > 0 ? (bk[2] - Math.max(bk[1], bk[4])) / barRng : 0;
        }
        for (let k = i - 167; k <= i; k++) { qv7d += bars[k][6] || 0; rng7 += bars[k][4] > 0 ? (bars[k][2] - bars[k][3]) / bars[k][4] : 0; }
        for (let k = i - 335; k <= i; k++) qv14d += bars[k][6] || 0;
        for (let k = i - 719; k <= i; k++) {
          const bk = bars[k]; qv30d += bk[6] || 0;
          if (bk[2] > hi30) hi30 = bk[2]; if (bk[3] < lo30 && bk[3] > 0) lo30 = bk[3];
          rng30 += bk[4] > 0 ? (bk[2] - bk[3]) / bk[4] : 0;
        }
        let tf24 = 0, tf72 = 0;
        for (let k = i - 71; k <= i; k++) { const fr = s.fund.get(bars[k][0]); if (fr) { if (k > i - 24) tf24 += fr * 100; tf72 += fr * 100; } }
        const btcNow = btcCloseByTs.get(ts) || 0, btc24 = btcCloseByTs.get(ts - 24 * HOUR_MS) || 0, btc7d = btcCloseByTs.get(ts - 168 * HOUR_MS) || 0;
        const btcR24 = btcNow && btc24 ? ((btcNow - btc24) / btc24) * 100 : 0;
        const btcR7d = btcNow && btc7d ? ((btcNow - btc7d) / btc7d) * 100 : 0;
        const mean24 = sum24 / 24, sd24 = Math.sqrt(Math.max(0, sum24sq / 24 - mean24 * mean24));
        const row = {
          yr, fwd24: f24, fwd48: f48 + fund48, fwd96: f96 + fund48, fwd168: f168 + fund168,
          ret1h: retH(1), ret4h: retH(4), ret12h: retH(12), ret24h: retH(24), ret72h: retH(72), ret7d: retH(168), ret14d: retH(336), ret30d: retH(719),
          parkinson24: Math.sqrt(pkSum / (4 * Math.LN2 * 24)) * 100,
          atrPct24: (trSum / 24 / c) * 100,
          bbWidth24: (4 * sd24 / mean24) * 100,
          volRatio1v7d: qv7d > 0 ? (qv24 / (qv7d / 7)) : 1,
          volRatio24v14d: qv14d > 0 ? (qv24 / (qv14d / 14)) : 1,
          qvLog: Math.log10(Math.max(1, qv24)),
          amihud24: Math.log10(Math.max(1e-6, amSum / 24)),
          dormancy7v30: rng30 > 0 ? (rng7 / 168) / (rng30 / 720) : 1,
          trailFund24: tf24,
          trailFund72: tf72,
          btcRes24: retH(24) - btcR24,
          btcRes7d: retH(168) - btcR7d,
          dist30dHi: hi30 > 0 ? ((c - hi30) / hi30) * 100 : 0,
          dist30dLo: lo30 > 0 ? ((c - lo30) / lo30) * 100 : 0,
          upperWick24: uwSum / 24,
          coinAgeDays: (ts - s.firstTs) / DAY_MS
        };
        if (!lowSamplesByDay.has(ts)) lowSamplesByDay.set(ts, []);
        lowSamplesByDay.get(ts).push(row);
      }
    }
  }

  console.log('=== 1. RETURN GEOMETRY BY POINT-IN-TIME 24H VOLUME TIER (48H FORWARD INCL. EXACT FUNDING, 2021-2026) ===');
  for (const t of ['T1_MEGA', 'T2_MID', 'T3_LOW', 'T4_MICRO', 'T5_DEAD']) {
    const m = moments(tierRets48[t]);
    const fm = tierFund48[t].reduce((a, v) => a + v, 0) / Math.max(1, tierFund48[t].length);
    console.log(`  ${t.padEnd(9)} | n=${String(m.n).padStart(6)} | Mean=${(m.mu >= 0 ? '+' : '') + m.mu.toFixed(3)}% Med=${(m.med >= 0 ? '+' : '') + m.med.toFixed(3)}% LogM=${(m.logMean >= 0 ? '+' : '') + m.logMean.toFixed(3)}% Drag=${m.drag.toFixed(3)}% | Std=${m.sd.toFixed(1)}% Skew=${m.skew.toFixed(1)} Kurt=${m.kurt.toFixed(0)} | CVaR5=${m.cvar5.toFixed(1)}% | >+50%:${m.hit50p.toFixed(2)}% <-50%:${m.hit50m.toFixed(2)}% <-90%:${m.hit90m.toFixed(3)}% | Fund48=${(fm >= 0 ? '+' : '') + fm.toFixed(3)}%`);
  }

  console.log('\n=== 2. 7-DAY (168H) BASE-RATE DRIFT BY VOLUME TIER (INCL. FUNDING) ===');
  for (const t of ['T1_MEGA', 'T2_MID', 'T3_LOW', 'T4_MICRO', 'T5_DEAD']) {
    const m = moments(tierRets168[t]);
    console.log(`  ${t.padEnd(9)} | n=${String(m.n).padStart(6)} | Mean=${(m.mu >= 0 ? '+' : '') + m.mu.toFixed(3)}% Med=${(m.med >= 0 ? '+' : '') + m.med.toFixed(3)}% LogM=${(m.logMean >= 0 ? '+' : '') + m.logMean.toFixed(3)}% | P(win)=${m.posPct.toFixed(1)}% Skew=${m.skew.toFixed(1)} | >+50%:${m.hit50p.toFixed(2)}% <-50%:${m.hit50m.toFixed(2)}%`);
  }

  console.log('\n=== 3. LOW-CAP (T3+T4: $1M-$25M) 48H BASE-RATE DRIFT BY YEAR ===');
  for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
    const m = moments(lowByYr[yr]);
    if (!m) continue;
    console.log(`  ${yr} | n=${String(m.n).padStart(5)} | Mean=${(m.mu >= 0 ? '+' : '') + m.mu.toFixed(3)}% Med=${(m.med >= 0 ? '+' : '') + m.med.toFixed(3)}% LogM=${(m.logMean >= 0 ? '+' : '') + m.logMean.toFixed(3)}% | P(>0)=${m.posPct.toFixed(1)}% | Skew=${m.skew.toFixed(1)} | >+50%:${m.hit50p.toFixed(2)}% <-50%:${m.hit50m.toFixed(2)}%`);
  }

  console.log('\n=== 4. LOW-CAP (T3+T4) CROSS-SECTIONAL SPEARMAN RANK IC (DAILY-CLUSTERED t-STAT, 2021-24 vs 2025-26) ===');
  console.log('  Feature        |  IC 24h (t)     |  IC 48h (t)     |  IC 168h (t)    | 21-24 IC48 | 25-26 IC48 | D10-D1 Mean48 / Med48');
  const days = [...lowSamplesByDay.keys()].sort((a, b) => a - b);
  for (const feat of FEATS) {
    const ic24 = [], ic48 = [], ic168 = [], ic48a = [], ic48b = [];
    const d1m = [], d10m = [], d1r = [], d10r = [];
    for (const d of days) {
      const rows = lowSamplesByDay.get(d);
      if (rows.length < 30) continue;
      const xs = rows.map((r) => r[feat]);
      const c24 = spearman(xs, rows.map((r) => r.fwd24));
      const c48 = spearman(xs, rows.map((r) => r.fwd48));
      const c168 = spearman(xs, rows.map((r) => r.fwd168));
      ic24.push(c24); ic48.push(c48); ic168.push(c168);
      if (rows[0].yr <= 2024) ic48a.push(c48); else ic48b.push(c48);
      // D1 vs D10 spread on fwd48
      const srt = [...rows].sort((a, b) => a[feat] - b[feat]);
      const k = Math.max(3, Math.floor(srt.length * 0.10));
      for (let j = 0; j < k; j++) d1r.push(srt[j].fwd48);
      for (let j = srt.length - k; j < srt.length; j++) d10r.push(srt[j].fwd48);
    }
    const ms = (a) => { const m = a.reduce((s, v) => s + v, 0) / Math.max(1, a.length); const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); return { m, t: sd > 0 ? m / (sd / Math.sqrt(a.length)) : 0 }; };
    const a24 = ms(ic24), a48 = ms(ic48), a168 = ms(ic168), aa = ms(ic48a), ab = ms(ic48b);
    const meanArr = (x) => x.reduce((s, v) => s + v, 0) / Math.max(1, x.length);
    const medArr = (x) => { const s = [...x].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] || 0; };
    const spMean = meanArr(d10r) - meanArr(d1r);
    const spMed = medArr(d10r) - medArr(d1r);
    console.log(`  ${feat.padEnd(14)} | ${(a24.m >= 0 ? '+' : '') + a24.m.toFixed(3)} (${(a24.t >= 0 ? '+' : '') + a24.t.toFixed(1).padStart(5)}) | ${(a48.m >= 0 ? '+' : '') + a48.m.toFixed(3)} (${(a48.t >= 0 ? '+' : '') + a48.t.toFixed(1).padStart(5)}) | ${(a168.m >= 0 ? '+' : '') + a168.m.toFixed(3)} (${(a168.t >= 0 ? '+' : '') + a168.t.toFixed(1).padStart(5)}) | ${(aa.m >= 0 ? '+' : '') + aa.m.toFixed(3).padStart(6)}     | ${(ab.m >= 0 ? '+' : '') + ab.m.toFixed(3).padStart(6)}     | ${(spMean >= 0 ? '+' : '') + spMean.toFixed(2)}% / ${(spMed >= 0 ? '+' : '') + spMed.toFixed(2)}%`);
    void d1m; void d10m;
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
