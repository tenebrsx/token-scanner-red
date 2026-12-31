/**
 * PHASE 171 — FINAL TORTURE AUDIT: EX-TOP10-COINS, LIQUIDITY TIERS, PD 5Y BLIND T-STAT,
 *             UPG_TRIO vs UPG_QUAD (WITH REALISTIC 15m/1h COSTS) & FULL 4-QUARTER BREAKDOWN
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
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
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const DAYS_SPAN = Math.round((d1 - d0) / DAY) + 1;
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tStat = (a) => (a.length > 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
};
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runExit(coin, k, fi, ts, ePx, dir, maxH, slFrac, tpFrac, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0) {
      if (l <= sl) { const xp = Math.min(sl, o) * 0.98; return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, slFrac }; }
      if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, slFrac };
    } else {
      if (h >= sl) { const xp = Math.max(sl, o) * 1.02; return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, slFrac }; }
      if (tp > 0 && l <= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, slFrac };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f >= 4 && curR < -5) {
      const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', exitTs: bts, slFrac };
    }
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'TIME', exitTs: bts, slFrac };
  }
  return null;
}
function sim(evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, heatCap = 0, dropSyms = null } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map(), symPnl = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0; const exT = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) {
      const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 100) eq = Math.max(0, eq);
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      symPnl.set(o.sym, (symPnl.get(o.sym) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      exT.push(o); n++; open.delete(o.sym); act.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts); if (eq <= 100 || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    let m = Math.min(eq * slotFrac, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (heatCap > 0) { const h = act.reduce((s, o) => s + o.not * o.ex.slFrac, 0); m = Math.min(m, Math.max(0, (eq * heatCap - h) / (lev * t.ex.slFrac))); }
    if (m < 10) continue;
    const o = { sym: t.sym, ts: t.ts, qtr: t.qtr, qv: t.qv, ex: t.ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const cagr = ((Math.max(1, eq) / 1000) ** (365 / drs.length) - 1) * 100;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.ex.r)) : 0, eq, cagr, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, drs, symPnl, exT };
}

let seed = 171171; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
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
  return `P30=${(d30 / 50).toFixed(1)}% P50=${(d50 / 50).toFixed(1)}% Ruin=${(ruin / 50).toFixed(1)}%`;
}
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }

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

const isS1 = (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isF6 = (x) => x.dOi6 >= 6 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isUNI = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isS3 = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20 && x.btc24 > -3;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 15e6;

const DEFS = [
  ['S1_X2_M5', isS1, 1, 48, 0.20, 0.35, true],
  ['F6_X2_M5', isF6, 1, 48, 0.20, 0.35, true],
  ['UNI_SQZ_X2_M5', isUNI, 1, 48, 0.20, 0.35, true],
  ['UNI_SQZ_X10', isUNI, 1, 24, 0.15, 0, false],
  ['S3_L7_X4', isS3, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false],
  ['PD_QV15_24', isPD, -1, 24, 0.15, 0.25, false],
];
const evs = DEFS.map(() => []);
for (const coin of loaded) {
  const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  const lasts = DEFS.map(() => 0); let fi = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const oi0 = +oi[ts], oi6 = +oi[ts - 6 * HOUR], oi24 = +oi[ts - DAY];
    const p6 = pxByTs.get(ts - 6 * HOUR), p24 = pxByTs.get(ts - DAY), rt0 = +rt[ts] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6 > 0 ? ((oi0 / c) - (oi6 / p6)) / (oi6 / p6) * 100 : NaN;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = flAt(ts), green = c > o, ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    const x = { dOi24, dOi6, rt0, fr, chg24, qv, lW, green, fl: fl_, btc24, atr };
    for (let i = 0; i < DEFS.length; i++) {
      const [, fn, dir, maxH, slV, tpV, useM5] = DEFS[i];
      if (ts - lasts[i] < 24 * HOUR || !fn(x)) continue;
      const ex = runExit(coin, k, fi, ts, ePx, dir, maxH, typeof slV === 'function' ? slV(x) : slV, typeof tpV === 'function' ? tpV(x) : tpV, useM5);
      if (ex) { lasts[i] = ts; evs[i].push({ sym, ts, qtr: qtrOf(ts), qv, ex }); }
    }
  }
}

console.log('=== PART 1: STRICT EX-TOP10-COINS (dropSyms!) & LIQUIDITY-TIER BREAKDOWN ===');
for (let i = 0; i < DEFS.length; i++) {
  const nm = DEFS[i][0], r = sim(evs[i]);
  const top10 = [...r.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const drop = new Set(top10.map((x) => x[0]));
  const rDrop = sim(evs[i], { dropSyms: drop });
  const t1 = r.exT.filter((x) => x.qv < 50e6).map((x) => x.ex.r);
  const t2 = r.exT.filter((x) => x.qv >= 50e6 && x.qv < 200e6).map((x) => x.ex.r);
  const t3 = r.exT.filter((x) => x.qv >= 200e6).map((x) => x.ex.r);
  const uniqCoins = r.symPnl.size;
  console.log(`  ${nm.padEnd(15)} | n=${String(r.n).padStart(3)} (${uniqCoins} coins) WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:+${r.avg.toFixed(2)}% | $2x:${Math.round(r.eq)} SR:${r.sr.toFixed(2)}`);
  console.log(`     EX-TOP10-COINS: n=${rDrop.n} WR:${rDrop.wr.toFixed(1)}% PF:${rDrop.pf.toFixed(2)} $2x:${Math.round(rDrop.eq)} DD:${rDrop.dd.toFixed(1)}% SR:${rDrop.sr.toFixed(2)} | top3=${top10.slice(0, 3).map((x) => `${x[0]}(${x[1].toFixed(0)}%)`).join(',')}`);
  console.log(`     QV tiers: $15-50M=${mean(t1).toFixed(1)}%(${t1.length}) | $50-200M=${mean(t2).toFixed(1)}%(${t2.length}) | $200M+=${mean(t3).toFixed(1)}%(${t3.length})`);
}

console.log('\n=== PART 2: PD 5Y BLIND 2022–2024 T-STATS (VS RANDOM SHORT BASELINE!) ===');
const wDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly');
const pDir = path.join(CACHE, 'frontier_data/all697_perp_1d');
const wFiles = (await fs.readdir(wDir)).filter((f) => f.endsWith('.json'));
const pd1 = [], pd2 = [], pdS1 = [], ctrl1 = [], ctrl2 = [];
for (const f of wFiles) {
  const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const rows = await readJson(path.join(wDir, f)), kl = await readJson(path.join(pDir, `${sym}.json`)), rf = await readJson(path.join(FDIR, `${sym}.json`));
  if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) continue;
  const dm = new Map(kl.map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]])), fl = parseFund(rf);
  for (let i = 1; i < rows.length; i++) {
    const [dStr, , , gLS, oiUsd] = rows[i], [dPrev, , , , oiPrev] = rows[i - 1];
    const tNow = Date.parse(dStr + 'T00:00:00Z'); if (tNow >= Date.UTC(2025, 0, 1)) continue;
    const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
    const p1 = dm.get(new Date(tNow + DAY).toISOString().slice(0, 10)), p2 = dm.get(new Date(tNow + 2 * DAY).toISOString().slice(0, 10));
    if (!(pNow > 0 && pPrev > 0 && p1 > 0 && +oiUsd > 0 && +oiPrev > 0 && +gLS > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100, dOiCnsW = ((+oiUsd / pNow) - (+oiPrev / pPrev)) / (+oiPrev / pPrev) * 100, retPct = (+gLS / (1 + +gLS)) * 100;
    let fS = 0, fC_ = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fS += e.r; fC_++; }
    const fBps = fC_ ? (fS / fC_) * 10000 : 0;
    const s1 = (pNow - p1) / pNow * 100 - 0.40, s2 = p2 > 0 ? (pNow - p2) / pNow * 100 - 0.40 : NaN;
    ctrl1.push(s1); if (Number.isFinite(s2)) ctrl2.push(s2);
    if (chgW <= -5 && dOiCnsW >= 8 && retPct >= 60 && fBps >= 1) {
      pd1.push(s1); if (Number.isFinite(s2)) pd2.push(s2); if (chgW <= -10 && retPct >= 65) pdS1.push(s1);
    }
  }
}
for (const [nm, a, b] of [['PD_1d vs CTRL_1d', pd1, ctrl1], ['PD_2d vs CTRL_2d', pd2, ctrl2], ['PD_STRICT_1d vs CTRL', pdS1, ctrl1]]) {
  const mA = mean(a), mB = mean(b), se = Math.sqrt(std(a) ** 2 / a.length + std(b) ** 2 / b.length);
  console.log(`  ${nm.padEnd(22)} | n=${a.length} avg=${mA >= 0 ? '+' : ''}${mA.toFixed(2)}% (ctrl=${mB.toFixed(2)}%, Δ=+${(mA - mB).toFixed(2)}%) t_zero=${tStat(a).toFixed(2)} t_diff=${((mA - mB) / se).toFixed(2)}`);
}

console.log('\n=== PART 3: UPG_TRIO vs UPG_QUAD (WITH PD_QV15_24!), 4 QUARTERS, MC RUIN & BOOTSTRAP ===');
const blend = (arr, ws) => arr[0].map((_, i) => arr.reduce((s, r, j) => s + r[i] * ws[j], 0));
function showQ(nm, drs) {
  let e = 1000, pk = 1000, dd = 0; const qe = { H2_25: 1, H1_26: 1, Q3_26: 1, Q4_26: 1 };
  for (let i = 0; i < drs.length; i++) { const r = drs[i]; e *= Math.max(0.01, 1 + r); if (e > pk) pk = e; dd = Math.max(dd, (pk - e) / pk * 100); qe[qtrOf(d0 + i * DAY)] *= Math.max(0.01, 1 + r); }
  const cagr = ((e / 1000) ** (365 / drs.length) - 1) * 100, sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  const qs = QTRS.map((q) => `${q}:${((qe[q] - 1) * 100).toFixed(0)}%`).join(' ');
  console.log(`  ${nm.padEnd(36)} | $${String(Math.round(e)).padStart(6)} (${cagr.toFixed(0).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2)} | [${qs}] | ${mcRuin(drs)}`);
  return drs;
}
const c8 = { lev: 2, slotFrac: 0.08, maxTot: 0.64 };
const c15_2 = { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 };
const c15_3 = { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 };
const a = evs.map((e) => sim(e, c8)); // 0=S1, 1=F6, 2=UNI, 3=U10, 4=S3, 5=PD
const b = evs.map((e) => sim(e, c15_2));
const c = evs.map((e) => sim(e, c15_3));
const t8 = showQ('UPG_TRIO 35/30/35 (8% 2x)', blend([a[2].drs, a[3].drs, a[4].drs], [0.35, 0.30, 0.35]));
const q8 = showQ('UPG_QUAD 30/25/30/15 (8% 2x)', blend([a[2].drs, a[3].drs, a[4].drs, a[5].drs], [0.30, 0.25, 0.30, 0.15]));
const q8f = showQ('F6_QUAD 30/25/30/15 (8% 2x)', blend([a[1].drs, a[3].drs, a[4].drs, a[5].drs], [0.30, 0.25, 0.30, 0.15]));
const t15_2 = showQ('UPG_TRIO 35/30/35 (15% 2x H25)', blend([b[2].drs, b[3].drs, b[4].drs], [0.35, 0.30, 0.35]));
const q15_2 = showQ('UPG_QUAD 30/25/30/15 (15% 2x H25)', blend([b[2].drs, b[3].drs, b[4].drs, b[5].drs], [0.30, 0.25, 0.30, 0.15]));
const t15_3 = showQ('UPG_TRIO 35/30/35 (15% 3x H30)', blend([c[2].drs, c[3].drs, c[4].drs], [0.35, 0.30, 0.35]));
const q15_3 = showQ('UPG_QUAD 30/25/30/15 (15% 3x H30)', blend([c[2].drs, c[3].drs, c[4].drs, c[5].drs], [0.30, 0.25, 0.30, 0.15]));
console.log(`  Boot UPG_QUAD vs UPG_TRIO (8% 2x):   ${bootPair(q8, t8)}`);
console.log(`  Boot F6_QUAD vs UPG_TRIO (8% 2x):    ${bootPair(q8f, t8)}`);
console.log(`  Boot UPG_QUAD vs UPG_TRIO (15%3x):   ${bootPair(q15_3, t15_3)}`);
console.log(`  Unique trades UNI+S3+PD = ${evs[2].length + evs[4].length + evs[5].length} raw | exec=${a[2].n + a[4].n + a[5].n} (${((a[2].n + a[4].n + a[5].n) / DAYS_SPAN).toFixed(2)}/d, ~${Math.round((a[2].n + a[4].n + a[5].n) / 1.5)}/yr)`);
console.log(`  ρ(UNI,PD)=${corr(a[2].drs, a[5].drs).toFixed(3)} | ρ(U10,PD)=${corr(a[3].drs, a[5].drs).toFixed(3)} | ρ(S3,PD)=${corr(a[4].drs, a[5].drs).toFixed(3)} | ρ(UNI,S3)=${corr(a[2].drs, a[4].drs).toFixed(3)}`);
