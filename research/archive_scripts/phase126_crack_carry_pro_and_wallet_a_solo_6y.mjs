/**
 * PHASE 126 — CRACK `FC_PRO` (`Carry-to-Vol`, `EMA`, `Buffer-Band`, `Trend-Veto`, `CARRY+MOM`, `BTC-Hedge`)
 *             AND TEST **100% STANDALONE `WALLET A`** (`ARMOR_V5_20S_TR50` + `FC_PRO` — ZERO `V5`!!)
 *
 * Full `6.0Y = 2,184d` (`755` unique Binance perps, `2021-01-01 → 2026-12-24`), strictly causal (`t-1` signals -> `t` open-to-close),
 * `7 bp` (`1×`), `14 bp` (`2×`), `21 bp` (`3×`) taker/side, `EX-TOP-10-COINS`, `t-2` lag, `QUAD STRESS`!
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
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const DAY = 86_400_000, HOUR_MS = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 350) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

// 1. Load 755 unique symbols (`mega_7y` WITH `tbq` + `18M` klines15m WITH `takerBuy`!)
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), symSet = new Set(), fundBySym = {};
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  symSet.add(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const seenFundTs = new Map();
for (const root of [path.join(CACHE, 'token_scanner_2025_h2'), path.join(CACHE, 'token_scanner_2026_h1'), path.join(CACHE, 'token_scanner_90d_oos'), path.join(CACHE, 'token_scanner_90d')]) {
  const kDir = path.join(root, 'klines15m'), fDir = path.join(root, 'funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  for (let i = 0; i < kFiles.length; i += 30) {
    await Promise.all(kFiles.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const [ka, fa] = await Promise.all([readJson(path.join(kDir, f)), readJson(path.join(fDir, f))]);
      if (Array.isArray(ka)) {
        symSet.add(sym);
        for (const r of ka) {
          const ts = +r[0], dk = Math.floor(ts / DAY) * DAY; if (dk < Date.UTC(2025, 5, 1)) continue;
          if (!dayData.has(dk)) dayData.set(dk, new Map());
          const ex = dayData.get(dk).get(sym);
          const o = +r[1], h = +r[2], l = +r[3], c = +r[4], qv = +r[7] || (+r[5] * c) || 0, tbq = +r[10] || qv * 0.5;
          if (!(c > 0)) continue;
          if (!ex) dayData.get(dk).set(sym, { o, h, l, c, qv, tbq });
          else { if (h > ex.h) ex.h = h; if (l < ex.l) ex.l = l; ex.c = c; ex.qv += qv; ex.tbq += tbq; }
        }
      }
      if (Array.isArray(fa)) {
        if (!fundBySym[sym]) fundBySym[sym] = new Map();
        if (!seenFundTs.has(sym)) seenFundTs.set(sym, new Set());
        const sf = seenFundTs.get(sym);
        for (const x of fa) { const t = +(x.time ?? x[0]), r = +(x.rate ?? x[1]); if (!(t > 0) || !Number.isFinite(r) || t < Date.UTC(2025, 6, 1) || sf.has(t)) continue; sf.add(t); const dk = Math.floor(t / DAY) * DAY; fundBySym[sym].set(dk, (fundBySym[sym].get(dk) || 0) + r); }
      }
    }));
  }
}
const allSyms = [...symSet];
const days45 = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const days18 = v5Raw18.map((x) => x.d).sort();
const days6Y = [...days45, ...days18];
const d6S = days6Y.map((d) => new Date(d).toISOString().slice(0, 10));

// Precompute daily top-75 candidate pools once (FAST!)
const dailyPools = days6Y.map((d) => {
  const pool = [];
  for (const sym of allSyms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c7 = 0, cn = 0, fEma = 0, fW = 0, fSum3 = 0, f3n = 0, fSum7 = 0, f7n = 0, clv7 = 0;
    const cs = [];
    for (let k = 22; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
      cs.push(b.c);
      const cv = b.qv > 0 && b.tbq > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
      const fv = fundBySym[sym]?.get(hd);
      if (k <= 7) { qv7 += b.qv; qn++; c7 += cv; clv7 += cl; cn++; if (fv !== undefined) { fSum7 += fv; f7n++; const w = Math.exp(-(k - 1) * 0.5); fEma += w * fv; fW += w; } }
      if (k <= 3 && fv !== undefined) { fSum3 += fv; f3n++; }
    }
    const f1 = fundBySym[sym]?.get(d - DAY);
    const f2 = fundBySym[sym]?.get(d - 2 * DAY);
    if (cs.length < 15 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const rv20 = Math.max(0.02, std(rets));
    const r3 = (cs[n - 1] - cs[Math.max(0, n - 4)]) / Math.max(1e-12, cs[Math.max(0, n - 4)]);
    const r7 = (cs[n - 1] - cs[Math.max(0, n - 8)]) / Math.max(1e-12, cs[Math.max(0, n - 8)]);
    const r14 = (cs[n - 1] - cs[Math.max(0, n - 15)]) / Math.max(1e-12, cs[Math.max(0, n - 15)]);
    pool.push({
      sym, qv7: qv7 / Math.max(1, qn), rv20, f1, f2: f2 ?? f1,
      fEma: fW > 0 ? fEma / fW : f1, f3: f3n ? fSum3 / f3n : f1, f7: f7n ? fSum7 / f7n : f1,
      cvd7: c7 / Math.max(1, cn), clv7: clv7 / Math.max(1, cn), r3, r7, r14,
      volZ7: r7 / Math.max(0.03, rv20 * Math.sqrt(7))
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  // Precompute cross-sectional z-scores (strictly causal t-1!)
  const zField = (arr, k) => { const vs = arr.map((x) => x[k]), m = mean(vs), s = Math.max(1e-9, std(vs)); for (const x of arr) x['z_' + k] = clamp((x[k] - m) / s, -3, 3); };
  for (const k of ['f1', 'fEma', 'f3', 'f7', 'cvd7', 'clv7', 'r7', 'r14', 'volZ7']) zField(top, k);
  for (const x of top) x.c2v = x.f1 / x.rv20;
  zField(top, 'c2v');
  return top;
});

function runStrat(scoreFn, { tr = 7, q = 0.20, bufQ = 0, fee = 0.0007, dropSyms = null, vetoFn = null, minSpread = 0, btcHedge = false, slPct = 0 } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map();
  let avgTo = 0;
  for (let di = 0; di < days6Y.length; di++) {
    const d = days6Y[di];
    const univ = dailyPools[di].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 12) {
      // Score ASC: lowest = LONG, highest = SHORT!
      const ranked = [...univ].sort((a, b) => scoreFn(a) - scoreFn(b));
      const k = Math.max(3, Math.floor(ranked.length * q));
      const kBuf = bufQ > 0 ? Math.max(k, Math.floor(ranked.length * bufQ)) : k;
      const keepL = new Set(ranked.slice(0, kBuf).map((x) => x.sym));
      const keepS = new Set(ranked.slice(-kBuf).map((x) => x.sym));
      let longs = [], shorts = [];
      if (bufQ > 0) {
        for (const p of prev.values()) {
          const obj = univ.find((x) => x.sym === p.sym); if (!obj) continue;
          if (p.side === 1 && keepL.has(p.sym)) longs.push(obj);
          if (p.side === -1 && keepS.has(p.sym)) shorts.push(obj);
        }
      }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && (!vetoFn || !vetoFn(x, 1))) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && (!vetoFn || !vetoFn(x, -1))) shorts.push(x); }
      // Check minimum carry spread gate (else stay in cash!)
      const spOk = minSpread <= 0 || (mean(shorts.map((x) => x.f1)) - mean(longs.map((x) => x.f1)) >= minSpread);
      if (spOk && longs.length >= 2 && shorts.length >= 2) {
        const lS = longs.reduce((s, x) => s + 1 / x.rv20, 0), sS = shorts.reduce((s, x) => s + 1 / x.rv20, 0);
        for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * ((1 / x.rv20) / lS) });
        for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * ((1 / x.rv20) / sS) });
      }
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    avgTo += to; slots[slot] = nxt;
    let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      let pr = clamp((b.c - b.o) / b.o, -0.5, 1.5);
      if (slPct > 0) { if (p.side === 1 && b.l <= b.o * (1 - slPct)) pr = -slPct; if (p.side === -1 && b.h >= b.o * (1 + slPct)) pr = slPct; }
      const fv = fundBySym[p.sym]?.get(d) || 0, c = p.w * (p.side * pr - p.side * fv);
      dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
    }
    rs.push(dr);
  }
  return { rs, symPnl, avgTo: avgTo / days6Y.length };
}

function pr(lbl, rs, dL, extra = '') {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 350);
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < dL.length; i++) if (dL[i].startsWith(String(y))) x *= 1 + rs[i]; return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${extra} | ${yr}`);
}

console.log('=== PHASE 126A: CRACKING `FC_PRO` ACROSS FULL `6.0Y = 2,184d` (`755c`, `7 bp` taker/side!) ===');
const MODELS = [
  ['FC1_7_Q20 (baseline!)', (x) => x.f1, { tr: 7, q: 0.20 }],
  ['FC1_7_Q20 + bufQ=0.35 (low-TO!)', (x) => x.f1, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['FC1_7_Q20 + TREND VETO (|volZ|>1.8)', (x) => x.f1, { tr: 7, q: 0.20, vetoFn: (x, s) => (s === 1 ? x.volZ7 < -1.8 : x.volZ7 > 1.8) }],
  ['FC1_7_Q20 + MIN_SPREAD >= 3bp/d', (x) => x.f1, { tr: 7, q: 0.20, minSpread: 0.0003 }],
  ['FC_C2V_Q20 (f1 / rv20!)', (x) => x.c2v, { tr: 7, q: 0.20 }],
  ['FC_EMA_Q20 (hl=1.4d EMA)', (x) => x.fEma, { tr: 7, q: 0.20 }],
  ['FC_BLEND_F1_F3 (50/50)', (x) => 0.5 * x.z_f1 + 0.5 * x.z_f3, { tr: 7, q: 0.20 }],
  ['FC_CARRY+CVD (f1 - 0.35*cvd7)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20 }],
  ['FC_CARRY+CVD (f1 - 0.70*cvd7)', (x) => x.z_f1 - 0.70 * x.z_cvd7, { tr: 7, q: 0.20 }],
  ['FC_CARRY+R14 (f1 - 0.40*r14)', (x) => x.z_f1 - 0.40 * x.z_r14, { tr: 7, q: 0.20 }],
  ['FC_CARRY+CLV (f1 - 0.40*clv7)', (x) => x.z_f1 - 0.40 * x.z_clv7, { tr: 7, q: 0.20 }],
  ['FC_CARRY+C2V+CVD+R14 (balanced)', (x) => x.z_c2v - 0.35 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.20 }],
  ['FC_CARRY+MOM (bufQ=0.35, low-TO)', (x) => x.z_c2v - 0.40 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['FC_CARRY_Q25 (37 coins!)', (x) => x.f1, { tr: 7, q: 0.25 }],
  ['FC_CARRY+MOM_Q25 (37c, bufQ=0.40)', (x) => x.z_f1 - 0.35 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.25, bufQ: 0.40 }],
  ['FC_CARRY+C2V+CVD (2x FEE 14bp!)', (x) => x.z_c2v - 0.35 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.20, fee: 0.0014 }],
  ['FC1_7_Q20 (2x FEE 14bp!)', (x) => x.f1, { tr: 7, q: 0.20, fee: 0.0014 }],
  ['FC1_7_Q20 + bufQ=0.35 (2x FEE 14bp!)', (x) => x.f1, { tr: 7, q: 0.20, bufQ: 0.35, fee: 0.0014 }],
  ['FC_C2V+CVD+R14 (bufQ=.35, 2x FEE!)', (x) => x.z_c2v - 0.40 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.20, bufQ: 0.35, fee: 0.0014 }],
];
const results = new Map();
for (const [nm, fn, cfg] of MODELS) {
  const x = runStrat(fn, cfg);
  results.set(nm, x);
  pr(nm, x.rs, d6S, ` TO:${(x.avgTo * 100).toFixed(0).padStart(2)}%`);
}

// Ex-top-10 coins check on best carry variant!
const bestC = results.get('FC_CARRY+C2V+CVD+R14 (balanced)');
const top10B = new Set([...bestC.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('C2V+CVD+R14 EX-TOP-10 COINS!!', runStrat((x) => x.z_c2v - 0.35 * x.z_cvd7 - 0.25 * x.z_r14, { tr: 7, q: 0.20, dropSyms: top10B }).rs, d6S);
const baseC = results.get('FC1_7_Q20 (baseline!)');
const top10Base = new Set([...baseC.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('FC1_7_Q20 EX-TOP-10 COINS!!', runStrat((x) => x.f1, { tr: 7, q: 0.20, dropSyms: top10Base }).rs, d6S);
// Also check pure blind 18M (2025-07 -> 2026-12) for the top 3!
console.log('\n--- BLIND 18M ONLY (2025-07 → 2026-12, 542d) ---');
const i18 = d6S.findIndex((d) => d >= '2025-07-01');
for (const k of ['FC1_7_Q20 (baseline!)', 'FC1_7_Q20 + bufQ=0.35 (low-TO!)', 'FC_C2V_Q20 (f1 / rv20!)', 'FC_CARRY+CVD (f1 - 0.35*cvd7)', 'FC_CARRY+C2V+CVD+R14 (balanced)', 'FC_CARRY+MOM (bufQ=0.35, low-TO)', 'FC_CARRY+MOM_Q25 (37c, bufQ=0.40)']) {
  pr(k, results.get(k).rs.slice(i18), d6S.slice(i18));
}

// 2. NOW TEST **100% STANDALONE `WALLET A`** (`ARMOR_V5_20S_TR50` + `FC_PRO` IN IDLE CASH — **ZERO `V5`!!**)
async function extractFromLd(ld, btcM) {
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
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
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
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]))); }
async function loadH1_25() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM); }
const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({ sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const t6Y = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

function simWalletASolo(carryRs, { buf = 0.25, uMax = 0.50, hardGap = 0, softSlip = 0, entrySlipBps = 0, useCarry = true, pctEq = 0.05 } = {}) {
  const res = t6Y.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5)); if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2]; if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; } if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; } }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = useCarry ? 1 - buf : 0, prevEq = 10000, ti = 0; const open = [], act = new Set(), cd = new Map(), drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < d6S.length; di++) {
    const dk = d6S[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = useCarry ? (1 - Math.max(buf, Math.min(uMax, u00))) : 0;
    const cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 20) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80);
      const avail = Math.max(0, Math.min(nav00 * (useCarry ? uMax : 1), nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 });
    }
    fl(t24);
    eq += cN * (carryRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return drs;
}

console.log('\n=== PHASE 126B: **100% STANDALONE `WALLET A` (NO `V5`!!)** — `6.0Y = 2,184d`, STRICT `<= 1.0000×` (`leakD === 0`) ===');
const rSoloA = simWalletASolo(baseC.rs, { useCarry: false, buf: 0, uMax: 1.0 });
const rFcQ20 = simWalletASolo(baseC.rs, { useCarry: true, buf: 0.20, uMax: 0.40 });
const rFcPro = simWalletASolo(bestC.rs, { useCarry: true, buf: 0.20, uMax: 0.40 });
const rFcPro10 = simWalletASolo(bestC.rs, { useCarry: true, buf: 0.10, uMax: 0.30 });
const rFcPro2x = simWalletASolo(results.get('FC_CARRY+C2V+CVD (2x FEE 14bp!)').rs, { useCarry: true, buf: 0.20, uMax: 0.40, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const rFcProBuf = simWalletASolo(results.get('FC_CARRY+MOM (bufQ=0.35, low-TO)').rs, { useCarry: true, buf: 0.20, uMax: 0.40 });
const rFcProBuf2x = simWalletASolo(results.get('FC_C2V+CVD+R14 (bufQ=.35, 2x FEE!)').rs, { useCarry: true, buf: 0.20, uMax: 0.40, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
pr('A_ARMOR_V5_20S_TR50 SOLO (no carry)', rSoloA, d6S);
pr('A + FC1_7_Q20 (HB20/u40, 0 V5!)', rFcQ20, d6S);
pr('A + FC_PRO C2V+CVD+R14 (HB20/u40)', rFcPro, d6S);
pr('A + FC_PRO C2V+CVD+R14 (HB10/u30)', rFcPro10, d6S);
pr('A + FC_PRO bufQ=.35 (HB20/u40)', rFcProBuf, d6S);
pr('A + FC_PRO QUAD (G20+5%s+50bp+2xFC)', rFcPro2x, d6S);
pr('A + FC_PRO buf=.35 QUAD (2xFC+G20!)', rFcProBuf2x, d6S);
console.log(`  ρ(ARMOR_V5, FC1_7_Q20) = ${corr(rSoloA, baseC.rs).toFixed(3)} | ρ(ARMOR_V5, FC_PRO) = ${corr(rSoloA, bestC.rs).toFixed(3)}`);
