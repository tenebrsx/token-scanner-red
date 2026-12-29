/**
 * PHASE 50A — DEEP QUANT FRONTIER LAB (ON TOP OF `SUPER-X4` = `V3`, `buf=0.25`)
 *
 * Tests 5 huge unexplored frontiers in strictly causal `mega_7y/1d` + `funding`
 * (real `C1 DROP50 <= 2.5%/c`, `-100%` terminal delistings, `<= 1.0x`):
 *   1. Full 30-cell `S-Waterfall` plateau AT `buf=0.25` (`CASH` + `REPLACE` + `2025+/2026`)
 *   2. Exact `LONG` vs `SHORT` P&L attribution inside `X4` (`price / funding / stops / delist`)
 *   3. `OPEN-LEG` Dynamic Review & Exit Engine (`SHORT_WATERFALL_TP`, `SHORT_Z_REVERSAL_CUT`,
 *      `LONG_KNIFE_GUARD`, `LONG_PARABOLIC_TP`, `SL` plateaus, `btcVolCap`, `minDeltaW`)
 *   4. `BUFFER` hysteresis plateau (`0..0.40`), `rvPow`, `convPow`, `clvWeight`,
 *      tranche ensembles (`7+3`, `10+3`, `14+7+3`, `7+5+3`, `5+2`), & L/S asymmetry!
 *   5. `CARRY_V3` (`buf=0.25`, `S7<-35% [CASH]`, `1/30..1/60`, `2/45`, `3/60`, `hug`)!
 *      AND `SHORT_Z_FLIP_EXIT` (the intraday `BLESSUSDT` hypothesis tested across 7Y!).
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

  const mainPools = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], cands = [];
    for (const s of symsAll) {
      const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
      let q = 0, n = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { q += rk.qv; n++; } }
      if (n >= 5) cands.push([q / n, s]);
    }
    cands.sort((a, b) => b[0] - a[0]); mainPools[di] = cands.slice(0, 75);
  }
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

  // Build daily robust-Z tables once for fast sweeps!
  const buildZ = (fn) => {
    const out = new Array(days.length).fill(null);
    for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
      const top = mainPools[di] || mainPools[startIdx] || [], vals = [];
      for (const [, s] of top) { const v = fn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
      if (vals.length < 8) continue;
      const raw = vals.map((x) => x[0]), med = medOf(raw), mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      const m = new Map(); for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad))); out[di] = m;
    }
    return out;
  };
  const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN);
  const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
  const evalM = (zm, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zm[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  // Precompute per-day candidate feature records (fast!)
  const candByDay = new Array(days.length).fill(null);
  const zMapByDay = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], top = mainPools[di] || [], rows = [], zm = new Map();
    for (const [qv7, s] of top) {
      const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
      const cvdZ = evalM(zCvd, s, di), clvZ = evalM(zClv, s, di);
      if (!Number.isFinite(cvdZ)) continue;
      const cs = []; let pk21 = 0;
      for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue; cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; }
      const rv3 = computeRv20Pct(cs, 3.0);
      const rN = (n) => { const cn = perp[s][days[Math.max(0, di - n)]]?.c; return cn > 0 ? d0.c / cn - 1 : 0; };
      const clvSafe = Number.isFinite(clvZ) ? clvZ : cvdZ;
      const z15 = 0.85 * cvdZ + 0.15 * clvSafe;
      zm.set(s, z15);
      rows.push({ s, c: d0.c, cvdZ, clvZ: clvSafe, rv3, qv7, ret3: rN(3), ret5: rN(5), ret7: rN(7), ret10: rN(10), ret14: rN(14), hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
    }
    candByDay[di] = rows; zMapByDay[di] = zm;
  }

  /**
   * High-fidelity open-leg simulator matching live `shadowWalletPerpCvd.js`!
   * Supports: entry guards, dynamic OPEN-LEG exits (`shortTp`, `shortZCut`, `longTp`, `longSl`, `shortSl`),
   * `buf`, `rvPow`, `convPow`, `clvWeight`, `btcVolCap`, `qLong`/`qShort`, and `CARRY`!
   */
  const sim = (mix, opt = {}) => {
    const {
      buf = 0.25, mode = 'CASH', sLk = 'ret7', sCap = 0.35, lKnifeCap = null, lChaseCap = null,
      clvW = 0.15, rvPow = 1.0, convPow = 0.5, advPow = 0.25, btcVolCap = null,
      shortSl = 1.0, longSl = 0.5, shortTp = null, longTp = null, shortZCut = null,
      shortTpMode = 'close', feeBps = 7, minDeltaW = 0.005, trackLS = false, useChop = false,
      lag = 0, useOverlay = true, carryBuf = 0, carrySCap = null
    } = opt;
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => [])); // legs: { s, sign, w, entryPx, stopped }
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1, toSum = 0;
    let lPrice = 0, lFund = 0, sPrice = 0, sFund = 0, sStops = 0, sTps = 0, sZCuts = 0, lStops = 0, lTps = 0;
    const rets = [];

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      const bScale = btcVolCap ? Math.min(1.0, btcVolCap / Math.max(1.5, btcRv20[sigDi])) : 1.0;

      // 1. Open-leg daily review (at close of `dk`, zero lookahead!)
      if (shortTp != null || longTp != null || shortZCut != null || useChop) {
        const zm = zMapByDay[sigDi];
        for (let mi = 0; mi < mix.length; mi++) {
          if (mix[mi].kind === 'CARRY') continue;
          for (let sl = 0; sl < slots[mi].length; sl++) {
            if (sl === di % mix[mi].tr) continue; // expiring slot rotated below anyway
            for (const leg of slots[mi][sl]) {
              if (leg.stopped) continue;
              const px = perp[leg.s][dk]?.c; if (!(px > 0) || !(leg.entryPx > 0)) continue;
              const uRet = leg.sign > 0 ? (px / leg.entryPx - 1) : (1 - px / leg.entryPx);
              if (leg.sign < 0 && shortTp != null && shortTpMode === 'close' && uRet >= shortTp) { leg.stopped = true; sTps++; continue; }
              if (leg.sign > 0 && longTp != null && uRet >= longTp) { leg.stopped = true; lTps++; continue; }
              if (leg.sign < 0 && shortZCut != null && uRet < 0) {
                const cz = zm?.get(leg.s);
                if (Number.isFinite(cz) && cz >= shortZCut) { leg.stopped = true; sZCuts++; continue; }
              }
              if (useChop && uRet < 0) {
                const cz = zm?.get(leg.s);
                if (Number.isFinite(cz) && leg.sign * cz < -0.25) { leg.stopped = true; }
              }
            }
          }
        }
      }

      // 2. Rotate expiring tranche slot per sleeve
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const isCarry = m.kind === 'CARRY';
        let sc;
        if (isCarry) {
          const top = mainPools[sigDi] || [], cry = [];
          const fastN = m.fastN || 1, slowN = m.slowN || 45;
          for (const [qv7, s] of top) {
            const d0 = perp[s][days[sigDi]]; if (!d0 || !(d0.c > 0)) continue;
            let fS = 0, fCn = 0; for (let k = Math.max(0, sigDi - fastN + 1); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { fS += v; fCn++; } }
            let sS = 0, sCn = 0; for (let k = Math.max(0, sigDi - slowN + 1); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sS += v; sCn++; } }
            if (fCn === 0 || sCn < Math.min(20, slowN - 5)) continue;
            const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            const c7 = perp[s][days[Math.max(0, sigDi - 7)]]?.c;
            cry.push({ s, c: d0.c, val: -(fS / fCn - sS / sCn), rv3: computeRv20Pct(cs, 3.0), qv7, ret7: c7 > 0 ? d0.c / c7 - 1 : 0, hug: false });
          }
          if (cry.length < 12) continue;
          const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
          for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          sc = cry;
        } else {
          sc = (candByDay[sigDi] || []).map((r) => ({ ...r, z: clvW === 0.15 ? 0.85 * r.cvdZ + 0.15 * r.clvZ : (1 - clvW) * r.cvdZ + clvW * r.clvZ }));
          if (sc.length < 12) continue;
        }
        const sorted = [...sc].sort((a, b) => a.z - b.z);
        const kL = Math.max(2, Math.floor(sorted.length * (m.qL ?? m.q)));
        const kS = Math.max(2, Math.floor(sorted.length * (m.qS ?? m.q)));
        const effBuf = isCarry ? carryBuf : buf;
        const ok = (x, sign) => {
          if (isCarry) return carrySCap == null || !(sign < 0 && x.ret7 < -carrySCap);
          if (sign < 0 && sCap != null && x[sLk] < -sCap) return false;
          if (sign > 0 && lKnifeCap != null && x.ret7 < -lKnifeCap) return false;
          if (sign > 0 && lChaseCap != null && x.ret7 > lChaseCap) return false;
          return true;
        };
        const wf = (x) => (isCarry ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), convPow)) * Math.pow(x.rv3, -rvPow) * Math.pow(Math.max(5e6, x.qv7) / 1e7, advPow);

        const prevL = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign > 0).map((l) => l.s));
        const prevS = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign < 0).map((l) => l.s));
        const pickSide = (basePool, k, sign, prevSet) => {
          let pb;
          if (effBuf > 0 && prevSet.size) {
            const bufK = Math.max(k + 1, Math.floor(sorted.length * effBuf));
            const bSet = new Set(basePool.slice(0, bufK).map((x) => x.s));
            const kp = basePool.filter((x) => prevSet.has(x.s) && bSet.has(x.s) && (mode !== 'REPLACE' || ok(x, sign)));
            const kpS = new Set(kp.map((x) => x.s));
            pb = [...kp, ...basePool.filter((x) => !kpS.has(x.s) && (mode !== 'REPLACE' || ok(x, sign)))].slice(0, k);
          } else {
            pb = basePool.filter((x) => mode !== 'REPLACE' || ok(x, sign)).slice(0, k);
          }
          if (!pb.length) return [];
          const rw = pb.map(wf), tot = rw.reduce((a, b) => a + b, 0);
          const arr = pb.map((x, idx) => ({ x, w: (0.5 * bScale / m.tr) * (rw[idx] / tot) }));
          return (mode === 'CASH' ? arr.filter((o) => ok(o.x, sign)) : arr).map((o) => ({ s: o.x.s, sign, w: o.w, entryPx: perp[o.x.s][dk]?.c || o.x.c, stopped: false }));
        };
        slots[mi][slot] = [...pickSide([...sorted].reverse(), kL, 1, prevL), ...pickSide(sorted.filter((x) => !x.hug), kS, -1, prevS)];
      }

      // 3. Aggregate net target weights + minDeltaW no-trade band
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

      // 4. Realize day dk -> nextDk PnL + wick stops + real delistings + funding
      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
        if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) { const dp = eqStart * Math.abs(wt) * -1.0; p1Pnl += dp; lPrice += dp / eqStart; } continue; }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && shortSl != null && d1.h >= d0.c * (1 + shortSl)) { ret = -shortSl; sStops++; }
        else if (wt > 0 && longSl != null && d1.c <= d0.c * (1 - longSl)) { ret = -longSl; lStops++; }
        else if (wt < 0 && shortTp != null && shortTpMode === 'wick' && d1.l <= d0.c * (1 - shortTp)) { ret = shortTp; sTps++; }
        const pr = eqStart * Math.abs(wt) * ret;
        const fn = -eqStart * wt * (fund[sy]?.[nextDk] || 0);
        p1Pnl += pr + fn;
        if (trackLS) { if (wt > 0) { lPrice += pr / eqStart; lFund += fn / eqStart; } else { sPrice += pr / eqStart; sFund += fn / eqStart; } }
      }
      const u1Pnl = useOverlay ? eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]) : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (useOverlay) { wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT); }
      rets.push(eq / eqStart - 1);
    }
    return { rets, toPct: (toSum / rets.length) * 100, ls: { lPrice, lFund, sPrice, sFund, sStops, sTps, sZCuts, lStops, lTps } };
  };

  const X4 = [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.5 }];
  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} TO=${out.toPct.toFixed(1)}%`);
  };

  console.log('=== 1. FULL 30-CELL SHORT-WATERFALL PLATEAU AT `buf=0.25` (CASH MODE, X2->X4) ===');
  const bX2 = stats(sim(X4, { sCap: null }).rets, daysSub);
  const bX4 = sim(X4, { sLk: 'ret7', sCap: 0.35, trackLS: true });
  const x4St = stats(bX4.rets, daysSub);
  console.log(`X2 BASE (no S-guard): SR ${bX2.sr.toFixed(2)} (${bX2.h1.toFixed(2)}/${bX2.h2.toFixed(2)}) DD ${bX2.dd.toFixed(1)}% $${Math.round(bX2.eq).toLocaleString()}`);
  let pw = 0;
  for (const lk of ['ret3', 'ret5', 'ret7', 'ret10', 'ret14']) {
    for (const cap of [0.20, 0.25, 0.30, 0.35, 0.40, 0.50]) {
      const s = stats(sim(X4, { sLk: lk, sCap: cap }).rets, daysSub);
      const ok = s.sr > bX2.sr && s.h1 > bX2.h1 && s.h2 > bX2.h2;
      if (ok) pw++;
      process.stdout.write(`${lk}<-${Math.round(cap*100)}%:${s.sr.toFixed(2)}/${s.dd.toFixed(0)}d${ok?'★':' '} `);
    }
    console.log('');
  }
  console.log(`buf=0.25 CASH plateau cells beating BASE on SR+H1+H2: ${pw}/30`);
  console.log('\n=== 2. LONG vs SHORT P&L ATTRIBUTION INSIDE X4 (sum daily eq%) ===');
  console.log(`LONG : price=${(bX4.ls.lPrice*100).toFixed(1)}% + fund=${(bX4.ls.lFund*100).toFixed(1)}% = ${((bX4.ls.lPrice+bX4.ls.lFund)*100).toFixed(1)}% | lStops=${bX4.ls.lStops}`);
  console.log(`SHORT: price=${(bX4.ls.sPrice*100).toFixed(1)}% + fund=${(bX4.ls.sFund*100).toFixed(1)}% = ${((bX4.ls.sPrice+bX4.ls.sFund)*100).toFixed(1)}% | sStops=${bX4.ls.sStops}`);

  console.log('\n=== 3. OPEN-LEG DYNAMIC EXIT ENGINE ON X4 (S7<-35% CASH, buf=0.25) ===');
  pr('X4 ANCHOR (S7<-35% cash)', bX4);
  for (const tp of [0.25, 0.35, 0.45, 0.60]) pr(`  SHORT_TP close ${Math.round(tp*100)}%`, sim(X4, { shortTp: tp, shortTpMode: 'close' }));
  for (const tp of [0.30, 0.45]) pr(`  SHORT_TP wick ${Math.round(tp*100)}%`, sim(X4, { shortTp: tp, shortTpMode: 'wick' }));
  for (const zc of [0.0, 0.5, 1.0, 1.5]) pr(`  SHORT_Z_CUT z>=+${zc.toFixed(1)} (red)`, sim(X4, { shortZCut: zc }));
  pr('  CHOP_EXIT (red & z<-0.25)', sim(X4, { useChop: true }));
  for (const kc of [0.25, 0.35, 0.45]) pr(`  LONG_KNIFE r7<-${Math.round(kc*100)}%`, sim(X4, { lKnifeCap: kc }));
  for (const lc of [0.50, 0.80, 1.20]) pr(`  LONG_CHASE r7>+${Math.round(lc*100)}%`, sim(X4, { lChaseCap: lc }));
  for (const lt of [0.60, 1.00, 1.50]) pr(`  LONG_TP close +${Math.round(lt*100)}%`, sim(X4, { longTp: lt }));
  for (const ssl of [0.60, 0.80, 1.00, 1.50]) pr(`  SHORT_SL wick ${Math.round(ssl*100)}%`, sim(X4, { shortSl: ssl }));
  for (const lsl of [0.35, 0.50, 0.70, null]) pr(`  LONG_SL close ${lsl ? Math.round(lsl*100)+'%' : 'off'}`, sim(X4, { longSl: lsl }));
  for (const bvc of [3.0, 3.5, 4.0, 5.0, null]) pr(`  btcVolCap ${bvc ? bvc+'%' : 'off'}`, sim(X4, { btcVolCap: bvc }));

  console.log('\n=== 4. BUFFER, WEIGHTING, CLV, TRANCHE & L/S ASYMMETRY ON X4 ===');
  for (const bf of [0, 0.18, 0.22, 0.25, 0.30, 0.35, 0.40]) pr(`  buf=${bf.toFixed(2)}`, sim(X4, { buf: bf }));
  for (const rp of [0.5, 0.75, 1.0, 1.25, 1.5]) pr(`  rvPow=${rp.toFixed(2)}`, sim(X4, { rvPow: rp }));
  for (const cp of [0.0, 0.25, 0.5, 0.75, 1.0]) pr(`  convPow=${cp.toFixed(2)}`, sim(X4, { convPow: cp }));
  for (const cw of [0.0, 0.15, 0.25, 0.35, 0.50]) pr(`  clvW=${cw.toFixed(2)}`, sim(X4, { clvW: cw }));
  for (const md of [0, 0.0025, 0.005, 0.01, 0.02]) pr(`  minDeltaW=${(md*100).toFixed(2)}%`, sim(X4, { minDeltaW: md }));
  for (const [nm, mx] of [
    ['ENS 5T(q15)+2T(q10)', [{ kind: 'V3', tr: 5, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: 2, q: 0.10, wt: 0.5 }]],
    ['ENS 7T(q15)+5T(q12)+3T(q10)', [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.34 }, { kind: 'V3', tr: 5, q: 0.12, wt: 0.33 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.33 }]],
    ['ENS 7T(q15)+3T(q10)+1T(q10)', [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.4 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.4 }, { kind: 'V3', tr: 1, q: 0.10, wt: 0.2 }]],
    ['ENS 10T(q15)+3T(q10)', [{ kind: 'V3', tr: 10, q: 0.15, wt: 0.5 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.5 }]],
    ['ENS 14T(q15)+7T(q15)+3T(q10)', [{ kind: 'V3', tr: 14, q: 0.15, wt: 0.34 }, { kind: 'V3', tr: 7, q: 0.15, wt: 0.33 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.33 }]],
    ['ENS ASYM L20/S10 (7T+3T)', [{ kind: 'V3', tr: 7, qL: 0.20, qS: 0.10, wt: 0.5 }, { kind: 'V3', tr: 3, qL: 0.15, qS: 0.10, wt: 0.5 }]],
    ['ENS ASYM L10/S20 (7T+3T)', [{ kind: 'V3', tr: 7, qL: 0.10, qS: 0.20, wt: 0.5 }, { kind: 'V3', tr: 3, qL: 0.10, qS: 0.15, wt: 0.5 }]]
  ]) pr(`  ${nm}`, sim(mx));

  console.log('\n=== 5. CARRY_V3 UPGRADE (STANDALONE CARRY + X4_15 BLEND) ===');
  const C = (fn = 1, sn = 45, tr = 7) => [{ kind: 'CARRY', tr, q: 0.15, wt: 1.0, fastN: fn, slowN: sn }];
  pr('CARRY 1/45 BASE (buf=0)', sim(C(1, 45), { useOverlay: false, carryBuf: 0 }));
  pr('CARRY 1/45 + buf=0.25', sim(C(1, 45), { useOverlay: false, carryBuf: 0.25 }));
  pr('CARRY 1/45 + S7<-35%', sim(C(1, 45), { useOverlay: false, carryBuf: 0, carrySCap: 0.35 }));
  pr('CARRY 1/45 + buf0.25+S7', sim(C(1, 45), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  pr('CARRY 2/45 + buf0.25+S7', sim(C(2, 45), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  pr('CARRY 1/60 + buf0.25+S7', sim(C(1, 60), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  pr('CARRY 3/60 + buf0.25+S7', sim(C(3, 60), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  pr('CARRY 1/30 + buf0.25+S7', sim(C(1, 30), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  pr('CARRY 1/45 3T + buf0.25+S7', sim(C(1, 45, 3), { useOverlay: false, carryBuf: 0.25, carrySCap: 0.35 }));
  const X4_15 = [{ kind: 'V3', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V3', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15, fastN: 1, slowN: 45 }];
  pr('X4_15 BASE (carry buf=0)', sim(X4_15, { carryBuf: 0, carrySCap: null }));
  pr('X4_15 + carry buf0.25+S7', sim(X4_15, { carryBuf: 0.25, carrySCap: 0.35 }));
  console.log('=== PHASE 50A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
