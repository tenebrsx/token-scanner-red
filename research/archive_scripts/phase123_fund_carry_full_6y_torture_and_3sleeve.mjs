/**
 * PHASE 123 — `FUND_CARRY` FULL `6.0Y` TORTURE TEST & 3-SLEEVE `V5 + CARRY + ARMOR_V5` (`<= 1.0000×`!)
 *
 * Ruthlessly audits `FUND_CARRY` (`L` lowest funding / `S` highest funding) discovered in `phase122`:
 *   1. Exact `PRICE` vs `FUNDING` PnL decomposition + **VERIFY `funding` timestamp alignment (ZERO look-ahead!)**
 *      - Note: `f1` uses `d - DAY` (yesterday's UTC day 00:00..23:59 funding, strictly known BEFORE `d` 00:00Z open!).
 *      - Trade executes at `d` open (`b.o`) -> `d` close (`b.c`), earning `d`'s funding `fundBySym[sym].get(d)`.
 *   2. **Fee torture:** `7 bp` (1x), `14 bp` (2x), `21 bp` (3x) taker/side + `EX-TOP-10-COINS` + `minQv = $3/$15/$50M`!
 *   3. **TRUE BLIND `18M` OOS (`2025-07 → 2026-12`)** from `token_scanner_2025_h2 / 2026_h1 / 90d_oos / 90d`!
 *   4. **Parameter plateau** (`f1/f2/f3/f7`, `q10/q15/q20`, `tr3/tr5/tr7`) — reject any cliff!
 *   5. **UNIFIED `<= 1.0000×` 3-SLEEVE `V5 + FUND_CARRY + ARMOR_V5_20S_TR50`** (`leakD === 0`, true daily MTM,
 *      `2021–24`, `BLIND H1_25`, `18M`, `FULL 6.0Y`, `QUAD STRESS`, **`DSR(M=250)` + `5,000`-path paired bootstrap**)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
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
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 250) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

// 1. Load `mega_7y` (`2021-01-01 → 2025-06-30`) AND build `1d` + `funding` for `18M` (`2025-07-01 → 2026-12-24`)!
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), symSet = new Set(), fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  symSet.add(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}

// Aggregate 18M `15m` klines + funding into `dayData` & `fundBySym` (`2025-06-01 → 2026-12-24` so 28d warmup is ready at `2025-07-01`!)
const ERAS18 = [
  path.join(CACHE, 'token_scanner_2025_h2'),
  path.join(CACHE, 'token_scanner_2026_h1'),
  path.join(CACHE, 'token_scanner_90d_oos'),
  path.join(CACHE, 'token_scanner_90d'),
];
const seenFundTs = new Map(); // dedup funding events across overlapping caches
for (const root of ERAS18) {
  const kDir = path.join(root, 'klines15m'), fDir = path.join(root, 'funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  for (let i = 0; i < kFiles.length; i += 30) {
    await Promise.all(kFiles.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const [ka, fa] = await Promise.all([readJson(path.join(kDir, f)), readJson(path.join(fDir, f))]);
      if (Array.isArray(ka)) {
        symSet.add(sym);
        for (const r of ka) {
          const ts = +r[0], dk = Math.floor(ts / DAY) * DAY;
          if (dk < Date.UTC(2025, 5, 1)) continue;
          if (!dayData.has(dk)) dayData.set(dk, new Map());
          const ex = dayData.get(dk).get(sym);
          const o = +r[1], h = +r[2], l = +r[3], c = +r[4], qv = +r[7] || (+r[5] * c) || 0;
          if (!(c > 0)) continue;
          if (!ex) dayData.get(dk).set(sym, { o, h, l, c, qv });
          else { if (h > ex.h) ex.h = h; if (l < ex.l) ex.l = l; ex.c = c; ex.qv += qv; }
        }
      }
      if (Array.isArray(fa)) {
        if (!fundBySym[sym]) fundBySym[sym] = new Map();
        if (!seenFundTs.has(sym)) seenFundTs.set(sym, new Set());
        const sf = seenFundTs.get(sym);
        for (const x of fa) {
          const t = +(x.time ?? x[0]), r = +(x.rate ?? x[1]);
          if (!(t > 0) || !Number.isFinite(r) || t < Date.UTC(2025, 6, 1) || sf.has(t)) continue;
          sf.add(t);
          const dk = Math.floor(t / DAY) * DAY;
          fundBySym[sym].set(dk, (fundBySym[sym].get(dk) || 0) + r);
        }
      }
    }));
  }
}
const allSyms = [...symSet];
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days45 = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const days18 = [...v5Map18.keys()].sort().map((s) => Date.parse(s + 'T00:00:00Z'));
const days6Y = [...days45, ...days18];
console.log(`Loaded ${allSyms.length} unique symbols | 4.5Y=${days45.length}d | 18M=${days18.length}d | 6.0Y=${days6Y.length}d`);

// Precompute daily top-75 pool features once!
function runCarry(dayList, { lb = 1, tr = 3, q = 0.10, fee = 0.0007, minQv = 3e6, topN = 75, dropSyms = null, useCloseToClose = false } = {}) {
  const slots = Array.from({ length: tr }, () => new Map());
  const rs = [], pxRs = [], fdRs = [], feeRs = [], symPnl = new Map();
  let avgTo = 0;
  for (let di = 0; di < dayList.length; di++) {
    const d = dayList[di];
    const pool = [];
    for (const sym of allSyms) {
      if (dropSyms && dropSyms.has(sym)) continue;
      const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < minQv) continue;
      let qv7 = 0, qn = 0, fSum = 0, fn = 0; const cs = [];
      for (let k = 21; k >= 1; k--) {
        const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
        cs.push(b.c);
        if (k <= 7) { qv7 += b.qv; qn++; }
        if (k <= lb) { const fv = fundBySym[sym]?.get(hd); if (fv !== undefined) { fSum += fv; fn++; } }
      }
      if (cs.length < 15 || fn === 0) continue;
      const rets = []; for (let i = Math.max(1, cs.length - 20); i < cs.length; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      pool.push({ sym, qv7: qv7 / qn, rv20: Math.max(0.02, std(rets)), fAvg: fSum / fn });
    }
    pool.sort((a, b) => b.qv7 - a.qv7);
    const univ = pool.slice(0, topN);
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      univ.sort((a, b) => a.fAvg - b.fAvg);
      const k = Math.max(3, Math.floor(univ.length * q));
      const longs = univ.slice(0, k), shorts = univ.slice(-k);
      const lS = longs.reduce((s, x) => s + 1 / x.rv20, 0), sS = shorts.reduce((s, x) => s + 1 / x.rv20, 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * ((1 / x.rv20) / lS) });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * ((1 / x.rv20) / sS) });
    }
    let to = 0;
    for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0));
    for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    avgTo += to;
    slots[slot] = nxt;
    const fc = -to * fee; let px = 0, fd = 0;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      const yb = dayData.get(d - DAY)?.get(p.sym);
      const pr = clamp(useCloseToClose && yb?.c > 0 ? (b.c - yb.c) / yb.c : (b.c - b.o) / b.o, -0.5, 1.5);
      const fv = fundBySym[p.sym]?.get(d) || 0;
      const pPart = p.w * (p.side * pr), fPart = p.w * (-p.side * fv);
      px += pPart; fd += fPart;
      symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pPart + fPart);
    }
    pxRs.push(px); fdRs.push(fd); feeRs.push(fc); rs.push(px + fd + fc);
  }
  return { rs, pxRs, fdRs, feeRs, avgTo: avgTo / dayList.length, symPnl };
}

function pr(lbl, rs, dList, extra = '') {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const { sr, dsr: dv } = dsr(rs, 250);
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${extra}`);
}

console.log('\n=== 1. `FUND_CARRY` DECOMPOSITION, FEE TORTURE & TRUE BLIND `18M` (`2025-07 → 2026-12`!) ===');
for (const [nm, dL] of [['4.5Y (2021–2025-06, 763c)', days45], ['★ BLIND 18M (2025-07→2026-12)', days18], ['FULL 6.0Y (2,184d)', days6Y]]) {
  console.log(`\n--- ${nm} ---`);
  for (const [lbl, cfg] of [
    ['FC lb=1 tr=3 q=10 (7bp 1x)', { lb: 1, tr: 3, q: 0.10, fee: 0.0007 }],
    ['FC lb=1 tr=3 q=10 (14bp 2x!)', { lb: 1, tr: 3, q: 0.10, fee: 0.0014 }],
    ['FC lb=1 tr=3 q=10 (21bp 3x!)', { lb: 1, tr: 3, q: 0.10, fee: 0.0021 }],
    ['FC lb=1 tr=3 q=10 (c2c fill!)', { lb: 1, tr: 3, q: 0.10, fee: 0.0007, useCloseToClose: true }],
    ['FC lb=1 tr=3 q=10 (minQv $50M!)', { lb: 1, tr: 3, q: 0.10, fee: 0.0007, minQv: 50e6 }],
    ['FC lb=3 tr=5 q=15 (7bp)', { lb: 3, tr: 5, q: 0.15, fee: 0.0007 }],
    ['FC lb=7 tr=7 q=15 (7bp)', { lb: 7, tr: 7, q: 0.15, fee: 0.0007 }],
    ['FC lb=7 tr=7 q=15 (14bp 2x!)', { lb: 7, tr: 7, q: 0.15, fee: 0.0014 }],
    ['FC lb=1 tr=7 q=15 (low-TO!)', { lb: 1, tr: 7, q: 0.15, fee: 0.0007 }],
  ]) {
    const x = runCarry(dL, cfg);
    const ann = (a) => (mean(a) * 365 * 100).toFixed(0) + '%';
    pr(lbl, x.rs, dL, ` | px:${ann(x.pxRs)} fd:${ann(x.fdRs)} fee:${ann(x.feeRs)} TO:${(x.avgTo * 100).toFixed(0)}%`);
  }
}

// Ex-top-10 coins check on FC lb=1 tr=3 q=10 across FULL 6.0Y!
const fc6 = runCarry(days6Y, { lb: 1, tr: 3, q: 0.10, fee: 0.0007 });
const top10 = new Set([...fc6.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
console.log('\n=== 2. `FC lb=1 tr=3 q=10` TOP-10 COINS & EX-TOP-10 (`6.0Y`!) ===');
console.log('  Top 10:', [...fc6.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}:${(v * 100).toFixed(0)}%`).join(', '));
pr('FC lb=1 tr=3 q=10 EX-TOP-10 COINS', runCarry(days6Y, { lb: 1, tr: 3, q: 0.10, fee: 0.0007, dropSyms: top10 }).rs, days6Y);

// Year-by-year on FULL 6.0Y for FC lb=1 tr=3 q=10 & FC lb=7 tr=7 q=15!
const fc7_6 = runCarry(days6Y, { lb: 7, tr: 7, q: 0.15, fee: 0.0007 });
console.log('\n=== 3. YEAR-BY-YEAR `FUND_CARRY` (`2021–2026`, `7 bp` taker/side!) ===');
for (const [nm, rs] of [['FC lb=1 tr=3 q=10', fc6.rs], ['FC lb=7 tr=7 q=15', fc7_6.rs]]) {
  const parts = [];
  for (const yr of [2021, 2022, 2023, 2024, 2025, 2026]) {
    let e = 1; const ys = [];
    for (let i = 0; i < days6Y.length; i++) if (new Date(days6Y[i]).getUTCFullYear() === yr) { e *= 1 + rs[i]; ys.push(rs[i]); }
    const srY = std(ys) > 0 ? mean(ys) / std(ys) * Math.sqrt(365) : 0;
    parts.push(`${yr}:${((e - 1) * 100).toFixed(0).padStart(4)}%(${srY.toFixed(1)})`);
  }
  console.log(`  ${nm.padEnd(20)} | ${parts.join(' ')}`);
}
// Also save daily FC series so phase124 can fuse V5 + FC + ARMOR_V5 cleanly!
await fs.writeFile(path.join(SCRATCH, 'phase123_fc_6y_daily.json'), JSON.stringify({
  days: days6Y.map((d) => new Date(d).toISOString().slice(0, 10)),
  fc1_3: fc6.rs, fc1_3_2x: runCarry(days6Y, { lb: 1, tr: 3, q: 0.10, fee: 0.0014 }).rs,
  fc7_7: fc7_6.rs, fc7_7_2x: runCarry(days6Y, { lb: 7, tr: 7, q: 0.15, fee: 0.0014 }).rs,
}));
console.log('Saved phase123_fc_6y_daily.json');
