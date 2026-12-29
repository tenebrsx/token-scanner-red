/**
 * PHASE 7 — 7Y DEEP INTELLIGENCE DISCOVERY (2020-02 -> 2026-12-26, BTC + 693 crypto perps, M_total = 1,620)
 *
 * Tests 7 genuinely new, first-principles intelligence mechanisms against CHAMP-B7 & U1 BAL:
 *   H1. Dynamic Universe Breadth (topN = 50 / 75 / 100 / 150 / 250 / ALL > $3M)
 *   H2. Beta-Adjusted Idiosyncratic Pullback Timing: IDIO_REV_k = -(ret_k - beta * btc_ret_k) (k=3,5,7)
 *   H3. Own-History Flow Shift: ΔPCVD = EWM(hl=7) - EWM(hl=42) & time-series Z-score (solo + corr + blend)
 *   H4. Multi-Horizon Conviction Weighting: size by EWM(3)/EWM(7)/EWM(21) agreement
 *   H5. Volatility-Parity L/S Basket Balancing (vol(Longs) == vol(Shorts), gross <= 1.0x)
 *   H6. Active Short-Squeeze Exit ONLY (close open short if dailyFund <= -0.3%/-0.5% && ret3d >= +10%)
 *   H7. Market-State Regime Throttle (mean alt corr spike, cross-sectional dispersion, PCVD spread)
 *   + Strict validation on winning survivors: lag+2d [S3], PRICE-ONLY, EX-TOP-10, 50bp RT, 10k bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1620;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (x, y) => {
  if (x.length < 20) return NaN;
  const mx = mean(x), my = mean(y); let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { const a = x[i]-mx, b = y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
};

function summarize(name, arr, ds, avgTo = 0, extra = '') {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, avgTo };
}

function blockBootstrap(arr, trials = 10_000, block = 14) {
  const n = arr.length, cagrs = [], dds = [], srs = [];
  let pLoss = 0, pDd30 = 0, pDd50 = 0, seed = 42;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sm2 = 0, cnt = 0;
    while (cnt < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let j = 0; j < block && cnt < n; j++, cnt++) {
        const r = arr[st + j]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
        sm += r; sm2 += r * r;
      }
    }
    const mu = sm / n, vr = Math.max(1e-10, sm2 / n - mu * mu);
    cagrs.push((Math.pow(eq, 365 / n) - 1) * 100); dds.push(dd * 100); srs.push(mu / Math.sqrt(vr) * Math.sqrt(365));
    if (eq < 1) pLoss++; if (dd >= 0.30) pDd30++; if (dd >= 0.50) pDd50++;
  }
  const q = (a, p) => { a.sort((x,y)=>x-y); return a[Math.floor(a.length * p)]; };
  return { cagrMed: q(cagrs,0.5), cagrP5: q(cagrs,0.05), ddMed: q(dds,0.5), ddP95: q(dds,0.95), srP5: q(srs,0.05), pLoss: (pLoss/trials*100).toFixed(2), pDd30: (pDd30/trials*100).toFixed(1), pDd50: (pDd50/trials*100).toFixed(1) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-02-01');
  const dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', '');
    if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8'));
    if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (i < firstP) firstP = i;
    }
    try {
      for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) {
        const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr;
      }
    } catch {}
    const obj = { sym: s, ph, pc, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));
  console.log(`Loaded BTC + ${alts.length} pure crypto perps | ${D} days`);

  // Cross-sectional daily CVD ranks across ALL active coins >= $3M
  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
    if (pv.length >= 8) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) pRank[pv[j][1]][i]=j/(pv.length-1); }
  }

  // Precompute EWM tables for hl=3, 7, 21, 42 (O(1) lookup!)
  const makeEwmArr = (hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return alts.map((_, k) => {
      const rk = pRank[k], out = new Float32Array(D).fill(NaN);
      let num = 0, den = 0, cnt = 0;
      for (let i = 0; i < D; i++) {
        num *= dec; den *= dec;
        if (Number.isFinite(rk[i])) { num += rk[i]; den += 1; cnt++; }
        if (cnt >= Math.min(7, hl) && den > 0) out[i] = num / den;
      }
      return out;
    });
  };
  const ewm3 = makeEwmArr(3), ewm7 = makeEwmArr(7), ewm21 = makeEwmArr(21), ewm42 = makeEwmArr(42);

  // Own-history CVD Z-score (60d rolling)
  const cvdZ60 = (k, i) => {
    const arr = alts[k].cvd;
    const xs = [];
    for (let u = Math.max(0, i - 59); u <= i; u++) if (Number.isFinite(arr[u])) xs.push(arr[u]);
    if (xs.length < 20) return null;
    const sd = std(xs); if (!(sd > 1e-6)) return null;
    // 7d recent avg Z
    let s = 0, c = 0; const m = mean(xs);
    for (let u = Math.max(0, i - 6); u <= i; u++) if (Number.isFinite(arr[u])) { s += (arr[u] - m) / sd; c++; }
    return c >= 4 ? s / c : null;
  };

  // Precompute rv20 & beta30 caches lazily
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const betaCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => {
    if (rvCache[k][i] >= 0) return rvCache[k][i];
    const pc = alts[k].pc, rs = [];
    for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u-1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u-1]));
    const v = rs.length >= 10 ? Math.max(0.015, std(rs)) : 0.05;
    rvCache[k][i] = v; return v;
  };
  const btcRv20 = (i) => {
    const rs = [];
    for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u-1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u-1]));
    return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03;
  };
  const beta30 = (k, i) => {
    if (betaCache[k][i] >= 0) return betaCache[k][i];
    const pc = alts[k].pc, xs = [], ys = [];
    for (let u = Math.max(1, i - 29); u <= i; u++) if (btc.pc[u-1]>0 && btc.pc[u]>0 && pc[u-1]>0 && pc[u]>0) { xs.push(btc.pc[u]/btc.pc[u-1]-1); ys.push(pc[u]/pc[u-1]-1); }
    let v = 1;
    if (xs.length >= 15) {
      const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0;
      for (let u = 0; u < xs.length; u++) { cov += (xs[u]-mx)*(ys[u]-my); vx += (xs[u]-mx)**2; }
      if (vx > 1e-8) v = Math.max(0, Math.min(3, cov / vx));
    }
    betaCache[k][i] = v; return v;
  };

  // Market-state diagnostics per day (strictly causal)
  const mktDisp = new Float64Array(D);
  const mktCorr = new Float64Array(D);
  const pcvdSpread = new Float64Array(D);
  for (let i = 30; i < D; i++) {
    const r1s = [], cTop = [], pool = [];
    for (let k = 0; k < alts.length; k++) {
      if (alts[k].pqv[i] >= 5_000_000 && alts[k].pc[i] > 0 && alts[k].pc[i-1] > 0) {
        r1s.push(alts[k].pc[i] / alts[k].pc[i-1] - 1);
        pool.push([alts[k].pqv[i], k]);
        if (Number.isFinite(ewm7[k][i])) cTop.push(ewm7[k][i]);
      }
    }
    mktDisp[i] = r1s.length >= 10 ? std(r1s) : 0.04;
    if (cTop.length >= 15) { cTop.sort((a,b)=>a-b); pcvdSpread[i] = cTop[Math.floor(cTop.length*0.85)] - cTop[Math.floor(cTop.length*0.15)]; }
    // Mean alt-BTC correlation across top-20 liquid alts (fast proxy for panic correlation spike!)
    pool.sort((a,b)=>b[0]-a[0]);
    const corrs = [];
    for (const [, k] of pool.slice(0, 20)) {
      const xs = [], ys = [];
      for (let u = i - 19; u <= i; u++) if (btc.pc[u-1]>0 && btc.pc[u]>0 && alts[k].pc[u-1]>0 && alts[k].pc[u]>0) { xs.push(btc.pc[u]/btc.pc[u-1]-1); ys.push(alts[k].pc[u]/alts[k].pc[u-1]-1); }
      const c = pearson(xs, ys); if (Number.isFinite(c)) corrs.push(c);
    }
    mktCorr[i] = corrs.length >= 5 ? mean(corrs) : 0.6;
  }

  function run({
    topN = 75,
    holdD = 7,
    qFrac = 0.15,
    bufferQ = 0.25,
    advPow = 0.25,
    revW = 0.15,
    revK = 3,
    idioRev = false,
    sigMode = 'ewm7', // 'ewm7' | 'shift' | 'z60' | 'blend_shift' | 'blend_z60' | 'conv_wt' | 'multi_ewm'
    shiftW = 0.25,
    volParityLS = false,
    sqzExitFund = null, // e.g. -0.003 (-0.3%/d)
    sqzExitRet3 = 0.10,
    corrCap = null, // e.g. 0.85 -> scale gross to 0.5x when avg alt-BTC corr > cap
    dispFloor = null, // e.g. 0.025 -> scale down if cross-sec dispersion dead
    spreadMin = null, // e.g. 0.35 -> scale down if pcvdSpread compressed
    betaHedge = true,
    useFund = true,
    lagD = 0,
    oneWayBps = 7,
    excludeSyms = null,
    minQv = 3_000_000,
    slPct = 0.60,
    keepDaily = false
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map();
    const pnlBySym = new Map();
    let toSum = 0, toDays = 0, sqzHits = 0;

    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD;
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') {
          const p0 = btc.pc[i-1], p1 = btc.pc[i];
          if (p0 > 0 && p1 > 0) raw += leg.w * (p1/p0 - 1 - (useFund ? (btc.fund[i]||0) : 0));
          continue;
        }
        const k = leg.k, s = alts[k], p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (slPct != null && leg.w < 0 && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + 0.05), p0) / p0 - 1);
          leg.closed = true;
        } else if (sqzExitFund != null && leg.w < 0 && p1 > 0 && s.pc[i-3] > 0 && (s.fund[i] || 0) <= sqzExitFund && (p1 / s.pc[i-3] - 1) >= sqzExitRet3) {
          dp = leg.w * (p1 / p0 - 1);
          leg.closed = true;
          sqzHits++;
        } else if (p1 > 0 && i - leg.openI >= 1) {
          const rk = Number.isFinite(ewm7[k][si]) ? ewm7[k][si] : null;
          const uRet = leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true;
          } else dp = leg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        if (i >= s0) pnlBySym.set(leg.sym, (pnlBySym.get(leg.sym) || 0) + dp + df);
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k];
        if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < minQv) continue;
        if (!Number.isFinite(ewm7[k][si])) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        let sig = ewm7[k][si];
        if (sigMode === 'shift') {
          if (!Number.isFinite(ewm42[k][si])) continue;
          sig = ewm7[k][si] - ewm42[k][si];
        } else if (sigMode === 'z60') {
          const z = cvdZ60(k, si); if (z == null) continue; sig = z;
        } else if (sigMode === 'multi_ewm') {
          if (!Number.isFinite(ewm3[k][si]) || !Number.isFinite(ewm21[k][si])) continue;
          sig = 0.25 * ewm3[k][si] + 0.50 * ewm7[k][si] + 0.25 * ewm21[k][si];
        } else if (sigMode === 'blend_shift') {
          const sh = Number.isFinite(ewm42[k][si]) ? (ewm7[k][si] - ewm42[k][si]) : 0;
          sig = ewm7[k][si] + shiftW * sh;
        } else if (sigMode === 'blend_z60') {
          const z = cvdZ60(k, si);
          sig = z == null ? ewm7[k][si] : null; // handle via rank blend below
        }
        let rev = 0;
        if (revW > 0 && si >= revK && s.pc[si - revK] > 0) {
          const rAlt = s.pc[si] / s.pc[si - revK] - 1;
          const rBtc = (idioRev && btc.pc[si] > 0 && btc.pc[si - revK] > 0) ? (btc.pc[si] / btc.pc[si - revK] - 1) : 0;
          rev = -(rAlt - (idioRev ? beta30(k, si) * rBtc : 0));
        }
        pool.push({ k, s, q7: q7 / 7, p: sig == null ? ewm7[k][si] : sig, z: sigMode === 'blend_z60' ? cvdZ60(k, si) : null, rev, v: 0 });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = topN ? pool.slice(0, topN) : pool;
      const nextTr = [];
      let gS = Math.min(1.0, 0.04 / btcRv20(si));
      if (corrCap != null && mktCorr[si] > corrCap) gS *= 0.5;
      if (dispFloor != null && mktDisp[si] < dispFloor) gS *= Math.max(0.35, mktDisp[si] / dispFloor);
      if (spreadMin != null && pcvdSpread[si] > 0 && pcvdSpread[si] < spreadMin) gS *= Math.max(0.4, pcvdSpread[si] / spreadMin);

      if (top.length >= 20) {
        top.forEach(x => x.v = x.p);
        if (sigMode === 'blend_z60') {
          const validZ = top.map((x, idx) => [x.z ?? 0, idx]).sort((a,b)=>a[0]-b[0]);
          const op = top.map((x, idx) => [x.p, idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x => x.v = 0);
          for (let j=0;j<op.length;j++) {
            top[op[j][1]].v += (1 - shiftW) * (j / (op.length - 1));
            top[validZ[j][1]].v += shiftW * (j / (validZ.length - 1));
          }
          top.forEach(x => x.p = x.v);
        }
        if (revW > 0) {
          const op = top.map((x, idx) => [x.p, idx]).sort((a,b)=>a[0]-b[0]);
          const or = top.map((x, idx) => [x.rev, idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x => x.v = 0);
          for (let j=0;j<op.length;j++) {
            top[op[j][1]].v += (1 - revW) * (j / (op.length - 1));
            top[or[j][1]].v += revW * (j / (or.length - 1));
          }
        }
        top.sort((a, b) => a.v - b.v);
        const kPick = Math.max(2, Math.floor(top.length * qFrac));
        const isPk = (x) => { let pk = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > pk) pk = x.s.ph[u]; return pk > 0 && x.s.pc[si] >= pk * 0.95; };
        let shorts, longs;
        if (bufferQ > qFrac && prevSlot.length) {
          const bufK = Math.max(kPick + 1, Math.floor(top.length * bufferQ));
          const pS = new Set(prevSlot.filter(l => !l.closed && l.w < 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const pL = new Set(prevSlot.filter(l => !l.closed && l.w > 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const kS = top.filter((x, idx) => pS.has(x.s.sym) && idx < bufK && !isPk(x));
          const kL = [...top].reverse().filter((x, idx) => pL.has(x.s.sym) && idx < bufK);
          const sSet = new Set(kS.map(x => x.s.sym)), lSet = new Set(kL.map(x => x.s.sym));
          shorts = [...kS]; for (const x of top) { if (shorts.length >= kPick) break; if (!sSet.has(x.s.sym) && !isPk(x)) { shorts.push(x); sSet.add(x.s.sym); } }
          longs = [...kL]; for (const x of [...top].reverse()) { if (longs.length >= kPick) break; if (!lSet.has(x.s.sym) && !sSet.has(x.s.sym)) { longs.push(x); lSet.add(x.s.sym); } }
          shorts = shorts.slice(0, kPick); longs = longs.slice(0, kPick);
        } else {
          shorts = top.filter(x => !isPk(x)).slice(0, kPick);
          longs = top.slice(-kPick).reverse();
        }

        const rawW = (list) => list.map((x, idx) => {
          const invV = 1 / rv20(x.k, si);
          const lin = 1 + (list.length > 1 ? (list.length - 1 - idx) / (list.length - 1) : 0);
          const adv = advPow > 0 ? Math.pow(Math.max(1, x.q7 / 1e6), advPow) : 1;
          let conv = 1;
          if (sigMode === 'conv_wt' && Number.isFinite(ewm3[x.k][si]) && Number.isFinite(ewm21[x.k][si])) {
            conv = Math.max(0.35, 1 - Math.abs(ewm3[x.k][si] - ewm21[x.k][si]));
          }
          return invV * lin * adv * conv;
        });
        const lRaw = rawW(longs), sRaw = rawW(shorts);
        const lSum = lRaw.reduce((a,b)=>a+b,0), sSum = sRaw.reduce((a,b)=>a+b,0);
        const sl = 1 / holdD * gS;
        let lBudget = 0.5 * sl, sBudget = 0.5 * sl;
        if (volParityLS && lSum > 0 && sSum > 0) {
          const lVol = longs.reduce((a, x, idx) => a + (lRaw[idx]/lSum) * rv20(x.k, si), 0);
          const sVol = shorts.reduce((a, x, idx) => a + (sRaw[idx]/sSum) * rv20(x.k, si), 0);
          const totInv = (1 / Math.max(0.01, lVol)) + (1 / Math.max(0.01, sVol));
          lBudget = sl * ((1 / Math.max(0.01, lVol)) / totInv);
          sBudget = sl * ((1 / Math.max(0.01, sVol)) / totInv);
        }
        const legs = [];
        longs.forEach((x, idx) => { const w = lSum > 0 ? lBudget * (lRaw[idx]/lSum) : 0; if (w > 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        shorts.forEach((x, idx) => { const w = sSum > 0 ? -sBudget * (sRaw[idx]/sSum) : 0; if (w < 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        if (betaHedge && legs.length) {
          const netBeta = legs.reduce((a, l) => a + l.w * beta30(l.k, si), 0);
          const cap = sl * 0.25;
          const hw = Math.max(-cap, Math.min(cap, -netBeta));
          if (Math.abs(hw) > sl * 0.01) {
            const scale = (sl + Math.abs(hw)) > sl ? sl / (sl + Math.abs(hw)) : 1;
            legs.forEach(l => l.w *= scale);
            legs.push({ k: -1, sym: 'BTCUSDT', w: hw * scale, entry: btc.pc[i], openI: i, closed: false });
          }
        }
        tranches[slot] = legs;
      } else tranches[slot] = nextTr;

      const curW = new Map();
      for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym, (curW.get(l.sym) || 0) + l.w);
      let to = 0; const keys = new Set([...prevW.keys(), ...curW.keys()]);
      for (const k of keys) to += Math.abs((curW.get(k) || 0) - (prevW.get(k) || 0));
      prevW.clear(); for (const [k, v] of curW) prevW.set(k, v);
      if (i >= s0) { rets.push(raw - to * (oneWayBps / 10_000)); toSum += to; toDays++; }
    }
    return { rets, avgTo: toDays ? toSum / toDays : 0, pnlBySym, sqzHits };
  }

  console.log('\n=== H0. BASELINE ANCHOR ===');
  const base = run();
  summarize('BASE: CHAMP-B7 (topN=75, hl=7)', base.rets, dsOut, base.avgTo);

  console.log('\n=== H1. DYNAMIC UNIVERSE BREADTH (topN = 50 / 75 / 100 / 150 / 250 / ALL>$3M) ===');
  for (const n of [50, 75, 100, 150, 250, 0]) {
    const r = run({ topN: n });
    summarize(`topN=${n || 'ALL>$3M'}`, r.rets, dsOut, r.avgTo);
  }

  console.log('\n=== H2. BETA-ADJUSTED IDIOSYNCRATIC PULLBACK (IDIO_REV_k vs raw REV_k) ===');
  for (const [k, idio, w] of [[3,false,0],[3,false,0.15],[3,true,0.15],[3,true,0.20],[5,true,0.15],[7,true,0.15],[3,true,0.25]]) {
    const r = run({ revK: k, idioRev: idio, revW: w });
    summarize(`${w===0?'NO_REV':(idio?'IDIO_REV':'RAW_REV')}_${k}d w=${w}`, r.rets, dsOut, r.avgTo);
  }

  console.log('\n=== H3. OWN-HISTORY FLOW SHIFT (ΔPCVD=EWM7-EWM42 & Z60) ===');
  const rSh = run({ sigMode: 'shift', revW: 0 });
  const rZ = run({ sigMode: 'z60', revW: 0 });
  const rME = run({ sigMode: 'multi_ewm' });
  const rBSh = run({ sigMode: 'blend_shift', shiftW: 0.25 });
  const rBZ = run({ sigMode: 'blend_z60', shiftW: 0.25 });
  const rBZ15 = run({ sigMode: 'blend_z60', shiftW: 0.15 });
  summarize('SOLO: SHIFT (EWM7-EWM42)', rSh.rets, dsOut, rSh.avgTo, `c=${pearson(base.rets, rSh.rets).toFixed(2)}`);
  summarize('SOLO: OWN-HISTORY Z60', rZ.rets, dsOut, rZ.avgTo, `c=${pearson(base.rets, rZ.rets).toFixed(2)}`);
  summarize('MULTI-EWM (3/7/21)', rME.rets, dsOut, rME.avgTo);
  summarize('BLEND: B7 + 0.25*SHIFT', rBSh.rets, dsOut, rBSh.avgTo);
  summarize('BLEND: B7 + 0.15*Z60', rBZ15.rets, dsOut, rBZ15.avgTo);
  summarize('BLEND: B7 + 0.25*Z60', rBZ.rets, dsOut, rBZ.avgTo);

  console.log('\n=== H4/H5/H6. CONVICTION WT, VOL-PARITY L/S & ACTIVE SQUEEZE EXIT ===');
  const rCv = run({ sigMode: 'conv_wt' });
  const rVP = run({ volParityLS: true });
  const rSq3 = run({ sqzExitFund: -0.003, sqzExitRet3: 0.10 });
  const rSq5 = run({ sqzExitFund: -0.005, sqzExitRet3: 0.10 });
  const rSq3b = run({ sqzExitFund: -0.003, sqzExitRet3: 0.20 });
  summarize('CONVICTION WT (1-|e3-e21|)', rCv.rets, dsOut, rCv.avgTo);
  summarize('VOL-PARITY L/S BASKET', rVP.rets, dsOut, rVP.avgTo);
  summarize('SQZ_EXIT (f<=-0.3%/d & r3>=+10%)', rSq3.rets, dsOut, rSq3.avgTo, `hits=${rSq3.sqzHits}`);
  summarize('SQZ_EXIT (f<=-0.5%/d & r3>=+10%)', rSq5.rets, dsOut, rSq5.avgTo, `hits=${rSq5.sqzHits}`);
  summarize('SQZ_EXIT (f<=-0.3%/d & r3>=+20%)', rSq3b.rets, dsOut, rSq3b.avgTo, `hits=${rSq3b.sqzHits}`);

  console.log('\n=== H7. MARKET-STATE REGIME THROTTLE (CORR, DISP, PCVD SPREAD) ===');
  summarize('CORR_CAP > 0.80 -> 0.5x', run({ corrCap: 0.80 }).rets, dsOut, base.avgTo);
  summarize('CORR_CAP > 0.85 -> 0.5x', run({ corrCap: 0.85 }).rets, dsOut, base.avgTo);
  summarize('DISP_FLOOR < 0.030', run({ dispFloor: 0.030 }).rets, dsOut, base.avgTo);
  summarize('SPREAD_MIN < 0.35', run({ spreadMin: 0.35 }).rets, dsOut, base.avgTo);

  console.log('\n=== STRESS TESTS ON TOP NEW CANDIDATES (lag+2d [S3], PRICE-ONLY, 50bp, EX-TOP-10) ===');
  const top10 = [...base.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]);
  const ex10 = new Set(top10);
  const cands = [
    ['BASE B7 topN=75', {}],
    ['topN=150', { topN: 150 }],
    ['ALL>$3M', { topN: 0 }],
    ['IDIO_REV_3d w=0.15', { idioRev: true, revW: 0.15 }],
    ['MULTI-EWM (3/7/21)', { sigMode: 'multi_ewm' }],
    ['VOL-PARITY L/S', { volParityLS: true }],
    ['topN=150 + IDIO_REV15', { topN: 150, idioRev: true, revW: 0.15 }],
    ['topN=150 + VOL_PARITY', { topN: 150, volParityLS: true }],
    ['ALL>$3M + IDIO_REV15 + VP', { topN: 0, idioRev: true, revW: 0.15, volParityLS: true }],
    ['topN=150 + IDIO + VP + CONV', { topN: 150, idioRev: true, revW: 0.15, volParityLS: true, sigMode: 'conv_wt' }],
    ['topN=100 + IDIO_REV15 + VP', { topN: 100, idioRev: true, revW: 0.15, volParityLS: true }]
  ];
  for (const [label, cfg] of cands) {
    const r0 = run(cfg);
    summarize(label, r0.rets, dsOut, r0.avgTo);
    const rL2 = run({ ...cfg, lagD: 2 });
    const rPO = run({ ...cfg, useFund: false });
    const rEx = run({ ...cfg, excludeSyms: ex10 });
    const r50 = run({ ...cfg, oneWayBps: 25 });
    const dL2 = computeDeflatedSharpeRatio(rL2.rets, { numTrials: M_TOTAL });
    const dPO = computeDeflatedSharpeRatio(rPO.rets, { numTrials: M_TOTAL });
    const dEx = computeDeflatedSharpeRatio(rEx.rets, { numTrials: M_TOTAL });
    const d50 = computeDeflatedSharpeRatio(r50.rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2 SR:${dL2.srAnn.toFixed(2)} (DSR ${(dL2.dsr*100).toFixed(0)}%) | PO SR:${dPO.srAnn.toFixed(2)} | EX10 SR:${dEx.srAnn.toFixed(2)} | 50bp SR:${d50.srAnn.toFixed(2)}`);
  }

  console.log('\n=== PHASE 7 10K BOOTSTRAP (TOP-N=75 BASE vs ALL>$3M vs topN=150+IDIO+VP) ===');
  for (const [lbl, cfg] of [['BASE B7 topN=75', {}], ['topN=150', { topN: 150 }], ['ALL>$3M', { topN: 0 }], ['topN=150 + IDIO15 + VP', { topN: 150, idioRev: true, revW: 0.15, volParityLS: true }]]) {
    const b = blockBootstrap(run(cfg).rets);
    console.log(`  ${lbl.padEnd(26)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 7 DONE ===');
}

main().catch(e => { console.error(e); process.exit(1); });
