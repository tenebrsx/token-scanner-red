/**
 * PHASE 51B — EXECUTIONER DESTRUCTION OF DIMENSIONLESS `V5` (`S7 z < -1.5σ` + `sTP = 6×rv20`)
 *
 * Checks:
 *   1. Full 30-cell 2D plateau (`zCap ∈ {1.0..2.5, fixed35}` × `rvMult ∈ {4,5,6,7,8,fixed35}`)
 *   2. Exact `skip%`, `avg cash%`, `avg/max net%`, & `2022` bear-market safety!
 *   3. Full destruction battery (`pen=0/2/5%`, `lag+2d`, `PRICE-ONLY`, `25bp/way`, `EX-TOP-10/20`,
 *      `boot10k`, `DSR M=3500`, year-by-year) for `X6` (`V5`) vs `X5` (`V4`) & `X6_15` vs `X5_15`!
 *   4. Independent blind-universe `1h` verification on `223` unseen `2025–2026` listings (`6×rv20` vs `35%`)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const UNSEEN_DIR = path.join(BASE, 'unseen_2025_2026_listings');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function normInv(p) { const c = [2.515517, 0.802853, 0.010328], d = [1.432788, 0.189269, 0.001308]; const q = p < 0.5 ? p : 1 - p; const t = Math.sqrt(-2 * Math.log(q)); const z = t - (c[0] + t * (c[1] + t * c[2])) / (1 + t * (d[0] + t * (d[1] + t * d[2]))); return p < 0.5 ? -z : z; }
function computeDsr(rets, M = 3500) {
  const n = rets.length, m = mean(rets), s = std(rets); if (n < 30 || s < 1e-9) return 0;
  const srD = m / s, skew = rets.reduce((a, r) => a + Math.pow((r - m) / s, 3), 0) / n, kurt = rets.reduce((a, r) => a + Math.pow((r - m) / s, 4), 0) / n;
  const em = 0.5772156649, srStarD = (1 / Math.sqrt(n - 1)) * ((1 - em) * normInv(1 - 1 / M) + em * normInv(1 - 1 / (M * Math.E)));
  return normCdf(((srD - srStarD) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - skew * srD + ((kurt - 1) / 4) * srD * srD))) * 100;
}
function stats(rets, daysSub) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  for (let i = 0; i < rets.length; i++) { eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]); }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2), i23 = daysSub.findIndex((d) => d >= '2023-01-01'), i25 = daysSub.findIndex((d) => d >= '2025-01-01'), i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr23: srOf(rets.slice(i23)), sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)), yrs };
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
  return { srP5: srs[Math.floor(trials * 0.05)], ddP95: dds[Math.floor(trials * 0.95)], pDd30: (dds.filter((x) => x >= 30).length / trials) * 100 };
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
        const ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
        const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
        rows.push({ s, c: d0.c, z, rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), hug: pk21 > 0 && d0.c >= pk21 * 0.95 });
      }
      cands[di] = rows;
    }
    return { cands, pools };
  };
  const mainData = buildDayData(mainPools);

  const sim = (mix, opt = {}) => {
    const {
      data = mainData, sCap = 0.35, sZCap = null, sTpWick = 0.35, sTpRvMult = null, sTpPen = 0.02,
      carryZCap = null, feeBps = 7, fundMult = 1.0, lag = 0, trackCoin = false
    } = opt;
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1, skipCnt = 0, sPickCnt = 0, netSum = 0, netMax = 0, cashSum = 0, tpHits = 0;
    const rets = [], coinPnl = new Map();
    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      const bScale = Math.min(1.0, 4.0 / Math.max(1.5, btcRv20[sigDi]));
      for (let mi = 0; mi < mix.length; mi++) for (let sl = 0; sl < slots[mi].length; sl++) {
        if (sl === di % mix[mi].tr) continue;
        for (const leg of slots[mi][sl]) { if (!leg.stopped && leg.sign > 0) { const px = perp[leg.s][dk]?.c; if (px > 0 && leg.entryPx > 0 && px / leg.entryPx - 1 <= -0.50) leg.stopped = true; } }
      }
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, isCarry = m.kind === 'CARRY';
        let sc = [];
        if (isCarry) {
          const top = data.pools[sigDi] || [], cry = [];
          for (const [qv7, s] of top) {
            const d0 = perp[s][days[sigDi]]; if (!d0 || !(d0.c > 0)) continue;
            let fS = 0, fCn = 0; for (let k = Math.max(0, sigDi - 1); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { fS += v; fCn++; } }
            let sS = 0, sCn = 0; for (let k = Math.max(0, sigDi - 59); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sS += v; sCn++; } }
            if (fCn < 2 || sCn < 20) continue;
            const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            const c7 = perp[s][days[Math.max(0, sigDi - 7)]]?.c;
            const rv3 = computeRv20Pct(cs, 3.0), ret7 = c7 > 0 ? d0.c / c7 - 1 : 0;
            cry.push({ s, c: d0.c, val: -(fS / fCn - sS / sCn), rv3, qv7, ret7, ret7Z: ret7 / ((rv3 / 100) * Math.sqrt(7)), hug: false });
          }
          if (cry.length >= 12) { const rv = cry.map((x) => x.val), med = medOf(rv), mad = Math.max(1e-7, medOf(rv.map((v) => Math.abs(v - med))) * 1.4826); for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad)); sc = cry; }
        } else sc = data.cands[sigDi] || [];
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const ok = (x, sign) => {
          if (sign > 0) return true;
          if (isCarry) return carryZCap != null ? x.ret7Z >= -carryZCap : x.ret7 >= -0.35;
          return sZCap != null ? x.ret7Z >= -sZCap : x.ret7 >= -sCap;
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
          return pb.map((x, idx) => {
            if (!isCarry && sign < 0) { sPickCnt++; if (!ok(x, sign)) skipCnt++; }
            return ok(x, sign) ? { s: x.s, sign, w: (0.5 * bScale / m.tr) * (rw[idx] / tot), entryPx: perp[x.s][dk]?.c || x.c, rv3: x.rv3, stopped: false } : null;
          }).filter(Boolean);
        };
        slots[mi][slot] = [...pickSide([...sorted].reverse(), 1, prevL), ...pickSide(sorted.filter((x) => !x.hug), -1, prevS)];
      }
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) if (!l.stopped) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
      if (true) for (const [sy, nw] of [...nextNet.entries()]) { const pw = prevNet.get(sy) || 0; if (pw * nw > 0 && Math.abs(nw - pw) < 0.005) nextNet.set(sy, pw); }
      let gross = 0, net = 0; for (const [, wt] of nextNet) { gross += Math.abs(wt); net += wt; }
      netSum += net; if (Math.abs(net) > netMax) netMax = Math.abs(net); cashSum += Math.max(0, wP1 - gross);
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;
      let p1Pnl = 0;
      for (let mi = 0; mi < mix.length; mi++) {
        const isCarry = mix[mi].kind === 'CARRY', mWt = mix[mi].wt * wP1;
        for (const sl of slots[mi]) for (const leg of sl) {
          if (leg.stopped) continue;
          const sy = leg.s, wt = leg.sign * leg.w * mWt, absW = Math.abs(wt);
          const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
          if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) { const dp = eqStart * absW * -1.0; p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart); leg.stopped = true; } continue; }
          let ret = leg.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let closed = false;
          const legTp = isCarry ? null : (sTpRvMult != null ? Math.max(0.15, Math.min(0.55, (leg.rv3 / 100) * sTpRvMult)) : sTpWick);
          if (leg.sign < 0 && d1.h >= leg.entryPx * 2.0) { ret = 1 - (leg.entryPx * 2.0) / d0.c; leg.stopped = true; closed = true; }
          else if (leg.sign < 0 && legTp != null && d1.l <= leg.entryPx * (1 - legTp - sTpPen)) { ret = 1 - (leg.entryPx * (1 - legTp)) / d0.c; leg.stopped = true; closed = true; tpHits++; }
          const dp = eqStart * (absW * ret - (closed ? absW * (feeBps / 10_000) : 0)) - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult) * (closed ? 0.5 : 1.0);
          p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
        }
      }
      const u1Pnl = eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]);
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, skipPct: sPickCnt ? (skipCnt / sPickCnt) * 100 : 0, netAvg: (netSum / rets.length) * 100, netMax: netMax * 100, cashAvg: (cashSum / rets.length) * 100, tpHits };
  };

  const X = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.5 }];
  const X15 = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15 }];
  const X25 = [{ kind: 'V', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];

  console.log('=== 1. FULL 30-CELL 2D PLATEAU (`zCap × rvMult`, pen=2%) ===');
  const bX5 = sim(X, { trackCoin: true });
  const x5St = stats(bX5.rets, daysSub);
  console.log(`X5 ANCHOR (S7<-35%, TP35w): $${Math.round(x5St.eq).toLocaleString()} DD ${x5St.dd.toFixed(1)}% SR ${x5St.sr.toFixed(2)} (${x5St.h1.toFixed(2)}/${x5St.h2.toFixed(2)}) skip=${bX5.skipPct.toFixed(1)}% net=${bX5.netAvg.toFixed(1)}%(m${bX5.netMax.toFixed(0)}%)`);
  let wins = 0;
  for (const zk of [1.0, 1.25, 1.5, 1.75, 2.0, 2.5]) {
    for (const rk of [4, 5, 6, 7, 8]) {
      const o = sim(X, { sZCap: zk, sTpRvMult: rk });
      const s = stats(o.rets, daysSub);
      const ok = s.sr > x5St.sr && s.h1 >= x5St.h1 - 0.02 && s.h2 > x5St.h2;
      if (ok) wins++;
      process.stdout.write(`z${zk}/r${rk}:${s.sr.toFixed(2)}/${s.dd.toFixed(0)}d${ok?'★':' '} `);
    }
    console.log('');
  }
  console.log(`Cells beating X5 (SR>${x5St.sr.toFixed(2)}, H2>${x5St.h2.toFixed(2)}): ${wins}/30`);

  console.log('\n=== 2. FULL DESTRUCTION: `V5` (`z<-1.5σ, TP=6×rv20`) vs `V4` (`X5`) ===');
  const t10 = new Set([...bX5.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const t20 = new Set([...bX5.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
  const p10 = buildDayData(buildPools(t10)), p20 = buildDayData(buildPools(t20));
  for (const [nm, mx, opt] of [
    ['X5 (V4: -35%, 35w p2%)', X, {}],
    ['X6 (V5: -1.5σ, 6rv p2%)', X, { sZCap: 1.5, sTpRvMult: 6 }],
    ['X6 (V5: -1.5σ, 6rv p0%)', X, { sZCap: 1.5, sTpRvMult: 6, sTpPen: 0 }],
    ['X6 (V5: -1.5σ, 6rv p5%)', X, { sZCap: 1.5, sTpRvMult: 6, sTpPen: 0.05 }],
    ['X6 (V5: -1.75σ, 6rv p2%)', X, { sZCap: 1.75, sTpRvMult: 6 }],
    ['X5_15 (V4+C2/60 p2%)', X15, {}],
    ['X6_15 (V5+C2/60 p2%)', X15, { sZCap: 1.5, sTpRvMult: 6, carryZCap: 1.5 }],
    ['X6_25 (V5+C2/60 p2%)', X25, { sZCap: 1.5, sTpRvMult: 6, carryZCap: 1.5 }]
  ]) {
    const o = sim(mx, opt), s = stats(o.rets, daysSub), bt = boot10k(o.rets), dsr = computeDsr(o.rets, 3500);
    console.log(`${nm.padEnd(26)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} DSR=${dsr.toFixed(0)}% P5=${bt.srP5.toFixed(2)} P95DD=${bt.ddP95.toFixed(1)}% P30=${bt.pDd30.toFixed(1)}% | sk=${o.skipPct.toFixed(1)}% net=${o.netAvg.toFixed(1)}%(m${o.netMax.toFixed(0)}%) | ${s.yrs}`);
    if (nm.includes('X5 (V4:') || nm.includes('X6 (V5: -1.5σ, 6rv p2%)') || nm.includes('X6_15') || nm.includes('X6_25')) {
      const l2 = stats(sim(mx, { ...opt, lag: 2 }).rets, daysSub);
      const po = stats(sim(mx, { ...opt, fundMult: 0 }).rets, daysSub);
      const f25 = stats(sim(mx, { ...opt, feeBps: 25 }).rets, daysSub);
      const e10 = stats(sim(mx, { ...opt, data: p10 }).rets, daysSub);
      const e20 = stats(sim(mx, { ...opt, data: p20 }).rets, daysSub);
      console.log(`  STRESS: lag2=${l2.sr.toFixed(2)}/${l2.dd.toFixed(0)}d | PO=${po.sr.toFixed(2)}/26:${po.sr26.toFixed(2)} | 25bp=${f25.sr.toFixed(2)}/${f25.dd.toFixed(0)}d | EX10=${e10.sr.toFixed(2)}/${e10.dd.toFixed(0)}d | EX20=${e20.sr.toFixed(2)}/${e20.dd.toFixed(0)}d`);
    }
  }

  console.log('\n=== 3. BLIND-UNIVERSE 223 UNSEEN `2025–2026` `1h` CHECK: `6×rv20` vs `35%` & `z<-1.5σ` ===');
  const kDir = path.join(UNSEEN_DIR, 'klines1h'), fDir = path.join(UNSEEN_DIR, 'funding');
  const uFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  const eps = [];
  for (const f of uFiles) {
    const bars = JSON.parse(await fs.readFile(path.join(kDir, f), 'utf8'));
    if (bars.length < 24 * 28) continue;
    let fa = []; try { fa = JSON.parse(await fs.readFile(path.join(fDir, f), 'utf8')); } catch {}
    const fm = new Map(); for (const [ts, rt] of fa) { const h = Math.floor(Number(ts) / 3_600_000) * 3_600_000; fm.set(h, (fm.get(h) || 0) + Number(rt || 0)); }
    for (let i = 24 * 21; i < bars.length - 168; i += 24 * 7) {
      let qv24 = 0; for (let k = i - 23; k <= i; k++) qv24 += bars[k][6] || 0;
      if (qv24 < 3e6) continue;
      const dCloses = []; for (let d = 20; d >= 0; d--) dCloses.push(bars[i - d * 24][4]);
      const rv3 = computeRv20Pct(dCloses, 3.0);
      const ret7 = bars[i][4] / bars[i - 168][4] - 1;
      const ret7Z = ret7 / ((rv3 / 100) * Math.sqrt(7));
      eps.push({ bars, fm, i, rv3, ret7, ret7Z });
    }
  }
  const evalU = (nm, sub, tpFn) => {
    const rs = []; let tps = 0, sls = 0;
    for (const e of sub) {
      const entry = e.bars[e.i][4], tp = tpFn(e);
      let exitPx = e.bars[e.i + 168][4], fSum = 0;
      for (let j = e.i + 1; j <= e.i + 168; j++) {
        const [ts, , h, l] = e.bars[j], hr = Math.floor(Number(ts) / 3_600_000) * 3_600_000;
        if (h >= entry * 2.0) { exitPx = entry * 2.0; sls++; fSum += (e.fm.get(hr) || 0) * 0.5; break; }
        if (tp != null && l <= entry * (1 - tp)) { exitPx = entry * (1 - tp); tps++; fSum += (e.fm.get(hr) || 0) * 0.5; break; }
        fSum += e.fm.get(hr) || 0;
      }
      rs.push((1 - exitPx / entry) + fSum - 0.0014);
    }
    console.log(`  ${nm.padEnd(32)} | n=${String(sub.length).padStart(4)} avg7d=${(mean(rs)*100>=0?'+':'')}${(mean(rs)*100).toFixed(2)}% WR=${(rs.filter(x=>x>0).length/rs.length*100).toFixed(1)}% SL=${sls} TP=${tps}`);
  };
  const keptF = eps.filter((e) => e.ret7 >= -0.35), keptZ = eps.filter((e) => e.ret7Z >= -1.5);
  evalU('Fixed r7>=-35% · HOLD 7d', keptF, () => null);
  evalU('Fixed r7>=-35% · sTP 35%', keptF, () => 0.35);
  evalU('Fixed r7>=-35% · sTP 6×rv20', keptF, (e) => Math.max(0.15, Math.min(0.55, (e.rv3 / 100) * 6)));
  evalU('Vol z>=-1.5σ · HOLD 7d', keptZ, () => null);
  evalU('Vol z>=-1.5σ · sTP 6×rv20', keptZ, (e) => Math.max(0.15, Math.min(0.55, (e.rv3 / 100) * 6)));
  console.log('=== PHASE 51B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
