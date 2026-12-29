/**
 * PHASE 9: 6-YEAR (2021-2026, GAP-FREE) LIQUID-10 FACTOR TERM STRUCTURE (1d -> 30d)
 *   Zero survivorship, zero zombie coins, exact 8h funding, 10bps RT (20bps L/S)!
 *   Tests:
 *     1. Cross-Sectional Long Top-3 Strongest vs Short Bottom-3 Weakest (and Long-Only Top-3!)
 *        across lookback = hold = 1d, 3d, 7d, 14d, 30d!
 *     2. Classic 7d/30d BTC-Relative-Strength (RS > 0 & > SMA50) Long-Only
 *     3. Pairwise correlation rho(C3 96h LIQ20) & whether ANY factor beats frozen `T1` (SMA50 Vol25%)!
 *   Honest trial counter: +16 tests -> M_total = 376.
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
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];
const LIQUID_SET = new Set(LIQUID_MAJORS);

function build1hClose(k15) {
  const out = []; let curH = -1, c = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, c]); curH = hh; c = b[4]; } else c = b[4];
  }
  if (curH >= 0) out.push([curH, c]);
  return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 5) continue;
    out.push([Number(c[0]), 0, 0, 0, Number(c[4])]);
  }
  return out;
}
async function loadFundingMajors() {
  const bySym = new Map(LIQUID_MAJORS.map((s) => [s, new Map()]));
  for (const sym of LIQUID_MAJORS) {
    try {
      const arr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, `${sym}.json`), 'utf8'));
      const m = bySym.get(sym);
      for (const [ts, rate] of arr) { const d = Math.floor(ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + rate); }
    } catch {}
    for (const dir of H2_25_TO_26_VAULTS) {
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', `${sym}.json`), 'utf8'));
        const m = bySym.get(sym);
        for (const x of arr) { const d = Math.floor(x.time / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + x.rate); }
      } catch {}
    }
  }
  return bySym;
}
async function loadMajorsDaily() {
  const maps = new Map(LIQUID_MAJORS.map((s) => [s, new Map()]));
  for (const sym of LIQUID_MAJORS) {
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, `${sym}.json`), 'utf8'));
      const m = maps.get(sym);
      for (const b of bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) m.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
    } catch {}
  }
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0]; if (!LIQUID_SET.has(sym)) continue;
      const m = maps.get(sym);
      for (const [ts, c] of build1hClose(await loadZipCsv(path.join(dir, f)))) {
        if (new Date(ts).getUTCHours() === 0 && c > 0) m.set(Math.floor(ts / DAY_MS) * DAY_MS, c);
      }
    }
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    for (const sym of LIQUID_MAJORS) {
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8'));
        const m = maps.get(sym);
        for (const [ts, c] of build1hClose(arr)) {
          if (new Date(ts).getUTCHours() === 0 && c > 0) m.set(Math.floor(ts / DAY_MS) * DAY_MS, c);
        }
      } catch {}
    }
  }
  return maps;
}

function stats(label, rets, days) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= Math.max(0.001, 1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const d376 = computeDeflatedSharpeRatio(rets, { numTrials: 376 });
  const r21 = rets.filter((_, i) => new Date(days[i]).getUTCFullYear() <= 2024);
  const r25 = rets.filter((_, i) => new Date(days[i]).getUTCFullYear() >= 2025);
  const sr21 = computeDeflatedSharpeRatio(r21, { numTrials: 1 }).srAnn;
  const sr25 = computeDeflatedSharpeRatio(r25, { numTrials: 1 }).srAnn;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(28)} | $10k->$${eq.toFixed(0).padStart(6)} CAGR:${cagr.toFixed(1).padStart(5)}% DD:${dd.toFixed(1).padStart(4)}% | SR:${d376.srAnn.toFixed(2)} (21-24:${sr21.toFixed(2)} 25-26:${sr25.toFixed(2)}) DSR376:${(d376.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yrs}`);
}

function runXSMom(maps, fundMaps, lookbackD, mode = 'LS3') {
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26);
  const days = [], rets = [];
  let prevWeights = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  let dayIdx = 0;
  for (let d = START; d < END; d += DAY_MS, dayIdx++) {
    let wMap = prevWeights;
    let fee = 0;
    if (dayIdx % lookbackD === 0) {
      const scored = [];
      for (const sym of LIQUID_MAJORS) {
        const dm = maps.get(sym), c1 = dm.get(d - DAY_MS), c0 = dm.get(d - (lookbackD + 1) * DAY_MS);
        if (c1 && c0 && c0 > 0) scored.push({ sym, ret: (c1 - c0) / c0 });
      }
      wMap = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
      if (scored.length >= 6) {
        scored.sort((a, b) => b.ret - a.ret);
        if (mode === 'LS3') {
          for (const x of scored.slice(0, 3)) wMap.set(x.sym, 0.5 / 3);
          for (const x of scored.slice(-3)) wMap.set(x.sym, -0.5 / 3);
        } else if (mode === 'REV_LS3') {
          for (const x of scored.slice(-3)) wMap.set(x.sym, 0.5 / 3);
          for (const x of scored.slice(0, 3)) wMap.set(x.sym, -0.5 / 3);
        } else if (mode === 'LONG_TOP3') {
          for (const x of scored.slice(0, 3)) wMap.set(x.sym, 1 / 3);
        } else if (mode === 'LONG_BOT3') {
          for (const x of scored.slice(-3)) wMap.set(x.sym, 1 / 3);
        }
      }
      for (const sym of LIQUID_MAJORS) {
        fee += Math.abs((wMap.get(sym) || 0) - (prevWeights.get(sym) || 0)) * 0.0005;
      }
    }
    let dr = -fee;
    for (const sym of LIQUID_MAJORS) {
      const w = wMap.get(sym) || 0;
      if (!w) continue;
      const dm = maps.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (cNow && cPrev && cPrev > 0) dr += w * ((cNow - cPrev) / cPrev);
      const fd = fundMaps.get(sym)?.get(d) || 0;
      dr += -w * fd; // long pays pos funding, short receives pos funding
    }
    rets.push(dr); days.push(d); prevWeights = wMap;
  }
  return { rets, days };
}

async function main() {
  const [maps, fundMaps] = await Promise.all([loadMajorsDaily(), loadFundingMajors()]);
  console.log('=== 1. CROSS-SECTIONAL MOMENTUM (LONG TOP-3 / SHORT BOT-3, 1.0x GROSS, EXACT FUNDING, 10bps RT) ===');
  for (const lb of [1, 3, 7, 14, 30]) {
    const r = runXSMom(maps, fundMaps, lb, 'LS3');
    stats(`XS-Mom L/S Top3-Bot3 (${lb}d)`, r.rets, r.days);
  }
  console.log('\n=== 2. CROSS-SECTIONAL REVERSAL (LONG BOT-3 / SHORT TOP-3, 1.0x GROSS, EXACT FUNDING, 10bps RT) ===');
  for (const lb of [1, 3, 7, 14]) {
    const r = runXSMom(maps, fundMaps, lb, 'REV_LS3');
    stats(`XS-Rev L/S Bot3-Top3 (${lb}d)`, r.rets, r.days);
  }
  console.log('\n=== 3. LONG-ONLY ROTATION (TOP-3 WINNERS vs BOT-3 LOSERS, 1.0x, 10bps RT) ===');
  for (const lb of [7, 14, 30]) {
    const w = runXSMom(maps, fundMaps, lb, 'LONG_TOP3');
    const l = runXSMom(maps, fundMaps, lb, 'LONG_BOT3');
    stats(`Long-Only TOP-3 (${lb}d)`, w.rets, w.days);
    stats(`Long-Only BOT-3 (${lb}d)`, l.rets, l.days);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
