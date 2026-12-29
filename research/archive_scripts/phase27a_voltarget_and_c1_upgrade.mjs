/**
 * PHASE 27A — `SELF-VOLTARGET` PLATEAU + HYSTERESIS BAND, `C1` BASKET WEIGHTING (`DROP50` vs `LIQ50`
 * vs `INV-VOL`), & BLACK-SWAN CONTAGION / CORRELATION MATRIX (`7Y` `mega_7y`)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2600;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let c = 0, va = 0, vb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; c += x * y; va += x * x; vb += y * y; } return va > 0 && vb > 0 ? c / Math.sqrt(va * vb) : 0; };
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

function blockBoot(arr, sims = 10_000, blockLen = 20) {
  let s = 20261231 >>> 0; const rng = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
  const N = arr.length, dds = new Float64Array(sims), srs = new Float64Array(sims); let dd20 = 0, dd30 = 0;
  for (let b = 0; b < sims; b++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sq = 0, c = 0;
    while (c < N) { const st = Math.floor(rng() * (N - blockLen)); for (let k = 0; k < blockLen && c < N; k++) { const r = arr[st + k]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); sm += r; sq += r * r; c++; } }
    const mu = sm / N, sd = Math.sqrt(Math.max(0, (sq - N * mu * mu) / (N - 1)));
    dds[b] = dd * 100; srs[b] = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0;
    if (dds[b] >= 20) dd20++; if (dds[b] >= 30) dd30++;
  }
  dds.sort(); srs.sort(); return { p20: dd20 / sims * 100, p30: dd30 / sims * 100, srP5: pctile(srs, 0.05), ddP95: pctile(dds, 0.95) };
}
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
  const sigFn = (k, i) => { const a = tri(zC, k, i); if (a == null) return null; const b = tri(zL, k, i); return b == null ? a : 0.85 * a + 0.15 * b; };

  function runV2(qFrac, holdD) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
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
        let sh = top.filter((x) => !pk(x)).slice(0, kp), lo = [...top].reverse().slice(0, kp);
        if (ps.length) {
          const bk = Math.max(kp + 1, Math.floor(top.length * 0.25)), pS = new Set(ps.filter((l) => !l.cl && l.w < 0).map((l) => l.sym)), pL = new Set(ps.filter((l) => !l.cl && l.w > 0).map((l) => l.sym));
          const kS = top.filter((x, ix) => pS.has(x.s.sym) && ix < bk && !pk(x)), kL = [...top].reverse().filter((x, ix) => pL.has(x.s.sym) && ix < bk);
          const ss = new Set(kS.map((x) => x.s.sym)), ls = new Set(kL.map((x) => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kp) break; if (!ss.has(x.s.sym) && !pk(x)) { sh.push(x); ss.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kp) break; if (!ls.has(x.s.sym) && !ss.has(x.s.sym)) { lo.push(x); ls.add(x.s.sym); } }
          sh = sh.slice(0, kp); lo = lo.slice(0, kp);
        }
        const rw = (l) => l.map((x) => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, i)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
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
      pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * 0.0007);
    }
    return out;
  }

  const p1A = runV2(0.15, 7), p1B = runV2(0.10, 3);
  const p1R = p1A.map((x, i) => 0.5 * x + 0.5 * p1B[i]);

  // C1 selector & weighting variants (all 0.5x internal reserve, 48h hold, 15% breadth trigger)
  function buildC1(selector = 'DROP50', weighting = 'EQ') {
    const cR = new Float64Array(dsOut.length), cA = new Uint8Array(dsOut.length);
    let rem = 0, legs = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (rem > 0) {
        let er = 0;
        for (const lg of legs) {
          const s = lg.s, p0 = s.pc[i - 1], p1 = s.pc[i];
          if (p0 > 0 && p1 > 0) er += lg.w * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0)));
          else if (i > s.lp) er += lg.w * (-0.5);
        }
        cR[rel] = 0.5 * er; cA[rel] = 1; rem--; if (rem === 0) cR[rel] -= 0.00035;
      } else {
        let act = 0, fl = 0; const cand = [];
        for (let k = 0; k < alts.length; k++) {
          const s = alts[k];
          if (s.pqv[i - 1] >= 1e6 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) {
            act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1;
            if (r24 <= -0.15) { fl++; cand.push({ k, s, r24, qv: s.pqv[i - 1] }); }
          }
        }
        if (act >= 15 && fl / act >= 0.15) {
          if (selector === 'LIQ50') cand.sort((a, b) => b.qv - a.qv);
          else if (selector === 'LIQ20') cand.sort((a, b) => b.qv - a.qv);
          else cand.sort((a, b) => a.r24 - b.r24);
          const pick = cand.slice(0, selector === 'LIQ20' ? 20 : 50);
          const raws = pick.map((x) => weighting === 'INVVOL' ? (1 / rv20(x.k, i - 1)) : (weighting === 'SQRTQV' ? Math.sqrt(x.qv) : 1));
          const sm = raws.reduce((a, b) => a + b, 0);
          legs = pick.map((x, ix) => ({ s: x.s, w: raws[ix] / sm }));
          rem = 2; cR[rel] = -0.00035; cA[rel] = 1;
        }
      }
    }
    return { cR, cA };
  }

  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map((s) => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    for (const m of ms) { if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue; let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok; const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1])); const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6; const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0; tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0)); }
    t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
  }
  const simU1 = (cObj) => {
    const out = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0;
      const pr = cSc * cObj.cR[rel] + tSc * t1R[rel] + pP * p1R[rel];
      const nC = cObj.cA[rel] ? 0.20 : 0, nT = Math.min(0.20, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      out.push(pr - Math.abs(nP - pP) * 0.0007 - (nC !== pC ? 0.00014 : 0));
      pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel];
    }
    return out;
  };

  console.log('=== 1. `C1` BASKET SELECTOR & WEIGHTING (`48h`, `SUPER-X2` `7Y`) ===');
  let baseC1 = null, baseUx = null;
  for (const [sel, wt] of [['DROP50','EQ'], ['DROP50','INVVOL'], ['DROP50','SQRTQV'], ['LIQ50','EQ'], ['LIQ50','INVVOL'], ['LIQ20','EQ']]) {
    const cObj = buildC1(sel, wt), ux = simU1(cObj);
    if (sel === 'DROP50' && wt === 'EQ') { baseC1 = cObj; baseUx = ux; }
    const s = stats(ux, dsOut), bt = blockBoot(ux);
    console.log(`  C1 ${sel.padEnd(6)} ${wt.padEnd(6)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) P30:${bt.p30.toFixed(1)}% SRP5:${bt.srP5.toFixed(2)}`);
  }

  console.log('\n=== 2. `SELF-VOLTARGET` LOOKBACK & HYSTERESIS BAND vs `DD-BRAKE` & COMBO ===');
  const testVT = (nm, tv, win = 20, band = 0, useBrake = false) => {
    const out = []; let eq = 1, pk = 1, prev = 1, flips = 0; const mults = [];
    for (let rel = 0; rel < baseUx.length; rel++) {
      let m = prev;
      if (tv > 0 && rel >= win) {
        const v = Math.max(0.05, std(baseUx.slice(rel - win, rel)) * Math.sqrt(365));
        const tgt = Math.min(1.0, tv / v);
        if (Math.abs(tgt - prev) >= band || tgt === 1.0 && prev < 1.0 && band === 0) m = tgt;
      } else if (tv === 0) m = 1;
      if (useBrake) {
        const dd = pk > 0 ? (pk - eq) / pk : 0;
        const br = dd >= 0.12 ? 0.6 : (dd <= 0.06 ? 1.0 : (prev <= 0.601 ? 0.6 : 1.0));
        m = Math.min(m, br);
      }
      if (Math.abs(m - prev) > 0.001) flips++;
      const r = m * baseUx[rel] - Math.abs(m - prev) * 0.0007;
      eq *= Math.max(0.001, 1 + r); pk = Math.max(pk, eq);
      out.push(r); prev = m; mults.push(m);
    }
    const s = stats(out, dsOut), bt = blockBoot(out);
    console.log(`  ${nm.padEnd(28)} | avgM:${mean(mults).toFixed(2)} flp:${String(flips).padStart(4)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% Cal:${s.cal.toFixed(2)} SR:${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) P20:${bt.p20.toFixed(1)}% P30:${bt.p30.toFixed(1)}%`);
  };
  testVT('RAW 1.0x (X2 LIVE)', 0);
  testVT('DD-BRAKE 12/6->0.6 (X2G)', 0, 20, 0, true);
  for (const win of [10, 20, 30, 60]) testVT(`VT 15% win=${win}d band=0`, 0.15, win, 0);
  testVT('VT 15% win=20d band=0.05', 0.15, 20, 0.05);
  testVT('VT 15% win=20d band=0.10', 0.15, 20, 0.10);
  testVT('VT 18% win=20d band=0.05', 0.18, 20, 0.05);
  testVT('VT 18% + BRAKE 12/6->0.6', 0.18, 20, 0.05, true);

  console.log('\n=== 3. REGIME CORRELATION MATRIX & BLACK-SWAN `LUNA` CONTAGION STRESS ===');
  const crashDays = btcR.map((r, i) => r <= -0.05 ? i : -1).filter((i) => i >= 0);
  const calmDays = btcR.map((r, i) => Math.abs(r) <= 0.02 ? i : -1).filter((i) => i >= 0);
  const cArr = Array.from(baseC1.cR), tArr = Array.from(t1R);
  console.log(`  ALL DAYS  (n=${dsOut.length}): rho(P1,T1)=${corr(p1R,tArr).toFixed(3)} rho(P1,C1)=${corr(p1R,cArr).toFixed(3)} rho(T1,C1)=${corr(tArr,cArr).toFixed(3)} rho(P1,BTC)=${corr(p1R,btcR).toFixed(3)}`);
  console.log(`  CALM |BTC|<=2% (n=${calmDays.length}): rho(P1,T1)=${corr(calmDays.map(i=>p1R[i]),calmDays.map(i=>tArr[i])).toFixed(3)} rho(P1,BTC)=${corr(calmDays.map(i=>p1R[i]),calmDays.map(i=>btcR[i])).toFixed(3)}`);
  console.log(`  CRASH BTC<=-5% (n=${crashDays.length}): rho(P1,T1)=${corr(crashDays.map(i=>p1R[i]),crashDays.map(i=>tArr[i])).toFixed(3)} rho(P1,C1)=${corr(crashDays.map(i=>p1R[i]),crashDays.map(i=>cArr[i])).toFixed(3)} rho(P1,BTC)=${corr(crashDays.map(i=>p1R[i]),crashDays.map(i=>btcR[i])).toFixed(3)}`);

  // Inject simultaneous exchange-freeze / multi-coin contagion shocks into SUPER-X2!
  const shockWorst = (nm, fn) => { const arr = fn([...baseUx]); const s = stats(arr, dsOut); console.log(`  ${nm.padEnd(36)} -> $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1)}%) DD:${s.dd.toFixed(1)}% SR:${s.sr.toFixed(2)}`); };
  shockWorst('BASE (NO EXTRA SHOCK)', (a) => a);
  shockWorst('1x -10% EXCHANGE FREEZE DAY', (a) => { a[500] -= 0.10; return a; });
  shockWorst('2x -10% SIMULT. CONTAGION (-99%x3)', (a) => { a[500] -= 0.10; a[1100] -= 0.10; return a; });
  shockWorst('3x -15% CATASTROPHIC (FTX+LUNA x3)', (a) => { a[500] -= 0.15; a[900] -= 0.15; a[1500] -= 0.15; return a; });
  console.log('=== PHASE 27A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
