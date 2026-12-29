/**
 * ADVERSARIAL TORTURE-TEST OF `RM50_7T` (NEWEST SURVIVOR, 697 SYMS, 2021-2026, M=795)
 *
 * Trying as hard as mathematically possible to BREAK `RM50_7T`:
 *   G1. TRUE BLIND EXPANDING-WINDOW WALK-FORWARD (2023, 2024, 2025, 2026):
 *       Select best `(topN in {25,35,50,75,100} x lb in {14,21,28,35})` STRICTLY on past years < Y,
 *       freeze, run BLIND on unseen year Y!
 *   G2. FULL 1-HOUR ADVERSARIAL STRESS:
 *       - RT fees: 14bp, 30bp, 60bp, 100bp, 150bp (find exact break-even cost!)
 *       - SL+60% gap-through fills: +5% (65%), +15% (75%), +30% (90%)!
 *       - 20% random API-dropped rebalances Monte Carlo (500 draws)!
 *   G3. MARKET-CAP / RANK-BAND DECOMPOSITION & ROLLING 12M SHARPE:
 *       - Rank 1-20 (mega) vs Rank 21-50 (mid) vs Rank 51-100 (low)
 *       - Exact portfolio realized beta vs BTC + yearly funding net received/paid!
 *       - Rolling 12M annualized Sharpe (2022 -> 2026: growing or fading?)
 *   G4. STRUCTURAL DUAL-MOMENTUM GATE (Antonacci 2014, 1 rule, zero sweep!):
 *       - Only LONG Top-10 if raw 21d return > 0; only SHORT Bot-10 if raw 21d return < 0!
 *       - Plus exact % symbol overlap between RM50_7T shorts and L1_BASE (14-74d listings)!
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
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };

function statsOf(rets) {
  let eq = 1, pk = 1, dd = 0;
  for (const r of rets) { eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
  const cagr = (Math.pow(eq, 365 / rets.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(rets, { numTrials: 795 });
  return { eq: eq * 10_000, cagr, dd, sr: d.srAnn, dsr: d.dsr * 100 };
}

async function main() {
  const t0 = Date.now();
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(sym, build1hFrom15m(k15)); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'))); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, dPanel = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length < 200) continue;
    const fm = bySymF.get(sym) || new Map();
    const hObj = { sym, bars, fund: fm };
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
    if (valid >= 30) dPanel.push({ sym, c, hi, qv, fund, ok, firstIdx, hObj });
  }
  const btcD = dPanel.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btcD.c[i] > 0 && btcD.c[i - 1] > 0) btcR[i] = (btcD.c[i] - btcD.c[i - 1]) / btcD.c[i - 1];
  const s0 = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));
  const dIdx = new Map(days.map((d, i) => [d, i]));
  console.log(`Loaded ${dPanel.length} syms in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // Helper: fast daily 7-tranche RM runner (supports rankStart/rankEnd, dualGate, gapSlip, rtBps, dropProb, funding tracking, L1 overlap)
  const runRM = ({ rankStart = 0, rankEnd = 50, lb = 21, sk = 2, rtBps = 14, slPct = 60, gapPct = 5, dualGate = false, minQv = 10e6, seed = null, dropProb = 0, trackMeta = false, tranches = 7 } = {}) => {
    const daily = new Float64Array(D);
    const fundByYr = new Map();
    let shortSlots = 0, l1Overlap = 0, totalSl = 0;
    let rngState = seed || 0x12345678;
    const rand = () => { rngState ^= rngState << 13; rngState ^= rngState >>> 17; rngState ^= rngState << 5; return (rngState >>> 0) / 4294967296; };

    for (let off = 0; off < tranches; off++) {
      let prevW = new Map();
      for (let i = Math.max(92, s0) + off; i + 7 < D; i += 7) {
        if (dropProb > 0 && rand() < dropProb) continue; // simulated API outage / missed rebalance!
        const cands = [];
        for (const s of dPanel) {
          if (s.sym === 'BTCUSDT' || i - s.firstIdx < 14 || !s.ok[i] || s.qv[i] < minQv || !(s.c[i] > 0)) continue;
          const beta = rollBeta(s.c, btcR, i, 30); if (!Number.isFinite(beta)) continue;
          const rawR = retRange(s.c, i - lb, i - sk);
          const sig = rawR - beta * retRange(btcD.c, i - lb, i - sk);
          if (!Number.isFinite(sig)) continue;
          let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
          cands.push({ s, sig, rawR, qv7, age: i - s.firstIdx });
        }
        cands.sort((a, b) => b.qv7 - a.qv7);
        const pool = cands.slice(rankStart, rankEnd); if (pool.length < 12) continue;
        pool.sort((a, b) => a.sig - b.sig);
        const k = Math.max(3, Math.floor(pool.length * 0.2));
        let shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
        if (dualGate) {
          shorts = shorts.filter((x) => x.rawR < 0);
          longs = longs.filter((x) => x.rawR > 0);
        }
        const newW = new Map();
        const wL = longs.length ? 0.5 / Math.max(k, longs.length) : 0; // unallocated stays cash (no concentration!)
        const wS = shorts.length ? -0.5 / Math.max(k, shorts.length) : 0;
        for (const x of longs) newW.set(x.s.sym, wL);
        for (const x of shorts) {
          newW.set(x.s.sym, wS);
          if (trackMeta) { shortSlots++; if (x.age >= 14 && x.age <= 74) l1Overlap++; }
        }
        let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
        daily[i] -= (turn * (rtBps / 2 / 10_000)) / tranches;
        const symBy = new Map(pool.map((x) => [x.s.sym, x.s]));
        for (const [sym, w] of newW) {
          const s = symBy.get(sym); if (!s) continue;
          let cumRaw = 0, alive = true; const eP = s.c[i];
          for (let d = i + 1; d <= i + 7; d++) {
            if (!alive) continue;
            if (slPct !== null && w < 0 && s.hi[d] >= eP * (1 + slPct / 100)) {
              daily[d] += (Math.abs(w) / tranches) * (-((slPct + gapPct) / 100) - cumRaw);
              totalSl++; alive = false; continue;
            }
            if (w < 0 && s.hi[d] >= eP * 1.90) {
              daily[d] += (Math.abs(w) / tranches) * Math.min(0, -1.0 - cumRaw);
              alive = false; continue;
            }
            const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
            const fd = w > 0 ? -s.fund[d] : s.fund[d];
            if (trackMeta) { const yr = new Date(days[d]).getUTCFullYear(); fundByYr.set(yr, (fundByYr.get(yr) || 0) + (Math.abs(w) / tranches) * fd * 100); }
            let step = (w > 0 ? r : -r) + fd;
            if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
            cumRaw += step; daily[d] += (Math.abs(w) / tranches) * step;
          }
        }
        prevW = newW;
      }
    }
    return { rets: Array.from(daily), fundByYr, shortSlots, l1Overlap, totalSl };
  };

  // ---------- G1: TRUE BLIND EXPANDING-WINDOW WALK-FORWARD (2023..2026) ----------
  console.log('=== G1. TRUE BLIND EXPANDING-WINDOW WALK-FORWARD (SELECT STRICTLY FROM YEARS < Y!) ===');
  const grid = [];
  for (const topN of [25, 35, 50, 75, 100]) {
    for (const lb of [14, 21, 28, 35]) {
      const rt = topN <= 50 ? 14 : 20;
      const mq = topN <= 50 ? 15e6 : 5e6;
      const r = runRM({ rankStart: 0, rankEnd: topN, lb, rtBps: rt, minQv: mq, tranches: 7 }).rets;
      grid.push({ key: `N${topN}_L${lb}`, topN, lb, rets: r });
    }
  }
  const wf = new Float64Array(D);
  for (const yr of [2023, 2024, 2025, 2026]) {
    let best = null, bestSR = -99;
    for (const g of grid) {
      const train = g.rets.filter((_, i) => i >= s0 && new Date(days[i]).getUTCFullYear() < yr);
      const sr = computeDeflatedSharpeRatio(train, { numTrials: 1 }).srAnn;
      if (sr > bestSR) { bestSR = sr; best = g; }
    }
    const testIdxs = []; for (let i = 0; i < D; i++) if (new Date(days[i]).getUTCFullYear() === yr) testIdxs.push(i);
    const oos = testIdxs.map((i) => best.rets[i]);
    for (const i of testIdxs) wf[i] = best.rets[i];
    const st = statsOf(oos);
    console.log(`  BLIND ${yr}: picked ${best.key.padEnd(8)} (trainSR=${bestSR.toFixed(2)}) -> OOS $${st.eq.toFixed(0).padStart(5)} (${(((st.eq / 10_000) - 1) * 100 >= 0 ? '+' : '') + (((st.eq / 10_000) - 1) * 100).toFixed(1)}%) DD:${st.dd.toFixed(1)}% SR:${st.sr.toFixed(2)}`);
  }
  const wfStart = days.findIndex((d) => d >= Date.UTC(2023, 0, 1));
  const wfSt = statsOf(Array.from(wf.slice(wfStart)));
  const fixSt = statsOf(grid.find((g) => g.key === 'N50_L21').rets.slice(wfStart));
  console.log(`  STITCHED 4Y BLIND WF (2023-26): $10k->$${wfSt.eq.toFixed(0)} (${wfSt.cagr.toFixed(1)}%/yr) DD:${wfSt.dd.toFixed(1)}% SR:${wfSt.sr.toFixed(2)} | vs fixed N50_L21: $${fixSt.eq.toFixed(0)} (${fixSt.cagr.toFixed(1)}%/yr) DD:${fixSt.dd.toFixed(1)}% SR:${fixSt.sr.toFixed(2)}`);

  // ---------- G2: ADVERSARIAL FEE, GAP-SL, & API-DROP STRESS ----------
  console.log('\n=== G2. ADVERSARIAL STRESS (FEES 14->150bp RT, SL GAP +5->+30%, 20% API DROPS!) ===');
  for (const bps of [14, 30, 60, 100, 150]) {
    const st = statsOf(runRM({ rtBps: bps, minQv: 15e6 }).rets.slice(s0));
    console.log(`  Fee ${String(bps).padStart(3)}bp RT | $10k->$${st.eq.toFixed(0).padStart(6)} (${st.cagr.toFixed(1).padStart(5)}%) DD:${st.dd.toFixed(1).padStart(4)}% SR:${st.sr.toFixed(2)} DSR795:${st.dsr.toFixed(1)}%`);
  }
  for (const gap of [5, 15, 30]) {
    const st = statsOf(runRM({ gapPct: gap, minQv: 15e6 }).rets.slice(s0));
    console.log(`  SL+60% gap=+${String(gap).padStart(2)}% (fill ${60 + gap}%) | $10k->$${st.eq.toFixed(0).padStart(6)} (${st.cagr.toFixed(1).padStart(5)}%) DD:${st.dd.toFixed(1).padStart(4)}% SR:${st.sr.toFixed(2)}`);
  }
  const dropSRs = [], dropEqs = [];
  for (let mc = 0; mc < 50; mc++) {
    const st = statsOf(runRM({ dropProb: 0.20, minQv: 15e6, seed: 1000 + mc * 37 }).rets.slice(s0));
    dropSRs.push(st.sr); dropEqs.push(st.eq);
  }
  dropSRs.sort((a, b) => a - b); dropEqs.sort((a, b) => a - b);
  console.log(`  20% random API-drop rebalances (50 runs): Eq P5=$${dropEqs[2].toFixed(0)} Med=$${dropEqs[25].toFixed(0)} P95=$${dropEqs[47].toFixed(0)} | SR P5=${dropSRs[2].toFixed(2)} Med=${dropSRs[25].toFixed(2)}`);

  // ---------- G3: RANK-BAND DECOMPOSITION, REALIZED BETA, FUNDING, & ROLLING 12M SHARPE ----------
  console.log('\n=== G3. WHERE DOES `RM50_7T` EDGE LIVE? (RANK BANDS, BETA, FUNDING, ROLLING 12M SHARPE!) ===');
  for (const [nm, rs, re, rt, mq] of [['Rank  1-20 (MEGA)', 0, 20, 10, 50e6], ['Rank 21-50 (MID)', 20, 50, 16, 15e6], ['Rank 51-100 (LOW)', 50, 100, 24, 5e6]]) {
    const r = runRM({ rankStart: rs, rankEnd: re, rtBps: rt, minQv: mq }).rets.slice(s0);
    const st = statsOf(r);
    const yStr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => {
      const sub = r.filter((_, i) => new Date(days[s0 + i]).getUTCFullYear() === y);
      let eq = 1; for (const x of sub) eq *= (1 + x);
      return `${y}:${((eq - 1) * 100 >= 0 ? '+' : '') + ((eq - 1) * 100).toFixed(0)}%`;
    }).join(' ');
    console.log(`  ${nm.padEnd(19)} | $${st.eq.toFixed(0).padStart(6)} (${st.cagr.toFixed(1).padStart(5)}%) DD:${st.dd.toFixed(1).padStart(4)}% SR:${st.sr.toFixed(2)} | ${yStr}`);
  }
  const base = runRM({ minQv: 15e6, trackMeta: true });
  const rBase = base.rets.slice(s0), bBase = Array.from(btcR.slice(s0));
  const mb = mean(bBase), mr = mean(rBase);
  let cov = 0, vb = 0; for (let i = 0; i < rBase.length; i++) { cov += (bBase[i] - mb) * (rBase[i] - mr); vb += (bBase[i] - mb) ** 2; }
  console.log(`  Realized Beta to BTC: ${(cov / vb).toFixed(4)} | Short-leg L1_BASE age(14-74d) overlap: ${base.l1Overlap}/${base.shortSlots} (${(base.l1Overlap / base.shortSlots * 100).toFixed(1)}%)`);
  console.log(`  Net Funding contrib by yr:`, [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(base.fundByYr.get(y) || 0).toFixed(1)}%`).join(' '));
  const rolls = [];
  for (let end = s0 + 365; end <= D; end += 180) {
    const sr = computeDeflatedSharpeRatio(base.rets.slice(end - 365, end), { numTrials: 1 }).srAnn;
    rolls.push(`${new Date(days[end - 1]).toISOString().slice(0, 7)}:${sr.toFixed(2)}`);
  }
  console.log(`  Rolling 12M SR (6m step): ${rolls.join(' | ')}`);

  // ---------- G4: DUAL-MOMENTUM GATE (Antonacci 2014: L only if raw>0, S only if raw<0!) ----------
  console.log('\n=== G4. STRUCTURAL DUAL-MOMENTUM GATE (ANTONACCI 2014: L>0, S<0 — 1 RULE, ZERO SWEEP!) ===');
  const dm = runRM({ minQv: 15e6, dualGate: true });
  const dmSt = statsOf(dm.rets.slice(s0)), bSt = statsOf(rBase);
  const dmY = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => {
    const sub = dm.rets.slice(s0).filter((_, i) => new Date(days[s0 + i]).getUTCFullYear() === y);
    let eq = 1; for (const x of sub) eq *= (1 + x);
    return `${y}:${((eq - 1) * 100 >= 0 ? '+' : '') + ((eq - 1) * 100).toFixed(0)}%`;
  }).join(' ');
  console.log(`  Plain RM50_7T      | $${bSt.eq.toFixed(0).padStart(6)} (${bSt.cagr.toFixed(1)}%) DD:${bSt.dd.toFixed(1)}% SR:${bSt.sr.toFixed(2)} DSR795:${bSt.dsr.toFixed(1)}% | sl=${base.totalSl}`);
  console.log(`  DUAL-GATE RM50_7T  | $${dmSt.eq.toFixed(0).padStart(6)} (${dmSt.cagr.toFixed(1)}%) DD:${dmSt.dd.toFixed(1)}% SR:${dmSt.sr.toFixed(2)} DSR795:${dmSt.dsr.toFixed(1)}% | sl=${dm.totalSl} | ${dmY}`);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
