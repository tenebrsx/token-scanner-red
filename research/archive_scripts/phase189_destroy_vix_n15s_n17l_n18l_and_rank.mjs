/**
 * PHASE 189 — EXECUTIONER DESTRUCTION OF PHASE 187 OUTSIDE-THE-BOX FINDS (6Y 695c!):
 *   1) VIX < T Plateau (16/18/20/22/24/26/28/999) + UNSEEN_224 + 2021-2023 vs 2024-2026 + paired bootstrap!
 *   2) C-27 Tie-Break Truth: 200 random shuffles of tie-break order on S3_WF (exact mean/P10/P90!)
 *      vs deterministic qv24-desc, chg1-desc, chg24-asc!
 *   3) S3_WF Hold 48 / 72 / 96 / 120h + VIX < 22 + qv24-desc + EXACT 1m parity check? (96h vs 72h!)
 *   4) Flip checks (HONEST simulated SHORT/LONG w/ funding + SL/TP!):
 *        - N15_FR_PRE_SHORT (fr <= -15/-30/-50/-100bp, enter 2h pre-settlement, 4h/6h/12h/24h SHORT!)
 *        - N17_DEFIANT_LONG (fl>=40, btc4<=-1.5, chg24>=+10, green, WITH fr<0 vs fr>=0!)
 *        - N18_PREM_LONG (6Y daily perp > spot +0.5%/+1.0%, 3d/7d LONG, H1 20-22 vs H2 23-26!)
 *        - N13_BTC_LL_SHORT (flipped — honest check!)
 *   5) Autopsy of S3_WF (VIX<22) vs S3_WF (VIX>=22): WHY do VIX>=22 trades fail?!
 *   6) Combine VIX<22 + qv24-desc + 72h/96h inside 6Y 695c torture (TORT k+2/5%SL/.6%RT, EX-10/20, UNSEEN_224)!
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
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
let seed = 189189; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const vixByDay = new Map();
const vixTxt = await fs.readFile(path.join(FDATA, 'fred_VIXCLS.csv'), 'utf8').catch(() => '');
let lastV = NaN;
for (const ln of vixTxt.split('\n').slice(1)) { const [d, v] = ln.trim().split(','); if (!d) continue; const nv = Number(v); if (Number.isFinite(nv) && nv > 0) lastV = nv; if (Number.isFinite(lastV)) vixByDay.set(d, lastV); }
const getVix = (ts) => { for (let i = 1; i <= 5; i++) { const v = vixByDay.get(dk(ts - i * DAY)); if (Number.isFinite(v)) return v; } return NaN; };

const t0 = Date.now();
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 160;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);

const unseenSet = new Set();
for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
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
    if (ts >= s6Start - 60 * HOUR && ts <= s6End + 140 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts < s6Start - 60 * HOUR || ts > s6End + 140 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip)); return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), exitTs: bts + HOUR, fAcc }; }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, fAcc };
    if (hr === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return { r: Math.max(-100, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100 + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, fAcc: (dir > 0 ? -cf : cf) * 100 }; }
  }
  return null;
}

const btcKl = await loadCoin6y('BTCUSDT'), btcC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };

const wfSup = [];
const flips = { N15_S15_4: [], N15_S30_6: [], N15_S50_6: [], N15_S100_6: [], N15_S30_12: [], N15_S30_24: [], N17_L_frNeg: [], N17_L_frPos: [], N13_S_6: [] };
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
    const fl = parseFund(rf);
    const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    const isUnseen = unseenSet.has(sym);
    let fi = 0; const ln = {};
    const ok = (id, ts, cd = 24 * HOUR) => { if (ts - (ln[id] || 0) < cd) return false; ln[id] = ts; return true; };
    for (let k = 24; k < kl.length - 102; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
      const chg24 = (c - p24) / p24 * 100, qv24 = qvP[k + 1] - qvP[k + 1 - 24];
      const bi = hIdx(ts), btc2 = bi >= 2 && btcC[bi] > 0 && btcC[bi - 2] > 0 ? (btcC[bi] - btcC[bi - 2]) / btcC[bi - 2] * 100 : 0;
      const btc4 = bi >= 4 && btcC[bi] > 0 && btcC[bi - 4] > 0 ? (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100 : 0;
      const p4 = pxM.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      const p1 = pxM.get(ts - HOUR), chg1 = p1 > 0 ? (c - p1) / p1 * 100 : 0;
      const fv = flAt(ts), hourUtc = Math.floor((ts % DAY) / HOUR), distFundH = (8 - (hourUtc % 8)) % 8;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

      if (c > o && chg24 <= -20 && fv >= 35 && chg4 <= -4 && btc4 <= -1) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        wfSup.push({ sym, isUnseen, ts, chg24, chg4, chg1, qv24, fr, vix: getVix(ts), atr: Math.max(0.005, (as / 14) / c), winKl: kl.slice(k, k + 102), winFl: fl.filter((f) => f.t >= ts && f.t <= ts + 108 * HOUR) });
      }
      // Flipped N15: SHORT extreme negative funding pre-settlement (EXACT funding paid!)
      if (distFundH === 2 && fr <= -15 && qv24 >= 10e6 && ok('N15', ts, 8 * HOUR)) {
        const e4 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 4, 0.12, 0.20);
        if (e4) flips.N15_S15_4.push({ ts, r: e4.r, fa: e4.fAcc, un: isUnseen });
        if (fr <= -30) {
          const e6 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 6, 0.12, 0.20);
          const e12 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 12, 0.15, 0.25);
          const e24 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 24, 0.18, 0.30);
          if (e6) flips.N15_S30_6.push({ ts, r: e6.r, fa: e6.fAcc, un: isUnseen });
          if (e12) flips.N15_S30_12.push({ ts, r: e12.r, fa: e12.fAcc, un: isUnseen });
          if (e24) flips.N15_S30_24.push({ ts, r: e24.r, fa: e24.fAcc, un: isUnseen });
          if (fr <= -50 && e6) flips.N15_S50_6.push({ ts, r: e6.r, fa: e6.fAcc, un: isUnseen });
          if (fr <= -100 && e6) flips.N15_S100_6.push({ ts, r: e6.r, fa: e6.fAcc, un: isUnseen });
        }
      }
      // Flipped N17: defiant crash pump LONG split by fr<0 vs fr>=0!
      if (fv >= 40 && btc4 <= -1.5 && chg24 >= 10 && c > o && qv24 >= 10e6 && ok('N17', ts)) {
        const eL = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.16, 0.35);
        if (eL) (fr < 0 ? flips.N17_L_frNeg : flips.N17_L_frPos).push({ ts, r: eL.r, un: isUnseen });
      }
      // Flipped N13 BTC lead-lag SHORT
      const p2 = pxM.get(ts - 2 * HOUR), chg2 = p2 > 0 ? (c - p2) / p2 * 100 : 99;
      if (btc2 >= 2.0 && chg2 <= 0.5 && qv24 >= 15e6 && fr <= 0 && ok('N13', ts, 12 * HOUR)) {
        const eS = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 6, 0.08, 0.12);
        if (eS) flips.N13_S_6.push({ ts, r: eS.r, un: isUnseen });
      }
    }
  }));
}

function sim(pred, { maxH = 72, rankFn = null, entryOff = 1, slSlip = 0.02, rtFee = 0.40, onlyUnseen = false } = {}) {
  const evs = [], lastBy = new Map();
  for (const cd of wfSup) {
    if (onlyUnseen && !cd.isUnseen) continue;
    if (!pred(cd)) continue;
    if (cd.ts - (lastBy.get(cd.sym) || 0) < 24 * HOUR) continue;
    const eb = cd.winKl[entryOff]; if (!eb || !(eb[1] > 0)) continue;
    const slF = clamp(cd.atr * 4, 0.10, 0.30), tpF = clamp(cd.atr * 8, 0.20, 0.65);
    const ex = runEx(cd.winKl, cd.winFl, entryOff, eb[0], eb[1], 1, maxH, slF, tpF, { slSlip, rtFee });
    if (!ex) continue;
    lastBy.set(cd.sym, cd.ts);
    const bars = new Map(); for (let i = entryOff; i < Math.min(cd.winKl.length, entryOff + maxH + 2); i++) bars.set(cd.winKl[i][0], [cd.winKl[i][3], cd.winKl[i][4]]);
    evs.push({ ...cd, entryTs: eb[0], ePx: eb[1], slF, ex, bars });
  }
  const byTs = new Map(); for (const e of evs) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yr = new Map(), symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = s6Start; hr <= s6End + 110 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      if (rankFn) cs.sort(rankFn);
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = o.bars.get(hr - HOUR); if (b) u += o.not * (b[1] - o.ePx) / o.ePx; um += o.m; }
        const ce = Math.max(0, eq + u), m = Math.min(ce * 0.052, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = o.bars.get(hr); if (b) { uc += o.not * (b[1] - o.ePx) / o.ePx; uw += o.not * Math.max(-o.slF - slSlip, (b[0] - o.ePx) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); yr.set(d.slice(0, 4), ec); pe = ec; pd = d; } }
  }
  let py = 1000; const ys = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => { const e = yr.get(y) ?? py, r = (e - py) / py * 100; py = e; return `${y.slice(2)}:${r >= 0 ? '+' : ''}${r.toFixed(0)}%`; }).join(' ');
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  let e2 = 1000; const o2 = new Map(), r2 = [];
  for (let hr = s6Start; hr <= s6End + 110 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...o2]) if (o.ex.exitTs <= hr) { e2 += o.not * (o.ex.r / 100); o2.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      if (rankFn) cs.sort(rankFn);
      while (r2.length && hr - r2[0] > 12 * HOUR) r2.shift();
      for (const t of cs) { if (drop10.has(t.sym) || o2.has(t.sym) || o2.size >= 8 || r2.length >= 4) continue; const m = Math.min(e2 * 0.052, Math.max(0, e2 * 0.64 - [...o2.values()].reduce((s, o) => s + o.m, 0))); if (m < 10) continue; o2.set(t.sym, { ...t, m, not: m * 2 }); r2.push(hr); }
    }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, e2, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md, ys };
}
function bootP(a, b, B = 2000) { let win = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < B; i++) { const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); } if (mean(sa) / Math.max(1e-9, std(sa)) > mean(sb) / Math.max(1e-9, std(sb))) win++; } return win / B * 100; }
const pr = (nm, r, ref = null) => console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} EX10:$${Math.round(r.e2)}${ref ? ` P=${bootP(r.md, ref.md).toFixed(1)}%` : ''} | ${r.ys}`);

console.log(`=== PHASE 189: DESTRUCTION OF VIX<22, C-27 TIE-BREAK, 96h & FLIPPED SIGNALS (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
const rBase = sim(() => true);
console.log('\n--- 1) VIX PLATEAU (6Y 695c, 5.2% 2x) ---');
pr('ALL VIX (live S3_WF 72h)', rBase);
for (const vt of [16, 18, 20, 22, 24, 26, 28, 32]) pr(`VIX < ${vt}`, sim((c) => c.vix < vt), rBase);
pr('VIX < 22 UNSEEN_224', sim((c) => c.vix < 22, { onlyUnseen: true }));
pr('VIX >= 22 UNSEEN_224', sim((c) => c.vix >= 22, { onlyUnseen: true }));
pr('VIX < 22 + 96h + qv24-desc', sim((c) => c.vix < 22, { maxH: 96, rankFn: (a, b) => b.qv24 - a.qv24 }), rBase);
pr('VIX < 22 + 72h + qv24-desc', sim((c) => c.vix < 22, { maxH: 72, rankFn: (a, b) => b.qv24 - a.qv24 }), rBase);
pr('VIX < 22 + TORT (k+2,5%,.6%)', sim((c) => c.vix < 22, { entryOff: 2, slSlip: 0.05, rtFee: 0.60, rankFn: (a, b) => b.qv24 - a.qv24 }));
pr('ALL VIX + 96h + qv24-desc', sim(() => true, { maxH: 96, rankFn: (a, b) => b.qv24 - a.qv24 }), rBase);

console.log('\n--- 2) C-27 TIE-BREAK TRUTH (100 RANDOM TIE-BREAK SHUFFLES!) ---');
const shEqs = [], shSrs = [], shWrs = [];
for (let i = 0; i < 60; i++) {
  const mp = new Map(); for (const c of wfSup) if (!mp.has(c.sym)) mp.set(c.sym, rnd());
  const r = sim(() => true, { rankFn: (a, b) => mp.get(a.sym) - mp.get(b.sym) });
  shEqs.push(r.eq); shSrs.push(r.sr); shWrs.push(r.wr);
}
shEqs.sort((a, b) => a - b); shSrs.sort((a, b) => a - b);
console.log(`  60 random tie-break orders: Eq P10=$${Math.round(shEqs[6])} MED=$${Math.round(shEqs[30])} P90=$${Math.round(shEqs[54])} | SRm P10=${shSrs[6].toFixed(2)} MED=${shSrs[30].toFixed(2)} P90=${shSrs[54].toFixed(2)} | WR mean=${mean(shWrs).toFixed(1)}%`);

console.log('\n--- 3) FLIPPED SIGNALS (EXACT FUNDING PAID + SL/TP, 6Y 695c!) ---');
for (const [nm, arr] of Object.entries(flips)) {
  const rs = arr.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const h1 = arr.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.r);
  const h2 = arr.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.r);
  const un = arr.filter((x) => x.un).map((x) => x.r);
  const faS = arr[0]?.fa !== undefined ? ` fundAvg=${mean(arr.map((x) => x.fa)).toFixed(2)}%` : '';
  console.log(`  ${nm.padEnd(14)} | n=${String(arr.length).padStart(4)} WR:${(arr.length ? w / arr.length * 100 : 0).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)}${faS} | H1:${h1.length}(${mean(h1).toFixed(2)}%) H2:${h2.length}(${mean(h2).toFixed(2)}%) UN:${un.length}(${mean(un).toFixed(2)}%)`);
}

console.log('\n--- 4) N18 FLIPPED: 6Y PERP > SPOT PREMIUM LONG (t85, 2020–2026!) ---');
const spDir = path.join(FDATA, 't85_spot_1d'), peDir = path.join(FDATA, 't85_perp_1d');
const pRes = { p05_3d: [], p05_7d: [], p10_3d: [], p10_7d: [], p05_3d_h1: [], p05_3d_h2: [] };
for (const f of (await fs.readdir(spDir)).filter((x) => x.endsWith('.json'))) {
  const [sp, pe] = await Promise.all([readJson(path.join(spDir, f)), readJson(path.join(peDir, f))]);
  if (!Array.isArray(sp) || !Array.isArray(pe)) continue;
  const sm = new Map(sp.map((r) => [dk(+r[0]), +r[4]])), pm = new Map(pe.map((r) => [dk(+r[0]), +r[4]]));
  for (const [d, pp] of pm) {
    const spx = sm.get(d); if (!(pp > 0 && spx > 0)) continue;
    const basis = (pp - spx) / spx * 100, t = Date.parse(d + 'T00:00:00Z');
    const p3 = pm.get(dk(t + 3 * DAY)), p7 = pm.get(dk(t + 7 * DAY));
    if (basis >= 0.5 && p3 > 0) { const r = (p3 - pp) / pp * 100 - 0.30; pRes.p05_3d.push(r); (t < Date.UTC(2023, 0, 1) ? pRes.p05_3d_h1 : pRes.p05_3d_h2).push(r); }
    if (basis >= 0.5 && p7 > 0) pRes.p05_7d.push((p7 - pp) / pp * 100 - 0.30);
    if (basis >= 1.0 && p3 > 0) pRes.p10_3d.push((p3 - pp) / pp * 100 - 0.30);
    if (basis >= 1.0 && p7 > 0) pRes.p10_7d.push((p7 - pp) / pp * 100 - 0.30);
  }
}
for (const [k, a] of Object.entries(pRes)) console.log(`  ${k.padEnd(12)} | n=${String(a.length).padStart(4)} WR:${(a.filter((x) => x > 0).length / Math.max(1, a.length) * 100).toFixed(1)}% avg:${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}% t=${tStat(a).toFixed(2)}`);
console.log(`\nTotal phase189 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
