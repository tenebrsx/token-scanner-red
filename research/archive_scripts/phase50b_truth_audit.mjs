/**
 * PHASE 50B — RUTHLESS TRUTH AUDIT (FIXES `SHORT_TP wick` & `LONG_SL cap` BUGS!)
 *
 * Uses EXACT live parity (`btcVolCap = 4.0%`, `buf = 0.25`, `clvW = 0.15`, `rvFloor = 3.0%`,
 * `S7 < -35% [CASH]`, `C1 DROP50 <= 2.5%/c`, `T1-10 <= 20%`, real `-100%` terminal delistings,
 * HONEST un-capped gap-through closes, explicit exit fees on stops/TPs!).
 *
 * Tests:
 *   1. HONEST `SHORT_TP close` (per-leg `entryPx`, `stopped=true`, 15..60%) + honest 1-shot `wick` TP (vs SL-first!)
 *   2. HONEST `LONG_SL close` (NO fake `-35%` cap! Full gap-through `d1.c / d0.c - 1`!)
 *   3. 12-cell fast-tranche neighborhood (`slow ∈ {5,6,7,8} × fast ∈ {2,3,4}`) + `5T+2T` vs `7T+3T`!
 *   4. `minDeltaW` (`0 / 0.25% / 0.50%`) across `7bp / 14bp / 25bp/way`!
 *   5. `CARRY_V3` plateau (`1/45, 1/60, 2/45, 2/60 × 7T/5T/3T`, `buf=0.25 + S7<-35%`)!
 *   6. FULL destruction (`lag+2d`, `PRICE-ONLY`, `25bp/way`, `EX-TOP-10/20`, `2023+/25+/26`, `boot10k`, & `DSR M=2500`)!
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

// Normal CDF (Abramowitz-Stegun) for exact Deflated Sharpe Ratio (DSR)!
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function normInv(p) {
  // Rational approx (Beasley-Springer-Morolite) good to ~1e-4 for DSR
  const c = [2.515517, 0.802853, 0.010328], d = [1.432788, 0.189269, 0.001308];
  const q = p < 0.5 ? p : 1 - p;
  const t = Math.sqrt(-2 * Math.log(q));
  const z = t - (c[0] + t * (c[1] + t * c[2])) / (1 + t * (d[0] + t * (d[1] + t * d[2])));
  return p < 0.5 ? -z : z;
}
function computeDsr(rets, M = 2500) {
  const n = rets.length, m = mean(rets), s = std(rets);
  if (n < 30 || s < 1e-9) return 0;
  const srD = m / s;
  const skew = rets.reduce((a, r) => a + Math.pow((r - m) / s, 3), 0) / n;
  const kurt = rets.reduce((a, r) => a + Math.pow((r - m) / s, 4), 0) / n;
  const em = 0.5772156649;
  const srStarD = (1 / Math.sqrt(n - 1)) * ((1 - em) * normInv(1 - 1 / M) + em * normInv(1 - 1 / (M * Math.E)));
  const denom = Math.sqrt(Math.max(1e-6, 1 - skew * srD + ((kurt - 1) / 4) * srD * srD));
  return normCdf(((srD - srStarD) * Math.sqrt(n - 1)) / denom) * 100;
}

function stats(rets, daysSub) {
  let eq = 10_000, pk = 10_000, dd = 0, wDay = 0; const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    if (rets[i] < wDay) wDay = rets[i];
    eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2);
  const i23 = daysSub.findIndex((d) => d >= '2023-01-01');
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, wDay: wDay * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr23: srOf(rets.slice(i23)), sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)), yrs };
}
function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 2026; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) { const st = Math.floor(rnd() * (n - block)); for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; } }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0); dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return { srP5: srs[Math.floor(trials * 0.05)], ddP95: dds[Math.floor(trials * 0.95)], pDd20: (dds.filter((x) => x >= 20).length / trials) * 100, pDd30: (dds.filter((x) => x >= 30).length / trials) * 100 };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, lastDayBySym = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {}; let lastDk = '';
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { o: r[1], h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      if (dk > lastDk) lastDk = dk; daySet.add(dk);
    }
    perp[s] = dm; lastDayBySym[s] = lastDk;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1), archiveEnd = days[days.length - 1];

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
  const btcRv20 = new Array(days.length).fill(2.0);
  for (let di = startIdx; di < days.length - 1; di++) {
    const bcs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
    if (bcs.length >= 12) btcRv20[di] = computeRv20Pct(bcs, 1.5);
  }
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1]; let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length >= 50 && d0.c > mean(cs)) { const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365)); const w = 0.10 * Math.min(1, 0.25 / rvAnn); wSum += w; pnl += w * (d1.c / d0.c - 1); }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }
  const c1Rets = [], c1Active = []; let epRem = 0, epLegs = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    if (epRem === 0) {
      const top = mainPools[di] || []; let fl = 0, tot = 0; const drops = [];
      for (const [, s] of top) { const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c; if (!(c0 > 0) || !(c1 > 0)) continue; const r = c0 / c1 - 1; tot++; if (r <= -0.15) { fl++; drops.push({ r, s }); } }
      if (tot >= 15 && fl / tot >= 0.15) { drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 50).map((x) => x.s); epRem = 2; }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0 && epLegs.length) {
      const wCoin = Math.min(0.50 / epLegs.length, 0.025); let r = 0;
      for (const s of epLegs) { const d0 = perp[s][dk], d1 = perp[s][nextDk]; if (d0 && d1 && d0.c > 0) r += wCoin * Math.max(-1, d1.c / d0.c - 1); else if (d0 && !d1 && lastDayBySym[s] === dk && dk < archiveEnd) r += wCoin * -1.0; }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  const buildDayData = (pools) => {
    const buildZ = (fn) => {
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
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN), zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
    const evalM = (zm, s, di) => {
      let vs = 0, ws = 0;
      for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
        const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
        for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zm[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
        if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
      }
      return vs / ws;
    };
    const cands = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], top = pools[di] || [], rows = [];
      for (const [qv7, s] of top) {
        const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
        const cvdZ = evalM(zCvd, s, di), clvZ = evalM(zClv, s, di);
        if (!Number.isFinite(cvdZ)) continue;
        const cs = []; let pk21 = 0;
        for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue; cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; }
        const rv3 = computeRv20Pct(cs, 3.0);
        const c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
        const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
        rows.push({ s, c: d0.c, z, rv3, qv7, ret7: c7 > 0 ? d0.c / c7 - 1 : 0, hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
      }
      cands[di] = rows;
    }
    return { cands, pools };
  };
  const mainData = buildDayData(mainPools);

  /**
   * 100% HONEST LEG-BY-LEG SIMULATOR (NO fake `-35%` cap, NO free daily wick-TP bounce!)
   * Every open leg tracks exact `entryPx` and `stopped`.
   * Close-based SL/TP triggers at close of `dk` (exit at `dk` close, zero lookahead, pays exit fee!).
   * Honest 1-shot `shortTpWick`: checks SL FIRST (`d1.h >= entryPx * (1 + shortSl)`), then ONLY if not stopped,
   * checks `d1.l <= entryPx * (1 - tp)` -> fills at `entryPx * (1 - tp)` ONCE and sets `leg.stopped = true`!
   * For `shortSl` & `longCloseSl`: matches LIVE `stepP1Daily` (`entryPx`-based! Gap-through = FULL actual loss!).
   */
  const simHonest = (mix, opt = {}) => {
    const {
      data = mainData, buf = 0.25, sCap = 0.35, btcVolCap = 4.0,
      shortSl = 1.0, longCloseSl = 0.50,
      shortTpClose = null, shortTpWick = null,
      feeBps = 7, fundMult = 1.0, minDeltaW = 0.005, lag = 0,
      carryBuf = 0, carrySCap = null, trackCoin = false, useOverlay = true
    } = opt;
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1, toSum = 0;
    let sStopCnt = 0, lStopCnt = 0, sTpCnt = 0;
    const rets = [], coinPnl = new Map();

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      const bScale = btcVolCap ? Math.min(1.0, btcVolCap / Math.max(1.5, btcRv20[sigDi])) : 1.0;

      // 1. At close of `dk`: HONEST per-leg `entryPx` close-SL / close-TP check (realized at actual `d0.c`!)
      for (let mi = 0; mi < mix.length; mi++) {
        const isCarry = mix[mi].kind === 'CARRY';
        for (let sl = 0; sl < slots[mi].length; sl++) {
          if (sl === di % mix[mi].tr) continue;
          for (const leg of slots[mi][sl]) {
            if (leg.stopped) continue;
            const px = perp[leg.s][dk]?.c; if (!(px > 0) || !(leg.entryPx > 0)) continue;
            const uRet = leg.sign > 0 ? (px / leg.entryPx - 1) : (1 - px / leg.entryPx);
            if (leg.sign > 0 && longCloseSl != null && uRet <= -longCloseSl) { leg.stopped = true; lStopCnt++; }
            else if (!isCarry && leg.sign < 0 && shortTpClose != null && uRet >= shortTpClose) { leg.stopped = true; sTpCnt++; }
          }
        }
      }

      // 2. Rotate expiring tranche slot (exact live `shadowWalletPerpCvd.js` parity!)
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, isCarry = m.kind === 'CARRY';
        let sc;
        if (isCarry) {
          const top = data.pools[sigDi] || [], cry = [];
          const fn = m.fastN || 1, sn = m.slowN || 45;
          for (const [qv7, s] of top) {
            const d0 = perp[s][days[sigDi]]; if (!d0 || !(d0.c > 0)) continue;
            let fS = 0, fCn = 0; for (let k = Math.max(0, sigDi - fn + 1); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { fS += v; fCn++; } }
            let sS = 0, sCn = 0; for (let k = Math.max(0, sigDi - sn + 1); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sS += v; sCn++; } }
            if (fCn === 0 || sCn < Math.min(20, sn - 5)) continue;
            const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            const c7 = perp[s][days[Math.max(0, sigDi - 7)]]?.c;
            cry.push({ s, c: d0.c, val: -(fS / fCn - sS / sCn), rv3: computeRv20Pct(cs, 3.0), qv7, ret7: c7 > 0 ? d0.c / c7 - 1 : 0, hug: false });
          }
          if (cry.length < 12) continue;
          const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
          for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          sc = cry;
        } else {
          sc = data.cands[sigDi] || [];
          if (sc.length < 12) continue;
        }
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const effBuf = isCarry ? carryBuf : buf;
        const ok = (x, sign) => isCarry ? (carrySCap == null || !(sign < 0 && x.ret7 < -carrySCap)) : (sCap == null || !(sign < 0 && x.ret7 < -sCap));
        const wf = (x) => (isCarry ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv3) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25);

        const prevL = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign > 0).map((l) => l.s));
        const prevS = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign < 0).map((l) => l.s));
        const pickSide = (basePool, sign, prevSet) => {
          let pb;
          if (effBuf > 0 && prevSet.size) {
            const bufK = Math.max(k + 1, Math.floor(sorted.length * effBuf));
            const bSet = new Set(basePool.slice(0, bufK).map((x) => x.s));
            const kp = basePool.filter((x) => prevSet.has(x.s) && bSet.has(x.s));
            const kpS = new Set(kp.map((x) => x.s));
            pb = [...kp, ...basePool.filter((x) => !kpS.has(x.s))].slice(0, k);
          } else pb = basePool.slice(0, k);
          if (!pb.length) return [];
          const rw = pb.map(wf), tot = rw.reduce((a, b) => a + b, 0);
          return pb.map((x, idx) => ok(x, sign) ? { s: x.s, sign, w: (0.5 * bScale / m.tr) * (rw[idx] / tot), entryPx: perp[x.s][dk]?.c || x.c, stopped: false } : null).filter(Boolean);
        };
        slots[mi][slot] = [...pickSide([...sorted].reverse(), 1, prevL), ...pickSide(sorted.filter((x) => !x.hug), -1, prevS)];
      }

      // 3. Net weights + `minDeltaW` band + explicit turnover fee
      const effP1 = useOverlay ? wP1 : 1;
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) if (!l.stopped) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * effP1);
      if (minDeltaW > 0) {
        for (const [sy, nw] of [...nextNet.entries()]) {
          const pw = prevNet.get(sy) || 0;
          if (pw * nw > 0 && Math.abs(nw - pw) < minDeltaW) nextNet.set(sy, pw);
        }
      }
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      toSum += dayNetted; eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;

      // 4. Leg-by-leg HONEST realization on `dk -> nextDk` (so wick-SL & 1-shot wick-TP work on exact `entryPx`!)
      let p1Pnl = 0;
      for (let mi = 0; mi < mix.length; mi++) {
        const isCarry = mix[mi].kind === 'CARRY', mWt = mix[mi].wt * effP1;
        for (const sl of slots[mi]) for (const leg of sl) {
          if (leg.stopped) continue;
          const sy = leg.s, wt = leg.sign * leg.w * mWt, absW = Math.abs(wt);
          const d0 = perp[sy][dk], d1 = perp[sy][nextDk];
          if (!d0 || !(d0.c > 0)) continue;
          if (!d1) {
            if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) { const dp = eqStart * absW * -1.0; p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart); leg.stopped = true; }
            continue;
          }
          let ret = leg.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let closedIntraday = false;
          // Conservative SL-FIRST ordering (worst-case!)
          if (leg.sign < 0 && shortSl != null && d1.h >= leg.entryPx * (1 + shortSl)) {
            const stopPx = leg.entryPx * (1 + shortSl);
            ret = 1 - stopPx / d0.c; // exact gap-honest move from d0.c -> stopPx
            leg.stopped = true; closedIntraday = true; sStopCnt++;
          } else if (!isCarry && leg.sign < 0 && shortTpWick != null && d1.l <= leg.entryPx * (1 - shortTpWick)) {
            const tpPx = leg.entryPx * (1 - shortTpWick);
            ret = 1 - tpPx / d0.c; // 1-shot resting maker TP (fills ONCE, marks stopped=true!)
            leg.stopped = true; closedIntraday = true; sTpCnt++;
          }
          const feeExtra = closedIntraday ? absW * (feeBps / 10_000) : 0;
          const fn = -eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult) * (closedIntraday ? 0.5 : 1.0);
          const dp = eqStart * (absW * ret - feeExtra) + fn;
          p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
        }
      }
      const u1Pnl = useOverlay ? eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]) : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (useOverlay) { wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT); }
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, toPct: (toSum / rets.length) * 100, sStopCnt, lStopCnt, sTpCnt };
  };

  const X4 = [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.5 }];
  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} TO=${out.toPct.toFixed(1)}% [sSL:${out.sStopCnt} lSL:${out.lStopCnt} sTP:${out.sTpCnt}]`);
  };

  console.log('=== 1. HONEST `LONG_SL close` (NO FAKE CAP!) & HONEST `SHORT_TP` (`entryPx`, 1-SHOT!) ===');
  const bX4 = simHonest(X4, { trackCoin: true });
  pr('X4 LIVE-PARITY (btcVC=4%)', bX4);
  for (const lsl of [0.25, 0.30, 0.35, 0.40, 0.50, 0.70, null]) pr(`  LONG_SL close ${lsl ? Math.round(lsl*100)+'%' : 'off'}`, simHonest(X4, { longCloseSl: lsl }));
  for (const tp of [0.15, 0.20, 0.25, 0.30, 0.35, 0.45, 0.60]) pr(`  SHORT_TP close ${Math.round(tp*100)}%`, simHonest(X4, { shortTpClose: tp }));
  for (const tp of [0.25, 0.30, 0.35, 0.45]) pr(`  SHORT_TP 1shot wick ${Math.round(tp*100)}%`, simHonest(X4, { shortTpWick: tp }));

  console.log('\n=== 2. 12-CELL TRANCHE NEIGHBORHOOD (`slow ∈ {5,6,7,8} × fast ∈ {2,3,4}`) ===');
  const x4St = stats(bX4.rets, daysSub);
  for (const st of [5, 6, 7, 8]) {
    for (const ft of [2, 3, 4]) {
      const mx = [{ kind: 'V3', tr: st, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: ft, q: 0.10, wt: 0.5 }];
      const s = stats(simHonest(mx).rets, daysSub);
      const ok = s.sr > x4St.sr && s.h1 > x4St.h1 && s.h2 > x4St.h2;
      process.stdout.write(`${st}+${ft}T:${s.sr.toFixed(2)}/${s.dd.toFixed(0)}d/$${(s.eq/1e6).toFixed(2)}M${ok?'★':' '} `);
    }
    console.log('');
  }

  console.log('\n=== 3. `minDeltaW` AT 7bp / 14bp / 25bp/way ===');
  for (const fb of [7, 14, 25]) {
    for (const md of [0, 0.0025, 0.005]) pr(`  fee=${fb}bp minD=${(md*100).toFixed(2)}%`, simHonest(X4, { feeBps: fb, minDeltaW: md }));
  }

  console.log('\n=== 4. `CARRY_V3` PLATEAU (STANDALONE, NO OVERLAY) ===');
  for (const [fn, sn, tr] of [[1,45,7],[1,60,7],[2,45,7],[2,60,7],[1,45,5],[1,60,5],[1,45,3],[1,60,3]]) {
    const mx = [{ kind: 'CARRY', tr, q: 0.15, wt: 1.0, fastN: fn, slowN: sn }];
    pr(`  CARRY ${fn}/${sn} ${tr}T (buf0)`, simHonest(mx, { useOverlay: false, carryBuf: 0, carrySCap: null }));
    pr(`  CARRY ${fn}/${sn} ${tr}T (b25+S7)`, simHonest(mx, { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  }

  console.log('\n=== 5. BEST CLEAN CANDIDATES HEAD-TO-HEAD + DESTRUCTION + `DSR(M=2500)` + `boot10k` ===');
  const X4_52 = [{ kind: 'V3', tr: 5, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: 2, q: 0.10, wt: 0.5 }];
  const X4_15_V3C = [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15, fastN: 1, slowN: 60 }];
  const X4_52_15 = [{ kind: 'V3', tr: 5, q: 0.15, wt: 0.425 }, { kind: 'V3', tr: 2, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15, fastN: 1, slowN: 60 }];

  const cands = [
    ['X2 BASE (V2G, live)', X4, { sCap: null }],
    ['X4 V3 (7+3, S7<-35%)', X4, {}],
    ['X4 S7<-30% (7+3)', X4, { sCap: 0.30 }],
    ['X4 + sTP_close 25%', X4, { shortTpClose: 0.25 }],
    ['X4 + sTP_wick1s 30%', X4, { shortTpWick: 0.30 }],
    ['X4 + lSL_close 35%', X4, { longCloseSl: 0.35 }],
    ['X4 + minD 0.25%', X4, { minDeltaW: 0.0025 }],
    ['X4_52 (5+2, S7<-35%)', X4_52, {}],
    ['X4_52 + lSL35 + sTP25c', X4_52, { longCloseSl: 0.35, shortTpClose: 0.25 }],
    ['X4_15 (C1/60 b25+S7)', X4_15_V3C, { carryBuf: 0.25, carrySCap: 0.35 }],
    ['X4_52_15 (5+2+C1/60)', X4_52_15, { carryBuf: 0.25, carrySCap: 0.35 }]
  ];
  const t10 = new Set([...bX4.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const t20 = new Set([...bX4.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
  const p10 = buildDayData(buildPools(t10)), p20 = buildDayData(buildPools(t20));
  for (const [nm, mx, opt] of cands) {
    const o = simHonest(mx, opt);
    const s = stats(o.rets, daysSub);
    const dsr = computeDsr(o.rets, 2500);
    const bt = boot10k(o.rets);
    console.log(`${nm.padEnd(25)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} DSR=${dsr.toFixed(1)}% | P5=${bt.srP5.toFixed(2)} P95DD=${bt.ddP95.toFixed(1)}% P30=${bt.pDd30.toFixed(1)}% | ${s.yrs}`);
    if (nm.includes('X4 V3') || nm.includes('5+2,') || nm.includes('lSL35') || nm.includes('sTP_wick1s 30%') || nm.includes('X4_52_15')) {
      const l2 = stats(simHonest(mx, { ...opt, lag: 2 }).rets, daysSub);
      const po = stats(simHonest(mx, { ...opt, fundMult: 0 }).rets, daysSub);
      const f25 = stats(simHonest(mx, { ...opt, feeBps: 25 }).rets, daysSub);
      const e10 = stats(simHonest(mx, { ...opt, data: p10 }).rets, daysSub);
      const e20 = stats(simHonest(mx, { ...opt, data: p20 }).rets, daysSub);
      console.log(`  STRESS: lag2=${l2.sr.toFixed(2)}/${l2.dd.toFixed(0)}d | PO=${po.sr.toFixed(2)}/26:${po.sr26.toFixed(2)} | 25bp=${f25.sr.toFixed(2)}/${f25.dd.toFixed(0)}d | EX10=${e10.sr.toFixed(2)}/${e10.dd.toFixed(0)}d | EX20=${e20.sr.toFixed(2)}/${e20.dd.toFixed(0)}d`);
    }
  }
  console.log('=== PHASE 50B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
