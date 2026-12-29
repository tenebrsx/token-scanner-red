/**
 * PHASE 5A: LIQUID-10 TREND PLATEAU CHECK (2021-2026, GAP-FREE ALL 10 MAJORS, 10bps RT)
 *   Verifies whether SMA(50) / Vol25% is a broad flat plateau or a lucky spike
 *   BEFORE freezing and deploying `shadowWalletTrend.js` (Wallet T1)!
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

function build1hFrom15m(k15) {
  const out = []; let curH = -1, c = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, c]); curH = hh; c = b[4]; }
    else c = b[4];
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
      for (const [ts, c] of build1hFrom15m(await loadZipCsv(path.join(dir, f)))) {
        if (new Date(ts).getUTCHours() === 0 && c > 0) m.set(Math.floor(ts / DAY_MS) * DAY_MS, c);
      }
    }
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    for (const sym of LIQUID_MAJORS) {
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8'));
        const m = maps.get(sym);
        for (const [ts, c] of build1hFrom15m(arr)) {
          if (new Date(ts).getUTCHours() === 0 && c > 0) m.set(Math.floor(ts / DAY_MS) * DAY_MS, c);
        }
      } catch {}
    }
  }
  return maps;
}

function evalTrend(maps, smaLen, targetVolAnn) {
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26);
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const rets = []; let eq = 10_000, pk = 10_000, dd = 0, expSum = 0;
  for (let d = START; d < END; d += DAY_MS) {
    let dr = 0, dayExp = 0; const slot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = maps.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      let sum = 0, cnt = 0;
      for (let k = 1; k <= smaLen; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
      if (cnt < Math.floor(smaLen * 0.8)) { prevPos.set(sym, 0); continue; }
      let target = cPrev > sum / cnt ? 1 : 0;
      if (target > 0 && targetVolAnn !== null) {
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
      dayExp += target * slot;
    }
    rets.push(dr); eq *= (1 + dr); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    expSum += dayExp;
  }
  const sr = computeDeflatedSharpeRatio(rets, { numTrials: 1 }).srAnn;
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  return { cagr, dd, sr, eq, expPct: (expSum / rets.length) * 100 };
}

async function main() {
  const maps = await loadMajorsDaily();
  const smas = [30, 40, 50, 60, 75, 100];
  const vols = [0.20, 0.25, 0.30, 0.40, null];
  console.log('=== LIQUID-10 TREND PLATEAU MATRIX (2021-2026, Gap-Free, 10bps RT, <=1.0x) ===');
  console.log('  Cell: SR / CAGR% / DD%');
  console.log('  SMA \\ Vol | ' + vols.map((v) => String(v === null ? 'UNSCALED' : `Vol ${(v * 100).toFixed(0)}%`).padEnd(18)).join('| '));
  let pos = 0, sr07 = 0, total = 0;
  for (const s of smas) {
    const cells = [];
    for (const v of vols) {
      const r = evalTrend(maps, s, v);
      total++; if (r.sr > 0.5) pos++; if (r.sr >= 0.70) sr07++;
      cells.push(`${r.sr.toFixed(2)}/${r.cagr.toFixed(1).padStart(4)}%/${r.dd.toFixed(0).padStart(2)}%`.padEnd(18));
    }
    console.log(`  SMA(${String(s).padStart(3)})  | ` + cells.join('| '));
  }
  console.log(`  Plateau Robustness: ${pos}/${total} SR>0.50 | ${sr07}/${total} SR>=0.70`);
  // Check exact exposure of SMA(50) Vol25%
  const r50 = evalTrend(maps, 50, 0.25);
  console.log(`  SMA(50) Vol25% avg invested exposure = ${r50.expPct.toFixed(1)}% (idle cash ~${(100 - r50.expPct).toFixed(1)}%)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
