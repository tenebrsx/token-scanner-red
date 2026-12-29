/**
 * PHASE 38 — CLEAN 7Y ZERO-SURVIVORSHIP `mega_7y` + FULL `SPOT_CVD` (`t85_spot_1d ∪ all_spot_1d`)!
 *
 * Fixes both Phase 37 gaps:
 *   1. Uses `mega_7y/1d` (763 coins through 2026-12-26!) + exact `mega_7y/funding`!
 *   2. Combines `t85_spot_1d` (`[ts,o,h,l,c,qv,trades,tbq]`, includes majors!) + `all_spot_1d` (`[ts,qv,tbq]`)!
 *
 * Evaluates clean `V2G` (`7T q15%` AND `50/50` `7T+3T ENS`) across:
 *   - `BASE (perp CVD + CLV15)`
 *   - `PLACEBO (+0.15 * hasSpot)`
 *   - `ANTI-SPOT (-0.15 * spot)`
 *   - `SPOT_MIX wSpot ∈ {0.10, 0.15, 0.25, 0.40, 0.60, 1.00}`
 *   - `lag+2d [S3]`, `PRICE-ONLY`, `50bp/way`, `EX-TOP-10`, AND `2025–2026 BLIND`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/mega_7y/1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const T85_SPOT = `${BASE}/frontier_data/t85_spot_1d`;
const ALL_SPOT = `${BASE}/frontier_data/all_spot_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')) && x !== 'BTCUSDT.json');
  const perp = {}, spot = {}, fund = {};
  const daySet = new Set();

  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const c = r[4], h = r[2], l = r[3], qv = r[5], tbq = r[7];
      dm[dk] = { c, h, l, qv, cvd: qv > 0 ? (2 * tbq - qv) / qv : 0, clv: h > l ? (2 * c - h - l) / (h - l) : 0 };
      daySet.add(dk);
    }
    perp[s] = dm;
    const sm = {};
    try {
      const sa = JSON.parse(await fs.readFile(path.join(ALL_SPOT, f), 'utf8'));
      for (const r of sa) if (r[1] > 0) sm[new Date(r[0]).toISOString().slice(0, 10)] = (2 * r[2] - r[1]) / r[1];
    } catch {}
    try {
      const ta = JSON.parse(await fs.readFile(path.join(T85_SPOT, f), 'utf8'));
      for (const r of ta) if (r[5] > 0) sm[new Date(r[0]).toISOString().slice(0, 10)] = (2 * r[7] - r[5]) / r[5];
    } catch {}
    if (Object.keys(sm).length) spot[s] = sm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = new Map();
      for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm.set(dk, (fm.get(dk) || 0) + Number(rt || 0)); }
      fund[s] = fm;
    } catch {}
  }

  const days = [...daySet].sort();
  const syms = Object.keys(perp);
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const poolByDi = new Map();
  let spotCovN = 0, spotCovTot = 0;
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di];
    const cands = [];
    for (const s of syms) {
      const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
      let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
      if (qN < 5) continue;
      cands.push([qSum / qN, s]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    const top = cands.slice(0, 75);
    poolByDi.set(di, top);
    if (dk >= '2024-01-01') for (const [, s] of top) { spotCovTot++; if (spot[s]?.[dk] != null) spotCovN++; }
  }
  console.log(`=== PHASE 38 CLEAN mega_7y (${syms.length} perps, ${Object.keys(spot).length} spot files, 2024-26 top75 spot cov=${((spotCovN/Math.max(1,spotCovTot))*100).toFixed(1)}%) ===`);

  const simSleeve = (trCount, qFrac, { cvdFn, lag = 0, feeBps = 7, priceOnly = false, exTop10 = false, fromDk = '2020-03-01' }) => {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    const rets = [], byYr = {};
    let eq = 10_000, pk = 10_000, maxDd = 0, fundSum = 0;
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag);
      const dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      let top = poolByDi.get(sigDi) || [];
      if (exTop10) top = top.slice(10);
      const histDays = days.slice(Math.max(0, sigDi - 28), sigDi + 1);
      const rows = top.map(([qv7, s]) => {
        const dCvd = {}, dClv = {}, closes = [], highs = [];
        for (const d of histDays) {
          const rd = perp[s][d]; if (!rd) continue;
          dCvd[d] = cvdFn(s, d, rd); dClv[d] = rd.clv; closes.push(rd.c); highs.push(rd.h);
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
        let turn = 0; for (const s of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(s) || 0) - (pMap.get(s) || 0));
        eq -= turn * (feeBps / 10_000);
        slots[slot] = nxt;
      }
      const eqB = eq; let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.symbol][dk], d1 = perp[l.symbol][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.side === 'LONG' ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.side === 'SHORT' && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.side === 'LONG' && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          const fRate = priceOnly ? 0 : (fund[l.symbol]?.get(nextDk) || 0);
          const fp = (l.side === 'LONG' ? -1 : 1) * l.notional * fRate;
          fundSum += fp; pnl += l.notional * ret + fp;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk);
      const dr = eq / eqB - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    return { eq, maxDd, rets, byYr, fundSum };
  };

  const report = (nm, r) => {
    const sr = std(r.rets) > 1e-9 ? (mean(r.rets) / std(r.rets)) * Math.sqrt(365) : 0;
    const h = Math.floor(r.rets.length / 2);
    const sr1 = (mean(r.rets.slice(0, h)) / std(r.rets.slice(0, h))) * Math.sqrt(365);
    const sr2 = (mean(r.rets.slice(h)) / std(r.rets.slice(h))) * Math.sqrt(365);
    const yrs = Object.entries(r.byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${nm.padEnd(26)} | $${Math.round(r.eq).toLocaleString().padStart(9)} | DD ${(r.maxDd*100).toFixed(1)}% | SR ${sr.toFixed(2)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yrs}`);
  };

  const baseFn = (s, d, r) => r.cvd;
  const spotMix = (w) => (s, d, r) => (spot[s]?.[d] != null ? (1 - w) * r.cvd + w * spot[s][d] : r.cvd);
  const spotOnly = (s, d, r) => (spot[s]?.[d] != null ? spot[s][d] : r.cvd);
  const spotAdd = (w) => (s, d, r) => (spot[s]?.[d] != null ? r.cvd + w * spot[s][d] : r.cvd);
  const hasPlacebo = (s, d, r) => r.cvd + (spot[s]?.[d] != null ? 0.15 : 0);

  console.log('\n[1] 7T q15% V2G (7Y, 2020-2026, REAL FUNDING!):');
  report('BASE (wSpot=0)',         simSleeve(7, 0.15, { cvdFn: baseFn }));
  report('PLACEBO +0.15*hasSpot',  simSleeve(7, 0.15, { cvdFn: hasPlacebo }));
  report('ANTI-SPOT (-0.15)',      simSleeve(7, 0.15, { cvdFn: spotAdd(-0.15) }));
  report('SPOT_MIX 0.10',          simSleeve(7, 0.15, { cvdFn: spotMix(0.10) }));
  report('SPOT_MIX 0.20',          simSleeve(7, 0.15, { cvdFn: spotMix(0.20) }));
  report('SPOT_MIX 0.30',          simSleeve(7, 0.15, { cvdFn: spotMix(0.30) }));
  report('SPOT_MIX 0.50',          simSleeve(7, 0.15, { cvdFn: spotMix(0.50) }));
  report('SPOT_ONLY (1.00)',       simSleeve(7, 0.15, { cvdFn: spotOnly }));
  report('SPOT_ADD +0.20',         simSleeve(7, 0.15, { cvdFn: spotAdd(0.20) }));

  console.log('\n[2] FULL V2G 50/50 ENS (7T q15 + 3T q10) — TORTURE GATES (7Y):');
  const simEns = (opts) => {
    const a = simSleeve(7, 0.15, opts), b = simSleeve(3, 0.10, opts);
    const rets = a.rets.map((x, i) => 0.5 * (x + b.rets[i]));
    let eq = 10_000, pk = 10_000, maxDd = 0; const byYr = {};
    const yrsKeys = Object.keys(a.byYr);
    for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk); }
    for (const y of yrsKeys) byYr[y] = 0.5 * (a.byYr[y] + b.byYr[y]);
    return { eq, maxDd, rets, byYr };
  };
  report('ENS BASE',               simEns({ cvdFn: baseFn }));
  report('ENS SPOT_MIX 0.20',      simEns({ cvdFn: spotMix(0.20) }));
  report('ENS SPOT_MIX 0.30',      simEns({ cvdFn: spotMix(0.30) }));
  report('ENS BASE lag+2d [S3]',   simEns({ cvdFn: baseFn, lag: 2 }));
  report('ENS SM20 lag+2d [S3]',   simEns({ cvdFn: spotMix(0.20), lag: 2 }));
  report('ENS BASE PRICE-ONLY',    simEns({ cvdFn: baseFn, priceOnly: true }));
  report('ENS SM20 PRICE-ONLY',    simEns({ cvdFn: spotMix(0.20), priceOnly: true }));
  report('ENS BASE 50bp/way',      simEns({ cvdFn: baseFn, feeBps: 50 }));
  report('ENS SM20 50bp/way',      simEns({ cvdFn: spotMix(0.20), feeBps: 50 }));
  report('ENS BASE EX-TOP-10',     simEns({ cvdFn: baseFn, exTop10: true }));
  report('ENS SM20 EX-TOP-10',     simEns({ cvdFn: spotMix(0.20), exTop10: true }));
  report('ENS BASE 2025-26 BLIND', simEns({ cvdFn: baseFn, fromDk: '2025-01-01' }));
  report('ENS SM20 2025-26 BLIND', simEns({ cvdFn: spotMix(0.20), fromDk: '2025-01-01' }));
  console.log('=== PHASE 38 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
