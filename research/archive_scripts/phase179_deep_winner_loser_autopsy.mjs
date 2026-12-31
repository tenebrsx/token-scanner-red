/**
 * PHASE 179 — DEEP WINNER-VS-LOSER FORENSIC AUTOPSY OF CORE25 + PD_dR<0
 *             ("WHY DID WINNERS WIN, WHY DID LOSERS SLIP, WHAT IS IT MISSING?")
 *
 * ZERO edits to ANY live file or locked gainer!
 * Uses ALL verified fixes: BTCUSDT direct, LAG1 OI, strict fl.t > entryTs, 0.40% RT + 2% SL overshoot.
 * Autopsies EVERY trade in UNI_dR0, S3_fl25, and PD_dR<0 across:
 *   - MAE/MFE & profit give-back (do losers hit +10/+15/+20% BEFORE SL?)
 *   - Hour-by-hour average path (1h, 4h, 8h, 12h, 24h, 36h, 48h, 72h, 96h!)
 *   - Coin repeat-fire (#1 fresh vs #2+ repeat!)
 *   - Funding z-score vs coin's own 14d funding mean (is -10bp an anomaly or normal?)
 *   - BTC 4h/24h/7d regime, UTC hour, weekend vs weekday
 *   - RSI(14), uW rejection wick, chg1h/4h/24h/7d, dOi24 vs dOi6, flPct, qv14dAvg, volRatio
 *   - Exact worst-10 & best-10 trades for ALL 3 legs!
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
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function calcRsi(kl, k, len = 14) {
  let g = 0, l = 0;
  for (let j = k - len + 1; j <= k; j++) { const d = kl[j][4] - kl[j - 1][4]; if (d > 0) g += d; else l -= d; }
  if (g + l === 0) return 50;
  return 100 * g / (g + l);
}

function traceTrade(coin, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0, mfe = 0, mae = 0, mfeBeforeSl = 0, mfeH = 0, maeH = 0;
  const markR = {};
  let res = null;
  for (let f = 0; f < Math.max(maxH, 96); f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const hr = f + 1;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100 + fAcc - 0.40;
    if ([1, 4, 8, 12, 24, 36, 48, 72, 96].includes(hr)) markR[hr] = curR;
    if (!res) {
      const hiR = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100;
      const loR = (dir > 0 ? (l - ePx) : (ePx - h)) / ePx * 100;
      if (hiR > mfe) { mfe = hiR; mfeH = hr; }
      if (loR < mae) { mae = loR; maeH = hr; }
      if (dir > 0 ? l <= sl : h >= sl) {
        const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
        const r = Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40);
        mfeBeforeSl = mfe;
        res = { r, re: 'SL', holdH: hr, mfe, mae, mfeBeforeSl, mfeH, maeH, exitTs: bts + HOUR };
      } else if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
        res = { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', holdH: hr, mfe, mae, mfeBeforeSl: mfe, mfeH, maeH, exitTs: bts + HOUR };
      } else if (useM5 && dir > 0 && hr >= 4 && ((c - ePx) / ePx * 100) < -5) {
        const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
        const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
        const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
        if (frBps >= 2 || dOi4 <= -10) res = { r: Math.max(-100, curR), re: 'M5', holdH: hr, mfe, mae, mfeBeforeSl: mfe, mfeH, maeH, exitTs: bts + HOUR };
      } else if (hr === maxH) {
        while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
        const fEnd = dir > 0 ? -cf * 100 : cf * 100;
        const rEnd = Math.max(-100, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100 + fEnd - 0.40);
        res = { r: rEnd, re: 'TIME', holdH: hr, mfe, mae, mfeBeforeSl: mfe, mfeH, maeH, exitTs: bts + HOUR };
      }
    }
  }
  if (!res) return null;
  res.markR = markR;
  return res;
}

const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (const r of kl) pxByTs.set(r[0], r[4]);
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

const uni = [], s3 = [], pd = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0, lU = 0, lS = 0, lP = 0, cntU = 0, cntS = 0, cntP = 0;
  for (let k = 336; k < n - 100; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    // Coin's own 14d funding z-score
    let fZ = 0;
    if (fi >= 20) {
      const hist = []; for (let j = Math.max(0, fi - 42); j < fi; j++) if (ts - fl[j].t <= 14 * DAY) hist.push(fl[j].r * 10000);
      if (hist.length >= 10 && std(hist) > 0.2) fZ = (fr - mean(hist)) / std(hist);
    }
    const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
    const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
    const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p1 = pxByTs.get(ts - HOUR), p4 = pxByTs.get(ts - 4 * HOUR), p24 = pxByTs.get(ts - DAY), p7d = pxByTs.get(ts - 7 * DAY);
    const rt0 = +rt[mTs] || 0, rt6 = +rt[mTs - 6 * HOUR] || 0, rt24 = +rt[mTs - DAY] || 0, wh0 = +wh[mTs] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
    const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN, dRet6 = rt0 > 0 && rt6 > 0 ? rt0 - rt6 : NaN;
    const chg1 = p1 > 0 ? (c - p1) / p1 * 100 : 0, chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0, chg24 = p24 > 0 ? (c - p24) / p24 * 100 : 0, chg7d = p7d > 0 ? (c - p7d) / p7d * 100 : 0;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24], qv14 = (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13, vr = qv14 > 0 ? qv24 / qv14 : 1;
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), uW = (h - Math.max(o, c)) / Math.max(1e-12, h - l);
    const bodyPct = Math.abs(c - o) / Math.max(1e-12, h - l);
    const bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, b24 = btcM.get(ts - DAY) || 0, b7d = btcM.get(ts - 7 * DAY) || 0;
    const btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0, btc24 = bn && b24 ? (bn - b24) / b24 * 100 : 0, btc7d = bn && b7d ? (bn - b7d) / b7d * 100 : 0;
    const rsi14 = calcRsi(kl, k, 14), fl_ = flAt(ts), green = c > o;
    let hi24 = c; for (let j = k - 23; j <= k; j++) if (kl[j][2] > hi24) hi24 = kl[j][2];
    const distHi24 = hi24 > 0 ? (c - hi24) / hi24 * 100 : 0;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atrPct = Math.max(0.5, (atrS / 14) / c * 100);
    const dt = new Date(ts), dow = dt.getUTCDay(), isWknd = dow === 0 || dow === 6 ? 1 : 0, utcH = dt.getUTCHours();
    const eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    const feat = { dOi24, dOi6, fr, fZ, rt0, dRet24, dRet6, wh0, chg1, chg4, chg24, chg7d, qv14, vr, lW, uW, bodyPct, btc4, btc24, btc7d, rsi14, fl: fl_, distHi24, atrPct, isWknd, utcH, green: green ? 1 : 0 };

    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ts - lU >= 24 * HOUR) {
      const tr = traceTrade(coin, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, true);
      if (tr) { cntU++; lU = ts; uni.push({ sym, ts, tr, feat: { ...feat, repeat: ts - lU < 7 * DAY ? cntU : 1, seqN: cntU } }); }
    }
    if (chg24 <= -20 && lW >= 0.35 && green && fl_ >= 25 && ts - lS >= 24 * HOUR) {
      const tr = traceTrade(coin, k + 1, eBar[0], eBar[1], 1, 48, clamp((atrPct / 100) * 4, 0.10, 0.30), clamp((atrPct / 100) * 8, 0.20, 0.65), false);
      if (tr) { cntS++; lS = ts; s3.push({ sym, ts, tr, feat: { ...feat, seqN: cntS } }); }
    }
    if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && dRet24 < 0 && ts - lP >= 24 * HOUR) {
      const tr = traceTrade(coin, k + 1, eBar[0], eBar[1], -1, 24, 0.15, 0.25, false);
      if (tr) { cntP++; lP = ts; pd.push({ sym, ts, tr, feat: { ...feat, seqN: cntP } }); }
    }
  }
}

function autopsy(name, list) {
  const rs = list.map((x) => x.tr.r);
  const wins = list.filter((x) => x.tr.r > 0), losses = list.filter((x) => x.tr.r <= 0);
  const sls = list.filter((x) => x.tr.re === 'SL'), m5s = list.filter((x) => x.tr.re === 'M5'), times = list.filter((x) => x.tr.re === 'TIME'), tps = list.filter((x) => x.tr.re === 'TP');
  console.log(`\n==================================================================`);
  console.log(`AUTOPSY: ${name} | n=${list.length} | WR=${(wins.length / list.length * 100).toFixed(1)}% | avg=${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% | sum=${rs.reduce((s, x) => s + x, 0).toFixed(0)}%`);
  console.log(`  Exits: TP=${tps.length}(+${mean(tps.map((x) => x.tr.r)).toFixed(1)}%) | TIME=${times.length}(${mean(times.map((x) => x.tr.r)).toFixed(1)}%) | M5=${m5s.length}(${mean(m5s.map((x) => x.tr.r)).toFixed(1)}%) | SL=${sls.length}(${mean(sls.map((x) => x.tr.r)).toFixed(1)}%)`);
  console.log(`  Giveback on LOSERS: med MFE=${median(losses.map((x) => x.tr.mfe)).toFixed(1)}% | hit+10%=${losses.filter((x) => x.tr.mfe >= 10).length}/${losses.length} | hit+15%=${losses.filter((x) => x.tr.mfe >= 15).length}/${losses.length} | hit+20%=${losses.filter((x) => x.tr.mfe >= 20).length}/${losses.length}`);
  console.log(`  SL heat: hit+10% before SL=${sls.filter((x) => x.tr.mfeBeforeSl >= 10).length}/${sls.length} | hit+15%=${sls.filter((x) => x.tr.mfeBeforeSl >= 15).length}/${sls.length}`);
  console.log(`  WIN pain: med MAE=${median(wins.map((x) => x.tr.mae)).toFixed(1)}% | WIN dipped <-10%=${wins.filter((x) => x.tr.mae <= -10).length}/${wins.length} | WIN dipped <-15%=${wins.filter((x) => x.tr.mae <= -15).length}/${wins.length}`);
  // Unconditional forward path (ALL trades, ignoring early exit!)
  const hrs = [1, 4, 8, 12, 24, 36, 48, 72, 96];
  console.log(`  Avg Hold Path (uncond!): ` + hrs.map((h) => `${h}h:${mean(list.map((x) => x.tr.markR[h]).filter(Number.isFinite)).toFixed(1)}%`).join(' '));
  console.log(`  Top 10 Features separating WIN vs LOSS (by |ρ(r)|):`);
  const fKeys = Object.keys(list[0].feat);
  const scored = fKeys.map((k) => {
    const vals = list.map((x) => Number.isFinite(x.feat[k]) ? x.feat[k] : 0);
    const wv = wins.map((x) => Number.isFinite(x.feat[k]) ? x.feat[k] : 0);
    const lv = losses.map((x) => Number.isFinite(x.feat[k]) ? x.feat[k] : 0);
    return { k, rho: corr(vals, rs), wm: mean(wv), lm: mean(lv) };
  }).sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  for (const s of scored.slice(0, 12)) console.log(`    ${s.k.padEnd(10)} ρ=${(s.rho >= 0 ? '+' : '') + s.rho.toFixed(3)} | WIN avg=${s.wm.toFixed(2).padStart(9)} | LOSS avg=${s.lm.toFixed(2).padStart(9)}`);
  // Key structural splits
  const split = (lbl, fn) => {
    const mp = new Map(); for (const x of list) { const b = fn(x); const a = mp.get(b) || []; a.push(x.tr.r); mp.set(b, a); }
    console.log(`  [${lbl}] ` + [...mp.entries()].sort().map(([b, a]) => `${b}: ${a.length}tr WR${(a.filter((v) => v > 0).length / a.length * 100).toFixed(0)}% avg${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(1)}%`).join(' | '));
  };
  split('Weekend', (x) => x.feat.isWknd ? 'Wknd' : 'Wkdy');
  split('UTC', (x) => x.feat.utcH < 8 ? 'Asia' : x.feat.utcH < 16 ? 'EU' : 'US');
  split('BTC24', (x) => x.feat.btc24 < -2 ? '<-2%' : x.feat.btc24 < 2 ? '-2..2%' : '>+2%');
  split('RSI14', (x) => x.feat.rsi14 < 30 ? '<30' : x.feat.rsi14 < 50 ? '30-50' : x.feat.rsi14 < 70 ? '50-70' : '>70');
  split('fZ', (x) => x.feat.fZ < -1.5 ? '<-1.5σ' : x.feat.fZ < 0 ? '-1.5..0' : '>=0σ');
  split('CoinSeq', (x) => x.feat.seqN === 1 ? '1st' : '2nd+');
  split('qv14', (x) => x.feat.qv14 < 15e6 ? '<15M' : x.feat.qv14 < 100e6 ? '15-100M' : '>100M');
  split('fl%', (x) => x.feat.fl < 10 ? '<10%' : x.feat.fl < 25 ? '10-25%' : x.feat.fl < 40 ? '25-40%' : '40%+');
  const byR = [...list].sort((a, b) => a.tr.r - b.tr.r);
  const fmt = (x) => `${new Date(x.ts).toISOString().slice(0, 10)} ${x.sym.padEnd(13)} ${x.tr.r >= 0 ? '+' : ''}${x.tr.r.toFixed(1).padStart(5)}% ${x.tr.re.padEnd(4)} mfe=${x.tr.mfe.toFixed(0).padStart(2)}% mae=${x.tr.mae.toFixed(0).padStart(3)}% rsi=${x.feat.rsi14.toFixed(0)} fZ=${x.feat.fZ.toFixed(1)} btc=${x.feat.btc24.toFixed(1)}% fl=${x.feat.fl.toFixed(0)}% seq=${x.feat.seqN}`;
  console.log('  WORST 6:'); for (const x of byR.slice(0, 6)) console.log('    ' + fmt(x));
  console.log('  BEST 6:'); for (const x of byR.slice(-6).reverse()) console.log('    ' + fmt(x));
}

autopsy('UNI_dR0', uni);
autopsy('S3_fl25', s3);
autopsy('PD_dR<0', pd);
