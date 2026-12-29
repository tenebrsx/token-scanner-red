/**
 * PHASE 40 — EXACT `SUPER-X2` `7Y` TORTURE TEST OF PHASE 39 WINNERS (`mega_7y`, `760` perps!)
 *
 * Tests Phase 39's 3 orthogonal discoveries INSIDE the exact `computeP1Rankings` (`V2G`) engine:
 *   1. `S1: TICKET_FLOW` (`cvd * log(1 + tsz/K)` + scale-free `cvd * (0.5 + pctRank(tsz))` + `cvd` blend!)
 *   2. `S4: CARRY_ACCEL` (`-(fund_3d - fund_21d)` — funding-crowding de-escalation, `c ≈ -0.04`!)
 *   3. `S_IDIO_MOM_5D` (`+(r5 - btc5d)`), `S_AMIHUD_MOM_3D`, `S_MAX_MOM_10D` (run forward with real SL/fees!)
 *   4. `S_OLD_MINUS_NEW` (`+log(age)` — checks inverse of `S8`!)
 *   5. Full `<= 1.0×` portfolio blends + `lag+2d [S3]`, `PRICE-ONLY`, `50bp/way`, `EX-TOP-10`, `2025-26 BLIND`!
 *   6. Exact pre-fee `eqStart` everywhere — ZERO fee-omission artifacts!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeP1Rankings, computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/mega_7y/1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const corr = (x, y) => {
  const n = Math.min(x.length, y.length); if (n < 20) return 0;
  const mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; cov += a * b; vx += a * a; vy += b * b; }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
};

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, firstDi = {};
  const daySet = new Set();

  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const h = r[2], l = r[3], c = r[4], qv = r[5], tr = Math.max(1, r[6] || 1), tbq = r[7];
      dm[dk] = { h, l, c, qv, tr, tsz: qv / tr, cvd: qv > 0 ? (2 * tbq - qv) / qv : 0, clv: h > l ? (2 * c - h - l) / (h - l) : 0 };
      daySet.add(dk);
    }
    perp[s] = dm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = {};
      for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); }
      fund[s] = fm;
    } catch { fund[s] = {}; }
  }

  const days = [...daySet].sort();
  const syms = Object.keys(perp).filter((s) => s !== 'BTCUSDT');
  const dayIdx = new Map(days.map((d, i) => [d, i]));
  for (const s of syms) { const ks = Object.keys(perp[s]).sort(); firstDi[s] = ks.length ? (dayIdx.get(ks[0]) ?? 0) : 0; }
  const btcCloseByDi = days.map((d) => perp.BTCUSDT?.[d]?.c || 0);
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const poolByDi = new Array(days.length).fill(null);
  const medTszByDi = new Float64Array(days.length).fill(500);

  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], cands = [], tszArr = [];
    for (const s of syms) {
      const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
      let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
      if (qN < 5) continue;
      cands.push([qSum / qN, s]); tszArr.push(r.tsz);
    }
    cands.sort((a, b) => b[0] - a[0]);
    poolByDi[di] = cands.slice(0, 75);
    if (tszArr.length) medTszByDi[di] = Math.max(10, medOf(tszArr));
  }

  const meanWin = (s, di, n, fn) => {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, di - n + 1); k <= di; k++) { const v = fn(s, k); if (Number.isFinite(v)) { sum += v; cnt++; } }
    return cnt >= Math.min(3, n) ? sum / cnt : NaN;
  };

  // Run exact computeP1Rankings sleeve (with optional custom daily signal replacing `cvd`, preserving Multi-EWM + RobZ + √|z| + 1/rv20 + buffer + ChopExit!)
  function simP1Exact(trCount, qFrac, { sigFn, clvW = 0.15, lag = 0, feeBps = 7, priceOnly = false, exTop10 = false, fromDk = '2020-03-01', useBuffer = true }) {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    const rets = [], byYr = {};
    let eq = 10_000, pk = 10_000, maxDd = 0;
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag);
      const dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      let top = poolByDi[sigDi] || [];
      if (exTop10) top = top.slice(10);
      const eqStart = eq; // EXACT pre-fee denominator!
      const histDays = days.slice(Math.max(0, sigDi - 28), sigDi + 1);
      const rows = top.map(([qv7, s]) => {
        const dCvd = {}, dClv = {}, closes = [], highs = [];
        for (let hi = Math.max(0, sigDi - 28); hi <= sigDi; hi++) {
          const d = days[hi], rd = perp[s][d]; if (!rd) continue;
          const v = sigFn(s, hi, rd);
          if (Number.isFinite(v)) dCvd[d] = v;
          dClv[d] = rd.clv; closes.push(rd.c); highs.push(rd.h);
        }
        const curR = perp[s][dk] || perp[s][days[sigDi]];
        return { symbol: s, price: curR?.c || 0, closes, highs, qv7Avg: qv7, dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
      }).filter((r) => r.price > 0);
      const slot = di % trCount, prev = slots[slot];
      const rk = computeP1Rankings(rows, histDays, {
        topN: 75, quantileFrac: qFrac, bufferQuantileFrac: useBuffer ? 0.25 : 0,
        clvWeight: clvW, rvFloorPct: 3.0, betaHedge: false,
        prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.symbol),
        prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.symbol)
      });
      if (rk.ready) {
        const cap = eq / trCount;
        const pMap = new Map(prev.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        const nxt = [...rk.longs, ...rk.shorts].map((x) => ({ symbol: x.symbol, side: x.side, notional: Math.abs(x.sideWeight) * cap }));
        const nMap = new Map(nxt.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        let turn = 0; for (const sy of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(sy) || 0) - (pMap.get(sy) || 0));
        eq -= turn * (feeBps / 10_000);
        slots[slot] = nxt;
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.symbol][dk], d1 = perp[l.symbol][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.side === 'LONG' ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.side === 'SHORT' && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.side === 'LONG' && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          const fRate = priceOnly ? 0 : (fund[l.symbol]?.[nextDk] || 0);
          pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * fRate;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk);
      const dr = eq / eqStart - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    return { eq, maxDd, rets, byYr };
  }

  // Exact daily-signal definitions
  const fCvd = (s, k, r) => r.cvd;
  const fTszLog = (K) => (s, k, r) => r.cvd * Math.log(1 + r.tsz / K);
  const fTszRel = (s, k, r) => r.cvd * Math.log(1 + r.tsz / medTszByDi[k]);
  const fTszSqrt = (s, k, r) => r.cvd * Math.sqrt(Math.max(0.1, r.tsz / medTszByDi[k]));
  const fCarryAcc = (s, k) => {
    const f3 = meanWin(s, k, 3, (ss, ii) => fund[ss]?.[days[ii]]);
    const f21 = meanWin(s, k, 21, (ss, ii) => fund[ss]?.[days[ii]]);
    return (Number.isFinite(f3) && Number.isFinite(f21)) ? -(f3 - f21) : NaN;
  };
  const fIdioMom5 = (s, k) => {
    const a = perp[s][days[Math.max(0, k - 5)]]?.c, b = perp[s][days[k]]?.c;
    const ba = btcCloseByDi[Math.max(0, k - 5)], bb = btcCloseByDi[k];
    return (a > 0 && b > 0 && ba > 0 && bb > 0) ? ((b / a - 1) - (bb / ba - 1)) : NaN;
  };
  const fAmihudMom3 = (s, k, r) => {
    const a = perp[s][days[Math.max(0, k - 3)]]?.c;
    if (!(a > 0) || !(r.c > 0) || !(r.qv > 0)) return NaN;
    const r3 = r.c / a - 1;
    return r3 * Math.log(1 + (Math.abs(r3) * 1e9) / r.qv);
  };
  const fMaxMom10 = (s, k) => {
    const rs = []; for (let j = Math.max(1, k - 9); j <= k; j++) { const a = perp[s][days[j - 1]]?.c, b = perp[s][days[j]]?.c; if (a > 0 && b > 0) rs.push(b / a - 1); }
    return rs.length >= 6 ? Math.max(...rs) / Math.max(0.02, std(rs)) : NaN;
  };
  const fOldAge = (s, k) => Math.log(Math.max(2, k - (firstDi[s] || 0)));

  const stats = (rets) => {
    const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
    let eq = 10_000, pk = 10_000, dd = 0; for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
    return { eq, sr, dd: dd * 100 };
  };
  const b25 = days.slice(startIdx, -1).findIndex((d) => d >= '2025-01-01');
  const print = (nm, r, baseR = null) => {
    const h = Math.floor(r.rets.length / 2);
    const sA = stats(r.rets), s1 = stats(r.rets.slice(0, h)), s2 = stats(r.rets.slice(h)), s25 = stats(r.rets.slice(b25));
    let extra = '';
    if (baseR) {
      const c = corr(baseR.rets, r.rets);
      const bl = stats(baseR.rets.map((x, i) => 0.75 * x + 0.25 * r.rets[i]));
      extra = ` | c:${c.toFixed(2).padStart(5)} | 75/25:SR ${bl.sr.toFixed(2)} DD ${bl.dd.toFixed(1)}%`;
    }
    const yrs = Object.entries(r.byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${nm.padEnd(24)} | $${Math.round(sA.eq).toLocaleString().padStart(9)} | DD ${sA.dd.toFixed(1).padStart(4)}% | SR ${sA.sr.toFixed(2)} (${s1.sr.toFixed(2)}/${s2.sr.toFixed(2)}) 25+:${s25.sr.toFixed(2)}${extra} | ${yrs}`);
  };

  console.log('=== PHASE 40A: EXACT V2G (7T q15%) STANDALONE SLEEVES (7Y, REAL FUNDING, EXACT PRE-FEE eqStart!) ===');
  const rBase = simP1Exact(7, 0.15, { sigFn: fCvd, clvW: 0.15 });
  print('BASE V2G (CVD+CLV15)', rBase);
  const rT500 = simP1Exact(7, 0.15, { sigFn: fTszLog(500), clvW: 0.15 });
  const rT100 = simP1Exact(7, 0.15, { sigFn: fTszLog(100), clvW: 0.15 });
  const rT2000 = simP1Exact(7, 0.15, { sigFn: fTszLog(2000), clvW: 0.15 });
  const rTRel = simP1Exact(7, 0.15, { sigFn: fTszRel, clvW: 0.15 });
  const rTSqrt = simP1Exact(7, 0.15, { sigFn: fTszSqrt, clvW: 0.15 });
  const rT0Clv = simP1Exact(7, 0.15, { sigFn: fTszRel, clvW: 0 });
  const rCarry = simP1Exact(7, 0.15, { sigFn: fCarryAcc, clvW: 0 });
  const rIdio = simP1Exact(7, 0.15, { sigFn: fIdioMom5, clvW: 0 });
  const rAmih = simP1Exact(7, 0.15, { sigFn: fAmihudMom3, clvW: 0 });
  const rMax = simP1Exact(7, 0.15, { sigFn: fMaxMom10, clvW: 0 });
  const rOld = simP1Exact(7, 0.15, { sigFn: fOldAge, clvW: 0 });
  print('TSZ_FLOW K=100 (+CLV15)', rT100, rBase);
  print('TSZ_FLOW K=500 (+CLV15)', rT500, rBase);
  print('TSZ_FLOW K=2000(+CLV15)', rT2000, rBase);
  print('TSZ_REL log(tsz/med)', rTRel, rBase);
  print('TSZ_SQRT √(tsz/med)', rTSqrt, rBase);
  print('TSZ_REL (no CLV)', rT0Clv, rBase);
  print('CARRY_ACCEL (-(f3-f21))', rCarry, rBase);
  print('IDIO_MOM_5D (+(r5-btc))', rIdio, rBase);
  print('AMIHUD_MOM_3D (+r3*ILQ)', rAmih, rBase);
  print('MAX_MOM_10D (+max/rv)', rMax, rBase);
  print('OLD_AGE (+log(age))', rOld, rBase);

  console.log('\n=== PHASE 40B: FULL ENSEMBLE BLENDS & TORTURE GATES (7Y, EXACT PRE-FEE!) ===');
  const rB3 = simP1Exact(3, 0.10, { sigFn: fCvd, clvW: 0.15 });
  const rTRel3 = simP1Exact(3, 0.10, { sigFn: fTszRel, clvW: 0.15 });
  const rTSq3 = simP1Exact(3, 0.10, { sigFn: fTszSqrt, clvW: 0.15 });
  const ensRet = (weightsAndRets) => {
    const n = weightsAndRets[0][1].rets.length;
    const rets = Array.from({ length: n }, (_, i) => weightsAndRets.reduce((s, [w, r]) => s + w * r.rets[i], 0));
    const byYr = {}; const yrKeys = Object.keys(weightsAndRets[0][1].byYr);
    // Approximate yearly from rets directly using days
    let dIdx = 0; for (let di = startIdx; di < days.length - 1; di++) { const y = days[di + 1].slice(0, 4); byYr[y] = (byYr[y] || 1) * (1 + rets[dIdx++]); }
    return { rets, byYr };
  };
  print('ENS BASE (50/50 7T+3T)', ensRet([[0.5, rBase], [0.5, rB3]]));
  print('ENS TSZ_REL (50/50 7+3)', ensRet([[0.5, rTRel], [0.5, rTRel3]]));
  print('ENS TSZ_SQRT (50/50 7+3)', ensRet([[0.5, rTSqrt], [0.5, rTSq3]]));
  print('MIX: 60 BASE + 40 TSZ_R', ensRet([[0.3, rBase], [0.3, rB3], [0.2, rTRel], [0.2, rTRel3]]));
  print('MIX: 50 BASE+25 TSZ+25 C', ensRet([[0.25, rBase], [0.25, rB3], [0.125, rTRel], [0.125, rTRel3], [0.25, rCarry]]));
  print('MIX: 40 B+25 TSZ+20 C+15M', ensRet([[0.2, rBase], [0.2, rB3], [0.125, rTRel], [0.125, rTRel3], [0.2, rCarry], [0.15, rAmih]]));
  print('MIX: 70 BASE + 30 CARRY', ensRet([[0.35, rBase], [0.35, rB3], [0.30, rCarry]]));
  print('MIX: 75 BASE + 25 AMIHUD', ensRet([[0.375, rBase], [0.375, rB3], [0.25, rAmih]]));
  print('MIX: 75 BASE + 25 IDIOM5', ensRet([[0.375, rBase], [0.375, rB3], [0.25, rIdio]]));

  console.log('\n=== PHASE 40C: TORTURE CHECK ON TOP CANDIDATES (lag+2d, PRICE-ONLY, 50bp/way, EX-TOP-10) ===');
  for (const [lbl, opts] of [
    ['lag+2d [S3]',  { lag: 2 }],
    ['PRICE-ONLY',   { priceOnly: true }],
    ['50bp/way',     { feeBps: 50 }],
    ['EX-TOP-10',    { exTop10: true }],
    ['2025-26 BLND', { fromDk: '2025-01-01' }]
  ]) {
    const b = simP1Exact(7, 0.15, { sigFn: fCvd, clvW: 0.15, ...opts });
    const t = simP1Exact(7, 0.15, { sigFn: fTszRel, clvW: 0.15, ...opts });
    const c = simP1Exact(7, 0.15, { sigFn: fCarryAcc, clvW: 0, ...opts });
    const a = simP1Exact(7, 0.15, { sigFn: fAmihudMom3, clvW: 0, ...opts });
    const sb = stats(b.rets), st = stats(t.rets), sc = stats(c.rets), sa = stats(a.rets);
    const bl = stats(b.rets.map((x, i) => 0.45 * x + 0.25 * t.rets[i] + 0.20 * c.rets[i] + 0.10 * a.rets[i]));
    console.log(`  ${lbl.padEnd(13)} | BASE:$${Math.round(sb.eq).toLocaleString().padStart(7)}(${sb.sr.toFixed(2)},${sb.dd.toFixed(0)}%) | TSZ:$${Math.round(st.eq).toLocaleString().padStart(7)}(${st.sr.toFixed(2)},${st.dd.toFixed(0)}%) | CRY:$${Math.round(sc.eq).toLocaleString().padStart(7)}(${sc.sr.toFixed(2)}) | AMI:$${Math.round(sa.eq).toLocaleString().padStart(7)}(${sa.sr.toFixed(2)}) | COMBO:$${Math.round(bl.eq).toLocaleString().padStart(7)}(SR ${bl.sr.toFixed(2)},DD ${bl.dd.toFixed(0)}%)`);
  }
  console.log('=== PHASE 40 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
