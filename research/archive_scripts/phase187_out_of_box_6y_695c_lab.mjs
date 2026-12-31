/**
 * PHASE 187 — OUTSIDE-THE-BOX 6Y 695c ALPHA LAB + C-26 M5Y PD FIX!
 *   Part 0: Fix C-26 (phase186 Part 2 mis-indexed rows[i][2] vs rows[i][3]!) —
 *           TRUE 5Y blind 2022–2024 PD_dR<0 by FNG (<45 vs >=45), VIX, and DVOL!
 *   Part 1: S3_WF Outside-the-Box Physics (695c, 2021–2026, incl. 223 unseen):
 *           H1 (fr, excess drop), H2 (DVOL level/spike/IV-RV), H3 (VIX),
 *           H4 (relVol climax, bodyPct, chg7d, btc1/2/4/6/12h, hold 48/72/96/120h),
 *           H5 (distFundH settlement clock!), H7 (tie-break ranker vs alpha order!),
 *           H8 (stables30d), H9 (BTC double-dump exit!)
 *   Part 2: Brand-New Orthogonal 6Y 695c Signals (N13–N18!):
 *           N13 BTC lead-lag long, N14 ETH lead-lag long,
 *           N15 extreme neg-funding pre-settlement LONG (4h/6h),
 *           N17 defiant crash-pump SHORT vs LONG,
 *           N18 6Y spot-perp basis extreme (t85_perp_1d vs t85_spot_1d)!
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const VAULTS = [['token_scanner_2025_h2'], ['token_scanner_2026_h1'], ['token_scanner_90d_oos'], ['token_scanner_90d']];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
const dkLag1 = (ts) => dk(ts - DAY);

// Load macro series (strictly t-1 causal!)
const fngByDay = new Map(((await readJson(path.join(FDATA, 'fng.json'))) || []).map(([t, v]) => [dk(+t), +v]));
const dvolByDay = new Map(((await readJson(path.join(FDATA, 'dvol_BTC.json'))) || []).map((r) => [dk(+r[0]), +r[4]]));
const stblByDay = new Map(((await readJson(path.join(FDATA, 'defillama_stables.json'))) || []).map(([t, v]) => [dk(+t), +v]));
const vixByDay = new Map();
const vixTxt = await fs.readFile(path.join(FDATA, 'fred_VIXCLS.csv'), 'utf8').catch(() => '');
let lastVix = NaN;
for (const ln of vixTxt.split('\n').slice(1)) { const [d, v] = ln.trim().split(','); if (!d) continue; const nv = Number(v); if (Number.isFinite(nv) && nv > 0) lastVix = nv; if (Number.isFinite(lastVix)) vixByDay.set(d, lastVix); }
const getVix = (ts) => { for (let i = 1; i <= 5; i++) { const v = vixByDay.get(dk(ts - i * DAY)); if (Number.isFinite(v)) return v; } return NaN; };
const stblChg30 = (ts) => { const n = stblByDay.get(dkLag1(ts)), p = stblByDay.get(dkLag1(ts - 30 * DAY)); return n > 0 && p > 0 ? (n - p) / p * 100 : NaN; };
const dvolChg = (ts, days) => { const n = dvolByDay.get(dkLag1(ts)), p = dvolByDay.get(dkLag1(ts - days * DAY)); return n > 0 && p > 0 ? (n - p) / p * 100 : NaN; };

const t0 = Date.now();

// ============================================================
// PART 0: FIX C-26 — TRUE 5Y BLIND 2022–2024 PD_dR<0 BY FNG / VIX / DVOL!
// ============================================================
console.log('=== PART 0 (C-26 FIX): TRUE 5Y BLIND 2022–2024 PD_dR<0 BY FNG / VIX / DVOL ===');
const wDir = path.join(FDATA, 'metrics_5y_weekly'), pDir = path.join(FDATA, 'all697_perp_1d');
const pdB = { all: [], fngLo: [], fngHi: [], vixLo: [], vixHi: [], dvolUp: [], dvolDn: [] };
const wFiles = (await fs.readdir(wDir)).filter((x) => x.endsWith('.json'));
for (let i = 0; i < wFiles.length; i += 25) {
  await Promise.all(wFiles.slice(i, i + 25).map(async (f) => {
    const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
    const [rows, kl, rf] = await Promise.all([readJson(path.join(wDir, f)), readJson(path.join(pDir, `${sym}.json`)), readJson(path.join(FDIR, `${sym}.json`))]);
    if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) return;
    const dm = new Map(kl.map((r) => [dk(+r[0]), +r[4]])), fl = parseFund(rf);
    for (let j = 1; j < rows.length; j++) {
      const [dStr, , , gLS, oiUsd] = rows[j], [dPrev, , , gLSP, oiP] = rows[j - 1];
      const tNow = Date.parse(dStr + 'T00:00:00Z'); if (tNow >= Date.UTC(2025, 0, 1)) continue;
      const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
      if (!(pNow > 0 && pPrev > 0 && +oiUsd > 0 && +oiP > 0 && +gLS > 0 && +gLSP > 0)) continue;
      const chgW = (pNow - pPrev) / pPrev * 100, dOiW = ((+oiUsd / pNow) - (+oiP / pPrev)) / (+oiP / pPrev) * 100;
      const rt = (+gLS / (1 + +gLS)) * 100, dRetW = rt - (+gLSP / (1 + +gLSP)) * 100;
      let fS = 0, fC_ = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fS += e.r; fC_++; }
      if (!(chgW <= -5 && dOiW >= 8 && rt >= 60 && dRetW < 0 && (fC_ ? fS / fC_ * 10000 : 0) >= 1)) continue;
      const p2 = dm.get(dk(tNow + 2 * DAY)); if (!(p2 > 0)) continue;
      const sr = (pNow - p2) / pNow * 100 - 0.40;
      pdB.all.push(sr);
      const fg = fngByDay.get(dkLag1(tNow)); if (Number.isFinite(fg)) (fg < 45 ? pdB.fngLo : pdB.fngHi).push(sr);
      const vx = getVix(tNow); if (Number.isFinite(vx)) (vx < 22 ? pdB.vixLo : pdB.vixHi).push(sr);
      const dv = dvolChg(tNow, 7); if (Number.isFinite(dv)) (dv > 0 ? pdB.dvolUp : pdB.dvolDn).push(sr);
    }
  }));
}
for (const [k, a] of Object.entries(pdB)) console.log(`  PD_BLIND_2d_${k.padEnd(7)} | n=${String(a.length).padStart(3)} WR=${(a.filter((x) => x > 0).length / Math.max(1, a.length) * 100).toFixed(1)}% avg=${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}% t=${tStat(a).toFixed(2)}`);

// ============================================================
// PART 1 & 2: 6Y 695c STREAMING LAB (S3_WF + N13/N14/N15/N17)
// ============================================================
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 160;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);

const unseenSet = new Set();
for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', 'ETHUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) {
    const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts >= s6Start - 180 * HOUR && ts <= s6End + 140 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts < s6Start - 180 * HOUR || ts > s6End + 140 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { btcArr = null, btcCut = 0 } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  const bi0 = btcArr ? hIdx(eTs) : -1;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40), exitTs: bts + HOUR };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - 0.40, exitTs: bts + HOUR };
    if (btcCut < 0 && dir > 0 && hr <= 12 && btcArr && bi0 >= 0) {
      const bi = hIdx(bts); if (bi >= 0 && bi < TOTAL_H && btcArr[bi] > 0 && btcArr[bi0] > 0 && (btcArr[bi] - btcArr[bi0]) / btcArr[bi0] * 100 <= btcCut) {
        return { r: Math.max(-100, (c - ePx) / ePx * 100 + fAcc - 0.40), exitTs: bts + HOUR };
      }
    }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100 + (dir > 0 ? -cf : cf) * 100 - 0.40), exitTs: bts + HOUR };
    }
  }
  return null;
}

const btcKl = await loadCoin6y('BTCUSDT'), ethKl = await loadCoin6y('ETHUSDT');
const btcC = new Float32Array(TOTAL_H), ethC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }
for (const r of ethKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) ethC[i] = r[4]; }
// Causal BTC 7d realized vol (annualized %)
const btcRv7 = new Float32Array(TOTAL_H);
for (let j = 168; j < TOTAL_H; j++) {
  const rets = []; for (let m = j - 167; m <= j; m++) if (btcC[m] > 0 && btcC[m - 1] > 0) rets.push(Math.log(btcC[m] / btcC[m - 1]));
  if (rets.length > 100) btcRv7[j] = std(rets) * Math.sqrt(24 * 365) * 100;
}

for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const retB = (arr, j, h) => j >= h && arr[j] > 0 && arr[j - h] > 0 ? (arr[j] - arr[j - h]) / arr[j - h] * 100 : NaN;

const s3Sup = [];
const newS = {
  N13_BTC_LL_6: [], N13_BTC_LL_12: [], N13_BTC_LL_24: [],
  N14_ETH_LL_12: [], N15_FR15_PRE_4: [], N15_FR15_PRE_6: [], N15_FR30_PRE_6: [],
  N17_DEF_SHORT: [], N17_DEF_LONG: [],
};
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
    const fl = parseFund(rf);
    const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    const isUnseen = unseenSet.has(sym);
    let fi = 0; const lastN = {};
    const okN = (id, ts, cd = 24 * HOUR) => { if (ts - (lastN[id] || 0) < cd) return false; lastN[id] = ts; return true; };
    for (let k = 24; k < kl.length - 125; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
      const chg24 = (c - p24) / p24 * 100, qv24 = qvP[k + 1] - qvP[k + 1 - 24];
      const bi = hIdx(ts), btc1 = retB(btcC, bi, 1), btc2 = retB(btcC, bi, 2), btc4 = retB(btcC, bi, 4), btc6 = retB(btcC, bi, 6), btc12 = retB(btcC, bi, 12), btc24 = retB(btcC, bi, 24);
      const eth4 = retB(ethC, bi, 4), fv = flAt(ts);
      const hourUtc = Math.floor((ts % DAY) / HOUR), distFundH = (8 - (hourUtc % 8)) % 8;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

      // S3_WF superset (fl>=35, chg24<=-20, green, btc2<=-0.5 or btc4<=-0.5 or btc6<=-1)
      if (c > o && chg24 <= -20 && fv >= 35 && (btc4 <= -0.5 || btc6 <= -1 || btc2 <= -0.5)) {
        const p4 = pxM.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
        const p1 = pxM.get(ts - HOUR), chg1 = p1 > 0 ? (c - p1) / p1 * 100 : 0;
        const p7 = pxM.get(ts - 7 * DAY), chg7 = p7 > 0 ? (c - p7) / p7 * 100 : NaN;
        const avgQv1 = qv24 / 24, relVol1 = avgQv1 > 0 ? kl[k][5] / avgQv1 : 1;
        let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (atrS / 14) / c);
        s3Sup.push({
          sym, isUnseen, ts, fv, fr, chg24, chg4, chg1, chg7, excess24: chg24 - (btc24 || 0),
          bodyPct: (c - o) / o * 100, relVol1, qv24, distFundH,
          btc1, btc2, btc4, btc6, btc12, btc24,
          dvol: dvolByDay.get(dkLag1(ts)) ?? NaN, dvol1: dvolChg(ts, 1), dvol3: dvolChg(ts, 3), ivMinusRv: (dvolByDay.get(dkLag1(ts)) ?? NaN) - (btcRv7[bi] || NaN),
          vix: getVix(ts), stbl30: stblChg30(ts), atr,
          winKl: kl.slice(k, k + 125), winFl: fl.filter((f) => f.t >= ts && f.t <= ts + 130 * HOUR),
        });
      }

      // N13 BTC lead-lag long
      const p2 = pxM.get(ts - 2 * HOUR), chg2 = p2 > 0 ? (c - p2) / p2 * 100 : 99;
      if (btc2 >= 2.0 && chg2 <= 0.5 && qv24 >= 15e6 && fr <= 0 && okN('N13', ts, 12 * HOUR)) {
        const e6 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 6, 0.06, 0.12);
        const e12 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 12, 0.08, 0.16);
        const e24 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 24, 0.10, 0.20);
        if (e6 && e12 && e24) { newS.N13_BTC_LL_6.push({ ts, r: e6.r, un: isUnseen }); newS.N13_BTC_LL_12.push({ ts, r: e12.r, un: isUnseen }); newS.N13_BTC_LL_24.push({ ts, r: e24.r, un: isUnseen }); }
      }
      // N14 ETH lead-lag long
      const p4 = pxM.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 99;
      if (sym !== 'ETHUSDT' && eth4 >= 3.0 && chg4 <= 0.5 && qv24 >= 15e6 && fr <= -1 && okN('N14', ts, 12 * HOUR)) {
        const e12 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 12, 0.08, 0.16);
        if (e12) newS.N14_ETH_LL_12.push({ ts, r: e12.r, un: isUnseen });
      }
      // N15 Extreme negative funding PRE-settlement LONG (enter 2h before 00/08/16Z!)
      if (distFundH === 2 && fr <= -15 && qv24 >= 10e6 && okN('N15', ts, 8 * HOUR)) {
        const e4 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 4, 0.08, 0.15);
        const e6 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 6, 0.08, 0.15);
        if (e4 && e6) {
          newS.N15_FR15_PRE_4.push({ ts, r: e4.r, un: isUnseen });
          newS.N15_FR15_PRE_6.push({ ts, r: e6.r, un: isUnseen });
          if (fr <= -30) newS.N15_FR30_PRE_6.push({ ts, r: e6.r, un: isUnseen });
        }
      }
      // N17 Defiant outlier pumping +10% during systemic BTC crash!
      if (fv >= 40 && btc4 <= -1.5 && chg24 >= 10 && c > o && qv24 >= 10e6 && okN('N17', ts)) {
        const eS = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.16, 0.35);
        const eL = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.16, 0.35);
        if (eS && eL) { newS.N17_DEF_SHORT.push({ ts, r: eS.r, un: isUnseen }); newS.N17_DEF_LONG.push({ ts, r: eL.r, un: isUnseen }); }
      }
    }
  }));
}
console.log(`\nLoaded ${s3Sup.length} S3_WF superset candles (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

function simWF(pred, { maxH = 72, rankFn = null, btcCut = 0, stblMult = 1 } = {}) {
  const evs = [], lastBy = new Map();
  for (const cd of s3Sup) {
    if (!pred(cd)) continue;
    if (cd.ts - (lastBy.get(cd.sym) || 0) < 24 * HOUR) continue;
    const eb = cd.winKl[1]; if (!eb || !(eb[1] > 0)) continue;
    const slF = clamp(cd.atr * 4, 0.10, 0.30), tpF = clamp(cd.atr * 8, 0.20, 0.65);
    const ex = runEx(cd.winKl, cd.winFl, 1, eb[0], eb[1], 1, maxH, slF, tpF, { btcArr: btcC, btcCut });
    if (!ex) continue;
    lastBy.set(cd.sym, cd.ts);
    const bars = new Map(); for (let i = 1; i < Math.min(cd.winKl.length, maxH + 2); i++) bars.set(cd.winKl[i][0], [cd.winKl[i][3], cd.winKl[i][4]]);
    evs.push({ ...cd, entryTs: eb[0], ePx: eb[1], slF, ex, bars });
  }
  const byTs = new Map(); for (const e of evs) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yr = new Map(), symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = s6Start; hr <= s6End + 125 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      if (rankFn) cs.sort(rankFn);
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = o.bars.get(hr - HOUR); if (b) u += o.not * (b[1] - o.ePx) / o.ePx; um += o.m; }
        const sm = stblMult < 1 && t.stbl30 < 0 ? stblMult : 1;
        const ce = Math.max(0, eq + u), m = Math.min(ce * 0.052 * sm, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = o.bars.get(hr); if (b) { uc += o.not * (b[1] - o.ePx) / o.ePx; uw += o.not * Math.max(-o.slF - 0.02, (b[0] - o.ePx) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); yr.set(d.slice(0, 4), ec); pe = ec; pd = d; } }
  }
  let py = 1000; const ys = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => { const e = yr.get(y) ?? py, r = (e - py) / py * 100; py = e; return `${y.slice(2)}:${r >= 0 ? '+' : ''}${r.toFixed(0)}%`; }).join(' ');
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  let e2 = 1000; const o2 = new Map(), r2 = [];
  for (let hr = s6Start; hr <= s6End + 125 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...o2]) if (o.ex.exitTs <= hr) { e2 += o.not * (o.ex.r / 100); o2.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      while (r2.length && hr - r2[0] > 12 * HOUR) r2.shift();
      for (const t of cs) { if (drop10.has(t.sym) || o2.has(t.sym) || o2.size >= 8 || r2.length >= 4) continue; const m = Math.min(e2 * 0.052, Math.max(0, e2 * 0.64 - [...o2.values()].reduce((s, o) => s + o.m, 0))); if (m < 10) continue; o2.set(t.sym, { ...t, m, not: m * 2 }); r2.push(hr); }
    }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, e2, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, ys };
}
const wf = (c) => c.chg4 <= -4 && c.btc4 <= -1;
const pr = (nm, r) => console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} EX10:$${Math.round(r.e2)} | ${r.ys}`);

console.log('\n--- PART 1: S3_WF OUTSIDE-THE-BOX HYPOTHESES (6Y 695c, 5.2% 2x!) ---');
pr('BASE S3_WF (alpha order,72h)', simWF(wf));
// H1
pr('H1 fr < 0 (panic shorts)', simWF((c) => wf(c) && c.fr < 0));
pr('H1 fr >= 0 (long liqs)', simWF((c) => wf(c) && c.fr >= 0));
pr('H1 excess24 <= -18%', simWF((c) => wf(c) && c.excess24 <= -18));
// H2 DVOL
pr('H2 dvolChg1d > 0%', simWF((c) => wf(c) && c.dvol1 > 0));
pr('H2 dvolChg3d > 5%', simWF((c) => wf(c) && c.dvol3 > 5));
pr('H2 IV > RV (ivMinusRv > 0)', simWF((c) => wf(c) && c.ivMinusRv > 0));
pr('H2 IV <= RV (ivMinusRv <= 0)', simWF((c) => wf(c) && c.ivMinusRv <= 0));
// H3 VIX
pr('H3 VIX < 22 (crypto-native)', simWF((c) => wf(c) && c.vix < 22));
pr('H3 VIX >= 22 (macro riskoff)', simWF((c) => wf(c) && c.vix >= 22));
// H4 climax / body / btc window / hold
pr('H4 relVol1h >= 2x', simWF((c) => wf(c) && c.relVol1 >= 2));
pr('H4 relVol1h >= 3x', simWF((c) => wf(c) && c.relVol1 >= 3));
pr('H4 bodyPct >= 2%', simWF((c) => wf(c) && c.bodyPct >= 2));
pr('H4 bodyPct >= 4%', simWF((c) => wf(c) && c.bodyPct >= 4));
pr('H4 chg7d <= -25%', simWF((c) => wf(c) && c.chg7 <= -25));
pr('H4 btc2h <= -1% (replace btc4)', simWF((c) => c.chg4 <= -4 && c.btc2 <= -1));
pr('H4 btc6h <= -1.5% (repl btc4)', simWF((c) => c.chg4 <= -4 && c.btc6 <= -1.5));
pr('H4 hold 48h', simWF(wf, { maxH: 48 }));
pr('H4 hold 96h', simWF(wf, { maxH: 96 }));
pr('H4 hold 120h', simWF(wf, { maxH: 120 }));
// H5 settlement clock
pr('H5 distFundH <= 3h (pre)', simWF((c) => wf(c) && c.distFundH <= 3));
pr('H5 distFundH >= 4h (post)', simWF((c) => wf(c) && c.distFundH >= 4));
// H7 TIE-BREAKER RANKER (vs alphabetical!)
console.log('  --- H7 TIE-BREAK RANKERS ---');
pr('H7 rank: Z->A (sanity)', simWF(wf, { rankFn: (a, b) => b.sym.localeCompare(a.sym) }));
pr('H7 rank: deepest chg24', simWF(wf, { rankFn: (a, b) => a.chg24 - b.chg24 }));
pr('H7 rank: deepest chg4', simWF(wf, { rankFn: (a, b) => a.chg4 - b.chg4 }));
pr('H7 rank: strongest chg1', simWF(wf, { rankFn: (a, b) => b.chg1 - a.chg1 }));
pr('H7 rank: highest relVol1', simWF(wf, { rankFn: (a, b) => b.relVol1 - a.relVol1 }));
pr('H7 rank: highest qv24 (liq)', simWF(wf, { rankFn: (a, b) => b.qv24 - a.qv24 }));
pr('H7 rank: most neg fr', simWF(wf, { rankFn: (a, b) => a.fr - b.fr }));
// H8/H9
pr('H8 stables30<0 => 0.75x', simWF(wf, { stblMult: 0.75 }));
pr('H9 btcCut -4% within 12h', simWF(wf, { btcCut: -4 }));

console.log('\n--- PART 2: NEW ORTHOGONAL 6Y 695c SIGNALS (H1 21-23 / H2 24-26 / UNSEEN!) ---');
for (const [nm, arr] of Object.entries(newS)) {
  const rs = arr.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const h1 = arr.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.r);
  const h2 = arr.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.r);
  const un = arr.filter((x) => x.un).map((x) => x.r);
  console.log(`  ${nm.padEnd(16)} | n=${String(arr.length).padStart(4)} WR:${(arr.length ? w / arr.length * 100 : 0).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | H1:${h1.length}(${mean(h1).toFixed(2)}%) H2:${h2.length}(${mean(h2).toFixed(2)}%) UN:${un.length}(${mean(un).toFixed(2)}%)`);
}

// N18: 6Y Spot-Perp Basis Extreme (t85_perp_1d vs t85_spot_1d)
console.log('\n--- PART 3: N18 6Y SPOT-PERP BASIS EXTREME (t85_perp_1d vs t85_spot_1d) ---');
const spDir = path.join(FDATA, 't85_spot_1d'), peDir = path.join(FDATA, 't85_perp_1d');
const bRes = { disc05_3d: [], disc10_3d: [], prem05_3d: [], prem10_3d: [], disc05_7d: [] };
for (const f of (await fs.readdir(spDir)).filter((x) => x.endsWith('.json'))) {
  const [sp, pe] = await Promise.all([readJson(path.join(spDir, f)), readJson(path.join(peDir, f))]);
  if (!Array.isArray(sp) || !Array.isArray(pe)) continue;
  const sm = new Map(sp.map((r) => [dk(+r[0]), +r[4]])), pm = new Map(pe.map((r) => [dk(+r[0]), +r[4]]));
  for (const [d, pp] of pm) {
    const spx = sm.get(d); if (!(pp > 0 && spx > 0)) continue;
    const basis = (pp - spx) / spx * 100;
    const t = Date.parse(d + 'T00:00:00Z');
    const p3 = pm.get(dk(t + 3 * DAY)), p7 = pm.get(dk(t + 7 * DAY));
    if (basis <= -0.5 && p3 > 0) bRes.disc05_3d.push((p3 - pp) / pp * 100 - 0.30);
    if (basis <= -1.0 && p3 > 0) bRes.disc10_3d.push((p3 - pp) / pp * 100 - 0.30);
    if (basis >= 0.5 && p3 > 0) bRes.prem05_3d.push((pp - p3) / pp * 100 - 0.30);
    if (basis >= 1.0 && p3 > 0) bRes.prem10_3d.push((pp - p3) / pp * 100 - 0.30);
    if (basis <= -0.5 && p7 > 0) bRes.disc05_7d.push((p7 - pp) / pp * 100 - 0.30);
  }
}
for (const [k, a] of Object.entries(bRes)) console.log(`  ${k.padEnd(14)} | n=${String(a.length).padStart(4)} WR:${(a.filter((x) => x > 0).length / Math.max(1, a.length) * 100).toFixed(1)}% avg:${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}% t=${tStat(a).toFixed(2)}`);
console.log(`\nTotal phase187 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
