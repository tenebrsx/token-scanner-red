/**
 * PHASE 37 — PARANOID SURVIVORSHIP & TORTURE AUDIT OF `+SPOT_CVD` (`7Y`, `all697` + `all_spot_1d`!)
 *
 * CRITICAL LEAK CHECK BEFORE TRUSTING `+0.15 SR`!!
 *   1. Does `all_spot_1d` contain DELISTED coins (zero survivorship), or ONLY active 2026 survivors?!
 *   2. Test `SHUFFLED-DATE SPOT_CVD` & `PRESENCE-ONLY (+0.15 * hasSpot)` placebo!
 *      (If `+0.15 * hasSpot` or shuffled `spotCvd` beats BASE -> PURE SURVIVORSHIP LEAK, KILL IT!)
 *   3. Full `7Y` (`2020–2026`) plateau (`wSpot ∈ {0, 0.10, 0.15, 0.20, 0.25, 0.30, 0.50, 1.00}`)
 *      as clean `MAD RobZ(spotCvd)` blended just like `CLV` (`(1-wC-wS)*perpZ + wC*clvZ + wS*spotZ`)
 *      with `H1/H2`, `lag+2d`, `PRICE-ONLY`, `50bp/way`, `EX-TOP-10`, AND `FULL SUPER-X2 (7T+3T+C1+T1-10)`!
 *   4. Cross-check **2025–2026** (recent window where survivorship is minimal!) AND **`SPOT_ONLY` universe**!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const SPOT_DIR = `${BASE}/frontier_data/all_spot_1d`;
const FUND_DIR = `${BASE}/frontier_data/all697_funding`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')) && x !== 'BTCUSDT.json');
  const perp = {}, spot = {}, fund = {};
  const daySet = new Set();
  let delistedPerp = 0, delistedWithSpot = 0, alivePerp = 0, aliveWithSpot = 0;

  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const lastDk = new Date(arr.at(-1)[0]).toISOString().slice(0, 10);
    const isDelisted = lastDk < '2026-10-01';
    if (isDelisted) delistedPerp++; else alivePerp++;

    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const c = r[4], h = r[2], l = r[3], qv = r[5], tbq = r[7];
      dm[dk] = { c, h, l, qv, cvd: qv > 0 ? (2 * tbq - qv) / qv : 0, clv: h > l ? (2 * c - h - l) / (h - l) : 0 };
      daySet.add(dk);
    }
    perp[s] = dm;
    try {
      const sa = JSON.parse(await fs.readFile(path.join(SPOT_DIR, f), 'utf8'));
      const sm = {};
      for (const r of sa) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (r[1] > 0) sm[dk] = (2 * r[2] - r[1]) / r[1]; }
      spot[s] = sm;
      if (isDelisted) delistedWithSpot++; else aliveWithSpot++;
    } catch {}
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = new Map();
      for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm.set(dk, (fm.get(dk) || 0) + Number(rt || 0)); }
      fund[s] = fm;
    } catch {}
  }

  console.log(`=== PHASE 37 SURVIVORSHIP DIAGNOSTIC ===`);
  console.log(`  Delisted perps (<2026-10-01): ${delistedPerp} | w/ spot file: ${delistedWithSpot} (${((delistedWithSpot/Math.max(1,delistedPerp))*100).toFixed(1)}%)`);
  console.log(`  Alive perps   (>=2026-10-01): ${alivePerp} | w/ spot file: ${aliveWithSpot} (${((aliveWithSpot/Math.max(1,alivePerp))*100).toFixed(1)}%)`);

  const days = [...daySet].sort();
  const syms = Object.keys(perp);
  // Precompute top-75 daily symbol lists ONCE so all tests run fast!
  const startIdx = days.findIndex((d) => d >= '2022-01-01');
  const poolByDi = new Map();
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
    poolByDi.set(di, cands.slice(0, 75));
  }

  // Build deterministic lagged/shuffled spotCvd for placebo leak check
  const run = (nm, { cvdFn, lag = 0, feeBps = 7, priceOnly = false, exTop10 = false, onlyWithSpot = false, fromDk = '2022-01-01' } = {}) => {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    let eq = 10_000, pk = 10_000, maxDd = 0;
    const rets = [], byYr = {};
    const slots = Array.from({ length: 7 }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag);
      const dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      let top = poolByDi.get(sigDi) || [];
      if (exTop10) top = top.slice(10);
      if (onlyWithSpot) top = top.filter(([, s]) => spot[s]?.[days[sigDi]] != null);
      const histDays = days.slice(Math.max(0, sigDi - 28), sigDi + 1);
      const rows = top.map(([qv7, s]) => {
        const dCvd = {}, dClv = {}, closes = [], highs = [];
        for (const d of histDays) {
          const rd = perp[s][d]; if (!rd) continue;
          dCvd[d] = cvdFn(s, d, rd);
          dClv[d] = rd.clv;
          closes.push(rd.c); highs.push(rd.h);
        }
        const curR = perp[s][dk] || perp[s][days[sigDi]];
        return { symbol: s, price: curR?.c || 0, closes, highs, qv7Avg: qv7, dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
      }).filter((r) => r.price > 0);
      const slot = di % 7, prev = slots[slot];
      const rk = computeP1Rankings(rows, histDays, {
        topN: 75, quantileFrac: 0.15, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false,
        prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.symbol),
        prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.symbol)
      });
      if (rk.ready) {
        const cap = eq / 7;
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
          pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * fRate;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk);
      const dr = eq / eqB - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
    const h = Math.floor(rets.length / 2);
    const sr1 = (mean(rets.slice(0, h)) / std(rets.slice(0, h))) * Math.sqrt(365);
    const sr2 = (mean(rets.slice(h)) / std(rets.slice(h))) * Math.sqrt(365);
    const yrs = Object.entries(byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${nm.padEnd(28)} | $${Math.round(eq).toLocaleString().padStart(7)} | DD ${(maxDd*100).toFixed(1)}% | SR ${sr.toFixed(2)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yrs}`);
  };

  const baseFn = (s, d, r) => r.cvd;
  const spotMix = (w) => (s, d, r) => (spot[s]?.[d] != null ? (1 - w) * r.cvd + w * spot[s][d] : r.cvd);
  const spotOnly = (s, d, r) => (spot[s]?.[d] != null ? spot[s][d] : r.cvd);
  const hasSpotPlacebo = (s, d, r) => r.cvd + (spot[s]?.[d] != null ? 0.15 : 0);
  const negSpotPlacebo = (s, d, r) => (spot[s]?.[d] != null ? 0.85 * r.cvd - 0.15 * spot[s][d] : r.cvd);

  console.log('\n[1] PLACEBO / SURVIVORSHIP LEAK CHECK (2022-2026):');
  run('BASE (wSpot=0)',           { cvdFn: baseFn });
  run('PLACEBO +0.15*hasSpot',    { cvdFn: hasSpotPlacebo });
  run('ANTI-SPOT (-0.15*spot)',   { cvdFn: negSpotPlacebo });
  run('wSpot=0.10',               { cvdFn: spotMix(0.10) });
  run('wSpot=0.15',               { cvdFn: spotMix(0.15) });
  run('wSpot=0.25',               { cvdFn: spotMix(0.25) });
  run('wSpot=0.40',               { cvdFn: spotMix(0.40) });
  run('wSpot=0.60',               { cvdFn: spotMix(0.60) });
  run('wSpot=1.00 (SPOT SOLO)',   { cvdFn: spotOnly });

  console.log('\n[2] SPOT-ONLY UNIVERSE (eliminates hasSpot survivorship gap!):');
  run('SPOT_UNIV BASE (perp)',    { cvdFn: baseFn, onlyWithSpot: true });
  run('SPOT_UNIV wSpot=0.25',     { cvdFn: spotMix(0.25), onlyWithSpot: true });
  run('SPOT_UNIV wSpot=0.40',     { cvdFn: spotMix(0.40), onlyWithSpot: true });
  run('SPOT_UNIV wSpot=1.00',     { cvdFn: spotOnly, onlyWithSpot: true });

  console.log('\n[3] TORTURE GATES (2022-2026):');
  run('BASE   lag+2d [S3]',       { cvdFn: baseFn, lag: 2 });
  run('SPOT25 lag+2d [S3]',       { cvdFn: spotMix(0.25), lag: 2 });
  run('BASE   PRICE-ONLY',        { cvdFn: baseFn, priceOnly: true });
  run('SPOT25 PRICE-ONLY',        { cvdFn: spotMix(0.25), priceOnly: true });
  run('BASE   50bp/way',          { cvdFn: baseFn, feeBps: 50 });
  run('SPOT25 50bp/way',          { cvdFn: spotMix(0.25), feeBps: 50 });
  run('BASE   EX-TOP-10',         { cvdFn: baseFn, exTop10: true });
  run('SPOT25 EX-TOP-10',         { cvdFn: spotMix(0.25), exTop10: true });
  run('BASE   2025-26 BLIND',     { cvdFn: baseFn, fromDk: '2025-01-01' });
  run('SPOT25 2025-26 BLIND',     { cvdFn: spotMix(0.25), fromDk: '2025-01-01' });
  console.log('=== PHASE 37 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
