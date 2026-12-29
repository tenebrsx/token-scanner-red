/**
 * PHASE 20 — DEEP STRUCTURAL DESTRUCTION OF `V2G` (`U1_SUPER_X2`, `M_total = 2,240`)
 *
 * Tests 3 genuinely untested structural axes across `696` zero-survivorship crypto perps (`2020-03..2026-12`):
 *   - Angle A: Long/Short side-weight asymmetry (`40/60..60/40`) on `V2G` (checks BTC beta & `2022`!)
 *              + `3-horizon` ENS (`14T q20 + 7T q15 + 3T q10`) + `vol-parity` (`7T` vs `3T`)
 *   - Angle B: Asymmetric quantiles (`qL/qS: 10/15, 15/10, 10/20, 20/10`) & asymmetric `wClv`
 *   - Angle C: Breadth-tiered `C1(DROP50, 48h)` crash sizing (`15%/25%/35%` & `20%/30%/40%` vs flat `20%`)
 *              under BOTH `7bp` and `100bp`/side crash slippage + `10k` bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2240;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };
const betaTo = (a, b) => { const ma = mean(a), mb = mean(b); let c = 0, vx = 0; for (let i = 0; i < a.length; i++) { c += (b[i] - mb) * (a[i] - ma); vx += (b[i] - mb) ** 2; } return vx > 0 ? c / vx : 0; };
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

function blockBoot(arr, sims = 10_000, blockLen = 20) {
  let s = 20261230 >>> 0; const rng = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
  const N = arr.length, dds = new Float64Array(sims), srs = new Float64Array(sims); let dd30 = 0;
  for (let b = 0; b < sims; b++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sq = 0, c = 0;
    while (c < N) { const st = Math.floor(rng() * (N - blockLen)); for (let k = 0; k < blockLen && c < N; k++) { const r = arr[st + k]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); sm += r; sq += r * r; c++; } }
    const mu = sm / N, sd = Math.sqrt(Math.max(0, (sq - N * mu * mu) / (N - 1)));
    dds[b] = dd * 100; srs[b] = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0; if (dds[b] >= 30) dd30++;
  }
  dds.sort(); srs.sort(); return { ddMed: pctile(dds, 0.5), ddP95: pctile(dds, 0.95), p30: dd30 / sims * 100, srP5: pctile(srs, 0.05) };
}

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [], m6 = [], byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); if (y <= '2023') h1.push(r); else h2.push(r); if (y >= '2021') m6.push(r);
    byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = [...byYr.entries()].sort().map(([y, v]) => `${y.slice(2)}:${((v - 1) * 100 >= 0 ? '+' : '') + ((v - 1) * 100).toFixed(0)}`).join(' ');
  return { eq, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), sr6y: srOf(m6), yrs };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const allow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json', '')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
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
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const btcR = dsOut.map((_, rel) => { const i = s0 + rel; return btc.pc[i - 1] > 0 && btc.pc[i] > 0 ? btc.pc[i] / btc.pc[i - 1] - 1 : 0; });

  const bRob = (fld) => {
    const zm = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3e6 && Number.isFinite(alts[k][fld][i])) pv.push([alts[k][fld][i], k]);
      if (pv.length >= 8) { const vs = pv.map(x => x[0]), m = median(vs), mad = Math.max(1e-5, median(vs.map(v => Math.abs(v - m))) * 1.4826); for (const [v, k] of pv) zm[k][i] = Math.max(-4, Math.min(4, (v - m) / mad)); }
    }
    return [3, 7, 21].map(hl => { const dc = Math.exp(-Math.LN2 / hl); return alts.map((_, k) => { const src = zm[k], out = new Float32Array(D).fill(NaN); let n = 0, d = 0, c = 0; for (let i = 0; i < D; i++) { n *= dc; d *= dc; if (Number.isFinite(src[i])) { n += src[i]; d += 1; c++; } if (c >= Math.min(7, hl) && d > 0) out[i] = n / d; } return out; }); });
  };
  const zC = bRob('cvd'), zL = bRob('clv');
  const tri = (t, k, i) => (Number.isFinite(t[0][k][i]) && Number.isFinite(t[1][k][i]) && Number.isFinite(t[2][k][i])) ? (0.25 * t[0][k][i] + 0.5 * t[1][k][i] + 0.25 * t[2][k][i]) : null;
  const rvC = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { let b = rvC[k][i]; if (b < 0) { const pc = alts[k].pc, rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1])); b = rvC[k][i] = rs.length >= 10 ? std(rs) : 0.05; } return Math.max(0.03, b); };
  const bRv = (i) => { const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1])); return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03; };

  function runV2({ qL = 0.15, qS = 0.15, holdD = 7, longWt = 0.50, wClvL = 0.15, wClvS = 0.15 } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    const sigSide = (k, i, wc) => { const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : (1 - wc) * a + wc * b; };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) {
          const rk = sigSide(lg.k, i, lg.w > 0 ? wClvL : wClvS);
          if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const sl = i % holdD, ps = trs[sl], plL = [], plS = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (i - s.fp < 14 || !(s.pc[i] > 0) || s.pqv[i] < 3e6) continue;
        const vL = sigSide(k, i, wClvL), vS = sigSide(k, i, wClvS); if (vL == null || vS == null) continue;
        let q = 0; for (let u = i - 6; u <= i; u++) if (u >= 0) q += s.pqv[u] || 0;
        plL.push({ k, s, q7: q / 7, v: vL }); plS.push({ k, s, q7: q / 7, v: vS });
      }
      plL.sort((a, b) => b.q7 - a.q7); plS.sort((a, b) => b.q7 - a.q7);
      const topL = plL.slice(0, 75), topS = plS.slice(0, 75), gs = Math.min(1, 0.04 / bRv(i));
      if (topL.length >= 20) {
        topL.sort((a, b) => b.v - a.v); topS.sort((a, b) => a.v - b.v);
        const kpL = Math.max(2, Math.floor(topL.length * qL)), kpS = Math.max(2, Math.floor(topS.length * qS));
        const pk = x => { let m = x.s.pc[i]; for (let u = Math.max(0, i - 20); u <= i; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[i] >= m * 0.95; };
        let lo, sh;
        if (ps.length) {
          const bL = Math.max(kpL + 1, Math.floor(topL.length * 0.25)), bS = Math.max(kpS + 1, Math.floor(topS.length * 0.25));
          const pL = new Set(ps.filter(l => !l.cl && l.w > 0).map(l => l.sym)), pS = new Set(ps.filter(l => !l.cl && l.w < 0).map(l => l.sym));
          const kS = topS.filter((x, ix) => pS.has(x.s.sym) && ix < bS && !pk(x)), kL = topL.filter((x, ix) => pL.has(x.s.sym) && ix < bL);
          const sSet = new Set(kS.map(x => x.s.sym)), lSet = new Set(kL.map(x => x.s.sym));
          sh = [...kS]; for (const x of topS) { if (sh.length >= kpS) break; if (!sSet.has(x.s.sym) && !pk(x)) { sh.push(x); sSet.add(x.s.sym); } }
          lo = [...kL]; for (const x of topL) { if (lo.length >= kpL) break; if (!lSet.has(x.s.sym) && !sSet.has(x.s.sym)) { lo.push(x); lSet.add(x.s.sym); } }
        } else { sh = topS.filter(x => !pk(x)).slice(0, kpS); lo = topL.slice(0, kpL); }
        const rw = l => l.map(x => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, i)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0), sw = (1 / holdD) * gs, lgs = [];
        lo.forEach((x, ix) => { const w = ls > 0 ? longWt * sw * lr[ix] / ls : 0; if (w > 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        sh.forEach((x, ix) => { const w = ss > 0 ? -(1 - longWt) * sw * sr[ix] / ss : 0; if (w < 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        trs[sl] = lgs;
      } else trs[sl] = [];
      const cw = new Map(); for (const tr of trs) for (const l of tr) if (!l.cl) cw.set(l.sym, (cw.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, cw });
    }
    const out = [], pw = new Map();
    for (const r of rows) {
      let to = 0; const ew = new Map();
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) { const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a); if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); } }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * 0.0007);
    }
    return out;
  }

  function buildC1(rtBps = 7, tierFn = () => 0.20) {
    const rArr = new Float64Array(dsOut.length), capArr = new Float64Array(dsOut.length);
    let rem = 0, syms = [], curCap = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (rem > 0) {
        let er = 0; for (const s of syms) { const p0 = s.pc[i - 1], p1 = s.pc[i]; if (p0 > 0 && p1 > 0) er += (1 / syms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0))); else if (i > s.lastP) er += (1 / syms.length) * (-0.5); }
        rArr[rel] = 0.5 * er; capArr[rel] = curCap; rem--; if (rem === 0) rArr[rel] -= 0.5 * (rtBps / 10_000);
      } else {
        let act = 0, fl = 0; const cand = [];
        for (const s of alts) if (s.pqv[i - 1] >= 1e6 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) { act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1; if (r24 <= -0.15) { fl++; cand.push({ s, r24 }); } }
        const br = act >= 15 ? fl / act : 0;
        if (br >= 0.15) { cand.sort((a, b) => a.r24 - b.r24); syms = cand.slice(0, 50).map(x => x.s); rem = 2; curCap = tierFn(br); rArr[rel] = -0.5 * (rtBps / 10_000); capArr[rel] = curCap; }
      }
    }
    return { rArr, capArr };
  }
  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    for (const m of ms) { if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue; let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok; const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1])); const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6; const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0; tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0)); }
    t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
  }
  const u1 = (p1R, cObj) => {
    const out = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0;
      const pr = cSc * cObj.rArr[rel] + tSc * t1R[rel] + pP * p1R[rel];
      const nC = cObj.capArr[rel], nT = Math.min(0.20, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      out.push(pr - Math.abs(nP - pP) * 0.0007 - Math.abs(nC - pC) * 0.0007);
      pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel];
    }
    return out;
  };
  const fmt = (lbl, arr, withBoot = false) => {
    const s = stats(arr, dsOut), bt = withBoot ? blockBoot(arr) : null;
    const bStr = bt ? ` | P30:${bt.p30.toFixed(1)}% SRP5:${bt.srP5.toFixed(2)}` : '';
    console.log(`  ${lbl.padEnd(32)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) β:${betaTo(arr, btcR).toFixed(3)}${bStr} | ${s.yrs}`);
  };

  console.log('=== ANGLE A: LONG/SHORT ASYMMETRY & 3-HORIZON ENS (`P1 V2G` STANDALONE) ===');
  const p7 = runV2({ qL: 0.15, qS: 0.15, holdD: 7 }), p3 = runV2({ qL: 0.10, qS: 0.10, holdD: 3 }), p14 = runV2({ qL: 0.20, qS: 0.20, holdD: 14 });
  const baseEns = p7.map((x, i) => 0.5 * x + 0.5 * p3[i]);
  fmt('BASE 50/50 (7T+3T)', baseEns);
  fmt('3-HORIZON (14T+7T+3T eq)', p14.map((x, i) => (x + p7[i] + p3[i]) / 3));
  fmt('3-HORIZON (20/40/40)', p14.map((x, i) => 0.2 * x + 0.4 * p7[i] + 0.4 * p3[i]));
  for (const lw of [0.40, 0.45, 0.55, 0.60]) {
    const a = runV2({ qL: 0.15, qS: 0.15, holdD: 7, longWt: lw });
    const b = runV2({ qL: 0.10, qS: 0.10, holdD: 3, longWt: lw });
    fmt(`longWt=${Math.round(lw * 100)}/${Math.round((1 - lw) * 100)}`, a.map((x, i) => 0.5 * x + 0.5 * b[i]));
  }

  console.log('\n=== ANGLE B: ASYMMETRIC QUANTILES & `wClv` (`P1 V2G` STANDALONE) ===');
  for (const [ql, qs] of [[0.10, 0.15], [0.15, 0.10], [0.10, 0.20], [0.20, 0.10]]) {
    const a = runV2({ qL: ql, qS: qs, holdD: 7 });
    const b = runV2({ qL: Math.max(0.08, ql - 0.05), qS: Math.max(0.08, qs - 0.05), holdD: 3 });
    fmt(`qL=${Math.round(ql * 100)}%/qS=${Math.round(qs * 100)}% (7T+3T)`, a.map((x, i) => 0.5 * x + 0.5 * b[i]));
  }
  for (const [wl, ws] of [[0.25, 0.05], [0.05, 0.25], [0.20, 0.20], [0.00, 0.20]]) {
    const a = runV2({ holdD: 7, wClvL: wl, wClvS: ws });
    const b = runV2({ qL: 0.10, qS: 0.10, holdD: 3, wClvL: wl, wClvS: ws });
    fmt(`wClv L=${wl.toFixed(2)}/S=${ws.toFixed(2)}`, a.map((x, i) => 0.5 * x + 0.5 * b[i]));
  }

  console.log('\n=== ANGLE C: BREADTH-TIERED `C1` CRASH SIZING (`SUPER-X2` + 100bp CRASH SLIPPAGE) ===');
  for (const [nm, fn] of [
    ['FLAT 20% (LIVE)', () => 0.20],
    ['TIER 15/25/35%', br => br >= 0.40 ? 0.35 : (br >= 0.25 ? 0.25 : 0.15)],
    ['TIER 20/30/40%', br => br >= 0.40 ? 0.40 : (br >= 0.25 ? 0.30 : 0.20)],
    ['TIER 20/35/50%', br => br >= 0.40 ? 0.50 : (br >= 0.25 ? 0.35 : 0.20)],
    ['LINEAR br (cap 40%)', br => Math.min(0.40, br * 1.2)]
  ]) {
    fmt(`${nm} (7bp)`, u1(baseEns, buildC1(7, fn)), true);
    fmt(`${nm} (100bp)`, u1(baseEns, buildC1(100, fn)));
  }
  console.log('=== PHASE 20 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
