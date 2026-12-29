/**
 * PHASE 24B — TRUE CAPACITY WALL (`$10k .. $25M`), COHORT ATTRIBUTION (`TOP25` vs `MID 25-75`
 * vs `NEW LISTINGS`), & GLOBAL FUNDING-SIGN STRESS TEST (`7Y` `mega_7y`)
 *
 * Uses square-root market-impact law: `costBps(orderUsd) = baseBps + k * sqrt(orderUsd / dailyQvUsd) * 10000`
 * (k = 0.08 calibrated conservatively to crypto mid-cap perp L2 books + explicit live `safe20` check!).
 * Notice: `orderUsd` scales with REAL compounded equity (`$10k .. $25M`), NOT constant % bps!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2480;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };

function stats(arr, ds, initEq = 10_000) {
  let eq = initEq, pk = initEq, dd = 0; const h1 = [], h2 = [];
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    if (ds[i].slice(0, 4) <= '2023') h1.push(r); else h2.push(r);
  }
  const cagr = (Math.pow(eq / initEq, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  return { eq, cagr, dd, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const allow = new Set((await fs.readdir(OLD_CRYPTO)).filter((x) => x.endsWith('.json')).map((x) => x.replace('.json', '')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !allow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let fp = D, lp = -1;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < fp) fp = i; if (i > lp) lp = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, fp, lp };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map((a) => [a.sym, a]));

  const bRob = (fld) => {
    const zm = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3e6 && Number.isFinite(alts[k][fld][i])) pv.push([alts[k][fld][i], k]);
      if (pv.length >= 8) { const vs = pv.map((x) => x[0]), m = median(vs), mad = Math.max(1e-5, median(vs.map((v) => Math.abs(v - m))) * 1.4826); for (const [v, k] of pv) zm[k][i] = Math.max(-4, Math.min(4, (v - m) / mad)); }
    }
    return [3, 7, 21].map((hl) => { const dc = Math.exp(-Math.LN2 / hl); return alts.map((_, k) => { const src = zm[k], out = new Float32Array(D).fill(NaN); let n = 0, d = 0, c = 0; for (let i = 0; i < D; i++) { n *= dc; d *= dc; if (Number.isFinite(src[i])) { n += src[i]; d += 1; c++; } if (c >= Math.min(7, hl) && d > 0) out[i] = n / d; } return out; }); });
  };
  const zC = bRob('cvd'), zL = bRob('clv');
  const tri = (t, k, i) => (Number.isFinite(t[0][k][i]) && Number.isFinite(t[1][k][i]) && Number.isFinite(t[2][k][i])) ? (0.25 * t[0][k][i] + 0.5 * t[1][k][i] + 0.25 * t[2][k][i]) : null;
  const rvC = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { let b = rvC[k][i]; if (b < 0) { const pc = alts[k].pc, rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1])); b = rvC[k][i] = rs.length >= 10 ? std(rs) : 0.05; } return Math.max(0.03, b); };
  const bRv = (i) => { const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1])); return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03; };
  const sigFn = (k, i) => { const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : 0.85 * a + 0.15 * b; };

  function runV2Cap({ qFrac = 0.15, holdD = 7, minQv = 3e6, sliceStart = 0, sliceEnd = 75, minAgeD = 14, maxAgeD = 99999, initEq = 10_000, useSqrtImpact = false, kImp = 0.10, fundMult = 1.0, baseBps = 2.0, fixedEqScale = false } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0) * fundMult; const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) { const rk = sigFn(lg.k, i); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1); }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const sl = i % holdD, ps = trs[sl], pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k], age = i - s.fp;
        if (i < 14 || age < minAgeD || age > maxAgeD || !(s.pc[i] > 0) || s.pqv[i] < minQv) continue;
        const p = sigFn(k, i); if (p == null) continue; let q = 0; for (let u = i - 6; u <= i; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7);
      const top = pl.slice(sliceStart, sliceEnd), gs = Math.min(1, 0.04 / bRv(i));
      if (top.length >= 10) {
        top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
        const pk = (x) => { let m = x.s.pc[i]; for (let u = Math.max(0, i - 20); u <= i; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[i] >= m * 0.95; };
        let sh, lo;
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && l.w > 0).map((l) => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk);
          const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        } else { sh = top.filter((x) => !pk(x)).slice(0, kp); lo = [...top].reverse().slice(0, kp); }
        const rw = (l) => l.map((x) => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, i)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0);
        const sw = (1 / holdD) * gs, lgs = [];
        lo.forEach((x, ix) => { const w = ls > 0 ? 0.5 * sw * lr[ix] / ls : 0; if (w > 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        sh.forEach((x, ix) => { const w = ss > 0 ? -0.5 * sw * sr[ix] / ss : 0; if (w < 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        trs[sl] = lgs;
      } else trs[sl] = [];
      const cw = new Map(); for (const tr of trs) for (const l of tr) if (!l.cl) cw.set(l.sym, (cw.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ i, raw, cw });
    }
    const out = [], pw = new Map(); let eq = initEq, sumImpBps = 0, nImp = 0;
    for (const r of rows) {
      let fc = 0; const ew = new Map();
      const capEq = fixedEqScale ? initEq : eq; // non-compounding capacity snapshot at fixed AUM!
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) {
        const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a);
        if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a);
        else {
          if (dw > 0) {
            if (useSqrtImpact) {
              const s = bySym.get(k); const qv = Math.max(1e6, s?.pqv[r.i] || 3e6);
              const ordUsd = dw * capEq;
              // Square-root Kyle/AC market impact (maker 2bp base + sqrt impact; cap 300bp)
              const bps = Math.min(300, baseBps + kImp * Math.sqrt(ordUsd / qv) * 10_000);
              fc += dw * (bps / 10_000); sumImpBps += bps; nImp++;
            } else fc += dw * 0.0007;
          }
          if (b !== 0) ew.set(k, b);
        }
      }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v);
      const nr = r.raw - fc; out.push(nr); eq *= Math.max(0.001, 1 + nr);
    }
    return { out, avgImpBps: nImp ? sumImpBps / nImp : 0 };
  }

  const ens = (o = {}) => {
    const a = runV2Cap({ qFrac: 0.15, holdD: 7, ...o });
    const b = runV2Cap({ qFrac: 0.10, holdD: 3, ...o });
    return { out: a.out.map((x, i) => 0.5 * x + 0.5 * b.out[i]), avgImpBps: 0.5 * (a.avgImpBps + b.avgImpBps) };
  };

  console.log('=== 1. FIXED-AUM CAPACITY CURVE (`P1 V2G`, SQRT IMPACT `2bp + 0.10*sqrt(ord/QV)`, NON-COMPOUNDING) ===');
  for (const aum of [10_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000, 25_000_000, 50_000_000]) {
    const r = ens({ initEq: aum, useSqrtImpact: true, fixedEqScale: true, kImp: 0.10, baseBps: 2.0 });
    const s = stats(r.out, dsOut, 10_000);
    const annDollarAtAum = aum * mean(r.out) * 365;
    console.log(`  AUM $${(aum/1e6 >= 1 ? (aum/1e6).toFixed(0)+'M' : (aum/1000).toFixed(0)+'k').padStart(4)} | avg1w:${r.avgImpBps.toFixed(1).padStart(5)}bp | Ann$/yr:$${(annDollarAtAum/1e6).toFixed(2).padStart(5)}M | SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) DD:${s.dd.toFixed(1)}%`);
  }

  console.log('\n=== 2. COHORT ATTRIBUTION: WHERE DOES `V2G` ALPHA ACTUALLY LIVE? ===');
  for (const [nm, o] of [
    ['FULL TOP-75 (LIVE V2G)', { sliceStart: 0, sliceEnd: 75, minQv: 3e6 }],
    ['TOP-25 MEGA-CAPS ONLY',  { sliceStart: 0, sliceEnd: 25, minQv: 3e6 }],
    ['MID-CAPS #25-75 ONLY',   { sliceStart: 25, sliceEnd: 75, minQv: 3e6 }],
    ['MIN QV $25M (TOP-75)',   { sliceStart: 0, sliceEnd: 75, minQv: 25e6 }],
    ['MIN QV $50M (TOP-75)',   { sliceStart: 0, sliceEnd: 75, minQv: 50e6 }],
    ['VETERANS (AGE >= 365d)', { sliceStart: 0, sliceEnd: 75, minAgeD: 365 }],
    ['YOUNGER (AGE 14-365d)',  { sliceStart: 0, sliceEnd: 75, minAgeD: 14, maxAgeD: 365 }]
  ]) {
    const s = stats(ens(o).out, dsOut);
    console.log(`  ${nm.padEnd(24)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)})`);
  }

  console.log('\n=== 3. GLOBAL FUNDING-SIGN STRESS TEST (`0x` / `-1x` INVERTED / `2x` FUNDING) ===');
  for (const [nm, fm] of [['FUNDING 2.0x', 2.0], ['FUNDING 1.0x (LIVE)', 1.0], ['FUNDING 0.0x (PRICE ONLY)', 0.0], ['FUNDING -0.5x (REVERSED)', -0.5], ['FUNDING -1.0x (FULL INVERT)', -1.0]]) {
    const s = stats(ens({ fundMult: fm }).out, dsOut);
    console.log(`  ${nm.padEnd(28)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)})`);
  }
  console.log('=== PHASE 24B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
