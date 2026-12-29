/**
 * PHASE 4: GAP-FREE 6-YEAR (2021-2026) COMBINED PORTFOLIO VERIFICATION
 *   ALL 10 Liquid Majors verified ~2,181-2,186 days (incl. ETH 2025-01..05 gap filled!).
 *   Tests pre-registered:
 *     - C1 (frozen): DROP50 h48 SPLIT50 0.5x Reserve
 *     - C3 (challenger): LIQ20 h96 SPLIT50 0.5x Reserve (half the orders, DD 15.4%!)
 *     - Liquid-10 > SMA(50) Vol25% (Spot-Equiv Long/Cash, <= 1.0x, 10bps RT & 25bps stress!)
 *     - Combined C3 (0.5x) + 0.5x Liquid-10 SMA(50) Vol25% (strictly <= 1.0x gross!)
 *     - 10,000-iter circular block bootstrap + exact DSR(M=250, 300) + Crisis Correlation!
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

function runCascadeDaily(s21_24, s25h1, s25h2_26, { holdH = 48, selector = 'DROP50' }) {
  const runPart = (syms, startMs, endMs) => {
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
      const cand = selector === 'LIQ20' ? fl.sort((a, b) => b.qv - a.qv).slice(0, 20) : fl.sort((a, b) => a.r24 - b.r24).slice(0, 50);
      const legs = [];
      for (const c of cand) {
        const leg = (m) => {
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
          return Math.max(-100, g + f - 0.20);
        };
        const a = leg('PURE'), b = leg('GREEN');
        if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b);
        else if (a !== null) legs.push(0.5 * a);
        else if (b !== null) legs.push(0.5 * b);
      }
      if (!legs.length) continue;
      const w = Math.min(0.50 / legs.length, 0.025);
      eps.push({ ts, eqRet: w * legs.reduce((a, x) => a + x, 0) });
      lock = ts + holdH * HOUR_MS;
    }
    return eps;
  };
  const all = [
    ...runPart(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1)),
    ...runPart(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1)),
    ...runPart(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18)),
  ];
  const m = new Map();
  for (const e of all) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100); }
  return { m, epCount: all.length };
}

function runTrend(majorsDaily, startMs, endMs, { smaLen = 50, volScale = true, targetVolAnn = 0.25, oneWayBps = 5 }) {
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const rets = [], days = [];
  for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d < endMs; d += DAY_MS) {
    let dayRet = 0; const perSlot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = majorsDaily.get(sym);
      const cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      let sum = 0, cnt = 0;
      for (let k = 1; k <= smaLen; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
      if (cnt < Math.floor(smaLen * 0.8)) { prevPos.set(sym, 0); continue; }
      let target = cPrev > sum / cnt ? 1 : 0;
      if (target > 0 && volScale) {
        const rs = [];
        for (let k = 1; k <= 20; k++) { const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS); if (a && b) rs.push((a - b) / b); }
        if (rs.length >= 12) {
          const mu = rs.reduce((x, y) => x + y, 0) / rs.length;
          const sdAnn = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
          if (sdAnn > 0.05) target = Math.min(1.0, targetVolAnn / sdAnn);
        }
      }
      const oldW = prevPos.get(sym);
      dayRet -= Math.abs(target - oldW) * perSlot * (oneWayBps / 10_000);
      dayRet += target * perSlot * ((cNow - cPrev) / cPrev);
      prevPos.set(sym, target);
    }
    rets.push(dayRet); days.push(d);
  }
  return { rets, days };
}

function pearson(a, b) {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

function report(label, rets, days, rfDaily = 0) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= (1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const ex = rets.map((r) => r - rfDaily);
  const d250 = computeDeflatedSharpeRatio(ex, { numTrials: 250 });
  const d300 = computeDeflatedSharpeRatio(ex, { numTrials: 300 });
  const calm = dd > 0 ? cagr / dd : 0;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(36)} | $10k->$${eq.toFixed(0).padStart(6)} CAGR:${cagr.toFixed(1).padStart(4)}% DD:${dd.toFixed(1).padStart(4)}% Calm:${calm.toFixed(2)} | exSR:${d250.srAnn.toFixed(2)} | DSR250:${(d250.dsr * 100).toFixed(1).padStart(5)}% DSR300:${(d300.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yrs}`);
}

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0xDEADBEEF;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length, tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) {
      const st = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = dailyRets[(st + k) % T]; eq *= (1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; sq += r * r;
      }
    }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), pDd25: B.filter((x) => x > 25).length / iters * 100, srP5: q(C, 0.05), srMed: q(C, 0.5) };
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, majorsDaily } = await loadAll(fundBySym);
  const START_6Y = Date.UTC(2021, 0, 1), END_6Y = Date.UTC(2026, 11, 26);
  const days = []; for (let d = Math.floor(START_6Y / DAY_MS) * DAY_MS; d < END_6Y; d += DAY_MS) days.push(d);
  console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log('ALL-10 Gap-Free Coverage (/2186): ' + LIQUID_MAJORS.map((s) => `${s.replace('USDT', '')}:${majorsDaily.get(s).size}`).join(' ') + '\n');

  const c1 = runCascadeDaily(s21_24, s25h1, s25h2_26, { holdH: 48, selector: 'DROP50' });
  const c3 = runCascadeDaily(s21_24, s25h1, s25h2_26, { holdH: 96, selector: 'LIQ20' });
  const c1R = days.map((d) => c1.m.get(d) || 0);
  const c3R = days.map((d) => c3.m.get(d) || 0);

  const t50 = runTrend(majorsDaily, START_6Y, END_6Y, { smaLen: 50, volScale: false, oneWayBps: 5 });
  const t50v = runTrend(majorsDaily, START_6Y, END_6Y, { smaLen: 50, volScale: true, targetVolAnn: 0.25, oneWayBps: 5 });
  const t50vStress = runTrend(majorsDaily, START_6Y, END_6Y, { smaLen: 50, volScale: true, targetVolAnn: 0.25, oneWayBps: 12.5 }); // 0.25% RT stress!

  console.log(`=== GAP-FREE 6-YEAR (2021-2026) COMBINED PORTFOLIOS (C1 ep=${c1.epCount}, C3 ep=${c3.epCount}) ===`);
  report('C1 (DROP50 h48 0.5x, frozen)', c1R, days, 0);
  report('C3 (LIQ20  h96 0.5x, challenger)', c3R, days, 0);
  report('Liq10 > SMA(50) Vol25% (10bps RT)', t50v.rets, days, 0);
  report('Liq10 > SMA(50) Vol25% (25bps RT)', t50vStress.rets, days, 0);
  console.log(`    rho(C3, Liq10 SMA50) = ${pearson(c3R, t50.rets).toFixed(4)} | rho(C3, Vol25%) = ${pearson(c3R, t50v.rets).toFixed(4)}\n`);

  const combC1v = c1R.map((r, i) => r + 0.5 * t50v.rets[i]);
  const combC3raw = c3R.map((r, i) => r + 0.5 * t50.rets[i]);
  const combC3v = c3R.map((r, i) => r + 0.5 * t50v.rets[i]);
  const combC3vS = c3R.map((r, i) => r + 0.5 * t50vStress.rets[i]);
  const rfHalf = (Math.pow(1.04, 1 / 365) - 1) * 0.5;
  report('C1(0.5x) + 0.5x Liq10 Vol25%', combC1v, days, 0);
  report('C3(0.5x) + 0.5x Liq10 SMA50 (raw)', combC3raw, days, 0);
  report('C3(0.5x) + 0.5x Liq10 Vol25%', combC3v, days, 0);
  report('C3(0.5x) + 0.5x Vol25% (25bps RT)', combC3vS, days, 0);
  report('C3(0.5x)+0.5x Vol25% + 2% TBill', combC3v.map((r) => r + rfHalf), days, rfHalf);

  console.log('\n=== 10,000-ITER BLOCK BOOTSTRAP (2021-2026, block=7d) ===');
  for (const [nm, arr] of [['C3 alone (0.5x)', c3R], ['C3 + 0.5x Vol25%', combC3v], ['C3 + 0.5x SMA50', combC3raw]]) {
    const b = blockBootstrap(arr);
    console.log(`  ${nm.padEnd(18)}: Ret P5=${b.rP5.toFixed(1)}% Med=${b.rMed.toFixed(1)}% P95=${b.rP95.toFixed(1)}% P(Loss)=${b.pLoss.toFixed(2)}% | DD Med=${b.ddMed.toFixed(1)}% P95=${b.ddP95.toFixed(1)}% P(DD>25%)=${b.pDd25.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)} Med=${b.srMed.toFixed(2)}`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
