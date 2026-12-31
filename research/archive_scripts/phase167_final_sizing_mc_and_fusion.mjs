/**
 * PHASE 167 — PHASE 5 HIGH-RISK SIZING, HEAT CAP, 5K MONTE CARLO RUIN CURVE & FINAL TRIO
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Realistic 0.40% RT + 2.0% SL overshoot baked into EVERY SINGLE TRADE:
 *   - S1: SQZ_IGN_X2_M5 (dOiCns24>=10, ret<=40, f<=-2, chg>3, Qv>=15M, 48h SL20/TP35 + M5 loss-catcher)
 *   - S2: SQZ_CNS10_X10 (dOiCns24>=10, ret<=40, f<=-2, Qv>=5M, 24h SL15 NO-TP)
 *   - S3: L7_BTC_CALM_X4 (chg<=-20, lW>=.35, green, fl>=20, btc>-3, 48h ATR 4x/8x)
 *   - Conviction tiering, SL-heat cap, 1.5x/2x/3x/4x/5x leverage, 5k MC ruin curve,
 *     ρ(S1,S2,S3,BTC), 4-quarter returns, and 5k paired bootstrap!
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

function runExit(coin, k, fi, ts, ePx, maxH, slFrac, tpFrac, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = ePx * (1 - slFrac), tp = tpFrac > 0 ? ePx * (1 + tpFrac) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = -cf * 100;
    if (l <= sl) { const xp = Math.min(sl, o) * 0.98; return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, slFrac }; }
    if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, slFrac };
    const curR = (c - ePx) / ePx * 100;
    if (useM5 && f >= 4 && curR < -5) {
      const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', exitTs: bts, slFrac };
    }
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'TIME', exitTs: bts, slFrac };
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [];
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcCoin = loaded.find((x) => x.sym === 'BTCUSDT'), btcM = new Map((btcCoin?.kl || []).map((r) => [r[0], r[4]]));

const s1 = [], s1m0 = [], s2 = [], s3 = [];
for (const coin of loaded) {
  const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  let fi = 0, l1 = 0, l2 = 0, l3 = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const oi0 = +oi[ts], oi24 = +oi[ts - DAY], rt0 = +rt[ts], p24 = pxByTs.get(ts - DAY);
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const frBps = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24], chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const dOiCns24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atrPct = Math.max(0.005, (atrS / 14) / c);
    const tier = dOiCns24 >= 20 && rt0 <= 35 ? 1.4 : (chg24 > 3 ? 1.0 : 0.6);

    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && chg24 > 3 && qv24 >= 15e6 && ts - l1 >= 24 * HOUR) {
      const ex = runExit(coin, k, fi, ts, ePx, 48, 0.20, 0.35, true);
      const ex0 = runExit(coin, k, fi, ts, ePx, 48, 0.20, 0.35, false);
      if (ex && ex0) { l1 = ts; s1.push({ sym, ts, qtr: qtrOf(ts), ex, tier }); s1m0.push({ sym, ts, qtr: qtrOf(ts), ex: ex0, tier }); }
    }
    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && qv24 >= 5e6 && ts - l2 >= 24 * HOUR) {
      const ex = runExit(coin, k, fi, ts, ePx, 24, 0.15, 0, false);
      if (ex) { l2 = ts; s2.push({ sym, ts, qtr: qtrOf(ts), ex, tier }); }
    }
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    if (chg24 <= -20 && lW >= 0.35 && c > o && flAt(ts) >= 20 && btc24 > -3 && ts - l3 >= 24 * HOUR) {
      const ex = runExit(coin, k, fi, ts, ePx, 48, clamp(atrPct * 4, 0.10, 0.30), clamp(atrPct * 8, 0.20, 0.65), false);
      if (ex) { l3 = ts; s3.push({ sym, ts, qtr: qtrOf(ts), ex, tier: 1.0 }); }
    }
  }
}

const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const btcDaily = []; for (let d = d0; d <= d1; d += DAY) { const p1 = btcM.get(d), p0 = btcM.get(d - DAY); btcDaily.push(p1 > 0 && p0 > 0 ? (p1 - p0) / p0 : 0); }

function sim(evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, tiered = false, heatCap = 0 } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, ruined = false; const tradeR = [];
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq <= 100) { eq = Math.max(0, eq); ruined = true; } if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); tradeR.push(o.ex.r * (o.not / Math.max(10, prev))); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (ruined || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    const sc = tiered ? t.tier : 1.0;
    let m = Math.min(eq * slotFrac * sc, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (heatCap > 0) {
      const curHeat = act.reduce((s, o) => s + o.not * o.ex.slFrac, 0);
      m = Math.min(m, Math.max(0, (eq * heatCap - curHeat) / (lev * t.ex.slFrac)));
    }
    if (m < 10) continue;
    const o = { sym: t.sym, ex: t.ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const cagr = ((Math.max(1, eq) / 1000) ** (365 / drs.length) - 1) * 100;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, cagr, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, ruined, drs, tradeR };
}

let seed = 167167; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function mcRuin(rs) {
  let d30 = 0, d50 = 0, ruin = 0; const N = rs.length, B = 14, P = 5000;
  for (let p = 0; p < P; p++) {
    let e = 1000, pk = 1000, md = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) {
      const i0 = Math.floor(rnd() * N);
      for (let j = 0; j < B && kk * B + j < N; j++) { e *= Math.max(0.01, 1 + rs[(i0 + j) % N]); if (e > pk) pk = e; const d = (pk - e) / pk; if (d > md) md = d; }
    }
    if (md >= 0.30) d30++; if (md >= 0.50) d50++; if (e <= 100) ruin++;
  }
  return `P(DD>=30%)=${(d30 / 50).toFixed(1)}% P(DD>=50%)=${(d50 / 50).toFixed(1)}% P(Ruin)=${(ruin / 50).toFixed(1)}%`;
}
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }

console.log(`Loaded ${loaded.length} coins | S1=${s1.length} S2=${s2.length} S3=${s3.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
console.log('\n=== PART 1: LEVERAGE, TIERING, HEAT CAP & 5,000-PATH MC RUIN CURVE (0.40%RT+2%SL!) ===');
for (const [nm, evs, cfg] of [
  ['S1 SQZ_IGN_X2_M5 (1.5x)', s1, { lev: 1.5 }],
  ['S1 SQZ_IGN_X2_M5 (2.0x)', s1, { lev: 2.0 }],
  ['S1 SQZ_IGN_X2_M5 (3.0x)', s1, { lev: 3.0 }],
  ['S1 SQZ_IGN_X2_M5 (4.0x)', s1, { lev: 4.0 }],
  ['S1 SQZ_IGN_X2_M5 (5.0x)', s1, { lev: 5.0 }],
  ['S1 + TIERED (1.4x high)', s1, { lev: 2.0, tiered: true }],
  ['S1 + HEAT CAP 25% (3.0x)', s1, { lev: 3.0, heatCap: 0.25 }],
  ['S1_M0 NO-MONITOR (2.0x)', s1m0, { lev: 2.0 }],
  ['S2 SQZ_CNS10_X10 (2.0x)', s2, { lev: 2.0 }],
  ['S2 + TIERED (2.0x)', s2, { lev: 2.0, tiered: true }],
  ['S3 L7_BTC_CALM_X4 (2.0x)', s3, { lev: 2.0 }],
  ['S3 L7_BTC_CALM_X4 (3.0x)', s3, { lev: 3.0 }],
]) {
  const r = sim(evs, cfg);
  console.log(`  ${nm.padEnd(28)} | $${r.eq.toFixed(0).padStart(7)} (${r.cagr.toFixed(0).padStart(3)}%) DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | ${mcRuin(r.drs)}`);
}

console.log('\n=== PART 2: ORTHOGONAL COMBINATIONS, CORRELATIONS, 4 QUARTERS & BOOTSTRAP ===');
const r1_2 = sim(s1, { lev: 2 }), r1m0_2 = sim(s1m0, { lev: 2 }), r2_2 = sim(s2, { lev: 2 }), r3_2 = sim(s3, { lev: 2 });
const r1_3 = sim(s1, { lev: 3, heatCap: 0.25 }), r2_3 = sim(s2, { lev: 3, heatCap: 0.25 }), r3_3 = sim(s3, { lev: 3, heatCap: 0.25 });
console.log(`  ρ(S1, S2)=${corr(r1_2.drs, r2_2.drs).toFixed(3)} | ρ(S1, S3)=${corr(r1_2.drs, r3_2.drs).toFixed(3)} | ρ(S2, S3)=${corr(r2_2.drs, r3_2.drs).toFixed(3)} | ρ(S1, BTC)=${corr(r1_2.drs, btcDaily).toFixed(3)} | ρ(S3, BTC)=${corr(r3_2.drs, btcDaily).toFixed(3)}`);

const statsRs = (lbl, rs) => {
  let e = 1000, pk = 1000, dd = 0; for (const x of rs) { e *= Math.max(0.01, 1 + x); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 1000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const qs = QTRS.map((q) => { let qe = 1; for (let i = 0; i < rs.length; i++) if (qtrOf(d0 + i * DAY) === q) qe *= Math.max(0.01, 1 + rs[i]); return `${q}:${((qe - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(28)} | $${e.toFixed(0).padStart(7)} (${cagr.toFixed(0).padStart(3)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2)} | [${qs}] | ${mcRuin(rs)}`);
};
const b5050_2 = r1_2.drs.map((x, i) => 0.5 * x + 0.5 * r3_2.drs[i]);
const bTrio_2 = r1_2.drs.map((x, i) => 0.4 * x + 0.3 * r2_2.drs[i] + 0.3 * r3_2.drs[i]);
const b5050_3 = r1_3.drs.map((x, i) => 0.5 * x + 0.5 * r3_3.drs[i]);
const bTrio_3 = r1_3.drs.map((x, i) => 0.4 * x + 0.3 * r2_3.drs[i] + 0.3 * r3_3.drs[i]);
statsRs('S1 ALONE (2x)', r1_2.drs);
statsRs('S2 ALONE (2x)', r2_2.drs);
statsRs('S3 ALONE (2x)', r3_2.drs);
statsRs('50/50 S1+S3 (2x)', b5050_2);
statsRs('TRIO 40/30/30 (2x)', bTrio_2);
statsRs('50/50 S1+S3 (3x HEAT25)', b5050_3);
statsRs('TRIO 40/30/30 (3x HEAT25)', bTrio_3);
console.log(`  Boot S1(M5) vs S1(M0):        ${bootPair(r1_2.drs, r1m0_2.drs)}`);
console.log(`  Boot 50/50 S1+S3 vs S1:       ${bootPair(b5050_2, r1_2.drs)}`);
console.log(`  Boot TRIO 40/30/30 vs S1:     ${bootPair(bTrio_2, r1_2.drs)}`);
console.log(`  Boot TRIO 40/30/30 vs S2:     ${bootPair(bTrio_2, r2_2.drs)}`);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
