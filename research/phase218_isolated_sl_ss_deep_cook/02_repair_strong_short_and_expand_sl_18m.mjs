/**
 * phase218_02_repair_strong_short_and_expand_sl_18m.mjs — TWO HUGE ISOLATED EXPERIMENTS (18M Real-OI, <80 MB RAM!)
 *
 * 1) CAN STRONG_SHORT ACTUALLY WIN *AS A SHORT* IF WE FIX `belowVwap` / `zScore < 0`?!
 *    Tests 6 structural SHORT repairs (z>=+1.5, z>=+2.0, chochBear+z>=+1.5+grBr>=25, sfpHigh+cvd<=-6,
 *    airPocket+oi>=0+z>=0, shortScore>=80) across BOTH SHORT & INVERTED LONG (8h/24h/48h, LIM+1%, SL12/TP25)!
 * 2) EXPANDS STRONG_LONG from n=50 -> HUNDREDS of real-OI Binance trades (|chg24|>=4%, longScore>=65 / >=70 / >=75)
 *    to verify whether LIM15 / ATR-limit + 48h NO-BE + SL12/TP25 + fr>-2bp holds smoothly at large n!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_DIR = path.join(ROOT, 'research/phase218_isolated_sl_ss_deep_cook');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return { ts: new Float64Array(0), pref: new Float64Array(1), rates: new Float64Array(0) };
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e?.time, r = Array.isArray(e) ? +e[1] : +e?.rate; if (t > 0 && Number.isFinite(r)) mp.set(Math.round(t / M1) * M1, r); }
  const s = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const ts = new Float64Array(s.length), pref = new Float64Array(s.length + 1), rates = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { ts[i] = s[i][0]; rates[i] = s[i][1]; pref[i + 1] = pref[i] + s[i][1]; }
  return { ts, pref, rates };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
const fSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
const fLast = (fp, ts) => { const i = ub(fp.ts, ts) - 1; return { r: i >= 0 ? fp.rates[i] : 0, p: i >= 1 ? fp.rates[i - 1] : (i >= 0 ? fp.rates[i] : 0) }; };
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

// Pass 1: BTCUSDT + Breadth
const btcPx = new Map();
{
  const klArr = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json')); if (Array.isArray(k)) klArr.push(...k); }
  for (const r of agg1h(klArr)) btcPx.set(r[0], r[4]);
}
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const syms = [...sSet].sort();

const brMap = new Map();
for (const sym of syms) {
  const klArr = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) klArr.push(...k); }
  if (klArr.length < 2000) continue;
  const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
  for (let k = 24; k < kl.length; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    let b = brMap.get(ts); if (!b) brMap.set(ts, b = { n: 0, up: 0 });
    b.n++; if ((kl[k][4] - p24) > 0) b.up++;
  }
}
const grAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : 36.5; };

function simH(kl, fp, eIdx, isL, rawSl, t1, t2, sym, qv24, cfg) {
  let sIdx = eIdx, ePx = +kl[sIdx]?.[1]; if (!(ePx > 0)) return null;
  if (cfg.limPb > 0) {
    const tgt = isL ? ePx * (1 - cfg.limPb) : ePx * (1 + cfg.limPb);
    let fi = -1;
    for (let w = 0; w < 4; w++) { const b = kl[sIdx + w]; if (!b) break; if (isL ? +b[3] <= tgt : +b[2] >= tgt) { fi = sIdx + w; break; } }
    if (fi < 0) return null;
    sIdx = fi; ePx = tgt;
  }
  const eTs = +kl[sIdx][0];
  const slD = cfg.fixedSl > 0 ? cfg.fixedSl : rawSl;
  const tp1 = cfg.fixedTp > 0 ? cfg.fixedTp * 0.5 : t1;
  const tp2 = cfg.fixedTp > 0 ? cfg.fixedTp : t2;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1) : ePx * (1 - tp1);
  const tp2Px = isL ? ePx * (1 + tp2) : ePx * (1 - tp2);
  let tp1Hit = false;
  for (let f = 0; f < cfg.maxH; f++) {
    const b = kl[sIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = f === 0 && cfg.limPb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? 0.98 : 1.02);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
      return { sym, t: eTs, exitTs: bt + HOUR, era: eraOf(eTs), qv: qv24, net: Math.max(-100, d + fAcc - cfg.rtFee) };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * tp2 * 100 : tp2 * 100;
      return { sym, t: eTs, exitTs: bt + HOUR, era: eraOf(eTs), qv: qv24, net: d + fAcc - cfg.rtFee };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const bEnd = kl[Math.min(kl.length - 1, sIdx + cfg.maxH - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + HOUR) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
  return { sym, t: eTs, exitTs: +bEnd[0] + HOUR, era: eraOf(eTs), qv: qv24, net: Math.max(-100, d + fEnd - cfg.rtFee) };
}

// Buckets for: (A) Expanded STRONG_LONG (|chg24|>=4%, score >=65 / >=70 / >=75), (B) Repaired STRONG_SHORT (above VWAP!)
const SL_TIERS = ['SL_S65', 'SL_S70', 'SL_S75'];
const SL_EXECS = [
  ['BASE_8H_BE',      { maxH: 8,  useBe: true,  rtFee: 0.40 }],
  ['48H_LIM15(.25)',  { maxH: 48, useBe: false, limPb: 0.015, rtFee: 0.25 }],
  ['48H_SL12TP25',    { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 }],
  ['48H_LIM15_SL12',  { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 }],
  ['48H_LIM15_FR>-2', { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 }],
];
const SS_REPAIRS = ['SS_Z15_CVD', 'SS_Z20_CVD', 'SS_Z15_CHOCH_GR25', 'SS_SFPHI_CVD', 'SS_AIR_OIUP_Z0', 'SS_SCR80_FRPOS'];
const SS_EXECS = [
  ['SHORT_8H_BE',    false, { maxH: 8,  useBe: true,  rtFee: 0.40 }],
  ['SHORT_48H_SL12', false, { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 }],
  ['SHORT_48H_LIM15',false, { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 }],
  ['INV_LONG_48H',   true,  { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 }],
];

const slOut = {}; for (const t of SL_TIERS) { slOut[t] = {}; for (const [e] of SL_EXECS) slOut[t][e] = []; }
const ssOut = {}; for (const r of SS_REPAIRS) { ssOut[r] = {}; for (const [e] of SS_EXECS) ssOut[r][e] = []; }

// Stream 1 coin at a time (<70 MB peak RAM!)
for (const sym of syms) {
  const klArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
    if (Array.isArray(k)) klArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klArr.length < 2000 || Object.keys(oi).length < 500) continue;
  const kl = agg1h(klArr), px = new Map(), qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(kl[k][0], kl[k][4]); qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0); }
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const last = {};
  for (let k = 48; k < kl.length - 55; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const cl = kl[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 4) continue;

    const mTs = ts - HOUR, oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
    const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;
    const whVal = +wh[mTs], rtVal = +rt[mTs];
    const { r: fr, p: pr } = fLast(fp, ts);
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const slc = new Array(49);
    for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bN = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg4,
      oiDivergenceBearish: oiDivBear, topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      retailLongRatioPct: retailPct, spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4 <= -8, btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + HOUR
    });
    const m = ev.metrics, st = m?.structure || {}, atr = m?.volRegime?.atr || cl * 0.015;
    const rawSl = Math.min(0.15, Math.max(atr * 1.1, Math.min(cl - (st.lastHigherLow || cl - atr * 1.6) * 0.998, atr * 2.8)) / cl);
    const sSl = Math.min(0.15, Math.max(atr * 1.1, Math.min(((st.recentSwingHigh || cl + atr * 1.6) * 1.002) - cl, atr * 2.8)) / cl);
    const t1 = (atr * 1.5) / cl, t2 = (atr * 3.2) / cl;
    const frBps = fr * 10000;
    const z = Number(m?.zScore || 0);

    // (A) Expanded STRONG_LONG rule (stateMachine line 300) at score >= 65 / >= 70 / >= 75
    const slStruct = cvd >= 10 && (st.bosBullish || m?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && fr <= 0.00025;
    if (slStruct) {
      for (const [tier, minSc] of [['SL_S65', 65], ['SL_S70', 70], ['SL_S75', 75]]) {
        if (ev.longScore >= minSc && (last[tier] === undefined || ts - last[tier] >= 12 * HOUR)) {
          last[tier] = ts;
          for (const [en, cfg] of SL_EXECS) {
            if (en === '48H_LIM15_FR>-2' && !(frBps > -2)) continue;
            const res = simH(kl, fp, k + 1, true, rawSl, t1, t2, sym, qv24, cfg);
            if (res) slOut[tier][en].push(res);
          }
        }
      }
    }

    // (B) Repaired STRONG_SHORT candidates (above VWAP / exhausted high!)
    const gr = grAt(ts);
    const checks = {
      SS_Z15_CVD: z >= 1.5 && cvd <= -6 && ev.shortScore >= 60,
      SS_Z20_CVD: z >= 2.0 && cvd <= -6,
      SS_Z15_CHOCH_GR25: z >= 1.5 && st.chochBearish && cvd <= -6 && gr >= 25,
      SS_SFPHI_CVD: st.sfpHigh && cvd <= -6,
      SS_AIR_OIUP_Z0: Boolean(m?.volumeProfile?.inAirPocket) && oi0 > 0 && oiChg4 >= 0 && z >= 0 && cvd <= -6,
      SS_SCR80_FRPOS: ev.state?.code === 'STRONG_SHORT' && ev.shortScore >= 80 && fr >= 0,
    };
    for (const [rk, ok] of Object.entries(checks)) {
      if (!ok || (last[rk] !== undefined && ts - last[rk] < 12 * HOUR)) continue;
      last[rk] = ts;
      for (const [en, inv, cfg] of SS_EXECS) {
        const res = simH(kl, fp, k + 1, inv, sSl, t1, t2, sym, qv24, cfg);
        if (res) ssOut[rk][en].push(res);
      }
    }
  }
}

function summ(res) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const cSum = new Map(), days = new Map(), era = { H2_25: [], H1_26: [], H2_26: [] };
  for (const x of res) { cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net); const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++; era[x.era].push(x.net); }
  const da = [...days.values()].map(([s, c]) => s / c);
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const pf = (drop = new Set()) => {
    const ord = res.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0; const open = [];
    for (const tr of ord) { open.sort((a, b) => a.exitTs - b.exitTs); while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); } if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); }
    while (open.length) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
    return { eq: r2(eq), dd: r2(dd) };
  };
  return { n: res.length, coins: cSum.size, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99, avg: r3(mean(res.map((x) => x.net))), t: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null, eq: pf().eq, dd: pf().dd, ex10: pf(new Set(rankedC.slice(0, 10))).eq, eras: [era.H2_25.length ? r2(mean(era.H2_25)) : null, era.H1_26.length ? r2(mean(era.H1_26)) : null, era.H2_26.length ? r2(mean(era.H2_26)) : null] };
}

console.log('=== 1. EXPANDED STRONG_LONG (|chg24|>=4%, real 1h OI, 18M) ===');
for (const tier of SL_TIERS) {
  console.log(`\n  [${tier}]`);
  for (const [en] of SL_EXECS) { const s = summ(slOut[tier][en]); console.log(`    ${en.padEnd(18)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) EX10=$${s.ex10} | ${s.eras?.join('/')}`); }
}
console.log('\n=== 2. REPAIRED STRONG_SHORT (ABOVE VWAP / EXHAUSTED HIGH, 18M real-OI!) ===');
for (const rk of SS_REPAIRS) {
  console.log(`\n  [${rk}]`);
  for (const [en] of SS_EXECS) { const s = summ(ssOut[rk][en]); if (!s.n) { console.log(`    ${en.padEnd(18)} | n=0`); continue; } console.log(`    ${en.padEnd(18)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) EX10=$${s.ex10} | ${s.eras?.join('/')}`); }
}
await fs.writeFile(path.join(OUT_DIR, 'r24_repaired_ss_and_expanded_sl.json'), JSON.stringify({ slOut: Object.fromEntries(SL_TIERS.map((t) => [t, Object.fromEntries(SL_EXECS.map(([e]) => [e, summ(slOut[t][e])]))])), ssOut: Object.fromEntries(SS_REPAIRS.map((r) => [r, Object.fromEntries(SS_EXECS.map(([e]) => [e, summ(ssOut[r][e])]))])) }, null, 2) + '\n');
console.log('Saved r24_repaired_ss_and_expanded_sl.json');
