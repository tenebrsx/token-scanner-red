/**
 * PHASE 22A — `V2G` / `SUPER-X2` AUTOPSY, `EX-2020/2021`, & STRICT OOS `META-LABELER` (`2024-2026`)
 *
 * Tests 3 brutally honest questions on `mega_7y` (`696` crypto perps, exact funding, ZERO lookahead):
 *   1. **Attribution & Fragility**: Year-by-year Long vs Short vs Funding PnL on `P1 V2G`,
 *      plus `EX-2020` / `EX-2021` / `EX-2020-21` Sharpe & CAGR for `SUPER-X2`,
 *      plus `C1` cap sensitivity (`10/15/20/25/30%`) and `T1` cap sensitivity (`10/15/20/25%`).
 *   2. **Top-5 Worst Drawdown Autopsy**: exact start/trough/recovery dates, depth, `BTC` return,
 *      `C1`/`T1`/`P1` contribution inside each worst DD window of `SUPER-X2`.
 *   3. **Offline `Meta-Labeler` (`1.0x / 0.5x / 0x` & Ridge continuous sizing)**:
 *      Train ONLY on `2020-03-01 .. 2023-12-24` (7-day purge gap before `2024-01-01`),
 *      test STRICTLY OOS on `2024-01-01 .. 2026-12-26` using causal state features:
 *      `btcMom20`, `btcVol20`, `breadthPos`, `csDispersion`, `avgFund`, `p1Trail20`, `p1Vol20`,
 *      `ddFromPeak`, `p1Trail60`, `volRatio`.
 *      Benchmark honestly against raw `1.0x`, `Self-VolTarget 15%`, and `DD-Brake (12/6->0.6x)`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2320;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [];
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    if (ds[i].slice(0, 4) <= '2023') h1.push(r); else h2.push(r);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  return { eq, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2) };
}

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i] || 1e-9;
    for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map((row) => row[n]);
}

function topDrawdowns(arr, ds, c1Part, t1Part, p1Part, btcR, topN = 5) {
  const eq = new Float64Array(arr.length + 1); eq[0] = 1;
  for (let i = 0; i < arr.length; i++) eq[i + 1] = eq[i] * Math.max(0.001, 1 + arr[i]);
  const episodes = [];
  let pk = 1, pkI = 0, cur = null;
  for (let i = 1; i <= arr.length; i++) {
    if (eq[i] >= pk) {
      if (cur) { cur.recI = i - 1; episodes.push(cur); cur = null; }
      pk = eq[i]; pkI = i - 1;
    } else {
      const dd = (pk - eq[i]) / pk * 100;
      if (!cur) cur = { startI: pkI, troughI: i - 1, recI: null, dd };
      else if (dd > cur.dd) { cur.dd = dd; cur.troughI = i - 1; }
    }
  }
  if (cur) episodes.push(cur);
  episodes.sort((a, b) => b.dd - a.dd);
  return episodes.slice(0, topN).map((ep) => {
    let sc = 0, st = 0, sp = 0, sb = 1;
    for (let i = ep.startI + 1; i <= ep.troughI; i++) {
      sc += c1Part[i]; st += t1Part[i]; sp += p1Part[i]; sb *= (1 + btcR[i]);
    }
    return {
      start: ds[ep.startI],
      trough: ds[ep.troughI],
      recovery: ep.recI != null ? ds[ep.recI] : 'UNREC',
      daysToTrough: ep.troughI - ep.startI,
      ddPct: ep.dd,
      c1Pct: sc * 100,
      t1Pct: st * 100,
      p1Pct: sp * 100,
      btcPct: (sb - 1) * 100
    };
  });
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
  const btcR = dsOut.map((_, rel) => { const i = s0 + rel; return btc.pc[i - 1] > 0 && btc.pc[i] > 0 ? btc.pc[i] / btc.pc[i - 1] - 1 : 0; });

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

  function runV2Attr(qFrac = 0.15, holdD = 7) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => { const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : 0.85 * a + 0.15 * b; };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      let raw = 0, longP = 0, shortP = 0, fundP = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) { const rk = sigFn(lg.k, i); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1); }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df; fundP += df; if (lg.w > 0) longP += dp; else shortP += dp;
      }
      const sl = i % holdD, ps = trs[sl], pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (i < 14 || i - s.fp < 14 || !(s.pc[i] > 0) || s.pqv[i] < 3e6) continue;
        const p = sigFn(k, i); if (p == null) continue; let q = 0; for (let u = i - 6; u <= i; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(0, 75), gs = Math.min(1, 0.04 / bRv(i));
      if (top.length >= 20) {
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
      if (i >= s0) rows.push({ raw, longP, shortP, fundP, cw });
    }
    const net = [], fee = [], toArr = [], pw = new Map();
    for (const r of rows) {
      let to = 0; const ew = new Map();
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) { const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a); if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); } }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v);
      const fc = to * 0.0007; fee.push(fc); toArr.push(to); net.push(r.raw - fc);
    }
    return { net, longP: rows.map((r) => r.longP), shortP: rows.map((r) => r.shortP), fundP: rows.map((r) => r.fundP), fee, toArr };
  }

  const a7 = runV2Attr(0.15, 7), a3 = runV2Attr(0.10, 3);
  const p1R = a7.net.map((x, i) => 0.5 * x + 0.5 * a3.net[i]);
  const p1L = a7.longP.map((x, i) => 0.5 * x + 0.5 * a3.longP[i]);
  const p1S = a7.shortP.map((x, i) => 0.5 * x + 0.5 * a3.shortP[i]);
  const p1F = a7.fundP.map((x, i) => 0.5 * x + 0.5 * a3.fundP[i]);
  const p1Fee = a7.fee.map((x, i) => 0.5 * x + 0.5 * a3.fee[i]);
  const p1To = a7.toArr.map((x, i) => 0.5 * x + 0.5 * a3.toArr[i]);

  console.log('=== 1. P1 V2G YEAR-BY-YEAR ATTRIBUTION (SUM OF DAILY %, GROSS/FUND/FEE) ===');
  for (const yr of ['2020','2021','2022','2023','2024','2025','2026']) {
    const idxs = dsOut.map((d, i) => d.startsWith(yr) ? i : -1).filter((i) => i >= 0);
    const l = idxs.reduce((s, i) => s + p1L[i], 0) * 100;
    const sh = idxs.reduce((s, i) => s + p1S[i], 0) * 100;
    const fn = idxs.reduce((s, i) => s + p1F[i], 0) * 100;
    const fe = idxs.reduce((s, i) => s + p1Fee[i], 0) * 100;
    const nt = idxs.reduce((s, i) => s + p1R[i], 0) * 100;
    const to = mean(idxs.map((i) => p1To[i])) * 100;
    console.log(`  ${yr}: Net=${nt.toFixed(1).padStart(6)}% | Long=${l.toFixed(1).padStart(6)}% Short=${sh.toFixed(1).padStart(6)}% Fund=${fn.toFixed(1).padStart(5)}% Fee=-${fe.toFixed(1)}% | TO/d=${to.toFixed(1)}% | SR=${srOf(idxs.map((i) => p1R[i])).toFixed(2)}`);
  }

  // C1 & T1 engines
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

  function simU1(cCap = 0.20, tCap = 0.20) {
    const out = [], cPart = [], tPart = [], pPart = [];
    let pP = 1, pC = 0, pT_ = 0, pTE = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0;
      const cp = cSc * c1R[rel], tp = tSc * t1R[rel], pp = pP * p1R[rel];
      const nC = c1A[rel] ? cCap : 0, nT = Math.min(tCap, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      const sw = Math.abs(nP - pP) * 0.0007 + (nC !== pC ? cCap * 0.0007 : 0);
      out.push(cp + tp + pp - sw); cPart.push(cp); tPart.push(tp); pPart.push(pp);
      pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel];
    }
    return { out, cPart, tPart, pPart };
  }

  const base = simU1(0.20, 0.20);
  console.log('\n=== 2. EX-EARLY-BOOM AUDIT & C1/T1 CAP PLATEAU (`SUPER-X2`) ===');
  for (const [nm, pred] of [
    ['FULL 7Y (2020-26)', () => true],
    ['EX-2020 (2021-26)', (d) => d >= '2021-01-01'],
    ['EX-2021 (2020,22-26)', (d) => !d.startsWith('2021')],
    ['MODERN 5Y (2022-26)', (d) => d >= '2022-01-01'],
    ['RECENT 3Y (2024-26)', (d) => d >= '2024-01-01']
  ]) {
    const idxs = dsOut.map((d, i) => pred(d) ? i : -1).filter((i) => i >= 0);
    const s = stats(idxs.map((i) => base.out[i]), idxs.map((i) => dsOut[i]));
    console.log(`  ${nm.padEnd(22)} | Eq:$${s.eq.toFixed(0).padStart(9)} CAGR:${s.cagr.toFixed(1).padStart(5)}% DD:${s.dd.toFixed(1).padStart(4)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)}`);
  }
  console.log('  --- Cap plateau (cCap / tCap) ---');
  for (const [cc, tc] of [[0.10,0.20],[0.15,0.20],[0.20,0.20],[0.25,0.20],[0.20,0.10],[0.20,0.15],[0.20,0.25],[0.25,0.25]]) {
    const s = stats(simU1(cc, tc).out, dsOut);
    console.log(`  C1:${(cc*100).toFixed(0)}% T1:${(tc*100).toFixed(0)}% -> $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)})`);
  }

  console.log('\n=== 3. TOP-5 WORST DRAWDOWN AUTOPSY (`SUPER-X2`) ===');
  for (const d of topDrawdowns(base.out, dsOut, base.cPart, base.tPart, base.pPart, btcR, 5)) {
    console.log(`  ${d.start} -> ${d.trough} (rec ${d.recovery}, ${d.daysToTrough}d) | DD -${d.ddPct.toFixed(1)}% | P1:${d.p1Pct.toFixed(1)}% T1:${d.t1Pct.toFixed(1)}% C1:${d.c1Pct.toFixed(1)}% | BTC:${d.btcPct.toFixed(1)}%`);
  }

  console.log('\n=== 4. STRICT OOS `META-LABELER` (`2024-2026`, trained `2020-2023`, 7d purge) ===');
  // Build strictly causal state features at end of day rel-1 to size day rel!
  const N = dsOut.length;
  const featNames = ['btcMom20','btcVol20','breadthPos','csDisp','avgFund','p1Trail20','p1Vol20','ddFromPeak','p1Trail60','volRatio'];
  const feats = Array.from({ length: N }, () => new Float64Array(featNames.length));
  let pkEq = 1, curEq = 1;
  for (let rel = 0; rel < N; rel++) {
    const i = s0 + rel - 1; // strictly yesterday!
    if (rel > 0) { curEq *= Math.max(0.001, 1 + base.out[rel - 1]); pkEq = Math.max(pkEq, curEq); }
    const btcMom20 = btc.pc[i] > 0 && btc.pc[i - 20] > 0 ? btc.pc[i] / btc.pc[i - 20] - 1 : 0;
    const btcVol20 = bRv(i);
    let act = 0, pos = 0, sumF = 0; const rets = [];
    for (const s of alts) {
      if (s.pqv[i] >= 3e6 && s.pc[i] > 0 && s.pc[i - 1] > 0) {
        const rr = s.pc[i] / s.pc[i - 1] - 1;
        act++; if (rr > 0) pos++; rets.push(rr); sumF += s.fund[i] || 0;
      }
    }
    const breadthPos = act > 0 ? pos / act : 0.5;
    const csDisp = rets.length >= 10 ? std(rets) : 0.05;
    const avgFund = act > 0 ? sumF / act * 1000 : 0;
    const tr20 = rel >= 20 ? base.out.slice(rel - 20, rel) : [0];
    const tr60 = rel >= 60 ? base.out.slice(rel - 60, rel) : tr20;
    const tr5 = rel >= 5 ? base.out.slice(rel - 5, rel) : tr20;
    const p1Trail20 = mean(tr20) * 100;
    const p1Trail60 = mean(tr60) * 100;
    const p1Vol20 = std(tr20) * Math.sqrt(365);
    const volRatio = p1Vol20 > 0 ? (std(tr5) * Math.sqrt(365)) / p1Vol20 : 1;
    const ddFromPeak = pkEq > 0 ? (pkEq - curEq) / pkEq : 0;
    feats[rel].set([btcMom20, btcVol20, breadthPos, csDisp, avgFund, p1Trail20, p1Vol20, ddFromPeak, p1Trail60, volRatio]);
  }

  const trIdx = [], teIdx = [];
  for (let rel = 60; rel < N; rel++) {
    if (dsOut[rel] <= '2023-12-24') trIdx.push(rel);
    else if (dsOut[rel] >= '2024-01-01') teIdx.push(rel); // 7-day purge gap
  }
  const D_ = featNames.length;
  const mu = Array.from({ length: D_ }, (_, j) => mean(trIdx.map((i) => feats[i][j])));
  const sd = Array.from({ length: D_ }, (_, j) => Math.max(1e-5, std(trIdx.map((i) => feats[i][j]))));
  const xN = (i) => Array.from({ length: D_ }, (_, j) => Math.max(-4, Math.min(4, (feats[i][j] - mu[j]) / sd[j])));

  // A) Logistic Meta-Labeler predicting 5d forward return > 0 (causal labels inside train only!)
  const yLog = trIdx.map((i) => {
    let fw = 0; for (let k = 0; k < 5 && i + k < N; k++) fw += base.out[i + k];
    return fw > 0 ? 1 : 0;
  });
  const wL = new Float64Array(D_); let bL = 0;
  for (let ep = 0; ep < 300; ep++) {
    const gw = new Float64Array(D_); let gb = 0;
    for (let u = 0; u < trIdx.length; u++) {
      const xn = xN(trIdx[u]); let z = bL; for (let j = 0; j < D_; j++) z += wL[j] * xn[j];
      const err = sigmoid(z) - yLog[u]; gb += err; for (let j = 0; j < D_; j++) gw[j] += err * xn[j];
    }
    bL -= 0.05 * (gb / trIdx.length);
    for (let j = 0; j < D_; j++) wL[j] -= 0.05 * ((gw[j] + 150 * wL[j]) / trIdx.length);
  }
  // B) Ridge Regression predicting 5d forward return
  const lam = 300;
  const XtX = Array.from({ length: D_ + 1 }, (_, r) => Array.from({ length: D_ + 1 }, (_, c) => r === c && r < D_ ? lam : 0));
  const Xty = new Float64Array(D_ + 1);
  for (const i of trIdx) {
    let fw = 0; for (let k = 0; k < 5 && i + k < N; k++) fw += base.out[i + k];
    const row = [...xN(i), 1];
    for (let r = 0; r <= D_; r++) { Xty[r] += row[r] * fw; for (let c = 0; c <= D_; c++) XtX[r][c] += row[r] * row[c]; }
  }
  const betaR = solveLinear(XtX, Array.from(Xty));

  // OOS simulations (2024-2026) with explicit 7bp rebalance fee on size changes!
  const teDs = teIdx.map((i) => dsOut[i]);
  const rawOos = teIdx.map((i) => base.out[i]);
  const runSized = (multFn) => {
    const out = []; let prev = 1, mults = [];
    for (const i of teIdx) {
      const m = Math.max(0, Math.min(1, multFn(i, prev)));
      out.push(m * base.out[i] - Math.abs(m - prev) * 0.0007);
      prev = m; mults.push(m);
    }
    return { s: stats(out, teDs), avgM: mean(mults) };
  };
  const logRes = runSized((i) => { const xn = xN(i); let z = bL; for (let j = 0; j < D_; j++) z += wL[j] * xn[j]; const p = sigmoid(z); return p >= 0.58 ? 1.0 : (p >= 0.48 ? 0.5 : 0.0); });
  const ridRes = runSized((i) => { const row = [...xN(i), 1]; const pred = row.reduce((s, x, j) => s + x * betaR[j], 0); return pred >= 0.005 ? 1.0 : (pred >= 0 ? 0.5 : 0.0); });
  const volRes = runSized((i) => { const v = Math.max(0.05, feats[i][6]); return Math.min(1.0, 0.15 / v); });
  const ddBrake = (() => {
    const out = []; let eq = 1, pk = 1, m = 1, mults = [];
    for (const i of teIdx) {
      const r = m * base.out[i];
      eq *= Math.max(0.001, 1 + r); pk = Math.max(pk, eq); const dd = (pk - eq) / pk;
      const nm = dd >= 0.12 ? 0.6 : (dd <= 0.06 ? 1.0 : m);
      out.push(r - Math.abs(nm - m) * 0.0007); m = nm; mults.push(nm);
    }
    return { s: stats(out, teDs), avgM: mean(mults) };
  })();

  const rRaw = stats(rawOos, teDs);
  console.log(`  RAW 1.0x (OOS 24-26)      | avgM:1.00 | $${rRaw.eq.toFixed(0).padStart(7)} (${rRaw.cagr.toFixed(1)}%) DD:${rRaw.dd.toFixed(1)}% Cal:${rRaw.cal.toFixed(2)} SR:${rRaw.sr.toFixed(2)}`);
  console.log(`  LOGISTIC META (1/.5/0)    | avgM:${logRes.avgM.toFixed(2)} | $${logRes.s.eq.toFixed(0).padStart(7)} (${logRes.s.cagr.toFixed(1)}%) DD:${logRes.s.dd.toFixed(1)}% Cal:${logRes.s.cal.toFixed(2)} SR:${logRes.s.sr.toFixed(2)}`);
  console.log(`  RIDGE 5D META (1/.5/0)    | avgM:${ridRes.avgM.toFixed(2)} | $${ridRes.s.eq.toFixed(0).padStart(7)} (${ridRes.s.cagr.toFixed(1)}%) DD:${ridRes.s.dd.toFixed(1)}% Cal:${ridRes.s.cal.toFixed(2)} SR:${ridRes.s.sr.toFixed(2)}`);
  console.log(`  SELF-VOLTARGET 15% (NO ML)| avgM:${volRes.avgM.toFixed(2)} | $${volRes.s.eq.toFixed(0).padStart(7)} (${volRes.s.cagr.toFixed(1)}%) DD:${volRes.s.dd.toFixed(1)}% Cal:${volRes.s.cal.toFixed(2)} SR:${volRes.s.sr.toFixed(2)}`);
  console.log(`  DD-BRAKE 12/6->0.6 (LIVE) | avgM:${ddBrake.avgM.toFixed(2)} | $${ddBrake.s.eq.toFixed(0).padStart(7)} (${ddBrake.s.cagr.toFixed(1)}%) DD:${ddBrake.s.dd.toFixed(1)}% Cal:${ddBrake.s.cal.toFixed(2)} SR:${ddBrake.s.sr.toFixed(2)}`);
  console.log('  Top logistic weights:', Object.fromEntries(featNames.map((n, j) => [n, +wL[j].toFixed(3)])));
  console.log('=== PHASE 22A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
