/**
 * PHASE 10: 6-YEAR (2021-2026, GAP-FREE) CASH-GATED CTA TREND ENSEMBLE
 *   All 10 Liquid Majors, ZERO leverage (<= 1.0x), 10bps RT, Vol25% target!
 *   Tests textbook non-overfit CTA rules (zero grid mining):
 *     1. SMA(50) [frozen T1]
 *     2. Donchian Turtle 20d entry / 10d exit (Long/Cash)
 *     3. Donchian Turtle 55d entry / 20d exit (Long/Cash)
 *     4. EMA(20) > EMA(50) cross (Long/Cash)
 *     5. 30d ROC > 0 (Long/Cash)
 *     6. Equal-Weight 3-Rule Ensemble: 1/3*(SMA50 + Donchian20/10 + EMA20/50)
 *   And compares `C3 (0.5x) + 0.5x T1` vs `C3 (0.5x) + 0.5x T_ENS` (M_total = 382)!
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

function volScaleWeight(dm, d, targetVolAnn = 0.25) {
  const rs = [];
  for (let k = 1; k <= 20; k++) { const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS); if (a && b) rs.push((a - b) / b); }
  if (rs.length < 12) return 1.0;
  const mu = rs.reduce((x, y) => x + y, 0) / rs.length;
  const sdAnn = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
  return sdAnn > 0.05 ? Math.min(1.0, targetVolAnn / sdAnn) : 1.0;
}

function runCTA(majorsDaily, rule) {
  const START = Date.UTC(2021, 0, 1), END = Date.UTC(2026, 11, 26);
  const days = [], rets = [];
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const state = new Map(LIQUID_MAJORS.map((s) => [s, { don20: 0, don55: 0, ema20: 0, ema50: 0 }]));
  for (let d = START; d < END; d += DAY_MS) {
    let dr = 0; const slot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = majorsDaily.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      const st = state.get(sym);
      // Update EMAs strictly from cPrev (prior close -> ZERO lookahead!)
      if (!st.ema20) { st.ema20 = cPrev; st.ema50 = cPrev; }
      else { st.ema20 += (2 / 21) * (cPrev - st.ema20); st.ema50 += (2 / 51) * (cPrev - st.ema50); }

      const smaSig = (() => {
        let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
        return cnt >= 40 && cPrev > sum / cnt ? 1 : 0;
      })();
      const donSig = (hiN, loN, key) => {
        let hi = -Infinity, lo = Infinity, cnt = 0;
        for (let k = 2; k <= hiN + 1; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { if (ck > hi) hi = ck; cnt++; } }
        for (let k = 2; k <= loN + 1; k++) { const ck = dm.get(d - k * DAY_MS); if (ck && ck < lo) lo = ck; }
        if (cnt < Math.floor(hiN * 0.8)) return 0;
        if (cPrev > hi) st[key] = 1;
        else if (cPrev < lo) st[key] = 0;
        return st[key];
      };
      const emaSig = st.ema20 > st.ema50 ? 1 : 0;
      const roc30Sig = (() => { const c30 = dm.get(d - 31 * DAY_MS); return c30 && cPrev > c30 ? 1 : 0; })();
      const d20 = donSig(20, 10, 'don20');
      const d55 = donSig(55, 20, 'don55');

      let rawSig = 0;
      if (rule === 'SMA50') rawSig = smaSig;
      else if (rule === 'DON20_10') rawSig = d20;
      else if (rule === 'DON55_20') rawSig = d55;
      else if (rule === 'EMA20_50') rawSig = emaSig;
      else if (rule === 'ROC30') rawSig = roc30Sig;
      else if (rule === 'ENSEMBLE3') rawSig = (smaSig + d20 + emaSig) / 3;

      const target = rawSig > 0 ? rawSig * volScaleWeight(dm, d, 0.25) : 0;
      dr -= Math.abs(target - prevPos.get(sym)) * slot * 0.0005;
      dr += target * slot * ((cNow - cPrev) / cPrev);
      prevPos.set(sym, target);
    }
    rets.push(dr); days.push(d);
  }
  return { rets, days };
}

function runC3(s21_24, s25h1, s25h2_26) {
  const runPart = (syms, startMs, endMs) => {
    const eps = []; let lock = -1;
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
        if (r24 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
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
        if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b);
        else if (a !== null) legs.push(0.5 * a);
        else if (b !== null) legs.push(0.5 * b);
      }
      if (!legs.length) continue;
      const w = Math.min(0.50 / legs.length, 0.025);
      eps.push({ ts, eqRet: w * legs.reduce((a, x) => a + x, 0) });
      lock = ts + 96 * HOUR_MS;
    }
    return eps;
  };
  const m = new Map();
  for (const e of [...runPart(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1)), ...runPart(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1)), ...runPart(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18))]) {
    const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100);
  }
  return m;
}

function report(label, rets, days) {
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, maxUw = 0; const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= (1 + rets[i]); if (eq >= pk) { pk = eq; uw = 0; } else { uw++; maxUw = Math.max(maxUw, uw); }
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const d382 = computeDeflatedSharpeRatio(rets, { numTrials: 382 });
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(30)} | $${eq.toFixed(0).padStart(5)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% UW:${String(maxUw).padStart(3)}d | SR:${d382.srAnn.toFixed(2)} DSR382:${(d382.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yrs}`);
}

async function main() {
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, majorsDaily } = await loadAll(fundBySym);
  const c3M = runC3(s21_24, s25h1, s25h2_26);

  console.log('=== 1. STANDALONE CASH-GATED CTA RULES (Liquid-10, Vol25%, <=1.0x, 10bps RT) ===');
  const results = {};
  for (const rule of ['SMA50', 'DON20_10', 'DON55_20', 'EMA20_50', 'ROC30', 'ENSEMBLE3']) {
    results[rule] = runCTA(majorsDaily, rule);
    report(rule, results[rule].rets, results[rule].days);
  }
  console.log('\n=== 2. PAIRED WITH C3 (96h LIQ20 0.5x, <= 1.0x TOTAL GROSS!) ===');
  const days = results.SMA50.days;
  const c3R = days.map((d) => c3M.get(d) || 0);
  for (const rule of ['SMA50', 'DON20_10', 'DON55_20', 'EMA20_50', 'ROC30', 'ENSEMBLE3']) {
    const comb = c3R.map((r, i) => r + 0.5 * results[rule].rets[i]);
    report(`C3(0.5x) + 0.5x ${rule}`, comb, days);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
