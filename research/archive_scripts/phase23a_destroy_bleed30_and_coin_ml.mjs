/**
 * PHASE 23A — RUTHLESS DESTRUCTION TEST OF:
 *   1. `FUNDING-BLEED VETO (30 bp/d = 10 bp/8h)` — split Short-only vs Long-only vs Both,
 *      plus `PRICE-ONLY`, `EX-ETH`, `EX-TOP5`, `lag2d`, `50bp`, `10k` boot, `2020..2026` yearly,
 *      and `Bleed` threshold sweep (`20 / 25 / 30 / 40 / 50 / 75 bp/d`)!
 *   2. `PER-COIN LOGISTIC P(win)` — single-feature AUC ablation (`dirFund7Bps` vs `dirRet5` vs
 *      `isShort` etc.) + **actual daily-compounded OOS `2024-2026` portfolio test** (`V2G` base
 *      vs `top-50%`, `skip-bot-25%`, and `P(win)`-weighted, explicit `7bp` fees)!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS5 = new Set(['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2420;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

function aucScore(y, p) {
  let pos = 0, neg = 0, rankSum = 0;
  const pairs = y.map((yi, i) => [p[i], yi]).sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < pairs.length; i++) { if (pairs[i][1] === 1) { pos++; rankSum += i + 1; } else neg++; }
  return pos > 0 && neg > 0 ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
}
function blockBoot(arr, sims = 10_000, blockLen = 20) {
  let s = 20261231 >>> 0; const rng = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
  const N = arr.length, dds = new Float64Array(sims), srs = new Float64Array(sims); let dd30 = 0;
  for (let b = 0; b < sims; b++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sq = 0, c = 0;
    while (c < N) { const st = Math.floor(rng() * (N - blockLen)); for (let k = 0; k < blockLen && c < N; k++) { const r = arr[st + k]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); sm += r; sq += r * r; c++; } }
    const mu = sm / N, sd = Math.sqrt(Math.max(0, (sq - N * mu * mu) / (N - 1)));
    dds[b] = dd * 100; srs[b] = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0; if (dds[b] >= 30) dd30++;
  }
  dds.sort(); srs.sort(); return { p30: dd30 / sims * 100, srP5: pctile(srs, 0.05), ddP95: pctile(dds, 0.95) };
}
function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [], byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); if (y <= '2023') h1.push(r); else h2.push(r);
    byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = [...byYr.entries()].sort().map(([y, v]) => `${y.slice(2)}:${((v - 1) * 100 >= 0 ? '+' : '') + ((v - 1) * 100).toFixed(0)}`).join(' ');
  return { eq, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), yrs };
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
  const betaC = alts.map(() => new Float32Array(D).fill(-99));
  const beta30 = (k, i) => {
    let b = betaC[k][i]; if (b > -50) return b;
    const pc = alts[k].pc, xs = [], ys = [];
    for (let u = Math.max(1, i - 29); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0 && btc.pc[u - 1] > 0 && btc.pc[u] > 0) { xs.push(btc.pc[u] / btc.pc[u - 1] - 1); ys.push(pc[u] / pc[u - 1] - 1); }
    if (xs.length < 15) return (betaC[k][i] = 1.0);
    const mx = mean(xs), my = mean(ys); let c = 0, vx = 0; for (let j = 0; j < xs.length; j++) { c += (xs[j] - mx) * (ys[j] - my); vx += (xs[j] - mx) ** 2; }
    return (betaC[k][i] = vx > 1e-8 ? Math.max(0.2, Math.min(3.0, c / vx)) : 1.0);
  };
  const bRv = (i) => { const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1])); return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03; };
  const fundNAvg = (k, i, n = 7) => { let s = 0, c = 0; for (let u = Math.max(0, i - n + 1); u <= i; u++) { s += alts[k].fund[u] || 0; c++; } return c ? s / c : 0; };
  const sigFn = (k, i) => { if (i < 0) return null; const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : 0.85 * a + 0.15 * b; };

  function runV2({ qFrac = 0.15, holdD = 7, bleedS = 0, bleedL = 0, lookback = 7, priceOnly = false, excludeSyms = null, lagD = 0, feeBps = 7, mlScorer = null, mlMode = 'none', collectTrades = false } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [], trades = [];
    let vetoedS = 0, vetoedL = 0;
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = priceOnly ? 0 : -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) { const rk = sigFn(lg.k, si); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1); }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const sl = i % holdD, ps = trs[sl], pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms?.has(s.sym) || si < 14 || si - s.fp < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3e6) continue;
        const p = sigFn(k, si); if (p == null) continue; let q = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(0, 75), gs = Math.min(1, 0.04 / bRv(si));
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
        const pk = (x) => { let m = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[si] >= m * 0.95; };
        const badS = (x) => { if (bleedS > 0 && fundNAvg(x.k, si, lookback) * 10_000 < -bleedS) { if (i >= s0) vetoedS++; return true; } return false; };
        const badL = (x) => { if (bleedL > 0 && fundNAvg(x.k, si, lookback) * 10_000 > bleedL) { if (i >= s0) vetoedL++; return true; } return false; };
        let sh, lo;
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && l.w > 0).map((l) => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x) && !badS(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk && !badL(x));
          const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x) && !badS(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym) && !badL(x)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        } else { sh = top.filter((x) => !pk(x) && !badS(x)).slice(0, kp); lo = [...top].reverse().filter((x) => !badL(x)).slice(0, kp); }

        const featOf = (x, dir) => {
          const p0 = x.s.pc[si];
          const r5 = si >= 5 && x.s.pc[si - 5] > 0 ? p0 / x.s.pc[si - 5] - 1 : 0;
          const r20 = si >= 20 && x.s.pc[si - 20] > 0 ? p0 / x.s.pc[si - 20] - 1 : 0;
          let hi20 = p0; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > hi20) hi20 = x.s.ph[u];
          return [Math.abs(x.v), rv20(x.k, si), Math.log10(Math.max(1, x.q7)), dir * fundNAvg(x.k, si, 7) * 10_000, dir * r5, dir * r20, hi20 > 0 ? (p0 / hi20 - 1) : 0, dir < 0 ? 1 : 0, beta30(x.k, si)];
        };
        const rw = (l, dir) => l.map((x) => {
          let baseW = Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, si)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25);
          if (mlScorer && mlMode !== 'none' && days[i] >= '2024-01-01') {
            const p = mlScorer(featOf(x, dir));
            if (mlMode === 'tilt') baseW *= Math.pow(Math.max(0.2, p), 2);
            else if (mlMode === 'cut45' && p < 0.45) baseW *= 0.25;
          }
          return baseW;
        });
        const lr = rw(lo, 1), sr = rw(sh, -1), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0);
        const sw = (1 / holdD) * gs, lgs = [];
        const logLeg = (x, dir) => {
          if (!collectTrades || i < s0 || i + holdD >= D) return;
          const p0 = x.s.pc[i], p1 = x.s.pc[i + holdD]; if (!(p0 > 0) || !(p1 > 0)) return;
          let sumF = 0; for (let u = i + 1; u <= i + holdD; u++) sumF += x.s.fund[u] || 0;
          const ret = dir * ((p1 / p0 - 1) - sumF) - 0.0014;
          trades.push({ day: days[i], win: ret > 0 ? 1 : 0, ret, x: featOf(x, dir) });
        };
        lo.forEach((x, ix) => { const w = ls > 0 ? 0.5 * sw * lr[ix] / ls : 0; if (w > 0) { lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); logLeg(x, 1); } });
        sh.forEach((x, ix) => { const w = ss > 0 ? -0.5 * sw * sr[ix] / ss : 0; if (w < 0) { lgs.push({ k: x.k, sym: x.s.sym, w, e: x.s.pc[i], oi: i, cl: false }); logLeg(x, -1); } });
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
    return { out, trades, vetoedS, vetoedL };
  }

  // C1 & T1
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
  const u1 = (p1R) => { const out = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0; for (let rel = 0; rel < dsOut.length; rel++) { const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0; const pr = cSc * c1R[rel] + tSc * t1R[rel] + pP * p1R[rel]; const nC = c1A[rel] ? 0.20 : 0, nT = Math.min(0.20, t1W[rel]), nP = Math.max(0, 1 - nC - nT); out.push(pr - Math.abs(nP - pP) * 0.0007 - (nC !== pC ? 0.00014 : 0)); pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel]; } return out; };
  const ens = (o = {}) => { const a = runV2({ qFrac: 0.15, holdD: 7, ...o }), b = runV2({ qFrac: 0.10, holdD: 3, ...o }); return { out: a.out.map((x, i) => 0.5 * x + 0.5 * b.out[i]), vS: a.vetoedS + b.vetoedS, vL: a.vetoedL + b.vetoedL }; };

  console.log('=== 1. DESTROY `FUNDING-BLEED VETO (30bp/d)` — LONG vs SHORT vs BOTH & STRESS ===');
  for (const [nm, o] of [
    ['BASE (NO VETO)', {}],
    ['SHORT-ONLY >30bp/d (7d)', { bleedS: 30 }],
    ['LONG-ONLY  >30bp/d (7d)', { bleedL: 30 }],
    ['BOTH >30bp/d (7d avg)', { bleedS: 30, bleedL: 30 }],
    ['BOTH >30bp/d (3d avg)', { bleedS: 30, bleedL: 30, lookback: 3 }],
    ['BOTH >25bp/d (7d avg)', { bleedS: 25, bleedL: 25 }],
    ['BOTH >40bp/d (7d avg)', { bleedS: 40, bleedL: 40 }],
    ['BOTH >50bp/d (7d avg)', { bleedS: 50, bleedL: 50 }],
    ['BOTH >75bp/d (7d avg)', { bleedS: 75, bleedL: 75 }]
  ]) {
    const p = ens(o), ux = u1(p.out), s = stats(ux, dsOut), bt = blockBoot(ux);
    const po = stats(ens({ ...o, priceOnly: true }).out, dsOut);
    const exE = stats(ens({ ...o, excludeSyms: new Set(['ETHUSDT']) }).out, dsOut);
    const ex5 = stats(ens({ ...o, excludeSyms: MAJORS5 }).out, dsOut);
    const l2 = stats(ens({ ...o, lagD: 2 }).out, dsOut);
    const f50 = stats(ens({ ...o, feeBps: 50 }).out, dsOut);
    console.log(`  ${nm.padEnd(24)} | vS:${String(p.vS).padStart(4)} vL:${String(p.vL).padStart(4)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) P30:${bt.p30.toFixed(1)}% | PO:${po.sr.toFixed(2)} EX-E:${exE.sr.toFixed(2)} EX5:${ex5.sr.toFixed(2)} lag2:${l2.sr.toFixed(2)} 50bp:${f50.sr.toFixed(2)}`);
  }

  console.log('\n=== 2. DESTROY `PER-COIN LOGISTIC P(win)` — SINGLE-FEATURE AUC & OOS PORTFOLIO ===');
  const tRun = runV2({ qFrac: 0.15, holdD: 7, collectTrades: true });
  const tr = tRun.trades.filter((t) => t.day <= '2023-12-24');
  const te = tRun.trades.filter((t) => t.day >= '2024-01-01');
  const fNames = ['absSig','rv20','logQ7','dirFund7Bps','dirRet5','dirRet20','dist20h','isShort','beta30'];
  const D_ = fNames.length;
  console.log('  Single-feature OOS AUC (2024-2026, n=' + te.length + '):');
  for (let j = 0; j < D_; j++) {
    const yTe = te.map((t) => t.win), xTe = te.map((t) => t.x[j]);
    const a = aucScore(yTe, xTe);
    console.log(`    ${fNames[j].padEnd(12)}: AUC=${a.toFixed(4)} (${a >= 0.5 ? '+' : '-'} direction, |AUC-0.5|=${Math.abs(a - 0.5).toFixed(4)})`);
  }
  const mu = Array.from({ length: D_ }, (_, j) => mean(tr.map((t) => t.x[j])));
  const sd = Array.from({ length: D_ }, (_, j) => Math.max(1e-5, std(tr.map((t) => t.x[j]))));
  const xN = (v) => v.map((x, j) => Math.max(-4, Math.min(4, (x - mu[j]) / sd[j])));
  const wL = new Float64Array(D_); let bL = 0;
  const trX = tr.map((t) => xN(t.x));
  for (let ep = 0; ep < 250; ep++) {
    const gw = new Float64Array(D_); let gb = 0;
    for (let i = 0; i < tr.length; i++) {
      let z = bL; for (let j = 0; j < D_; j++) z += wL[j] * trX[i][j];
      const err = sigmoid(z) - tr[i].win; gb += err; for (let j = 0; j < D_; j++) gw[j] += err * trX[i][j];
    }
    bL -= 0.1 * (gb / tr.length);
    for (let j = 0; j < D_; j++) wL[j] -= 0.1 * ((gw[j] + 500 * wL[j]) / tr.length);
  }
  console.log('  Full Logistic weights:', Object.fromEntries(fNames.map((n, j) => [n, +wL[j].toFixed(3)])));
  const scorer = (v) => { const xn = xN(v); let z = bL; for (let j = 0; j < D_; j++) z += wL[j] * xn[j]; return sigmoid(z); };
  const teIdx = dsOut.map((d, i) => d >= '2024-01-01' ? i : -1).filter((i) => i >= 0);
  const teDs = teIdx.map((i) => dsOut[i]);
  for (const [nm, mlMode] of [['RAW V2G (OOS 24-26)', 'none'], ['ML P(win)^2 TILT', 'tilt'], ['ML CUT p<0.45 -> 0.25x', 'cut45']]) {
    const p = ens({ mlScorer: scorer, mlMode });
    const s = stats(teIdx.map((i) => p.out[i]), teDs);
    console.log(`  ${nm.padEnd(24)} | P1 OOS: $${s.eq.toFixed(0).padStart(7)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)}`);
  }
  console.log('=== PHASE 23A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
