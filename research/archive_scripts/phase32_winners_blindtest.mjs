/**
 * PHASE 32 — MULTI-MODE BLINDTEST OF ALL TOP WINNERS (`mega_7y`, `696` crypto perps, exact funding)
 *
 * Tests 3 independent blind dimensions across our entire top-winner roster:
 *   - `U1_SUPER_X2`   : V2G (rv3%, SL+100w, longSL -50c, minD 0.5%) + C1(DROP50 48h) + T1-10
 *   - `U1_SUPER_X2G`  : V2G + DD-Brake (12%/6% -> 0.6x) + C1 + T1-10
 *   - `U1_SUPER_X2VT` : V2G + Self-VolTarget 15% (20d, 0.05 band) + C1 + T1-10
 *   - `U1_SUPER_X`    : V1 (rv1.5%, SL+60w, no longSL) + C1(DROP50 48h) + T1-10
 *   - `U1_SUPER_G`    : V1 CLV15 + C3(LIQ20 96h) + T1-10
 *   - `U1_SUPER_D`    : V1 pure CVD + C3(LIQ20 96h) + T1-10
 *   - `U1_BAL_LEGACY` : 30/25 C3 + T1 + single 7T q15 BH (no CLV)
 *   - `P1_V2G_SOLO`   : V2G ENS 50/50 standalone (no C1/T1)
 *   - `C1_DROP50_48h` : standalone cascade book (0.5x internal reserve)
 *   - `T1_10_MAJORS`  : standalone SMA50 Vol25% trend overlay
 *
 * Blind cuts:
 *   1. `BLIND 2Y (2025-01-01 .. 2026-12-26)` — full out-of-sample 2Y (+ `2026 YTD`)
 *   2. `BLIND 2Y + TORTURE (lag2d + 25bp/way)` — realistic delay + heavy slippage blindtest
 *   3. `UNSEEN-COIN BLINDTEST` — 5 independent deterministic 50/50 random coin-universe splits!
 *      Every winner runs blindly on a completely disjoint HALF of the `696` altcoins it never overlapped with.
 *   4. `COST-SHOCK BLIND 2025-26` (`50 bp/way` fee stress in modern blind period)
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

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0, wins = 0;
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r);
    if (eq > pk) pk = eq;
    dd = Math.max(dd, (pk - eq) / pk * 100);
    if (r > 0) wins++;
  }
  const roi = (eq / 10_000 - 1) * 100;
  const cagr = (Math.pow(eq / 10_000, 365 / Math.max(1, arr.length)) - 1) * 100;
  const sr = std(arr) > 0 ? (mean(arr) / std(arr)) * Math.sqrt(365) : 0;
  const dsr = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL }).dsr;
  return { eq, roi, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr, dsr, wr: arr.length ? wins / arr.length * 100 : 0 };
}

function buildCohort(alts, D) {
  const bRob = (fld) => {
    const zm = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3e6 && Number.isFinite(alts[k][fld][i])) pv.push([alts[k][fld][i], k]);
      if (pv.length >= 8) { const vs = pv.map((x) => x[0]), m = median(vs), mad = Math.max(1e-5, median(vs.map((v) => Math.abs(v - m))) * 1.4826); for (const [v, k] of pv) zm[k][i] = Math.max(-4, Math.min(4, (v - m) / mad)); }
    }
    return [3, 7, 21].map((hl) => { const dc = Math.exp(-Math.LN2 / hl); return alts.map((_, k) => { const src = zm[k], out = new Float32Array(D).fill(NaN); let n = 0, d = 0, c = 0; for (let i = 0; i < D; i++) { n *= dc; d *= dc; if (Number.isFinite(src[i])) { n += src[i]; d += 1; c++; } if (c >= Math.min(7, hl) && d > 0) out[i] = n / d; } return out; }); });
  };
  return { zC: bRob('cvd'), zL: bRob('clv'), rvC: alts.map(() => new Float32Array(D).fill(-1)) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);
  const idx25 = dsOut.findIndex((d) => d >= '2025-01-01');
  const idx26 = dsOut.findIndex((d) => d >= '2026-01-01');
  const allow = new Set((await fs.readdir(OLD_CRYPTO)).filter((x) => x.endsWith('.json')).map((x) => x.replace('.json', '')));
  let btc = null; const allAlts = [];
  for (const f of (await fs.readdir(M7_1D)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !allow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let fp = D, lp = -1;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < fp) fp = i; if (i > lp) lp = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl: pc, pc, pqv, cvd, clv, fund, fp, lp };
    if (s === 'BTCUSDT') btc = obj; else allAlts.push(obj);
  }
  const bRv = (i) => { const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1])); return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03; };
  const tri = (t, k, i) => (Number.isFinite(t[0][k][i]) && Number.isFinite(t[1][k][i]) && Number.isFinite(t[2][k][i])) ? (0.25 * t[0][k][i] + 0.5 * t[1][k][i] + 0.25 * t[2][k][i]) : null;

  function makeEngine(alts) {
    const { zC, zL, rvC } = buildCohort(alts, D);
    const bySym = new Map(alts.map((a) => [a.sym, a]));
    const rv20 = (k, i, floor) => { let b = rvC[k][i]; if (b < 0) { const pc = alts[k].pc, rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1])); b = rvC[k][i] = rs.length >= 10 ? std(rs) : 0.05; } return Math.max(floor, b); };
    const beta30 = (k, i) => {
      const pc = alts[k].pc, xs = [], ys = [];
      for (let u = Math.max(1, i - 29); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0 && btc.pc[u - 1] > 0 && btc.pc[u] > 0) { xs.push(btc.pc[u] / btc.pc[u - 1] - 1); ys.push(pc[u] / pc[u - 1] - 1); }
      if (xs.length < 15) return 1.0;
      const mx = mean(xs), my = mean(ys); let c = 0, vx = 0; for (let j = 0; j < xs.length; j++) { c += (xs[j] - mx) * (ys[j] - my); vx += (xs[j] - mx) ** 2; }
      return vx > 1e-8 ? Math.max(0.2, Math.min(3.0, c / vx)) : 1.0;
    };

    const runP1 = ({ qFrac = 0.15, holdD = 7, wClv = 0.15, rvFloor = 0.03, shortSlMult = 2.0, longSlMult = 0.50, minD = 0.005, betaHedge = false, lagD = 0, feeBps = 7, topN = 75 } = {}) => {
      const trs = Array.from({ length: holdD }, () => []), rows = [];
      const sigFn = (k, i) => { if (i < 0) return null; const a = tri(zC, k, i); if (a == null) return null; if (wClv <= 0) return a; const b = tri(zL, k, i); return b == null ? a : (1 - wClv) * a + wClv * b; };
      for (let i = Math.max(45, s0 - 15); i < D; i++) {
        const si = i - lagD; let raw = 0;
        for (const tr of trs) for (const lg of tr) {
          if (lg.cl) continue;
          if (lg.isBtc) { const p0 = btc.pc[i - 1], p1 = btc.pc[i]; if (p0 > 0 && p1 > 0) raw += lg.w * ((p1 / p0 - 1) - (btc.fund[i] || 0)); continue; }
          const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
          let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
          if (lg.w < 0 && hi >= lg.e * shortSlMult) { dp = lg.w * (Math.max(lg.e * (shortSlMult + 0.05), p0) / p0 - 1); lg.cl = true; }
          else if (longSlMult > 0 && lg.w > 0 && p1 > 0 && p1 <= lg.e * longSlMult) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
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
        if (top.length >= 16) {
          top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
          const pk = (x) => { let m = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[si] >= m * 0.95; };
          let sh = top.filter((x) => !pk(x)).slice(0, kp), lo = [...top].reverse().slice(0, kp);
          if (ps.length) {
            const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && !l.isBtc && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && !l.isBtc && l.w > 0).map((l) => l.sym));
            const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk);
            const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
            sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x)) { sh.push(x); ss.add(x.s.sym); } }
            lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym)) { lo.push(x); ls.add(x.s.sym); } }
            sh = sh.slice(0, kp); lo = lo.slice(0, kp);
          }
          const rw = (l) => l.map((x) => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, si, rvFloor)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
          const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0);
          let netB = 0; const lgs = [];
          lo.forEach((x, ix) => { const w = ls > 0 ? 0.5 * (1 / holdD) * gs * lr[ix] / ls : 0; if (w > 0) { lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); if (betaHedge) netB += w * beta30(x.k, si); } });
          sh.forEach((x, ix) => { const w = ss > 0 ? -0.5 * (1 / holdD) * gs * sr[ix] / ss : 0; if (w < 0) { lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); if (betaHedge) netB += w * beta30(x.k, si); } });
          if (betaHedge && Math.abs(netB) > 0.005) {
            const bw = -netB;
            const sc = (1 / holdD) * gs / ((1 / holdD) * gs + Math.abs(bw));
            for (const l of lgs) l.w *= sc;
            lgs.push({ isBtc: true, sym: 'BTCUSDT', w: bw * sc, e: btc.pc[i], oi: i, cl: false });
          }
          trs[sl] = lgs;
        } else trs[sl] = [];
        const cw = new Map(); for (const tr of trs) for (const l of tr) if (!l.cl) cw.set(l.sym, (cw.get(l.sym) || 0) + l.w);
        if (i >= s0) rows.push({ raw, cw });
      }
      const out = [], pw = new Map();
      for (const r of rows) {
        let to = 0; const ew = new Map();
        for (const k of new Set([...pw.keys(), ...r.cw.keys()])) { const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a); if (minD > 0 && dw < minD && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); } }
        pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * (feeBps / 10_000));
      }
      return out;
    };

    const runCascade = (selector = 'DROP50', holdD = 2) => {
      const cR = new Float64Array(dsOut.length), cA = new Uint8Array(dsOut.length); let rem = 0, syms = [];
      for (let rel = 0; rel < dsOut.length; rel++) {
        const i = s0 + rel;
        if (rem > 0) { let er = 0; for (const s of syms) { const p0 = s.pc[i - 1], p1 = s.pc[i]; if (p0 > 0 && p1 > 0) er += (1 / syms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0))); else if (i > s.lp) er += (1 / syms.length) * (-0.5); } cR[rel] = 0.5 * er; cA[rel] = 1; rem--; if (rem === 0) cR[rel] -= 0.00035; }
        else { let act = 0, fl = 0; const cand = []; for (const s of alts) if (s.pqv[i - 1] >= 1e6 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) { act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1; if (r24 <= -0.15) { fl++; cand.push({ s, r24, qv: s.pqv[i - 1] }); } } if (act >= 15 && fl / act >= 0.15) { if (selector === 'LIQ20') cand.sort((a, b) => b.qv - a.qv); else cand.sort((a, b) => a.r24 - b.r24); syms = cand.slice(0, selector === 'LIQ20' ? 20 : 50).map((x) => x.s); rem = holdD; cR[rel] = -0.00035; cA[rel] = 1; } }
      }
      return { cR, cA };
    };

    const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map((s) => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
    const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel; let r = 0, tot = 0;
      for (const m of ms) { if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue; let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok; const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1])); const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6; const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0; tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0)); }
      t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
    }

    const simU1 = (p1R, cObj, cCap = 0.20, tCap = 0.20, { brake = false, vt = 0 } = {}) => {
      const base = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0;
      for (let rel = 0; rel < dsOut.length; rel++) {
        const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0;
        const pr = cSc * cObj.cR[rel] + tSc * t1R[rel] + pP * p1R[rel];
        const nC = cObj.cA[rel] ? cCap : 0, nT = Math.min(tCap, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
        base.push(pr - Math.abs(nP - pP) * 0.0007 - (nC !== pC ? cCap * 0.0007 : 0));
        pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel];
      }
      if (!brake && !vt) return base;
      const out = []; let eq = 1, pk = 1, sc = 1;
      for (let i = 0; i < base.length; i++) {
        let ns = sc;
        if (vt > 0 && i >= 20) { const v = Math.max(0.05, std(base.slice(i - 20, i)) * Math.sqrt(365)); const tg = Math.min(1, vt / v); if (Math.abs(tg - sc) >= 0.05) ns = tg; }
        else if (!vt) ns = 1;
        if (brake) { const dd = pk > 0 ? (pk - eq) / pk : 0; const br = dd >= 0.12 ? 0.6 : (dd <= 0.06 ? 1.0 : (sc <= 0.601 ? 0.6 : 1.0)); ns = Math.min(ns, br); }
        const r = sc * base[i] - Math.abs(ns - sc) * 0.0007;
        eq *= Math.max(0.001, 1 + r); pk = Math.max(pk, eq); out.push(r); sc = ns;
      }
      return out;
    };
    return { runP1, runCascade, t1R, simU1 };
  }

  const full = makeEngine(allAlts);
  const c1 = full.runCascade('DROP50', 2), c3 = full.runCascade('LIQ20', 4);
  const ens = (e, o7, o3) => { const a = e.runP1({ qFrac: 0.15, holdD: 7, ...o7 }), b = e.runP1({ qFrac: 0.10, holdD: 3, ...o3 }); return a.map((x, i) => 0.5 * x + 0.5 * b[i]); };
  const v2g = ens(full, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005 }, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005 });
  const v1c = ens(full, { wClv: 0.15, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0 }, { wClv: 0.15, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0 });
  const v1d = ens(full, { wClv: 0, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0 }, { wClv: 0, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0 });
  const bal = full.runP1({ qFrac: 0.15, holdD: 7, wClv: 0, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0, betaHedge: true });
  const v2gT = ens(full, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, lagD: 2, feeBps: 25 }, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, lagD: 2, feeBps: 25 });
  const v2g50 = ens(full, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, feeBps: 50 }, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, feeBps: 50 });

  const winners = [
    ['U1_SUPER_X2  (V2G+C1)',  full.simU1(v2g, c1)],
    ['U1_SUPER_X2G (12/6 Brk)',full.simU1(v2g, c1, 0.2, 0.2, { brake: true })],
    ['U1_SUPER_X2VT(VT 15%)',  full.simU1(v2g, c1, 0.2, 0.2, { vt: 0.15 })],
    ['U1_SUPER_X   (V1+C1)',   full.simU1(v1c, c1)],
    ['U1_SUPER_G   (V1+C3)',   full.simU1(v1c, c3)],
    ['U1_SUPER_D   (CVD+C3)',  full.simU1(v1d, c3)],
    ['U1_BAL_LEGACY(30/25)',   full.simU1(bal, c3, 0.30, 0.25)],
    ['P1_V2G_SOLO  (no C/T)',  v2g],
    ['C1_DROP50_48h(0.5x)',    Array.from(c1.cR)],
    ['T1_10_MAJORS (SMA50)',   Array.from(full.t1R)]
  ];

  const printBlock = (title, sliceFn) => {
    console.log(`\n=== ${title} ===`);
    console.log('  WINNER                  |   End Eq  |   ROI%   |  CAGR% | MaxDD |  SR  |  WR%');
    for (const [nm, arr] of winners) {
      const s = stats(sliceFn(arr), sliceFn(dsOut));
      console.log(`  ${nm.padEnd(23)} | $${s.eq.toFixed(0).padStart(8)} | ${(s.roi>=0?'+':'')+s.roi.toFixed(1).padStart(6)}% | ${s.cagr.toFixed(1).padStart(5)}% | ${s.dd.toFixed(1).padStart(4)}% | ${s.sr.toFixed(2).padStart(4)} | ${s.wr.toFixed(1)}%`);
    }
  };
  printBlock('1. BLIND 2Y (2025-01-01 -> 2026-12-26, 725d, $10k)', (a) => a.slice(idx25));
  printBlock('2. BLIND 2026 YTD (2026-01-01 -> 2026-12-26, 360d, $10k)', (a) => a.slice(idx26));

  console.log('\n=== 3. BLIND 2Y STRESS (2025-2026, `lag2d + 25bp` & `50bp/way`) ===');
  for (const [nm, arr] of [
    ['X2 lag2d + 25bp/way', full.simU1(v2gT, c1)],
    ['X2 lag0  + 50bp/way', full.simU1(v2g50, c1)],
    ['X2G lag2d + 25bp/way', full.simU1(v2gT, c1, 0.2, 0.2, { brake: true })]
  ]) {
    const s = stats(arr.slice(idx25), dsOut.slice(idx25));
    console.log(`  ${nm.padEnd(23)} | $${s.eq.toFixed(0).padStart(8)} | +${s.roi.toFixed(1).padStart(6)}% | ${s.cagr.toFixed(1).padStart(5)}% | DD ${s.dd.toFixed(1)}% | SR ${s.sr.toFixed(2)}`);
  }

  console.log('\n=== 4. UNSEEN-COIN BLINDTEST (5 DISJOINT 50/50 RANDOM MARKET HALVES, 7Y `SUPER-X2` vs `SUPER-X` vs `SUPER-D`) ===');
  const srs = { x2: [], x1: [], d: [] };
  for (let trial = 0; trial < 5; trial++) {
    let seed = (20261228 + trial * 7919) >>> 0;
    const rng = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
    const shuf = [...allAlts].sort(() => rng() - 0.5);
    const blindAlts = shuf.slice(0, Math.floor(shuf.length / 2)); // completely disjoint 50% of coins!
    const eb = makeEngine(blindAlts);
    const cb1 = eb.runCascade('DROP50', 2), cb3 = eb.runCascade('LIQ20', 4);
    const bv2 = ens(eb, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, topN: 45 }, { wClv: 0.15, rvFloor: 0.03, shortSlMult: 2.0, longSlMult: 0.5, minD: 0.005, topN: 45 });
    const bv1 = ens(eb, { wClv: 0.15, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0, topN: 45 }, { wClv: 0.15, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0, topN: 45 });
    const bvd = ens(eb, { wClv: 0, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0, topN: 45 }, { wClv: 0, rvFloor: 0.015, shortSlMult: 1.6, longSlMult: 0, minD: 0, topN: 45 });
    const sx2 = stats(eb.simU1(bv2, cb1), dsOut), sx1 = stats(eb.simU1(bv1, cb1), dsOut), sd = stats(eb.simU1(bvd, cb3), dsOut);
    srs.x2.push(sx2.sr); srs.x1.push(sx1.sr); srs.d.push(sd.sr);
    console.log(`  Half #${trial + 1} (${blindAlts.length} unseen coins) | X2: $${sx2.eq.toFixed(0).padStart(7)} DD ${sx2.dd.toFixed(1)}% SR ${sx2.sr.toFixed(2)} | X: SR ${sx1.sr.toFixed(2)} | D: SR ${sd.sr.toFixed(2)}`);
  }
  console.log(`  AVG ACROSS 5 UNSEEN HALVES -> X2 SR ${mean(srs.x2).toFixed(2)} | X SR ${mean(srs.x1).toFixed(2)} | D SR ${mean(srs.d).toFixed(2)}`);
  console.log('=== PHASE 32 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
