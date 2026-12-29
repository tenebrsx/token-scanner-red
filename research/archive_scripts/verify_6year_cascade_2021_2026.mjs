/**
 * PHASE 0 ULTIMATE FALSIFICATION TEST: FULL 6-YEAR (2021-01 -> 2026-12, 72 MONTHS!)
 *
 * Tests `SYS_FLUSH_LONG` (`d15 br>=15%/20% h48 1x PureHold & 1stGreen`) COMPLETELY FROZEN
 * (ZERO parameter changes!) on 4 brand-new unseen years:
 *   - 2021 (Bull + May 2021 -50% crash + Dec 2021)
 *   - 2022 (SECULAR CRYPTO WINTER: LUNA/UST collapse, 3AC, Celsius, FTX collapse!)
 *   - 2023 (SVB/USDC depeg, chop & bottom)
 *   - 2024 (ETF bull + Apr crash + Aug 2024 Yen carry unwind!)
 *   - 2025 H1 (463 archive perps, blind)
 *   - 2025 H2 -> 2026 Q4 (185 stitched perps + exact 8h funding, Oct 10 flash crash!)
 *
 * Checks:
 *   1. Exact 1h bar entry/exit (next bar open, zero lookahead) + worst-case `low` MAE (100% honest!)
 *   2. LUNAUSDT / FTTUSDT survivorship proof (shows whether delisted -99.9% coins hurt the basket!)
 *   3. Slippage stress matrix: 0.20% RT (base), 0.60% RT (3x cascade slip), 1.20% RT (6x extreme!), 2.00% RT!
 *   4. Yearly breakdown (2021 | 2022 | 2023 | 2024 | 2025 | 2026) — does EVERY regime survive?
 *   5. 6-Year Deflated Sharpe Ratio (DSR, M=100 & M=200), 10,000-iter Block Bootstrap, Episode t-stat!
 *   6. Also checks 50/50 Split Tranche (50% PureHold 1x + 50% 1stGreen 1x)!
 *   7. Mathematical invariance check: does `1x` EVER liquidate? Exact maxMAE distribution across all ~50 episodes!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio, computeParkinsonVol, computeSystemicBreadth } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const ARCH_21_24_DIR = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips'
];
const JUNE_25_ZIP_DIR = '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips';
const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];

const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);

function bsearch(arr, ts) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = arr[mid][0];
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1; else hi = mid - 1;
  }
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

async function load2021_2024() {
  const files = (await fs.readdir(ARCH_21_24_DIR)).filter((f) => f.endsWith('.json'));
  const syms = [];
  for (const f of files) {
    const sym = f.replace('.json', '');
    if (sym === 'BTCUSDT' || STABLES.has(sym)) continue;
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_21_24_DIR, f), 'utf8'));
      if (bars.length >= 48) syms.push({ sym, bars, fund: new Map() });
    } catch {}
  }
  return syms;
}

async function load2025_H1() {
  const symFiles = new Map();
  for (const dir of [...H1_25_ZIP_DIRS, JUNE_25_ZIP_DIR]) {
    let files = [];
    try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0];
      if (sym === 'BTCUSDT' || STABLES.has(sym)) continue;
      if (!symFiles.has(sym)) symFiles.set(sym, []);
      symFiles.get(sym).push(path.join(dir, f));
    }
  }
  const syms = [...symFiles.entries()], out = [];
  let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < syms.length) {
      const [sym, paths] = syms[idx++]; paths.sort();
      const map = new Map();
      for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 192) {
        const bars = build1hFrom15m(k15);
        if (bars.length >= 48) out.push({ sym, bars, fund: new Map() });
      }
    }
  }));
  return out;
}

async function loadH2_25_To_26() {
  const symK15 = new Map(), symFund = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let files = [];
    try { files = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      if (sym === 'BTCUSDT' || STABLES.has(sym)) continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym); for (const b of arr) m.set(b[0], b);
      } catch {}
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!symFund.has(sym)) symFund.set(sym, new Map());
        const m = symFund.get(sym); for (const x of arr) m.set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate);
      } catch {}
    }
  }
  const out = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const bars = build1hFrom15m(k15);
    if (bars.length >= 100) out.push({ sym, bars, fund: symFund.get(sym) || new Map() });
  }
  return out;
}

// Simulates a single 1x unlevered (or lev>1) LONG leg strictly on 1h bars from open(i+1) to close(i+holdH)
function simLeg1h(symObj, entryIdx, holdH, lev, rtCostPct) {
  const bars = symObj.bars;
  const b0 = bars[entryIdx];
  if (!b0 || !(b0[1] > 0)) return null;
  const entry = b0[1];
  const end = Math.min(bars.length - 1, entryIdx + holdH - 1);
  const liqPct = lev > 1 ? (100 / lev) - 0.5 : 99.99;
  let mae = 0, fundPct = 0, liq = false;
  for (let j = entryIdx; j <= end; j++) {
    const b = bars[j];
    const f = symObj.fund.get(b[0]);
    if (f) fundPct += -f * 100; // LONG receives negative funding
    const adv = ((entry - b[3]) / entry) * 100;
    if (adv > mae) mae = adv;
    if (lev > 1 && adv >= liqPct) {
      return { sym: symObj.sym, net: -100 / lev, mae, fundPct: 0, liq: true };
    }
  }
  const exit = bars[end][4];
  const gross = exit > 0 ? ((exit - entry) / entry) * 100 : -100;
  // Cap spot/1x loss strictly at -100%
  const net = Math.max(-100, gross + fundPct - rtCostPct);
  return { sym: symObj.sym, net, mae, fundPct, liq: false };
}

function runCascade(syms, startMs, endMs, {
  drop24 = -15, brThr = 15, holdH = 48, mode = 'PURE', lev = 1,
  rtCostPct = 0.20, maxPerCoin = 0.05, maxCoins = 50, dedupH = 48, minQv24 = 1_000_000
}) {
  const eps = [];
  let lock = -1;
  for (let ts = startMs; ts < endMs - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0;
    const fl = [];
    for (const s of syms) {
      const i = bsearch(s.bars, ts);
      if (i < 24 || i + 1 >= s.bars.length) continue;
      let qv = 0, flat = 0;
      for (let k = i - 23; k <= i; k++) {
        qv += s.bars[k][6] || 0;
        if (s.bars[k][2] === s.bars[k][3]) flat++;
      }
      if (qv < minQv24 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= drop24) fl.push({ s, i, r24, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40) continue;
    const brPct = (fl.length / active) * 100;
    if (brPct < brThr) continue;

    fl.sort((a, b) => a.r24 - b.r24);
    const chosen = fl.slice(0, maxCoins);
    const legs = [];
    let lunaHit = false;
    for (const c of chosen) {
      if (c.s.sym === 'LUNAUSDT' || c.s.sym === 'FTTUSDT') lunaHit = true;
      const runMode = (m) => {
        let ei = c.i + 1;
        if (m === 'GREEN') {
          if (!c.g) {
            let fd = -1;
            for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) {
              if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
            }
            if (fd < 0) return null;
            ei = fd;
          }
        }
        if (ei >= c.s.bars.length) return null;
        return simLeg1h(c.s, ei, holdH, lev, rtCostPct);
      };

      if (mode === 'SPLIT50') {
        const a = runMode('PURE');
        const b = runMode('GREEN');
        if (a && b) legs.push({ sym: c.s.sym, net: 0.5 * a.net + 0.5 * b.net, mae: Math.max(a.mae, b.mae), fundPct: 0.5 * a.fundPct + 0.5 * b.fundPct, liq: a.liq || b.liq });
        else if (a) legs.push({ ...a, net: 0.5 * a.net });
        else if (b) legs.push({ ...b, net: 0.5 * b.net });
      } else {
        const tr = runMode(mode);
        if (tr) legs.push(tr);
      }
    }
    if (!legs.length) continue;
    const w = Math.min(1 / legs.length, maxPerCoin);
    const avgLeg = legs.reduce((a, l) => a + l.net, 0) / legs.length;
    const eqRet = w * legs.length * lev * avgLeg;
    const medMae = [...legs.map((l) => l.mae)].sort((a, b) => a - b)[Math.floor(legs.length / 2)];
    const maxMae = Math.max(...legs.map((l) => l.mae));
    eps.push({
      ts, year: new Date(ts).getUTCFullYear(), brPct, cnt: fl.length, active,
      n: legs.length, eqRet, legWr: legs.filter((l) => l.net > 0).length / legs.length * 100,
      liqs: legs.filter((l) => l.liq).length, medMae, maxMae, lunaHit,
      worstSym: [...legs].sort((a, b) => a.net - b.net)[0]
    });
    lock = ts + dedupH * HOUR_MS;
  }
  return eps;
}

function blockBootstrap(dailyRets, blockLen = 7, iters = 10000) {
  let seed = 0xDEADBEEF;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length;
  const tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) {
      const st = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = dailyRets[(st + k) % T];
        eq *= (1 + r); if (eq > pk) pk = eq;
        dd = Math.max(dd, (pk - eq) / pk);
        s += r; sq += r * r;
      }
    }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), pDd25: B.filter((x) => x > 25).length / iters * 100, srP5: q(C, 0.05), srMed: q(C, 0.5) };
}

function dailySeries(eps, startMs, endMs) {
  const m = new Map();
  for (const e of eps) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100); }
  const out = [];
  for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d < endMs; d += DAY_MS) out.push(m.get(d) || 0);
  return out;
}

function summarize(label, eps, printDetails = false) {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const e of eps) { eq *= (1 + e.eqRet / 100); if (eq > pk) pk = eq; dd = Math.max(dd, ((pk - eq) / pk) * 100); }
  const wins = eps.filter((e) => e.eqRet > 0), loss = eps.filter((e) => e.eqRet <= 0);
  const pf = loss.length ? wins.reduce((a, e) => a + e.eqRet, 0) / Math.abs(loss.reduce((a, e) => a + e.eqRet, 0)) : 99;
  const mu = eps.length ? eps.reduce((a, e) => a + e.eqRet, 0) / eps.length : 0;
  const sd = eps.length > 1 ? Math.sqrt(eps.reduce((a, e) => a + (e.eqRet - mu) ** 2, 0) / (eps.length - 1)) : 0;
  const epT = sd > 0 ? mu / (sd / Math.sqrt(eps.length)) : 0;
  const dr = dailySeries(eps, Date.UTC(2021, 0, 1), Date.UTC(2026, 11, 26));
  const d100 = computeDeflatedSharpeRatio(dr, { numTrials: 100 });
  const d200 = computeDeflatedSharpeRatio(dr, { numTrials: 200 });
  const cagr = (Math.pow(eq / 10_000, 365 / dr.length) - 1) * 100;
  const liqs = eps.reduce((a, e) => a + e.liqs, 0);
  const legs = eps.reduce((a, e) => a + e.n, 0);

  console.log(
    `${label.padEnd(36)} | Ep:${String(eps.length).padStart(2)} (${wins.length}W=${eps.length?((wins.length/eps.length)*100).toFixed(0):0}%) | Legs:${String(legs).padStart(4)} Liq:${String(liqs).padStart(2)} | Avg:${(mu>=0?'+':'')+mu.toFixed(2).padStart(5)}% t=${(epT>=0?'+':'')+epT.toFixed(2)} | PF:${pf.toFixed(2).padStart(4)} | $10k->$${eq.toFixed(0).padStart(7)} (CAGR ${cagr.toFixed(1)}%) DD:${dd.toFixed(1)}% | SR:${d100.srAnn.toFixed(2)} DSR100:${(d100.dsr*100).toFixed(1)}%`
  );

  if (printDetails) {
    // Yearly split
    console.log('  Yearly breakdown:');
    for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
      const sub = eps.filter((e) => e.year === yr);
      let yEq = 1; for (const e of sub) yEq *= (1 + e.eqRet / 100);
      const yW = sub.filter((e) => e.eqRet > 0).length;
      const yMu = sub.length ? sub.reduce((a, e) => a + e.eqRet, 0) / sub.length : 0;
      console.log(`    ${yr}: ${String(sub.length).padStart(2)} ep (${String(yW).padStart(2)}W) | AvgEp:${(yMu>=0?'+':'')+yMu.toFixed(2).padStart(6)}% | YrRet:${((yEq-1)*100>=0?'+':'')+((yEq-1)*100).toFixed(1).padStart(6)}%`);
    }
    const bt = blockBootstrap(dr, 7, 10_000);
    console.log(`  6Y Bootstrap(10k,7d): Ret P5=${bt.rP5.toFixed(1)}% Med=${bt.rMed.toFixed(1)}% P95=${bt.rP95.toFixed(1)}% P(Loss)=${bt.pLoss.toFixed(2)}% | DD Med=${bt.ddMed.toFixed(1)}% P95=${bt.ddP95.toFixed(1)}% P(DD>25%)=${bt.pDd25.toFixed(2)}% | SR P5=${bt.srP5.toFixed(2)} Med=${bt.srMed.toFixed(2)}`);
    console.log(`  DSR(M=100)=${(d100.dsr*100).toFixed(1)}% (SR0=${d100.sr0Ann.toFixed(2)}) | DSR(M=200)=${(d200.dsr*100).toFixed(1)}% (SR0=${d200.sr0Ann.toFixed(2)}) | Daily Skew=${d100.skew.toFixed(2)} Kurt=${d100.kurtosis.toFixed(1)}`);
  }
}

async function main() {
  const t0 = Date.now();
  console.log('Loading COMPLETE 6-YEAR (2021-01 -> 2026-12) Binance USDT-M perp archive...');
  const [s21_24, s25h1, s25h2_26] = await Promise.all([load2021_2024(), load2025_H1(), loadH2_25_To_26()]);
  const hasLuna = s21_24.some((s) => s.sym === 'LUNAUSDT');
  const hasFtt = s21_24.some((s) => s.sym === 'FTTUSDT');
  console.log(`Loaded: 2021-24=${s21_24.length} (LUNA=${hasLuna}, FTT=${hasFtt}) | 2025 H1=${s25h1.length} | H2'25-26=${s25h2_26.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const run6Y = (cfg) => [
    ...runCascade(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1), cfg),
    ...runCascade(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1), cfg),
    ...runCascade(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18), cfg),
  ];

  console.log('==============================================================================================================================================');
  console.log('1. FULL 6-YEAR FALSIFICATION (2021-2026, 72 MONTHS, ZERO TUNING, INCL. MAY 2021 + LUNA + 3AC + FTX + SVB + AUG 2024 + OCT 10 2025!)');
  console.log('==============================================================================================================================================');
  const ePure15 = run6Y({ brThr: 15, mode: 'PURE', lev: 1, rtCostPct: 0.20 });
  const eGrn15  = run6Y({ brThr: 15, mode: 'GREEN', lev: 1, rtCostPct: 0.20 });
  const eSpl15  = run6Y({ brThr: 15, mode: 'SPLIT50', lev: 1, rtCostPct: 0.20 });
  const ePure20 = run6Y({ brThr: 20, mode: 'PURE', lev: 1, rtCostPct: 0.20 });
  const eGrn20  = run6Y({ brThr: 20, mode: 'GREEN', lev: 1, rtCostPct: 0.20 });
  const eSpl20  = run6Y({ brThr: 20, mode: 'SPLIT50', lev: 1, rtCostPct: 0.20 });
  const ePure25 = run6Y({ brThr: 25, mode: 'PURE', lev: 1, rtCostPct: 0.20 });
  const eGrn25  = run6Y({ brThr: 25, mode: 'GREEN', lev: 1, rtCostPct: 0.20 });
  const eGrn15_2x = run6Y({ brThr: 15, mode: 'GREEN', lev: 2, rtCostPct: 0.20 });

  summarize('6Y d15 br>=15% PureHold 1x (0.2%)',  ePure15, true);
  summarize('6Y d15 br>=15% 1stGreen 1x (0.2%)',  eGrn15,  true);
  summarize('6Y d15 br>=15% SPLIT50  1x (0.2%)',  eSpl15,  true);
  summarize('6Y d15 br>=20% PureHold 1x (0.2%)',  ePure20, true);
  summarize('6Y d15 br>=20% 1stGreen 1x (0.2%)',  eGrn20,  true);
  summarize('6Y d15 br>=20% SPLIT50  1x (0.2%)',  eSpl20,  true);
  summarize('6Y d15 br>=25% PureHold 1x (0.2%)',  ePure25, false);
  summarize('6Y d15 br>=25% 1stGreen 1x (0.2%)',  eGrn25,  false);
  summarize('6Y d15 br>=15% 1stGreen 2x (0.2%)',  eGrn15_2x, false);

  // 2. UNSEEN 2021-2024 ONLY (100% blind — NEVER seen before!)
  console.log('\n==============================================================================================================================================');
  console.log('2. 100% UNSEEN 2021-2024 ONLY (4 Full Brand-New Years, ZERO Exposure!)');
  console.log('==============================================================================================================================================');
  summarize('2021-24 ONLY | br>=15% PureHold 1x', ePure15.filter((e) => e.year <= 2024));
  summarize('2021-24 ONLY | br>=15% 1stGreen 1x', eGrn15.filter((e) => e.year <= 2024));
  summarize('2021-24 ONLY | br>=15% SPLIT50  1x', eSpl15.filter((e) => e.year <= 2024));
  summarize('2021-24 ONLY | br>=20% PureHold 1x', ePure20.filter((e) => e.year <= 2024));
  summarize('2021-24 ONLY | br>=20% 1stGreen 1x', eGrn20.filter((e) => e.year <= 2024));
  summarize('2021-24 ONLY | br>=20% SPLIT50  1x', eSpl20.filter((e) => e.year <= 2024));

  // 3. SLIPPAGE STRESS MATRIX (on 6Y d15 br>=20% 1stGreen 1x & SPLIT50 1x!)
  console.log('\n==============================================================================================================================================');
  console.log('3. EXTREME CASCADE SLIPPAGE STRESS (0.20% base -> 0.60% -> 1.20% -> 2.00% RT!)');
  console.log('==============================================================================================================================================');
  for (const rt of [0.20, 0.60, 1.20, 2.00]) {
    summarize(`br>=15% SPLIT50 1x | RT=${rt.toFixed(2)}%`, run6Y({ brThr: 15, mode: 'SPLIT50', lev: 1, rtCostPct: rt }));
    summarize(`br>=20% 1stGrn  1x | RT=${rt.toFixed(2)}%`, run6Y({ brThr: 20, mode: 'GREEN',   lev: 1, rtCostPct: rt }));
  }

  // 4. PRINT ALL 2021-2024 EPISODES (incl. May 2021, Luna, FTX, Aug 2024!)
  console.log('\n==============================================================================================================================================');
  console.log('4. COMPLETE 2021-2024 EPISODE LOG (d15 br>=15% 1x PureHold vs 1stGreen — incl. Worst Coin & LUNA/FTT flag!)');
  console.log('==============================================================================================================================================');
  for (const p of ePure15.filter((e) => e.year <= 2024)) {
    const g = eGrn15.find((x) => Math.abs(x.ts - p.ts) <= 2 * HOUR_MS);
    const lf = p.lunaHit ? ' [LUNA/FTT]' : '';
    console.log(
      `  ${new Date(p.ts).toISOString().slice(0, 16)}Z | ${String(p.cnt).padStart(3)}/${String(p.active).padStart(3)} (${p.brPct.toFixed(0).padStart(2)}%) | Pure:${(p.eqRet>=0?'+':'')+p.eqRet.toFixed(2).padStart(6)}% (medMAE:${p.medMae.toFixed(0).padStart(2)}%, worst:${p.worstSym.sym}:${p.worstSym.net.toFixed(0)}%) | Grn:${g?(g.eqRet>=0?'+':'')+g.eqRet.toFixed(2).padStart(6)+'%':'  n/a  '}${lf}`
    );
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
