/**
 * PHASE 22B — PER-COIN TRADE-LEVEL META-LABELER (OOS `2024-2026`), `FUNDING BLEED` VETO,
 * & `SELF-VOLTARGET` PLATEAU (`12% .. 25%`, STRICTLY `<= 1.0x`)
 *
 * Tests 3 hypotheses cleanly with ZERO lookahead:
 *   1. **Per-coin trade-level Meta-Labeler** over real `V2G` daily coin-leg entries
 *      (train `2020-2023`, 7-day purge gap, test STRICTLY OOS `2024-2026`).
 *      Features: `absSig`, `rv20`, `logQ7`, `fund7dBps`, `ret5d`, `ret20d`, `dist20h`, `isShort`, `beta30`.
 *      Tests whether ML (`Logistic` & `Ridge`) can skip losers better than equal-weight `V2G`!
 *   2. **Funding-bleed veto (simple physical rule)**: exclude coins paying extreme funding
 *      against our direction (`> +10bp/d`, `> +20bp/d`, `> +30bp/d`, `> +50bp/d`).
 *   3. **`Self-VolTarget` plateau** (`12/15/18/20/25%`, `<= 1.0x`) on `SUPER-X2` across `7Y`,
 *      `EX-2020`, `MODERN 5Y`, `RECENT 3Y`, and `10k` bootstrap `P(DD>=30%)` & `SR P5`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2360;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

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
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]]; const div = M[i][i] || 1e-9;
    for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((row) => row[n]);
}

function aucScore(y, p) {
  let pos = 0, neg = 0;
  const pairs = y.map((yi, i) => [p[i], yi]).sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][1] === 1) { pos++; rankSum += i + 1; } else neg++;
  }
  return pos > 0 && neg > 0 ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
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
  const fund7Avg = (k, i) => { let s = 0, c = 0; for (let u = Math.max(0, i - 6); u <= i; u++) { s += alts[k].fund[u] || 0; c++; } return c ? s / c : 0; };
  const sigFn = (k, i) => { const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : 0.85 * a + 0.15 * b; };

  function runV2({ qFrac = 0.15, holdD = 7, fundBleedBps = 0, collectTrades = false } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [], trades = [];
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && p1 > 0 && p1 <= lg.e * 0.50) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; }
        else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) { const rk = sigFn(lg.k, i); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1); }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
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
        const bleedS = (x) => fundBleedBps > 0 && fund7Avg(x.k, i) * 10_000 < -fundBleedBps; // short pays neg funding
        const bleedL = (x) => fundBleedBps > 0 && fund7Avg(x.k, i) * 10_000 > fundBleedBps;  // long pays pos funding
        let sh, lo;
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && l.w > 0).map((l) => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x) && !bleedS(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk && !bleedL(x));
          const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x) && !bleedS(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym) && !bleedL(x)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        } else { sh = top.filter((x) => !pk(x) && !bleedS(x)).slice(0, kp); lo = [...top].reverse().filter((x) => !bleedL(x)).slice(0, kp); }
        const rw = (l) => l.map((x) => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, i)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0);
        const sw = (1 / holdD) * gs, lgs = [];
        const logLeg = (x, dir) => {
          if (!collectTrades || i < s0 || i + holdD >= D) return;
          const p0 = x.s.pc[i], p1 = x.s.pc[i + holdD];
          if (!(p0 > 0) || !(p1 > 0)) return;
          let sumF = 0; for (let u = i + 1; u <= i + holdD; u++) sumF += x.s.fund[u] || 0;
          const ret = dir * ((p1 / p0 - 1) - sumF) - 0.0014; // incl. 14bp RT fee
          const r5 = i >= 5 && x.s.pc[i - 5] > 0 ? p0 / x.s.pc[i - 5] - 1 : 0;
          const r20 = i >= 20 && x.s.pc[i - 20] > 0 ? p0 / x.s.pc[i - 20] - 1 : 0;
          let hi20 = p0; for (let u = Math.max(0, i - 20); u <= i; u++) if (x.s.ph[u] > hi20) hi20 = x.s.ph[u];
          const dist20h = hi20 > 0 ? (p0 / hi20 - 1) : 0;
          trades.push({
            day: days[i],
            dir,
            ret,
            win: ret > 0 ? 1 : 0,
            x: [Math.abs(x.v), rv20(x.k, i), Math.log10(Math.max(1, x.q7)), dir * fund7Avg(x.k, i) * 10_000, dir * r5, dir * r20, dist20h, dir < 0 ? 1 : 0, beta30(x.k, i)]
          });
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
      pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * 0.0007);
    }
    return { out, trades };
  }

  console.log('=== 1. PER-COIN TRADE-LEVEL META-LABELER (STRICT OOS `2024-2026`, 7d purge) ===');
  const tRun = runV2({ qFrac: 0.15, holdD: 7, collectTrades: true });
  const tr = tRun.trades.filter((t) => t.day <= '2023-12-24');
  const te = tRun.trades.filter((t) => t.day >= '2024-01-01');
  const fNames = ['absSig','rv20','logQ7','dirFund7Bps','dirRet5','dirRet20','dist20h','isShort','beta30'];
  const D_ = fNames.length;
  const mu = Array.from({ length: D_ }, (_, j) => mean(tr.map((t) => t.x[j])));
  const sd = Array.from({ length: D_ }, (_, j) => Math.max(1e-5, std(tr.map((t) => t.x[j]))));
  const xN = (v) => v.map((x, j) => Math.max(-4, Math.min(4, (x - mu[j]) / sd[j])));

  // Logistic P(win)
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
  const pTe = te.map((t) => { const xn = xN(t.x); let z = bL; for (let j = 0; j < D_; j++) z += wL[j] * xn[j]; return sigmoid(z); });

  // Ridge E[ret]
  const lam = 1000;
  const XtX = Array.from({ length: D_ + 1 }, (_, r) => Array.from({ length: D_ + 1 }, (_, c) => r === c && r < D_ ? lam : 0));
  const Xty = new Float64Array(D_ + 1);
  for (let i = 0; i < tr.length; i++) {
    const row = [...trX[i], 1];
    for (let r = 0; r <= D_; r++) { Xty[r] += row[r] * Math.max(-0.5, Math.min(0.5, tr[i].ret)); for (let c = 0; c <= D_; c++) XtX[r][c] += row[r] * row[c]; }
  }
  const betaR = solveLinear(XtX, Array.from(Xty));
  const rPred = te.map((t) => [...xN(t.x), 1].reduce((s, x, j) => s + x * betaR[j], 0));

  const teRaw = te.map((t) => t.ret);
  const medP = median(pTe), medR = median(rPred);
  const top50L = te.filter((_, i) => pTe[i] >= medP).map((t) => t.ret);
  const bot50L = te.filter((_, i) => pTe[i] < medP).map((t) => t.ret);
  const top50R = te.filter((_, i) => rPred[i] >= medR).map((t) => t.ret);
  const bot50R = te.filter((_, i) => rPred[i] < medR).map((t) => t.ret);
  console.log(`  Entries: train=${tr.length}, OOS test=${te.length} | RAW OOS: mean=${(mean(teRaw)*100).toFixed(2)}% SR/trade=${(mean(teRaw)/std(teRaw)).toFixed(3)} WR=${(mean(te.map(t=>t.win))*100).toFixed(1)}%`);
  console.log(`  LOGISTIC P(win) OOS AUC: ${aucScore(te.map((t) => t.win), pTe).toFixed(4)} | top50% mean=${(mean(top50L)*100).toFixed(2)}% SR=${(mean(top50L)/std(top50L)).toFixed(3)} | bot50% mean=${(mean(bot50L)*100).toFixed(2)}%`);
  console.log(`  RIDGE E[ret]    OOS     | top50% mean=${(mean(top50R)*100).toFixed(2)}% SR=${(mean(top50R)/std(top50R)).toFixed(3)} | bot50% mean=${(mean(bot50R)*100).toFixed(2)}%`);
  console.log('  Ridge weights:', Object.fromEntries(fNames.map((n, j) => [n, +(betaR[j] * 100).toFixed(3)])));

  console.log('\n=== 2. FUNDING-BLEED VETO (`SUPER-X2` & `P1 V2G`, 7Y) ===');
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
  let baseUx = null;
  for (const bp of [0, 50, 30, 20, 10]) {
    const a = runV2({ qFrac: 0.15, holdD: 7, fundBleedBps: bp }).out;
    const b = runV2({ qFrac: 0.10, holdD: 3, fundBleedBps: bp }).out;
    const p1 = a.map((x, i) => 0.5 * x + 0.5 * b[i]);
    const ux = u1(p1); if (bp === 0) baseUx = ux;
    const ps = stats(p1, dsOut), us = stats(ux, dsOut);
    console.log(`  Bleed>${String(bp).padStart(2)}bp/d | P1 SR:${ps.sr.toFixed(2)} (${ps.h1.toFixed(2)}/${ps.h2.toFixed(2)}) DD:${ps.dd.toFixed(1)}% | SUPER-X2: $${us.eq.toFixed(0).padStart(9)} (${us.cagr.toFixed(1)}%) DD:${us.dd.toFixed(1)}% Cal:${us.cal.toFixed(2)} SR:${us.sr.toFixed(2)} (${us.h1.toFixed(2)}/${us.h2.toFixed(2)})`);
  }

  console.log('\n=== 3. `SELF-VOLTARGET` PLATEAU (`SUPER-X2`, STRICTLY `<= 1.0x`) ===');
  for (const tv of [0, 0.12, 0.15, 0.18, 0.20, 0.25]) {
    const out = []; let prev = 1, mults = [];
    for (let rel = 0; rel < baseUx.length; rel++) {
      let m = 1;
      if (tv > 0 && rel >= 20) { const v = Math.max(0.05, std(baseUx.slice(rel - 20, rel)) * Math.sqrt(365)); m = Math.min(1.0, tv / v); }
      out.push(m * baseUx[rel] - Math.abs(m - prev) * 0.0007); prev = m; mults.push(m);
    }
    const s = stats(out, dsOut), bt = blockBoot(out);
    const ex20 = stats(out.filter((_, i) => dsOut[i] >= '2021-01-01'), dsOut.filter((d) => d >= '2021-01-01'));
    const r3 = stats(out.filter((_, i) => dsOut[i] >= '2024-01-01'), dsOut.filter((d) => d >= '2024-01-01'));
    console.log(`  TV ${tv === 0 ? 'OFF ' : `${(tv*100).toFixed(0)}% `} avgM:${mean(mults).toFixed(2)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) | P30:${bt.p30.toFixed(1)}% SRP5:${bt.srP5.toFixed(2)} | EX20:${ex20.sr.toFixed(2)} 3Y:${r3.sr.toFixed(2)}/${r3.dd.toFixed(1)}%`);
  }
  console.log('=== PHASE 22B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
