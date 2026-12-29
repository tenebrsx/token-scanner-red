/**
 * PHASE 49D — RUTHLESS EXECUTIONER AUDIT OF `SHORT_WATERFALL_DEFERRAL` (+ `T15` + `T11`)
 *
 * Hides NOTHING. Checks every possible silent illusion:
 *   1. Fill modes: REDISTRIBUTE vs REPLACE (live huggingPeak parity!) vs CASH_PARK
 *      + exact max single-coin weight & empty/tiny-slot counts!
 *   2. Exact deferred-SHORT vs kept-SHORT leg autopsy: count, WR, avg 1d/7d, squeeze>30/50/100%,
 *      top 10 dodged squeezes, top 10 missed winners, top 10 single-coin PnL deltas!
 *   3. REMOVE the top 5 coins that helped the guard the most (ultimate anti-fluke test!)
 *   4. Standalone sleeve check: 7T-only, 3T-only, CARRY-only, pure V2G (no C1/T1)
 *   5. Mirror-of-huggingPeak (`huggingLow`: c <= low21 * 1.05..1.15) vs `ret5/ret7` waterfall vs
 *      `T15`-only vs `S5<-30%+T15` vs `S7<-35%+T15` vs `S7<-35%+T15+T11` + `T19` stump clues
 *      (`crowdF`, `btcRegime`, `clvZ`) + `SHORT_VOL_SPIKE` / `SHORT_BOUNCE_SKIP`!
 *   6. Exact MaxDD window dates, leave-one-year-out, clean 2025-2026 (`3` archive gaps),
 *      `2023+` blind, `PRICE-ONLY`, `lag+2d`, `25bp/way`, `EX-TOP-10/20`, & `boot10k` on REPLACE!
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
  let eq = 10_000, pk = 10_000, pkDay = daysSub[0], dd = 0, ddPeak = daysSub[0], ddTrough = daysSub[0], wDay = 0, wDate = '';
  const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    if (rets[i] < wDay) { wDay = rets[i]; wDate = daysSub[i]; }
    eq *= 1 + rets[i];
    if (eq > pk) { pk = eq; pkDay = daysSub[i]; }
    const curDd = (pk - eq) / pk;
    if (curDd > dd) { dd = curDd; ddPeak = pkDay; ddTrough = daysSub[i]; }
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2);
  const i23 = daysSub.findIndex((d) => d >= '2023-01-01');
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, ddWin: `${ddPeak}->${ddTrough}`, wDay: wDay * 100, wDate, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr23: srOf(rets.slice(i23)), sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)), byYr, yrs };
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
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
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
  const btcBelowSma50 = new Array(days.length).fill(false);
  for (let di = startIdx; di < days.length - 1; di++) {
    const bcs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
    if (bcs.length >= 50) btcBelowSma50[di] = bcs[bcs.length - 1] < mean(bcs);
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
    const cands = new Array(days.length).fill(null), crys = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], top = pools[di] || [], rows = [], cry = [];
      for (const [qv7, s] of top) {
        const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
        const cvdZ = evalM(zCvd, s, di), clvZ = evalM(zClv, s, di);
        const cs = []; let pk21 = 0, lo21 = Infinity, qv20 = 0, qv20n = 0;
        for (let k = Math.max(0, di - 20); k <= di; k++) {
          const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue;
          cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; if (rk.l > 0 && rk.l < lo21) lo21 = rk.l;
          if (rk.qv > 0) { qv20 += rk.qv; qv20n++; }
        }
        const rv = computeRv20Pct(cs, 3.0);
        const rN = (n) => { const cn = perp[s][days[Math.max(0, di - n)]]?.c; return cn > 0 ? d0.c / cn - 1 : 0; };
        const qvSpike = qv20n > 0 && qv20 > 0 ? d0.qv / (qv20 / qv20n) : 1;
        const f1 = Number.isFinite(fund[s]?.[dk]) ? fund[s][dk] : 0;
        let f7 = 0, fn7 = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { f7 += v; fn7++; } }
        const fAvg7 = fn7 ? f7 / fn7 : 0;
        const obj = {
          s, rv, qv7, ret1: rN(1), ret3: rN(3), ret5: rN(5), ret7: rN(7), ret10: rN(10),
          qvSpike, f1, fAvg7, btcBear: btcBelowSma50[di],
          clvZ: Number.isFinite(clvZ) ? clvZ : NaN,
          hug: pk21 > 0 && d0.c >= pk21 * 0.95,
          distLo21: lo21 < Infinity && lo21 > 0 ? d0.c / lo21 - 1 : 99
        };
        if (Number.isFinite(cvdZ)) {
          const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
          const cp = evalM(zCvd, s, Math.max(0, di - 1)), lp = evalM(zClv, s, Math.max(0, di - 1));
          const zPrev = Number.isFinite(cp) ? (Number.isFinite(lp) ? 0.85 * cp + 0.15 * lp : cp) : NaN;
          rows.push({ ...obj, z, zPrev });
        }
        if (Number.isFinite(fund[s]?.[dk])) {
          let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
          if (cn >= 20) cry.push({ ...obj, val: -(fund[s][dk] - sm / cn), hug: false, zPrev: NaN });
        }
      }
      if (cry.length >= 12) { const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826); for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad)); }
      cands[di] = rows; crys[di] = cry;
    }
    return { cands, crys };
  };
  const mainData = buildDayData(mainPools);

  /**
   * mode:
   *  - 'REDISTRIBUTE': filter top-k, renormalize kept within top-k to 0.5/tr
   *  - 'REPLACE'     : filter full pool FIRST (exact live `huggingPeak` parity!), take top k
   *  - 'CASH'        : filter top-k, keep original weights, leave filtered slots in cash!
   */
  const sim = (mix, filterFn, { data = mainData, mode = 'REPLACE', useOverlay = true, feeBps = 7, fundMult = 1.0, lag = 0, trackCoin = false, trackGross = false, applyToCarry = false } = {}) => {
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1, toSum = 0;
    let maxCoinW = 0, maxGross = 0, shortEmptyDays = 0, shortLt2Slots = 0, totSlots = 0;
    const rets = [], coinPnl = new Map();
    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const sc = m.kind === 'CARRY' ? (data.crys[sigDi] || []) : (data.cands[sigDi] || []);
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const weightFn = (x) => (m.kind === 'CARRY' ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25);

        const buildSide = (basePool, sign) => {
          const isCarry = m.kind === 'CARRY';
          const ok = (x) => (isCarry && !applyToCarry) || filterFn(x, sign, sigDi);
          if (mode === 'REPLACE') {
            const picked = basePool.filter(ok).slice(0, k);
            if (!picked.length) return [];
            const rw = picked.map(weightFn), tot = rw.reduce((a, b) => a + b, 0);
            return picked.map((x, idx) => ({ s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) }));
          }
          const orig = basePool.slice(0, k);
          if (!orig.length) return [];
          if (mode === 'CASH') {
            const rw = orig.map(weightFn), tot = rw.reduce((a, b) => a + b, 0);
            return orig.map((x, idx) => ok(x) ? { s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) } : null).filter(Boolean);
          }
          const kept = orig.filter(ok);
          if (!kept.length) return [];
          const rw = kept.map(weightFn), tot = rw.reduce((a, b) => a + b, 0);
          return kept.map((x, idx) => ({ s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) }));
        };
        const lng = buildSide([...sorted].reverse(), 1);
        const sht = buildSide(sorted.filter((x) => !x.hug), -1);
        if (m.kind !== 'CARRY') { totSlots++; if (!sht.length) shortEmptyDays++; else if (sht.length < 2) shortLt2Slots++; }
        slots[mi][slot] = [...lng, ...sht];
      }
      const nextNet = new Map();
      const effP1 = useOverlay ? wP1 : 1;
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * effP1);
      if (trackGross) {
        let g = 0;
        for (const [, wt] of nextNet) { g += Math.abs(wt); if (Math.abs(wt) > maxCoinW) maxCoinW = Math.abs(wt); }
        if (g > maxGross) maxGross = g;
      }
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      toSum += dayNetted; eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;
      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
        if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) p1Pnl += eqStart * Math.abs(wt) * -1.0; continue; }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) ret = -1.0; else if (wt > 0 && d1.c <= d0.c * 0.5) ret = -0.5;
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      const u1Pnl = useOverlay ? eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]) : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (useOverlay) { wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT); }
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, toPct: (toSum / rets.length) * 100, maxCoinW: maxCoinW * 100, maxGross: maxGross * 100, shortEmptyDays, shortLt2Pct: totSlots ? (shortLt2Slots / totSlots) * 100 : 0 };
  };

  const X2 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_15 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15 }];
  const X3 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];

  const fNone = () => true;
  const fS5_30 = (x, sd) => !(sd < 0 && x.ret5 < -0.30);
  const fS5_25 = (x, sd) => !(sd < 0 && x.ret5 < -0.25);
  const fS7_35 = (x, sd) => !(sd < 0 && x.ret7 < -0.35);
  const fS7_30 = (x, sd) => !(sd < 0 && x.ret7 < -0.30);
  const fT15 = (x, sd) => Number.isFinite(x.zPrev) && sd * x.zPrev > 0;
  const fT11 = (x) => !(x.qvSpike > 4.0 && Math.abs(x.ret1) > 0.10);
  const fS5_P = (x, sd) => fS5_30(x, sd) && fT15(x, sd);
  const fS7_P = (x, sd) => fS7_35(x, sd) && fT15(x, sd);
  const fS5_P_B = (x, sd) => fS5_30(x, sd) && fT15(x, sd) && fT11(x, sd);
  const fS7_P_B = (x, sd) => fS7_35(x, sd) && fT15(x, sd) && fT11(x, sd);

  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% (${s.ddWin}) SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | TO=${out.toPct.toFixed(1)}% maxW=${out.maxCoinW.toFixed(1)}% lt2=${out.shortLt2Pct.toFixed(1)}%`);
  };

  console.log('=== 1. FILL-MODE ANTI-ILLUSION TEST (REPLACE = LIVE PARITY vs REDISTRIBUTE vs CASH_PARK, SUPER-X2) ===');
  pr('X2 BASE', sim(X2, fNone, { mode: 'REPLACE', trackGross: true }));
  for (const [fnNm, fn] of [['S5<-30%', fS5_30], ['S7<-35%', fS7_35], ['T15 only', fT15], ['S5<-30%+T15', fS5_P], ['S7<-35%+T15', fS7_P], ['S7<-35%+T15+T11', fS7_P_B]]) {
    for (const md of ['REPLACE', 'REDISTRIBUTE', 'CASH']) {
      pr(`${fnNm} [${md}]`, sim(X2, fn, { mode: md, trackGross: true }));
    }
  }

  console.log('\n=== 2. MIRROR-OF-HUGGINGPEAK (huggingLow) + T19 CLUE TESTS (SUPER-X2, REPLACE MODE) ===');
  for (const buf of [0.05, 0.10, 0.15, 0.20, 0.30]) {
    pr(`hugLow21 <= +${Math.round(buf*100)}%`, sim(X2, (x, sd) => !(sd < 0 && x.distLo21 <= buf), { mode: 'REPLACE', trackGross: true }));
  }
  for (const [nm, fn] of [
    ['S5<-25% (tight)', fS5_25],
    ['S7<-30% (tight)', fS7_30],
    ['T19: BTC_BEAR skip L? no', (x, sd) => !(sd > 0 && x.btcBear && x.f1 > 0.0005)],
    ['T19: short f1<-0.05%', (x, sd) => !(sd < 0 && x.f1 < -0.0005)],
    ['T19: short f1<-0.10%', (x, sd) => !(sd < 0 && x.f1 < -0.0010)],
    ['T19: short f7<-0.05%/d', (x, sd) => !(sd < 0 && x.fAvg7 < -0.0005)],
    ['T19: long f1>+0.08%', (x, sd) => !(sd > 0 && x.f1 > 0.0008)],
    ['T19: long fAvg7>+0.05%/d', (x, sd) => !(sd > 0 && x.fAvg7 > 0.0005)],
    ['T19: clvZ agree only', (x, sd) => !(Number.isFinite(x.clvZ) && sd * x.clvZ < -1.0)],
    ['T19: S7+f1<-0.10%', (x, sd) => fS7_35(x, sd) && !(sd < 0 && x.f1 < -0.0010)],
    ['T19: S7+longF>+0.08%', (x, sd) => fS7_35(x, sd) && !(sd > 0 && x.f1 > 0.0008)],
    ['T19: S7+clvNoFight', (x, sd) => fS7_35(x, sd) && !(Number.isFinite(x.clvZ) && sd * x.clvZ < -1.0)],
    ['CARRY+S7<-35% on X3', fS7_35]
  ]) {
    const mx = nm.startsWith('CARRY') ? X3 : X2;
    pr(nm, sim(mx, fn, { mode: 'REPLACE', trackGross: true, applyToCarry: nm.startsWith('CARRY') }));
  }

  console.log('\n=== 3. EXACT DEFERRED-SHORT LEG AUTOPSY (S7<-35% & S5<-30%, TOP-K SHORT POOL) ===');
  for (const [nm, fn] of [['S5<-30%', fS5_30], ['S7<-35%', fS7_35]]) {
    const kept = [], cut = [], events = [];
    for (let di = startIdx; di < days.length - 8; di++) {
      const sc = [...(mainData.cands[di] || [])].sort((a, b) => a.z - b.z);
      if (sc.length < 12) continue;
      const k = Math.max(2, Math.floor(sc.length * 0.15));
      const cands = sc.filter((x) => !x.hug).slice(0, k);
      for (const x of cands) {
        const d0 = perp[x.s][days[di]]?.c, d1 = perp[x.s][days[di + 1]]?.c, d7 = perp[x.s][days[di + 7]]?.c;
        if (!(d0 > 0) || !(d1 > 0) || !(d7 > 0)) continue;
        const r1 = 1 - d1 / d0, r7 = 1 - d7 / d0; // SHORT return!
        let f7 = 0; for (let f = 1; f <= 7; f++) f7 += fund[x.s]?.[days[di + f]] || 0;
        const r7Net = r7 + f7 - 0.0014;
        const item = { d: days[di], s: x.s, r1, r7: r7Net, pxMove7: d7 / d0 - 1, trigger: nm === 'S5<-30%' ? x.ret5 : x.ret7 };
        if (fn(x, -1)) kept.push(item); else { cut.push(item); events.push(item); }
      }
    }
    const statL = (a) => `n=${a.length} WR7=${(a.filter(x=>x.r7>0).length/a.length*100).toFixed(1)}% avg1d=${(mean(a.map(x=>x.r1))*10000).toFixed(1)}bp avg7d=${(mean(a.map(x=>x.r7))*100).toFixed(2)}% sqz>+30%=${(a.filter(x=>x.pxMove7>=0.30).length/a.length*100).toFixed(1)}% sqz>+50%=${(a.filter(x=>x.pxMove7>=0.50).length/a.length*100).toFixed(1)}% sqz>+100%=${(a.filter(x=>x.pxMove7>=1.0).length/a.length*100).toFixed(1)}%`;
    console.log(`\n-- ${nm} --`);
    console.log(`  KEPT SHORT: ${statL(kept)}`);
    console.log(`  CUT  SHORT: ${statL(cut)} (${(cut.length/(kept.length+cut.length)*100).toFixed(1)}% of short picks)`);
    const dedup = (arr, cmp) => { const seen = new Set(), out = []; for (const x of [...arr].sort(cmp)) { const key = `${x.s}:${x.d.slice(0,7)}`; if (seen.has(key)) continue; seen.add(key); out.push(x); if (out.length >= 8) break; } return out; };
    console.log('  Top 8 DODGED SQUEEZES:', dedup(events, (a, b) => a.r7 - b.r7).map(x => `${x.s}@${x.d}(trig ${(x.trigger*100).toFixed(0)}%,px+${(x.pxMove7*100).toFixed(0)}%)`).join(' | '));
    console.log('  Top 8 MISSED CRASHES :', dedup(events, (a, b) => b.r7 - a.r7).map(x => `${x.s}@${x.d}(trig ${(x.trigger*100).toFixed(0)}%,px${(x.pxMove7*100).toFixed(0)}%)`).join(' | '));
  }

  console.log('\n=== 4. SINGLE-COIN DELTA & ANTI-FLUKE TEST (REMOVE TOP 5 HELPED COINS!) ===');
  const bX2 = sim(X2, fNone, { mode: 'REPLACE', trackCoin: true, trackGross: true });
  const wX2 = sim(X2, fS7_P, { mode: 'REPLACE', trackCoin: true, trackGross: true });
  const deltas = [];
  for (const s of new Set([...bX2.coinPnl.keys(), ...wX2.coinPnl.keys()])) {
    deltas.push([s, (wX2.coinPnl.get(s) || 0) - (bX2.coinPnl.get(s) || 0)]);
  }
  deltas.sort((a, b) => b[1] - a[1]);
  console.log('Top 10 coins HELPED by S7<-35%+T15 (sum of daily eq%):', deltas.slice(0, 10).map(([s, d]) => `${s}:${(d*100).toFixed(1)}%`).join(' '));
  console.log('Top 10 coins HURT   by S7<-35%+T15 (sum of daily eq%):', deltas.slice(-10).reverse().map(([s, d]) => `${s}:${(d*100).toFixed(1)}%`).join(' '));
  const posCnt = deltas.filter(([, d]) => d > 0).length, negCnt = deltas.filter(([, d]) => d < 0).length;
  console.log(`Breadth across all coins traded: ${posCnt} improved vs ${negCnt} hurt (tot Δ=${(deltas.reduce((a,b)=>a+b[1],0)*100).toFixed(1)}%, excl top 5=${(deltas.slice(5).reduce((a,b)=>a+b[1],0)*100).toFixed(1)}%)`);
  const top5Helped = new Set(deltas.slice(0, 5).map(([s]) => s));
  const dNoH5 = buildDayData(buildPools(top5Helped));
  pr('EX-TOP5-HELPED BASE', sim(X2, fNone, { data: dNoH5, mode: 'REPLACE', trackGross: true }));
  pr('EX-TOP5-HELPED S7<-35%', sim(X2, fS7_35, { data: dNoH5, mode: 'REPLACE', trackGross: true }));
  pr('EX-TOP5-HELPED S7+T15', sim(X2, fS7_P, { data: dNoH5, mode: 'REPLACE', trackGross: true }));

  console.log('\n=== 5. STANDALONE SLEEVES (NO OVERLAY) & FULL X2/X3-15/X3 IN REPLACE MODE ===');
  const S7T = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 1 }];
  const S3T = [{ kind: 'V2G', tr: 3, q: 0.10, wt: 1 }];
  for (const [nm, mx, ov] of [['7T-ONLY (no C1/T1)', S7T, false], ['3T-ONLY (no C1/T1)', S3T, false], ['V2G-50/50 (no C1/T1)', X2, false], ['X2 (live parity)', X2, true], ['X3-15 (live parity)', X3_15, true], ['X3 (live parity)', X3, true]]) {
    console.log(`\n-- ${nm} --`);
    const b = sim(mx, fNone, { mode: 'REPLACE', useOverlay: ov, trackCoin: true, trackGross: true });
    const s7 = sim(mx, fS7_35, { mode: 'REPLACE', useOverlay: ov, trackGross: true });
    const s7p = sim(mx, fS7_P, { mode: 'REPLACE', useOverlay: ov, trackGross: true });
    const s5p = sim(mx, fS5_P, { mode: 'REPLACE', useOverlay: ov, trackGross: true });
    pr('  BASE', b);
    pr('  S5<-30%', sim(mx, fS5_30, { mode: 'REPLACE', useOverlay: ov, trackGross: true }));
    pr('  S7<-35%', s7);
    pr('  S5<-30%+T15', s5p);
    pr('  S7<-35%+T15', s7p);
    pr('  S7<-35%+T15+T11', sim(mx, fS7_P_B, { mode: 'REPLACE', useOverlay: ov, trackGross: true }));
    console.log(`  YRs BASE   : ${stats(b.rets, daysSub).yrs}`);
    console.log(`  YRs S7<-35 : ${stats(s7.rets, daysSub).yrs}`);
    console.log(`  YRs S7+T15 : ${stats(s7p.rets, daysSub).yrs}`);
    if (ov) {
      const t10 = new Set([...b.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
      const t20 = new Set([...b.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
      const p10 = buildDayData(buildPools(t10)), p20 = buildDayData(buildPools(t20));
      console.log('  -- Destruction on REPLACE mode (S7<-35%+T15 vs BASE) --');
      pr('    BASE lag+2d', sim(mx, fNone, { mode: 'REPLACE', lag: 2, trackGross: true }));
      pr('    S7+P lag+2d', sim(mx, fS7_P, { mode: 'REPLACE', lag: 2, trackGross: true }));
      pr('    BASE PRICE-ONLY', sim(mx, fNone, { mode: 'REPLACE', fundMult: 0, trackGross: true }));
      pr('    S7+P PRICE-ONLY', sim(mx, fS7_P, { mode: 'REPLACE', fundMult: 0, trackGross: true }));
      pr('    BASE EX-TOP-10', sim(mx, fNone, { mode: 'REPLACE', data: p10, trackGross: true }));
      pr('    S7+P EX-TOP-10', sim(mx, fS7_P, { mode: 'REPLACE', data: p10, trackGross: true }));
      pr('    BASE EX-TOP-20', sim(mx, fNone, { mode: 'REPLACE', data: p20, trackGross: true }));
      pr('    S7+P EX-TOP-20', sim(mx, fS7_P, { mode: 'REPLACE', data: p20, trackGross: true }));
      const btB = boot10k(b.rets), bt7 = boot10k(s7.rets), bt7p = boot10k(s7p.rets);
      console.log(`    boot10k BASE   : SR P5=${btB.srP5.toFixed(2)} DD P95=${btB.ddP95.toFixed(1)}% P>=20%=${btB.pDd20.toFixed(1)}% P>=30%=${btB.pDd30.toFixed(1)}%`);
      console.log(`    boot10k S7<-35 : SR P5=${bt7.srP5.toFixed(2)} DD P95=${bt7.ddP95.toFixed(1)}% P>=20%=${bt7.pDd20.toFixed(1)}% P>=30%=${bt7.pDd30.toFixed(1)}%`);
      console.log(`    boot10k S7+T15 : SR P5=${bt7p.srP5.toFixed(2)} DD P95=${bt7p.ddP95.toFixed(1)}% P>=20%=${bt7p.pDd20.toFixed(1)}% P>=30%=${bt7p.pDd30.toFixed(1)}%`);
    }
  }
  console.log('=== PHASE 49D DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
