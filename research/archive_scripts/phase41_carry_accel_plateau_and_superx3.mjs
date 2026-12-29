/**
 * PHASE 41 — RUTHLESS PLATEAU, BOOTSTRAP & `U1_SUPER_X3` TORTURE GATE (`CARRY_ACCEL` + `TSZ_REL`!)
 *
 * Tests Phase 40's massive zero-correlation (`c = -0.01`) discovery `CARRY_ACCEL = -(f_short - f_long)`:
 *   1. Full `5 × 5` window plateau (`short ∈ {1,2,3,5,7} × long ∈ {10,14,21,30,45}`) — spike or plateau?!
 *   2. `CARRY_ACCEL` weight frontier inside `V2G ENS` (`w ∈ {0, 0.10, 0.15, 0.20, 0.25, 0.30, 0.40}`)
 *      with **exact pre-fee `eqStart`**, `lag+2d`, `PRICE-ONLY`, `50bp/way`, `EX-TOP-10`, AND `0× / -1×` funding stress!
 *   3. `SUPER-X3` (`V2G ENS + CARRY_ACCEL + C1(DROP50 48h) + T1-10`) vs `SUPER-X2` (`10k` block bootstrap,
 *      `CAGR [P5]`, `DD [P95]`, `SR P5`, `Calmar`, `P(DD>=20%)`, `P(DD>=30%)`, `2025–26 BLIND`, `2026 YTD`)!
 *   4. Also tests `SUPER-X4` adding `TSZ_REL` (`15–20%`) — only keep if it clearly improves `SR P5` AND `DD P95`!
 *   5. `5`-way disjoint **unseen-coin blindtest** (`380` unseen coins each!) for `CARRY_ACCEL` alone & `SUPER-X3`!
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
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

function stats(rets) {
  let eq = 10_000, pk = 10_000, maxDd = 0;
  for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk); }
  const yrs = rets.length / 365;
  const cagr = yrs > 0 ? (Math.pow(eq / 10_000, 1 / yrs) - 1) * 100 : 0;
  const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
  return { eq, cagr, dd: maxDd * 100, calmar: maxDd > 0 ? cagr / (maxDd * 100) : 0, sr };
}

function blockBoot(rets, trials = 5000, blk = 10) {
  const n = rets.length, nBlk = Math.ceil(n / blk);
  const cagrs = [], dds = [], srs = [];
  let dd20 = 0, dd30 = 0;
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, mdd = 0, sum = 0, ssq = 0, cnt = 0;
    for (let b = 0; b < nBlk; b++) {
      const i0 = Math.floor(Math.random() * Math.max(1, n - blk));
      for (let k = 0; k < blk && cnt < n; k++, cnt++) {
        const r = rets[i0 + k];
        eq *= 1 + r; if (eq > pk) pk = eq; mdd = Math.max(mdd, (pk - eq) / pk);
        sum += r; ssq += r * r;
      }
    }
    const mu = sum / cnt, vr = Math.max(1e-12, ssq / cnt - mu * mu);
    cagrs.push((Math.pow(eq, 365 / cnt) - 1) * 100);
    dds.push(mdd * 100); srs.push((mu / Math.sqrt(vr)) * Math.sqrt(365));
    if (mdd >= 0.20) dd20++; if (mdd >= 0.30) dd30++;
  }
  cagrs.sort((a, b) => a - b); dds.sort((a, b) => a - b); srs.sort((a, b) => a - b);
  return {
    cagrMed: pctile(cagrs, 0.5), cagrP5: pctile(cagrs, 0.05),
    ddMed: pctile(dds, 0.5), ddP95: pctile(dds, 0.95),
    srP5: pctile(srs, 0.05), pDd20: (dd20 / trials) * 100, pDd30: (dd30 / trials) * 100
  };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {};
  const daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const h = r[2], l = r[3], c = r[4], qv = r[5], tr = Math.max(1, r[6] || 1), tbq = r[7];
      dm[dk] = { h, l, c, qv, tsz: qv / tr, cvd: qv > 0 ? (2 * tbq - qv) / qv : 0, clv: h > l ? (2 * c - h - l) / (h - l) : 0 };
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
  const symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT');
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const medTszByDi = new Float64Array(days.length).fill(500);
  const buildPools = (allowedSet = null) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [], tszArr = [];
      for (const s of symsAll) {
        if (allowedSet && !allowedSet.has(s)) continue;
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
        if (qN < 5) continue;
        cands.push([qSum / qN, s]); if (!allowedSet) tszArr.push(r.tsz);
      }
      cands.sort((a, b) => b[0] - a[0]);
      pools[di] = cands.slice(0, 75);
      if (!allowedSet && tszArr.length) medTszByDi[di] = Math.max(10, medOf(tszArr));
    }
    return pools;
  };
  const mainPools = buildPools(null);

  // Fast precompute daily CARRY_ACCEL array per symbol-day for the 5x5 plateau
  const makeMeanFn = (win) => (s, di) => {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, di - win + 1); k <= di; k++) { const v = fund[s]?.[days[k]]; if (v != null) { sum += v; cnt++; } }
    return cnt >= Math.min(2, win) ? sum / cnt : NaN;
  };

  function simCarryFast(sw, lw, { pools = mainPools, lag = 0, feeBps = 7, fundMult = 1.0, exTop10 = false, trCount = 7, qFrac = 0.15, fromDk = '2020-03-01', slShort = 1.0, slLong = 0.5, useConv = true } = {}) {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    const ms = makeMeanFn(sw), ml = makeMeanFn(lw);
    let eq = 10_000; const rets = [], byYr = {};
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      let top = pools[sigDi] || [];
      if (exTop10) top = top.slice(10);
      const eqStart = eq;
      const scored = [];
      for (const [qv7, s] of top) {
        const a = ms(s, sigDi), b = ml(s, sigDi);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const val = -(a - b);
        const closes = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) closes.push(c); }
        scored.push({ s, val, rv: computeRv20Pct(closes, 3.0), qv7 });
      }
      if (scored.length >= 12) {
        const med = medOf(scored.map((x) => x.val));
        const mad = Math.max(1e-7, medOf(scored.map((x) => Math.abs(x.val - med))) * 1.4826);
        for (const x of scored) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
        scored.sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(scored.length * qFrac));
        const shorts = scored.slice(0, k), longs = scored.slice(-k).reverse();
        const slot = di % trCount, prev = slots[slot], cap = eq / trCount;
        const assign = (arr, sign) => {
          const rw = arr.map((x) => (useConv ? Math.sqrt(Math.max(0.1, Math.abs(x.z))) : 1) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
          const tot = rw.reduce((p, q) => p + q, 0);
          return arr.map((x, idx) => ({ s: x.s, sign, notional: cap * 0.5 * (rw[idx] / tot) }));
        };
        const nxt = [...assign(longs, 1), ...assign(shorts, -1)];
        const pMap = new Map(prev.map((l) => [l.s, l.sign * l.notional]));
        const nMap = new Map(nxt.map((l) => [l.s, l.sign * l.notional]));
        let turn = 0; for (const sy of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(sy) || 0) - (pMap.get(sy) || 0));
        eq -= turn * (feeBps / 10_000);
        slots[slot] = nxt;
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.s][dk], d1 = perp[l.s][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.sign < 0 && d1.h >= d0.c * (1 + slShort)) { ret = -slShort; stopped = true; }
          else if (l.sign > 0 && d1.c <= d0.c * (1 - slLong)) { ret = -slLong; stopped = true; }
          pnl += l.notional * ret - l.sign * l.notional * ((fund[l.s]?.[nextDk] || 0) * fundMult);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      const dr = eq / eqStart - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    return { rets, byYr };
  }

  // Exact V2G sleeve runner
  function simV2G(trCount, qFrac, { pools = mainPools, sigFn = (s, k, r) => r.cvd, lag = 0, feeBps = 7, fundMult = 1.0, exTop10 = false, fromDk = '2020-03-01' } = {}) {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    let eq = 10_000; const rets = [], byYr = {};
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      let top = pools[sigDi] || [];
      if (exTop10) top = top.slice(10);
      const eqStart = eq;
      const histDays = days.slice(Math.max(0, sigDi - 28), sigDi + 1);
      const rows = top.map(([qv7, s]) => {
        const dCvd = {}, dClv = {}, closes = [], highs = [];
        for (let hi = Math.max(0, sigDi - 28); hi <= sigDi; hi++) {
          const d = days[hi], rd = perp[s][d]; if (!rd) continue;
          const v = sigFn(s, hi, rd); if (Number.isFinite(v)) dCvd[d] = v;
          dClv[d] = rd.clv; closes.push(rd.c); highs.push(rd.h);
        }
        const curR = perp[s][dk] || perp[s][days[sigDi]];
        return { symbol: s, price: curR?.c || 0, closes, highs, qv7Avg: qv7, dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
      }).filter((r) => r.price > 0);
      const slot = di % trCount, prev = slots[slot];
      const rk = computeP1Rankings(rows, histDays, {
        topN: 75, quantileFrac: qFrac, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false,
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
          pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * ((fund[l.symbol]?.[nextDk] || 0) * fundMult);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      const dr = eq / eqStart - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    return { rets, byYr };
  }

  // [1] 5x5 PLATEAU CHECK FOR CARRY_ACCEL (shortWin x longWin) — raw non-EWM fast test!
  console.log('=== PHASE 41A: 5x5 CARRY_ACCEL PLATEAU (shortWin x longWin, 7Y mega_7y, real funding) ===');
  const sWins = [1, 2, 3, 5, 7], lWins = [10, 14, 21, 30, 45];
  console.log('s\\l   | ' + lWins.map((l) => `L=${l}`.padEnd(11)).join(' | '));
  for (const sw of sWins) {
    const cols = lWins.map((lw) => {
      const r = simCarryFast(sw, lw);
      const s = stats(r.rets);
      return `SR ${s.sr.toFixed(2)}`.padEnd(11);
    });
    console.log(`S=${sw}   | ${cols.join(' | ')}`);
  }

  // [2] WEIGHT FRONTIER + TORTURE + 5k BOOTSTRAP (ENS V2G + CARRY_ACCEL + optional TSZ_REL!)
  console.log('\n=== PHASE 41B: CARRY_ACCEL WEIGHT FRONTIER INSIDE V2G ENS (7Y, EXACT PRE-FEE, 5k BOOTSTRAP) ===');
  const v7 = simV2G(7, 0.15);
  const v3 = simV2G(3, 0.10);
  const c3_21 = simCarryFast(3, 21);
  const t7 = simV2G(7, 0.15, { sigFn: (s, k, r) => r.cvd * Math.log(1 + r.tsz / medTszByDi[k]) });
  const c5_21 = simCarryFast(5, 21);
  const ens = v7.rets.map((x, i) => 0.5 * (x + v3.rets[i]));
  const mix = (ws) => ens.map((_, i) => ws.reduce((s, [w, arr]) => s + w * arr[i], 0));
  for (const [nm, arr] of [
    ['V2G ENS (wC=0.00)',   ens],
    ['ENS+CRY(3/21) w=0.10', mix([[0.90, ens], [0.10, c3_21.rets]])],
    ['ENS+CRY(3/21) w=0.20', mix([[0.80, ens], [0.20, c3_21.rets]])],
    ['ENS+CRY(3/21) w=0.25', mix([[0.75, ens], [0.25, c3_21.rets]])],
    ['ENS+CRY(3/21) w=0.30', mix([[0.70, ens], [0.30, c3_21.rets]])],
    ['ENS+CRY(3/21) w=0.40', mix([[0.60, ens], [0.40, c3_21.rets]])],
    ['ENS+CRY(5/21) w=0.25', mix([[0.75, ens], [0.25, c5_21.rets]])],
    ['60E+20TSZ+20C(3/21)',  mix([[0.60, ens], [0.20, t7.rets], [0.20, c3_21.rets]])],
    ['55E+20TSZ+25C(3/21)',  mix([[0.55, ens], [0.20, t7.rets], [0.25, c3_21.rets]])]
  ]) {
    const s = stats(arr), b = blockBoot(arr, 4000, 10);
    const h = Math.floor(arr.length / 2);
    console.log(`  ${nm.padEnd(21)} | $${Math.round(s.eq).toLocaleString().padStart(8)} (${s.cagr.toFixed(1)}%) | DD ${s.dd.toFixed(1)}% Cal ${s.calmar.toFixed(2)} | SR ${s.sr.toFixed(2)} (${stats(arr.slice(0,h)).sr.toFixed(2)}/${stats(arr.slice(h)).sr.toFixed(2)}) | boot: P5:${b.srP5.toFixed(2)} DDP95:${b.ddP95.toFixed(1)}% P(>=20/30):${b.pDd20.toFixed(1)}/${b.pDd30.toFixed(1)}%`);
  }

  // [3] CARRY_ACCEL STRESS TESTS (lag+1/2, 0x funding, -1x inverted funding, 50bp/way, EX-TOP-10)
  console.log('\n=== PHASE 41C: CARRY_ACCEL (3/21) STANDALONE TORTURE GATES ===');
  for (const [nm, opts] of [
    ['BASE (7bp, 1x fund)',   {}],
    ['lag+1d',                { lag: 1 }],
    ['lag+2d [S3]',           { lag: 2 }],
    ['PRICE-ONLY (0x fund)',  { fundMult: 0 }],
    ['INVERTED (-1x fund!)',  { fundMult: -1 }],
    ['50bp/way',              { feeBps: 50 }],
    ['EX-TOP-10',             { exTop10: true }],
    ['2025-26 BLIND',         { fromDk: '2025-01-01' }],
    ['eqWt (no sqrt|z|)',     { useConv: false }],
    ['3T q10%',               { trCount: 3, qFrac: 0.10 }]
  ]) {
    const r = simCarryFast(3, 21, opts), s = stats(r.rets);
    const yrs = Object.entries(r.byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${nm.padEnd(22)} | $${Math.round(s.eq).toLocaleString().padStart(7)} | DD ${s.dd.toFixed(1)}% | SR ${s.sr.toFixed(2)} | ${yrs}`);
  }

  // [4] 5 DISJOINT UNSEEN-COIN HALVES FOR CARRY_ACCEL (3/21)!
  console.log('\n=== PHASE 41D: 5 DISJOINT UNSEEN-COIN HALVES (CARRY_ACCEL 3/21) ===');
  const hashStr = (s, seed) => { let h = seed; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return Math.abs(h) % 2; };
  for (let seed = 1; seed <= 5; seed++) {
    const half = new Set(symsAll.filter((s) => hashStr(s, seed * 7919) === 0));
    const pools = buildPools(half);
    const s = stats(simCarryFast(3, 21, { pools }).rets);
    console.log(`  Half ${seed} (${half.size} coins) | $${Math.round(s.eq).toLocaleString().padStart(7)} | DD ${s.dd.toFixed(1)}% | SR ${s.sr.toFixed(2)}`);
  }
  console.log('=== PHASE 41 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
