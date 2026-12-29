/**
 * PHASE 17A — `SUPER-X v2` FULL ABLATION, `DD-BRAKE` PLATEAU & 10,000-PATH BLOCK BOOTSTRAP (7Y)
 *
 * Ruthlessly tries to DESTROY every candidate upgrade from Phase 16:
 *   - `rvFloor = 0.03` (caps low-vol major tilt; verified plateau 0.03..0.04)
 *   - Short SL: `wick +60%` vs `wick +100%` vs `close +100%` vs `close +100% + hard wick +150%`
 *   - Long guard: `none` vs `noKnife r3d<=-45%` vs `close longSl -50%` (checked on single-day worst loss!)
 *   - `minDeltaW = 0.005 / 0.010` (cuts micro-churn)
 *   - `DD-Brake` full `4x4` plateau `{thr: 10,12,15,18%} x {scale: 0.4,0.5,0.6,0.7}` + recovery-whipsaw check
 *   - Gate: MUST beat `LIVE SUPER-X` across 7Y, 6Y modern, H1, H2, EX-ETH, lag2d, 50bp, AND 10k boot!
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
const DAY_MS = 86_400_000, M_TOTAL = 2120;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };
const pctile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];

function makeRng(seed = 20261228) {
  let s = seed >>> 0;
  return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 4294967296; };
}

function blockBootstrap(arr, { sims = 10_000, blockLen = 20 } = {}) {
  const rng = makeRng(20261228);
  const N = arr.length;
  const cagrs = new Float64Array(sims), dds = new Float64Array(sims), srs = new Float64Array(sims);
  let dd30 = 0, dd50 = 0;
  for (let b = 0; b < sims; b++) {
    let eq = 1, pk = 1, dd = 0, sum = 0, sumSq = 0, cnt = 0;
    while (cnt < N) {
      const st = Math.floor(rng() * (N - blockLen));
      for (let k = 0; k < blockLen && cnt < N; k++) {
        const r = arr[st + k];
        eq *= Math.max(0.001, 1 + r);
        if (eq > pk) pk = eq;
        const curDd = (pk - eq) / pk;
        if (curDd > dd) dd = curDd;
        sum += r; sumSq += r * r; cnt++;
      }
    }
    const mu = sum / N, sd = Math.sqrt(Math.max(0, (sumSq - N * mu * mu) / (N - 1)));
    cagrs[b] = (Math.pow(eq, 365 / N) - 1) * 100;
    dds[b] = dd * 100;
    srs[b] = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0;
    if (dds[b] >= 30) dd30++;
    if (dds[b] >= 50) dd50++;
  }
  cagrs.sort(); dds.sort(); srs.sort();
  return {
    cagrMed: pctile(cagrs, 0.50), cagrP5: pctile(cagrs, 0.05),
    ddMed: pctile(dds, 0.50), ddP95: pctile(dds, 0.95),
    pDd30: (dd30 / sims) * 100, pDd50: (dd50 / sims) * 100,
    srP5: pctile(srs, 0.05)
  };
}

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0, worstDay = 0; const h1 = [], h2 = [], m6 = [], byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    if (r < worstDay) worstDay = r;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); if (y <= '2023') h1.push(r); else h2.push(r); if (y >= '2021') m6.push(r);
    byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = [...byYr.entries()].sort().map(([y, v]) => `${y.slice(2)}:${((v - 1) * 100 >= 0 ? '+' : '') + ((v - 1) * 100).toFixed(0)}`).join(' ');
  return { eq, cagr, dd, calmar: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), sr6y: srOf(m6), dsr: d.dsr * 100, worstDay: worstDay * 100, yrs };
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
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i, floor = 0.015) => {
    let base = rvCache[k][i];
    if (base < 0) {
      const pc = alts[k].pc, rs = [];
      for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1]));
      base = (rvCache[k][i] = rs.length >= 10 ? std(rs) : 0.05);
    }
    return Math.max(floor, base);
  };
  const btcRv20 = (i) => {
    const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1]));
    return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03;
  };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25 * tri[0][k][i] + 0.50 * tri[1][k][i] + 0.25 * tri[2][k][i]) : null;

  function runP1({
    wClv = 0.15, qFrac = 0.15, holdD = 7, topN = 75, lagD = 0, feeBps = 7,
    excludeSyms = null, rvFloor = 0.015, shortSlMode = 'wick', shortSlMult = 1.60,
    shortHardWickMult = null, longSlCloseMult = null, longCrashBlock = null, minDeltaW = 0
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => {
      if (i < 0) return null;
      const a = evalTri(zCvd, k, i); if (a == null) return null;
      if (!wClv) return a; const b = evalTri(zClv, k, i); return b == null ? a : (1 - wClv) * a + wClv * b;
    };
    let sHits = 0, sHardHits = 0, lHits = 0;

    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = alts[leg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        let dp = 0, df = -leg.w * (s.fund[i] || 0);
        const uRet = p1 > 0 ? (leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry)) : 0;
        if (leg.w < 0) {
          if (shortHardWickMult && hi > 0 && hi >= leg.entry * shortHardWickMult) {
            dp = leg.w * (Math.max(leg.entry * (shortHardWickMult + 0.05), p0) / p0 - 1); leg.closed = true; if (i >= s0) sHardHits++;
          } else if (shortSlMode === 'wick' && shortSlMult && hi > 0 && hi >= leg.entry * shortSlMult) {
            dp = leg.w * (Math.max(leg.entry * (shortSlMult + 0.05), p0) / p0 - 1); leg.closed = true; if (i >= s0) sHits++;
          } else if (shortSlMode === 'close' && shortSlMult && p1 > 0 && p1 >= leg.entry * shortSlMult) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true; if (i >= s0) sHits++;
          } else if (p1 > 0 && i - leg.openI >= 1 && uRet < -0.01 && (sigFn(leg.k, si) ?? -1) > 0) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true;
          } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        } else {
          if (longSlCloseMult && p1 > 0 && p1 <= leg.entry * longSlCloseMult) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true; if (i >= s0) lHits++;
          } else if (p1 > 0 && i - leg.openI >= 1 && uRet < -0.01 && (sigFn(leg.k, si) ?? 1) < 0) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true;
          } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        }
        raw += dp + df;
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms?.has(s.sym)) continue;
        if (si < 14 || si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3_000_000) continue;
        const p = sigFn(k, si); if (p === null) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        const r3d = (si >= 3 && s.pc[si - 3] > 0) ? (s.pc[si] / s.pc[si - 3] - 1) : 0;
        pool.push({ k, s, q7: q7 / 7, v: p, r3d });
      }
      pool.sort((a, b) => b.q7 - a.q7); const top = pool.slice(0, topN);
      const gS = Math.min(1, 0.04 / btcRv20(si));
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kPick = Math.max(2, Math.floor(top.length * qFrac));
        const isPk = (x) => { let pk = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > pk) pk = x.s.ph[u]; return pk > 0 && x.s.pc[si] >= pk * 0.95; };
        const isKnife = (x) => longCrashBlock !== null && x.r3d <= longCrashBlock;
        let sh, lo;
        if (prevSlot.length) {
          const bufK = Math.max(kPick + 1, Math.floor(top.length * 0.25));
          const pS = new Set(prevSlot.filter(l => !l.closed && l.w < 0).map(l => l.sym));
          const pL = new Set(prevSlot.filter(l => !l.closed && l.w > 0).map(l => l.sym));
          const kS = top.filter((x, idx) => pS.has(x.s.sym) && idx < bufK && !isPk(x));
          const kL = [...top].reverse().filter((x, idx) => pL.has(x.s.sym) && idx < bufK && !isKnife(x));
          const sSet = new Set(kS.map(x => x.s.sym)), lSet = new Set(kL.map(x => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kPick) break; if (!sSet.has(x.s.sym) && !isPk(x)) { sh.push(x); sSet.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kPick) break; if (!lSet.has(x.s.sym) && !sSet.has(x.s.sym) && !isKnife(x)) { lo.push(x); lSet.add(x.s.sym); } }
          sh = sh.slice(0, kPick); lo = lo.slice(0, kPick);
        } else { sh = top.filter(x => !isPk(x)).slice(0, kPick); lo = [...top].reverse().filter(x => !isKnife(x)).slice(0, kPick); }
        const rw = (list) => list.map(x => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, si, rvFloor)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const lR = rw(lo), sR = rw(sh), lS = lR.reduce((a, b) => a + b, 0), sS = sR.reduce((a, b) => a + b, 0), sl = (1 / holdD) * gS, legs = [];
        lo.forEach((x, idx) => { const w = lS > 0 ? 0.5 * sl * (lR[idx] / lS) : 0; if (w > 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        sh.forEach((x, idx) => { const w = sS > 0 ? -0.5 * sl * (sR[idx] / sS) : 0; if (w < 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        tranches[slot] = legs;
      } else tranches[slot] = [];
      const curW = new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym, (curW.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, curW });
    }
    const out = [], prevW = new Map();
    for (const row of rows) {
      let to = 0; const effW = new Map();
      for (const k of new Set([...prevW.keys(), ...row.curW.keys()])) {
        const pw = prevW.get(k) || 0, nw = row.curW.get(k) || 0, dw = Math.abs(nw - pw);
        if (minDeltaW > 0 && dw < minDeltaW && nw !== 0 && pw !== 0) effW.set(k, pw);
        else { to += dw; if (nw !== 0) effW.set(k, nw); }
      }
      prevW.clear(); for (const [k, v] of effW) prevW.set(k, v);
      out.push(row.raw - to * (feeBps / 10_000));
    }
    return { rets: out, sHits, sHardHits, lHits };
  }

  function buildC({ brThr = 0.15, hold = 2, nPick = 50, selector = 'DROP', rtBpsOneWay = 7 } = {}) {
    const rArr = new Float64Array(dsOut.length), actArr = new Uint8Array(dsOut.length); let epRem = 0, epSyms = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (epRem > 0) {
        let er = 0;
        for (const s of epSyms) {
          const p0 = s.pc[i - 1], p1 = s.pc[i];
          if (Number.isFinite(p0) && p0 > 0 && Number.isFinite(p1) && p1 > 0) er += (1 / epSyms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0)));
          else if (i > s.lastP) er += (1 / epSyms.length) * (-0.5);
        }
        rArr[rel] = 0.5 * er; actArr[rel] = 1; epRem--; if (epRem === 0) rArr[rel] -= 0.5 * (rtBpsOneWay / 10_000);
      } else {
        let act = 0, flush = 0; const cand = [];
        for (const s of alts) if (s.pqv[i - 1] >= 1_000_000 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) {
          act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1; if (r24 <= -0.15) { flush++; cand.push({ s, r24, qv: s.pqv[i - 1] }); }
        }
        if (act >= 15 && flush / act >= brThr) {
          if (selector === 'LIQ') cand.sort((a, b) => b.qv - a.qv); else cand.sort((a, b) => a.r24 - b.r24);
          epSyms = cand.slice(0, Math.min(nPick, cand.length)).map(x => x.s); epRem = hold; rArr[rel] = -0.5 * (rtBpsOneWay / 10_000); actArr[rel] = 1;
        }
      }
    }
    return { rArr, actArr };
  }
  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    for (const m of ms) {
      if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue;
      let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok;
      const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1]));
      const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6;
      const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0;
      tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0));
    }
    t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
  }
  const c1Live = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 7 });
  const c1Live100 = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 100 });

  const buildU1 = (p1R, cObj, cCap = 0.20, tCap = 0.20, ddBrake = null) => {
    const out = []; let prevP = 1, prevC = 0, prevT = 0, prevTE = 0, eq = 1, pk = 1, prevScale = 1;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const dd = pk > 0 ? (pk - eq) / pk : 0;
      const scale = ddBrake && dd >= ddBrake.thr ? ddBrake.scale : 1;
      const cSc = prevC > 0 ? prevC / 0.5 : 0, tSc = prevT > 0 && prevTE > 0 ? Math.min(1, prevT / prevTE) : 0;
      const pr = prevScale * (cSc * cObj.rArr[rel] + tSc * t1R[rel] + prevP * p1R[rel]);
      const nC = cObj.actArr[rel] ? cCap : 0, nT = Math.min(tCap, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      const sw = prevScale * (Math.abs(nP - prevP) * 0.0007 + (nC !== prevC ? cCap * 0.0007 : 0)) + Math.abs(scale - prevScale) * 0.0007;
      const ret = pr - sw;
      eq *= Math.max(0.001, 1 + ret); if (eq > pk) pk = eq;
      out.push(ret); prevP = nP; prevC = nC; prevT = nT; prevTE = t1W[rel]; prevScale = scale;
    }
    return out;
  };
  const ens = (o = {}) => {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, ...o });
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, ...o });
    return { rets: a.rets.map((x, i) => 0.5 * x + 0.5 * b.rets[i]), sH: a.sHits + b.sHits, sHard: a.sHardHits + b.sHardHits, lH: a.lHits + b.lHits };
  };
  const configs = [
    ['V1_LIVE (SL+60w, rv1.5%)', { rvFloor: 0.015, shortSlMode: 'wick', shortSlMult: 1.60 }],
    ['V2A (SL+100c+150w, rv3%)', { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50 }],
    ['V2B (V2A + minD 0.005)',   { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50, minDeltaW: 0.005 }],
    ['V2C (V2B + longSL -50c)',  { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50, minDeltaW: 0.005, longSlCloseMult: 0.50 }],
    ['V2D (V2B + noKnife -45%)', { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50, minDeltaW: 0.005, longCrashBlock: -0.45 }],
    ['V2E (V2C + noKnife -45%)', { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50, minDeltaW: 0.005, longSlCloseMult: 0.50, longCrashBlock: -0.45 }],
    ['V2F (SL+100w + rv3% + minD.005)', { rvFloor: 0.03, shortSlMode: 'wick', shortSlMult: 2.00, minDeltaW: 0.005 }],
    ['V2G (V2F + longSL -50c)',  { rvFloor: 0.03, shortSlMode: 'wick', shortSlMult: 2.00, minDeltaW: 0.005, longSlCloseMult: 0.50 }],
    ['V2H (V2B + minD 0.010 + lSL-50c)', { rvFloor: 0.03, shortSlMode: 'close', shortSlMult: 2.00, shortHardWickMult: 2.50, minDeltaW: 0.010, longSlCloseMult: 0.50 }]
  ];

  console.log('=== 1. FULL `SUPER-X` V1 vs V2 HEAD-TO-HEAD (ACTUAL LIVE `C1 DROP50 48h` + `T1-10`, M=2,120) ===');
  const results = {};
  for (const [nm, o] of configs) {
    const p = ens(o);
    const u = buildU1(p.rets, c1Live);
    const s = stats(u, dsOut);
    const boot = blockBootstrap(u, { sims: 10_000, blockLen: 20 });
    const exEth = stats(ens({ ...o, excludeSyms: new Set(['ETHUSDT']) }).rets, dsOut);
    const ex5 = stats(ens({ ...o, excludeSyms: MAJORS5 }).rets, dsOut);
    const l2 = stats(ens({ ...o, lagD: 2 }).rets, dsOut);
    const f50 = stats(ens({ ...o, feeBps: 50 }).rets, dsOut);
    const c100 = stats(buildU1(p.rets, c1Live100), dsOut);
    results[nm] = { u, s, boot, p };
    console.log(`  ${nm.padEnd(34)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.calmar.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 6Y:${s.sr6y.toFixed(2)} wrstD:${s.worstDay.toFixed(1)}% [S:${p.sH}/H:${p.sHard}/L:${p.lH}]`);
    console.log(`     -> boot CAGR:${boot.cagrMed.toFixed(1)}%[${boot.cagrP5.toFixed(1)}%] DD:${boot.ddMed.toFixed(1)}%[${boot.ddP95.toFixed(1)}%] P30:${boot.pDd30.toFixed(1)}% P50:${boot.pDd50.toFixed(1)}% SRP5:${boot.srP5.toFixed(2)} | EX-ETH:${exEth.sr.toFixed(2)} EX5:${ex5.sr.toFixed(2)} lag2:${l2.sr.toFixed(2)} 50bp:${f50.sr.toFixed(2)} C100:${c100.sr.toFixed(2)} | ${s.yrs}`);
  }

  console.log('\n=== 2. `DD-BRAKE` 4x4 PLATEAU ON `V2C` (EXPLICIT 7bp SCALE-SWITCHING FEE!) ===');
  const v2cP = results['V2C (V2B + longSL -50c)'].p;
  for (const thr of [0.10, 0.12, 0.15, 0.18]) {
    const parts = [];
    for (const sc of [0.4, 0.5, 0.6, 0.7]) {
      const s = stats(buildU1(v2cP.rets, c1Live, 0.20, 0.20, { thr, scale: sc }), dsOut);
      parts.push(`s${sc}: SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) DD${s.dd.toFixed(1)}% $${(s.eq / 1e6).toFixed(2)}M`);
    }
    console.log(`  thr=${Math.round(thr * 100)}% | ${parts.join(' | ')}`);
  }
  const v2cBr = buildU1(v2cP.rets, c1Live, 0.20, 0.20, { thr: 0.12, scale: 0.6 });
  const brBoot = blockBootstrap(v2cBr, { sims: 10_000, blockLen: 20 });
  const brS = stats(v2cBr, dsOut);
  console.log(`  V2C+Brake(12%->0.6x) BOOT: $${brS.eq.toFixed(0)} (${brS.cagr.toFixed(1)}%) DD:${brS.dd.toFixed(1)}% Cal:${brS.calmar.toFixed(2)} SR:${brS.sr.toFixed(2)} (${brS.h1.toFixed(2)}/${brS.h2.toFixed(2)}) | CAGR:${brBoot.cagrMed.toFixed(1)}%[${brBoot.cagrP5.toFixed(1)}%] DD:${brBoot.ddMed.toFixed(1)}%[${brBoot.ddP95.toFixed(1)}%] P30:${brBoot.pDd30.toFixed(1)}% P50:${brBoot.pDd50.toFixed(1)}% SRP5:${brBoot.srP5.toFixed(2)}`);

  console.log('\n=== 3. `SUPER-G` (C3 LIQ20 96h) CHECK WITH `V2C` ===');
  const c3Live = buildC({ brThr: 0.15, hold: 4, nPick: 20, selector: 'LIQ', rtBpsOneWay: 7 });
  const g1 = stats(buildU1(results['V1_LIVE (SL+60w, rv1.5%)'].p.rets, c3Live), dsOut);
  const g2 = stats(buildU1(v2cP.rets, c3Live), dsOut);
  const g2Boot = blockBootstrap(buildU1(v2cP.rets, c3Live), { sims: 10_000, blockLen: 20 });
  console.log(`  SUPER-G V1 (C3) : $${g1.eq.toFixed(0)} (${g1.cagr.toFixed(1)}%) DD:${g1.dd.toFixed(1)}% Cal:${g1.calmar.toFixed(2)} SR:${g1.sr.toFixed(2)} (${g1.h1.toFixed(2)}/${g1.h2.toFixed(2)}) | ${g1.yrs}`);
  console.log(`  SUPER-G V2C (C3): $${g2.eq.toFixed(0)} (${g2.cagr.toFixed(1)}%) DD:${g2.dd.toFixed(1)}% Cal:${g2.calmar.toFixed(2)} SR:${g2.sr.toFixed(2)} (${g2.h1.toFixed(2)}/${g2.h2.toFixed(2)}) | boot DD:${g2Boot.ddMed.toFixed(1)}%[${g2Boot.ddP95.toFixed(1)}%] P30:${g2Boot.pDd30.toFixed(1)}% SRP5:${g2Boot.srP5.toFixed(2)} | ${g2.yrs}`);
  console.log('=== PHASE 17A DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
