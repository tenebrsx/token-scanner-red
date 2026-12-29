/**
 * PHASE 30 — ALPHA-DECAY / CROWDING TEST (`t`-STAT OVER `2020..2026`),
 * `BTC` REGIME (`>SMA50` vs `<=SMA50`), DAY-OF-WEEK, & `2022–2026` SLOPE
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };

function olsSlope(ys) {
  const n = ys.length, mx = (n - 1) / 2, my = mean(ys);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (ys[i] - my); den += (i - mx) ** 2; }
  const b = den > 0 ? num / den : 0;
  const a = my - b * mx;
  let rss = 0; for (let i = 0; i < n; i++) rss += (ys[i] - (a + b * i)) ** 2;
  const se = n > 2 && den > 0 ? Math.sqrt((rss / (n - 2)) / den) : Infinity;
  return { slope: b, tStat: se > 0 ? b / se : 0 };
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
    const obj = { sym: s, ph, pc, pqv, cvd, clv, fund, fp, lp };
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
  const runV2 = (qFrac, holdD) => {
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
  };
  const a7 = runV2(0.15, 7), a3 = runV2(0.10, 3);
  const p1 = a7.map((x, i) => 0.5 * x + 0.5 * a3[i]);
  const c1R = new Float64Array(dsOut.length), c1A = new Uint8Array(dsOut.length);
  { let rem = 0, syms = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (rem > 0) { let er = 0; for (const s of syms) { const p0 = s.pc[i - 1], p1_ = s.pc[i]; if (p0 > 0 && p1_ > 0) er += (1 / syms.length) * Math.max(-0.99, Math.min(3, (p1_ / p0 - 1) - (s.fund[i] || 0))); else if (i > s.lp) er += (1 / syms.length) * (-0.5); } c1R[rel] = 0.5 * er; c1A[rel] = 1; rem--; if (rem === 0) c1R[rel] -= 0.00035; }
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
  const x2 = []; let pP = 1, pC = 0, pT_ = 0, pTE = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const cSc = pC > 0 ? pC / 0.5 : 0, tSc = pT_ > 0 && pTE > 0 ? Math.min(1, pT_ / pTE) : 0;
    const pr = cSc * c1R[rel] + tSc * t1R[rel] + pP * p1[rel];
    const nC = c1A[rel] ? 0.20 : 0, nT = Math.min(0.20, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
    x2.push(pr - Math.abs(nP - pP) * 0.0007 - (nC !== pC ? 0.00014 : 0));
    pP = nP; pC = nC; pT_ = nT; pTE = t1W[rel];
  }

  // 1. Monthly alpha-decay regression (2020-03..2026-12 and 2022-01..2026-12)
  const moMap = new Map();
  for (let i = 0; i < x2.length; i++) { const m = dsOut[i].slice(0, 7); const arr = moMap.get(m) || []; arr.push(x2[i]); moMap.set(m, arr); }
  const mos = [...moMap.entries()].sort().map(([m, rs]) => ({ m, retPct: rs.reduce((e, r) => e * (1 + r), 1) * 100 - 100, sr: std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0 }));
  const dAll = olsSlope(mos.map((x) => x.retPct)), sAll = olsSlope(mos.map((x) => x.sr));
  const mos22 = mos.filter((x) => x.m >= '2022-01');
  const d22 = olsSlope(mos22.map((x) => x.retPct)), s22 = olsSlope(mos22.map((x) => x.sr));
  console.log('=== 1. ALPHA-DECAY / CROWDING TEST (`SUPER-X2` MONTHLY RETURNS & SR) ===');
  console.log(`  2020-2026 (${mos.length}m): ret slope ${dAll.slope.toFixed(3)}%/mo (t=${dAll.tStat.toFixed(2)}) | SR slope ${sAll.slope.toFixed(3)}/mo (t=${sAll.tStat.toFixed(2)})`);
  console.log(`  2022-2026 (${mos22.length}m): ret slope ${d22.slope.toFixed(3)}%/mo (t=${d22.tStat.toFixed(2)}) | SR slope ${s22.slope.toFixed(3)}/mo (t=${s22.tStat.toFixed(2)})`);
  console.log(`  Green months: ${mos.filter((x) => x.retPct > 0).length}/${mos.length} (${(mos.filter((x) => x.retPct > 0).length / mos.length * 100).toFixed(1)}%) | Best: ${[...mos].sort((a,b)=>b.retPct-a.retPct)[0].m} +${[...mos].sort((a,b)=>b.retPct-a.retPct)[0].retPct.toFixed(1)}% | Worst: ${[...mos].sort((a,b)=>a.retPct-b.retPct)[0].m} ${[...mos].sort((a,b)=>a.retPct-b.retPct)[0].retPct.toFixed(1)}%`);

  // 2. BTC > SMA50 (Bull) vs BTC <= SMA50 (Bear/Chop)
  const bull = [], bear = [];
  for (let rel = 0; rel < x2.length; rel++) {
    const i = s0 + rel; let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (btc.pc[u] > 0) { sma += btc.pc[u]; ok++; }
    if (ok < 40) continue;
    (btc.pc[i - 1] > sma / ok ? bull : bear).push(x2[rel]);
  }
  console.log('\n=== 2. `BTC` REGIME DECOMPOSITION (`SUPER-X2` & `P1 V2G`) ===');
  console.log(`  BTC >  SMA50 (n=${bull.length}d): mean ${(mean(bull)*100).toFixed(3)}%/d (${(mean(bull)*36500).toFixed(1)}%/yr) SR ${srOf(bull).toFixed(2)}`);
  console.log(`  BTC <= SMA50 (n=${bear.length}d): mean ${(mean(bear)*100).toFixed(3)}%/d (${(mean(bear)*36500).toFixed(1)}%/yr) SR ${srOf(bear).toFixed(2)}`);

  // 3. Quarter & Day-of-Week check
  const dow = Array.from({ length: 7 }, () => []), qtr = Array.from({ length: 4 }, () => []);
  for (let i = 0; i < x2.length; i++) { const dt = new Date(dsOut[i] + 'T00:00:00Z'); dow[dt.getUTCDay()].push(x2[i]); qtr[Math.floor(dt.getUTCMonth() / 3)].push(x2[i]); }
  console.log('\n=== 3. CALENDAR CONSISTENCY (`Q1..Q4` & `Sun..Sat`) ===');
  console.log('  Quarters:', qtr.map((rs, i) => `Q${i + 1}:SR ${srOf(rs).toFixed(2)}`).join(' | '));
  const dNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  console.log('  DOW     :', dow.map((rs, i) => `${dNames[i]}:${(mean(rs)*100).toFixed(2)}%`).join(' | '));
  console.log('=== PHASE 30 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
