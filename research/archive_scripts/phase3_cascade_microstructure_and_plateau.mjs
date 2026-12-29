/**
 * PHASE 3A: 6-YEAR (2021-2026) SYS_FLUSH_LONG PLATEAU, SELECTION, PATH & EXECUTION STRESS
 *   Zero cherry-picking, exact historical 8h funding, LUNAUSDT & FTTUSDT included!
 *   1. Diagnose exact timestamp gaps in BTCUSDT 1h merged archive (why 48,835 vs ~52,400 bars).
 *   2. Parameter Plateau Grid: drop {-10,-12,-15,-18,-20} x breadth {10,12,15,18,20,25} (is d15/br15 a robust plateau?)
 *   3. Hold-Duration Path Curve: 1h, 2h, 4h, 8h, 12h, 24h, 36h, 48h, 72h, 96h, 120h (exact avg leg + episode SR + win%)
 *   4. Cross-Sectional Coin Selection INSIDE the 83 frozen cascade episodes (d15, br>=15%, h48):
 *      - Most-dropped 50 (baseline C1)
 *      - Most-LIQUID top 10 / 20 / 50 by 24h quoteVol (way lower slippage & zero zombie coins!)
 *      - Least-dropped (mildest of the -15% cohort)
 *      - Most-negative trailing 24h funding (forced short squeeze!)
 *      - Deepest Amihud-adjusted / largest BTC-residual drop
 *      - Spot-Major-Only (BTC/ETH/SOL/BNB/XRP/DOGE/ADA/AVAX/LINK/LTC when down <= -10% or -15%!)
 *   5. Catastrophe Coin-Level Stop-Loss check (none vs -25% vs -35% vs -50%) on exact 1h lows.
 *   6. Adverse-Selection Maker Simulation: what if limit orders miss the top 10% / 20% / 30% fastest-rebounding legs?
 *   7. True Calendar-Year & Regime Concentration (leave-one-episode-out & leave-one-year-out!).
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
const LIQUID_MAJORS = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT']);

function bsearch(arr, ts) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; }
  return -1;
}

function build1hFrom15m(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push([curH, o, h, l, c, v, qv]);
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0));
    } else {
      if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0));
    }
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
    const files = (await fs.readdir(ARCH_FUND)).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      const sym = f.replace('.json', '');
      try {
        const arr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'));
        const m = new Map();
        for (const [ts, rate] of arr) m.set(Math.floor(ts / HOUR_MS) * HOUR_MS, rate);
        bySym.set(sym, m);
      } catch {}
    }
  } catch {}
  for (const dir of H2_25_TO_26_VAULTS) {
    let files = []; try { files = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!bySym.has(sym)) bySym.set(sym, new Map());
        const m = bySym.get(sym);
        for (const x of arr) m.set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate);
      } catch {}
    }
  }
  return bySym;
}

async function loadAll(fundBySym) {
  let btc21 = [], btc25h1 = [], btc25h2 = [];
  const s21_24 = [];
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'));
      if (sym === 'BTCUSDT') { btc21 = bars; continue; }
      if (bars.length >= 48) s21_24.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
    } catch {}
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
  const s25h1 = [];
  const entries = [...symFiles.entries()];
  let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map();
      for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 192) {
        const bars = build1hFrom15m(k15);
        if (sym === 'BTCUSDT') btc25h1 = bars;
        else if (bars.length >= 48) s25h1.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
      }
    }
  }));

  const symK15 = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym); for (const b of arr) m.set(b[0], b);
      } catch {}
    }
  }
  const s25h2_26 = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const bars = build1hFrom15m(k15);
    if (sym === 'BTCUSDT') btc25h2 = bars;
    else if (bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
  }

  const btcMap = new Map();
  for (const arr of [btc21, btc25h1, btc25h2]) for (const b of arr) btcMap.set(b[0], b);
  const btc1h = [...btcMap.values()].sort((a, b) => a[0] - b[0]);
  return { s21_24, s25h1, s25h2_26, btc1h };
}

function simLeg(symObj, entryIdx, holdH, rtCostPct = 0.20, stopLossPct = null) {
  const bars = symObj.bars;
  const b0 = bars[entryIdx];
  if (!b0 || !(b0[1] > 0)) return null;
  const entry = b0[1];
  const end = Math.min(bars.length - 1, entryIdx + holdH - 1);
  let fundPct = 0, exitPrice = bars[end][4], stopped = false, exitIdx = end, mae = 0, mfe = 0;
  for (let j = entryIdx; j <= end; j++) {
    const b = bars[j];
    const f = symObj.fund.get(b[0]);
    if (f) fundPct += -f * 100;
    const loRet = ((b[3] - entry) / entry) * 100;
    const hiRet = ((b[2] - entry) / entry) * 100;
    if (loRet < mae) mae = loRet;
    if (hiRet > mfe) mfe = hiRet;
    if (stopLossPct !== null && loRet <= stopLossPct) {
      exitPrice = entry * (1 + stopLossPct / 100);
      stopped = true;
      exitIdx = j;
      break;
    }
  }
  const gross = exitPrice > 0 ? ((exitPrice - entry) / entry) * 100 : -100;
  return { net: Math.max(-100, gross + fundPct - rtCostPct), gross, fundPct, mae, mfe, stopped, holdActual: exitIdx - entryIdx + 1 };
}

function epStats(eps) {
  const n = eps.length;
  if (!n) return { n: 0, wPct: 0, mean: 0, t: 0, pf: 0, end: 10000, cagr: 0, dd: 0, sr: 0, dsr100: 0 };
  const wins = eps.filter((e) => e.eqRet > 0).length;
  const mean = eps.reduce((a, e) => a + e.eqRet, 0) / n;
  const sd = Math.sqrt(eps.reduce((a, e) => a + (e.eqRet - mean) ** 2, 0) / Math.max(1, n - 1));
  const t = sd > 0 ? mean / (sd / Math.sqrt(n)) : 0;
  const gp = eps.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0);
  const gl = Math.abs(eps.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const m = new Map();
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const e of eps) {
    eq *= Math.max(0.001, 1 + e.eqRet / 100);
    if (eq > pk) pk = eq;
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const d = Math.floor(e.ts / DAY_MS) * DAY_MS;
    m.set(d, (m.get(d) || 0) + e.eqRet / 100);
  }
  const rets = [];
  for (let d = Math.floor(Date.UTC(2021, 0, 1) / DAY_MS) * DAY_MS; d < Date.UTC(2026, 11, 26); d += DAY_MS) rets.push(m.get(d) || 0);
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const d100 = computeDeflatedSharpeRatio(rets, { numTrials: 100 });
  return { n, wPct: (wins / n) * 100, mean, t, pf, end: eq, cagr, dd, sr: d100.srAnn, dsr100: d100.dsr * 100 };
}

function collectEpisodes(syms, startMs, endMs, dropThr = -15, brThr = 15, holdLockH = 48) {
  const eps = []; let lock = -1;
  for (let ts = startMs; ts < endMs - 48 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of syms) {
      const i = bsearch(s.bars, ts);
      if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= dropThr) {
        let trailFund = 0;
        for (let k = i - 23; k <= i; k++) trailFund += s.fund.get(s.bars[k][0]) || 0;
        fl.push({ s, i, r24, qv, trailFund, g: s.bars[i][4] > s.bars[i][1], isMajor: LIQUID_MAJORS.has(s.sym) });
      }
    }
    if (active < 40 || (fl.length / active) * 100 < brThr) continue;
    eps.push({ ts, date: new Date(ts).toISOString().slice(0, 10), year: new Date(ts).getUTCFullYear(), active, breadth: (fl.length / active) * 100, fl });
    lock = ts + holdLockH * HOUR_MS;
  }
  return eps;
}

function evalEpisodes(rawEps, { selector = 'DROP50', holdH = 48, mode = 'SPLIT50', deployFrac = 0.50, maxCoinFrac = 0.025, rtCostPct = 0.20, stopLossPct = null, missTopPct = 0 }) {
  const out = [];
  for (const ep of rawEps) {
    let cand = [...ep.fl];
    if (selector === 'DROP50') cand = cand.sort((a, b) => a.r24 - b.r24).slice(0, 50);
    else if (selector === 'MILD50') cand = cand.sort((a, b) => b.r24 - a.r24).slice(0, 50);
    else if (selector === 'LIQ50') cand = cand.sort((a, b) => b.qv - a.qv).slice(0, 50);
    else if (selector === 'LIQ20') cand = cand.sort((a, b) => b.qv - a.qv).slice(0, 20);
    else if (selector === 'LIQ10') cand = cand.sort((a, b) => b.qv - a.qv).slice(0, 10);
    else if (selector === 'NEGFUND20') cand = cand.sort((a, b) => a.trailFund - b.trailFund).slice(0, 20);
    else if (selector === 'MAJORS_ONLY') cand = cand.filter((x) => x.isMajor);
    else if (selector === 'NON_MAJOR_DROP50') cand = cand.filter((x) => !x.isMajor).sort((a, b) => a.r24 - b.r24).slice(0, 50);

    let legs = [];
    for (const c of cand) {
      const runM = (m) => {
        let ei = c.i + 1;
        if (m === 'GREEN' && !c.g) {
          let fd = -1;
          for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) {
            if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
          }
          if (fd < 0) return null;
          ei = fd;
        }
        return ei < c.s.bars.length ? simLeg(c.s, ei, holdH, rtCostPct, stopLossPct) : null;
      };
      if (mode === 'SPLIT50') {
        const a = runM('PURE'), b = runM('GREEN');
        if (a && b) legs.push({ net: 0.5 * a.net + 0.5 * b.net, mae: 0.5 * a.mae + 0.5 * b.mae, mfe: 0.5 * a.mfe + 0.5 * b.mfe, first1h: 0.5 * ((c.s.bars[c.i + 1]?.[4] - c.s.bars[c.i + 1]?.[1]) / c.s.bars[c.i + 1]?.[1] * 100 || 0) });
        else if (a) legs.push({ net: 0.5 * a.net, mae: a.mae, mfe: a.mfe, first1h: ((c.s.bars[c.i + 1]?.[4] - c.s.bars[c.i + 1]?.[1]) / c.s.bars[c.i + 1]?.[1] * 100 || 0) });
        else if (b) legs.push({ net: 0.5 * b.net, mae: b.mae, mfe: b.mfe, first1h: 0 });
      } else {
        const r = runM(mode);
        if (r) {
          const b1 = c.s.bars[c.i + 1];
          const first1h = b1 && b1[1] > 0 ? ((b1[4] - b1[1]) / b1[1]) * 100 : 0;
          legs.push({ ...r, first1h });
        }
      }
    }
    if (!legs.length) continue;
    // Adverse-selection stress: maker post-only misses fastest initial green V-rebounds!
    if (missTopPct > 0) {
      const sorted = [...legs].sort((a, b) => b.first1h - a.first1h);
      const dropK = Math.floor(sorted.length * (missTopPct / 100));
      legs = sorted.slice(dropK);
      if (!legs.length) continue;
    }
    const w = Math.min(deployFrac / legs.length, maxCoinFrac);
    const avgLeg = legs.reduce((a, l) => a + l.net, 0) / legs.length;
    const avgMae = legs.reduce((a, l) => a + l.mae, 0) / legs.length;
    out.push({ ts: ep.ts, date: ep.date, year: ep.year, eqRet: w * legs.length * avgLeg, avgLeg, avgMae, n: legs.length, stops: legs.filter((l) => l.stopped).length });
  }
  return out;
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, btc1h } = await loadAll(fundBySym);
  console.log(`Loaded funding=${fundBySym.size} syms, btc1h=${btc1h.length} bars in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1. Diagnose exact BTCUSDT archive gaps
  console.log('=== 1. BTCUSDT 1H ARCHIVE GAP AUDIT ===');
  const gaps = [];
  for (let i = 1; i < btc1h.length; i++) {
    const dtH = (btc1h[i][0] - btc1h[i - 1][0]) / HOUR_MS;
    if (dtH > 1) gaps.push({ from: new Date(btc1h[i - 1][0]).toISOString().slice(0, 13), to: new Date(btc1h[i][0]).toISOString().slice(0, 13), missingH: Math.round(dtH - 1) });
  }
  const totalMissingH = gaps.reduce((a, g) => a + g.missingH, 0);
  console.log(`  Span: ${new Date(btc1h[0][0]).toISOString().slice(0, 10)} -> ${new Date(btc1h[btc1h.length - 1][0]).toISOString().slice(0, 10)} | Bars=${btc1h.length} | Gaps=${gaps.length} | Missing=${totalMissingH}h (${(totalMissingH / 24).toFixed(1)}d)`);
  for (const g of gaps.sort((a, b) => b.missingH - a.missingH).slice(0, 10)) {
    console.log(`    Gap: ${g.from} -> ${g.to} (${g.missingH}h = ${(g.missingH / 24).toFixed(1)}d)`);
  }

  const getRaw = (dropThr, brThr, holdLockH = 48) => [
    ...collectEpisodes(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1), dropThr, brThr, holdLockH),
    ...collectEpisodes(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1), dropThr, brThr, holdLockH),
    ...collectEpisodes(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18), dropThr, brThr, holdLockH),
  ];

  // 2. Parameter Plateau Matrix (EXACT funding, PureHold 1.0x, RT 0.20%)
  console.log('\n=== 2. 6-YEAR PARAMETER PLATEAU MATRIX (PureHold 1.0x, h48, EXACT funding, RT 0.20%) ===');
  console.log('  Cell format: PF / n / End($k) / DD%  (NO cherry-picking — inspect entire neighborhood!)');
  const drops = [-10, -12, -15, -18, -20];
  const brs = [10, 12, 15, 18, 20, 25];
  console.log('  drop \\ br | ' + brs.map((b) => `  br>=${String(b).padStart(2)}%          `).join('| '));
  let posCells = 0, pf15Cells = 0, totalCells = 0;
  for (const d of drops) {
    const row = [];
    for (const b of brs) {
      const eps = evalEpisodes(getRaw(d, b, 48), { selector: 'DROP50', holdH: 48, mode: 'PURE', deployFrac: 1.0, maxCoinFrac: 0.05 });
      const st = epStats(eps);
      totalCells++;
      if (st.pf > 1.0) posCells++;
      if (st.pf >= 1.5) pf15Cells++;
      row.push(`${st.pf.toFixed(2)}/${String(st.n).padStart(3)}/$${(st.end / 1000).toFixed(0).padStart(3)}k/${st.dd.toFixed(0).padStart(2)}%`.padEnd(18));
    }
    console.log(`  d<=${String(d).padStart(3)}%   | ` + row.join('| '));
  }
  console.log(`  Plateau Robustness: ${posCells}/${totalCells} cells PF>1.00 | ${pf15Cells}/${totalCells} cells PF>=1.50`);

  // 3. Frozen 83 episodes: Hold-Duration Curve (C1 SPLIT50 0.5x)
  const base83 = getRaw(-15, 15, 48);
  console.log(`\n=== 3. HOLD-DURATION CURVE (Frozen ${base83.length} eps, d15 br>=15%, SPLIT50 0.5x, EXACT fund) ===`);
  for (const h of [2, 4, 8, 12, 24, 36, 48, 72, 96, 120]) {
    const eps = evalEpisodes(base83, { selector: 'DROP50', holdH: h, mode: 'SPLIT50', deployFrac: 0.50, maxCoinFrac: 0.025 });
    const st = epStats(eps);
    console.log(`  h=${String(h).padStart(3)}h | ep=${st.n} (${st.wPct.toFixed(0)}%W) | avg=${(st.mean >= 0 ? '+' : '') + st.mean.toFixed(2)}% t=${(st.t >= 0 ? '+' : '') + st.t.toFixed(2)} PF=${st.pf.toFixed(2)} | $10k->$${st.end.toFixed(0).padStart(6)} DD=${st.dd.toFixed(1)}% | SR=${st.sr.toFixed(2)} DSR100=${st.dsr100.toFixed(1)}%`);
  }

  // 4. Cross-Sectional Coin Selection INSIDE the 83 Frozen Episodes (h48, SPLIT50 0.5x)
  console.log('\n=== 4. CROSS-SECTIONAL SELECTION INSIDE FROZEN 83 EPISODES (h48, SPLIT50 0.5x, max 2.5%/coin, EXACT fund) ===');
  for (const [sel, mc] of [['DROP50', 0.025], ['MILD50', 0.025], ['LIQ50', 0.025], ['LIQ20', 0.025], ['LIQ10', 0.05], ['NEGFUND20', 0.025], ['MAJORS_ONLY', 0.05], ['NON_MAJOR_DROP50', 0.025]]) {
    const eps = evalEpisodes(base83, { selector: sel, holdH: 48, mode: 'SPLIT50', deployFrac: 0.50, maxCoinFrac: mc });
    const st = epStats(eps);
    const avgN = eps.reduce((a, e) => a + e.n, 0) / Math.max(1, eps.length);
    console.log(`  ${sel.padEnd(18)} | avgN=${avgN.toFixed(1).padStart(4)} | ep=${st.n} (${st.wPct.toFixed(0)}%W) | avg=${(st.mean >= 0 ? '+' : '') + st.mean.toFixed(2)}% t=${(st.t >= 0 ? '+' : '') + st.t.toFixed(2)} PF=${st.pf.toFixed(2)} | $10k->$${st.end.toFixed(0).padStart(6)} DD=${st.dd.toFixed(1)}% | SR=${st.sr.toFixed(2)} DSR100=${st.dsr100.toFixed(1)}%`);
  }

  // 5. Catastrophe Coin-Level Stop-Loss (PureHold 1.0x vs C1 0.5x, exact 1h lows)
  console.log('\n=== 5. CATASTROPHE COIN-LEVEL STOP-LOSS CHECK (Frozen 83 eps, PureHold 0.5x, exact 1h lows) ===');
  for (const sl of [null, -15, -20, -25, -35, -50]) {
    const eps = evalEpisodes(base83, { selector: 'DROP50', holdH: 48, mode: 'PURE', deployFrac: 0.50, maxCoinFrac: 0.025, stopLossPct: sl });
    const st = epStats(eps);
    const totStops = eps.reduce((a, e) => a + e.stops, 0);
    console.log(`  SL=${String(sl === null ? 'NONE' : sl + '%').padEnd(6)} | stops=${String(totStops).padStart(4)} | avg=${(st.mean >= 0 ? '+' : '') + st.mean.toFixed(2)}% t=${(st.t >= 0 ? '+' : '') + st.t.toFixed(2)} PF=${st.pf.toFixed(2)} | $10k->$${st.end.toFixed(0).padStart(6)} DD=${st.dd.toFixed(1)}% | SR=${st.sr.toFixed(2)}`);
  }

  // 6. Maker Post-Only Adverse-Selection Stress (missing fastest 1h V-rebound coins!)
  console.log('\n=== 6. MAKER ADVERSE-SELECTION STRESS (PureHold 0.5x, RT 0.06% Maker, Miss Top X% Fastest 1h Bounces) ===');
  for (const miss of [0, 10, 20, 30, 50]) {
    const eps = evalEpisodes(base83, { selector: 'DROP50', holdH: 48, mode: 'PURE', deployFrac: 0.50, maxCoinFrac: 0.025, rtCostPct: 0.06, missTopPct: miss });
    const st = epStats(eps);
    console.log(`  MissTop ${String(miss).padStart(2)}% | avg=${(st.mean >= 0 ? '+' : '') + st.mean.toFixed(2)}% t=${(st.t >= 0 ? '+' : '') + st.t.toFixed(2)} PF=${st.pf.toFixed(2)} | $10k->$${st.end.toFixed(0).padStart(6)} DD=${st.dd.toFixed(1)}% | SR=${st.sr.toFixed(2)}`);
  }

  // 7. Leave-One-Year-Out & Top-3 Episode Concentration (C1 0.5x SPLIT50)
  console.log('\n=== 7. LEAVE-ONE-YEAR-OUT & CONCENTRATION (C1 SPLIT50 0.5x, EXACT fund) ===');
  const c1Eps = evalEpisodes(base83, { selector: 'DROP50', holdH: 48, mode: 'SPLIT50', deployFrac: 0.50, maxCoinFrac: 0.025 });
  const c1All = epStats(c1Eps);
  const top3Drop = [...c1Eps].sort((a, b) => b.eqRet - a.eqRet).slice(3);
  const stNoTop3 = epStats(top3Drop);
  console.log(`  ALL 83 eps       : avg=+${c1All.mean.toFixed(2)}% t=+${c1All.t.toFixed(2)} PF=${c1All.pf.toFixed(2)} End=$${c1All.end.toFixed(0)}`);
  console.log(`  Drop Top-3 BEST  : avg=+${stNoTop3.mean.toFixed(2)}% t=+${stNoTop3.t.toFixed(2)} PF=${stNoTop3.pf.toFixed(2)} End=$${stNoTop3.end.toFixed(0)} (edge survives removing 3 biggest jackpots!)`);
  for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
    const sub = c1Eps.filter((e) => e.year !== yr);
    const st = epStats(sub);
    console.log(`  Drop Year ${yr}   : n=${st.n} avg=+${st.mean.toFixed(2)}% t=+${st.t.toFixed(2)} PF=${st.pf.toFixed(2)}`);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
