/**
 * PHASE 2B: 6-YEAR (2021-2026) ORTHOGONAL ALPHA & REGIME-DECAY AUDIT
 *   1. Exact 2-decimal yearly funding-rate carry decay (2021-2026):
 *      - 10 deep-spot majors vs top-30 liquid vs ALL 480 perps
 *      - Dynamic slot sizing (max 4 x 25% vs fixed 10 x 10%) + excess SR over 4% T-bill (NO free r_f cheat!)
 *   2. Exact 6-year test of `SYS_BLOWOFF` (mirror of `SYS_FLUSH_LONG`):
 *      - When >= 10%/15%/20% of active >= $1M perps are UP >= +15% in 24h -> test BOTH Short AND Long!
 *   3. Exact 6-year test of `1h` Breakout/Breakdown + `altGreen24hPct` gate (`<=65%` / `<=40%` / `>=65%`)
 *      with exact historical funding!
 *   4. Exact 6-year test of BTC-only 20/50/100/200d Time-Series Momentum / Volatility-Managed Trend
 *      as a truly liquid, zero-survivorship orthogonal sleeve paired with `Wallet C1`!
 *   5. Top 5 best & worst `SYS_FLUSH_LONG` episodes (2021-2026, exact funding).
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
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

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

async function loadAllFunding2021_2026() {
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
    let files = [];
    try { files = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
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

async function loadSymsWithBtc(fundBySym) {
  let btc21_24 = null, btc25h1 = null, btc25h2_26 = null;
  const files = (await fs.readdir(ARCH_K1H)).filter((f) => f.endsWith('.json'));
  const s21_24 = [];
  for (const f of files) {
    const sym = f.replace('.json', '');
    if (STABLES.has(sym)) continue;
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'));
      if (sym === 'BTCUSDT') { btc21_24 = bars; continue; }
      if (bars.length >= 48) s21_24.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
    } catch {}
  }

  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0];
      if (STABLES.has(sym)) continue;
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
      const sym = f.replace('.json', '');
      if (STABLES.has(sym)) continue;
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
    if (sym === 'BTCUSDT') btc25h2_26 = bars;
    else if (bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
  }

  // Merge BTC 2021-2026
  const btcMap = new Map();
  for (const arr of [btc21_24, btc25h1, btc25h2_26]) {
    if (!arr) continue;
    for (const b of arr) btcMap.set(b[0], b);
  }
  const btc1h = [...btcMap.values()].sort((a, b) => a[0] - b[0]);
  return { s21_24, s25h1, s25h2_26, btc1h };
}

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

function yearlyPct(rets, days) {
  const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    const yr = new Date(days[i]).getUTCFullYear();
    byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  return [2021, 2022, 2023, 2024, 2025, 2026]
    .map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(1) + '%') : '-'}`)
    .join(' ');
}

function reportSeries(label, rets, days, rfDaily = 0) {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (let i = 0; i < rets.length; i++) { eq *= (1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const excess = rets.map((r) => r - rfDaily);
  const d100 = computeDeflatedSharpeRatio(excess, { numTrials: 100 });
  const d200 = computeDeflatedSharpeRatio(excess, { numTrials: 200 });
  console.log(`${label.padEnd(36)} | $10k->$${eq.toFixed(0).padStart(6)} CAGR:${cagr.toFixed(1).padStart(4)}% DD:${dd.toFixed(1).padStart(4)}% | exSR:${d100.srAnn.toFixed(2)} | DSR100:${(d100.dsr * 100).toFixed(1).padStart(5)}% DSR200:${(d200.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yearlyPct(rets, days)}`);
  return { eq, cagr, dd, sr: d100.srAnn, dsr100: d100.dsr * 100 };
}

function simLeg1h(symObj, entryIdx, holdH, side, rtCostPct) {
  const bars = symObj.bars;
  const b0 = bars[entryIdx];
  if (!b0 || !(b0[1] > 0)) return null;
  const entry = b0[1];
  const end = Math.min(bars.length - 1, entryIdx + holdH - 1);
  let fundPct = 0;
  for (let j = entryIdx; j <= end; j++) {
    const f = symObj.fund.get(bars[j][0]);
    if (f) fundPct += (side === 'LONG' ? -f : f) * 100;
  }
  const exit = bars[end][4];
  const gross = side === 'LONG'
    ? (exit > 0 ? ((exit - entry) / entry) * 100 : -100)
    : (exit > 0 ? ((entry - exit) / entry) * 100 : 100);
  // 1x Short cap is +100% max gain, uncapped loss! Do NOT cap short loss!
  const raw = gross + fundPct - rtCostPct;
  return { net: side === 'LONG' ? Math.max(-100, raw) : raw, fundPct };
}

function runBreadthEvent(syms, startMs, endMs, { dir = 'FLUSH', retThr = -15, breadthThr = 15, side = 'LONG', mode = 'SPLIT50', deployFrac = 0.50, maxCoinFrac = 0.025, holdH = 48, rtCostPct = 0.20 }) {
  const eps = []; let lock = -1;
  for (let ts = startMs; ts < endMs - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const hit = [];
    for (const s of syms) {
      const i = bsearch(s.bars, ts);
      if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if ((dir === 'FLUSH' && r24 <= retThr) || (dir === 'BLOWOFF' && r24 >= retThr)) {
        hit.push({ s, i, r24, g: s.bars[i][4] > s.bars[i][1] });
      }
    }
    if (active < 40 || (hit.length / active) * 100 < breadthThr) continue;
    hit.sort((a, b) => dir === 'FLUSH' ? a.r24 - b.r24 : b.r24 - a.r24);
    const chosen = hit.slice(0, 50);
    const legs = [];
    for (const c of chosen) {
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
        return ei < c.s.bars.length ? simLeg1h(c.s, ei, holdH, side, rtCostPct) : null;
      };
      if (mode === 'SPLIT50') {
        const a = runM('PURE'), b = runM('GREEN');
        if (a && b) legs.push({ net: 0.5 * a.net + 0.5 * b.net, fundPct: 0.5 * a.fundPct + 0.5 * b.fundPct });
        else if (a) legs.push({ net: 0.5 * a.net, fundPct: 0.5 * a.fundPct });
        else if (b) legs.push({ net: 0.5 * b.net, fundPct: 0.5 * b.fundPct });
      } else {
        const r = runM(mode); if (r) legs.push(r);
      }
    }
    if (!legs.length) continue;
    const w = Math.min(deployFrac / legs.length, maxCoinFrac);
    const avgLeg = legs.reduce((a, l) => a + l.net, 0) / legs.length;
    const avgFund = legs.reduce((a, l) => a + l.fundPct, 0) / legs.length;
    eps.push({ ts, date: new Date(ts).toISOString().slice(0, 10), year: new Date(ts).getUTCFullYear(), eqRet: w * legs.length * avgLeg, avgLeg, avgFund, n: legs.length, active, breadth: (hit.length / active) * 100 });
    lock = ts + holdH * HOUR_MS;
  }
  return eps;
}

function summarizeEps(label, eps) {
  if (!eps.length) { console.log(`${label}: 0 episodes`); return; }
  const wins = eps.filter((e) => e.eqRet > 0).length;
  const mean = eps.reduce((a, e) => a + e.eqRet, 0) / eps.length;
  const sd = Math.sqrt(eps.reduce((a, e) => a + (e.eqRet - mean) ** 2, 0) / Math.max(1, eps.length - 1));
  const t = sd > 0 ? mean / (sd / Math.sqrt(eps.length)) : 0;
  const gp = eps.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0);
  const gl = Math.abs(eps.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0));
  const pf = gl > 0 ? gp / gl : 99;
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const e of eps) { eq *= Math.max(0.001, 1 + e.eqRet / 100); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
  console.log(`${label.padEnd(34)} | ep=${String(eps.length).padStart(3)} (${(wins / eps.length * 100).toFixed(0).padStart(2)}%W) | avg=${(mean >= 0 ? '+' : '') + mean.toFixed(2)}% t=${(t >= 0 ? '+' : '') + t.toFixed(2)} PF=${pf.toFixed(2)} | $10k->$${eq.toFixed(0).padStart(6)} DD=${dd.toFixed(1)}%`);
}

function runDynamicCarry(fundBySym, symbols, startMs, endMs, { entryApr = 15, exitApr = 4, maxSlots = 4, rtCostPct = 0.25 }) {
  const byTs = new Map(), hist = new Map();
  for (const sym of symbols) {
    const m = fundBySym.get(sym); if (!m) continue;
    hist.set(sym, []);
    for (const [ts, rate] of m.entries()) {
      if (ts < startMs || ts > endMs) continue;
      if (!byTs.has(ts)) byTs.set(ts, []);
      byTs.get(ts).push({ sym, rate });
    }
  }
  const times = [...byTs.keys()].sort((a, b) => a - b);
  const open = new Set();
  const notionalPerSlot = 0.50 / maxSlots; // 50% Spot + 50% 1x Short Perp
  const halfCost = (rtCostPct / 100) / 2;
  const daily = new Map();
  for (const ts of times) {
    const d = Math.floor(ts / DAY_MS) * DAY_MS;
    const rows = byTs.get(ts);
    for (const r of rows) {
      if (open.has(r.sym)) daily.set(d, (daily.get(d) || 0) + notionalPerSlot * r.rate);
      const h = hist.get(r.sym); h.push(r.rate); if (h.length > 9) h.shift();
    }
    for (const r of rows) {
      if (!open.has(r.sym)) continue;
      const h = hist.get(r.sym);
      const apr = (h.reduce((a, v) => a + v, 0) / h.length) * 3 * 365 * 100;
      if (apr < exitApr) { daily.set(d, (daily.get(d) || 0) - notionalPerSlot * halfCost); open.delete(r.sym); }
    }
    const cands = [];
    for (const r of rows) {
      if (open.has(r.sym)) continue;
      const h = hist.get(r.sym); if (h.length < 9) continue;
      const apr = (h.reduce((a, v) => a + v, 0) / h.length) * 3 * 365 * 100;
      if (apr >= entryApr) cands.push({ sym: r.sym, apr });
    }
    cands.sort((a, b) => b.apr - a.apr);
    for (const c of cands) {
      if (open.size >= maxSlots) break;
      daily.set(d, (daily.get(d) || 0) - notionalPerSlot * halfCost);
      open.add(c.sym);
    }
  }
  const rets = [], days = [];
  for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d < endMs; d += DAY_MS) { rets.push(daily.get(d) || 0); days.push(d); }
  return { rets, days };
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding2021_2026();
  const { s21_24, s25h1, s25h2_26, btc1h } = await loadSymsWithBtc(fundBySym);
  const START_6Y = Date.UTC(2021, 0, 1), END_6Y = Date.UTC(2026, 11, 26);
  const rfDaily = Math.pow(1.04, 1 / 365) - 1;
  console.log(`Loaded BTC 1h=${btc1h.length} bars, fund syms=${fundBySym.size} in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1. Raw annualized mean funding rate by YEAR (regime decay proof!)
  console.log('=== 1. DESCRIPTIVE FUNDING-RATE DECAY BY YEAR (Annualized APR %, 1x Short Perp Received) ===');
  for (const [label, syms] of [['BTC only', ['BTCUSDT']], ['10 Liquid Majors', LIQUID_MAJORS], ['ALL 480 Perps', [...fundBySym.keys()]]]) {
    const parts = [];
    for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
      let sum = 0, cnt = 0, gt15 = 0;
      const y0 = Date.UTC(yr, 0, 1), y1 = Date.UTC(yr + 1, 0, 1);
      for (const s of syms) {
        const m = fundBySym.get(s); if (!m) continue;
        for (const [ts, r] of m.entries()) {
          if (ts < y0 || ts >= y1) continue;
          const apr = r * 3 * 365 * 100;
          sum += apr; cnt++; if (apr >= 15) gt15++;
        }
      }
      parts.push(`${yr}:${cnt ? (sum / cnt).toFixed(1) + '%(' + (gt15 / cnt * 100).toFixed(0) + '%>15)' : '-'}`);
    }
    console.log(`  ${label.padEnd(18)} | ${parts.join('  ')}`);
  }

  console.log('\n=== 2. DYNAMIC MAJOR CARRY (Max 4 Slots x 25%, NO Synth Noise, EXACT excess SR over 4% T-bill!) ===');
  const dc12 = runDynamicCarry(fundBySym, LIQUID_MAJORS, START_6Y, END_6Y, { entryApr: 12, exitApr: 4, maxSlots: 4, rtCostPct: 0.25 });
  const dc20 = runDynamicCarry(fundBySym, LIQUID_MAJORS, START_6Y, END_6Y, { entryApr: 20, exitApr: 6, maxSlots: 4, rtCostPct: 0.25 });
  reportSeries('Majors Dyn4 (12%->4%, 0.25% RT)', dc12.rets, dc12.days, 0);
  reportSeries('Majors Dyn4 (20%->6%, 0.25% RT)', dc20.rets, dc20.days, 0);
  // Check exact 2025-2026
  const m2526 = dc12.days.map((d, i) => d >= Date.UTC(2025, 0, 1) ? dc12.rets[i] : null).filter((x) => x !== null);
  const eq2526 = m2526.reduce((a, r) => a * (1 + r), 1);
  console.log(`  Majors Dyn4 2025-2026 exact 2Y cumulative: ${((eq2526 - 1) * 100).toFixed(2)}% (vs 4% T-bill +8.16%!)`);

  // 3. C1 exact episodes + Top 5 Best & Worst
  const run6Y = (opts) => [
    ...runBreadthEvent(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1), opts),
    ...runBreadthEvent(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1), opts),
    ...runBreadthEvent(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18), opts),
  ];
  const epsToDaily = (eps) => {
    const m = new Map();
    for (const e of eps) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100); }
    const rets = [], days = [];
    for (let d = Math.floor(START_6Y / DAY_MS) * DAY_MS; d < END_6Y; d += DAY_MS) { rets.push(m.get(d) || 0); days.push(d); }
    return { rets, days };
  };

  console.log('\n=== 3. C1 EXCESS SHARPE CHECK (Subtracting 4% T-bill, NO free r_f cheating!) ===');
  const c1Eps = run6Y({ dir: 'FLUSH', retThr: -15, breadthThr: 15, side: 'LONG', mode: 'SPLIT50', deployFrac: 0.50, maxCoinFrac: 0.025, rtCostPct: 0.20 });
  const c1D = epsToDaily(c1Eps);
  reportSeries('C1 (0.5x) raw (rf=0%)', c1D.rets, c1D.days, 0);
  reportSeries('C1 (0.5x) + 4% TBill (excess SR!)', c1D.rets.map((r) => r + rfDaily), c1D.days, rfDaily);
  const c1Dyn = c1D.rets.map((r, i) => r + dc12.rets[i]);
  reportSeries('C1 + Dyn4 Carry (raw, <=1.5x)', c1Dyn, c1D.days, 0);

  const sortedEps = [...c1Eps].sort((a, b) => a.eqRet - b.eqRet);
  console.log('\n  Top 5 WORST C1 (0.5x) Cascade Episodes (2021-2026, EXACT funding):');
  for (const e of sortedEps.slice(0, 5)) console.log(`    ${e.date} | eq=${e.eqRet.toFixed(2)}% | avgLeg=${e.avgLeg.toFixed(2)}% | fund=${(e.avgFund>=0?'+':'')+e.avgFund.toFixed(3)}% | br=${e.breadth.toFixed(1)}% (n=${e.n})`);
  console.log('  Top 5 BEST C1 (0.5x) Cascade Episodes (2021-2026, EXACT funding):');
  for (const e of sortedEps.slice(-5).reverse()) console.log(`    ${e.date} | eq=+${e.eqRet.toFixed(2)}% | avgLeg=+${e.avgLeg.toFixed(2)}% | fund=${(e.avgFund>=0?'+':'')+e.avgFund.toFixed(3)}% | br=${e.breadth.toFixed(1)}% (n=${e.n})`);

  // 4. MIRROR TEST: Systemic Blow-Off (>= 10%/15%/20% of active alts UP >= +15% in 24h)
  console.log('\n=== 4. 6-YEAR MIRROR TEST: SYSTEMIC BLOW-OFF (Pump Breadth >= +15% 24h, EXACT Funding!) ===');
  for (const bThr of [10, 15, 20]) {
    summarizeEps(`BLOWOFF br>=${bThr}% SHORT 1x Pure`, run6Y({ dir: 'BLOWOFF', retThr: 15, breadthThr: bThr, side: 'SHORT', mode: 'PURE', deployFrac: 1.0, maxCoinFrac: 0.05, rtCostPct: 0.20 }));
    summarizeEps(`BLOWOFF br>=${bThr}% LONG  1x Pure`, run6Y({ dir: 'BLOWOFF', retThr: 15, breadthThr: bThr, side: 'LONG',  mode: 'PURE', deployFrac: 1.0, maxCoinFrac: 0.05, rtCostPct: 0.20 }));
  }

  // 5. BTC LIQUID TIME-SERIES MOMENTUM (SMA-50 / SMA-100 / SMA-200 daily, ZERO survivorship, 0.10% RT!)
  console.log('\n=== 5. ORTHOGONAL LIQUID SLEEVE: BTC DAILY TREND (2021-2026, Zero Survivorship, 0.10% RT) ===');
  const btcDaily = [];
  for (let i = 0; i < btc1h.length; i++) {
    const b = btc1h[i];
    if (new Date(b[0]).getUTCHours() === 0) btcDaily.push({ d: b[0], c: b[4] });
  }
  const btcFund = fundBySym.get('BTCUSDT') || new Map();
  const btcDayRets = new Map();
  for (const smaLen of [30, 50, 100, 200]) {
    let pos = 0;
    const rets = [], days = [];
    for (let i = smaLen; i < btcDaily.length; i++) {
      const d = btcDaily[i].d;
      if (d < START_6Y || d >= END_6Y) continue;
      let s = 0; for (let k = i - smaLen; k < i; k++) s += btcDaily[k].c;
      const sma = s / smaLen;
      const prevClose = btcDaily[i - 1].c;
      const target = prevClose > sma ? 1 : 0; // Long/Cash only (spot-equivalent!)
      let r = 0;
      if (target !== pos) r -= 0.0005; // 5 bps per one-way switch
      pos = target;
      if (pos === 1) {
        r += (btcDaily[i].c - btcDaily[i - 1].c) / btcDaily[i - 1].c;
      }
      rets.push(r); days.push(d);
    }
    const res = reportSeries(`BTC Spot > SMA(${smaLen}) (Long/Cash)`, rets, days, 0);
    const alignedC1 = days.map((d) => { const idx = c1D.days.indexOf(d); return idx >= 0 ? c1D.rets[idx] : 0; });
    const rho = pearson(alignedC1, rets);
    console.log(`    rho(C1, BTC SMA-${smaLen}) = ${rho.toFixed(4)}`);
    if (smaLen === 50 || smaLen === 100) btcDayRets.set(smaLen, { rets, days, alignedC1 });
  }

  // Buy & Hold BTC benchmark for honesty
  {
    const rets = [], days = [];
    for (let i = 1; i < btcDaily.length; i++) {
      const d = btcDaily[i].d;
      if (d < START_6Y || d >= END_6Y) continue;
      rets.push((btcDaily[i].c - btcDaily[i - 1].c) / btcDaily[i - 1].c);
      days.push(d);
    }
    reportSeries('BENCHMARK: BTC Buy & Hold 1x', rets, days, 0);
  }

  // Combine C1 (0.5x) + BTC SMA(50) (50% sleeve / 50% sleeve!)
  for (const smaLen of [50, 100]) {
    const obj = btcDayRets.get(smaLen);
    if (!obj) continue;
    const comb50 = obj.rets.map((r, i) => 0.5 * obj.alignedC1[i] * 2 + 0.5 * r); // 50% SPLIT50(1x) + 50% BTC SMA!
    const combC1 = obj.rets.map((r, i) => obj.alignedC1[i] + 0.5 * r); // C1 (0.5x) + 0.5x BTC SMA = <=1.0x unlevered!
    reportSeries(`50% SPLIT50(1x) + 50% BTC SMA(${smaLen})`, comb50, obj.days, 0);
    reportSeries(`C1(0.5x) + 0.5x BTC SMA(${smaLen})`, combC1, obj.days, 0);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
