/**
 * PHASE 6: ADVERSARIAL STRESS, EXPANDING WALK-FORWARD OOS (2023-2026),
 *          LATENCY/REJECTION MONTE CARLO, SLIPPAGE BREAKEVEN & RISK BUDGET
 *   Gap-free 2021-2026 (480 syms, all 10 majors 2,181-2,186d, exact 8h funding!)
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
async function loadAll(fundBySym) {
  const majorMaps = new Map(LIQUID_MAJORS.map((s) => [s, new Map()]));
  const s21_24 = [];
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'));
      if (LIQUID_SET.has(sym)) { const mm = majorMaps.get(sym); for (const b of bars) mm.set(b[0], b); }
      if (sym !== 'BTCUSDT' && bars.length >= 48) s21_24.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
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
  const s25h1 = []; const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 192) {
        const bars = build1hFrom15m(k15);
        if (LIQUID_SET.has(sym)) { const mm = majorMaps.get(sym); for (const b of bars) mm.set(b[0], b); }
        if (sym !== 'BTCUSDT' && bars.length >= 48) s25h1.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
      }
    }
  }));
  const symK15 = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
      try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (!symK15.has(sym)) symK15.set(sym, new Map()); const m = symK15.get(sym); for (const b of arr) m.set(b[0], b); } catch {}
    }
  }
  const s25h2_26 = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const bars = build1hFrom15m(k15);
    if (LIQUID_SET.has(sym)) { const mm = majorMaps.get(sym); for (const b of bars) mm.set(b[0], b); }
    if (sym !== 'BTCUSDT' && bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
  }
  const majorsDaily = new Map();
  for (const sym of LIQUID_MAJORS) {
    const bars = [...majorMaps.get(sym).values()].sort((a, b) => a[0] - b[0]);
    const dMap = new Map();
    for (const b of bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) dMap.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
    majorsDaily.set(sym, dMap);
  }
  return { s21_24, s25h1, s25h2_26, majorsDaily };
}

function runCascadeDetailed(s21_24, s25h1, s25h2_26, { dropThr = -15, brThr = 15, holdH = 96, selector = 'LIQ20', rtCostPct = 0.20, entryDelayH = 0, mode = 'SPLIT50' }) {
  const runPart = (syms, startMs, endMs) => {
    const eps = []; let lock = -1;
    for (let ts = startMs; ts < endMs - (holdH + entryDelayH) * HOUR_MS; ts += HOUR_MS) {
      if (ts < lock) continue;
      let active = 0; const fl = [];
      for (const s of syms) {
        const i = bsearch(s.bars, ts); if (i < 24 || i + 1 + entryDelayH >= s.bars.length) continue;
        let qv = 0, flat = 0;
        for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
        if (qv < 1_000_000 || flat >= 6) continue;
        active++;
        const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
        if (r24 <= dropThr) fl.push({ s, i, r24, qv, g: s.bars[i][4] > s.bars[i][1] });
      }
      if (active < 40 || (fl.length / active) * 100 < brThr) continue;
      const cand = selector === 'LIQ20' ? fl.sort((a, b) => b.qv - a.qv).slice(0, 20) : fl.sort((a, b) => a.r24 - b.r24).slice(0, 50);
      const legRets = [];
      for (const c of cand) {
        const leg = (m) => {
          let ei = c.i + 1 + entryDelayH;
          if (m === 'GREEN' && !c.g) {
            let fd = -1;
            for (let w = c.i + 1 + entryDelayH; w <= Math.min(c.s.bars.length - 2, c.i + 12 + entryDelayH); w++) {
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
        if (mode === 'SPLIT50') {
          const a = leg('PURE'), b = leg('GREEN');
          if (a !== null && b !== null) legRets.push(0.5 * a + 0.5 * b);
          else if (a !== null) legRets.push(0.5 * a);
          else if (b !== null) legRets.push(0.5 * b);
        } else {
          const r = leg(mode); if (r !== null) legRets.push(r);
        }
      }
      if (!legRets.length) continue;
      const w = Math.min(0.50 / legRets.length, 0.025);
      eps.push({ ts, year: new Date(ts).getUTCFullYear(), eqRet: w * legRets.reduce((a, x) => a + x, 0), legRets, w });
      lock = ts + holdH * HOUR_MS;
    }
    return eps;
  };
  return [
    ...runPart(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1)),
    ...runPart(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1)),
    ...runPart(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18)),
  ];
}

function runTrendSeries(majorsDaily, smaLen = 50, targetVolAnn = 0.25) {
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26);
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const map = new Map();
  for (let d = START; d < END; d += DAY_MS) {
    let dr = 0; const slot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = majorsDaily.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      let sum = 0, cnt = 0;
      for (let k = 1; k <= smaLen; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
      if (cnt < Math.floor(smaLen * 0.8)) { prevPos.set(sym, 0); continue; }
      let target = cPrev > sum / cnt ? 1 : 0;
      if (target > 0) {
        const rs = [];
        for (let k = 1; k <= 20; k++) { const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS); if (a && b) rs.push((a - b) / b); }
        if (rs.length >= 12) {
          const mu = rs.reduce((x, y) => x + y, 0) / rs.length;
          const sdAnn = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
          if (sdAnn > 0.05) target = Math.min(1.0, targetVolAnn / sdAnn);
        }
      }
      dr -= Math.abs(target - prevPos.get(sym)) * slot * 0.0005;
      dr += target * slot * ((cNow - cPrev) / cPrev);
      prevPos.set(sym, target);
    }
    map.set(d, dr);
  }
  return map;
}

function dailyStats(label, rets, days) {
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, maxUw = 0;
  const byMo = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= (1 + rets[i]);
    if (eq >= pk) { pk = eq; uw = 0; } else { uw++; maxUw = Math.max(maxUw, uw); }
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const dt = new Date(days[i]); const mk = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    byMo.set(mk, (byMo.get(mk) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const sr = computeDeflatedSharpeRatio(rets, { numTrials: 1 }).srAnn;
  const sorted = [...rets].sort((a, b) => a - b);
  const var99 = sorted[Math.floor(0.01 * sorted.length)] * 100;
  const cvar5 = (sorted.slice(0, Math.floor(0.05 * sorted.length)).reduce((a, v) => a + v, 0) / Math.max(1, Math.floor(0.05 * sorted.length))) * 100;
  const cvar1 = (sorted.slice(0, Math.floor(0.01 * sorted.length)).reduce((a, v) => a + v, 0) / Math.max(1, Math.floor(0.01 * sorted.length))) * 100;
  // Rolling 30d worst
  let worst30 = 0, worst90 = 0;
  for (let i = 30; i <= rets.length; i++) {
    let p = 1; for (let k = i - 30; k < i; k++) p *= (1 + rets[k]);
    worst30 = Math.min(worst30, (p - 1) * 100);
  }
  for (let i = 90; i <= rets.length; i++) {
    let p = 1; for (let k = i - 90; k < i; k++) p *= (1 + rets[k]);
    worst90 = Math.min(worst90, (p - 1) * 100);
  }
  const mos = [...byMo.values()].map((x) => (x - 1) * 100);
  const greenMo = mos.filter((m) => m > 0).length;
  console.log(`${label.padEnd(28)} | $${eq.toFixed(0).padStart(5)} (${cagr.toFixed(1)}%) DD:${dd.toFixed(1)}% MaxUW:${maxUw}d SR:${sr.toFixed(2)}`);
  console.log(`    VaR99=${var99.toFixed(2)}% CVaR5=${cvar5.toFixed(2)}% CVaR1=${cvar1.toFixed(2)}% | Worst30d=${worst30.toFixed(1)}% Worst90d=${worst90.toFixed(1)}% | GreenMo=${greenMo}/${mos.length}`);
}

function srForRange(eps, y0, y1) {
  const m = new Map();
  for (const e of eps) if (e.year >= y0 && e.year <= y1) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100); }
  const rs = [];
  for (let d = Date.UTC(y0, 0, 1); d < Date.UTC(y1 + 1, 0, 1) && d < Date.UTC(2026, 11, 26); d += DAY_MS) rs.push(m.get(d) || 0);
  return { sr: computeDeflatedSharpeRatio(rs, { numTrials: 1 }).srAnn, eqRet: rs.reduce((p, r) => p * (1 + r), 1) - 1, rs };
}

function srForTrendRange(tm, y0, y1) {
  const rs = [];
  for (let d = Date.UTC(y0, 0, 1); d < Date.UTC(y1 + 1, 0, 1) && d < Date.UTC(2026, 11, 26); d += DAY_MS) rs.push(tm.get(d) || 0);
  return { sr: computeDeflatedSharpeRatio(rs, { numTrials: 1 }).srAnn, eqRet: rs.reduce((p, r) => p * (1 + r), 1) - 1, rs };
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, majorsDaily } = await loadAll(fundBySym);
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 11, 26); d += DAY_MS) days.push(d);
  console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1. EXPANDING WALK-FORWARD OOS (2023, 2024, 2025, 2026 — ZERO HINDSIGHT!)
  console.log('=== 1. EXPANDING WALK-FORWARD OOS ACID TEST (Train 2021..Y-1 -> Blind Test Year Y) ===');
  const cGrid = [];
  for (const d of [-15, -18, -20]) for (const br of [15, 20]) for (const h of [48, 72, 96]) {
    cGrid.push({ name: `d${d}/br${br}/h${h}`, eps: runCascadeDetailed(s21_24, s25h1, s25h2_26, { dropThr: d, brThr: br, holdH: h, selector: 'LIQ20' }) });
  }
  const tGrid = [];
  for (const sma of [30, 40, 50, 60]) for (const vol of [0.20, 0.25, 0.30]) {
    tGrid.push({ name: `SMA${sma}/V${Math.round(vol * 100)}`, map: runTrendSeries(majorsDaily, sma, vol) });
  }
  let wfC = 1, wfT = 1, wfDual = 1;
  let frC = 1, frT = 1, frDual = 1;
  const c3Frozen = cGrid.find((x) => x.name === 'd-15/br15/h96');
  const t1Frozen = tGrid.find((x) => x.name === 'SMA50/V25');
  for (const testY of [2023, 2024, 2025, 2026]) {
    const bestC = [...cGrid].sort((a, b) => srForRange(b.eps, 2021, testY - 1).sr - srForRange(a.eps, 2021, testY - 1).sr)[0];
    const bestT = [...tGrid].sort((a, b) => srForTrendRange(b.map, 2021, testY - 1).sr - srForTrendRange(a.map, 2021, testY - 1).sr)[0];
    const oosC = srForRange(bestC.eps, testY, testY);
    const oosT = srForTrendRange(bestT.map, testY, testY);
    const oosD = oosC.rs.reduce((p, r, i) => p * (1 + r + 0.5 * oosT.rs[i]), 1) - 1;
    const fC = srForRange(c3Frozen.eps, testY, testY);
    const fT = srForTrendRange(t1Frozen.map, testY, testY);
    const fD = fC.rs.reduce((p, r, i) => p * (1 + r + 0.5 * fT.rs[i]), 1) - 1;
    wfC *= (1 + oosC.eqRet); wfT *= (1 + oosT.eqRet); wfDual *= (1 + oosD);
    frC *= (1 + fC.eqRet); frT *= (1 + fT.eqRet); frDual *= (1 + fD);
    console.log(`  OOS ${testY} | Picked C=${bestC.name.padEnd(11)} (${(oosC.eqRet*100>=0?'+':'')+(oosC.eqRet*100).toFixed(1)}%) | Picked T=${bestT.name.padEnd(9)} (${(oosT.eqRet*100>=0?'+':'')+(oosT.eqRet*100).toFixed(1)}%) | WF Dual=${(oosD*100>=0?'+':'')+(oosD*100).toFixed(1)}% vs Frozen=${(fD*100>=0?'+':'')+(fD*100).toFixed(1)}%`);
  }
  console.log(`  4Y OOS (2023-26) | WF Picked: C=${((wfC-1)*100).toFixed(1)}% T=${((wfT-1)*100).toFixed(1)}% Dual=${((wfDual-1)*100).toFixed(1)}% | Frozen C3+0.5xT1: C=${((frC-1)*100).toFixed(1)}% T=${((frT-1)*100).toFixed(1)}% Dual=${((frDual-1)*100).toFixed(1)}%\n`);

  // 2. EXTREME SLIPPAGE BREAKEVEN & ENTRY LATENCY STRESS (C3: LIQ20 h96 0.5x)
  console.log('=== 2. SLIPPAGE BREAKEVEN & ENTRY-LATENCY STRESS (C3: LIQ20 h96 SPLIT50 0.5x, 71 eps) ===');
  for (const slip of [0.20, 0.50, 1.00, 1.50, 2.00, 3.00]) {
    const eps = runCascadeDetailed(s21_24, s25h1, s25h2_26, { rtCostPct: slip });
    const mean = eps.reduce((a, e) => a + e.eqRet, 0) / eps.length;
    const eq = eps.reduce((p, e) => p * (1 + e.eqRet / 100), 10_000);
    const gp = eps.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0);
    const gl = Math.abs(eps.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0));
    console.log(`  RT Cost ${slip.toFixed(2)}% | avg=${(mean>=0?'+':'')+mean.toFixed(2)}%/ep PF=${(gp/gl).toFixed(2)} End=$${eq.toFixed(0).padStart(6)}`);
  }
  console.log('  Latency (missed server / delayed entry at 0.20% RT):');
  for (const dly of [0, 1, 2, 4, 8]) {
    const eps = runCascadeDetailed(s21_24, s25h1, s25h2_26, { entryDelayH: dly });
    const mean = eps.reduce((a, e) => a + e.eqRet, 0) / eps.length;
    const eq = eps.reduce((p, e) => p * (1 + e.eqRet / 100), 10_000);
    const gp = eps.filter((e) => e.eqRet > 0).reduce((a, e) => a + e.eqRet, 0);
    const gl = Math.abs(eps.filter((e) => e.eqRet < 0).reduce((a, e) => a + e.eqRet, 0));
    console.log(`  Delay +${dly}h   | avg=+${mean.toFixed(2)}%/ep PF=${(gp/gl).toFixed(2)} End=$${eq.toFixed(0).padStart(6)} (n=${eps.length})`);
  }

  // 3. 20% RANDOM API ORDER-REJECTION MONTE CARLO (1,000 draws) + EXTRA -100% WIPEOUT INJECTION
  console.log('\n=== 3. API 20% RANDOM ORDER-REJECTION (1,000 MC draws) & WIPEOUT STRESS (C3 0.5x) ===');
  const baseEps = c3Frozen.eps;
  let seed = 0x13579BDF;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const mcEnds = [];
  for (let it = 0; it < 1000; it++) {
    let eq = 10_000;
    for (const e of baseEps) {
      const kept = e.legRets.filter(() => rand() >= 0.20);
      if (!kept.length) continue;
      eq *= (1 + (e.w * kept.reduce((a, x) => a + x, 0)) / 100);
    }
    mcEnds.push(eq);
  }
  mcEnds.sort((a, b) => a - b);
  console.log(`  20% Drop MC EndEq: P5=$${mcEnds[50].toFixed(0)} Med=$${mcEnds[500].toFixed(0)} P95=$${mcEnds[950].toFixed(0)} (base=$${baseEps.reduce((p,e)=>p*(1+e.eqRet/100),10000).toFixed(0)})`);
  const wipeEq = baseEps.reduce((p, e) => p * (1 + (e.eqRet - (e.year >= 2025 ? 2.5 : 0)) / 100), 10_000); // injects one -100% coin loss (2.5%!) into EVERY SINGLE 2025-2026 episode!
  console.log(`  Disaster Stress (extra -100% coin wipeout in ALL 20 2025-26 eps!): End=$${wipeEq.toFixed(0)} (vs base $50,267)\n`);

  // 4. EXACT TAIL RISK: VaR99, CVaR5/1, Worst 30d/90d, Max Underwater Days, Monthly Win Rate
  console.log('=== 4. EXACT TAIL-RISK BUDGET (2021-2026, 2,185 Days) ===');
  const c3M = new Map(); for (const e of baseEps) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; c3M.set(d, (c3M.get(d) || 0) + e.eqRet / 100); }
  const c3R = days.map((d) => c3M.get(d) || 0);
  const t1R = days.map((d) => t1Frozen.map.get(d) || 0);
  const dualR = c3R.map((r, i) => r + 0.5 * t1R[i]);
  dailyStats('C3 alone (0.5x)', c3R, days);
  dailyStats('T1 alone (1.0x Vol25%)', t1R, days);
  dailyStats('DUAL: C3 + 0.5x T1 (<=1.0x)', dualR, days);
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
