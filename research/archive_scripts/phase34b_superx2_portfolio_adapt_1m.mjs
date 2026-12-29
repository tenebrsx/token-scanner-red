/**
 * PHASE 34B — FULL `SUPER-X2` `164d` PORTFOLIO EQUITY TEST (`5.12M` `1m` `bookDepth` BARS!)
 *
 * Tests the actual **`SUPER-X2` (`50/50` `P1_CLV_7T_V2 + P1_FAST_3T_V2`)** daily-staggered
 * portfolio across **`$100k`, `$1M`, `$5M`, `$10M`** starting equity comparing:
 *   - `TAKER` (immediate `+1m` book-walk)
 *   - `TWAP30` (`6×5m` taker)
 *   - `LIM30 (partial)` (`q=0.04`, `0.5×` opp vol)
 *   - `REPEG (partial)` (`30+30m`, `q=0.04`, `0.5×` opp vol)
 *   - **`ADAPT`** (`r=0.05`: `PASS5->TWAP30` vs `SL DYN w25 +5bp`, `q=0.04`, `0.5×` opp vol!)
 * Under BOTH `permImpact = 0.00×` AND `walk-slip-only permImpact = 0.35×`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const FUND_DIR = `${BASE}/frontier_data/all697_funding`;
const DAY_MS = 86_400_000;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [
    ...juneAdv.slice(0, 10).map((x) => x[1]),
    ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  ];
}

function twapCostUsd(fr, refPx, cur, rem, sd, pf, slices = 6, stepMin = 5, cumPerm = 0) {
  if (rem <= 1) return 0;
  const part = rem / slices;
  let cost = 0, perm = cumPerm;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * ((drift + perm + imp.totalBps + 5.0) / 10_000);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function execOrderCostUsd(fr, i0, sd, sz, mode, pf) {
  if (!fr || i0 < 0 || i0 + 5 >= fr.length || sz < 1) return sz * 0.001;
  const refPx = fr[i0].o;
  if (!(refPx > 0)) return sz * 0.001;
  const bk0 = fr[Math.max(0, i0 - 1)];
  if (mode === 'TAKER') {
    return sz * ((estimateBookImpactBps(sz, sd, bk0).totalBps + 5.0) / 10_000);
  }
  if (mode === 'TWAP30') {
    return twapCostUsd(fr, refPx, i0, sz, sd, pf, 6, 5, 0);
  }
  const qFrac = 0.04;
  const runParent = (wins, offBps, twapEnd) => {
    let rem = sz, cost = 0, cur = i0;
    for (const w of wins) {
      if (rem <= 1) break;
      const basePx = fr[cur].o; if (!(basePx > 0)) break;
      const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      const bk = fr[Math.max(0, cur - 1)];
      let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
      const limDrift = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const end = Math.min(fr.length - 35, cur + w);
      for (let k = cur; k < end && rem > 1; k++) {
        const f = fr[k];
        if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        const qv = f.qv || 0, tbq = f.tbq || 0;
        let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
        if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
        if (avail > 0) { const t = Math.min(rem, avail); cost += t * ((limDrift + 2.0) / 10_000); rem -= t; }
      }
      cur = end;
    }
    if (rem > 1) {
      if (twapEnd) cost += twapCostUsd(fr, refPx, cur, rem, sd, pf, 6, 5, 0);
      else {
        const px = fr[cur].o, bk = fr[Math.max(0, cur - 1)];
        const imp = estimateBookImpactBps(rem, sd, bk).totalBps;
        const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
        cost += rem * ((drift + imp + 5.0) / 10_000);
      }
    }
    return cost;
  };
  if (mode === 'LIM30') return runParent([30], 0, false);
  if (mode === 'REPEG') return runParent([30, 30], 0, false);
  // ADAPT: r=0.05 -> PASS5->TWAP30 vs SL DYN w25 +5bp
  const b02 = Math.max(1000, sd === 'BUY' ? (bk0.bid02Usd || 10_000) : (bk0.ask02Usd || 10_000));
  if (sz <= 0.05 * b02) return runParent([30, 30, 60], 5, true);
  const slices = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / slices;
  let cost = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const lim = sd === 'BUY' ? basePx * (1 - 5 / 10_000) : basePx * (1 + 5 / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, start - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const limDrift = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part;
    const end = Math.min(fr.length - 2, start + 25);
    for (let k = start; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * ((limDrift + cumPerm + 2.0) / 10_000); rem -= t; }
    }
    if (rem > 1) {
      const px = fr[end].o, b2 = fr[Math.max(0, end - 1)];
      const imp = estimateBookImpactBps(rem, sd, b2);
      const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
      cost += rem * ((drift + cumPerm + imp.totalBps + 5.0) / 10_000);
      cumPerm += pf * imp.impactBps;
    }
  }
  return cost;
}

async function runPortfolio(syms, framesBySym, dailyBySym, fundBySym, days, startIdx, startEq, mode, pf) {
  const simulateSleeve = (trCount, qFrac, eq0) => {
    let eq = eq0, pk = eq0, maxDd = 0, totalCost = 0, totalTurn = 0, slHits = 0;
    const slots = Array.from({ length: trCount }, () => []);
    const dailyEq = [];
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1];
      const dayTs = Date.parse(dk + 'T00:00:00Z');
      const nextTs = dayTs + DAY_MS;
      const histDays = days.slice(Math.max(0, di - 28), di + 1);
      const rows = syms.map((s) => {
        const dm = dailyBySym[s];
        const closes = histDays.map((d) => dm[d]?.c || 0).filter((x) => x > 0);
        const highs = histDays.map((d) => dm[d]?.h || 0).filter((x) => x > 0);
        const dCvd = {}, dClv = {};
        for (const d of histDays) if (dm[d]) { dCvd[d] = dm[d].cvd; dClv[d] = dm[d].clv; }
        const qv7 = mean(histDays.slice(-7).map((d) => dm[d]?.qv || 0));
        return { symbol: s, price: dm[dk]?.c || 0, closes, highs, qv7Avg: qv7, dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
      });
      const slot = di % trCount;
      const prevLegs = slots[slot];
      const rk = computeP1Rankings(rows, histDays, {
        topN: 75, quantileFrac: qFrac, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false,
        prevLongSyms: prevLegs.filter((l) => l.side === 'LONG').map((l) => l.symbol),
        prevShortSyms: prevLegs.filter((l) => l.side === 'SHORT').map((l) => l.symbol)
      });
      if (rk.ready) {
        const slotCap = eq / trCount;
        const prevMap = new Map(prevLegs.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        const nextLegs = [...rk.longs, ...rk.shorts].map((x) => ({ symbol: x.symbol, side: x.side, notional: Math.abs(x.sideWeight) * slotCap }));
        const nextMap = new Map(nextLegs.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        for (const s of new Set([...prevMap.keys(), ...nextMap.keys()])) {
          const dUsd = (nextMap.get(s) || 0) - (prevMap.get(s) || 0);
          if (Math.abs(dUsd) < 10) continue;
          const fr = framesBySym[s];
          const i0 = fr.idxByDay.get(nextDk) ?? -1;
          const cost = execOrderCostUsd(fr.arr, i0, dUsd > 0 ? 'BUY' : 'SELL', Math.abs(dUsd), mode, pf);
          eq -= cost; totalCost += cost; totalTurn += Math.abs(dUsd);
        }
        slots[slot] = nextLegs;
      }
      // Mark daily PnL + funding + SL+100%w / longSL-50%c on all active legs for nextDk
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = dailyBySym[l.symbol][dk], d1 = dailyBySym[l.symbol][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.side === 'LONG' ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.side === 'SHORT' && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; slHits++; }
          else if (l.side === 'LONG' && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; slHits++; }
          const fRate = fundBySym[l.symbol]?.get(nextDk) || 0;
          const fPnl = (l.side === 'LONG' ? -1 : 1) * l.notional * fRate;
          pnl += l.notional * ret + fPnl;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq;
      maxDd = Math.max(maxDd, (pk - eq) / pk);
      dailyEq.push(eq);
    }
    return { dailyEq, totalCost, totalTurn, slHits };
  };

  const s7 = simulateSleeve(7, 0.15, startEq * 0.5);
  const s3 = simulateSleeve(3, 0.10, startEq * 0.5);
  const eqArr = s7.dailyEq.map((e, i) => e + s3.dailyEq[i]);
  const rets = eqArr.slice(1).map((e, i) => e / eqArr[i] - 1);
  let pk = startEq, maxDd = 0;
  for (const e of eqArr) { if (e > pk) pk = e; maxDd = Math.max(maxDd, (pk - e) / pk); }
  const endEq = eqArr.at(-1);
  const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
  const cost = s7.totalCost + s3.totalCost, turn = s7.totalTurn + s3.totalTurn;
  return { endEq, retPct: (endEq / startEq - 1) * 100, ddPct: maxDd * 100, sr, avgCostBps: turn > 0 ? (cost / turn) * 10_000 : 0, slHits: s7.slHits + s3.slHits };
}

async function main() {
  const syms = await pickCausalUniverse();
  const framesBySym = {}, dailyBySym = {}, fundBySym = {};
  const daySet = new Set();

  for (const s of syms) {
    const rawArr = await loadHighFidelitySymbol(s, '2026-06-15', '2026-12-25', { includeBook: true });
    const arr = [];
    const idxByDay = new Map();
    const dm = {};
    for (let i = 0; i < rawArr.length; i++) {
      const f = rawArr[i], d = new Date(f.ts), dk = d.toISOString().slice(0, 10);
      const hr = d.getUTCHours(), mn = d.getUTCMinutes();
      if (hr < 4) {
        if (hr === 0 && mn === 1) idxByDay.set(dk, arr.length);
        arr.push({ o: f.o, h: f.h, l: f.l, qv: f.qv || 0, tbq: f.tbq || 0, hasBook: f.hasBook, bid02Usd: f.bid02Usd, ask02Usd: f.ask02Usd, bid1Usd: f.bid1Usd, ask1Usd: f.ask1Usd, bid5Usd: f.bid5Usd, ask5Usd: f.ask5Usd });
      }
      let row = dm[dk];
      if (!row) { row = { c: f.c, h: f.h, l: f.l, qv: 0, tbq: 0 }; dm[dk] = row; daySet.add(dk); }
      row.c = f.c; if (f.h > row.h) row.h = f.h; if (f.l < row.l) row.l = f.l;
      row.qv += f.qv || 0; row.tbq += f.tbq || 0;
    }
    for (const row of Object.values(dm)) {
      row.cvd = row.qv > 0 ? (2 * row.tbq - row.qv) / row.qv : 0;
      row.clv = row.h > row.l ? (2 * row.c - row.h - row.l) / (row.h - row.l) : 0;
    }
    framesBySym[s] = { arr, idxByDay };
    dailyBySym[s] = dm;
    const fm = new Map();
    try {
      const rawF = JSON.parse(await fs.readFile(path.join(FUND_DIR, `${s}.json`), 'utf8'));
      for (const [ts, rate] of rawF) {
        const dk = new Date(ts).toISOString().slice(0, 10);
        fm.set(dk, (fm.get(dk) || 0) + Number(rate || 0));
      }
    } catch {}
    fundBySym[s] = fm;
  }
  const days = [...daySet].sort();
  const startIdx = days.findIndex((d) => d >= '2026-07-15');
  const modes = ['TAKER', 'TWAP30', 'LIM30', 'REPEG', 'ADAPT'];

  for (const pf of [0.0, 0.35]) {
    for (const eq0 of [100_000, 1_000_000, 5_000_000, 10_000_000]) {
      console.log(`\n=== PHASE 34B SUPER-X2 164d @ $${eq0 >= 1e6 ? (eq0/1e6)+'M' : (eq0/1e3)+'k'} (q=0.04, 0.5x opp vol, perm=${pf.toFixed(2)}x walk-only) ===`);
      for (const mode of modes) {
        const r = await runPortfolio(syms, framesBySym, dailyBySym, fundBySym, days, startIdx, eq0, mode, pf);
        const eqStr = eq0 >= 1e6 ? `$${(r.endEq/1e6).toFixed(3)}M` : `$${Math.round(r.endEq).toLocaleString()}`;
        console.log(`  ${mode.padEnd(7)} | End ${eqStr.padStart(9)} (${r.retPct >= 0 ? '+' : ''}${r.retPct.toFixed(1)}%) | DD ${r.ddPct.toFixed(1)}% | SR ${r.sr.toFixed(2)} | avgCost ${r.avgCostBps.toFixed(1)}bp | SL:${r.slHits}`);
      }
    }
  }
  console.log('=== PHASE 34B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
