/**
 * PHASE 165 — PHASE 3 PROFIT ENGINE & EXIT REDESIGN (SQZ_IGNITE + L7_BTC_CALM_24!)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Fixes phase164 cooldown-masking (stamps cooldown strictly per exact signal!).
 * Tests 10 exit architectures under REALISTIC 0.40% RT + 2.0% SL overshoot:
 *   X0: Fixed SL15/TP25/24h (baseline)
 *   X1: Fixed SL15/TP40/24h
 *   X2: Fixed SL20/TP35/48h
 *   X3: ATR-scaled SL3/TP6/24h
 *   X4: ATR-scaled SL4/TP8/48h
 *   X5: Partial 50%@+15% / 50%@+35% (24h, NO BE choke)
 *   X6: Partial 50%@+15% / 50% trail -10% off peak (48h)
 *   X7: Thesis-decay exit (close when ret>=50% OR fund>=+2bp OR dOiCns4<=-8%)
 *   X8: Smart runner (extend 24h -> 72h ONLY if fund<=-3bp & ret<=40% & curR>0)
 *   X9: Partial 50%@+18% + Thesis-decay + TP45% (48h)
 *   + 5,000-path paired block bootstrap (B=14d) vs X0!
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
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }

// Unified exact LONG exit simulator (SL ALWAYS checked BEFORE TP, realistic 0.40% RT + 2.0% SL overshoot!)
function simExit(coin, k, fi, ts, ePx, atrPct, cfg) {
  const { kl, oi, rt, fl, pxByTs } = coin;
  const { maxH = 24, slFrac = 0.15, tp1Frac = 0, tp1Size = 0.5, tp2Frac = 0.25, trailPct = 0, thesisDecay = false, smartExtendH = 0, feePct = 0.40, slSlipPct = 2.0, decayRet = 50, decayFundBps = 2, decayOi4 = -8, softLossOnly = false } = cfg;
  const sl = ePx * (1 - slFrac), tp1 = tp1Frac > 0 ? ePx * (1 + tp1Frac) : 0, tp2 = tp2Frac > 0 ? ePx * (1 + tp2Frac) : 0;
  let rem = 1.0, realized = 0, tp1Done = false, peak = ePx, cf = 0, q = fi + 1, endH = maxH;
  for (let f = 1; f <= Math.max(maxH, smartExtendH); f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = -cf * 100; // LONG pays positive funding, collects negative!
    // 1. SL FIRST
    if (l <= sl) {
      const xp = Math.min(sl, o) * (1 - slSlipPct / 100);
      realized += rem * ((xp - ePx) / ePx * 100);
      return { r: Math.max(-100, realized + fAcc - feePct), re: 'SL', exitTs: bts, ageH: f };
    }
    // 2. Partial TP1
    if (tp1 > 0 && !tp1Done && h >= tp1) {
      realized += tp1Size * tp1Frac * 100;
      rem -= tp1Size; tp1Done = true;
    }
    // 3. Final TP2
    if (tp2 > 0 && h >= tp2) {
      realized += rem * tp2Frac * 100;
      return { r: realized + fAcc - feePct, re: 'TP2', exitTs: bts, ageH: f };
    }
    if (h > peak) peak = h;
    const curR = (c - ePx) / ePx * 100;
    // 4. Trail remaining runner after TP1 (close on next bar open / close conservatively!)
    if (trailPct > 0 && tp1Done && c <= peak * (1 - trailPct)) {
      realized += rem * curR;
      return { r: Math.max(-100, realized + fAcc - feePct), re: 'TRAIL', exitTs: bts, ageH: f };
    }
    // 5. Thesis-decay exit (close if retail flipped long OR fund flipped positive OR oiCoins unwinding!)
    if (thesisDecay && f >= 2) {
      const rtN = +rt[bts], oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      const dead = (rtN > 0 && rtN >= decayRet) || frBps >= decayFundBps || dOi4 <= decayOi4;
      if (dead && (!softLossOnly || curR < 0)) {
        realized += rem * curR;
        return { r: Math.max(-100, realized + fAcc - feePct), re: 'DECAY', exitTs: bts, ageH: f };
      }
    }
    // 6. Smart runner extension at maxH!
    if (f === endH) {
      if (smartExtendH > endH && endH < smartExtendH) {
        const rtN = +rt[bts];
        const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
        if (curR > 0 && rtN > 0 && rtN <= 40 && frBps <= -3) { endH = Math.min(smartExtendH, endH + 12); continue; }
      }
      realized += rem * curR;
      return { r: Math.max(-100, realized + fAcc - feePct), re: 'TIME', exitTs: bts, ageH: f };
    }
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
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, wh, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcM = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));

// Extract EXACT non-masked signals!
const sqzCns = [], sqzIgn = [], l7Ev = [];
for (const coin of loaded) {
  const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  let fi = 0, lastCns = 0, lastIgn = 0, lastL7 = 0;
  for (let k = 48; k < n - 74; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const oi0 = +oi[ts], oi24 = +oi[ts - DAY], rt0 = +rt[ts], p24 = pxByTs.get(ts - DAY);
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const frBps = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24];
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const dOiCns24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atrPct = Math.max(0.005, (atrS / 14) / c);
    const meta = { sym, ts, qtr: qtrOf(ts), coin, k, fi, ePx, atrPct, qv24, frBps, rt0, chg24, dOiCns24 };

    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && qv24 >= 5e6 && ts - lastCns >= 24 * HOUR) { lastCns = ts; sqzCns.push(meta); }
    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && chg24 > 3 && qv24 >= 15e6 && ts - lastIgn >= 24 * HOUR) { lastIgn = ts; sqzIgn.push(meta); }
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    if (chg24 <= -20 && lW >= 0.35 && c > o && flAt(ts) >= 20 && btc24 > -3 && ts - lastL7 >= 24 * HOUR) { lastL7 = ts; l7Ev.push(meta); }
  }
}

const EXITS = [
  ['X0. Fixed SL15/TP25/24h (BASE)', () => ({ maxH: 24, slFrac: 0.15, tp2Frac: 0.25 })],
  ['X1. Fixed SL15/TP40/24h', () => ({ maxH: 24, slFrac: 0.15, tp2Frac: 0.40 })],
  ['X2. Fixed SL20/TP35/48h', () => ({ maxH: 48, slFrac: 0.20, tp2Frac: 0.35 })],
  ['X3. ATR 3x/6x/24h (SL8-25%)', (a) => ({ maxH: 24, slFrac: clamp(a * 3, 0.08, 0.25), tp2Frac: clamp(a * 6, 0.16, 0.50) })],
  ['X4. ATR 4x/8x/48h (SL10-30%)', (a) => ({ maxH: 48, slFrac: clamp(a * 4, 0.10, 0.30), tp2Frac: clamp(a * 8, 0.20, 0.65) })],
  ['X5. Part 50@15 / 50@35 (24h)', () => ({ maxH: 24, slFrac: 0.15, tp1Frac: 0.15, tp1Size: 0.5, tp2Frac: 0.35 })],
  ['X6. Part 50@15 / trail10% (48h)', () => ({ maxH: 48, slFrac: 0.15, tp1Frac: 0.15, tp1Size: 0.5, tp2Frac: 0, trailPct: 0.10 })],
  ['X7. Thesis-Decay ANY (48h)', () => ({ maxH: 48, slFrac: 0.20, tp2Frac: 0.40, thesisDecay: true })],
  ['X7L. Thesis-Decay LOSS-ONLY (48h)', () => ({ maxH: 48, slFrac: 0.20, tp2Frac: 0.40, thesisDecay: true, softLossOnly: true })],
  ['X8. Smart Runner 24->72h', () => ({ maxH: 24, slFrac: 0.15, tp2Frac: 0.40, smartExtendH: 72 })],
  ['X9. Part 50@18+Decay+TP45 (48h)', () => ({ maxH: 48, slFrac: 0.18, tp1Frac: 0.18, tp1Size: 0.5, tp2Frac: 0.45, thesisDecay: true })],
  ['X10. NO-TP 24h (SL15 only)', () => ({ maxH: 24, slFrac: 0.15, tp2Frac: 0 })],
];

function sim18(evs, exFn, { lev = 2, dropSyms = null } = {}) {
  const list = evs.filter((t) => !dropSyms || !dropSyms.has(t.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, sumR = 0; const reC = {};
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); sumR += o.ex.r; reC[o.ex.re] = (reC[o.ex.re] || 0) + 1; n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= 3) continue;
    const m = Math.min(eq * 0.08, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const ex = simExit(t.coin, t.k, t.fi, t.ts, t.ePx, t.atrPct, exFn(t.atrPct));
    if (!ex) continue;
    const o = { sym: t.sym, ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = Date.UTC(2025, 6, 1); d <= Date.UTC(2026, 11, 25); d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? sumR / n : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, drs, reC };
}
let seed = 165165; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const boot = (ra, rb) => { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; };

console.log(`Loaded ${loaded.length} coins | sqzCns=${sqzCns.length} sqzIgn=${sqzIgn.length} l7=${l7Ev.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
for (const [title, evs] of [['PART 1: SQZ_CNS10 (dOiCns>=10, ret<=40, f<=-2, 0.40%RT+2%SL!)', sqzCns], ['PART 2: SQZ_IGN (dOiCns>=10, ret<=40, f<=-2, chg>3, Qv>=15M)', sqzIgn], ['PART 3: L7_BTC_CALM_24 (18M, 0.40%RT+2%SL!)', l7Ev]]) {
  console.log(`\n=== ${title} ===`);
  const baseR = sim18(evs, EXITS[0][1]);
  const sp = new Map(); for (const t of evs) { const ex = simExit(t.coin, t.k, t.fi, t.ts, t.ePx, t.atrPct, EXITS[0][1](t.atrPct)); if (ex) sp.set(t.sym, (sp.get(t.sym) || 0) + ex.r); }
  const d10 = new Set([...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  for (const [nm, fn] of EXITS) {
    const r = sim18(evs, fn), rE = sim18(evs, fn, { dropSyms: d10 });
    const bt = nm === EXITS[0][0] ? 'BASE' : boot(r.drs, baseR.drs);
    console.log(`  ${nm.padEnd(33)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${r.eq.toFixed(0).padStart(5)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2)} | EX10:$${rE.eq.toFixed(0).padStart(4)}/SR${rE.sr.toFixed(2)} | ${bt}`);
  }
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
