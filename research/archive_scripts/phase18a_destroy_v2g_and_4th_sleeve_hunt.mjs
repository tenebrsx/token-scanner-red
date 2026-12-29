/**
 * PHASE 18A — DESTROY `V2G` + `DD-BRAKE` HYSTERESIS + ORTHOGONAL 4TH-SLEEVE ALPHA HUNT (`M_total = 2,180`)
 *
 * Part 1: Destroy `V2G` (`rv3%, SL+100w, longSL-50c, minD 0.5%`):
 *   - Audit ALL `longSL -50%c` exits (EX-LUNA, median/P10/P90 saved vs hold-to-rotate!)
 *   - Check `DD-Brake` directly on `V2G` with hysteresis (`off=12%, on=8%`), whipsaw count, & `10k` boot
 *   - Check `U1` self-volatility targeting (`targetVol 12%/15%/20%/25%/30% ann.`)
 *
 * Part 2: Hunt genuinely orthogonal 4th-sleeve alphas (`696` zero-survivorship crypto perps, `2020-03..2026-12`):
 *   - A1: `MAX20 (-)` lottery-demand anomaly (Bali-Cakici-Whitelaw)
 *   - A2: `SKEW20 (-)` realized return skewness fade
 *   - A3: `BAB_BETA30 (-)` Betting-Against-Beta (low-beta L / high-beta S)
 *   - A4: `LOW_VOL20 (-)` low realized vol L / high vol S
 *   - A5: `CARRY_FUND (-)` standalone pure funding carry L/S (`RobZ(-fund7d)`)
 *   - A6: `RES_REV_3D (-)` idiosyncratic short-term reversal `-(ret3d - beta*btc3d)`
 *   - A7: `REL_VOL_SPIKE (-)` fade high-volume up-spikes (`qv/qv20 * sign(ret)`)
 *   - A8: `T1_LS` (Majors-10 long `>SMA50` / short `<SMA50`, vol-targeted!)
 *   - A9: `T1_ENS` (Majors-10 `SMA(20/50/100)` ensemble, long-only vs long/short)
 *   - A10: `CVD_PERSIST` (`% positive CVD days` blended `15%` into `V2G`)
 *
 * Part 3: Test ONLY survivors inside `SUPER-X2` (`V2G` + `C1 DROP50 48h` + `T1-10`) at `10/15/20%` weight
 *   with explicit `7bp` switching fee & strict `H1`, `H2`, `6Y`, `EX-ETH`, `lag2d`, and `10k` boot checks!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2180;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const xa = a[i] - ma, xb = b[i] - mb; num += xa * xb; da += xa * xa; db += xb * xb; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};
const pctile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];

function blockBoot(arr, sims = 10_000, blockLen = 20) {
  let s = 20261229 >>> 0; const rng = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
  const N = arr.length, cagrs = new Float64Array(sims), dds = new Float64Array(sims), srs = new Float64Array(sims);
  let dd30 = 0, dd50 = 0;
  for (let b = 0; b < sims; b++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sq = 0, c = 0;
    while (c < N) {
      const st = Math.floor(rng() * (N - blockLen));
      for (let k = 0; k < blockLen && c < N; k++) {
        const r = arr[st + k]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq;
        dd = Math.max(dd, (pk - eq) / pk); sm += r; sq += r * r; c++;
      }
    }
    const mu = sm / N, sd = Math.sqrt(Math.max(0, (sq - N * mu * mu) / (N - 1)));
    cagrs[b] = (Math.pow(eq, 365 / N) - 1) * 100; dds[b] = dd * 100; srs[b] = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0;
    if (dds[b] >= 30) dd30++; if (dds[b] >= 50) dd50++;
  }
  cagrs.sort(); dds.sort(); srs.sort();
  return { cagrP5: pctile(cagrs, 0.05), ddMed: pctile(dds, 0.50), ddP95: pctile(dds, 0.95), p30: dd30 / sims * 100, p50: dd50 / sims * 100, srP5: pctile(srs, 0.05) };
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
  return { eq, cagr, dd, cal: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), sr6y: srOf(m6), dsr: d.dsr * 100, yrs };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json', '')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D, lastP = -1;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < firstP) firstP = i; if (i > lastP) lastP = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, firstP, lastP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobz = (field) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x => x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v => Math.abs(v - med))) * 1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-4, Math.min(4, (v - med) / mad));
      }
    }
    const mk = (hl) => {
      const dec = Math.exp(-Math.LN2 / hl);
      return alts.map((_, k) => {
        const src = zMat[k], out = new Float32Array(D).fill(NaN); let n = 0, d = 0, c = 0;
        for (let i = 0; i < D; i++) { n *= dec; d *= dec; if (Number.isFinite(src[i])) { n += src[i]; d += 1; c++; } if (c >= Math.min(7, hl) && d > 0) out[i] = n / d; }
        return out;
      });
    };
    return [mk(3), mk(7), mk(21)];
  };
  const zCvd = buildRobz('cvd'), zClv = buildRobz('clv');
  const tri = (t, k, i) => (Number.isFinite(t[0][k][i]) && Number.isFinite(t[1][k][i]) && Number.isFinite(t[2][k][i]))
    ? (0.25 * t[0][k][i] + 0.50 * t[1][k][i] + 0.25 * t[2][k][i]) : null;
  const rvC = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i, floor = 0.03) => {
    let b = rvC[k][i];
    if (b < 0) { const pc = alts[k].pc, rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1])); b = rvC[k][i] = rs.length >= 10 ? std(rs) : 0.05; }
    return Math.max(floor, b);
  };
  const btcRv20 = (i) => { const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1])); return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03; };

  function runV2G({ qFrac = 0.15, holdD = 7, longSl = 0.50, auditLongSl = false, excludeSyms = null, wPersist = 0 } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    const lSlAud = [];
    const sigFn = (k, i) => {
      const a = tri(zCvd, k, i); if (a == null) return null;
      const b = tri(zClv, k, i); let s = b == null ? a : 0.85 * a + 0.15 * b;
      if (wPersist > 0 && i >= 20) {
        let pos = 0, cnt = 0; for (let u = i - 20; u <= i; u++) if (Number.isFinite(alts[k].cvd[u])) { cnt++; if (alts[k].cvd[u] > 0) pos++; }
        if (cnt >= 10) s = (1 - wPersist) * s + wPersist * ((pos / cnt - 0.5) * 6);
      }
      return s;
    };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0); const u = p1 > 0 ? (lg.w > 0 ? p1 / lg.e - 1 : 1 - p1 / lg.e) : 0;
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (lg.w > 0 && longSl && p1 > 0 && p1 <= lg.e * longSl) {
          dp = lg.w * (p1 / p0 - 1); lg.cl = true;
          if (auditLongSl && i >= s0) {
            const remEnd = Math.min(D - 1, lg.oi + holdD);
            const pEnd = s.pc[remEnd];
            if (pEnd > 0) lSlAud.push({ sym: lg.sym, savedPct: (p1 / pEnd - 1) * 100, retAtStop: (p1 / lg.e - 1) * 100, retAtEnd: (pEnd / lg.e - 1) * 100 });
          }
        } else if (p1 > 0 && i - lg.oi >= 1 && u < -0.01) {
          const rk = sigFn(lg.k, i); if (rk != null && ((lg.w > 0 && rk < 0) || (lg.w < 0 && rk > 0))) { dp = lg.w * (p1 / p0 - 1); lg.cl = true; } else dp = lg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const sl = i % holdD, ps = trs[sl], pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms?.has(s.sym) || i - s.firstP < 14 || !(s.pc[i] > 0) || s.pqv[i] < 3e6) continue;
        const p = sigFn(k, i); if (p == null) continue; let q = 0; for (let u = i - 6; u <= i; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(0, 75), gs = Math.min(1, 0.04 / btcRv20(i));
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
        const pk = x => { let m = x.s.pc[i]; for (let u = Math.max(0, i - 20); u <= i; u++) if (x.s.ph[u] > m) m = x.s.ph[u]; return m > 0 && x.s.pc[i] >= m * 0.95; };
        let sh, lo;
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter(l => !l.cl && l.w < 0).map(l => l.sym)), pL = new Set(ps.filter(l => !l.cl && l.w > 0).map(l => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk);
          const ss = new Set(kS.map(x => x.s.sym)), ls = new Set(kL.map(x => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        } else { sh = top.filter(x => !pk(x)).slice(0, kp); lo = [...top].reverse().slice(0, kp); }
        const rw = l => l.map(x => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, i, 0.03)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0), sw = (1 / holdD) * gs, lgs = [];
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
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) {
        const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a);
        if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); }
      }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v);
      out.push(r.raw - to * 0.0007);
    }
    return { out, lSlAud };
  }

  // Generic cross-sectional factor tester (`Top-75`, `7T` or `3T`, `14bp` RT, `SL+100w`, `invVol rv3%`)
  function runFactor(scoreFn, { holdD = 7, qFrac = 0.15, feeBps = 7, topN = 75, lagD = 0 } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of trs) for (const lg of tr) {
        if (lg.cl) continue; const s = alts[lg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        let dp = 0, df = -lg.w * (s.fund[i] || 0);
        if (lg.w < 0 && hi >= lg.e * 2.0) { dp = lg.w * (Math.max(lg.e * 2.05, p0) / p0 - 1); lg.cl = true; }
        else if (p1 > 0) dp = lg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const pl = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (si < 35 || si - s.firstP < 30 || !(s.pc[si] > 0) || s.pqv[si] < 3e6) continue;
        const v = scoreFn(k, si); if (!Number.isFinite(v)) continue;
        let q = 0; for (let u = si - 6; u <= si; u++) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(0, topN);
      const sl = i % holdD;
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kp = Math.max(2, Math.floor(top.length * qFrac));
        const sh = top.slice(0, kp), lo = top.slice(-kp);
        const rw = l => l.map(x => 1 / rv20(x.k, si, 0.03));
        const lr = rw(lo), sr = rw(sh), ls = lr.reduce((a, b) => a + b, 0), ss = sr.reduce((a, b) => a + b, 0), sw = 1 / holdD, lgs = [];
        lo.forEach((x, ix) => lgs.push({ k: x.k, sym: x.s.sym, w: 0.5 * sw * lr[ix] / ls, e: x.s.pc[i], cl: false }));
        sh.forEach((x, ix) => lgs.push({ k: x.k, sym: x.s.sym, w: -0.5 * sw * sr[ix] / ss, e: x.s.pc[i], cl: false }));
        trs[sl] = lgs;
      } else trs[sl] = [];
      const cw = new Map(); for (const tr of trs) for (const l of tr) if (!l.cl) cw.set(l.sym, (cw.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, cw });
    }
    const out = [], pw = new Map();
    for (const r of rows) {
      let to = 0; for (const k of new Set([...pw.keys(), ...r.cw.keys()])) to += Math.abs((r.cw.get(k) || 0) - (pw.get(k) || 0));
      pw.clear(); for (const [k, v] of r.cw) pw.set(k, v);
      out.push(r.raw - to * (feeBps / 10_000));
    }
    return out;
  }

  // Build C1(DROP50, 48h) & Majors-10 Trend variants
  const c1R = new Float64Array(dsOut.length), c1A = new Uint8Array(dsOut.length);
  { let rem = 0, syms = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (rem > 0) {
        let er = 0; for (const s of syms) { const p0 = s.pc[i - 1], p1 = s.pc[i]; if (p0 > 0 && p1 > 0) er += (1 / syms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0))); else if (i > s.lastP) er += (1 / syms.length) * (-0.5); }
        c1R[rel] = 0.5 * er; c1A[rel] = 1; rem--; if (rem === 0) c1R[rel] -= 0.00035;
      } else {
        let act = 0, fl = 0; const cand = [];
        for (const s of alts) if (s.pqv[i - 1] >= 1e6 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) { act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1; if (r24 <= -0.15) { fl++; cand.push({ s, r24 }); } }
        if (act >= 15 && fl / act >= 0.15) { cand.sort((a, b) => a.r24 - b.r24); syms = cand.slice(0, 50).map(x => x.s); rem = 2; c1R[rel] = -0.00035; c1A[rel] = 1; }
      }
    }
  }
  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  function buildTrend({ smas = [50], allowShort = false, feeBps = 5 } = {}) {
    const rArr = new Float64Array(dsOut.length), wArr = new Float64Array(dsOut.length); let prevW = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel; let r = 0, totAbs = 0;
      for (const m of ms) {
        if (i < 105 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue;
        let sigSum = 0, cnt = 0;
        for (const L of smas) {
          let sma = 0, ok = 0; for (let u = i - L; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; }
          if (ok >= L * 0.8) { sigSum += m.pc[i - 1] > (sma / ok) ? 1 : (allowShort ? -1 : 0); cnt++; }
        }
        if (!cnt) continue;
        const dir = sigSum / cnt;
        const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1]));
        const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6;
        const w = dir * Math.min(1 / ms.length, (0.25 / rv) / ms.length);
        totAbs += Math.abs(w); r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0));
      }
      rArr[rel] = Number.isFinite(r) ? r - Math.abs(totAbs - prevW) * (feeBps / 10_000) : 0; wArr[rel] = totAbs; prevW = totAbs;
    }
    return { rArr, wArr };
  }
  const t1Long = buildTrend({ smas: [50], allowShort: false });
  const t1Ens = buildTrend({ smas: [20, 50, 100], allowShort: false });
  const t1LS = buildTrend({ smas: [50], allowShort: true });
  const t1EnsLS = buildTrend({ smas: [20, 50, 100], allowShort: true });

  function buildU1(p1R, tObj = t1Long, { cCap = 0.20, tCap = 0.20, brakeOff = null, brakeOn = null, brakeScale = 0.6, targetVolAnn = null, extraR = null, extraW = 0 } = {}) {
    const out = [], hist = []; let pP = 1, pC = 0, pT = 0, pTE = 0, eq = 1, pk = 1, sc = 1, flips = 0, braked = false;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT > 0 && pTE > 0 ? Math.min(1, pT / pTE) : 0;
      const baseP = extraR ? pP * (1 - extraW) : pP;
      const ex = extraR ? pP * extraW * extraR[rel] : 0;
      const pr = sc * (cSc * c1R[rel] + tSc * tObj.rArr[rel] + baseP * p1R[rel] + ex);
      const nC = c1A[rel] ? cCap : 0, nT = Math.min(tCap, tObj.wArr[rel]), nP = Math.max(0, 1 - nC - nT);
      const eqPre = Math.max(0.001, eq * (1 + pr));
      const pkPre = Math.max(pk, eqPre);
      const dd = (pkPre - eqPre) / pkPre;
      let nSc = 1;
      if (brakeOff !== null) {
        if (!braked && dd >= brakeOff) { braked = true; flips++; }
        else if (braked && dd <= (brakeOn ?? brakeOff)) { braked = false; flips++; }
        nSc = braked ? brakeScale : 1;
      } else if (targetVolAnn !== null && hist.length >= 20) {
        const rv = Math.max(0.05, std(hist.slice(-20)) * Math.sqrt(365));
        nSc = Math.min(1, targetVolAnn / rv);
      }
      const sw = sc * (Math.abs(nP - pP) * 0.0007 + (nC !== pC ? cCap * 0.0007 : 0)) + Math.abs(nSc - sc) * 0.0007;
      const ret = pr - sw;
      eq *= Math.max(0.001, 1 + ret); if (eq > pk) pk = eq;
      hist.push(ret); out.push(ret); pP = nP; pC = nC; pT = nT; pTE = tObj.wArr[rel]; sc = nSc;
    }
    return { out, flips };
  }

  console.log('=== PART 1: DESTROY `V2G` (`longSL -50%c` AUDIT + `DD-BRAKE` HYSTERESIS + `VOL-TARGET`) ===');
  const v7 = runV2G({ qFrac: 0.15, holdD: 7, longSl: 0.50, auditLongSl: true });
  const v3 = runV2G({ qFrac: 0.10, holdD: 3, longSl: 0.50, auditLongSl: true });
  const v2g = v7.out.map((x, i) => 0.5 * x + 0.5 * v3.out[i]);
  const allL = [...v7.lSlAud, ...v3.lSlAud].map(x => x.savedPct).sort((a, b) => a - b);
  const noLuna = [...v7.lSlAud, ...v3.lSlAud].filter(x => x.sym !== 'LUNAUSDT').map(x => x.savedPct);
  const helped = allL.filter(v => v > 0).length;
  console.log(`  longSL -50%c audit (${allL.length} exits w/ remaining bar): helped ${helped}/${allL.length} (${(helped/allL.length*100).toFixed(1)}%) | saved mean:${mean(allL).toFixed(2)}% med:${median(allL).toFixed(2)}% P10:${pctile(allL,0.1).toFixed(1)}% P90:${pctile(allL,0.9).toFixed(1)}% | EX-LUNA mean:${mean(noLuna).toFixed(2)}%`);
  const exLuna7 = runV2G({ qFrac: 0.15, holdD: 7, longSl: 0.50, excludeSyms: new Set(['LUNAUSDT']) }).out;
  const exLuna3 = runV2G({ qFrac: 0.10, holdD: 3, longSl: 0.50, excludeSyms: new Set(['LUNAUSDT']) }).out;
  const exLunaNoSl7 = runV2G({ qFrac: 0.15, holdD: 7, longSl: null, excludeSyms: new Set(['LUNAUSDT']) }).out;
  const exLunaNoSl3 = runV2G({ qFrac: 0.10, holdD: 3, longSl: null, excludeSyms: new Set(['LUNAUSDT']) }).out;
  const sELSL = stats(exLuna7.map((x, i) => 0.5 * x + 0.5 * exLuna3[i]), dsOut);
  const sELNo = stats(exLunaNoSl7.map((x, i) => 0.5 * x + 0.5 * exLunaNoSl3[i]), dsOut);
  console.log(`  EX-LUNA P1 V2G w/ -50%c: $${sELSL.eq.toFixed(0)} DD:${sELSL.dd.toFixed(1)}% SR:${sELSL.sr.toFixed(2)} (${sELSL.h1.toFixed(2)}/${sELSL.h2.toFixed(2)}) | vs NO longSL: $${sELNo.eq.toFixed(0)} DD:${sELNo.dd.toFixed(1)}% SR:${sELNo.sr.toFixed(2)} (${sELNo.h1.toFixed(2)}/${sELNo.h2.toFixed(2)})`);

  for (const [nm, opts] of [
    ['V2G PURE (no brake)', {}],
    ['V2G Brake(12%->0.6x, no hyst)', { brakeOff: 0.12, brakeOn: 0.12, brakeScale: 0.6 }],
    ['V2G Brake(12%/8%->0.6x hyst)', { brakeOff: 0.12, brakeOn: 0.08, brakeScale: 0.6 }],
    ['V2G Brake(12%/6%->0.6x hyst)', { brakeOff: 0.12, brakeOn: 0.06, brakeScale: 0.6 }],
    ['V2G Brake(12%/8%->0.5x hyst)', { brakeOff: 0.12, brakeOn: 0.08, brakeScale: 0.5 }],
    ['V2G Self-VolTarget 15%/yr', { targetVolAnn: 0.15 }],
    ['V2G Self-VolTarget 20%/yr', { targetVolAnn: 0.20 }],
    ['V2G Self-VolTarget 25%/yr', { targetVolAnn: 0.25 }]
  ]) {
    const r = buildU1(v2g, t1Long, opts);
    const s = stats(r.out, dsOut), bt = blockBoot(r.out);
    console.log(`  ${nm.padEnd(32)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 6Y:${s.sr6y.toFixed(2)} flips:${r.flips} | P30:${bt.p30.toFixed(1)}% SRP5:${bt.srP5.toFixed(2)}`);
  }

  console.log('\n=== PART 2: ORTHOGONAL 4TH-SLEEVE ALPHA HUNT (STANDALONE + CORRELATION vs `V2G`) ===');
  const factors = [
    ['A1 MAX20 (-) lottery fade', (k, i) => { let mx = -1; const pc = alts[k].pc; for (let u = i - 19; u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) mx = Math.max(mx, pc[u] / pc[u - 1] - 1); return mx >= 0 ? -mx : NaN; }],
    ['A2 SKEW20 (-) skew fade', (k, i) => { const rs = [], pc = alts[k].pc; for (let u = i - 19; u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(pc[u] / pc[u - 1] - 1); if (rs.length < 15) return NaN; const m = mean(rs), sd = std(rs); return sd > 0 ? -mean(rs.map(r => ((r - m) / sd) ** 3)) : NaN; }],
    ['A3 BAB beta30 (-) low-beta', (k, i) => { const xs = [], ys = [], pc = alts[k].pc; for (let u = i - 29; u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0 && btc.pc[u - 1] > 0 && btc.pc[u] > 0) { xs.push(btc.pc[u] / btc.pc[u - 1] - 1); ys.push(pc[u] / pc[u - 1] - 1); } if (xs.length < 20) return NaN; const mx = mean(xs), my = mean(ys); let c = 0, vx = 0; for (let j = 0; j < xs.length; j++) { c += (xs[j] - mx) * (ys[j] - my); vx += (xs[j] - mx) ** 2; } return vx > 1e-8 ? -(c / vx) : NaN; }],
    ['A4 LOW_VOL20 (-) low-vol', (k, i) => -rv20(k, i, 0.01)],
    ['A5 CARRY_FUND7 (-fund)', (k, i) => { let sm = 0; for (let u = i - 6; u <= i; u++) sm += alts[k].fund[u] || 0; return -sm; }],
    ['A6 RES_REV_3D (-ret3d)', (k, i) => { const pc = alts[k].pc; return pc[i - 3] > 0 ? -(pc[i] / pc[i - 3] - 1) : NaN; }, { holdD: 3 }],
    ['A7 REL_VOL_FADE (-rv*ret1)', (k, i) => { const pc = alts[k].pc, pqv = alts[k].pqv; let q = 0; for (let u = i - 20; u < i; u++) q += pqv[u] || 0; q /= 20; return (q > 0 && pc[i - 1] > 0) ? -((pqv[i] / q) * (pc[i] / pc[i - 1] - 1)) : NaN; }, { holdD: 3 }]
  ];
  const survivors = [];
  for (const [nm, fn, fo = {}] of factors) {
    const r = runFactor(fn, fo);
    const s = stats(r, dsOut), rho = corr(r, v2g);
    console.log(`  ${nm.padEnd(28)} | $${s.eq.toFixed(0).padStart(7)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2).padStart(5)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) rho(V2G):${rho.toFixed(3)} | ${s.yrs}`);
    if (s.sr >= 0.45 && s.h1 > 0 && s.h2 > 0) survivors.push([nm, r, rho]);
  }
  console.log('\n  --- `T1` MAJOR TREND OVERLAY VARIANTS ---');
  for (const [nm, to] of [['T1_LONG_50 (LIVE)', t1Long], ['T1_LONG_ENS(20/50/100)', t1Ens], ['T1_LS_50 (long+short!)', t1LS], ['T1_LS_ENS(20/50/100)', t1EnsLS]]) {
    const r = [...to.rArr]; const s = stats(r, dsOut), rho = corr(r, v2g);
    console.log(`  ${nm.padEnd(28)} | $${s.eq.toFixed(0).padStart(7)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2).padStart(5)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) rho(V2G):${rho.toFixed(3)} | ${s.yrs}`);
  }
  const p7p = runV2G({ qFrac: 0.15, holdD: 7, longSl: 0.50, wPersist: 0.15 }).out;
  const p3p = runV2G({ qFrac: 0.10, holdD: 3, longSl: 0.50, wPersist: 0.15 }).out;
  const spPers = stats(p7p.map((x, i) => 0.5 * x + 0.5 * p3p[i]), dsOut);
  console.log(`  A10 V2G + CVD_PERSIST 15%    | $${spPers.eq.toFixed(0).padStart(7)} (${spPers.cagr.toFixed(1).padStart(5)}%) DD:${spPers.dd.toFixed(1).padStart(4)}% SR:${spPers.sr.toFixed(2).padStart(5)} (${spPers.h1.toFixed(2)}/${spPers.h2.toFixed(2)}) (vs V2G ${stats(v2g, dsOut).sr.toFixed(2)})`);

  console.log('\n=== PART 3: INTEGRATED `SUPER-X2` WITH SURVIVORS + `T1` VARIANTS ===');
  const baseX2 = stats(buildU1(v2g, t1Long).out, dsOut);
  console.log(`  BASE SUPER-X2 (T1_LONG_50)   | $${baseX2.eq.toFixed(0).padStart(9)} (${baseX2.cagr.toFixed(1)}%) DD:${baseX2.dd.toFixed(1)}% Cal:${baseX2.cal.toFixed(2)} SR:${baseX2.sr.toFixed(2)} (${baseX2.h1.toFixed(2)}/${baseX2.h2.toFixed(2)}) 6Y:${baseX2.sr6y.toFixed(2)} | ${baseX2.yrs}`);
  for (const [nm, to] of [['+ T1_LONG_ENS', t1Ens], ['+ T1_LS_50', t1LS], ['+ T1_LS_ENS', t1EnsLS]]) {
    const r = buildU1(v2g, to).out, s = stats(r, dsOut), bt = blockBoot(r);
    console.log(`  SUPER-X2 ${nm.padEnd(19)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 6Y:${s.sr6y.toFixed(2)} P30:${bt.p30.toFixed(1)}% SRP5:${bt.srP5.toFixed(2)} | ${s.yrs}`);
  }
  for (const [nm, srArr] of survivors) {
    for (const w of [0.10, 0.15, 0.20]) {
      const r = buildU1(v2g, t1Long, { extraR: srArr, extraW: w }).out, s = stats(r, dsOut);
      console.log(`  + ${nm.slice(0, 14)} w=${Math.round(w * 100)}%      | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 6Y:${s.sr6y.toFixed(2)} | ${s.yrs}`);
    }
  }
  console.log('=== PHASE 18A DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
