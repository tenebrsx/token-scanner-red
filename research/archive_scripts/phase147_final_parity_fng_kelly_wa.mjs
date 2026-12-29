/**
 * PHASE 147 — GRAND FINALE VERIFICATION:
 *   1. `REAL 15-MIN` vs `1-HOUR` `S-TP12 / S-SL40` FILL-PARITY (`2025-H2 → 2026-H1` exact `15m`!)
 *   2. **`FNG > 75` (`t-1` causal from `fng.json`!)** + **`DVOL` / `STABLES`** check on `M10 rv18 lR7-35`!
 *   3. **`BLIND 2020`** (`mega_7y/1d`, untouched year!) check on `rv<=18% + lR7>=-35% + S-TP12`!
 *   4. **`Wallet A` `CAP slFloor >= 15%`** check across `21–24`, `H1_25`, `18M 1m`!
 *   5. **FINAL `UNIFIED` `1.0000×` & EXPLICIT `1.50× / 2.00×` KELLY FRONTIER (`6%/yr` borrow!)**
 *      fusing `A_20S(FIX40)` / `A_10S(FIX40)` + **`M10/M5 rv18 lR7-35`** (`0% V5`, `leakD === 0`)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const p146 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase146_frontier_686c_5_9y.json'), 'utf8'));
const DAY = 86_400_000, HOUR = 3_600_000, M15 = 900_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 2500) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 2500), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } return { d, sr: std(arr) > 0 ? mean(arr) / std(arr) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2);
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(10)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)} H2:${a2.sr.toFixed(2)} | ${yr}`);
}

// 1. Load FNG, STABLES, DVOL (strictly t-1 causal!)
const fngMap = new Map(), stMap = new Map(), dvMap = new Map();
for (const [t, v] of (await readJson(path.join(CACHE, 'frontier_data/fng.json'))) || []) fngMap.set(new Date(t).toISOString().slice(0, 10), +v);
const stArr = (await readJson(path.join(CACHE, 'frontier_data/defillama_stables.json'))) || [];
for (let i = 30; i < stArr.length; i++) { const [t, v] = stArr[i], [, v30] = stArr[i - 30]; if (v30 > 0) stMap.set(new Date(t).toISOString().slice(0, 10), (v - v30) / v30); }
for (const r of (await readJson(path.join(CACHE, 'frontier_data/dvol_BTC.json'))) || []) dvMap.set(new Date(r[0]).toISOString().slice(0, 10), +r[4]);

console.log(`=== PHASE 147A: \`FNG > 75\` & \`STABLES 30d\` & \`DVOL\` REGIME CHECK ON \`M10 rv18 lR7-35 nextOpen 7bp\` (\`5.9Y\`, \`t-1\` CAUSAL!) ===`);
const ds = p146.ds, m10n = p146.m10_n7, m10w = p146.m10_w3;
const splitCheck = (lbl, fn) => {
  const b = (lo, hi) => { const s = m10n.filter((_, i) => ds[i] >= lo && ds[i] < hi && fn(ds[i - 1] || ds[i])); return s.length ? `n=${s.length} ann=${(mean(s) * 365 * 100).toFixed(0)}% SR=${(std(s) > 0 ? mean(s) / std(s) * Math.sqrt(365) : 0).toFixed(2)}` : 'n=0'; };
  console.log(`  ${lbl.padEnd(22)} | 21-23: ${b('2021', '2024').padEnd(24)} | 24-26: ${b('2024', '2027')}`);
};
splitCheck('FNG < 25', (d) => (fngMap.get(d) ?? 50) < 25);
splitCheck('FNG 25..75', (d) => { const v = fngMap.get(d) ?? 50; return v >= 25 && v <= 75; });
splitCheck('FNG > 75 (GREED!)', (d) => (fngMap.get(d) ?? 50) > 75);
splitCheck('STABLES 30d < 0', (d) => (stMap.get(d) ?? 0) < 0);
splitCheck('STABLES 30d >= 0', (d) => (stMap.get(d) ?? 0) >= 0);
splitCheck('DVOL < 55', (d) => (dvMap.get(d) ?? 60) < 55);
splitCheck('DVOL 55..75', (d) => { const v = dvMap.get(d) ?? 60; return v >= 55 && v <= 75; });
splitCheck('DVOL > 75', (d) => (dvMap.get(d) ?? 60) > 75);

const applyFng = (rs, gLev, borrowYr = 0.06) => rs.map((r, i) => {
  const v = fngMap.get(ds[i - 1] || ds[i]);
  return (v !== undefined && v > 75) ? (gLev * r - (gLev - 1) * (borrowYr / 365)) : r;
});
pr('M10 rv18 lR7-35 (1.00x base)', m10n, ds);
pr('M10 rv18 lR7-35 + FNG>75 = 1.5x', applyFng(m10n, 1.5), ds);
pr('M10 rv18 lR7-35 + FNG>75 = 2.0x', applyFng(m10n, 2.0), ds);
pr('M10 rv18 lR7-35 W3 + FNG>75 = 1.5x', applyFng(m10w, 1.5), ds);
pr('M10 rv18 lR7-35 W3 + FNG>75 = 2.0x', applyFng(m10w, 2.0), ds);

// 2. REAL `15-MIN` vs `1-HOUR` `S-TP12 / S-SL40` FILL-PARITY CHECK (`2025-07-01 → 2026-06-29`!)
console.log('\n=== PHASE 147B: REAL `15-MIN` vs `1-HOUR` `S-TP12 / S-SL40` FILL-PARITY (`2025-07 → 2026-06`) ===');
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund15 = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f)); if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f)), f15 = new Map(), f8 = new Map(), fd = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); f15.set(Math.floor(ts / M15) * M15, (f15.get(Math.floor(ts / M15) * M15) || 0) + r); f8.set(Math.floor(ts / H8) * H8, (f8.get(Math.floor(ts / H8) * H8) || 0) + r); fd.set(Math.floor(ts / DAY) * DAY, (fd.get(Math.floor(ts / DAY) * DAY) || 0) + r); }
  fund15.set(sym, f15); fund8h.set(sym, f8); fundDay.set(sym, fd);
}
const B15 = Date.UTC(2025, 6, 1), E15 = Date.UTC(2026, 5, 29, 0), N15 = Math.floor((E15 - B15) / M15);
const b15 = new Map(), b1h = new Map();
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue;
    if (!b15.has(sym)) { b15.set(sym, new Float32Array(N15 * 4)); b1h.set(sym, new Float32Array(Math.ceil(N15 / 4) * 4)); }
    const a15 = b15.get(sym), a1h = b1h.get(sym);
    for (const r of kl) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4]; if (!(ts >= B15 && ts < E15 && o > 0)) continue;
      const i15 = Math.floor((ts - B15) / M15) * 4; a15[i15] = o; a15[i15 + 1] = h; a15[i15 + 2] = l; a15[i15 + 3] = c;
      const i1h = Math.floor((ts - B15) / HOUR) * 4; if (a1h[i1h] === 0) { a1h[i1h] = o; a1h[i1h + 1] = h; a1h[i1h + 2] = l; a1h[i1h + 3] = c; } else { if (h > a1h[i1h + 1]) a1h[i1h + 1] = h; if (l < a1h[i1h + 2]) a1h[i1h + 2] = l; a1h[i1h + 3] = c; }
    }
  }
}
const s15List = [...b15.keys()];
const runParity = (resMin, tpMode, tpFee) => {
  const stepMs = resMin * 60_000, barMap = resMin === 15 ? b15 : b1h, stepsPer8h = 480 / resMin;
  const slots = Array.from({ length: 6 }, () => []); let eq = 10000, pk = 10000, dd = 0, tpN = 0, slN = 0; const drs = []; let pEq = 10000;
  for (let t0 = B15, ti = 0; t0 < E15 - H8; t0 += H8, ti++) {
    const dm0 = Math.floor(t0 / DAY) * DAY, pool = [];
    for (const sym of s15List) {
      const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm.get(dm0 - DAY); if (!yb || yb.qv < 3e6) continue;
      let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
      for (let k = 22; k >= 1; k--) { const hd = dm0 - k * DAY, br = dm.get(hd); if (!br) continue; cs.push(br.c); const cv = br.qv > 0 ? (2 * br.tbq - br.qv) / br.qv : 0; if (k <= 3) { c3 += cv; n3++; } if (k <= 7) { qv7 += br.qv; qn++; } if (k <= 14) { c14 += cv; n14++; } }
      const f1d = fd.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) continue;
      const qAvg = qv7 / Math.max(1, qn); if (qAvg < 50e6) continue;
      const i0 = Math.floor((t0 - B15) / stepMs) * 4; if (!(barMap.get(sym)[i0] > 0)) continue;
      const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
      const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? f1d / 3;
      const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? f1d / 3);
      pool.push({ sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f8p1, f24Roll, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) });
    }
    pool.sort((a, b) => b.qv7 - a.qv7); const cand = pool.slice(0, 75), slot = ti % 6;
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf8 = zA(cand.map((x) => x.f8p1)), zf24 = zA(cand.map((x) => x.f24Roll)), zc3 = zA(cand.map((x) => x.c3)), zc14 = zA(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b), scM = clamp((mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)))) / 0.0012, 0.5, 1.0);
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), kb = Math.max(k, Math.floor(ranked.length * 0.20));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym)), byS = new Map(cand.map((x) => [x.sym, x]));
      const ok = (x, side) => x && x.rv20 <= 0.18 && (side === -1 || x.r7 >= -0.35);
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!ok(o, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const i0 = Math.floor((t0 - B15) / stepMs) * 4;
      const addP = (x, side, sumW) => { const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scM * (0.5 / 6) * (wt(x) / sumW), ePx = barMap.get(x.sym)[i0] || 1, pv = prevLive.get(ky); eq -= Math.abs(w - (pv ? pv.w : 0)) * eq * 0.0007; nxt.push({ sym: x.sym, side, w, curPx: ePx, slPx: side === -1 ? ePx * 1.40 : 0, tpPx: side === -1 ? ePx * 0.88 : 0, closed: false, pendTp: false }); prevLive.delete(ky); };
      if (lS > 0) for (const x of longs) addP(x, 1, lS); if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) eq -= pv.w * eq * 0.0007;
    slots[slot] = nxt;
    for (let st = 0; st < stepsPer8h; st++) {
      const ts = t0 + st * stepMs, idx = Math.floor((ts - B15) / stepMs) * 4, sEq = eq; let pnl = 0;
      for (let s = 0; s < 6; s++) for (const p of slots[s]) {
        if (p.closed) continue; const a = barMap.get(p.sym), o = a[idx], h = a[idx + 1], l = a[idx + 2], c = a[idx + 3]; if (!(o > 0)) continue;
        let fPay = 0; const fm = fund15.get(p.sym);
        if (resMin === 15) fPay = fm?.get(ts) || 0; else for (let q = 0; q < 4; q++) fPay += fm?.get(ts + q * M15) || 0;
        const fC = -p.side * p.w * fPay;
        if (p.pendTp) { pnl += p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * tpFee + fC; p.closed = true; tpN++; continue; }
        let hitSL = false, hitTP = false, ex = c;
        if (p.slPx > 0 && h >= p.slPx) { hitSL = true; ex = Math.max(p.slPx, o) * 1.0015; }
        if (!hitSL && p.tpPx > 0) { if (tpMode === 'wick' && l <= p.tpPx) { hitTP = true; ex = p.tpPx; } else if (tpMode === 'nextOpen' && c <= p.tpPx) p.pendTp = true; }
        if (hitSL || hitTP) { pnl += p.w * p.side * ((ex - p.curPx) / p.curPx) - p.w * (hitSL ? 0.0007 : tpFee) + fC; p.closed = true; if (hitSL) slN++; else tpN++; }
        else { pnl += p.w * p.side * ((c - p.curPx) / p.curPx) + fC; p.curPx = c; }
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + pnl));
      if (new Date(ts + stepMs).getUTCHours() === 0 && new Date(ts + stepMs).getUTCMinutes() === 0) { drs.push((eq - pEq) / pEq); pEq = eq; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); }
    }
  }
  console.log(`  ${`${resMin}m ${tpMode} (${(tpFee * 10000).toFixed(0)}bp)`.padEnd(24)}: $${eq.toFixed(0).padStart(7)} (${((eq / 10000 - 1) * 100).toFixed(0)}%) | DD ${dd.toFixed(1)}% | SR ${(std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0).toFixed(2)} | tp=${tpN} sl=${slN}`);
};
runParity(60, 'nextOpen', 0.0007);
runParity(15, 'nextOpen', 0.0007);
runParity(60, 'wick', 0.0003);
runParity(15, 'wick', 0.0003);
b15.clear(); b1h.clear();

// 3. `BLIND 2020` (`mega_7y/1d`, untouched year!) check on `rv<=18% + lR7>=-35% + S-TP12`
console.log('\n=== PHASE 147C: `BLIND 2020` (`mega_7y/1d`, `qv50`, untouched year!) ===');
const d20 = []; for (let d = Date.UTC(2020, 1, 1); d <= Date.UTC(2020, 11, 31); d += DAY) d20.push(d);
const symsM = [...dayMap.keys()];
for (const [lbl, rvCap, r7F, sTP] of [['2020 NO TP / NO CAP', 99, -99, 0], ['2020 S-TP12 ONLY', 99, -99, 0.12], ['2020 rv18 + S-TP12', 0.18, -99, 0.12], ['2020 rv18 + lR7-35 + S-TP12', 0.18, -0.35, 0.12]]) {
  const slots = [new Map(), new Map()], rs = [];
  for (let di = 0; di < d20.length; di++) {
    const d = d20[di], pool = [];
    for (const sym of symsM) { const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm.get(d - DAY); if (!yb || yb.qv < 3e6) continue; let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = []; for (let k = 22; k >= 1; k--) { const hd = d - k * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (k <= 3) { c3 += cv; n3++; } if (k <= 7) { qv7 += b.qv; qn++; } if (k <= 14) { c14 += cv; n14++; } } const f1 = fd.get(d - DAY); if (cs.length < 15 || f1 === undefined) continue; const qAvg = qv7 / Math.max(1, qn); if (qAvg < 50e6) continue; const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1])); const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0; pool.push({ sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }); }
    pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75), slot = di % 2, prev = slots[slot], nxt = new Map();
    if (top.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf = zA(top.map((x) => x.f1)), zc3 = zA(top.map((x) => x.c3)), zc14 = zA(top.map((x) => x.c14));
      for (let i = 0; i < top.length; i++) top[i].sc = -(zf[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const ranked = [...top].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10));
      const longs = ranked.filter((x) => x.rv20 <= rvCap && x.r7 >= r7F).slice(0, k);
      const shorts = ranked.filter((x) => x.rv20 <= rvCap).slice(-k);
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      if (lS > 0) for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: 0.25 * wt(x) / lS });
      if (sS > 0) for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: 0.25 * wt(x) / sS });
    }
    let to = 0; for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0)); for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
    slots[slot] = nxt; let dr = -to * 0.0007;
    for (let s = 0; s < 2; s++) for (const p of slots[s].values()) { const b = dayMap.get(p.sym)?.get(d); if (!b || !(b.o > 0)) continue; let pxR = (b.c - b.o) / b.o; if (sTP > 0 && p.side === -1 && b.l <= b.o * (1 - sTP)) pxR = -sTP; dr += p.w * (p.side * pxR - p.side * (fundDay.get(p.sym)?.get(d) || 0)); }
    rs.push(dr);
  }
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  console.log(`  ${lbl.padEnd(30)}: $${e.toFixed(0).padStart(7)} (${((e / 10000 - 1) * 100).toFixed(0)}%) | DD ${dd.toFixed(1)}% | SR ${(std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0).toFixed(2)}`);
}

// 4. `WALLET A` `CAP slFloor >= 15%` + FINAL `UNIFIED` `1.0000×` & EXPLICIT `KELLY / LEVERAGE` FRONTIER!
async function extractFromLd(ld, btcM, era, capFloorPct = 0) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const baseD = Math.max(ePx * 0.02, atr * 4), dist = Math.min(ePx * 0.50, code === 'CAPITULATION_FLIP' && capFloorPct > 0 ? Math.max(ePx * capFloorPct, baseD) : baseD);
      const sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ era, sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs;
}
async function load21(cf = 0) { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])), '21-24', cf); }
async function loadH1(cf = 0) { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM, 'H1_25', cf); }
console.log('\n=== PHASE 147D: `WALLET A` `CAP slFloor >= 15%` CHECK (`21-24` & `H1_25`) ===');
const [t21_0, t21_15, tH1_0, tH1_15] = await Promise.all([load21(0), load21(0.15), loadH1(0), loadH1(0.15)]);
for (const [lbl, arr] of [['21-24 CAP base', t21_0], ['21-24 CAP slFloor=15%', t21_15], ['H1_25 CAP base', tH1_0], ['H1_25 CAP slFloor=15%', tH1_15]]) {
  const c = arr.filter((x) => x.code === 'CAPITULATION_FLIP');
  console.log(`  ${lbl.padEnd(24)}: n=${c.length} | avg=${mean(c.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12)).toFixed(2)}% | SL=${(c.filter((t) => t.ex48.re === 'S').length / c.length * 100).toFixed(1)}%`);
}
const t18 = raw18.map((t) => ({ era: '18M_1m', sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const allWa = [...t21_0, ...tH1_0, ...t18].sort((a, b) => a.ts - b.ts);
function simWA(coreRs, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, useFix = true, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const res = allWa.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2];
      if (useFix && (t.code === 'CAPITULATION_FLIP' || t.code === 'STRONG_SHORT') && sn[1] >= 40) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (t.code === 'FLIP_SHORT' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
      if (!useFix && t.code === 'CAPITULATION_FLIP' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
      if (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
    }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < ds.length; di++) {
    const dk = ds[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80), avail = Math.max(0, Math.min(nav00 * uMax, nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    const exp = (cN + open.reduce((s, o) => s + o.m, 0)) / nav00; if (exp > maxExp) maxExp = exp; if (exp > 1.0001) leakD++;
    fl(t24); eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, maxExp, leakD };
}

console.log('\n=== PHASE 147E: FINAL `UNIFIED` `1.0000×` & EXPLICIT `KELLY / LEVERAGE` FRONTIER (`6%/yr` borrow, `686c`, `5.9Y`, `0% V5`!) ===');
const aM5n = simWA(p146.m5_n7), aM5w = simWA(p146.m5_w3), aM5q = simWA(p146.m5_q, { hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const aM10n = simWA(p146.m10_n7), aM10w = simWA(p146.m10_w3), aM10q = simWA(p146.m10_q, { hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const a10M10n = simWA(p146.m10_n7, { maxOpen: 10, pctEq: 0.10 });
const a10M10w = simWA(p146.m10_w3, { maxOpen: 10, pctEq: 0.10 });
const lev = (rs, L, bYr = 0.06) => rs.map((r) => Math.max(-0.99, L * r - (L - 1) * (bYr / 365)));
console.log(`  AUDIT: maxExp=${aM10n.maxExp.toFixed(4)}x, leakD=${aM10n.leakD}`);
pr('A_20S(FIX40) + M5  rv18 lR7 (N7)', aM5n.drs, ds);
pr('A_20S(FIX40) + M5  rv18 lR7 (W3)', aM5w.drs, ds);
pr('A_20S(FIX40) + M5  rv18 lR7 (QUAD)', aM5q.drs, ds);
pr('A_20S(FIX40) + M10 rv18 lR7 (N7)', aM10n.drs, ds);
pr('A_20S(FIX40) + M10 rv18 lR7 (W3)', aM10w.drs, ds);
pr('A_20S(FIX40) + M10 rv18 lR7 (QUAD)', aM10q.drs, ds);
pr('A_10S(FIX40) + M10 rv18 lR7 (N7)', a10M10n.drs, ds);
pr('A_10S(FIX40) + M10 rv18 lR7 (W3)', a10M10w.drs, ds);
console.log('  --- EXPLICIT `MARGIN` / `BUBBLE` FRONTIER (`6%/yr` borrow on L>1x!) ---');
pr('A_20S+M10(N7) + FNG>75=1.5x', applyFng(aM10n.drs, 1.5), ds);
pr('A_20S+M10(N7) + FNG>75=2.0x', applyFng(aM10n.drs, 2.0), ds);
pr('A_20S+M5(N7)  1.50x (6%/yr borrow)', lev(aM5n.drs, 1.5), ds);
pr('A_20S+M5(N7)  2.00x (6%/yr borrow)', lev(aM5n.drs, 2.0), ds);
pr('A_20S+M5(W3)  1.50x (6%/yr borrow)', lev(aM5w.drs, 1.5), ds);
pr('A_20S+M5(W3)  2.00x (6%/yr borrow)', lev(aM5w.drs, 2.0), ds);
pr('A_20S+M10(N7) 1.50x (6%/yr borrow)', lev(aM10n.drs, 1.5), ds);
pr('A_20S+M10(W3) 1.50x (6%/yr borrow)', lev(aM10w.drs, 1.5), ds);
pr('A_20S+M5(QUAD) 1.50x TORTURE!', lev(aM5q.drs, 1.5), ds);
pr('A_20S+M10(QUAD) 1.50x TORTURE!', lev(aM10q.drs, 1.5), ds);
// Exact full-Kelly vs half-Kelly estimate from daily returns of A_20S+M5(N7) and A_20S+M10(N7)!
for (const [nm, rs] of [['A_20S+M5(N7)', aM5n.drs], ['A_20S+M10(N7)', aM10n.drs], ['A_20S+M10(W3)', aM10w.drs]]) {
  const mu = mean(rs) - 0.06 / 365, v = std(rs) ** 2, fk = mu / v;
  console.log(`  KELLY ${nm.padEnd(16)}: full-Kelly = ${fk.toFixed(2)}x | 1/2-Kelly = ${(fk / 2).toFixed(2)}x | 1/4-Kelly = ${(fk / 4).toFixed(2)}x (ann vol = ${(Math.sqrt(v * 365) * 100).toFixed(1)}%)`);
}
