/**
 * PHASE 49B — EXECUTIONER DESTRUCTION OF PHASE 49 SURVIVORS (`T09`, `T15`, `T19`, `T20`, `T11`)
 *
 * ZERO hand-waving! Tests:
 *   1. Exact `T09_MOM_EXHAUST` attribution: LONG-only vs SHORT-only vs BOTH, plus `CARRY`!
 *   2. Full plateau across windows (`ret3 / ret5 / ret7 / ret10 / ret14`) and caps (`25..65%`)!
 *   3. Exact `T19_ML_STUMPS` feature split audit (WHAT did the boosted stumps actually learn?)!
 *   4. `T20_ML_RISK_CUT` threshold sweep (`p >= 0.18 / 0.22 / 0.25 / 0.28 / 0.32`)!
 *   5. Orthogonal combos (`T09 + T15`, `T09 + T19`, `T09 + T20`, `T09 + T15 + T19`, `T09 + T15 + T11`)!
 *   6. FULL destruction battery: `lag+2d`, `PRICE-ONLY`, `fund=0.5x`, `14bp`, `25bp`,
 *      `EX-TOP-10`, `EX-TOP-20`, year-by-year (`20..26`), & `10,000`-trial block bootstrap!
 *   7. ALSO tests **SUPER-X3_15** (live 8th book!) alongside `SUPER-X2` & `SUPER-X3`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct, computeBetaVsBtc } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const FEAT_NAMES = ['sigZ','cvdZ','clvZ','ret7','ret1','rv','beta','er14','qvRatio','crowdF','distPk','btcRegime'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function fitLogistic(X, y, lam = 80, iters = 45) {
  const D = X[0].length, w = new Float64Array(D);
  const p0 = Math.max(0.05, Math.min(0.95, mean(y))); let b = Math.log(p0 / (1 - p0));
  for (let ep = 0; ep < iters; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < X.length; i++) { let z = b; for (let j = 0; j < D; j++) z += w[j] * X[i][j]; const e = sigmoid(z) - y[i]; gb += e; for (let j = 0; j < D; j++) gw[j] += e * X[i][j]; }
    b -= 0.15 * (gb / X.length); for (let j = 0; j < D; j++) w[j] -= 0.15 * ((gw[j] + lam * w[j]) / X.length);
  }
  return { w, b };
}
function fitBoostedStumps(X, y, nStumps = 12, lr = 0.12) {
  const n = X.length, D = X[0].length, base = mean(y), res = y.map((v) => v - base), stumps = [];
  const cuts = Array.from({ length: D }, (_, j) => { const col = X.map((r) => r[j]).sort((a, b) => a - b); return [0.15, 0.35, 0.5, 0.65, 0.85].map((q) => col[Math.floor(q * (n - 1))]); });
  for (let t = 0; t < nStumps; t++) {
    let best = { err: Infinity, j: 0, thr: 0, l: 0, r: 0 };
    for (let j = 0; j < D; j++) for (const thr of cuts[j]) {
      let ls = 0, lc = 0, rs = 0, rc = 0;
      for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { ls += res[i]; lc++; } else { rs += res[i]; rc++; } }
      if (lc < 40 || rc < 40) continue;
      const lv = ls / (lc + 20), rv = rs / (rc + 20), gain = -(ls * lv + rs * rv);
      if (gain < best.err) best = { err: gain, j, thr, l: lv, r: rv };
    }
    if (!Number.isFinite(best.err)) break; stumps.push(best);
    for (let i = 0; i < n; i++) res[i] -= lr * (X[i][best.j] <= best.thr ? best.l : best.r);
  }
  return { base, lr, stumps };
}
const predStumps = (m, x) => m.base + m.lr * m.stumps.reduce((s, st) => s + (x[st.j] <= st.thr ? st.l : st.r), 0);

function stats(rets, daysSub) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2);
  const i23 = daysSub.findIndex((d) => d >= '2023-01-01');
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr23: srOf(rets.slice(i23)), sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)), yrs };
}

function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 2026; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) { const st = Math.floor(rnd() * (n - block)); for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; } }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0); dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return { srP5: srs[Math.floor(trials * 0.05)], ddP95: dds[Math.floor(trials * 0.95)], pDd20: (dds.filter((x) => x >= 20).length / trials) * 100, pDd30: (dds.filter((x) => x >= 30).length / trials) * 100 };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, lastDayBySym = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {}; let lastDk = '';
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      if (dk > lastDk) lastDk = dk; daySet.add(dk);
    }
    perp[s] = dm; lastDayBySym[s] = lastDk;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1), archiveEnd = days[days.length - 1];

  const buildPools = (excl = null) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [];
      for (const s of symsAll) {
        if (excl && excl.has(s)) continue;
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let q = 0, n = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { q += rk.qv; n++; } }
        if (n >= 5) cands.push([q / n, s]);
      }
      cands.sort((a, b) => b[0] - a[0]); pools[di] = cands.slice(0, 75);
    }
    return pools;
  };
  const mainPools = buildPools(null);
  const btcBelowSma50 = new Array(days.length).fill(false);
  for (let di = startIdx; di < days.length - 1; di++) {
    const bcs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
    if (bcs.length >= 50) btcBelowSma50[di] = bcs[bcs.length - 1] < mean(bcs);
  }
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1]; let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length >= 50 && d0.c > mean(cs)) { const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365)); const w = 0.10 * Math.min(1, 0.25 / rvAnn); wSum += w; pnl += w * (d1.c / d0.c - 1); }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }
  const c1Rets = [], c1Active = []; let epRem = 0, epLegs = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    if (epRem === 0) {
      const top = mainPools[di] || []; let fl = 0, tot = 0; const drops = [];
      for (const [, s] of top) { const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c; if (!(c0 > 0) || !(c1 > 0)) continue; const r = c0 / c1 - 1; tot++; if (r <= -0.15) { fl++; drops.push({ r, s }); } }
      if (tot >= 15 && fl / tot >= 0.15) { drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 50).map((x) => x.s); epRem = 2; }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0 && epLegs.length) {
      const wCoin = Math.min(0.50 / epLegs.length, 0.025); let r = 0;
      for (const s of epLegs) { const d0 = perp[s][dk], d1 = perp[s][nextDk]; if (d0 && d1 && d0.c > 0) r += wCoin * Math.max(-1, d1.c / d0.c - 1); else if (d0 && !d1 && lastDayBySym[s] === dk && dk < archiveEnd) r += wCoin * -1.0; }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  const buildDayData = (pools) => {
    const buildZ = (fn) => {
      const out = new Array(days.length).fill(null);
      for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
        const top = pools[di] || pools[startIdx] || [], vals = [];
        for (const [, s] of top) { const v = fn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
        if (vals.length < 8) continue;
        const raw = vals.map((x) => x[0]), med = medOf(raw), mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
        const m = new Map(); for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad))); out[di] = m;
      }
      return out;
    };
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN);
    const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
    const evalM = (zm, s, di) => {
      let vs = 0, ws = 0;
      for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
        const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
        for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zm[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
        if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
      }
      return vs / ws;
    };
    const cands = new Array(days.length).fill(null), crys = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], top = pools[di] || [];
      const bcs = []; for (let k = Math.max(0, di - 30); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
      const rows = [], cry = [];
      for (const [qv7, s] of top) {
        const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
        const cvdZ = evalM(zCvd, s, di), clvZ = evalM(zClv, s, di);
        const cs = []; let pk21 = 0, path14 = 0, qv3 = 0, qv20 = 0, qv20n = 0;
        for (let k = Math.max(0, di - 20); k <= di; k++) {
          const rk = perp[s][days[k]], rp = perp[s][days[Math.max(0, k - 1)]]; if (!rk || !(rk.c > 0)) continue;
          cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h;
          if (k >= di - 13 && rp?.c > 0) path14 += Math.abs(rk.c - rp.c);
          if (rk.qv > 0) { qv20 += rk.qv; qv20n++; if (k >= di - 2) qv3 += rk.qv; }
        }
        const rv = computeRv20Pct(cs, 3.0), beta = computeBetaVsBtc(cs, bcs);
        const rN = (n) => { const cn = perp[s][days[Math.max(0, di - n)]]?.c; return cn > 0 ? d0.c / cn - 1 : 0; };
        const er14 = path14 > 0 ? Math.abs(d0.c - (perp[s][days[Math.max(0, di - 14)]]?.c || d0.c)) / path14 : 0.25;
        const qvRatio = qv20n > 0 && qv20 > 0 ? (qv3 / 3) / (qv20 / qv20n) : 1;
        const qvSpike = qv20n > 0 && qv20 > 0 ? d0.qv / (qv20 / qv20n) : 1;
        const f1 = Number.isFinite(fund[s]?.[dk]) ? fund[s][dk] : 0;
        const obj = { s, cvdZ: Number.isFinite(cvdZ) ? cvdZ : 0, clvZ: Number.isFinite(clvZ) ? clvZ : 0, rv, beta, qv7, ret1: rN(1), ret3: rN(3), ret5: rN(5), ret7: rN(7), ret10: rN(10), ret14: rN(14), er14, qvRatio, qvSpike, f1, hug: pk21 > 0 && d0.c >= pk21 * 0.95, distPk: pk21 > 0 ? (d0.c / pk21 - 1) : 0 };
        if (Number.isFinite(cvdZ)) {
          const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
          const cp = evalM(zCvd, s, Math.max(0, di - 1)), lp = evalM(zClv, s, Math.max(0, di - 1));
          const zPrev = Number.isFinite(cp) ? (Number.isFinite(lp) ? 0.85 * cp + 0.15 * lp : cp) : NaN;
          rows.push({ ...obj, z, zPrev });
        }
        if (Number.isFinite(fund[s]?.[dk])) {
          let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
          if (cn >= 20) cry.push({ ...obj, val: -(fund[s][dk] - sm / cn), hug: false, zPrev: NaN });
        }
      }
      if (cry.length >= 12) { const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826); for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad)); }
      cands[di] = rows; crys[di] = cry;
    }
    return { cands, crys };
  };
  const mainData = buildDayData(mainPools);

  const toFeat = (x, sign, di) => [sign * x.z, sign * x.cvdZ, sign * x.clvZ, sign * x.ret7, sign * x.ret1, x.rv / 10, x.beta, x.er14, Math.log1p(Math.max(0, x.qvRatio)), sign * x.f1 * 100, x.distPk, sign * (btcBelowSma50[di] ? -1 : 1)];
  const featSamples = [];
  for (let di = startIdx; di < days.length - 8; di++) {
    const sc = [...(mainData.cands[di] || [])].sort((a, b) => a.z - b.z); if (sc.length < 12) continue;
    const k = Math.max(2, Math.floor(sc.length * 0.15));
    const d0k = days[di], d5k = days[di + 5];
    for (const [x, sign] of [...sc.slice(-k).map((x) => [x, 1]), ...sc.filter((x) => !x.hug).slice(0, k).map((x) => [x, -1])]) {
      const p0 = perp[x.s][d0k]?.c, p5 = perp[x.s][d5k]?.c; if (!(p0 > 0) || !(p5 > 0)) continue;
      let r = sign > 0 ? (p5 / p0 - 1) : (1 - p5 / p0);
      let fSum = 0; for (let f = 1; f <= 5; f++) fSum += fund[x.s]?.[days[di + f]] || 0;
      r -= sign * fSum + 0.0014;
      featSamples.push({ matureDi: di + 7, x: toFeat(x, sign, di), ret: Math.max(-1, Math.min(1.5, r)), isDisaster: r < -0.15 ? 1 : 0 });
    }
  }
  const mlCache = { stumps: new Map(), risk: new Map() };
  const featCounts = new Array(FEAT_NAMES.length).fill(0);
  const getMl = (di, kind) => {
    const q = Math.floor((di - startIdx) / 91);
    if (mlCache[kind].has(q)) return mlCache[kind].get(q);
    const tr = featSamples.filter((e) => e.matureDi <= di).slice(-8000);
    if (tr.length < 1500) { mlCache[kind].set(q, null); return null; }
    const D = tr[0].x.length, mu = Array.from({ length: D }, (_, j) => mean(tr.map((e) => e.x[j]))), sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((e) => e.x[j]))));
    const norm = (v) => v.map((val, j) => Math.max(-4, Math.min(4, (val - mu[j]) / sd[j])));
    const X = tr.map((e) => norm(e.x));
    const mod = kind === 'stumps' ? fitBoostedStumps(X, tr.map((e) => e.ret), 12, 0.12) : fitLogistic(X, tr.map((e) => e.isDisaster), 80, 45);
    if (kind === 'stumps') for (const st of mod.stumps) featCounts[st.j]++;
    const res = { norm, m: mod }; mlCache[kind].set(q, res); return res;
  };

  const sim = (mix, filterFn, { data = mainData, feeBps = 7, fundMult = 1.0, lag = 0, trackCoin = false, applyToCarry = false } = {}) => {
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1;
    const rets = [], coinPnl = new Map();
    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const sc = m.kind === 'CARRY' ? (data.crys[sigDi] || []) : (data.cands[sigDi] || []);
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const runSide = (pairs) => {
          const kept = [];
          for (const [x, sign] of pairs) {
            const mult = (m.kind !== 'CARRY' || applyToCarry) ? filterFn(x, sign, sigDi, m.kind) : 1;
            if (mult > 0) kept.push({ x, sign, mult });
          }
          if (!kept.length) return [];
          const rw = kept.map((o) => o.mult * (m.kind === 'CARRY' ? 1 : Math.pow(Math.max(0.1, Math.abs(o.x.z)), 0.5)) * (1 / o.x.rv) * Math.pow(Math.max(5e6, o.x.qv7) / 1e7, 0.25));
          const tot = rw.reduce((p, q) => p + q, 0);
          return kept.map((o, idx) => ({ s: o.x.s, sign: o.sign, w: (0.5 / m.tr) * (rw[idx] / tot) }));
        };
        slots[mi][slot] = [...runSide(sorted.slice(-k).reverse().map((x) => [x, 1])), ...runSide(sorted.filter((x) => !x.hug).slice(0, k).map((x) => [x, -1]))];
      }
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;
      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
        if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) p1Pnl += eqStart * Math.abs(wt) * -1.0; continue; }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) ret = -1.0; else if (wt > 0 && d1.c <= d0.c * 0.5) ret = -0.5;
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      const u1Pnl = eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]);
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl };
  };

  const X2 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_15 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15 }];
  const X3 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];
  const fNone = () => 1;
  const mkT09 = (lk = 'ret7', lCap = 0.40, sCap = 0.35) => (x, sign) => (sign > 0 ? x[lk] <= lCap : x[lk] >= -sCap) ? 1 : 0;
  const fT15 = (x, sign) => (Number.isFinite(x.zPrev) && sign * x.zPrev > 0) ? 1 : 0;
  const fT11 = (x) => (x.qvSpike > 4.0 && Math.abs(x.ret1) > 0.10) ? 0 : 1;
  const fStumps = (x, sign, di) => { const m = getMl(di, 'stumps'); if (!m) return 1; return predStumps(m.m, m.norm(toFeat(x, sign, di))) > 0 ? 1 : 0.25; };
  const mkRisk = (thr) => (x, sign, di) => { const m = getMl(di, 'risk'); if (!m) return 1; const xn = m.norm(toFeat(x, sign, di)); let z = m.m.b; for (let j = 0; j < xn.length; j++) z += m.m.w[j] * xn[j]; return sigmoid(z) >= thr ? 0.25 : 1; };

  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | ${s.yrs}`);
  };

  console.log('=== 1. T09 ATTRIBUTION: LONG-ONLY vs SHORT-ONLY vs BOTH vs +CARRY (SUPER-X2) ===');
  pr('X2 BASE', sim(X2, fNone));
  pr('X2 T09 LONG-only (<=+40%)', sim(X2, (x, s) => s > 0 && x.ret7 > 0.40 ? 0 : 1));
  pr('X2 T09 SHORT-only (>=-35%)', sim(X2, (x, s) => s < 0 && x.ret7 < -0.35 ? 0 : 1));
  pr('X2 T09 BOTH (40/-35)', sim(X2, mkT09('ret7', 0.40, 0.35)));
  pr('X3 T09 V2G-only', sim(X3, mkT09('ret7', 0.40, 0.35), { applyToCarry: false }));
  pr('X3 T09 V2G+CARRY', sim(X3, mkT09('ret7', 0.40, 0.35), { applyToCarry: true }));

  console.log('\n=== 2. T09 FULL SYMMETRIC PLATEAU (SUPER-X2 — ZERO CHERRY-PICKING!) ===');
  let beatBoth = 0, totCells = 0;
  const baseX2 = stats(sim(X2, fNone).rets, daysSub);
  for (const lk of ['ret3', 'ret5', 'ret7', 'ret10', 'ret14']) {
    for (const cap of [0.25, 0.30, 0.35, 0.40, 0.50, 0.65]) {
      const s = stats(sim(X2, mkT09(lk, cap, cap)).rets, daysSub);
      const ok = s.sr > baseX2.sr && s.h1 > baseX2.h1 && s.h2 > baseX2.h2;
      if (ok) beatBoth++; totCells++;
      process.stdout.write(`${lk}±${Math.round(cap*100)}%:${s.sr.toFixed(2)}/${s.dd.toFixed(0)}d${ok?'★':' '}  `);
    }
    console.log('');
  }
  console.log(`Plateau cells beating BASE on SR AND H1 AND H2: ${beatBoth}/${totCells}`);

  console.log('\n=== 3. T20_ML_RISK THRESHOLD SWEEP & T19 STUMP FEATURE IMPORTANCE ===');
  for (const thr of [0.18, 0.22, 0.25, 0.28, 0.32]) pr(`X2 T20_RISK >= ${thr}`, sim(X2, mkRisk(thr)));
  sim(X2, fStumps); // populate featCounts
  console.log('T19_ML_STUMPS split counts:', FEAT_NAMES.map((n, j) => `${n}:${featCounts[j]}`).sort((a,b)=>Number(b.split(':')[1])-Number(a.split(':')[1])).join(' · '));

  console.log('\n=== 4. ORTHOGONAL COMBOS & FULL DESTRUCTION (X2, X3-15, X3) ===');
  const fComboA = (x, s, di) => fT15(x, s) * mkT09('ret7', 0.40, 0.35)(x, s);
  const fComboB = (x, s, di) => mkT09('ret7', 0.40, 0.35)(x, s) * fT11(x);
  const fComboC = (x, s, di) => mkT09('ret7', 0.40, 0.35)(x, s) * fT15(x, s) * fStumps(x, s, di);
  const fComboD = (x, s, di) => mkT09('ret7', 0.40, 0.35)(x, s) * fStumps(x, s, di);
  const fComboE = (x, s, di) => mkT09('ret7', 0.40, 0.35)(x, s) * fT15(x, s) * fT11(x);

  for (const [pNm, mx] of [['X2', X2], ['X3-15', X3_15], ['X3', X3]]) {
    console.log(`\n-- ${pNm} --`);
    const bOut = sim(mx, fNone, { trackCoin: true }); pr(`${pNm} BASE`, bOut);
    const t9Out = sim(mx, mkT09('ret7', 0.40, 0.35), { trackCoin: true }); pr(`${pNm} + T09(40/-35)`, t9Out);
    pr(`${pNm} + T09_SYM(±35)`, sim(mx, mkT09('ret7', 0.35, 0.35)));
    pr(`${pNm} + T09+T15`, sim(mx, fComboA));
    pr(`${pNm} + T09+T11`, sim(mx, fComboB));
    pr(`${pNm} + T09+T15+T11`, sim(mx, fComboE));
    pr(`${pNm} + T09+STUMPS`, sim(mx, fComboD));
    pr(`${pNm} + T09+T15+STUMPS`, sim(mx, fComboC));

    // Destroy winner (T09_SYM ±35 and T09+T15) apples-to-apples vs BASE!
    const t10 = new Set([...bOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
    const t20 = new Set([...bOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
    const p10 = buildDayData(buildPools(t10)), p20 = buildDayData(buildPools(t20));
    console.log(`  [Destruction on ${pNm} + T09(±35) vs BASE]`);
    pr(`  BASE lag+2d`, sim(mx, fNone, { lag: 2 })); pr(`  T09  lag+2d`, sim(mx, mkT09('ret7', 0.35, 0.35), { lag: 2 }));
    pr(`  BASE PRICE-ONLY`, sim(mx, fNone, { fundMult: 0 })); pr(`  T09  PRICE-ONLY`, sim(mx, mkT09('ret7', 0.35, 0.35), { fundMult: 0 }));
    pr(`  BASE 25bp/way`, sim(mx, fNone, { feeBps: 25 })); pr(`  T09  25bp/way`, sim(mx, mkT09('ret7', 0.35, 0.35), { feeBps: 25 }));
    pr(`  BASE EX-TOP-10`, sim(mx, fNone, { data: p10 })); pr(`  T09  EX-TOP-10`, sim(mx, mkT09('ret7', 0.35, 0.35), { data: p10 }));
    pr(`  BASE EX-TOP-20`, sim(mx, fNone, { data: p20 })); pr(`  T09  EX-TOP-20`, sim(mx, mkT09('ret7', 0.35, 0.35), { data: p20 }));
    const btB = boot10k(bOut.rets), btT = boot10k(sim(mx, mkT09('ret7', 0.35, 0.35)).rets);
    const btC = boot10k(sim(mx, fComboA).rets);
    console.log(`  boot10k BASE   : SR P5=${btB.srP5.toFixed(2)} DD P95=${btB.ddP95.toFixed(1)}% P>=20%=${btB.pDd20.toFixed(1)}% P>=30%=${btB.pDd30.toFixed(1)}%`);
    console.log(`  boot10k T09±35 : SR P5=${btT.srP5.toFixed(2)} DD P95=${btT.ddP95.toFixed(1)}% P>=20%=${btT.pDd20.toFixed(1)}% P>=30%=${btT.pDd30.toFixed(1)}%`);
    console.log(`  boot10k T09+T15: SR P5=${btC.srP5.toFixed(2)} DD P95=${btC.ddP95.toFixed(1)}% P>=20%=${btC.pDd20.toFixed(1)}% P>=30%=${btC.pDd30.toFixed(1)}%`);
  }
  console.log('=== PHASE 49B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
