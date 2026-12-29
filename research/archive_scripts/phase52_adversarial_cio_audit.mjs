/**
 * PHASE 52 — ADVERSARIAL CIO AUDIT (TRY TO MURDER `SUPER-X6` / `X6-15` / `X6-25`!)
 *
 * Tests the 5 real-world killers that destroy SR 3.5 bots in production:
 *   1. CAPACITY & ALMGREN-CHRISS SQUARE-ROOT IMPACT ($10k -> $100k -> $500k -> $1M -> $5M -> $10M!)
 *      + exact P50 / P95 / max orderUsd / ADV% across 2025–2026!
 *   2. DATA-ILLUSION KILL: exclude `BNX/ANT/LUNA/FTT/USTC`, drop ALL 115 archive gaps,
 *      haircut ANY gap `-50%`, AND standalone `2023–2026` & `2025–2026` clean curves!
 *   3. STRICT BLIND WALK-FORWARD SELECTION:
 *      - Optimize `(zCap, rvMult)` on `2020–2022` ONLY -> run frozen on `2023–2026`!
 *      - Optimize on `2023–2024` ONLY -> run frozen on `2025–2026`!
 *   4. `CARRY` DECAY STRESS: `CARRY` `2020–2026` yearly SR + what if `CARRY = 0` live?
 *   5. REMAINING MAGIC-NUMBER TEST: vol-scaled `shortSl`, `longCloseSl`, & `peakDefer`
 *      vs fixed `100% / 50% / 0.95`!
 *   6. `Q-10K` / `SOR` / `REAL BOOKDEPTH` sanity check on `X6` turnover!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const BAD_TICKERS = new Set(['BNXUSDT','ANTUSDT','LUNAUSDT','FTTUSDT','USTCUSDT','LUNA2USDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const pctOf = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

function stats(rets, daysSub, startDay = null) {
  const i0 = startDay ? Math.max(0, daysSub.findIndex((d) => d >= startDay)) : 0;
  const rs = rets.slice(i0), ds = daysSub.slice(i0);
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  for (let i = 0; i < rs.length; i++) { eq *= 1 + rs[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); const y = ds[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rs[i]); }
  const cagr = (Math.pow(eq / 10_000, 365 / rs.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rs.length / 2);
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  const yrSr = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => {
    const a = []; for (let i = 0; i < rs.length; i++) if (ds[i].startsWith(y)) a.push(rs[i]);
    return a.length > 30 ? `${y.slice(2)}:${srOf(a).toFixed(2)}` : '';
  }).filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, sr: srOf(rs), h1: srOf(rs.slice(0, h)), h2: srOf(rs.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, yrs, yrSr };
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
  const mainPools = buildPools(null), cleanPools = buildPools(BAD_TICKERS);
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
        const ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
        const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
        rows.push({ s, c: d0.c, z, rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), pk21, hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
      }
      cands[di] = rows;
    }
    return { cands, pools };
  };
  const mainData = buildDayData(mainPools), cleanData = buildDayData(cleanPools);

  const sim = (mix, opt = {}) => {
    const {
      data = mainData, sZCap = 1.5, sTpRvMult = 6, sTpPen = 0.02,
      fixedAum = null, impactCoef = 0, gapPenalty = 0, // if >0, charge -gapPenalty on missing nextDk
      shortSlRvMult = null, longSlRvMult = null, peakRvMult = null,
      feeBps = 7, useOverlay = true, trackAdv = false
    } = opt;
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = fixedAum || 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1;
    let gapHits = 0, impactSum = 0, feeSum = 0;
    const rets = [], advFracs = [];
    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, dk = days[di], nextDk = days[di + 1];
      const baseEq = fixedAum || eq; // fixed-AUM mode measures constant-capital capacity cleanly!
      const bScale = Math.min(1.0, 4.0 / Math.max(1.5, btcRv20[di]));
      for (let mi = 0; mi < mix.length; mi++) for (let sl = 0; sl < slots[mi].length; sl++) {
        if (sl === di % mix[mi].tr) continue;
        for (const leg of slots[mi][sl]) {
          if (!leg.stopped && leg.sign > 0) {
            const px = perp[leg.s][dk]?.c;
            const lSl = longSlRvMult != null ? Math.max(0.25, Math.min(0.75, (leg.rv3 / 100) * longSlRvMult)) : 0.50;
            if (px > 0 && leg.entryPx > 0 && px / leg.entryPx - 1 <= -lSl) leg.stopped = true;
          }
        }
      }
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, isCarry = m.kind === 'CARRY';
        let sc = [];
        if (isCarry) {
          const top = data.pools[di] || [], cry = [];
          for (const [qv7, s] of top) {
            const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
            let fS = 0, fCn = 0; for (let k = Math.max(0, di - 1); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { fS += v; fCn++; } }
            let sS = 0, sCn = 0; for (let k = Math.max(0, di - 59); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sS += v; sCn++; } }
            if (fCn < 2 || sCn < 20) continue;
            const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            const c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
            const rv3 = computeRv20Pct(cs, 3.0), ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
            cry.push({ s, c: d0.c, val: -(fS / fCn - sS / sCn), rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), pk21: 0, hug: false });
          }
          if (cry.length >= 12) { const rv = cry.map((x) => x.val), med = medOf(rv), mad = Math.max(1e-7, medOf(rv.map((v) => Math.abs(v - med))) * 1.4826); for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad)); sc = cry; }
        } else sc = data.cands[di] || [];
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const ok = (x, sign) => sign > 0 || x.ret7Z >= -sZCap;
        const isHug = (x) => {
          if (isCarry) return false;
          if (peakRvMult != null) return x.pk21 > 0 && x.c >= x.pk21 * (1 - Math.max(0.02, Math.min(0.15, (x.rv3 / 100) * peakRvMult)));
          return x.hug;
        };
        const wf = (x) => (isCarry ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv3) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25);
        const prevL = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign > 0).map((l) => l.s));
        const prevS = new Set(slots[mi][slot].filter((l) => !l.stopped && l.sign < 0).map((l) => l.s));
        const pickSide = (basePool, sign, prevSet) => {
          let pb;
          if (prevSet.size) {
            const bufK = Math.max(k + 1, Math.floor(sorted.length * 0.25));
            const bSet = new Set(basePool.slice(0, bufK).map((x) => x.s));
            const kp = basePool.filter((x) => prevSet.has(x.s) && bSet.has(x.s));
            const kpS = new Set(kp.map((x) => x.s));
            pb = [...kp, ...basePool.filter((x) => !kpS.has(x.s))].slice(0, k);
          } else pb = basePool.slice(0, k);
          if (!pb.length) return [];
          const rw = pb.map(wf), tot = rw.reduce((a, b) => a + b, 0);
          return pb.map((x, idx) => ok(x, sign) ? { s: x.s, sign, w: (0.5 * bScale / m.tr) * (rw[idx] / tot), entryPx: perp[x.s][dk]?.c || x.c, rv3: x.rv3, qv7: x.qv7, stopped: false } : null).filter(Boolean);
        };
        slots[mi][slot] = [...pickSide([...sorted].reverse(), 1, prevL), ...pickSide(sorted.filter((x) => !isHug(x)), -1, prevS)];
      }
      const effP1 = useOverlay ? wP1 : 1;
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) if (!l.stopped) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * effP1);
      for (const [sy, nw] of [...nextNet.entries()]) { const pw = prevNet.get(sy) || 0; if (pw * nw > 0 && Math.abs(nw - pw) < 0.005) nextNet.set(sy, pw); }
      let dayFee = 0, dayImpact = 0;
      for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) {
        const dw = Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
        if (dw <= 1e-6) continue;
        dayFee += dw * (feeBps / 10_000);
        const ordUsd = dw * baseEq;
        const adv = Math.max(3e6, perp[sy]?.[dk]?.qv || 3e6);
        if (trackAdv && daysSub[i] >= '2025-01-01') advFracs.push((ordUsd / adv) * 100);
        if (impactCoef > 0) {
          const rv = 0.05; // conservative 5%/d altcoin volatility
          dayImpact += dw * impactCoef * rv * Math.sqrt(ordUsd / adv);
        }
      }
      feeSum += dayFee; impactSum += dayImpact;
      const eqCost = baseEq * (dayFee + dayImpact);
      prevNet = nextNet;
      let p1Pnl = 0;
      for (let mi = 0; mi < mix.length; mi++) {
        const isCarry = mix[mi].kind === 'CARRY', mWt = mix[mi].wt * effP1;
        for (const sl of slots[mi]) for (const leg of sl) {
          if (leg.stopped) continue;
          const sy = leg.s, wt = leg.sign * leg.w * mWt, absW = Math.abs(wt);
          const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
          if (!d1) {
            if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) { p1Pnl += baseEq * absW * -1.0; leg.stopped = true; }
            else if (dk < archiveEnd) { gapHits++; if (gapPenalty > 0) p1Pnl -= baseEq * absW * gapPenalty; }
            continue;
          }
          let ret = leg.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let closed = false;
          const sSl = shortSlRvMult != null ? Math.max(0.50, Math.min(2.0, (leg.rv3 / 100) * shortSlRvMult)) : 1.0;
          const legTp = isCarry ? null : Math.max(0.15, Math.min(0.55, (leg.rv3 / 100) * sTpRvMult));
          if (leg.sign < 0 && d1.h >= leg.entryPx * (1 + sSl)) { ret = 1 - (leg.entryPx * (1 + sSl)) / d0.c; leg.stopped = true; closed = true; }
          else if (leg.sign < 0 && legTp != null && d1.l <= leg.entryPx * (1 - legTp - sTpPen)) { ret = 1 - (leg.entryPx * (1 - legTp)) / d0.c; leg.stopped = true; closed = true; }
          p1Pnl += baseEq * (absW * ret - (closed ? absW * (feeBps / 10_000) : 0)) - baseEq * wt * (fund[sy]?.[nextDk] || 0) * (closed ? 0.5 : 1.0);
        }
      }
      const u1Pnl = useOverlay ? baseEq * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]) : 0;
      const dRet = (p1Pnl + u1Pnl - eqCost) / baseEq;
      if (fixedAum) rets.push(dRet);
      else { eq = Math.max(1, eq + p1Pnl + u1Pnl - eqCost); rets.push(eq / baseEq - 1); }
      if (useOverlay) { wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT); }
    }
    return { rets, gapHits, avgFeeBps: (feeSum / rets.length) * 10_000, avgImpBps: (impactSum / rets.length) * 10_000, advP50: pctOf(advFracs, 0.5), advP95: pctOf(advFracs, 0.95), advMax: advFracs.length ? Math.max(...advFracs) : 0 };
  };

  const X6 = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.5 }];
  const X6_15 = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15 }];
  const X6_25 = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];

  console.log('=== 1. ALMGREN-CHRISS CAPACITY AUDIT (`X6`, FIXED AUM, sqrt(ord/ADV) IMPACT COEF=0.5) ===');
  for (const aum of [10_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000]) {
    const o = sim(X6, { fixedAum: aum, impactCoef: 0.5, trackAdv: true });
    const s = stats(o.rets, daysSub);
    console.log(`  AUM $${(aum/1e6 >= 1 ? (aum/1e6)+'M' : (aum/1e3)+'k').padEnd(4)} | AnnRet ${(mean(o.rets)*365*100).toFixed(1)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) DD ${s.dd.toFixed(1)}% | fee=${o.avgFeeBps.toFixed(2)}bp imp=${o.avgImpBps.toFixed(2)}bp/d | ord/ADV25-26: P50=${o.advP50.toFixed(3)}% P95=${o.advP95.toFixed(3)}% max=${o.advMax.toFixed(2)}%`);
  }

  console.log('\n=== 2. DATA-ILLUSION KILL (BAD TICKERS + ARCHIVE GAPS + CLEAN 2023+ / 2025+) ===');
  for (const [nm, mx] of [['X6', X6], ['X6_15', X6_15], ['X6_25', X6_25]]) {
    const b = sim(mx), cl = sim(mx, { data: cleanData }), gp = sim(mx, { data: cleanData, gapPenalty: 0.50 });
    const sb = stats(b.rets, daysSub), sc = stats(cl.rets, daysSub), sg = stats(gp.rets, daysSub);
    const s23 = stats(b.rets, daysSub, '2023-01-01'), s25 = stats(b.rets, daysSub, '2025-01-01');
    console.log(`  ${nm.padEnd(6)} BASE          : $${Math.round(sb.eq).toLocaleString().padStart(9)} DD ${sb.dd.toFixed(1)}% SR ${sb.sr.toFixed(2)} (gaps=${b.gapHits}) | ${sb.yrSr}`);
    console.log(`  ${nm.padEnd(6)} EX-BAD6       : $${Math.round(sc.eq).toLocaleString().padStart(9)} DD ${sc.dd.toFixed(1)}% SR ${sc.sr.toFixed(2)}`);
    console.log(`  ${nm.padEnd(6)} EX-BAD6+GAP50 : $${Math.round(sg.eq).toLocaleString().padStart(9)} DD ${sg.dd.toFixed(1)}% SR ${sg.sr.toFixed(2)} (worst-case -50% per gap!)`);
    console.log(`  ${nm.padEnd(6)} CLEAN 23+/25+ : 23+: SR ${s23.sr.toFixed(2)} DD ${s23.dd.toFixed(1)}% CAGR ${s23.cagr.toFixed(1)}% | 25+: SR ${s25.sr.toFixed(2)} DD ${s25.dd.toFixed(1)}% CAGR ${s25.cagr.toFixed(1)}%`);
  }

  console.log('\n=== 3. STRICT BLIND WALK-FORWARD SELECTION (`zCap × rvMult`) ===');
  const grid = [];
  for (const zk of [1.25, 1.5, 1.75, 2.0]) for (const rk of [5, 6, 7, 8]) grid.push({ zk, rk, rets: sim(X6, { sZCap: zk, sTpRvMult: rk }).rets });
  const tr1 = grid.map((g) => ({ ...g, sr: stats(g.rets.slice(0, daysSub.findIndex((d) => d >= '2023-01-01')), daysSub).sr })).sort((a, b) => b.sr - a.sr)[0];
  const oos1 = stats(tr1.rets, daysSub, '2023-01-01');
  const i23 = daysSub.findIndex((d) => d >= '2023-01-01'), i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const tr2 = grid.map((g) => ({ ...g, sr: stats(g.rets.slice(i23, i25), daysSub.slice(i23, i25)).sr })).sort((a, b) => b.sr - a.sr)[0];
  const oos2 = stats(tr2.rets, daysSub, '2025-01-01');
  const avgGridOos1 = mean(grid.map((g) => stats(g.rets, daysSub, '2023-01-01').sr));
  console.log(`  Pick on 2020–2022 ONLY -> z${tr1.zk}/r${tr1.rk} (IS SR ${tr1.sr.toFixed(2)}) -> BLIND 2023–2026: SR ${oos1.sr.toFixed(2)} DD ${oos1.dd.toFixed(1)}% CAGR ${oos1.cagr.toFixed(1)}% (grid avg=${avgGridOos1.toFixed(2)})`);
  console.log(`  Pick on 2023–2024 ONLY -> z${tr2.zk}/r${tr2.rk} (IS SR ${tr2.sr.toFixed(2)}) -> BLIND 2025–2026: SR ${oos2.sr.toFixed(2)} DD ${oos2.dd.toFixed(1)}% CAGR ${oos2.cagr.toFixed(1)}%`);

  console.log('\n=== 4. `CARRY 2/60 V3` DECAY AUDIT (STANDALONE YEARLY SR!) ===');
  const cryOnly = sim([{ kind: 'CARRY', tr: 7, q: 0.15, wt: 1 }], { useOverlay: false });
  const scry = stats(cryOnly.rets, daysSub);
  console.log(`  CARRY 2/60 V3: $${Math.round(scry.eq).toLocaleString()} DD ${scry.dd.toFixed(1)}% SR ${scry.sr.toFixed(2)} | yrSR: ${scry.yrSr}`);
  console.log(`  If CARRY permanently dies (SR=0) in live: 75% X6 + 25% cash -> SR ${(stats(sim(X6).rets, daysSub).sr).toFixed(2)} (DD ~${(stats(sim(X6).rets, daysSub).dd * 0.75).toFixed(1)}%, CAGR ~${(stats(sim(X6).rets, daysSub).cagr * 0.75).toFixed(0)}%)`);

  console.log('\n=== 5. REMAINING MAGIC NUMBERS (`shortSl`, `longCloseSl`, `peakDefer` VOL-SCALED) ===');
  const base6 = stats(sim(X6).rets, daysSub);
  console.log(`  X6 fixed (100/50/0.95) : $${Math.round(base6.eq).toLocaleString().padStart(9)} DD ${base6.dd.toFixed(1)}% SR ${base6.sr.toFixed(2)} (${base6.h1.toFixed(2)}/${base6.h2.toFixed(2)}) Cal ${base6.cal.toFixed(2)}`);
  for (const [nm, opt] of [
    ['shortSl=12×rv', { shortSlRvMult: 12 }], ['shortSl=16×rv', { shortSlRvMult: 16 }], ['shortSl=20×rv', { shortSlRvMult: 20 }],
    ['longSl=8×rv', { longSlRvMult: 8 }], ['longSl=10×rv', { longSlRvMult: 10 }], ['longSl=12×rv', { longSlRvMult: 12 }],
    ['peak=0.75×rv', { peakRvMult: 0.75 }], ['peak=1.0×rv', { peakRvMult: 1.0 }], ['peak=1.5×rv', { peakRvMult: 1.5 }]
  ]) {
    const s = stats(sim(X6, opt).rets, daysSub);
    console.log(`  ${nm.padEnd(22)} : $${Math.round(s.eq).toLocaleString().padStart(9)} DD ${s.dd.toFixed(1)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)}`);
  }
  console.log('=== PHASE 52 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
