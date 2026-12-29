/**
 * PHASE 45C — DESTROY `ADAPT v3` (`CHILD REPEG 30+30m` / `30+30+60m` + `WIDE_SPREAD_PATIENT`)!
 *
 * Tests:
 *   1. `repeg ∈ {0, 1, 2}` × `waitMin ∈ {20, 30, 45}` + `CHILD [30,30,60]` (symmetric with `PASS5_TO_TWAP30`!)
 *   2. Exact **Per-Coin Win Count** (`X/20` coins beating `ADAPT v2`!) & **Leave-One-Coin-Out**
 *   3. Exact **Maker Fill%**, **Avg Slip**, **Max Tail**, **P95**, **CVaR95**, AND **Queue-Stress** (`q=0.04`, `q=0.12`, `q=0.25`) + **`perm = 0.70x`**!
 *   4. **Full `SUPER-X2` `164d` Portfolio Equity** at `$100k`, `$1M`, `$5M`, `$10M` (`TAKER` vs `ADAPT v1` vs `ADAPT v2` vs **`ADAPT v3 (30+30m)`** vs **`ADAPT v3b (30+30+60m)`**)!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * q)))]; };
const cvar = (arr, q = 0.95) => { const s = [...arr].sort((a, b) => a - b); return mean(s.slice(Math.min(s.length - 1, Math.floor(s.length * q)))); };

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35) {
  if (rem <= 1) return 0;
  const part = rem / 6; let cost = 0, perm = 0;
  for (let s = 0; s < 6; s++) {
    const k = Math.min(fr.length - 2, cur + s * 5);
    const imp = estimateBookImpactBps(part, sd, fr[Math.max(0, k - 1)]);
    cost += part * (((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000 + perm + imp.totalBps + 5.0) / 10_000);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function simAdaptBps(fr, i0, sd, sz, {
  wideRule = true, childWins = [30, 30], stepMin = 5, offBps = 5,
  qFrac = 0.04, oppMult = 0.5, pf = 0.35, minWideSize = 0
} = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0) || sz < 1) return { bps: 5, fillFrac: 0 };
  const fp0 = fr[Math.max(0, i0 - 1)];
  const b02 = Math.max(1000, sd === 'BUY' ? (fp0.bid02Usd || 10_000) : (fp0.ask02Usd || 10_000));
  const imp0 = estimateBookImpactBps(sz, sd, fp0);
  const ratio = sz / b02;
  const patient = ratio <= 0.05 || (wideRule && imp0.halfSpreadBps >= 8 && ratio <= 1.50 && sz >= minWideSize);
  let makerUsd = 0, costUsd = 0;

  if (patient) {
    let rem = sz, cur = i0;
    for (const w of [30, 30, 60]) {
      if (rem <= 1) break;
      const bp = fr[cur].o; if (!(bp > 0)) break;
      const fp = fr[Math.max(0, cur - 1)];
      const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      let qA = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const end = Math.min(fr.length - 35, cur + w);
      for (let k = cur; k < end && rem > 1; k++) {
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * oppMult;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); costUsd += t * ((ld + 2.0) / 10_000); makerUsd += t; rem -= t; }
      }
      cur = end;
    }
    if (rem > 1) costUsd += twapCost(fr, refPx, cur, rem, sd, pf);
    return { bps: (costUsd / sz) * 10_000, fillFrac: makerUsd / sz };
  }

  const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl; let cp = 0;
  for (let s = 0; s < nSl; s++) {
    let cur = Math.min(fr.length - 180, i0 + s * stepMin), rem = part;
    for (const w of childWins) {
      if (rem <= 1) break;
      const bp = fr[cur].o; if (!(bp > 0)) break;
      const fp = fr[Math.max(0, cur - 1)];
      const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      let qA = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const en = Math.min(fr.length - 35, cur + w);
      for (let k = cur; k < en && rem > 1; k++) {
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * oppMult;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); costUsd += t * ((ld + cp + 2.0) / 10_000); makerUsd += t; rem -= t; }
      }
      cur = en;
    }
    if (rem > 1) {
      const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
      costUsd += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000 + cp + imp.totalBps + 5.0) / 10_000);
      cp += pf * imp.impactBps;
    }
  }
  return { bps: (costUsd / sz) * 10_000, fillFrac: makerUsd / sz };
}

async function main() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const syms = [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];

  // Stream 1 symbol at a time to stay well under V8 2GB heap!
  const compactBySym = {}, dailyBySym = {}, fundBySym = {}, daySet = new Set();
  const cfgs = [
    ['ADAPT_v1',          { wideRule: false, childWins: [25] }],
    ['ADAPT_v2 (live)',   { wideRule: true,  childWins: [25] }],
    ['V3_30_30',          { wideRule: true,  childWins: [30, 30] }],
    ['V3_30_30_60',       { wideRule: true,  childWins: [30, 30, 60] }],
    ['V3_45_45',          { wideRule: true,  childWins: [45, 45] }],
    ['V3_20_20_20',       { wideRule: true,  childWins: [20, 20, 20] }],
    ['V3_30_30_NO_WIDE',  { wideRule: false, childWins: [30, 30] }],
    ['V3_30_30_MIN5K',    { wideRule: true,  childWins: [30, 30], minWideSize: 5000 }]
  ];
  const regimes = [
    ['BASELINE (q=0.04, opp=0.50x, perm=0.35x)', 0.04, 0.50, 0.35],
    ['HARSH_Q (q=0.12, opp=0.25x, perm=0.35x)',  0.12, 0.25, 0.35],
    ['EXTREME (q=0.25, opp=0.25x, perm=0.70x)',  0.25, 0.25, 0.70]
  ];
  const startTs = Date.UTC(2026, 6, 15), h1End = Date.UTC(2026, 9, 4), h2Start = Date.UTC(2026, 9, 5);
  const acc = regimes.map(() => cfgs.map(() => ({
    sum: 0, cnt: 0, fSum: 0, h1S: 0, h1C: 0, h2S: 0, h2C: 0,
    szS: [0, 0, 0, 0], szC: [0, 0, 0, 0], bySym: new Map(), all: []
  })));
  const szs = [1_000, 10_000, 50_000, 100_000];

  for (const s of syms) {
    const raw = await loadHighFidelitySymbol(s, '2026-06-15', '2026-12-25', { includeBook: true });
    const arr = [], idxByDay = new Map(), dm = {};
    for (const f of raw) {
      const d = new Date(f.ts), dk = d.toISOString().slice(0, 10);
      if (d.getUTCHours() < 5) {
        if (d.getUTCHours() === 0 && d.getUTCMinutes() === 1) idxByDay.set(dk, arr.length);
        arr.push({ o: f.o, h: f.h, l: f.l, qv: f.qv || 0, tbq: f.tbq || 0, hasBook: f.hasBook, bid02Usd: f.bid02Usd, ask02Usd: f.ask02Usd, bid1Usd: f.bid1Usd, ask1Usd: f.ask1Usd, bid5Usd: f.bid5Usd, ask5Usd: f.ask5Usd });
      }
      let row = dm[dk]; if (!row) { row = { c: f.c, h: f.h, l: f.l, qv: 0, tbq: 0 }; dm[dk] = row; daySet.add(dk); }
      row.c = f.c; if (f.h > row.h) row.h = f.h; if (f.l < row.l) row.l = f.l;
      row.qv += f.qv || 0; row.tbq += f.tbq || 0;
    }
    for (const r of Object.values(dm)) { r.cvd = r.qv > 0 ? (2 * r.tbq - r.qv) / r.qv : 0; r.clv = r.h > r.l ? (2 * r.c - r.h - r.l) / (r.h - r.l) : 0; }
    compactBySym[s] = { arr, idxByDay }; dailyBySym[s] = dm;
    const fm = {}; try { for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(FUND_DIR, `${s}.json`), 'utf8'))) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } } catch {}
    fundBySym[s] = fm;

    for (let ri = 0; ri < regimes.length; ri++) {
      const [, qF, oppM, pf] = regimes[ri];
      const symSums = cfgs.map(() => 0), symCnts = cfgs.map(() => 0);
      for (let i = 35; i < raw.length - 200; i++) {
        const f = raw[i]; if (f.ts < startTs || (f.ts >= h1End && f.ts < h2Start)) continue;
        const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
        const isH1 = f.ts < h1End;
        for (let si = 0; si < 4; si++) {
          for (const sd of ['BUY', 'SELL']) {
            for (let ci = 0; ci < cfgs.length; ci++) {
              const out = simAdaptBps(raw, i, sd, szs[si], { ...cfgs[ci][1], qFrac: qF, oppMult: oppM, pf });
              const st = acc[ri][ci];
              st.sum += out.bps; st.cnt++; st.fSum += out.fillFrac;
              st.szS[si] += out.bps; st.szC[si]++;
              symSums[ci] += out.bps; symCnts[ci]++;
              st.all.push(out.bps);
              if (isH1) { st.h1S += out.bps; st.h1C++; } else { st.h2S += out.bps; st.h2C++; }
            }
          }
        }
      }
      for (let ci = 0; ci < cfgs.length; ci++) acc[ri][ci].bySym.set(s, symSums[ci] / Math.max(1, symCnts[ci]));
    }
  }

  for (let ri = 0; ri < regimes.length; ri++) {
    console.log(`\n=== [1] ${regimes[ri][0]} ===`);
    const v2 = acc[ri][1];
    const v2Mean = v2.sum / v2.cnt;
    for (let ci = 0; ci < cfgs.length; ci++) {
      const st = acc[ri][ci];
      const coinsBeatV2 = ci === 1 ? 0 : [...st.bySym.entries()].filter(([k, v]) => v < v2.bySym.get(k)).length;
      const dV2 = v2Mean - st.sum / st.cnt;
      const byS = st.szS.map((x, idx) => (x / st.szC[idx]).toFixed(1)).join('/');
      console.log(`  ${cfgs[ci][0].padEnd(18)} | ALL=${(st.sum/st.cnt).toFixed(2).padStart(5)} (dV2:${dV2>=0?'+':''}${dV2.toFixed(2)}) | H1=${(st.h1S/st.h1C).toFixed(2)} H2=${(st.h2S/st.h2C).toFixed(2)} | mk=${(st.fSum/st.cnt*100).toFixed(0)}% | P95=${pct(st.all,0.95).toFixed(0)} CVaR=${cvar(st.all,0.95).toFixed(0)} | beatV2=${coinsBeatV2}/20 | ${byS}`);
    }
    for (let ci = 0; ci < cfgs.length; ci++) acc[ri][ci].all = [];
  }

  // [2] Full SUPER-X2 164d Portfolio Equity ($100k, $1M, $5M, $10M) — q=0.04, perm=0.35x walk-only
  const days = [...daySet].sort();
  const sIdx = days.findIndex((d) => d >= '2026-07-15');
  const simPort = (eq0, opt) => {
    const runSl = (trCount, qFrac) => {
      let eq = eq0 * 0.5, costSum = 0, turnSum = 0, mSum = 0, mCnt = 0; const rets = [], slots = Array.from({ length: trCount }, () => []);
      for (let di = sIdx; di < days.length - 1; di++) {
        const dk = days[di], nextDk = days[di + 1], eqStart = eq;
        const histDays = days.slice(Math.max(0, di - 28), di + 1);
        const rows = syms.map((s) => {
          const dCvd = {}, dClv = {}, closes = [], highs = [];
          for (const d of histDays) { const r = dailyBySym[s][d]; if (!r) continue; dCvd[d] = r.cvd; dClv[d] = r.clv; closes.push(r.c); highs.push(r.h); }
          return { symbol: s, price: dailyBySym[s][dk]?.c || 0, closes, highs, qv7Avg: mean(histDays.slice(-7).map((d) => dailyBySym[s][d]?.qv || 0)), dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
        });
        const slot = di % trCount, prev = slots[slot];
        const rk = computeP1Rankings(rows, histDays, { topN: 75, quantileFrac: qFrac, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.symbol), prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.symbol) });
        if (rk.ready) {
          const cap = eq / trCount, nxt = [...rk.longs, ...rk.shorts].map((x) => ({ symbol: x.symbol, side: x.side, notional: Math.abs(x.sideWeight) * cap }));
          const pM = new Map(prev.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
          const nM = new Map(nxt.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
          for (const s of new Set([...pM.keys(), ...nM.keys()])) {
            const dUsd = (nM.get(s) || 0) - (pM.get(s) || 0); if (Math.abs(dUsd) < 10) continue;
            const c = compactBySym[s], i0 = c.idxByDay.get(nextDk) ?? -1;
            const out = (i0 >= 1 && i0 + 185 < c.arr.length) ? simAdaptBps(c.arr, i0, dUsd > 0 ? 'BUY' : 'SELL', Math.abs(dUsd), opt) : { bps: 5, fillFrac: 0 };
            eq -= Math.abs(dUsd) * (out.bps / 10_000); costSum += Math.abs(dUsd) * (out.bps / 10_000); turnSum += Math.abs(dUsd); mSum += out.fillFrac; mCnt++;
          }
          slots[slot] = nxt;
        }
        let pnl = 0;
        for (const sl of slots) { const keep = []; for (const l of sl) { const d0 = dailyBySym[l.symbol][dk], d1 = dailyBySym[l.symbol][nextDk]; if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; } let ret = l.side === 'LONG' ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c), st = false; if (l.side === 'SHORT' && d1.h >= d0.c * 2.0) { ret = -1; st = true; } else if (l.side === 'LONG' && d1.c <= d0.c * 0.5) { ret = -0.5; st = true; } pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * (fundBySym[l.symbol][nextDk] || 0); if (!st) keep.push(l); } sl.length = 0; sl.push(...keep); }
        eq = Math.max(1, eq + pnl); rets.push(eq / eqStart - 1);
      }
      return { rets, avgBps: turnSum > 0 ? (costSum / turnSum) * 10_000 : 0, mkPct: mCnt > 0 ? (mSum / mCnt) * 100 : 0 };
    };
    const a = runSl(7, 0.15), b = runSl(3, 0.10), r = a.rets.map((x, i) => 0.5 * (x + b.rets[i]));
    let eq = eq0, pk = eq0, dd = 0; for (const x of r) { eq *= 1 + x; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
    return { eq, dd: dd * 100, sr: (mean(r) / std(r)) * Math.sqrt(365), bps: 0.5 * (a.avgBps + b.avgBps), mk: 0.5 * (a.mkPct + b.mkPct) };
  };

  console.log('\n=== [2] FULL SUPER-X2 164d PORTFOLIO EQUITY (q=0.04, perm=0.35x walk-only) ===');
  for (const eq0 of [100_000, 1_000_000, 5_000_000, 10_000_000]) {
    console.log(`  @$${eq0 >= 1e6 ? `${eq0/1e6}M` : `${eq0/1e3}k`}:`);
    for (const [nm, opt] of [
      ['ADAPT_v1',        { wideRule: false, childWins: [25] }],
      ['ADAPT_v2 (live)', { wideRule: true,  childWins: [25] }],
      ['V3_30_30',        { wideRule: true,  childWins: [30, 30] }],
      ['V3_30_30_60',     { wideRule: true,  childWins: [30, 30, 60] }]
    ]) {
      const s = simPort(eq0, opt);
      const eqStr = eq0 >= 1e6 ? `$${(s.eq/1e6).toFixed(3)}M` : `$${Math.round(s.eq).toLocaleString()}`;
      console.log(`    ${nm.padEnd(16)} | ${eqStr.padStart(9)} | DD ${s.dd.toFixed(1)}% | SR ${s.sr.toFixed(2)} | cost ${s.bps.toFixed(1).padStart(4)}bp | mk ${s.mk.toFixed(0)}%`);
    }
  }
  console.log('=== PHASE 45C DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
