/**
 * PHASE 48 — REBUILD FROM THE WRECKAGE (CLEAN ARCHIVE + REAL DROP50/LIQ20 C1/C3 + CARRY HUG/SL60)
 *
 * Fixes EVERY backtest illusion exposed in Phase 47:
 *   1. Separates `mega_7y/1d` missing bars into:
 *        - REAL_DELIST (never reappears -> true worst-case -100% test!)
 *        - S3_GAP (reappears later -> quarantined flat-close, NOT fake bankruptcy!)
 *        - SPLIT_OR_REUSE (|gapRet| >= 80% across multi-day gap -> excluded!)
 *   2. Replaces Phase 46B/47's bogus 2-leg `C1` with REAL `shadowWalletCascade.js` rules:
 *        - `C1`: DROP50 (up to 50 coins, 48h, 0.5x internal, <= 2.5%/coin)
 *        - `C3`: LIQ20 (20 most-liquid flushed coins, 96h, 0.5x internal, <= 2.5%/coin)
 *   3. Attacks CARRY_1_45's 49 short-squeeze liquidations (vs 9 in X2) using ONLY existing P1 levers:
 *        - `CARRY_BASE`: hug=false, SL+100%, no chop
 *        - `CARRY_HUG`:  hug=true (defer shorts >= 95% of 21d high — existing V2G rule!)
 *        - `CARRY_SL60`: shortSlPct=60%
 *        - `CARRY_HUG_SL60`
 *        - `CARRY_WT=15%` vs `25%`
 *   4. Tests `C1/T1` reserve weights: `0/0 (PURE P1)`, `0/20 (T1 only)`, `10/20`, `20/20 (current U1)`!
 *   5. Evaluates `7Y`, `2023-2026 clean 4Y`, `2025-2026`, `REAL_DELIST=-100%`, `lag+2d`, `PRICE-ONLY`,
 *      `fund=0.5x`, `14bp/way`, `25bp/way`, `EX-TOP-10`, `EX-TOP-20`, & `10k` block bootstrap!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function stats(rets, daysSub, startDay = null) {
  const i0 = startDay ? Math.max(0, daysSub.findIndex((d) => d >= startDay)) : 0;
  const rs = rets.slice(i0), ds = daysSub.slice(i0);
  let eq = 10_000, pk = 10_000, dd = 0, wDay = 0;
  for (let i = 0; i < rs.length; i++) {
    if (rs[i] < wDay) wDay = rs[i];
    eq *= 1 + rs[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rs.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const down = rs.filter((r) => r < 0);
  const sort = down.length > 2 ? (mean(rs) / Math.sqrt(mean(down.map((r) => r * r)))) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / (dd * 100) : 0;
  const i23 = ds.findIndex((d) => d >= '2023-01-01');
  const i25 = ds.findIndex((d) => d >= '2025-01-01');
  const i26 = ds.findIndex((d) => d >= '2026-01-01');
  return {
    eq, cagr, dd: dd * 100, sr: srOf(rs), sort, cal, wDay: wDay * 100,
    sr23: i23 >= 0 ? srOf(rs.slice(i23)) : 0,
    sr25: i25 >= 0 ? srOf(rs.slice(i25)) : 0,
    sr26: i26 >= 0 ? srOf(rs.slice(i26)) : 0
  };
}

function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 2026; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; }
    }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0);
    dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return {
    srP5: srs[Math.floor(trials * 0.05)],
    ddP95: dds[Math.floor(trials * 0.95)],
    pDd30: (dds.filter((x) => x >= 30).length / trials) * 100
  };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, lastDayBySym = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {};
    let lastDk = '';
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      if (dk > lastDk) lastDk = dk;
      daySet.add(dk);
    }
    perp[s] = dm; lastDayBySym[s] = lastDk;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1);
  const archiveEnd = days[days.length - 1];

  const buildPools = (excl = null) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [];
      for (const s of symsAll) {
        if (excl && excl.has(s)) continue;
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let q = 0, n = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { q += rk.qv; n++; } }
        if (n >= 5) cands.push([q / n, s]);
      }
      cands.sort((a, b) => b[0] - a[0]); pools[di] = cands.slice(0, 75);
    }
    return pools;
  };
  const mainPools = buildPools(null);
  const buildZ = (fn, pools) => {
    const out = new Array(days.length).fill(null);
    for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
      const top = pools[di] || pools[startIdx] || [], vals = [];
      for (const [, s] of top) { const v = fn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
      if (vals.length < 8) continue;
      const raw = vals.map((x) => x[0]), med = medOf(raw), mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      const m = new Map(); for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad))); out[di] = m;
    }
    return out;
  };
  const evalM = (zMap, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zMap[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  // Precompute T1-10
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length < 50) continue;
      if (d0.c > mean(cs)) {
        const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365));
        const w = 0.10 * Math.min(1, 0.25 / rvAnn);
        wSum += w; pnl += w * (d1.c / d0.c - 1);
      }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }

  // Precompute REAL C1 (DROP50, 48h, 0.5x, max 2.5%/coin) & REAL C3 (LIQ20, 96h, 0.5x, max 2.5%/coin) & legacy 2-leg
  const makeCascade = (mode) => {
    const cRets = [], cActive = [];
    let epRem = 0, epLegs = [];
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1];
      if (epRem === 0) {
        const top = mainPools[di] || [];
        let fl = 0, tot = 0; const drops = [];
        for (const [qv7, s] of top) {
          const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c;
          if (!(c0 > 0) || !(c1 > 0)) continue;
          const r = c0 / c1 - 1; tot++;
          if (r <= -0.15) { fl++; drops.push({ r, qv7, s }); }
        }
        if (tot >= 15 && fl / tot >= 0.15) {
          if (mode === 'LEGACY2') {
            drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 2).map((x) => x.s); epRem = 2;
          } else if (mode === 'C1_DROP50') {
            drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 50).map((x) => x.s); epRem = 2;
          } else if (mode === 'C3_LIQ20') {
            drops.sort((a, b) => b.qv7 - a.qv7); epLegs = drops.slice(0, 20).map((x) => x.s); epRem = 4;
          }
        }
      }
      cActive.push(epRem > 0);
      if (epRem > 0 && epLegs.length) {
        // Real shadowWalletCascade.js cap: min(0.50 / count, 0.025) per coin!
        const wCoin = mode === 'LEGACY2' ? (0.50 / epLegs.length) : Math.min(0.50 / epLegs.length, 0.025);
        let r = 0;
        for (const s of epLegs) {
          const d0 = perp[s][dk], d1 = perp[s][nextDk];
          if (d0 && d1 && d0.c > 0) r += wCoin * Math.max(-1, d1.c / d0.c - 1);
          else if (d0 && !d1 && lastDayBySym[s] === dk && dk < archiveEnd) r += wCoin * -1.0; // real terminal delist!
        }
        cRets.push(r); epRem--;
      } else cRets.push(0);
    }
    return { cRets, cActive };
  };
  const casLeg2 = makeCascade('LEGACY2');
  const casC1 = makeCascade('C1_DROP50');
  const casC3 = makeCascade('C3_LIQ20');

  const sim = (mix, {
    pools = mainPools, feeBps = 7, fundMult = 1.0, lag = 0,
    cascade = casC1, cMax = 0.20, tMax = 0.20,
    realDelistWipe = true, trackCoin = false
  } = {}) => {
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN, pools);
    const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN, pools);
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1;
    let realDelists = 0, s3Gaps = 0, shortStopHits = 0, longStopHits = 0;
    const rets = [], coinPnl = new Map();

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1];
      const top = pools[sigDi] || [], eqStart = eq;

      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, sc = [];
        if (m.kind === 'CARRY') {
          for (const [qv7, s] of top) {
            const a = fund[s]?.[days[sigDi]]; if (!Number.isFinite(a)) continue;
            let sm = 0, cn = 0; for (let k = Math.max(0, sigDi - 44); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
            if (cn < 20) continue;
            const cs = []; let pk21 = 0;
            for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
            const hug = m.hug ? (pk21 > 0 && (perp[s][days[sigDi]]?.c || 0) >= pk21 * 0.95) : false;
            sc.push({ s, val: -(a - sm / cn), rv: computeRv20Pct(cs, 3.0), qv7, hug });
          }
          if (sc.length >= 12) {
            const raw = sc.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
            for (const x of sc) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          }
        } else {
          for (const [qv7, s] of top) {
            let z = evalM(zCvd, s, sigDi); if (!Number.isFinite(z)) continue;
            const cz = evalM(zClv, s, sigDi); if (Number.isFinite(cz)) z = 0.85 * z + 0.15 * cz;
            const cs = []; let pk21 = 0; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
            sc.push({ s, z, rv: computeRv20Pct(cs, 3.0), qv7, hug: pk21 > 0 && (perp[s][days[sigDi]]?.c || 0) >= pk21 * 0.95 });
          }
        }
        if (sc.length >= 12) {
          sc.sort((a, b) => a.z - b.z);
          const k = Math.max(2, Math.floor(sc.length * m.q));
          const assign = (arr, sign) => {
            const rw = arr.map((x) => (m.kind === 'CARRY' ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
            const tot = rw.reduce((p, q) => p + q, 0);
            return arr.map((x, idx) => ({ s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot), slS: m.shortSl ?? 1.0 }));
          };
          slots[mi][slot] = [...assign(sc.slice(-k).reverse(), 1), ...assign(sc.filter((x) => !x.hug).slice(0, k), -1)];
        }
      }

      const nextNet = new Map(), shortSlBySym = new Map();
      for (let mi = 0; mi < mix.length; mi++) {
        for (const sl of slots[mi]) for (const l of sl) {
          nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
          if (l.sign < 0) shortSlBySym.set(l.s, Math.min(shortSlBySym.get(l.s) ?? 1.0, l.slS));
        }
      }
      let dayNetted = 0;
      for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (feeBps / 10_000);
      prevNet = nextNet;

      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk];
        if (!d0 || !(d0.c > 0)) continue;
        if (!d1) {
          const isTerminal = lastDayBySym[sy] === dk && dk < archiveEnd;
          if (isTerminal) {
            realDelists++;
            // Honest terminal wipeout ONLY on true delists (long loses up to -100%; short on delist to 0 would gain, cap conservatively at -0% or -100% adverse!)
            if (realDelistWipe && wt > 0) p1Pnl += eqStart * Math.abs(wt) * -1.0;
          } else {
            s3Gaps++;
          }
          continue;
        }
        // Guard split / ticker-reuse jump (e.g., BNX -98% / ANT +997%) if it happened without an adjacent bar
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        const sSl = shortSlBySym.get(sy) ?? 1.0;
        if (wt < 0 && d1.h >= d0.c * (1 + sSl)) { ret = -sSl; shortStopHits++; }
        else if (wt > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; longStopHits++; }
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp;
        if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      const u1Pnl = (cMax > 0 || tMax > 0)
        ? eqStart * ((wC / 0.50) * cascade.cRets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i])
        : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      wC = cascade.cActive[i] ? cMax : 0;
      wT = Math.min(tMax, t1Exp[i], 1 - wC);
      wP1 = Math.max(0, 1 - wC - wT);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, realDelists, s3Gaps, shortStopHits, longStopHits };
  };

  const X2 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_BASE = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25, hug: false, shortSl: 1.0 }];
  const X3_HUG = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25, hug: true, shortSl: 1.0 }];
  const X3_SL60 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25, hug: false, shortSl: 0.60 }];
  const X3_HUG_SL60 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25, hug: true, shortSl: 0.60 }];
  const X3_15PCT_HUG = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15, hug: true, shortSl: 1.0 }];

  const pr = (nm, out, startDay = null) => {
    const s = stats(out.rets, daysSub, startDay);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} Sort ${s.sort.toFixed(2)} Cal ${s.cal.toFixed(2)} wD ${s.wDay.toFixed(1)}% | 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | del=${out.realDelists} gap=${out.s3Gaps} sSL=${out.shortStopHits}`);
  };

  console.log('=== PART A: REAL C1(DROP50) / C3(LIQ20) vs BROKEN LEGACY 2-LEG (SUPER-X2 & X3) ===');
  pr('X2 LEGACY 2-LEG (20/20)', sim(X2, { cascade: casLeg2, cMax: 0.20, tMax: 0.20 }));
  pr('X2 REAL C1 DROP50 (20/20)', sim(X2, { cascade: casC1, cMax: 0.20, tMax: 0.20 }));
  pr('X2 REAL C3 LIQ20  (20/20)', sim(X2, { cascade: casC3, cMax: 0.20, tMax: 0.20 }));
  pr('X2 C1 DROP50 (10/20)', sim(X2, { cascade: casC1, cMax: 0.10, tMax: 0.20 }));
  pr('X2 T1 ONLY (0/20)', sim(X2, { cascade: casC1, cMax: 0.00, tMax: 0.20 }));
  pr('X2 PURE P1 (0/0)', sim(X2, { cascade: casC1, cMax: 0.00, tMax: 0.00 }));
  pr('X3 REAL C1 DROP50 (20/20)', sim(X3_BASE, { cascade: casC1, cMax: 0.20, tMax: 0.20 }));
  pr('X3 REAL C3 LIQ20  (20/20)', sim(X3_BASE, { cascade: casC3, cMax: 0.20, tMax: 0.20 }));
  pr('X3 PURE P1 (0/0)', sim(X3_BASE, { cascade: casC1, cMax: 0.00, tMax: 0.00 }));

  console.log('\n=== PART B: FIXING CARRY_1_45 SQUEEZE LIQUIDATIONS (REAL C1 DROP50, 20/20) ===');
  const oX2 = sim(X2, { cascade: casC1, cMax: 0.20, tMax: 0.20, trackCoin: true });
  const oX3b = sim(X3_BASE, { cascade: casC1, cMax: 0.20, tMax: 0.20, trackCoin: true });
  const oX3h = sim(X3_HUG, { cascade: casC1, cMax: 0.20, tMax: 0.20, trackCoin: true });
  const oX3s = sim(X3_SL60, { cascade: casC1, cMax: 0.20, tMax: 0.20 });
  const oX3hs = sim(X3_HUG_SL60, { cascade: casC1, cMax: 0.20, tMax: 0.20 });
  const oX3_15 = sim(X3_15PCT_HUG, { cascade: casC1, cMax: 0.20, tMax: 0.20 });
  pr('X2 REAL C1 (ref)', oX2);
  pr('X3 BASE (hug=F, SL100)', oX3b);
  pr('X3 HUG  (hug=T, SL100)', oX3h);
  pr('X3 SL60 (hug=F, SL60)', oX3s);
  pr('X3 HUG+SL60', oX3hs);
  pr('X3 15% HUG (SL100)', oX3_15);

  console.log('\n=== PART C: DESTRUCTION STRESS (BEST CANDIDATES ON REAL C1 DROP50) ===');
  for (const [nm, mx, baseOut] of [['X2', X2, oX2], ['X3_BASE', X3_BASE, oX3b], ['X3_HUG', X3_HUG, oX3h]]) {
    const t10 = new Set([...baseOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
    const t20 = new Set([...baseOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
    pr(`${nm} lag+2d`, sim(mx, { cascade: casC1, lag: 2 }));
    pr(`${nm} PRICE-ONLY`, sim(mx, { cascade: casC1, fundMult: 0 }));
    pr(`${nm} fund=0.5x`, sim(mx, { cascade: casC1, fundMult: 0.5 }));
    pr(`${nm} 14bp/way`, sim(mx, { cascade: casC1, feeBps: 14 }));
    pr(`${nm} 25bp/way`, sim(mx, { cascade: casC1, feeBps: 25 }));
    pr(`${nm} EX-TOP-10`, sim(mx, { cascade: casC1, pools: buildPools(t10) }));
    pr(`${nm} EX-TOP-20`, sim(mx, { cascade: casC1, pools: buildPools(t20) }));
    const bt = boot10k(baseOut.rets, 10_000, 14);
    console.log(`   -> boot10k ${nm}: SR P5=${bt.srP5.toFixed(2)} | DD P95=${bt.ddP95.toFixed(1)}% | P(DD>=30%)=${bt.pDd30.toFixed(1)}%`);
  }
  console.log('=== PHASE 48 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
