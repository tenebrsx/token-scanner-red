/**
 * PHASE 3C: HONEST ANTI-OVERFIT CHECK ON `h=72h/96h` & `LIQ20` (ZERO OVERLAP!)
 *   - Uses `holdLockH = holdH` (strictly non-overlapping episodes!)
 *   - Checks INDEPENDENTLY in `2021-2024` vs `2025-2026` AND `2021 / 2022 / 2023 / 2024 / 2025 / 2026`
 *   - Checks `LIQ20` vs `DROP50` across BOTH regimes AND strict `d15 / br15`
 *   - Checks `M=250` DSR (honestly counting all trials run across Phases 0-3!)
 *   - Also checks `h=96h` + `drop <= -15%` with `SL=NONE` across BOTH `SPLIT50 0.5x` and `PureHold 0.5x`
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

async function loadSyms(fundBySym) {
  const s21_24 = [];
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || STABLES.has(sym)) continue;
    try { const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')); if (bars.length >= 48) s21_24.push({ sym, bars, fund: fundBySym.get(sym) || new Map() }); } catch {}
  }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (sym === 'BTCUSDT' || STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); }
  }
  const s25h1 = []; const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 192) { const bars = build1hFrom15m(k15); if (bars.length >= 48) s25h1.push({ sym, bars, fund: fundBySym.get(sym) || new Map() }); }
    }
  }));
  const symK15 = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (!symK15.has(sym)) symK15.set(sym, new Map()); const m = symK15.get(sym); for (const b of arr) m.set(b[0], b); } catch {} }
  }
  const s25h2_26 = [];
  for (const [sym, kMap] of symK15.entries()) { const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]); const bars = build1hFrom15m(k15); if (bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() }); }
  return { s21_24, s25h1, s25h2_26 };
}

function runNonOverlap(syms, startMs, endMs, { holdH = 48, selector = 'DROP50', mode = 'SPLIT50', deployFrac = 0.50, maxCoinFrac = 0.025, rtCostPct = 0.20 }) {
  const eps = []; let lock = -1;
  for (let ts = startMs; ts < endMs - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of syms) {
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) fl.push({ s, i, r24, qv, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = selector === 'LIQ20'
      ? fl.sort((a, b) => b.qv - a.qv).slice(0, 20)
      : fl.sort((a, b) => a.r24 - b.r24).slice(0, 50);
    const legs = [];
    for (const c of cand) {
      const runM = (m) => {
        let ei = c.i + 1;
        if (m === 'GREEN' && !c.g) {
          let fd = -1;
          for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
          if (fd < 0) return null; ei = fd;
        }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + holdH - 1);
        let f = 0; for (let j = ei; j <= end; j++) { const r = c.s.fund.get(c.s.bars[j][0]); if (r) f += -r * 100; }
        const g = c.s.bars[end][4] > 0 ? ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 : -100;
        return Math.max(-100, g + f - rtCostPct);
      };
      if (mode === 'SPLIT50') {
        const a = runM('PURE'), b = runM('GREEN');
        if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b);
        else if (a !== null) legs.push(0.5 * a);
        else if (b !== null) legs.push(0.5 * b);
      } else {
        const r = runM(mode); if (r !== null) legs.push(r);
      }
    }
    if (!legs.length) continue;
    const w = Math.min(deployFrac / legs.length, maxCoinFrac);
    eps.push({ ts, year: new Date(ts).getUTCFullYear(), eqRet: w * legs.reduce((a, x) => a + x, 0) });
    lock = ts + holdH * HOUR_MS; // STRICT non-overlapping lock = holdH!
  }
  return eps;
}

function show(label, eps) {
  const n = eps.length;
  const wins = eps.filter((e) => e.eqRet > 0).length;
  const mean = eps.reduce((a, e) => a + e.eqRet, 0) / n;
  const sd = Math.sqrt(eps.reduce((a, e) => a + (e.eqRet - mean) ** 2, 0) / Math.max(1, n - 1));
  const t = mean / (sd / Math.sqrt(n));
  const gp = eps.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0);
  const gl = Math.abs(eps.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const m = new Map(); let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (const e of eps) {
    eq *= Math.max(0.001, 1 + e.eqRet / 100); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100);
    byYr.set(e.year, (byYr.get(e.year) || 1) * (1 + e.eqRet / 100));
  }
  const rets = []; for (let d = Math.floor(Date.UTC(2021, 0, 1) / DAY_MS) * DAY_MS; d < Date.UTC(2026, 11, 26); d += DAY_MS) rets.push(m.get(d) || 0);
  const d100 = computeDeflatedSharpeRatio(rets, { numTrials: 100 });
  const d250 = computeDeflatedSharpeRatio(rets, { numTrials: 250 });
  const e21 = eps.filter((e) => e.year <= 2024), e25 = eps.filter((e) => e.year >= 2025);
  const stSub = (sub) => {
    const mu = sub.reduce((a, e) => a + e.eqRet, 0) / sub.length;
    const p = sub.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0) / Math.max(1e-9, Math.abs(sub.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0)));
    return `n=${sub.length} avg=+${mu.toFixed(2)}% PF=${p.toFixed(2)}`;
  };
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(28)} | n=${String(n).padStart(2)} (${(wins/n*100).toFixed(0)}%W) avg=+${mean.toFixed(2)}% t=+${t.toFixed(2)} PF=${pf.toFixed(2)} | $10k->$${eq.toFixed(0).padStart(6)} DD=${dd.toFixed(1)}% | SR=${d100.srAnn.toFixed(2)} DSR100=${(d100.dsr*100).toFixed(1)}% DSR250=${(d250.dsr*100).toFixed(1)}%`);
  console.log(`    Years: ${yrs} | 21-24: ${stSub(e21)} | 25-26: ${stSub(e25)}`);
}

async function main() {
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26 } = await loadSyms(fundBySym);
  const run = (opts) => [
    ...runNonOverlap(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1), opts),
    ...runNonOverlap(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1), opts),
    ...runNonOverlap(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18), opts),
  ];
  console.log('=== STRICT NON-OVERLAPPING (holdLockH = holdH) VERIFICATION (2021-2026, EXACT FUNDING) ===');
  for (const [label, opts] of [
    ['C1 DROP50 h48 SPLIT50 0.5x', { holdH: 48, selector: 'DROP50', mode: 'SPLIT50' }],
    ['DROP50    h72 SPLIT50 0.5x', { holdH: 72, selector: 'DROP50', mode: 'SPLIT50' }],
    ['DROP50    h96 SPLIT50 0.5x', { holdH: 96, selector: 'DROP50', mode: 'SPLIT50' }],
    ['DROP50   h120 SPLIT50 0.5x', { holdH: 120, selector: 'DROP50', mode: 'SPLIT50' }],
    ['LIQ20     h48 SPLIT50 0.5x', { holdH: 48, selector: 'LIQ20', mode: 'SPLIT50' }],
    ['LIQ20     h72 SPLIT50 0.5x', { holdH: 72, selector: 'LIQ20', mode: 'SPLIT50' }],
    ['LIQ20     h96 SPLIT50 0.5x', { holdH: 96, selector: 'LIQ20', mode: 'SPLIT50' }],
    ['LIQ20     h96 PureHold 0.5x', { holdH: 96, selector: 'LIQ20', mode: 'PURE' }],
    ['DROP50    h96 PureHold 0.5x', { holdH: 96, selector: 'DROP50', mode: 'PURE' }],
  ]) show(label, run(opts));
}

main().catch((e) => { console.error(e); process.exit(1); });
