/**
 * PHASE 168 — HIGH-FREQUENCY TRADE COUNT, UNIVERSE OVERLAP, ρBTC FIX & CAPITAL UTILIZATION
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Realistic 0.40% RT + 2.0% SL overshoot baked into EVERY SINGLE TRADE.
 *
 * Goals:
 *  A) Exact S1/S2/S3 raw & executed trade counts, trades/day, S1∩S2 overlap, avg margin utilization,
 *     and fixed daily ρBTC (from all697_perp_1d/BTCUSDT.json if present, else midnight-floored btcM).
 *  B) Hunt genuinely NEW higher-frequency (1-5/day target) orthogonal setups using non-OHLCV
 *     ΔoiCoins, retail1h, whale1h, funding, Δfund, Δretail, lower-wick, and OI-coin flushes.
 *     Strict gate: 4/4 quarters green, BLIND Q3+Q4 2026 > 0, PF >= 1.35, EX-T10 > $1,000.
 *  C) Capital utilization & heat-cap sweep (8%/12%/15%/20% slots, 2x/3x, 5k MC ruin)
 *     for S1, TRIO, and TRIO + any surviving HF sleeves.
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
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b);
  let n = 0, da = 0, db = 0;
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
  const seen = new Set(), out = [];
  if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function fundAt(fl, ts) {
  // binary search last funding event <= ts
  let lo = 0, hi = fl.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fl[mid].t <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans >= 0 ? fl[ans].r * 10000 : 0;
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
      if (l <= sl) { const xp = Math.min(sl, o) * 0.98; return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, slFrac, holdH: f };
    } else {
      if (h >= sl) { const xp = Math.max(sl, o) * 1.02; return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && l <= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, slFrac, holdH: f };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f >= 4 && curR < -5) {
      const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', exitTs: bts, slFrac, holdH: f };
    }
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'TIME', exitTs: bts, slFrac, holdH: f };
  }
  return null;
}

function sim(evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, heatCap = 0 } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, sumR = 0, ruined = false;
  let totalHoldH = 0, totalMarginFracH = 0;
  const exTrades = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) {
      if (act[i].ex.exitTs <= ts) {
        const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
        eq += pnl;
        if (eq <= 100) { eq = Math.max(0, eq); ruined = true; }
        if (eq > pk) pk = eq;
        dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
        const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
        daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
        if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
        sumR += o.ex.r;
        totalHoldH += o.ex.holdH;
        totalMarginFracH += (o.m / Math.max(10, prev)) * o.ex.holdH;
        exTrades.push({ sym: o.sym, ts: o.ts, r: o.ex.r, qtr: o.qtr, pnlPct: pnl / Math.max(10, prev) });
        n++; open.delete(o.sym); act.splice(i, 1);
      }
    }
  };
  for (const t of list) {
    fl(t.ts);
    if (ruined || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    let m = Math.min(eq * slotFrac, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (heatCap > 0) {
      const curHeat = act.reduce((s, o) => s + o.not * o.ex.slFrac, 0);
      m = Math.min(m, Math.max(0, (eq * heatCap - curHeat) / (lev * t.ex.slFrac)));
    }
    if (m < 10) continue;
    const o = { sym: t.sym, ts: t.ts, qtr: t.qtr, ex: t.ex, m, not: m * lev };
    open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const cagr = ((Math.max(1, eq) / 1000) ** (365 / drs.length) - 1) * 100;
  const avgUtil = totalMarginFracH / (DAYS_SPAN * 24) * 100;
  const qRes = {};
  for (const q of QTRS) { const sub = exTrades.filter((x) => x.qtr === q); qRes[q] = { n: sub.length, avg: sub.length ? mean(sub.map((x) => x.r)) : 0 }; }
  return {
    n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? sumR / n : 0,
    eq, cagr, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0,
    ruined, drs, avgUtil, avgHoldH: n ? totalHoldH / n : 0, qRes, exTrades,
  };
}

function exT10(evs, cfg) {
  const base = sim(evs, cfg);
  const top10 = new Set([...base.exTrades].sort((a, b) => b.r - a.r).slice(0, 10).map((x) => `${x.sym}:${x.ts}`));
  const filt = evs.filter((e) => !top10.has(`${e.sym}:${e.ts}`));
  return sim(filt, cfg);
}

let seed = 168168;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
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

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [];
const syms = [...sSet].sort();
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
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, wh, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}

// Breadth + BTC daily close
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcCoin = loaded.find((x) => x.sym === 'BTCUSDT'), btcM = new Map((btcCoin?.kl || []).map((r) => [r[0], r[4]]));
const btc1dRaw = await readJson(path.join(CACHE, 'frontier_data/all697_perp_1d/BTCUSDT.json'));
const btcDayMap = new Map();
if (Array.isArray(btc1dRaw)) for (const r of btc1dRaw) btcDayMap.set(new Date(+r[0]).toISOString().slice(0, 10), +r[4]);
else if (btcCoin) for (const r of btcCoin.kl) if (new Date(+r[0]).getUTCHours() === 23) btcDayMap.set(new Date(+r[0]).toISOString().slice(0, 10), +r[4]);
const btcDaily = [];
for (let d = d0; d <= d1; d += DAY) {
  const k1 = new Date(d).toISOString().slice(0, 10), k0 = new Date(d - DAY).toISOString().slice(0, 10);
  const p1 = btcDayMap.get(k1), p0 = btcDayMap.get(k0);
  btcDaily.push(p1 > 0 && p0 > 0 ? (p1 - p0) / p0 : 0);
}
const btcValidDays = btcDaily.filter((x) => x !== 0).length;

// Signal specs: [name, fn(ctx), dir, maxH, slFracOrFn, tpFracOrFn, useM5, cdHours]
const SPECS = [
  ['BASE_S1_IGN (cd24)', (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6, 1, 48, 0.20, 0.35, true, 24],
  ['BASE_S2_CNS10 (cd24)', (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  ['BASE_S3_L7_CALM (cd24)', (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20 && x.btc24 > -3, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 24],
  // Cooldown tests on S2
  ['S2_CD12h', (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 12],
  ['S2_CD6h', (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 6],
  // Broader Squeeze Valve Tests
  ['SQZ_B1 (oi5,r<=40,f<=-1)', (x) => x.dOi24 >= 5 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -1 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_B2 (oi8,r<=45,f<=-1.5,c>2)', (x) => x.dOi24 >= 8 && x.rt0 > 0 && x.rt0 <= 45 && x.fr <= -1.5 && x.chg24 > 2 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_B3 (oi5,r<=45,f<=-2,c>2)', (x) => x.dOi24 >= 5 && x.rt0 > 0 && x.rt0 <= 45 && x.fr <= -2 && x.chg24 > 2 && x.qv >= 10e6, 1, 48, 0.20, 0.35, true, 24],
  ['SQZ_FAST6 (oi6h>=6,r<=40,f<=-2)', (x) => x.dOi6 >= 6 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_FAST12 (oi12h>=8,r<=45,f<=-2)', (x) => x.dOi12 >= 8 && x.rt0 > 0 && x.rt0 <= 45 && x.fr <= -2 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_NEG_F5 (f<=-5,r<=45,c>0)', (x) => x.fr <= -5 && x.rt0 > 0 && x.rt0 <= 45 && x.chg24 > 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_NEG_F8 (f<=-8,r<=50,qv>=5M)', (x) => x.fr <= -8 && x.rt0 > 0 && x.rt0 <= 50 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_NEG_F5_NO_RT (f<=-5,c>3)', (x) => x.fr <= -5 && x.chg24 > 3 && x.qv >= 15e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_DRET5 (dRet24<=-5,oi24>=8,f<=0)', (x) => x.dRet24 <= -5 && x.dOi24 >= 8 && x.fr <= 0 && x.chg24 > 2 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_DRET8 (dRet24<=-8,oi24>=5,f<=0)', (x) => x.dRet24 <= -8 && x.dOi24 >= 5 && x.fr <= 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_DFUND3 (dF24<=-3,oi24>=8,r<=50)', (x) => x.dFr24 <= -3 && x.dOi24 >= 8 && x.rt0 > 0 && x.rt0 <= 50 && x.chg24 > 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_OI5_WH1 (oi24>=5,wh<1,f<=-1)', (x) => x.dOi24 >= 5 && x.wh0 > 0 && x.wh0 < 1.0 && x.fr <= -1 && x.chg24 > 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  ['SQZ_NON_OVERLAP (oi24>=10,r<=40,f<=-2,c<=3)', (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 <= 3 && x.qv >= 5e6, 1, 24, 0.15, 0, false, 24],
  // Orthogonal High-Frequency Mean-Reversion / Flush / Momentum
  ['OI_FLUSH6_L (dOi6<=-10,c6<=-5,lw>=.3)', (x) => x.dOi6 <= -10 && x.chg6 <= -5 && x.lW >= 0.30 && x.green && x.qv >= 10e6, 1, 24, 0.15, 0.25, false, 24],
  ['OI_FLUSH6_BTC_L (dOi6<=-12,c6<=-6,btc>-3)', (x) => x.dOi6 <= -12 && x.chg6 <= -6 && x.lW >= 0.30 && x.green && x.btc24 > -3 && x.qv >= 10e6, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 24],
  ['DIP_SQZ_L (c24<=-12,lw>=.3,r<=45|f<=-1)', (x) => x.chg24 <= -12 && x.lW >= 0.30 && x.green && ((x.rt0 > 0 && x.rt0 <= 45) || x.fr <= -1) && x.btc24 > -3 && x.qv >= 10e6, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 24],
  ['MOM_CONT_L (c24:8..25,oi>=5,r<=45,f<=1)', (x) => x.chg24 >= 8 && x.chg24 <= 25 && x.dOi24 >= 5 && x.rt0 > 0 && x.rt0 <= 45 && x.green && x.fr <= 1 && x.qv >= 15e6, 1, 24, 0.15, 0, false, 24],
  ['WHALE_DIV_L (wh/rt>=1.4,oi>=5,c>0,f<=0)', (x) => x.wh0 > 0 && x.rtRatio > 0 && (x.wh0 / x.rtRatio) >= 1.4 && x.dOi24 >= 5 && x.chg24 > 0 && x.fr <= 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 24],
  // Opposite-Side Non-OHLCV Shorts!
  ['WT_BROAD_S24 (r>=60,oi>=8,f>=1,dR>=3)', (x) => x.rt0 >= 60 && x.dOi24 >= 8 && x.fr >= 1 && x.dRet24 >= 3 && x.qv >= 10e6, -1, 24, 0.15, 0, false, 24],
  ['WT_S48 (r>=65,oi>=10,f>=1,dR>=5)', (x) => x.rt0 >= 65 && x.dOi24 >= 10 && x.fr >= 1 && x.dRet24 >= 5 && x.qv >= 5e6, -1, 48, 0.20, 0.30, false, 24],
  ['WT_RED_S24 (r>=65,oi>=5,f>=1,red)', (x) => x.rt0 >= 65 && x.dOi24 >= 5 && x.fr >= 1 && !x.green && x.qv >= 10e6, -1, 24, 0.15, 0, false, 24],
  ['EXHAUST_OI_S (c24>=25,dOi6<=-5,r>=55,red)', (x) => x.chg24 >= 25 && x.dOi6 <= -5 && x.rt0 >= 55 && !x.green && x.qv >= 10e6, -1, 24, 0.15, 0.25, false, 24],
  ['POSF_DUMP_S (c24<=-5,oi>=8,r>=60,f>=1)', (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 10e6, -1, 24, 0.15, 0.25, false, 24],
  ['CROWD_LONG_S (r>=72,f>=2,oi>=5,qv>=10M)', (x) => x.rt0 >= 72 && x.fr >= 2 && x.dOi24 >= 5 && x.qv >= 10e6, -1, 48, 0.15, 0.25, false, 24],
];

const buckets = SPECS.map(() => []);
const lasts = SPECS.map(() => 0);

for (const coin of loaded) {
  const { sym, kl, oi, wh, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  lasts.fill(0);
  let fi = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const fr24 = fundAt(fl, ts - DAY);
    const oi0 = +oi[ts], oi6 = +oi[ts - 6 * HOUR], oi12 = +oi[ts - 12 * HOUR], oi24 = +oi[ts - DAY];
    const p6 = pxByTs.get(ts - 6 * HOUR), p12 = pxByTs.get(ts - 12 * HOUR), p24 = pxByTs.get(ts - DAY);
    const rt0 = +rt[ts] || 0, rt24 = +rt[ts - DAY] || 0, wh0 = +wh[ts] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const dOi12 = oi0 > 0 && oi12 > 0 && p12 > 0 ? ((oi0 / c) - (oi12 / p12)) / (oi12 / p12) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6 > 0 ? ((oi0 / c) - (oi6 / p6)) / (oi6 / p6) * 100 : NaN;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const chg6 = p6 > 0 ? (c - p6) / p6 * 100 : NaN;
    const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
    const rtRatio = rt0 > 0 && rt0 < 100 ? rt0 / (100 - rt0) : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24];
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
    const btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = flAt(ts);
    const green = c > o;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    const ctx = { dOi24, dOi12, dOi6, rt0, dRet24, wh0, rtRatio, fr, dFr24: fr - fr24, chg24, chg6, qv, lW, green, fl: fl_, btc24, atr };

    for (let si = 0; si < SPECS.length; si++) {
      const [, fn, dir, maxH, slV, tpV, useM5, cdH] = SPECS[si];
      if (ts - lasts[si] < cdH * HOUR) continue;
      if (!fn(ctx)) continue;
      const slF = typeof slV === 'function' ? slV(ctx) : slV;
      const tpF = typeof tpV === 'function' ? tpV(ctx) : tpV;
      const ex = runExit(coin, k, fi, ts, ePx, dir, maxH, slF, tpF, useM5);
      if (ex) { lasts[si] = ts; buckets[si].push({ sym, ts, qtr: qtrOf(ts), ex, dir }); }
    }
  }
}

console.log(`Loaded ${loaded.length} coins | Span=${DAYS_SPAN}d (18M) | btcValidDays=${btcValidDays}/${DAYS_SPAN} | (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// PART A: Overlap, trade rates, active utilization, ρBTC fix
const s1E = buckets[0], s2E = buckets[1], s3E = buckets[2];
const s1Keys = new Set(s1E.map((e) => `${e.sym}:${e.ts}`));
const s2Keys = new Set(s2E.map((e) => `${e.sym}:${e.ts}`));
let inter12 = 0; for (const k of s1Keys) if (s2Keys.has(k)) inter12++;
const rS1 = sim(s1E), rS2 = sim(s2E), rS3 = sim(s3E);
console.log('\n=== PART A: EXACT TRADE COUNTS, OVERLAP, UTILIZATION & FIXED ρBTC ===');
console.log(`  S1 raw=${s1E.length} ex=${rS1.n} (${(rS1.n / DAYS_SPAN).toFixed(2)}/d, ${(rS1.n / 18).toFixed(1)}/mo) avgHold=${rS1.avgHoldH.toFixed(1)}h avgMarginUtil=${rS1.avgUtil.toFixed(2)}%`);
console.log(`  S2 raw=${s2E.length} ex=${rS2.n} (${(rS2.n / DAYS_SPAN).toFixed(2)}/d, ${(rS2.n / 18).toFixed(1)}/mo) avgHold=${rS2.avgHoldH.toFixed(1)}h avgMarginUtil=${rS2.avgUtil.toFixed(2)}%`);
console.log(`  S3 raw=${s3E.length} ex=${rS3.n} (${(rS3.n / DAYS_SPAN).toFixed(2)}/d, ${(rS3.n / 18).toFixed(1)}/mo) avgHold=${rS3.avgHoldH.toFixed(1)}h avgMarginUtil=${rS3.avgUtil.toFixed(2)}%`);
console.log(`  S1 ∩ S2 exact timestamp overlap = ${inter12}/${s1E.length} (${(inter12 / Math.max(1, s1E.length) * 100).toFixed(1)}%) → unique (S1∪S2) = ${s1E.length + s2E.length - inter12} raw`);
console.log(`  Fixed ρBTC: ρ(S1,BTC)=${corr(rS1.drs, btcDaily).toFixed(3)} | ρ(S2,BTC)=${corr(rS2.drs, btcDaily).toFixed(3)} | ρ(S3,BTC)=${corr(rS3.drs, btcDaily).toFixed(3)} | ρ(S1,S3)=${corr(rS1.drs, rS3.drs).toFixed(3)}`);

// PART B: Full HF discovery table
console.log('\n=== PART B: HIGH-FREQUENCY & ORTHOGONAL ALPHA SWEEP (2x, 8% slot, 0.40%RT+2%SL) ===');
console.log('Signal                                     |   n  tr/d |  WR%  PF   avg% | $Eq(2x)   DD%   SR  | Q1/Q2/Q3/Q4 avg%          | EX10$/SR      | ρS1  ρS3');
const results = [];
for (let si = 0; si < SPECS.length; si++) {
  const nm = SPECS[si][0];
  const r = sim(buckets[si]);
  const ex = exT10(buckets[si], {});
  const qs = QTRS.map((q) => `${r.qRes[q].avg >= 0 ? '+' : ''}${r.qRes[q].avg.toFixed(1)}(${r.qRes[q].n})`).join(' ');
  const q4Green = QTRS.every((q) => r.qRes[q].n > 0 && r.qRes[q].avg > 0);
  const blindPos = r.qRes.Q3_26.avg > 0 && r.qRes.Q4_26.avg > 0;
  const pass = q4Green && blindPos && r.pf >= 1.35 && ex.eq > 1000 && r.n >= 80;
  const flag = pass ? '★' : (q4Green ? '○' : ' ');
  console.log(`${flag}${nm.padEnd(42)}|${String(r.n).padStart(4)} ${(r.n / DAYS_SPAN).toFixed(2).padStart(5)} | ${r.wr.toFixed(1).padStart(4)} ${r.pf.toFixed(2).padStart(4)} ${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2).padStart(5)} | $${String(Math.round(r.eq)).padStart(6)} ${r.dd.toFixed(1).padStart(5)} ${r.sr.toFixed(2).padStart(5)} | ${qs.padEnd(25)} | $${String(Math.round(ex.eq)).padStart(5)}/${ex.sr.toFixed(2).padStart(5)} | ${corr(r.drs, rS1.drs).toFixed(2).padStart(4)} ${corr(r.drs, rS3.drs).toFixed(2).padStart(4)}`);
  results.push({ nm, si, r, ex, pass, q4Green });
}

// PART C: Capital utilization sweep on S1, S2, S3, and Trio
console.log('\n=== PART C: CAPITAL UTILIZATION & HEAT-CAP SWEEP (18M, $1,000 start, 0.40%RT+2%SL) ===');
const trioDaily = (rs, ws) => rs[0].map((_, i) => rs.reduce((s, r, j) => s + r[i] * ws[j], 0));
function evalDaily(nm, drs) {
  let e = 1000, pk = 1000, dd = 0;
  for (const r of drs) { e *= Math.max(0.01, 1 + r); if (e > pk) pk = e; dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 1000) ** (365 / drs.length) - 1) * 100;
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  console.log(`  ${nm.padEnd(36)} | $${String(Math.round(e)).padStart(7)} (${cagr.toFixed(0).padStart(4)}% CAGR) DD:${dd.toFixed(1).padStart(5)}% SR:${sr.toFixed(2).padStart(4)} | ${mcRuin(drs)}`);
}
for (const [lbl, evs, cfgs] of [
  ['S1', s1E, [
    ['8% slot, 2x (BASE)', { lev: 2, slotFrac: 0.08, maxTot: 0.64 }],
    ['15% slot, 2x, cap 90%', { lev: 2, slotFrac: 0.15, maxTot: 0.90 }],
    ['20% slot, 2x, HCAP 25%', { lev: 2, slotFrac: 0.20, maxTot: 0.90, heatCap: 0.25 }],
    ['20% slot, 2x, HCAP 35%', { lev: 2, slotFrac: 0.20, maxTot: 0.95, heatCap: 0.35 }],
    ['15% slot, 3x, HCAP 30%', { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 }],
    ['20% slot, 3x, HCAP 35%', { lev: 3, slotFrac: 0.20, maxTot: 0.90, heatCap: 0.35 }],
  ]],
  ['S2', s2E, [
    ['8% slot, 2x (BASE)', { lev: 2, slotFrac: 0.08, maxTot: 0.64 }],
    ['15% slot, 2x, HCAP 25%', { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 }],
    ['15% slot, 3x, HCAP 30%', { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 }],
  ]],
  ['S3', s3E, [
    ['8% slot, 2x (BASE)', { lev: 2, slotFrac: 0.08, maxTot: 0.64 }],
    ['15% slot, 2x, HCAP 25%', { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 }],
    ['15% slot, 3x, HCAP 35%', { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.35 }],
  ]],
]) {
  for (const [tag, cfg] of cfgs) {
    const r = sim(evs, cfg);
    console.log(`  ${(lbl + ' ' + tag).padEnd(36)} | $${String(Math.round(r.eq)).padStart(7)} (${r.cagr.toFixed(0).padStart(4)}% CAGR) DD:${r.dd.toFixed(1).padStart(5)}% SR:${r.sr.toFixed(2).padStart(4)} util:${r.avgUtil.toFixed(1)}% | ${mcRuin(r.drs)}`);
  }
}
// Shared single-wallet union (S1 + non-overlap S2 + S3)!!
const unionS123 = [...s1E, ...buckets[17], ...s3E]; // buckets[17] = SQZ_NON_OVERLAP
console.log(`\n  SHARED-WALLET UNION (S1 + S2_non_overlap + S3, raw=${unionS123.length}):`);
for (const [tag, cfg] of [
  ['8% slot, 2x, maxC8, per12h=3', { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 3 }],
  ['12% slot, 2x, HCAP 25%, maxC8', { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4, heatCap: 0.25 }],
  ['15% slot, 2x, HCAP 30%, maxC8', { lev: 2, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.30 }],
  ['15% slot, 3x, HCAP 35%, maxC8', { lev: 3, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.35 }],
]) {
  const r = sim(unionS123, cfg);
  const qs = QTRS.map((q) => `${q}:${r.qRes[q].avg >= 0 ? '+' : ''}${r.qRes[q].avg.toFixed(1)}(${r.qRes[q].n})`).join(' ');
  console.log(`  ${('UNION ' + tag).padEnd(36)} | n=${r.n} (${(r.n / DAYS_SPAN).toFixed(2)}/d) WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${String(Math.round(r.eq)).padStart(7)} (${r.cagr.toFixed(0).padStart(4)}%) DD:${r.dd.toFixed(1).padStart(5)}% SR:${r.sr.toFixed(2)} util:${r.avgUtil.toFixed(1)}% | ${mcRuin(r.drs)}`);
  console.log(`     ${qs}`);
}
// TRIO 40/30/30 with 15% slots / HCAP
const uA = sim(s1E, { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const uB = sim(s2E, { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const uC = sim(s3E, { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
evalDaily('TRIO 40/30/30 (15% slot, 2x, H25)', trioDaily([uA.drs, uB.drs, uC.drs], [0.4, 0.3, 0.3]));
const uA3 = sim(s1E, { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 });
const uB3 = sim(s2E, { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 });
const uC3 = sim(s3E, { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 });
evalDaily('TRIO 40/30/30 (15% slot, 3x, H30)', trioDaily([uA3.drs, uB3.drs, uC3.drs], [0.4, 0.3, 0.3]));
const uA4 = sim(s1E, { lev: 3, slotFrac: 0.20, maxTot: 0.95, heatCap: 0.35 });
const uB4 = sim(s2E, { lev: 3, slotFrac: 0.20, maxTot: 0.95, heatCap: 0.35 });
const uC4 = sim(s3E, { lev: 3, slotFrac: 0.20, maxTot: 0.95, heatCap: 0.35 });
evalDaily('TRIO 40/30/30 (20% slot, 3x, H35)', trioDaily([uA4.drs, uB4.drs, uC4.drs], [0.4, 0.3, 0.3]));

console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
