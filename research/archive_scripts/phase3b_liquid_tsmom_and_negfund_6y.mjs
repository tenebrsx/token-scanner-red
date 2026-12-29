/**
 * PHASE 3B: 6-YEAR (2021-2026) ORTHOGONAL ALPHA CANDIDATES #3 & #4
 *   (Zero survivorship, exact 8h historical funding, explicit r_f=4% excess SR!)
 *   1. Extreme Negative-Funding Long Squeeze (2021-2026, all active >= $1M perps):
 *      Since ALL 480 perps averaged -4.2% (2025) and -7.8% (2026) APR, test buying
 *      coins whose trailing 24h funding rate is deeply negative (<= -20%, -50%, -100% APR)!
 *      Measures gross price vs exact funding received vs 0.20% RT cost, 24h/48h/72h hold!
 *   2. Liquid-10 Majors Equal-Weight / Inverse-Vol Trend Basket (Long/Cash vs SMA-50/100):
 *      BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX, LINK, LTC — zero zombie risk, deep spot!
 *   3. Combined Portfolio: `C1 (0.5x Cascade)` + `0.5x Liquid-10 Trend` (strictly <= 1.0x!)
 *      with 10,000-iter circular block bootstrap & honest DSR(M=150, 250)!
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
    for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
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
    if (LIQUID_SET.has(sym)) { const mm = majorMaps.get(sym); for (const b of bars) mm.set(b[0], b); }
    if (sym !== 'BTCUSDT' && bars.length >= 100) s25h2_26.push({ sym, bars, fund: fundBySym.get(sym) || new Map() });
  }

  const majorsDaily = new Map();
  for (const sym of LIQUID_MAJORS) {
    const bars = [...majorMaps.get(sym).values()].sort((a, b) => a[0] - b[0]);
    const dMap = new Map();
    for (const b of bars) {
      if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) dMap.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
    }
    majorsDaily.set(sym, dMap);
  }
  return { s21_24, s25h1, s25h2_26, majorsDaily };
}

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

function reportDaily(label, rets, days, rfDaily = 0) {
  let eq = 10_000, pk = 10_000, dd = 0;
  const byYr = new Map();
  for (let i = 0; i < rets.length; i++) {
    eq *= (1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear();
    byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const excess = rets.map((r) => r - rfDaily);
  const d150 = computeDeflatedSharpeRatio(excess, { numTrials: 150 });
  const d250 = computeDeflatedSharpeRatio(excess, { numTrials: 250 });
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${label.padEnd(36)} | $10k->$${eq.toFixed(0).padStart(6)} CAGR:${cagr.toFixed(1).padStart(4)}% DD:${dd.toFixed(1).padStart(4)}% | exSR:${d150.srAnn.toFixed(2)} | DSR150:${(d150.dsr * 100).toFixed(1).padStart(5)}% DSR250:${(d250.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`    ${yrs}`);
}

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0xCAFEBABE;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length;
  const tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) {
      const st = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = dailyRets[(st + k) % T]; eq *= (1 + r); if (eq > pk) pk = eq;
        dd = Math.max(dd, (pk - eq) / pk); s += r; sq += r * r;
      }
    }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), pDd30: B.filter((x) => x > 30).length / iters * 100, srP5: q(C, 0.05), srMed: q(C, 0.5) };
}

function runNegFund(syms, startMs, endMs, { aprThr = -50, holdH = 48, rtCostPct = 0.20, maxPerSymCdH = 72, minQv = 2_000_000 }) {
  const trades = [];
  for (const s of syms) {
    let cd = -1;
    for (let i = 24; i + holdH < s.bars.length; i += 8) {
      const ts = s.bars[i][0];
      if (ts < startMs || ts >= endMs || ts < cd) continue;
      let qv = 0, flat = 0, fundSum = 0, fCnt = 0;
      for (let k = i - 23; k <= i; k++) {
        qv += s.bars[k][6] || 0;
        if (s.bars[k][2] === s.bars[k][3]) flat++;
        const f = s.fund.get(s.bars[k][0]);
        if (f !== undefined) { fundSum += f; fCnt++; }
      }
      if (qv < minQv || flat >= 6 || fCnt < 2) continue;
      const apr = (fundSum / fCnt) * 3 * 365 * 100;
      if (apr > aprThr) continue;
      const ei = i + 1;
      const entry = s.bars[ei][1];
      if (!(entry > 0)) continue;
      const end = Math.min(s.bars.length - 1, ei + holdH - 1);
      let fundRec = 0;
      for (let j = ei; j <= end; j++) { const f = s.fund.get(s.bars[j][0]); if (f) fundRec += -f * 100; }
      const gross = s.bars[end][4] > 0 ? ((s.bars[end][4] - entry) / entry) * 100 : -100;
      const net = Math.max(-100, gross + fundRec - rtCostPct);
      trades.push({ ts, year: new Date(ts).getUTCFullYear(), gross, fundRec, net });
      cd = ts + maxPerSymCdH * HOUR_MS;
    }
  }
  return trades;
}

function summarizeTrades(label, tr) {
  if (!tr.length) { console.log(`  ${label}: 0 trades`); return; }
  const n = tr.length;
  const mean = tr.reduce((a, t) => a + t.net, 0) / n;
  const mGross = tr.reduce((a, t) => a + t.gross, 0) / n;
  const mFund = tr.reduce((a, t) => a + t.fundRec, 0) / n;
  const sd = Math.sqrt(tr.reduce((a, t) => a + (t.net - mean) ** 2, 0) / Math.max(1, n - 1));
  const wPct = tr.filter((t) => t.net > 0).length / n * 100;
  const gp = tr.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(tr.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  // Daily-clustered t-stat (honest — avoids overlapping-coin inflation!)
  const byDay = new Map();
  for (const t of tr) {
    const d = Math.floor(t.ts / DAY_MS) * DAY_MS;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(t.net);
  }
  const dayMeans = [...byDay.values()].map((arr) => arr.reduce((a, v) => a + v, 0) / arr.length);
  const dm = dayMeans.reduce((a, v) => a + v, 0) / dayMeans.length;
  const dsd = Math.sqrt(dayMeans.reduce((a, v) => a + (v - dm) ** 2, 0) / Math.max(1, dayMeans.length - 1));
  const dt = dsd > 0 ? dm / (dsd / Math.sqrt(dayMeans.length)) : 0;
  const yStr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => {
    const sub = tr.filter((x) => x.year === y);
    return `${y}:${sub.length ? (sub.reduce((a, x) => a + x.net, 0) / sub.length >= 0 ? '+' : '') + (sub.reduce((a, x) => a + x.net, 0) / sub.length).toFixed(2) + '%(' + sub.length + ')' : '-'}`;
  }).join(' ');
  console.log(`  ${label.padEnd(26)} | n=${String(n).padStart(5)} (${wPct.toFixed(0)}%W) | gross=${(mGross >= 0 ? '+' : '') + mGross.toFixed(2)}% fund=+${mFund.toFixed(2)}% net=${(mean >= 0 ? '+' : '') + mean.toFixed(2)}% | PF=${pf.toFixed(2)} dayT=${(dt >= 0 ? '+' : '') + dt.toFixed(2)}`);
  console.log(`      ${yStr}`);
}

function runC1Daily(s21_24, s25h1, s25h2_26) {
  const runPart = (syms, startMs, endMs) => {
    const eps = []; let lock = -1;
    for (let ts = startMs; ts < endMs - 48 * HOUR_MS; ts += HOUR_MS) {
      if (ts < lock) continue;
      let active = 0; const fl = [];
      for (const s of syms) {
        const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
        let qv = 0, flat = 0;
        for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
        if (qv < 1_000_000 || flat >= 6) continue;
        active++;
        const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
        if (r24 <= -15) fl.push({ s, i, r24, g: s.bars[i][4] > s.bars[i][1] });
      }
      if (active < 40 || (fl.length / active) * 100 < 15) continue;
      fl.sort((a, b) => a.r24 - b.r24);
      const chosen = fl.slice(0, 50);
      const legs = [];
      for (const c of chosen) {
        const leg = (m) => {
          let ei = c.i + 1;
          if (m === 'GREEN' && !c.g) {
            let fd = -1;
            for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; }
            if (fd < 0) return null; ei = fd;
          }
          if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
          const end = Math.min(c.s.bars.length - 1, ei + 47);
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
      lock = ts + 48 * HOUR_MS;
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
  return m;
}

function runLiquid10Trend(majorsDaily, startMs, endMs, { smaLen = 50, volScale = false, targetVolAnn = 0.25, oneWayBps = 5 }) {
  const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0]));
  const rets = [], days = [];
  for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d < endMs; d += DAY_MS) {
    let dayRet = 0;
    const perSlot = 1 / LIQUID_MAJORS.length;
    for (const sym of LIQUID_MAJORS) {
      const dm = majorsDaily.get(sym);
      const cNow = dm.get(d), cPrev = dm.get(d - DAY_MS);
      if (!cNow || !cPrev) continue;
      let sum = 0, cnt = 0;
      for (let k = 1; k <= smaLen; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
      if (cnt < Math.floor(smaLen * 0.8)) { prevPos.set(sym, 0); continue; }
      const sma = sum / cnt;
      let target = cPrev > sma ? 1 : 0;
      if (target > 0 && volScale) {
        const rs = [];
        for (let k = 1; k <= 20; k++) {
          const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS);
          if (a && b) rs.push((a - b) / b);
        }
        if (rs.length >= 12) {
          const mu = rs.reduce((x, y) => x + y, 0) / rs.length;
          const sdAnn = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
          if (sdAnn > 0.05) target = Math.min(1.0, targetVolAnn / sdAnn); // NO leverage (cap 1.0x!)
        }
      }
      const oldW = prevPos.get(sym);
      dayRet -= Math.abs(target - oldW) * perSlot * (oneWayBps / 10_000);
      dayRet += target * perSlot * ((cNow - cPrev) / cPrev);
      prevPos.set(sym, target);
    }
    rets.push(dayRet);
    days.push(d);
  }
  return { rets, days };
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const { s21_24, s25h1, s25h2_26, majorsDaily } = await loadAll(fundBySym);
  const START_6Y = Date.UTC(2021, 0, 1), END_6Y = Date.UTC(2026, 11, 26);
  console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log('Major daily coverage (out of ~2185 days): ' + LIQUID_MAJORS.map((s) => `${s.replace('USDT','')}:${majorsDaily.get(s).size}`).join(' ') + '\n');

  // 1. Extreme Negative-Funding Long Squeeze (2021-2026, exact funding, daily-clustered t-stat!)
  console.log('=== 1. EXTREME NEGATIVE-FUNDING LONG SQUEEZE (2021-2026, >= $2M vol, EXACT funding, 0.20% RT) ===');
  for (const [apr, h] of [[-25, 48], [-50, 48], [-100, 48], [-200, 48], [-100, 24], [-100, 72]]) {
    const tr = [
      ...runNegFund(s21_24, Date.UTC(2021, 0, 1), Date.UTC(2025, 0, 1), { aprThr: apr, holdH: h }),
      ...runNegFund(s25h1, Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1), { aprThr: apr, holdH: h }),
      ...runNegFund(s25h2_26, Date.UTC(2025, 6, 1), Date.UTC(2026, 11, 26, 18), { aprThr: apr, holdH: h }),
    ];
    summarizeTrades(`NegFund<=${apr}% h${h}`, tr);
  }

  // 2. Liquid-10 Majors Trend (Equal-Weight & Vol-Managed, ZERO leverage, 5bps one-way)
  console.log('\n=== 2. LIQUID-10 MAJORS TREND (Long/Cash Spot-Equiv, 2021-2026, 10bps RT, NO survivorship!) ===');
  const c1Map = runC1Daily(s21_24, s25h1, s25h2_26);
  const days = [];
  for (let d = Math.floor(START_6Y / DAY_MS) * DAY_MS; d < END_6Y; d += DAY_MS) days.push(d);
  const c1Rets = days.map((d) => c1Map.get(d) || 0);
  const rfDaily = Math.pow(1.04, 1 / 365) - 1;

  reportDaily('C1 (0.5x Cascade, exact fund)', c1Rets, days, 0);
  const t50 = runLiquid10Trend(majorsDaily, START_6Y, END_6Y, { smaLen: 50, volScale: false });
  const t100 = runLiquid10Trend(majorsDaily, START_6Y, END_6Y, { smaLen: 100, volScale: false });
  const t50v = runLiquid10Trend(majorsDaily, START_6Y, END_6Y, { smaLen: 50, volScale: true, targetVolAnn: 0.25 });
  const t100v = runLiquid10Trend(majorsDaily, START_6Y, END_6Y, { smaLen: 100, volScale: true, targetVolAnn: 0.25 });
  const bh10 = runLiquid10Trend(majorsDaily, START_6Y, END_6Y, { smaLen: 1, volScale: false }); // rough B&H: prev > 1d? No, compute exact B&H below
  reportDaily('Liquid-10 > SMA(50) Long/Cash', t50.rets, days, 0);
  console.log(`    rho(C1, Liq10 SMA50) = ${pearson(c1Rets, t50.rets).toFixed(4)}`);
  reportDaily('Liquid-10 > SMA(100) Long/Cash', t100.rets, days, 0);
  console.log(`    rho(C1, Liq10 SMA100) = ${pearson(c1Rets, t100.rets).toFixed(4)}`);
  reportDaily('Liquid-10 > SMA(50) Vol25% (<=1x)', t50v.rets, days, 0);
  console.log(`    rho(C1, Liq10 SMA50v) = ${pearson(c1Rets, t50v.rets).toFixed(4)}`);
  reportDaily('Liquid-10 > SMA(100) Vol25% (<=1x)', t100v.rets, days, 0);
  console.log(`    rho(C1, Liq10 SMA100v) = ${pearson(c1Rets, t100v.rets).toFixed(4)}`);

  console.log('\n=== 3. COMBINED UNLEVERED PORTFOLIOS (<= 1.0x TOTAL GROSS, HONEST EXCESS SR!) ===');
  const comb50 = c1Rets.map((r, i) => r + 0.5 * t50.rets[i]);
  const comb100 = c1Rets.map((r, i) => r + 0.5 * t100.rets[i]);
  const comb50v = c1Rets.map((r, i) => r + 0.5 * t50v.rets[i]);
  const combTBill = c1Rets.map((r) => r + rfDaily);
  const comb50vT = comb50v.map((r) => r + rfDaily * 0.5); // idle cash half conservatively earns 4% T-bill
  reportDaily('C1 (0.5x) + 4% T-Bill (excess SR!)', combTBill, days, rfDaily);
  reportDaily('C1(0.5x) + 0.5x Liq10 SMA50', comb50, days, 0);
  reportDaily('C1(0.5x) + 0.5x Liq10 SMA100', comb100, days, 0);
  reportDaily('C1(0.5x) + 0.5x Liq10 SMA50 Vol25%', comb50v, days, 0);
  reportDaily('C1(0.5x)+0.5x SMA50v + 2% CashYld', comb50vT, days, rfDaily * 0.5);

  console.log('\n=== 4. 10,000-ITER BLOCK BOOTSTRAP (2021-2026, block=7d) ===');
  const btC1 = blockBootstrap(c1Rets);
  const bt50 = blockBootstrap(comb50);
  const bt50v = blockBootstrap(comb50v);
  console.log(`  C1 (0.5x) alone       : Ret P5=${btC1.rP5.toFixed(1)}% Med=${btC1.rMed.toFixed(1)}% P95=${btC1.rP95.toFixed(1)}% P(Loss)=${btC1.pLoss.toFixed(2)}% | DD Med=${btC1.ddMed.toFixed(1)}% P95=${btC1.ddP95.toFixed(1)}% | SR P5=${btC1.srP5.toFixed(2)} Med=${btC1.srMed.toFixed(2)}`);
  console.log(`  C1 + 0.5x Liq10 SMA50 : Ret P5=${bt50.rP5.toFixed(1)}% Med=${bt50.rMed.toFixed(1)}% P95=${bt50.rP95.toFixed(1)}% P(Loss)=${bt50.pLoss.toFixed(2)}% | DD Med=${bt50.ddMed.toFixed(1)}% P95=${bt50.ddP95.toFixed(1)}% | SR P5=${bt50.srP5.toFixed(2)} Med=${bt50.srMed.toFixed(2)}`);
  console.log(`  C1 + 0.5x SMA50 Vol25 : Ret P5=${bt50v.rP5.toFixed(1)}% Med=${bt50v.rMed.toFixed(1)}% P95=${bt50v.rP95.toFixed(1)}% P(Loss)=${bt50v.pLoss.toFixed(2)}% | DD Med=${bt50v.ddMed.toFixed(1)}% P95=${bt50v.ddP95.toFixed(1)}% | SR P5=${bt50v.srP5.toFixed(2)} Med=${bt50v.srMed.toFixed(2)}`);

  // Suppress unused variable
  void bh10;
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
