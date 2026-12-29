/**
 * PHASE 28 — STRICT NESTED WALK-FORWARD (`2022..2026` BLIND SELECT `(topN, wClv)` FROM PAST ONLY!)
 * + FRACTIONAL-KELLY / GROSS-EXPOSURE SENSITIVITY (`0.5x .. 2.0x`, ANALYTICAL ONLY)
 * + `S3`-STYLE `2`-DAY-LAGGED FULL `SUPER-X2` CHECK (`lag2d` + `20bp` + `50bp`)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2660;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [];
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    if (ds[i] <= '2023-12-31') h1.push(r); else h2.push(r);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  return { eq, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr: computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL }).srAnn, h1: srOf(h1), h2: srOf(h2) };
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

  function runV2(qFrac, holdD, { topN = 75, wClv = 0.15, lagD = 0, feeBps = 7 } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => { if (i < 0) return null; const a = tri(zC, k, i); if (a == null) return null; if (wClv === 0) return a; const b = tri(zL, k, i); return b == null ? a : (1 - wClv) * a + wClv * b; };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) { const rk = sigFn(lg.k, si); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1); }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const sl = i % holdD, ps = trs[sl], pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (si < 14 || si - s.fp < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3e6) continue;
        const p = sigFn(k, si); if (p == null) continue; let q = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(0, topN), gs = Math.min(1, 0.04 / bRv(si));
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
        const pk = (x) => { let m = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[si] >= m * 0.95; };
        let sh = top.filter((x) => !pk(x)).slice(0, kp), lo = [...top].reverse().slice(0, kp);
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && l.w > 0).map((l) => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk);
          const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        }
        const rw = (l) => l.map((x) => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, si)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0);
        const sw = (1 / holdD) * gs, lgs = [];
        lo.forEach((x, ix) => { const w = ls > 0 ? 0.5 * sw * lr[ix] / ls : 0; if (w > 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        sh.forEach((x, ix) => { const w = ss > 0 ? -0.5 * sw * sr[ix] / ss : 0; if (w < 0) lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); });
        trs[sl] = lgs;
      } else trs[sl] = [];
      const cw = new Map(); for (const tr of trs) for (const l of tr) if (!l.cl) cw.set(l.sym, (cw.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, cw });
    }
    const out = [], pw = new Map();
    for (const r of rows) {
      let to = 0; const ew = new Map();
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) { const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a); if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); } }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * (feeBps / 10_000));
    }
    return out;
  }

  // Grid of 9 parameter cells: topN {50, 75, 100} x wClv {0.0, 0.15, 0.25}
  const grid = [];
  for (const topN of [50, 75, 100]) {
    for (const wClv of [0.0, 0.15, 0.25]) {
      const a = runV2(0.15, 7, { topN, wClv }), b = runV2(0.10, 3, { topN, wClv });
      grid.push({ name: `N${topN}_C${(wClv*100).toFixed(0)}`, topN, wClv, r: a.map((x, i) => 0.5 * x + 0.5 * b[i]) });
    }
  }
  console.log('=== 1. STRICT EXPANDING WALK-FORWARD (`2022..2026`, SELECT `(topN, wClv)` FROM PAST ONLY) ===');
  const wfOut = [], wfDs = [], liveRef = grid.find((g) => g.name === 'N75_C15').r;
  for (const yr of ['2022','2023','2024','2025','2026']) {
    const trIdx = dsOut.map((d, i) => d.slice(0, 4) < yr ? i : -1).filter((i) => i >= 0);
    const teIdx = dsOut.map((d, i) => d.slice(0, 4) === yr ? i : -1).filter((i) => i >= 0);
    const best = [...grid].sort((a, b) => srOf(trIdx.map((i) => b.r[i])) - srOf(trIdx.map((i) => a.r[i])))[0];
    const yrR = teIdx.map((i) => best.r[i]);
    const fixR = teIdx.map((i) => liveRef[i]);
    wfOut.push(...yrR); wfDs.push(...teIdx.map((i) => dsOut[i]));
    console.log(`  Blind ${yr}: picked ${best.name.padEnd(8)} (train SR ${srOf(trIdx.map(i=>best.r[i])).toFixed(2)}) -> OOS SR ${srOf(yrR).toFixed(2)} | Live fixed N75_C15 SR ${srOf(fixR).toFixed(2)}`);
  }
  const wfS = stats(wfOut, wfDs), fxIdx = dsOut.map((d, i) => d >= '2022-01-01' ? i : -1).filter((i) => i >= 0);
  const fxS = stats(fxIdx.map((i) => liveRef[i]), wfDs);
  console.log(`  5Y COMBINED BLIND WF : $${wfS.eq.toFixed(0).padStart(8)} (${wfS.cagr.toFixed(1)}%) DD:${wfS.dd.toFixed(1)}% SR:${wfS.sr.toFixed(2)}`);
  console.log(`  5Y FIXED LIVE N75_C15: $${fxS.eq.toFixed(0).padStart(8)} (${fxS.cagr.toFixed(1)}%) DD:${fxS.dd.toFixed(1)}% SR:${fxS.sr.toFixed(2)}`);

  // C1 & T1 for SUPER-X2 full S3-lagged & leverage sensitivity
  const c1R = new Float64Array(dsOut.length), c1A = new Uint8Array(dsOut.length);
  { let rem = 0, syms = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (rem > 0) { let er = 0; for (const s of syms) { const p0 = s.pc[i - 1], p1 = s.pc[i]; if (p0 > 0 && p1 > 0) er += (1 / syms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0))); else if (i > s.lp) er += (1 / syms.length) * (-0.5); } c1R[rel] = 0.5 * er; c1A[rel] = 1; rem--; if (rem === 0) c1R[rel] -= 0.00035; }
      else { let act = 0, fl = 0; const cand = []; for (const s of alts) if (s.pqv[i - 1] >= 1e6 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) { act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1; if (r24 <= -0.15) { fl++; cand.push({ s, r24 }); } } if (act >= 15 && fl / act >= 0.15) { cand.sort((a, b) => a.r24 - b.r24); syms = cand.slice(0, 50).map((x) => x.s); rem = 2; c1R[rel] = -0.00035; c1A[rel] = 1; } }
    }
  }
  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map((s) => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    for (const m of ms) { if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue; let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok; const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1])); const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6; const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0; tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0)); }
    t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
  }
  const simU1 = (p1R) => { const out = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0; for (let rel = 0; rel < dsOut.length; rel++) { const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0; const pr = cSc * c1R[rel] + tSc * t1R[rel] + pP * p1R[rel]; const nC = c1A[rel] ? 0.20 : 0, nT = Math.min(0.20, t1W[rel]), nP = Math.max(0, 1 - nC - nT); out.push(pr - Math.abs(nP - pP) * 0.0007 - (nC !== pC ? 0.00014 : 0)); pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel]; } return out; };
  const l2A = runV2(0.15, 7, { lagD: 2 }), l2B = runV2(0.10, 3, { lagD: 2 });
  const l2f50A = runV2(0.15, 7, { lagD: 2, feeBps: 50 }), l2f50B = runV2(0.10, 3, { lagD: 2, feeBps: 50 });

  console.log('\n=== 2. `SUPER-X2` WORST-CASE `lag2d + 50bp` & ANALYTICAL `GROSS` RISK DIAL (`0.5x..2.0x`) ===');
  const sL2 = stats(simU1(l2A.map((x, i) => 0.5 * x + 0.5 * l2B[i])), dsOut);
  const sL2F = stats(simU1(l2f50A.map((x, i) => 0.5 * x + 0.5 * l2f50B[i])), dsOut);
  console.log(`  S3 lag2d +  7bp fee: $${sL2.eq.toFixed(0).padStart(9)} (${sL2.cagr.toFixed(1)}%) DD:${sL2.dd.toFixed(1)}% SR:${sL2.sr.toFixed(2)} (${sL2.h1.toFixed(2)}/${sL2.h2.toFixed(2)})`);
  console.log(`  S3 lag2d + 50bp fee: $${sL2F.eq.toFixed(0).padStart(9)} (${sL2F.cagr.toFixed(1)}%) DD:${sL2F.dd.toFixed(1)}% SR:${sL2F.sr.toFixed(2)} (${sL2F.h1.toFixed(2)}/${sL2F.h2.toFixed(2)})`);
  const uxBase = simU1(liveRef);
  const muD = mean(uxBase), varD = std(uxBase) ** 2;
  console.log(`  Analytical Full-Kelly = ${(muD / varD).toFixed(2)}x | 1/4-Kelly = ${(0.25 * muD / varD).toFixed(2)}x | 1/8-Kelly = ${(0.125 * muD / varD).toFixed(2)}x (LIVE CAP = 1.00x!)`);
  for (const lev of [0.5, 0.75, 1.0, 1.25, 1.5, 2.0]) {
    const s = stats(uxBase.map((r) => r * lev - (lev > 1 ? (lev - 1) * 0.0002 : 0)), dsOut); // incl. borrow cost if >1x
    console.log(`  Gross ${lev.toFixed(2)}x (analytical): $${s.eq.toFixed(0).padStart(10)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)}`);
  }
  console.log('=== PHASE 28 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
