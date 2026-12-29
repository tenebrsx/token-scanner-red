/**
 * PHASE 51A — VOL-SCALED `S7`/`sTP`, `CARRY_TP`, `8` ORTHOGONAL ALPHA FACTORS,
 * `SHORT_TP` 2-TIER LADDER, & `C1`/`T1` ALLOCATION GRID ON `SUPER-X5` (`<= 1.0x`)!
 *
 * 100% honest simulator: `btcVolCap = 4.0%`, `buf = 0.25`, `minDeltaW = 0.005`,
 * uncapped gap-through closes, SL-first 1-shot `entryPx` limits (`pen = 2%` default!),
 * explicit `7bp` exit fees, real `-100%` terminal delistings!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct, computeBetaVsBtc } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const corr = (a, b) => {
  const n = Math.min(a.length, b.length); if (n < 30) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let cv = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; cv += da * db; va += da * da; vb += db * db; }
  return (va > 1e-12 && vb > 1e-12) ? cv / Math.sqrt(va * vb) : 0;
};
function stats(rets, daysSub) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  for (let i = 0; i < rets.length; i++) { eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]); }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2), i23 = daysSub.findIndex((d) => d >= '2023-01-01'), i25 = daysSub.findIndex((d) => d >= '2025-01-01'), i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  return { eq, cagr, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr23: srOf(rets.slice(i23)), sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)) };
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
  // Precompute T1 with configurable SMA window
  const buildT1 = (smaN = 50, syms = MAJORS) => {
    const r = [], exp = [];
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1]; let wSum = 0, pnl = 0;
      for (const m of syms) {
        const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
        const cs = []; for (let k = Math.max(0, di - smaN + 1); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
        if (cs.length >= smaN && d0.c > mean(cs)) { const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365)); const w = (1 / syms.length) * Math.min(1, 0.25 / rvAnn); wSum += w; pnl += w * (d1.c / d0.c - 1); }
      }
      r.push(pnl); exp.push(wSum);
    }
    return { r, exp };
  };
  const t1_50 = buildT1(50), t1_30 = buildT1(30), t1_70 = buildT1(70), t1_100 = buildT1(100);
  const t1_3m = buildT1(50, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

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

  // Build daily robust-Z tables for CVD, CLV, plus raw multi-scale helpers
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
  const evalEwm = (zm, s, di, wts) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of wts) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zm[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < Math.min(7, hl) || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  // Precompute V4 candidates once
  const v4Cands = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], top = mainPools[di] || [], rows = [];
    for (const [qv7, s] of top) {
      const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
      const cvdZ = evalEwm(zCvd, s, di, [[3, 0.25], [7, 0.50], [21, 0.25]]);
      const clvZ = evalEwm(zClv, s, di, [[3, 0.25], [7, 0.50], [21, 0.25]]);
      if (!Number.isFinite(cvdZ)) continue;
      const cs = []; let pk21 = 0;
      for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue; cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; }
      const rv3 = computeRv20Pct(cs, 3.0);
      const c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
      const ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
      const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
      rows.push({ s, c: d0.c, z, rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
    }
    v4Cands[di] = rows;
  }

  // Generic honest simulator for V4/X5 AND standalone orthogonal factors!
  const sim = (mix, opt = {}) => {
    const {
      cMax = 0.20, tMax = 0.20, t1 = t1_50,
      sCap = 0.35, sZCap = null, // vol-scaled waterfall threshold e.g. -2.0 sigma
      sTpWick = 0.35, sTpPen = 0.02, sTpRvMult = null, sTpLadder = false,
      carryTpWick = null, carryBuf = 0.25, carrySCap = 0.35,
      buf = 0.25, btcVolCap = 4.0, feeBps = 7, minDeltaW = 0.005, useOverlay = true
    } = opt;
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1;
    const rets = [];

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, dk = days[di], nextDk = days[di + 1], eqStart = eq;
      const bScale = btcVolCap ? Math.min(1.0, btcVolCap / Math.max(1.5, btcRv20[di])) : 1.0;

      for (let mi = 0; mi < mix.length; mi++) {
        for (let sl = 0; sl < slots[mi].length; sl++) {
          if (sl === di % mix[mi].tr) continue;
          for (const leg of slots[mi][sl]) {
            if (leg.stopped || leg.sign < 0) continue;
            const px = perp[leg.s][dk]?.c; if (px > 0 && leg.entryPx > 0 && px / leg.entryPx - 1 <= -0.50) leg.stopped = true;
          }
        }
      }
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, isCarry = m.kind === 'CARRY', isFactor = m.kind === 'FACTOR';
        let sc = [];
        if (m.kind === 'V4') sc = v4Cands[di] || [];
        else if (isCarry) {
          const top = mainPools[di] || [], rawList = [];
          const fn = m.fastN || 2, sn = m.slowN || 60;
          for (const [qv7, s] of top) {
            const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
            let fS = 0, fCn = 0; for (let k = Math.max(0, di - fn + 1); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { fS += v; fCn++; } }
            let sS = 0, sCn = 0; for (let k = Math.max(0, di - sn + 1); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sS += v; sCn++; } }
            if (fCn === 0 || sCn < Math.min(20, sn - 5)) continue;
            const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            const c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
            const rv3 = computeRv20Pct(cs, 3.0), ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
            rawList.push({ s, c: d0.c, val: -(fS / fCn - sS / sCn), rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), hug: false });
          }
          if (rawList.length >= 12) {
            const rv = rawList.map((x) => x.val), med = medOf(rv), mad = Math.max(1e-7, medOf(rv.map((v) => Math.abs(v - med))) * 1.4826);
            for (const x of rawList) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
            sc = rawList;
          }
        } else if (isFactor) {
          sc = m.buildDay(di) || [];
        }
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const effBuf = isCarry ? carryBuf : buf;
        const ok = (x, sign) => {
          if (sign > 0) return true;
          if (isCarry) return carrySCap == null || x.ret7 >= -carrySCap;
          if (isFactor) return m.wf ? x.ret7 >= -0.35 : true;
          if (sZCap != null) return x.ret7Z >= -sZCap;
          return sCap == null || x.ret7 >= -sCap;
        };
        const wf = (x) => (isCarry || isFactor ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv3) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25);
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
          return pb.map((x, idx) => ok(x, sign) ? { s: x.s, sign, w: (0.5 * bScale / m.tr) * (rw[idx] / tot), entryPx: perp[x.s][dk]?.c || x.c, rv3: x.rv3, tp1Done: false, stopped: false } : null).filter(Boolean);
        };
        slots[mi][slot] = [...pickSide([...sorted].reverse(), 1, prevL), ...pickSide(sorted.filter((x) => !x.hug), -1, prevS)];
      }

      const effP1 = useOverlay ? wP1 : 1;
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) if (!l.stopped) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * effP1);
      if (minDeltaW > 0) for (const [sy, nw] of [...nextNet.entries()]) { const pw = prevNet.get(sy) || 0; if (pw * nw > 0 && Math.abs(nw - pw) < minDeltaW) nextNet.set(sy, pw); }
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;

      let p1Pnl = 0;
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], isCarry = m.kind === 'CARRY', mWt = m.wt * effP1;
        for (const sl of slots[mi]) for (const leg of sl) {
          if (leg.stopped) continue;
          const sy = leg.s, wt = leg.sign * leg.w * mWt, absW = Math.abs(wt);
          const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
          if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) { p1Pnl += eqStart * absW * -1.0; leg.stopped = true; } continue; }
          let ret = leg.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let closed = false, partialRet = 0;
          const legTp = isCarry ? carryTpWick : (sTpRvMult != null ? Math.max(0.15, Math.min(0.55, (leg.rv3 / 100) * sTpRvMult)) : sTpWick);
          if (leg.sign < 0 && d1.h >= leg.entryPx * 2.0) {
            ret = 1 - (leg.entryPx * 2.0) / d0.c; leg.stopped = true; closed = true;
          } else if (leg.sign < 0 && sTpLadder && !isCarry && !leg.tp1Done && d1.l <= leg.entryPx * (1 - 0.25 - sTpPen)) {
            const tp1Px = leg.entryPx * 0.75;
            const r1 = 1 - tp1Px / d0.c;
            // Half closed at -25%, half keeps riding to rotation (or -45% TP2!)
            const r2 = (d1.l <= leg.entryPx * (1 - 0.45 - sTpPen)) ? (1 - (leg.entryPx * 0.55) / d0.c) : ret;
            if (d1.l <= leg.entryPx * (1 - 0.45 - sTpPen)) { leg.stopped = true; closed = true; }
            else { leg.w *= 0.5; leg.tp1Done = true; }
            partialRet = 0.5 * r1 + 0.5 * r2;
            p1Pnl += eqStart * (absW * partialRet - 0.5 * absW * (feeBps / 10_000)) - eqStart * wt * (fund[sy]?.[nextDk] || 0) * (closed ? 0.5 : 0.75);
            continue;
          } else if (leg.sign < 0 && legTp != null && d1.l <= leg.entryPx * (1 - legTp - sTpPen)) {
            ret = 1 - (leg.entryPx * (1 - legTp)) / d0.c; leg.stopped = true; closed = true;
          }
          p1Pnl += eqStart * (absW * ret - (closed ? absW * (feeBps / 10_000) : 0)) - eqStart * wt * (fund[sy]?.[nextDk] || 0) * (closed ? 0.5 : 1.0);
        }
      }
      const u1Pnl = useOverlay ? eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1.exp[i] > 0 ? Math.min(1, wT / t1.exp[i]) : 0) * t1.r[i]) : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (useOverlay) { wC = c1Active[i] ? cMax : 0; wT = Math.min(tMax, t1.exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT); }
      rets.push(eq / eqStart - 1);
    }
    return rets;
  };

  const X5 = [{ kind: 'V4', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V4', tr: 3, q: 0.10, wt: 0.5 }];
  const X5_15 = [{ kind: 'V4', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V4', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15, fastN: 2, slowN: 60 }];
  const pr = (nm, r) => {
    const s = stats(r, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)}`);
  };

  console.log('=== 1. VOL-SCALED `S7` / `sTP` / `2-TIER LADDER` / `CARRY_TP` (pen=2%!) ===');
  const bX5 = sim(X5); pr('X5 ANCHOR (S7<-35%, TP35w)', bX5);
  for (const zk of [1.5, 2.0, 2.5, 3.0]) pr(`  vol-scaled S7 z<-${zk.toFixed(1)}σ`, sim(X5, { sZCap: zk }));
  for (const rk of [3, 4, 5, 6, 7]) pr(`  vol-scaled sTP=${rk}×rv20`, sim(X5, { sTpRvMult: rk }));
  pr('  2-tier ladder (25%/45%)', sim(X5, { sTpLadder: true }));
  const C260 = [{ kind: 'CARRY', tr: 7, q: 0.15, wt: 1, fastN: 2, slowN: 60 }];
  pr('CARRY 2/60 V2 (no TP)', sim(C260, { useOverlay: false, sTpWick: null, carryTpWick: null }));
  for (const ctp of [0.25, 0.30, 0.35, 0.45]) pr(`  CARRY 2/60 + TP${Math.round(ctp*100)}w (p2%)`, sim(C260, { useOverlay: false, carryTpWick: ctp }));
  pr('X5_15 (C2/60 no TP)', sim(X5_15, { carryTpWick: null }));
  pr('X5_15 (C2/60 + TP30w p2%)', sim(X5_15, { carryTpWick: 0.30 }));
  pr('X5_15 (C2/60 + TP35w p2%)', sim(X5_15, { carryTpWick: 0.35 }));

  console.log('\n=== 2. `C1` & `T1` ALLOCATION + `T1` WINDOW GRID ON `X5` (STRICT <= 1.0x!) ===');
  for (const [cm, tm] of [[0,0],[0.20,0],[0.30,0],[0.40,0],[0.50,0],[0.20,0.20],[0.30,0.20],[0.35,0.20],[0.20,0.10],[0.20,0.30],[0.30,0.10],[0.30,0.30]]) {
    pr(`  C1=${Math.round(cm*100)}% T1=${Math.round(tm*100)}%`, sim(X5, { cMax: cm, tMax: tm }));
  }
  for (const [nm, obj] of [['T1-10 SMA30', t1_30], ['T1-10 SMA50', t1_50], ['T1-10 SMA70', t1_70], ['T1-10 SMA100', t1_100], ['T1-3 (BTC/ETH/SOL)', t1_3m]]) {
    pr(`  X5 + C1=20% ${nm}`, sim(X5, { t1: obj }));
  }

  console.log('\n=== 3. 8 COMPLETELY ORTHOGONAL ALPHA FACTORS (STANDALONE + CORR vs V4!) ===');
  const v4Pure = sim(X5, { useOverlay: false });
  const mkFactor = (fn) => (di) => {
    const dk = days[di], top = mainPools[di] || [], rows = [];
    for (const [qv7, s] of top) {
      const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
      const val = fn(s, di, d0);
      if (!Number.isFinite(val)) continue;
      const cs = []; let pk21 = 0;
      for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue; cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; }
      const c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
      rows.push({ s, c: d0.c, val, rv3: computeRv20Pct(cs, 3.0), qv7, ret7: c7 > 0 ? d0.c / c7 - 1 : 0, hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
    }
    if (rows.length < 12) return [];
    const rv = rows.map((x) => x.val), med = medOf(rv), mad = Math.max(1e-7, medOf(rv.map((v) => Math.abs(v - med))) * 1.4826);
    for (const x of rows) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
    return rows;
  };
  const bcsAt = (di) => { const a = []; for (let k = Math.max(0, di - 30); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) a.push(c); } return a; };
  const factors = [
    ['F1_FLOW_ACCEL (3-21)', mkFactor((s, di) => { const a = evalEwm(zCvd, s, di, [[2, 1]]); const b = evalEwm(zCvd, s, di, [[14, 1]]); return (Number.isFinite(a) && Number.isFinite(b)) ? a - b : NaN; })],
    ['F2_RESMOM_21 (β-adj)', mkFactor((s, di) => { const c2 = perp[s][days[Math.max(0, di - 2)]]?.c, c21 = perp[s][days[Math.max(0, di - 21)]]?.c; const b2 = perp.BTCUSDT?.[days[Math.max(0, di - 2)]]?.c, b21 = perp.BTCUSDT?.[days[Math.max(0, di - 21)]]?.c; if (!(c2 > 0 && c21 > 0 && b2 > 0 && b21 > 0)) return NaN; const cs = []; for (let k = Math.max(0, di - 30); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); } const beta = computeBetaVsBtc(cs, bcsAt(di)); return (c2 / c21 - 1) - beta * (b2 / b21 - 1); })],
    ['F3_FUND_LVL (-f7avg)', mkFactor((s, di) => { let sm = 0, cn = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } } return cn >= 4 ? -(sm / cn) : NaN; })],
    ['F4_REV_3D (-ret3)', mkFactor((s, di, d0) => { const c3 = perp[s][days[Math.max(0, di - 3)]]?.c; return c3 > 0 ? -(d0.c / c3 - 1) : NaN; })],
    ['F5_CLV_ONLY (OHLCV)', mkFactor((s, di) => evalEwm(zClv, s, di, [[3, 0.25], [7, 0.50], [21, 0.25]]))],
    ['F6_VOL_BREAK (qv*sgn)', mkFactor((s, di, d0) => { const c3 = perp[s][days[Math.max(0, di - 3)]]?.c; if (!(c3 > 0)) return NaN; let q3 = 0, q30 = 0, n30 = 0; for (let k = Math.max(0, di - 29); k <= di; k++) { const q = perp[s][days[k]]?.qv || 0; if (q > 0) { q30 += q; n30++; if (k >= di - 2) q3 += q; } } return (n30 >= 15 && q30 > 0) ? Math.log((q3 / 3) / (q30 / n30)) * Math.sign(d0.c / c3 - 1) : NaN; })],
    ['F7_SHARPE_MOM (r14/rv)', mkFactor((s, di, d0) => { const c14 = perp[s][days[Math.max(0, di - 14)]]?.c; if (!(c14 > 0)) return NaN; const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); } return (d0.c / c14 - 1) / (computeRv20Pct(cs, 3.0) / 100); })],
    ['F8_DONCHIAN_20 (pos)', mkFactor((s, di, d0) => { let hi = -Infinity, lo = Infinity; for (let k = Math.max(0, di - 19); k <= di; k++) { const r = perp[s][days[k]]; if (!r) continue; if (r.h > hi) hi = r.h; if (r.l < lo) lo = r.l; } return hi > lo ? (d0.c - lo) / (hi - lo) : NaN; })]
  ];
  const fRets = {};
  for (const [nm, bd] of factors) {
    const fr = sim([{ kind: 'FACTOR', tr: 7, q: 0.15, wt: 1, buildDay: bd, wf: true }], { useOverlay: false, sTpWick: null });
    fRets[nm] = fr;
    const s = stats(fr, daysSub), cr = corr(v4Pure, fr);
    console.log(`  ${nm.padEnd(23)} | $${Math.round(s.eq).toLocaleString().padStart(8)} DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 23+:${s.sr23.toFixed(2)} 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | corr_V4=${cr.toFixed(2)}`);
  }
  console.log('\n=== 4. BLEND `85% X5` + `15% BEST ORTHOGONAL` (IF SR > 0.5 & CORR < 0.45) ===');
  for (const [nm, fr] of Object.entries(fRets)) {
    const s = stats(fr, daysSub), cr = corr(v4Pure, fr);
    if (s.sr > 0.5 && cr < 0.45) {
      const bl = bX5.map((r, i) => 0.85 * r + 0.15 * fr[i]);
      pr(`  85% X5 + 15% ${nm.slice(0, 12)}`, bl);
    }
  }
  console.log('=== PHASE 51A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
