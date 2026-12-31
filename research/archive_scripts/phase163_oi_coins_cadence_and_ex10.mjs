/**
 * PHASE 163 — PHASE 1 FOUNDATION AUDIT: ΔoiCoins vs ΔoiUsd, 8h vs 4h/1h, LIQUIDITY,
 *             STOP-OVERSHOOT SLIPPAGE, TOP-10 AUTOPSY, EX-OCT-25 & 5Y ΔoiCoins CROSS-CHECK
 *
 * ZERO edits to stateMachine.js or ANY locked gainer (#27-#29, A-Lab, P1/V5, U1, Q-10K, Wallet A)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function simH(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
  const isS = side === -1;
  const sl = isS ? ePx * (1 + slFrac) : ePx * (1 - slFrac);
  const tp = tpFrac > 0 ? (isS ? ePx * (1 - tpFrac) : ePx * (1 + tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isS ? cf : -cf) * 100;
    if (isS ? h >= sl : l <= sl) {
      const xp = (isS ? Math.max(sl, o) : Math.min(sl, o)) * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + fAcc - feePct), re: 'SL', exitTs: bts };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpFrac * 100 + fAcc - feePct, re: 'TP', exitTs: bts };
    if (f === maxH) return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + fAcc - feePct), re: 'TIME', exitTs: bts };
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const syms = [...sSet].sort();
const loaded = [];
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, wh = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    return { sym, kl: agg1h(klArr), oi, wh, rt, fl: parseFund(rf) };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
console.log(`Loaded ${loaded.length} coins (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) {
  const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
  tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
}
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcM = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));

// Extract unified candidate table for SQZ_IGNITE variants + L7_BTC_CALM_24
const sqzAll = [], l7All = [];
for (const { sym, kl, oi, wh, rt, fl } of loaded) {
  const n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  const pxByTs = new Map(); for (let k = 0; k < n; k++) pxByTs.set(+kl[k][0], +kl[k][4]);
  let fi = 0, lastS = 0, lastL7 = 0;
  for (let k = 48; k < n - 30; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24];
    const oi0 = +oi[ts], oi4 = +oi[ts - 4 * HOUR], oi24 = +oi[ts - DAY];
    const p24 = pxByTs.get(ts - DAY), p4 = pxByTs.get(ts - 4 * HOUR);
    const rt0 = +rt[ts], wh0 = +wh[ts];
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fCur = fl.length && fl[fi].t <= ts ? fl[fi] : null;
    const fr = fCur ? fCur.r : 0, frBps = fr * 10000;
    const intH = fCur && fi >= 1 ? (fCur.t - fl[fi - 1].t) / HOUR : 8;
    const isAccel = intH > 0.5 && intH <= 4.5;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const dOiUsd24 = oi0 > 0 && oi24 > 0 ? (oi0 - oi24) / oi24 * 100 : NaN;
    const dOiCoins24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const dOiCoins4 = oi0 > 0 && oi4 > 0 && p4 > 0 ? ((oi0 / c) - (oi4 / p4)) / (oi4 / p4) * 100 : NaN;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    const qtr = qtrOf(ts);
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atrPct = Math.max(0.005, (atrS / 14) / c);

    // Broad capture for ALL SQZ_IGNITE variants (oiUsd>=10 OR oiCoins>=10, ret<=45, f<=-2)
    if (rt0 > 0 && rt0 <= 45 && frBps <= -2 && ((Number.isFinite(dOiUsd24) && dOiUsd24 >= 10) || (Number.isFinite(dOiCoins24) && dOiCoins24 >= 10))) {
      if (ts - lastS >= 24 * HOUR) {
        lastS = ts;
        const r = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.12, 0);
        const rS04 = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.40, 0);
        const rS2 = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.40, 2.0);
        const rS3 = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.40, 3.0);
        const rS5 = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.40, 5.0);
        if (r) sqzAll.push({ sym, ts, qtr, qv24, frBps, intH, isAccel, chg24, dOiUsd24, dOiCoins24, dOiCoins4, rt0, wh0, atrPct, r, rS04, rS2, rS3, rS5 });
      }
    }

    // L7_BTC_CALM_24
    const rngB = Math.max(1e-12, h - l), lW = (Math.min(o, c) - l) / rngB;
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    if (chg24 <= -20 && lW >= 0.35 && c > o && flAt(ts) >= 20 && btc24 > -3 && ts - lastL7 >= 24 * HOUR) {
      lastL7 = ts;
      const r = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.12, 0);
      if (r) l7All.push({ sym, ts, qtr, qv24, dOiCoins24, dOiCoins4, atrPct, r });
    }
  }
}

const st = (arr, k = 'r') => { let w = 0, gw = 0, gl = 0, s = 0; for (const t of arr) { const v = t[k].r; s += v; if (v > 0) { w++; gw += v; } else gl += Math.abs(v); } return { n: arr.length, wr: arr.length ? w / arr.length * 100 : 0, pf: gl ? gw / gl : 99, avg: arr.length ? s / arr.length : 0 }; };
const pRow = (lbl, arr, k = 'r') => {
  const s = st(arr, k), qs = QTRS.map((q) => { const x = st(arr.filter((t) => t.qtr === q), k); return `${q}:${x.n ? (x.avg >= 0 ? '+' : '') + x.avg.toFixed(1) : '-'}(${x.n})`; }).join(' ');
  const g = QTRS.filter((q) => { const x = st(arr.filter((t) => t.qtr === q), k); return x.n > 0 && x.avg > 0; }).length;
  console.log(`  ${lbl.padEnd(32)} n=${String(s.n).padStart(4)} WR:${s.wr.toFixed(1)}% PF:${s.pf.toFixed(2)} avg:${(s.avg >= 0 ? '+' : '') + s.avg.toFixed(2)}% | ${g}/4 [${qs}]`);
};

console.log('\n=== PART 1: CRACK #1 — ΔoiUsd vs REAL ΔoiCoins (IS IT JUST DISGUISED PRICE PUMPS?!) ===');
pRow('A0. OLD dOiUsd>=15% (ret<=40)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiUsd24 >= 15));
pRow('A1. REAL dOiCoins>=10% (ret<=40)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 10));
pRow('A2. REAL dOiCoins>=15% (ret<=40)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 15));
pRow('A3. REAL dOiCoins>=20% (ret<=40)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 20));
pRow('A4. FAKE PUMP (Usd>=15 & Cns<=2)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiUsd24 >= 15 && t.dOiCoins24 <= 2));
pRow('A5. STEALTH (Cns>=15 & chg<=+5%)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 15 && t.chg24 <= 5));
pRow('A6. STARTED (Cns>=15 & chg>+5%)', sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 15 && t.chg24 > 5));
pRow('A7. L7 dOiCoins24<=-10% (real)', l7All.filter((t) => t.dOiCoins24 <= -10));
pRow('A8. L7 dOiCoins4<=-5% (real)', l7All.filter((t) => t.dOiCoins4 <= -5));
pRow('A9. L7 ALL (BTC>-3%)', l7All);

console.log('\n=== PART 2: CRACK #2 — 8h vs 4h/1h CADENCE, LIQUIDITY, & STOP-OVERSHOOT SLIPPAGE ===');
const base = sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 10);
const baseU = sqzAll.filter((t) => t.rt0 <= 40 && t.dOiUsd24 >= 15);
pRow('B1. Cns>=10 REGULAR 8h coins', base.filter((t) => !t.isAccel));
pRow('B2. Cns>=10 ACCEL 4h/1h coins', base.filter((t) => t.isAccel));
pRow('B3. Usd>=15 REGULAR 8h coins', baseU.filter((t) => !t.isAccel));
pRow('B4. Usd>=15 ACCEL 4h/1h coins', baseU.filter((t) => t.isAccel));
pRow('B5. Cns>=10 minQv >= $5M', base.filter((t) => t.qv24 >= 5e6));
pRow('B6. Cns>=10 minQv >= $15M', base.filter((t) => t.qv24 >= 15e6));
pRow('B7. Cns>=10 minQv >= $30M', base.filter((t) => t.qv24 >= 30e6));
pRow('B8. Cns>=10 minQv >= $50M', base.filter((t) => t.qv24 >= 50e6));
console.log('  -- Stop-Overshoot Slippage Torture on REAL dOiCoins>=10% (ret<=40) --');
pRow('S0. 0.12% RT, 0% SL slip', base, 'r');
pRow('S1. 0.40% RT (wide spread), 0%', base, 'rS04');
pRow('S2. 0.40% RT, 2% SL overshoot', base, 'rS2');
pRow('S3. 0.40% RT, 3% SL overshoot', base, 'rS3');
pRow('S4. 0.40% RT, 5% SL overshoot', base, 'rS5');

console.log('\n=== PART 3: CRACK #5 — PORTFOLIO, TOP-10 AUTOPSY, PER-COIN CAP, EX-OCT-25 & ρ(SQZ, L7) ===');
function sim18(arr, k = 'r', { lev = 2, invVol = false, maxPer30d = 99, dropSyms = null, exOct25 = false } = {}) {
  const list = arr.filter((t) => (!dropSyms || !dropSyms.has(t.sym)) && (!exOct25 || new Date(t.ts).toISOString().slice(0, 7) !== '2025-10')).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], coinHist = new Map(), daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0;
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= 3) continue;
    const ch = (coinHist.get(t.sym) || []).filter((x) => t.ts - x <= 30 * DAY);
    if (ch.length >= maxPer30d) continue;
    const sc = invVol ? clamp(0.03 / Math.max(0.01, t.atrPct), 0.35, 1.50) : 1;
    const m = Math.min(eq * 0.08 * sc, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const o = { sym: t.sym, ex: t[k], m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts); ch.push(t.ts); coinHist.set(t.sym, ch);
  }
  fl(Infinity);
  const drs = []; for (let d = Date.UTC(2025, 6, 1); d <= Date.UTC(2026, 11, 25); d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, drs };
}
const pl = (lbl, r) => console.log(`  ${lbl.padEnd(36)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${r.eq.toFixed(0).padStart(6)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2)}`);

const sp = new Map(); for (const t of base) sp.set(t.sym, (sp.get(t.sym) || 0) + t.r.r);
const top10 = [...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
const bot5 = [...sp.entries()].sort((a, b) => a[1] - b[1]).slice(0, 5);
console.log('  TOP 10 Coins (Cns>=10, ret<=40):', top10.map(([s, v]) => `${s}:${v.toFixed(0)}%`).join(' '));
console.log('  WORST 5 Coins:                  ', bot5.map(([s, v]) => `${s}:${v.toFixed(0)}%`).join(' '));
const d5 = new Set(top10.slice(0, 5).map((x) => x[0])), d10 = new Set(top10.map((x) => x[0]));

const pU = sim18(baseU, 'r'), pC10 = sim18(base, 'r'), pC15 = sim18(sqzAll.filter((t) => t.rt0 <= 40 && t.dOiCoins24 >= 15), 'r');
pl('OLD dOiUsd>=15% (2x)', pU);
pl('REAL dOiCoins>=10% (2x)', pC10);
pl('REAL dOiCoins>=15% (2x)', pC15);
pl('REAL Cns>=10 + invVol (2x)', sim18(base, 'r', { invVol: true }));
pl('REAL Cns>=10 + cap<=2/30d (2x)', sim18(base, 'r', { maxPer30d: 2 }));
pl('REAL Cns>=10 + 0.40%RT+3%SL', sim18(base, 'rS3'));
pl('REAL Cns>=10 EX-OCT-25', sim18(base, 'r', { exOct25: true }));
pl('REAL Cns>=10 EX-TOP-5', sim18(base, 'r', { dropSyms: d5 }));
pl('REAL Cns>=10 EX-TOP-10', sim18(base, 'r', { dropSyms: d10 }));
const pL7 = sim18(l7All, 'r');
pl('L7_BTC_CALM_24 (18M, 2x)', pL7);
console.log(`  ρ(SQZ_Cns10, L7_BTC_CALM_24) = ${corr(pC10.drs, pL7.drs).toFixed(4)}`);

// === PART 4: 5-YEAR WEEKLY BLIND CROSS-CHECK ON REAL ΔoiCoins (oiUsd / close!) ===
console.log('\n=== PART 4: BLIND 5-YEAR WEEKLY ΔoiCoins CHECK (150 COINS, 2022-2026!) ===');
const metDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly'), p1dDir = path.join(CACHE, 'mega_7y/1d');
const mFiles = (await fs.readdir(metDir)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const wCns = [], wFake = [], wUsd = [];
for (const f of mFiles) {
  const [mr, dr, fr] = await Promise.all([readJson(path.join(metDir, f)), readJson(path.join(p1dDir, f)), readJson(path.join(FDIR, f))]);
  if (!Array.isArray(mr) || mr.length < 6 || !Array.isArray(dr)) continue;
  const dm = new Map(); for (const r of dr) dm.set(new Date(Math.floor(+r[0] / DAY) * DAY).toISOString().slice(0, 10), +r[4]);
  const fd = new Map(); for (const e of parseFund(fr)) { const dk = new Date(Math.floor(e.t / DAY) * DAY).toISOString().slice(0, 10); fd.set(dk, (fd.get(dk) || 0) + e.r); }
  for (let i = 1; i < mr.length - 1; i++) {
    const [d0, , , g0, oi0] = mr[i], [dP, , , , oiP] = mr[i - 1], [dN] = mr[i + 1];
    const c0 = dm.get(d0), cP = dm.get(dP), cN = dm.get(dN); if (!(c0 > 0 && cP > 0 && cN > 0 && g0 > 0 && oi0 > 0 && oiP > 0)) continue;
    const t0d = Date.parse(d0 + 'T00:00:00Z'), tNd = Date.parse(dN + 'T00:00:00Z');
    const days = Math.round((tNd - t0d) / DAY); if (days < 5 || days > 9) continue;
    let fSum = 0; for (let t = t0d; t < tNd; t += DAY) fSum += fd.get(new Date(t).toISOString().slice(0, 10)) || 0;
    const fPrev = (fd.get(new Date(t0d - DAY).toISOString().slice(0, 10)) || 0) * 10000;
    const rtPct = g0 / (1 + g0) * 100; if (rtPct > 40 || fPrev > -6) continue;
    const dUsd = (oi0 - oiP) / oiP * 100;
    const dCns = ((oi0 / c0) - (oiP / cP)) / (oiP / cP) * 100;
    const px = (cN - c0) / c0 * 100, net = px - fSum * 100 - 0.14, yr = d0.slice(0, 4);
    if (dUsd >= 15) wUsd.push({ net, px, yr });
    if (dCns >= 10) wCns.push({ net, px, yr });
    if (dUsd >= 15 && dCns <= 2) wFake.push({ net, px, yr });
  }
}
for (const [nm, a] of [['5Y W_dOiUsd>=15%', wUsd], ['5Y W_REAL dOiCoins>=10%', wCns], ['5Y W_FAKE PUMP (Usd>=15,Cns<=2)', wFake]]) {
  const pre = a.filter((x) => x.yr < '2025'), post = a.filter((x) => x.yr >= '2025');
  console.log(`  ${nm.padEnd(32)} n=${String(a.length).padStart(3)} | ALL:${mean(a.map((x) => x.net)).toFixed(2)}% (px:${mean(a.map((x) => x.px)).toFixed(2)}%) | BLIND_22-24:${mean(pre.map((x) => x.net)).toFixed(2)}%(n=${pre.length}) | 25-26:${mean(post.map((x) => x.net)).toFixed(2)}%(n=${post.length})`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
