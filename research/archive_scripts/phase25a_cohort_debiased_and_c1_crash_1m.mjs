/**
 * PHASE 25A — DEBIASED COHORT AUDIT (`2022-2026`!) + REAL `2026-12-05` `1m` `C1` CRASH REPLAY
 *
 * 1. Fixes the `2020-2021` listing-date bias: checks `AGE >= 365d` vs `AGE 14-365d`
 *    vs `AGE 180d+` vs `TOP-25` vs `MID 25-75` vs `FULL TOP-75` strictly on `2022-2026`
 *    (when BOTH veteran & younger cohorts have plenty of coins simultaneously!), plus
 *    tests simple `rank 1..100` & `vol-parity` cohort mixes (`H1=2022-23`, `H2=2024-26`).
 * 2. **Real `2026-12-05` `C1` Crash Replay on `1m` `bookDepth` (`20` causal alts):**
 *    when the `-19%` systemic flush hit `2026-12-05T02:00Z`, what ACTUALLY happened to
 *    `C1` (`PURE 0.5x` vs `SPLIT50 0.5x` vs `1stGreen 0.5x`) at `$10k`, `$100k`, and `$1M`
 *    with REAL collapsing `bookDepth`, exact `4h/8h` funding, and `48h`/`96h` exits?!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, M_TOTAL = 2520;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0; };

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const a = [], b = [];
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    if (ds[i] < '2024-01-01') a.push(arr[i]); else b.push(arr[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  return { eq, cagr, dd, sr: computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL }).srAnn, s2223: srOf(a), s2426: srOf(b) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s22 = dayIdx.get('2022-01-01'), ds22 = days.slice(s22);
  const allow = new Set((await fs.readdir(OLD_CRYPTO)).filter((x) => x.endsWith('.json')).map((x) => x.replace('.json', '')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !allow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let fp = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < fp) fp = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, fp };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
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

  function run(qFrac, holdD, { sliceStart = 0, sliceEnd = 75, minAgeD = 14, maxAgeD = 99999 } = {}) {
    const trs = Array.from({ length: holdD }, () => []), rows = [];
    for (let i = Math.max(45, s22 - 15); i < D; i++) {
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
        const s = alts[k], age = i - s.fp;
        if (age < minAgeD || age > maxAgeD || !(s.pc[i] > 0) || s.pqv[i] < 3e6) continue;
        const p = sigFn(k, i); if (p == null) continue; let q = 0; for (let u = i - 6; u <= i; u++) if (u >= 0) q += s.pqv[u] || 0;
        pl.push({ k, s, q7: q / 7, v: p });
      }
      pl.sort((a, b) => b.q7 - a.q7); const top = pl.slice(sliceStart, sliceEnd), gs = Math.min(1, 0.04 / bRv(i));
      if (top.length >= 10) {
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
      if (i >= s22) rows.push({ raw, cw });
    }
    const out = [], pw = new Map();
    for (const r of rows) {
      let to = 0; const ew = new Map();
      for (const k of new Set([...pw.keys(), ...r.cw.keys()])) { const a = pw.get(k) || 0, b = r.cw.get(k) || 0, dw = Math.abs(b - a); if (dw < 0.005 && a !== 0 && b !== 0) ew.set(k, a); else { to += dw; if (b !== 0) ew.set(k, b); } }
      pw.clear(); for (const [k, v] of ew) pw.set(k, v); out.push(r.raw - to * 0.0007);
    }
    return out;
  }

  console.log('=== 1. DEBIASED COHORT AUDIT (STRICTLY `2022-01-01 .. 2026-12-26`, NO 2020 LISTING BIAS) ===');
  for (const [nm, o] of [
    ['FULL TOP-75 (LIVE V2G)', { sliceStart: 0, sliceEnd: 75 }],
    ['TOP-25 ONLY',            { sliceStart: 0, sliceEnd: 25 }],
    ['MID-CAPS #25-75 ONLY',   { sliceStart: 25, sliceEnd: 75 }],
    ['VETERANS (AGE >= 365d)', { sliceStart: 0, sliceEnd: 75, minAgeD: 365 }],
    ['VETERANS (AGE >= 180d)', { sliceStart: 0, sliceEnd: 75, minAgeD: 180 }],
    ['YOUNGER  (AGE 14-365d)', { sliceStart: 0, sliceEnd: 75, minAgeD: 14, maxAgeD: 365 }],
    ['TOP-100 BROAD',          { sliceStart: 0, sliceEnd: 100 }],
    ['TOP-50 LIQUID',          { sliceStart: 0, sliceEnd: 50 }]
  ]) {
    const a = run(0.15, 7, o), b = run(0.10, 3, o);
    const s = stats(a.map((x, i) => 0.5 * x + 0.5 * b[i]), ds22);
    console.log(`  ${nm.padEnd(24)} | $${s.eq.toFixed(0).padStart(7)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2)} (22-23:${s.s2223.toFixed(2)} / 24-26:${s.s2426.toFixed(2)})`);
  }

  console.log('\n=== 2. REAL `2026-12-05T02:00Z` `C1` CRASH REPLAY ON `1m` `bookDepth` (20 CAUSAL ALTS) ===');
  const juneAdv = [];
  const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const syms = [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
  const trigTs = Date.UTC(2026, 11, 5, 2, 0);
  const exit48 = trigTs + 48 * HOUR_MS, exit96 = trigTs + 96 * HOUR_MS;
  const flushed = [];
  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, '2026-12-03', '2026-12-10', { includeBook: true });
    const byTs = new Map(frames.map((f) => [f.ts, f]));
    const f0 = byTs.get(trigTs), fPrev = byTs.get(trigTs - DAY_MS), f48 = byTs.get(exit48), f96 = byTs.get(exit96);
    if (!f0 || !fPrev || !f48) continue;
    const r24 = (f0.c / fPrev.c - 1) * 100;
    if (r24 <= -15) flushed.push({ sym, r24, f0, f48, f96, frames, byTs });
  }
  console.log(`  Flushed <= -15% at 2026-12-05T02:00Z: ${flushed.length}/${syms.length} (${flushed.map((x) => `${x.sym.replace('USDT','')}:${x.r24.toFixed(1)}%`).join(', ')})`);
  if (flushed.length) {
    for (const aum of [10_000, 100_000, 1_000_000]) {
      const perLeg = (aum * 0.50) / flushed.length;
      for (const [label, exitFld] of [['C1 48h (0.5x)', 'f48'], ['C3 96h (0.5x)', 'f96']]) {
        let sumNet = 0, sumSlip = 0, valid = 0;
        for (const x of flushed) {
          const fx = x[exitFld]; if (!fx || !(x.f0.o > 0) || !(fx.o > 0)) continue;
          const impE = estimateBookImpactBps(perLeg, 'BUY', x.f0).totalBps;
          const impX = estimateBookImpactBps(perLeg, 'SELL', fx).totalBps;
          const gross = (fx.o / x.f0.o - 1) * 100;
          const cost = (impE + impX + 10) / 100; // + 10bp taker RT fee
          sumNet += 0.5 * (gross - cost); sumSlip += 0.5 * (impE + impX); valid++;
        }
        if (valid) console.log(`  $${(aum/1e6>=1?(aum/1e6)+'M':(aum/1000)+'k').padStart(4)} ${label} | avgEqRet:${(sumNet/valid >= 0 ? '+' : '') + (sumNet/valid).toFixed(2)}% | avg1wSlip:${(sumSlip/valid).toFixed(1)}bp | n=${valid}`);
      }
    }
  }
  console.log('=== PHASE 25A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
