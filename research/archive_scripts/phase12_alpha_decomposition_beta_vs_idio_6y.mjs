/**
 * PHASE 12: INSTITUTIONAL FACTOR DECOMPOSITION OF `C3` (2021-2026, EXACT 8H FUNDING)
 *   1. Pure Beta vs. Idiosyncratic Dislocation Alpha:
 *      - `C3 Unhedged` (`LONG LIQ20`, 96h, 0.5x, 0.20% RT)
 *      - `C3 BTC-Hedged` (`LONG LIQ20` + `SHORT BTC` 1:1 notional, 96h, 0.5x, 0.40% RT, exact BTC funding!)
 *      - `BTC-Only` (`LONG BTCUSDT` at exact same 71 cascade timestamps, 96h, 0.5x, 0.10% RT)
 *   2. Inverse-Vol (`1 / sigma_24h`) vs Equal-Weight (`1/N`) across the 20 liquid flushed coins (zero tuned params!).
 *   Honest trial counter: +2 comparisons -> M_total = 388.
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
async function loadAll(fundBySym) {
  const btcMap = new Map();
  const s21_24 = [];
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')); if (sym === 'BTCUSDT') { for (const b of bars) btcMap.set(b[0], b); continue; } if (bars.length >= 48) s21_24.push({ sym, bars, fund: fundBySym.get(sym) || new Map() }); } catch {}
  }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); }
  }
  const s25h1 = []; const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 192) { const bars = build1hFrom15m(k15); if (sym === 'BTCUSDT') for (const b of bars) btcMap.set(b[0], b); else if (bars.length >= 48) s25h1.push({ sym, bars, fund: fundBySym.get(sym) || new Map() }); }
    }
  }));
  const symK15 = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (!symK15.has(sym)) symK15.set(sym, new Map()); const m = symK15.get(sym); for (const b of arr) m.set(b[0], b); } catch {} }
  }
  const s25h2_26 = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const bars = build1hFrom15m(k15);
    if (sym === 'BTCUSDT') for (const b of bars) btcMap.set(b[0], b);
    else if (bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
  }
  return { s21_24, s25h1, s25h2_26, btcMap, btcFund: fundBySym.get('BTCUSDT') || new Map() };
}

function summarize(label, eps) {
  const n = eps.length;
  const wins = eps.filter((e) => e > 0).length;
  const mean = eps.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(eps.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, n - 1));
  const t = sd > 0 ? mean / (sd / Math.sqrt(n)) : 0;
  const gp = eps.filter((e) => e > 0).reduce((a, x) => a + x, 0);
  const gl = Math.abs(eps.filter((e) => e < 0).reduce((a, x) => a + x, 0));
  const pf = gl > 0 ? gp / gl : 99;
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const e of eps) { eq *= Math.max(0.001, 1 + e / 100); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
  console.log(`  ${label.padEnd(32)} | n=${n} (${(wins / n * 100).toFixed(0)}%W) avg=${(mean >= 0 ? '+' : '') + mean.toFixed(2)}% t=${(t >= 0 ? '+' : '') + t.toFixed(2)} PF=${pf.toFixed(2)} | $10k->$${eq.toFixed(0).padStart(6)} DD=${dd.toFixed(1)}%`);
}

function runSlice(syms, btcMap, btcFund, startMs, endMs) {
  const eqC3 = [], eqIV = [], eqBtc = [], eqNeut = [], eqBtcOnly = [];
  let lock = -1;
  for (let ts = startMs; ts < endMs - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of syms) {
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) {
        let rv2 = 0; for (let k = i - 23; k <= i; k++) { const r = Math.log(Math.max(1e-9, s.bars[k][4] / Math.max(1e-9, s.bars[k - 1][4]))); rv2 += r * r; }
        fl.push({ s, i, qv, vol: Math.max(0.01, Math.sqrt(rv2)), g: s.bars[i][4] > s.bars[i][1] });
      }
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    const legs = [];
    for (const c of cand) {
      const leg = (m) => {
        let ei = c.i + 1;
        if (m === 'GREEN' && !c.g) {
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
      const net = a !== null && b !== null ? 0.5 * a + 0.5 * b : a !== null ? 0.5 * a : b !== null ? 0.5 * b : null;
      if (net !== null) legs.push({ net, invVol: 1 / c.vol });
    }
    if (!legs.length) continue;

    // Equal-weight C3 (0.5x Reserve)
    const wEq = Math.min(0.50 / legs.length, 0.025);
    const rC3 = wEq * legs.reduce((a, l) => a + l.net, 0);
    // Inverse-Vol C3 (same total deployed = wEq * legs.length!)
    const totDeploy = wEq * legs.length;
    const sumIV = legs.reduce((a, l) => a + l.invVol, 0);
    const rIV = legs.reduce((a, l) => a + totDeploy * (l.invVol / sumIV) * l.net, 0);

    // Exact BTC return over same 96h window `[ts+1h, ts+96h]`
    const bStart = btcMap.get(ts + HOUR_MS);
    const bEnd = btcMap.get(ts + 96 * HOUR_MS);
    let btcLongPct = 0;
    if (bStart && bEnd && bStart[1] > 0) {
      let bf = 0;
      for (let t = ts + HOUR_MS; t <= ts + 96 * HOUR_MS; t += HOUR_MS) { const r = btcFund.get(t); if (r) bf += -r * 100; }
      btcLongPct = ((bEnd[4] - bStart[1]) / bStart[1]) * 100 + bf;
    }
    const rBtcOnly = totDeploy * (btcLongPct - 0.10);
    // Short BTC hedge pays opposite funding & 0.10% RT cost on hedge leg
    const rHedgeShort = totDeploy * (-btcLongPct - 0.10);
    eqC3.push(rC3);
    eqIV.push(rIV);
    eqBtcOnly.push(rBtcOnly);
    eqNeut.push(rC3 + rHedgeShort);
    eqBtc.push(btcLongPct);
    lock = ts + 96 * HOUR_MS;
  }
  return { eqC3, eqIV, eqBtcOnly, eqNeut };
}

async function main() {
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, btcMap, btcFund } = await loadAll(fundBySym);
  const a = runSlice(s21_24, btcMap, btcFund, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1));
  const b = runSlice(s25h1, btcMap, btcFund, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1));
  const c = runSlice(s25h2_26, btcMap, btcFund, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18));
  const cat = (k) => [...a[k], ...b[k], ...c[k]];

  console.log('=== PHASE 12: BETA BOUNCE vs PURE ALT-vs-BTC IDIOSYNCRATIC ALPHA (71 C3 Episodes, 2021-2026) ===');
  summarize('C3 Equal-Weight (Unhedged 0.5x)', cat('eqC3'));
  summarize('C3 Inverse-Vol  (Unhedged 0.5x)', cat('eqIV'));
  summarize('BTC-Only @ Same 71 Timestamps', cat('eqBtcOnly'));
  summarize('C3 Market-Neutral (LONG-BTC)', cat('eqNeut'));

  // Regression alpha decomposition: rC3 = alpha + beta * rBtcOnly
  const x = cat('eqBtcOnly'), y = cat('eqC3');
  const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
  const cov = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / x.length;
  const vx = x.reduce((s, v) => s + (v - mx) ** 2, 0) / x.length;
  const beta = vx > 0 ? cov / vx : 0;
  const alpha = my - beta * mx;
  console.log(`\n  OLS Attribution per episode: avgC3=+${my.toFixed(2)}% = Alpha(+${alpha.toFixed(2)}%) + Beta(${beta.toFixed(2)}) * avgBTC(+${mx.toFixed(2)}%)`);
  console.log(`  Share from Beta Bounce: ${((beta * mx / my) * 100).toFixed(1)}% | Share from Pure Alt Dislocation Alpha: ${((alpha / my) * 100).toFixed(1)}%`);
  void computeDeflatedSharpeRatio;
}

main().catch((e) => { console.error(e); process.exit(1); });
