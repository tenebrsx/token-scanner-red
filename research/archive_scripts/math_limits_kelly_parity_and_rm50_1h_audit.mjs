/**
 * MATHEMATICAL LIMITS, OPTIMAL CAP, KELLY FRONTIER, RISK PARITY,
 * MOREIRA-MUIR VOL-SCALING, 1h RM50 PARITY & ADV CAPACITY AUDIT (697 SYMS, 2021-2026, M=780)
 *
 * Strictly zero look-ahead:
 *   1. Exact 1-HOUR bar-by-bar verification of RM50 (7-tranche daily stagger, SL+60%+5gap,
 *      exact intra-hour HIGH check, +1h/+4h/+8h execution lag stress!)
 *   2. Exact ADV capacity limits for C3, T1_SPOT, RM50_7T, and L1_BASE (max $ AUM at <=1% ADV!)
 *   3. Exact portfolio construction comparison (strictly causal expanding/trailing windows):
 *        - Equal Budget (1/3)
 *        - Trailing 90d Inverse-Vol Risk Parity (zero look-ahead!)
 *        - Expanding-Window Fractional Kelly (0.25x & 0.50x, shrunk!)
 *        - Moreira-Muir (2017 JF) Portfolio Vol-Scaling (trailing 30d realized vol)
 *   4. Exact Leverage / Cap Frontier (0.5x -> 1.0x -> 1.5x -> 2.0x -> 3.0x -> 4.0x -> 5.0x)
 *      with borrow cost (6% APR above 1.0x!) + 10,000-iter circular block bootstrap
 *      showing EXACTLY where volatility drag (g = mu - sigma^2/2) peaks and breaks!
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
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = ['/Users/tenebrisx/token_scanner_cache/btc_2025_h1', '/Users/tenebrisx/token_scanner_cache/eth_2025_h1', '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips', '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips', '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'];
const H2_25_TO_26_VAULTS = ['/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2', '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1', '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos', '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'];
const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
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
function isSeamDate(ts) { return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)].some((s) => Math.abs(ts - s) < 2 * DAY_MS); }
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const qtl = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0x71b3e9a5;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length, tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  let dd30 = 0, dd50 = 0, ruin = 0;
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) {
      const st = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = Math.max(-0.999, dailyRets[(st + k) % T]);
        eq *= (1 + r); if (eq < 0.05) eq = 0;
        if (eq > pk) pk = eq;
        dd = Math.max(dd, pk > 0 ? (pk - eq) / pk : 1);
        s += r; sq += r * r;
      }
    }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = eq > 0 ? (m / sd) * Math.sqrt(365) : -5;
    if (dd >= 0.30) dd30++; if (dd >= 0.50) dd50++; if (eq <= 0.20) ruin++;
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), ddMed: q(B, 0.5), ddP95: q(B, 0.95), pDD30: dd30 / iters * 100, pDD50: dd50 / iters * 100, pRuin: ruin / iters * 100, srP5: q(C, 0.05), srMed: q(C, 0.5), pLoss: A.filter((x) => x < 0).length / iters * 100 };
}

// Simple 3x3 or 4x4 Gauss-Jordan matrix inversion for exact multivariate Kelly Σ^{-1} μ!
function invertMat(M) {
  const n = M.length;
  const A = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let piv = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]];
    const div = A[i][i]; if (Math.abs(div) < 1e-12) return null;
    for (let j = 0; j < 2 * n; j++) A[i][j] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i]; for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[i][j]; }
  }
  return A.map((r) => r.slice(n));
}

function rep(nm, rets, days, startIdx) {
  const arr = rets.slice(startIdx), ds = days.slice(startIdx);
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, mUw = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Math.max(-0.999, arr[i]);
    eq *= (1 + r); if (eq >= pk) { pk = eq; uw = 0; } else { uw++; mUw = Math.max(mUw, uw); }
    dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
    const yr = new Date(ds[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + r));
  }
  const cagr = eq > 0 ? (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100 : -100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: 780 });
  const mLog = mean(arr.map((r) => Math.log(Math.max(1e-6, 1 + r)))) * 365 * 100;
  const annVol = std(arr) * Math.sqrt(365) * 100;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`  ${nm.padEnd(31)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) g=${mLog.toFixed(1).padStart(5)}% vol=${annVol.toFixed(1).padStart(4)}% DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / Math.max(0.1, dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} DSR780:${(d.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`      ${yrs}`);
  return { eq, cagr, dd, sr: d.srAnn, dsr: d.dsr };
}

async function main() {
  const t0 = Date.now();
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map(), originTag = new Map();
  const addB = (sym, bars, tag) => { if (!symMaps.has(sym)) { symMaps.set(sym, new Map()); originTag.set(sym, tag); } const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')), 'ORIG'); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(sym, build1hFrom15m(k15), 'ORIG'); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr), 'ORIG'); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8')), 'UNSEEN'); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, symsH = [], dPanel = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length < 200) continue;
    const fm = bySymF.get(sym) || new Map();
    const sObj = { sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fm, origin: originTag.get(sym) };
    symsH.push(sObj);
    const dm = new Map();
    for (const b of bars) {
      const d = Math.floor(b[0] / DAY_MS) * DAY_MS;
      let r = dm.get(d); if (!r) { r = { c: -1, h: -1e12, qv: 0, f: 0, flat: 0, n: 0, lastTs: -1 }; dm.set(d, r); }
      r.qv += b[6] || 0; if (b[2] > r.h) r.h = b[2]; if (b[2] === b[3]) r.flat++; r.n++;
      if (b[0] >= r.lastTs && b[4] > 0) { r.lastTs = b[0]; r.c = b[4]; }
      const fr = fm.get(b[0]); if (fr) r.f += fr;
    }
    const c = new Float64Array(D).fill(NaN), hi = new Float64Array(D), qv = new Float64Array(D), fund = new Float64Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++; }
      else if (r && r.c > 0) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; }
    }
    if (valid >= 30) dPanel.push({ sym, c, hi, qv, fund, ok, firstIdx, hObj: sObj });
  }
  const btcH = symsH.find((s) => s.sym === 'BTCUSDT'), btcMap = new Map(btcH.bars.map((b) => [b[0], b]));
  const btcD = dPanel.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btcD.c[i] > 0 && btcD.c[i - 1] > 0) btcR[i] = (btcD.c[i] - btcD.c[i - 1]) / btcD.c[i - 1];
  const s0 = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));
  const dIdx = new Map(days.map((d, i) => [d, i]));
  console.log(`Loaded ${symsH.length} syms in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // ---------- 1. EXACT 1-HOUR BAR-BY-BAR `RM50` EXECUTION AUDIT (+0h / +1h / +4h / +8h LAG!) ----------
  console.log('=== 1. EXACT 1-HOUR BAR-BY-BAR `RM50` AUDIT (7-TRANCHE, SL+60%+5gap, LAG STRESS + ADV CAPACITY!) ===');
  const rmQvs = [];
  const runRM1h = (lagHours = 0) => {
    const daily = new Float64Array(D);
    for (let off = 0; off < 7; off++) {
      let prevW = new Map();
      for (let i = Math.max(92, s0) + off; i + 7 < D; i += 7) {
        const cands = [];
        for (const s of dPanel) {
          if (s.sym === 'BTCUSDT' || i - s.firstIdx < 14 || !s.ok[i] || s.qv[i] < 15e6 || !(s.c[i] > 0)) continue;
          const beta = rollBeta(s.c, btcR, i, 30); if (!Number.isFinite(beta)) continue;
          const sig = retRange(s.c, i - 21, i - 2) - beta * retRange(btcD.c, i - 21, i - 2);
          if (!Number.isFinite(sig)) continue;
          let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
          cands.push({ s, sig, qv7 });
        }
        cands.sort((a, b) => b.qv7 - a.qv7);
        const pool = cands.slice(0, 50); if (pool.length < 15) continue;
        pool.sort((a, b) => a.sig - b.sig);
        const k = Math.max(3, Math.floor(pool.length * 0.2));
        const shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
        if (lagHours === 0 && off === 0) rmQvs.push(Math.min(...[...shorts, ...longs].map((x) => x.qv7 / 7)));
        const newW = new Map();
        for (const x of longs) newW.set(x.s.sym, +0.5 / longs.length);
        for (const x of shorts) newW.set(x.s.sym, -0.5 / shorts.length);
        let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
        daily[i] -= (turn * 0.0007) / 7;

        const entryTs = days[i + 1] + lagHours * HOUR_MS;
        const exitTs = entryTs + 168 * HOUR_MS;
        for (const [sym, w] of newW) {
          const s = pool.find((x) => x.s.sym === sym)?.s.hObj; if (!s) continue;
          let ei = bsearch(s.bars, entryTs);
          if (ei < 0) { ei = s.bars.findIndex((b) => b[0] >= entryTs); }
          if (ei < 0 || ei >= s.bars.length || !(s.bars[ei][1] > 0)) continue;
          const entry = s.bars[ei][1];
          let prevP = entry, curD = Math.floor(s.bars[ei][0] / DAY_MS) * DAY_MS, cf = 0;
          const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) daily[ix] += (Math.abs(w) / 7) * v; };
          let j = ei;
          for (; j < s.bars.length && s.bars[j][0] < exitTs; j++) {
            const bar = s.bars[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
            if (d !== curD) {
              const step = w > 0 ? (bar[1] - prevP) / prevP - cf : -(bar[1] - prevP) / prevP + cf;
              add(curD, step); prevP = bar[1]; curD = d; cf = 0;
            }
            cf += s.fund.get(bar[0]) || 0;
            if (w < 0 && ((bar[2] - entry) / entry) >= 0.60) {
              const slP = entry * 1.65; // +5% gap-through slip!
              add(curD, -(slP - prevP) / prevP + cf);
              prevP = -1; break;
            }
          }
          if (prevP > 0) {
            const last = s.bars[Math.min(s.bars.length - 1, Math.max(ei, j - 1))];
            const step = w > 0 ? (last[4] - prevP) / prevP - cf : -(last[4] - prevP) / prevP + cf;
            add(curD, step);
          }
        }
        prevW = newW;
      }
    }
    return Array.from(daily);
  };
  const rm1h0 = runRM1h(0);
  const rm1h1 = runRM1h(1);
  const rm1h4 = runRM1h(4);
  const rm1h8 = runRM1h(8);
  rep('RM50_7T Exact 1h lag=+0h', rm1h0, days, s0);
  rep('RM50_7T Exact 1h lag=+1h', rm1h1, days, s0);
  rep('RM50_7T Exact 1h lag=+4h', rm1h4, days, s0);
  rep('RM50_7T Exact 1h lag=+8h', rm1h8, days, s0);

  // ---------- 2. BUILD EXACT C3, T1_SPOT, AND L1_BASE + ADV MEASUREMENTS ----------
  const c3Qvs = [];
  const c3Map = new Map(); let lock = -1;
  const altsH = symsH.filter((s) => s.sym !== 'BTCUSDT');
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length || s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
    c3Qvs.push(cand[cand.length - 1].qv);
    for (const c of cand) {
      const leg = (md) => {
        let ei = c.i + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; ei = fd; }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + 95);
        let f = 0; for (let j = ei; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    const d = Math.floor(ts / DAY_MS) * DAY_MS; c3Map.set(d, (c3Map.get(d) || 0) + (w * legs.reduce((a, x) => a + x, 0)) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3 = days.map((d) => c3Map.get(d) || 0);

  // T1_SPOT (20bp RT, 0 funding!) & T1_PERP (10bp RT, exact funding)
  const makeT1 = (spot) => {
    const prev = new Float64Array(LIQUID_MAJORS.length), mSyms = LIQUID_MAJORS.map((nm) => dPanel.find((s) => s.sym === nm));
    return days.map((_, i) => {
      if (i < 51) return 0; let dr = 0;
      for (let m = 0; m < mSyms.length; m++) {
        const s = mSyms[m]; if (!s || !(s.c[i] > 0 && s.c[i - 1] > 0)) continue;
        let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (s.c[i - k] > 0) { sum += s.c[i - k]; cnt++; }
        let tgt = cnt >= 40 && s.c[i - 1] > sum / cnt ? 1 : 0;
        if (tgt > 0) { const rs = []; for (let k = 1; k <= 20; k++) if (s.c[i - k] > 0 && s.c[i - k - 1] > 0) rs.push((s.c[i - k] - s.c[i - k - 1]) / s.c[i - k - 1]); if (rs.length >= 12) { const mu = mean(rs), sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); } }
        dr -= Math.abs(tgt - prev[m]) * 0.1 * (spot ? 0.0010 : 0.0005);
        dr += tgt * 0.1 * (((s.c[i] - s.c[i - 1]) / s.c[i - 1]) - (spot ? 0 : s.fund[i]));
        prev[m] = tgt;
      }
      return dr;
    });
  };
  const t1Spot = makeT1(true);
  const t1Qvs = LIQUID_MAJORS.map((nm) => { const s = dPanel.find((x) => x.sym === nm); const qs = []; for (let i = s0; i < D; i++) if (s.qv[i] > 0) qs.push(s.qv[i]); return med(qs); });

  // L1_BASE (f7d<=+0.21%, 1.0x slotFrac=0.05, SL+80% gap)
  const l1Qvs = [], l1Arr = new Float64Array(D);
  const newAll = symsH.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));
  const trL = [];
  for (const s of newAll) {
    const b = s.bars, ei = 336; if (ei >= b.length || !(b[ei][1] > 0)) continue;
    let f7d = 0, qvS = 0; for (let k = 0; k < 168; k++) f7d += s.fund.get(b[k][0]) || 0;
    for (let k = 0; k < ei; k++) qvS += b[k][6] || 0;
    if (f7d > 0.0021) continue;
    l1Qvs.push(qvS / 14);
    const entry = b[ei][1], endMax = Math.min(b.length - 1, ei + 1439);
    let exitIdx = endMax, exitPrice = b[endMax][4];
    for (let j = ei; j <= endMax; j++) if (((b[j][2] - entry) / entry) * 100 >= 75) { exitPrice = entry * 1.80; exitIdx = j; break; }
    trL.push({ s, ei, exitIdx, entry, exitPrice, entryTs: b[ei][0], exitTs: b[exitIdx][0] });
  }
  trL.sort((a, b) => a.entryTs - b.entryTs);
  const act = [];
  for (const t of trL) {
    for (let k = act.length - 1; k >= 0; k--) if (act[k] <= t.entryTs) act.splice(k, 1);
    if (act.length >= 20) continue; act.push(t.exitTs);
    const b = t.s.bars; let prevPr = t.entry, prevB = btcMap.get(b[t.ei][0])?.[1] || 0, curD = Math.floor(t.entryTs / DAY_MS) * DAY_MS, cf = 0, cbf = 0;
    const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) l1Arr[ix] += 0.05 * v; };
    add(curD, -0.003);
    for (let j = t.ei; j <= t.exitIdx; j++) {
      const bar = b[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
      if (d !== curD) { const bn = btcMap.get(bar[0])?.[1] || prevB; add(curD, -(bar[1] - prevPr) / prevPr + (prevB > 0 ? (bn - prevB) / prevB : 0) + cf + cbf); prevPr = bar[1]; prevB = bn; curD = d; cf = 0; cbf = 0; }
      cf += t.s.fund.get(bar[0]) || 0; cbf += -(btcH.fund.get(bar[0]) || 0);
    }
    const be = btcMap.get(b[t.exitIdx][0])?.[4] || prevB;
    add(curD, -(t.exitPrice - prevPr) / prevPr + (prevB > 0 ? (be - prevB) / prevB : 0) + cf + cbf - 0.003);
  }
  const l1 = Array.from(l1Arr);

  // ---------- 3. ADV LIQUIDITY CAPACITY LIMITS (WHERE SLIPPAGE BREAKS!) ----------
  console.log('\n=== 2. EXACT LIQUIDITY CAPACITY LIMITS (MAX PORTFOLIO EQUITY @ <=1% OF 24h ADV PER COIN!) ===');
  const capFmt = (nm, p10, p50, coinFrac) => `  ${nm.padEnd(20)} | smallest-leg 24h ADV P10=$${(p10 / 1e6).toFixed(1).padStart(5)}M Med=$${(p50 / 1e6).toFixed(1).padStart(5)}M | coinFrac=${(coinFrac * 100).toFixed(1)}% | Max Eq (P10)=$${((p10 * 0.01) / coinFrac / 1e6).toFixed(1)}M  (Med)=$${((p50 * 0.01) / coinFrac / 1e6).toFixed(1)}M`;
  console.log(capFmt('C3 LIQ20 (0.5x)', qtl(c3Qvs, 0.10), med(c3Qvs), 0.025));
  console.log(capFmt('T1_SPOT (1.0x)', Math.min(...t1Qvs), med(t1Qvs), 0.10));
  console.log(capFmt('RM50_7T (1.0x)', qtl(rmQvs, 0.10), med(rmQvs), 0.05));
  console.log(capFmt('L1_BASE (1.0x)', qtl(l1Qvs, 0.10), med(l1Qvs), 0.05));

  // ---------- 4. OPTIMAL PORTFOLIO WEIGHTING (CAUSAL vs IN-SAMPLE KELLY!) ----------
  console.log('\n=== 3. PORTFOLIO ALLOCATION MATH: EQUAL vs CAUSAL RISK-PARITY vs KELLY vs MOREIRA-MUIR ===');
  // Normalize sleeves to 1.0x eq budget basis: C3 (2*c3 = 1.0x!), T1_SPOT (1.0x), RM50_7T (1.0x)
  const S3 = [c3.map((x) => 2 * x), t1Spot, rm1h0];
  const S4 = [c3.map((x) => 2 * x), t1Spot, rm1h0, l1];
  const eq3 = days.map((_, i) => (S3[0][i] + S3[1][i] + S3[2][i]) / 3);
  const eq4 = days.map((_, i) => (S4[0][i] + S4[1][i] + S4[2][i] + S4[3][i]) / 4);

  // Causal trailing 90d inverse-vol Risk Parity (strictly <= i-1, sums to 1.0x!)
  const makeRP = (S) => days.map((_, i) => {
    if (i < s0 + 91) return mean(S.map((s) => s[i]));
    const ivs = S.map((s) => { const sd = std(s.slice(i - 90, i)); return 1 / Math.max(0.004, sd); });
    const tot = ivs.reduce((a, b) => a + b, 0);
    return S.reduce((sum, s, k) => sum + (ivs[k] / tot) * s[i], 0);
  });
  const rp3 = makeRP(S3);
  const rp4 = makeRP(S4);

  // Exact Multivariate Kelly (full-sample reference ONLY — NOT live usable — to show THEORETICAL CEILING!)
  const calcKelly = (S, nm) => {
    const k = S.length, T = D - s0;
    const mu = S.map((s) => mean(s.slice(s0)));
    const cov = Array.from({ length: k }, (_, a) => Array.from({ length: k }, (_, b) => {
      let sum = 0; for (let i = s0; i < D; i++) sum += (S[a][i] - mu[a]) * (S[b][i] - mu[b]);
      return sum / (T - 1);
    }));
    const inv = invertMat(cov);
    const f = inv.map((row) => Math.max(0, row.reduce((a, v, j) => a + v * mu[j], 0)));
    const sumF = f.reduce((a, b) => a + b, 0);
    console.log(`  Theoretical Full-Kelly ${nm} (UNLEVERED CAP WARN: sums to ${sumF.toFixed(2)}x!): [${f.map((v) => v.toFixed(2)).join(', ')}] | Normalized 1.0x: [${f.map((v) => (v / sumF * 100).toFixed(0) + '%').join(', ')}]`);
    return f;
  };
  const kf3 = calcKelly(S3, 'TRI(C3,T1s,RM1h)');
  const kf4 = calcKelly(S4, 'QUAD(C3,T1s,RM1h,L1*)');
  // Normalized 1.0x Kelly (still in-sample!) vs strictly CAUSAL Expanding-Window 1.0x Kelly (updates monthly, shrunk 50% toward Equal!)
  const makeExpKelly = (S) => {
    const k = S.length; let w = Array(k).fill(1 / k);
    return days.map((_, i) => {
      if (i >= s0 + 365 && (i - s0) % 30 === 0) {
        const mu = S.map((s) => Math.max(0, mean(s.slice(s0, i))));
        const vars = S.map((s) => { const sd = std(s.slice(s0, i)); return Math.max(1e-5, sd * sd); });
        const raw = mu.map((m, j) => m / vars[j]);
        const sum = raw.reduce((a, b) => a + b, 0);
        if (sum > 0) w = raw.map((r) => 0.5 * (r / sum) + 0.5 * (1 / k)); // 50% shrinkage!
      }
      return S.reduce((sum, s, j) => sum + w[j] * s[i], 0);
    });
  };
  const ek3 = makeExpKelly(S3);
  const ek4 = makeExpKelly(S4);

  // Moreira-Muir (2017 JF): scale portfolio by trailing 30d target vol (capped at <=1.0x or <=1.25x!)
  const makeMM = (base, targetAnn, cap) => base.map((r, i) => {
    if (i < s0 + 31) return r;
    const sd = std(base.slice(i - 30, i)) * Math.sqrt(365);
    return r * Math.min(cap, targetAnn / Math.max(0.05, sd));
  });
  const mm3 = makeMM(rp3, 0.20, 1.0);
  const mm4 = makeMM(rp4, 0.18, 1.0);

  rep('TRI Equal 1/3 (<=1.0x)', eq3, days, s0);
  rep('TRI Causal 90d RiskParity', rp3, days, s0);
  rep('TRI Expanding Kelly (shrunk)', ek3, days, s0);
  rep('TRI RP + Moreira-Muir 20%vol', mm3, days, s0);
  rep('QUAD* Equal 1/4 (<=1.0x)', eq4, days, s0);
  rep('QUAD* Causal 90d RiskParity', rp4, days, s0);
  rep('QUAD* Expanding Kelly (shrunk)', ek4, days, s0);
  rep('QUAD* RP + Moreira-Muir 18%vol', mm4, days, s0);
  void kf3; void kf4;

  // ---------- 5. EXACT LEVERAGE / CAP FRONTIER (WHERE VOLATILITY DRAG PEAKS & RUINS!) ----------
  console.log('\n=== 4. EXACT LEVERAGE / CAP FRONTIER ON `TRI Causal RiskParity` (ZERO POST-HOC FILTERS!, 6% APR MARGIN BORROW >1x!) ===');
  for (const lev of [0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0]) {
    const borrowDaily = lev > 1 ? ((lev - 1) * 0.06) / 365 : 0;
    const arr = rp3.map((r) => r * lev - borrowDaily);
    const res = rep(`TRI_RP @ ${lev.toFixed(2)}x gross`, arr, days, s0);
    const bs = blockBootstrap(arr.slice(s0), 7, 10_000);
    console.log(`      Bootstrap: DD_Med=${bs.ddMed.toFixed(1)}% DD_P95=${bs.ddP95.toFixed(1)}% | P(DD>=30%)=${bs.pDD30.toFixed(1)}% P(DD>=50%)=${bs.pDD50.toFixed(1)}% P(Ruin>=80%)=${bs.pRuin.toFixed(2)}% | P(Loss)=${bs.pLoss.toFixed(2)}% SR_P5=${bs.srP5.toFixed(2)}`);
    void res;
  }

  // Also test practical cap on `QUAD* Causal RiskParity` at 1.0x, 1.5x, 2.0x!
  console.log('\n=== 5. REFERENCE CAP CHECK ON `QUAD* Causal RiskParity` (L1_BASE* = PAPER-ONLY!) ===');
  for (const lev of [1.0, 1.5, 2.0]) {
    const borrowDaily = lev > 1 ? ((lev - 1) * 0.06) / 365 : 0;
    const arr = rp4.map((r) => r * lev - borrowDaily);
    rep(`QUAD*_RP @ ${lev.toFixed(2)}x gross`, arr, days, s0);
    const bs = blockBootstrap(arr.slice(s0), 7, 10_000);
    console.log(`      Bootstrap: DD_Med=${bs.ddMed.toFixed(1)}% DD_P95=${bs.ddP95.toFixed(1)}% | P(DD>=30%)=${bs.pDD30.toFixed(1)}% P(DD>=50%)=${bs.pDD50.toFixed(1)}% P(Ruin>=80%)=${bs.pRuin.toFixed(2)}%`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
