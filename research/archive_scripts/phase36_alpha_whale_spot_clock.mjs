/**
 * PHASE 36 — UNTESTED `SUPER-X2` ALPHA HUNT (`5Y` SMART-WHALE vs RETAIL SPREAD, `SPOT-PERP CVD`, & `12Z` CLOCK!)
 *
 * Checks 3 genuinely NEW orthogonal levers we have NOT tested on live `SUPER-X2`:
 *   A. `metrics_5y_weekly` (`152` coins × `5Y`): **`log(topPosLS / globalAcctLS)`** ("Smart Money
 *      Whale Position vs Retail Crowd Divergence") — standalone AND blended into `SUPER-X2`!
 *   B. `all_spot_1d` (`398` coins): **`spotCVD - perpCVD`** ("Spot-Led Accumulation vs Perp Chase")
 *      over full `7Y` zero-survivorship `all697`!
 *   C. `12:00Z` vs `00:00Z` rebalance execution clock inside `5.12M` `1m` `bookDepth`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const SPOT_DIR = `${BASE}/frontier_data/all_spot_1d`;
const MET_DIR = `${BASE}/frontier_data/metrics_5y_weekly`;
const FUND_DIR = `${BASE}/frontier_data/all697_funding`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function runSpotPerpAndWhale7Y() {
  const files = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')) && x !== 'BTCUSDT.json');
  const perp = {}, spot = {}, met = {}, fund = {};
  const daySet = new Set();

  for (const f of files) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      if (dk < '2021-12-01') continue;
      // [ts, o, h, l, c, qv, tradeCount, tbq]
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
    } catch {}
    try {
      const ma = JSON.parse(await fs.readFile(path.join(MET_DIR, f), 'utf8'));
      // [weekStartIso, topAcctLS, topPosLS, globalAcctLS, oiUsd, takerLS]
      met[s] = ma.map((r) => ({ dk: r[0], whaleDiv: r[2] > 0 && r[3] > 0 ? Math.log(r[2] / r[3]) : null, globalFade: r[3] > 0 ? -Math.log(r[3]) : null, oiUsd: r[4] || 0 }));
    } catch {}
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = new Map();
      for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm.set(dk, (fm.get(dk) || 0) + Number(rt || 0)); }
      fund[s] = fm;
    } catch {}
  }

  const days = [...daySet].sort();
  const syms = Object.keys(perp);
  const startIdx = days.findIndex((d) => d >= '2022-01-01');
  const getAsOfMet = (s, dk) => {
    const arr = met[s]; if (!arr?.length) return null;
    // STRICTLY causal: weekly bucket starts on r.dk -> wait +7 days before reading completed week!
    const cutoff = new Date(Date.parse(dk + 'T00:00:00Z') - 7 * 86_400_000).toISOString().slice(0, 10);
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i].dk <= cutoff) return arr[i];
    return null;
  };

  // Evaluate pure P1_CLV_7T_V2 (7T q15%) with orthogonal rank tilts across 2022-2026 (5 full causal years!)
  const variants = [
    ['BASE V2G (7T CLV15)',    () => 0],
    ['+SPOT_CVD_DIFF 0.15',    (s, dk, pRow) => (spot[s]?.[dk] != null ? 0.15 * (spot[s][dk] - pRow.cvd) : 0)],
    ['+SPOT_CVD_RAW  0.15',    (s, dk) => (spot[s]?.[dk] != null ? 0.15 * spot[s][dk] : 0)],
    ['+SPOT_CVD_RAW  0.30',    (s, dk) => (spot[s]?.[dk] != null ? 0.30 * spot[s][dk] : 0)],
    ['+WHALE_DIV     0.05',    (s, dk) => { const m = getAsOfMet(s, dk); return m?.whaleDiv != null ? 0.05 * Math.max(-1, Math.min(1, m.whaleDiv)) : 0; }],
    ['-WHALE_DIV     0.05',    (s, dk) => { const m = getAsOfMet(s, dk); return m?.whaleDiv != null ? -0.05 * Math.max(-1, Math.min(1, m.whaleDiv)) : 0; }],
    ['-WHALE_DIV     0.10',    (s, dk) => { const m = getAsOfMet(s, dk); return m?.whaleDiv != null ? -0.10 * Math.max(-1, Math.min(1, m.whaleDiv)) : 0; }],
    ['+GLOBAL_FADE   0.05',    (s, dk) => { const m = getAsOfMet(s, dk); return m?.globalFade != null ? 0.05 * Math.max(-1, Math.min(1, m.globalFade)) : 0; }],
    ['+OI_CONFIRMED  0.15',    (s, dk, pRow) => {
      const m = getAsOfMet(s, dk), m0 = met[s];
      if (!m || !m0?.length || !(m.oiUsd > 0)) return 0;
      const idx = m0.indexOf(m); if (idx < 1 || !(m0[idx - 1].oiUsd > 0)) return 0;
      const oiGrow = Math.max(-0.5, Math.min(0.5, (m.oiUsd / m0[idx - 1].oiUsd) - 1));
      return 0.15 * pRow.cvd * (1 + oiGrow);
    }]
  ];

  // Build daily pool once (top 75 by trailing 7d qv)
  console.log('=== PHASE 36A: ORTHOGONAL SPOT-CVD & SMART-WHALE DIVERGENCE ON 2022-2026 (5Y, <=1.0x, 7bp/way) ===');
  for (const [nm, tiltFn] of variants) {
    let eq = 10_000, pk = 10_000, maxDd = 0;
    const rets = [], byYr = {};
    const slots = Array.from({ length: 7 }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      const cands = [];
      for (const s of syms) {
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
        if (qN < 5) continue;
        cands.push([qSum / qN, s, r]);
      }
      cands.sort((a, b) => b[0] - a[0]);
      const top = cands.slice(0, 75);
      const histDays = days.slice(Math.max(0, di - 28), di + 1);
      const rows = top.map(([qv7, s, r]) => {
        const dCvd = {}, dClv = {}, closes = [], highs = [];
        for (const d of histDays) {
          const rd = perp[s][d]; if (!rd) continue;
          dCvd[d] = rd.cvd + tiltFn(s, d, rd);
          dClv[d] = rd.clv;
          closes.push(rd.c); highs.push(rd.h);
        }
        return { symbol: s, price: r.c, closes, highs, qv7Avg: qv7, dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
      });
      const slot = di % 7, prev = slots[slot];
      const rk = computeP1Rankings(rows, histDays, {
        topN: 75, quantileFrac: 0.15, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false,
        prevLongSyms: prev.filter(l=>l.side==='LONG').map(l=>l.symbol),
        prevShortSyms: prev.filter(l=>l.side==='SHORT').map(l=>l.symbol)
      });
      if (rk.ready) {
        const cap = eq / 7;
        const pMap = new Map(prev.map(l => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        const nxt = [...rk.longs, ...rk.shorts].map(x => ({ symbol: x.symbol, side: x.side, notional: Math.abs(x.sideWeight) * cap }));
        const nMap = new Map(nxt.map(l => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        let turn = 0; for (const s of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(s) || 0) - (pMap.get(s) || 0));
        eq -= turn * 0.0007;
        slots[slot] = nxt;
      }
      const eqBefore = eq;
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
          const fRate = fund[l.symbol]?.get(nextDk) || 0;
          pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * fRate;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk);
      const dr = eq / eqBefore - 1; rets.push(dr);
      byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
    const h = Math.floor(rets.length / 2);
    const sr1 = (mean(rets.slice(0, h)) / std(rets.slice(0, h))) * Math.sqrt(365);
    const sr2 = (mean(rets.slice(h)) / std(rets.slice(h))) * Math.sqrt(365);
    const yrs = Object.entries(byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${nm.padEnd(20)} | $${Math.round(eq).toLocaleString().padStart(7)} | DD ${(maxDd*100).toFixed(1)}% | SR ${sr.toFixed(2)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yrs}`);
  }
}

async function runRebalanceClock1m() {
  console.log('\n=== PHASE 36B: REBALANCE CLOCK UTC HOUR (00Z vs 06Z vs 12Z vs 18Z) ON 5.12M 1m bookDepth ($10k clip) ===');
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const syms = [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
  const hrs = [0, 4, 8, 12, 16, 20];
  const res = Object.fromEntries(hrs.map((h) => [h, { imp: [], tw: [], p5: [] }]));
  const startTs = Date.UTC(2026, 6, 15);
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 5; i < fr.length - 170; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || !hrs.includes(d.getUTCHours())) continue;
      const h = d.getUTCHours(), fp = fr[i - 1], ref = f.o;
      for (const sd of ['BUY', 'SELL']) {
        const imp = estimateBookImpactBps(10_000, sd, fp).totalBps + 5.0;
        res[h].imp.push(imp);
        let tw = 0; for (let s = 0; s < 6; s++) { const k = i + s * 5; tw += ((sd === 'BUY' ? (fr[k].o - ref) / ref : (ref - fr[k].o) / ref) * 10_000 + estimateBookImpactBps(10_000 / 6, sd, fr[k - 1]).totalBps + 5.0) / 6; }
        res[h].tw.push(tw);
        // Simple P5->TW
        let rem = 10_000, cost = 0, cur = i;
        for (const w of [30, 30, 60]) {
          if (rem <= 1) break;
          const base = fr[cur].o, lim = sd === 'BUY' ? base * 0.9995 : base * 1.0005, thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
          const bk = fr[cur - 1]; let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
          const ld = (sd === 'BUY' ? (lim - ref) / ref : (ref - lim) / ref) * 10_000;
          for (let k = cur; k < cur + w && rem > 1; k++) {
            const fk = fr[k]; if (!((sd === 'BUY' && fk.l <= thr) || (sd === 'SELL' && fk.h >= thr))) continue;
            let av = (sd === 'BUY' ? Math.max(0, (fk.qv || 0) - (fk.tbq || 0)) : ((fk.tbq || 0) > 0 ? fk.tbq : (fk.qv || 0) * 0.4)) * 0.5;
            if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
            if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + 2.0); rem -= t; }
          }
          cur += w;
        }
        if (rem > 1) cost += rem * (((sd === 'BUY' ? (fr[cur].o - ref) / ref : (ref - fr[cur].o) / ref) * 10_000) + estimateBookImpactBps(rem, sd, fr[cur - 1]).totalBps + 5.0);
        res[h].p5.push(cost / 10_000);
      }
    }
  }
  for (const h of hrs) console.log(`  ${String(h).padStart(2,'0')}:01Z | TAKER:${mean(res[h].imp).toFixed(2)}bp | TWAP30:${mean(res[h].tw).toFixed(2)}bp | P5->TW:${mean(res[h].p5).toFixed(2)}bp`);
}

runSpotPerpAndWhale7Y().then(() => console.log('=== PHASE 36 DONE ===')).catch((e) => { console.error(e); process.exit(1); });
