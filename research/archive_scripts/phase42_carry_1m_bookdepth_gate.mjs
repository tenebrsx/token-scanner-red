/**
 * PHASE 42 — `5.12M` `1m` `bookDepth` + REAL FUNDING GATE FOR `CARRY_ACCEL` & `SUPER-X3`!
 *
 * Tests `V2G ENS` vs `75/25 ENS + CARRY_ACCEL(1/45 & 7/45)` vs `55/20/25 ENS + TSZ_REL + CARRY(7/45)`
 * across `164d` (`2026-07-15 → 2026-12-25`), `20` causal alts, `q=0.04`, `0.5×` opp vol, `perm=0.35×`
 * walk-only `ADAPT` execution at `$100k` and `$1M`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import { computeP1Rankings, computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const DAY_MS = 86_400_000;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function stats(rets) {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
  return { retPct: (eq / 10_000 - 1) * 100, dd: dd * 100, sr: std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0 };
}

function twapCostUsd(fr, refPx, cur, rem, sd, pf = 0.35) {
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

function adaptCostUsd(fr, i0, sd, sz) {
  if (!fr || i0 < 0 || i0 + 5 >= fr.length || sz < 1) return sz * 0.0005;
  const refPx = fr[i0].o; if (!(refPx > 0)) return sz * 0.0005;
  const fp = fr[Math.max(0, i0 - 1)];
  const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
  if (sz <= 0.05 * b02) {
    let rem = sz, cost = 0, cur = i0;
    for (const w of [30, 30, 60]) {
      if (rem <= 1) break;
      const lim = sd === 'BUY' ? fr[cur].o * 0.9995 : fr[cur].o * 1.0005;
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fr[Math.max(0, cur - 1)].bid02Usd || 10_000) : (fr[Math.max(0, cur - 1)].ask02Usd || 10_000));
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const end = Math.min(fr.length - 35, cur + w);
      for (let k = cur; k < end && rem > 1; k++) {
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * 0.5;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); cost += t * ((ld + 2.0) / 10_000); rem -= t; }
      }
      cur = end;
    }
    if (rem > 1) cost += twapCostUsd(fr, refPx, cur, rem, sd, 0.35);
    return cost;
  }
  const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl; let cost = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    const st = Math.min(fr.length - 30, i0 + s * 5), en = Math.min(fr.length - 2, st + 25);
    const lim = sd === 'BUY' ? fr[st].o * 0.9995 : fr[st].o * 1.0005;
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fr[Math.max(0, st - 1)].bid02Usd || 10_000) : (fr[Math.max(0, st - 1)].ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part;
    for (let k = st; k < en && rem > 1; k++) {
      const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * 0.5;
      if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
      if (av > 0) { const t = Math.min(rem, av); cost += t * ((ld + cp + 2.0) / 10_000); rem -= t; }
    }
    if (rem > 1) {
      const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, en - 1)]);
      cost += rem * (((sd === 'BUY' ? (fr[en].o - refPx) / refPx : (refPx - fr[en].o) / refPx) * 10_000 + cp + imp.totalBps + 5.0) / 10_000);
      cp += 0.35 * imp.impactBps;
    }
  }
  return cost;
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

  const framesBySym = {}, dailyBySym = {}, fundBySym = {}, daySet = new Set();
  for (const s of syms) {
    const raw = await loadHighFidelitySymbol(s, '2026-06-15', '2026-12-25', { includeBook: true });
    const arr = [], idxByDay = new Map(), dm = {};
    for (const f of raw) {
      const d = new Date(f.ts), dk = d.toISOString().slice(0, 10);
      if (d.getUTCHours() < 4) {
        if (d.getUTCHours() === 0 && d.getUTCMinutes() === 1) idxByDay.set(dk, arr.length);
        arr.push({ o: f.o, h: f.h, l: f.l, qv: f.qv || 0, tbq: f.tbq || 0, hasBook: f.hasBook, bid02Usd: f.bid02Usd, ask02Usd: f.ask02Usd, bid1Usd: f.bid1Usd, ask1Usd: f.ask1Usd, bid5Usd: f.bid5Usd, ask5Usd: f.ask5Usd });
      }
      let row = dm[dk]; if (!row) { row = { c: f.c, h: f.h, l: f.l, qv: 0, tbq: 0, tr: 0 }; dm[dk] = row; daySet.add(dk); }
      row.c = f.c; if (f.h > row.h) row.h = f.h; if (f.l < row.l) row.l = f.l;
      row.qv += f.qv || 0; row.tbq += f.tbq || 0; row.tr += f.trades || 0;
    }
    for (const r of Object.values(dm)) { r.cvd = r.qv > 0 ? (2 * r.tbq - r.qv) / r.qv : 0; r.clv = r.h > r.l ? (2 * r.c - r.h - r.l) / (r.h - r.l) : 0; r.tsz = r.tr > 0 ? r.qv / r.tr : 0; }
    framesBySym[s] = { arr, idxByDay }; dailyBySym[s] = dm;
    const fm = {}; try { for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(FUND_DIR, `${s}.json`), 'utf8'))) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } } catch {}
    fundBySym[s] = fm;
  }
  const days = [...daySet].sort();
  const startIdx = days.findIndex((d) => d >= '2026-07-15');
  const medTsz = days.map((dk) => { const a = syms.map((s) => dailyBySym[s][dk]?.tsz || 0).filter((x) => x > 0); return a.length ? Math.max(10, medOf(a)) : 500; });

  const simSleeve = (trCount, qFrac, eq0, kind) => {
    let eq = eq0, costSum = 0, turnSum = 0; const rets = [];
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1], eqStart = eq;
      let nxtLegs = null;
      if (kind.startsWith('CARRY:')) {
        const [, sws, lws] = kind.split(':'); const sw = Number(sws), lw = Number(lws);
        const mWin = (s, w) => { let sm = 0, cn = 0; for (let k = Math.max(0, di - w + 1); k <= di; k++) { const v = fundBySym[s][days[k]]; if (v != null) { sm += v; cn++; } } return cn >= Math.min(2, w) ? sm / cn : NaN; };
        const sc = [];
        for (const s of syms) {
          const a = mWin(s, sw), b = mWin(s, lw); if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
          const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = dailyBySym[s][days[k]]?.c; if (c > 0) cs.push(c); }
          const qv7 = mean(days.slice(Math.max(0, di - 6), di + 1).map((d) => dailyBySym[s][d]?.qv || 0));
          sc.push({ s, val: -(a - b), rv: computeRv20Pct(cs, 3.0), qv7 });
        }
        if (sc.length >= 12) {
          const med = medOf(sc.map((x) => x.val)), mad = Math.max(1e-7, medOf(sc.map((x) => Math.abs(x.val - med))) * 1.4826);
          for (const x of sc) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          sc.sort((a, b) => a.z - b.z);
          const k = Math.max(2, Math.floor(sc.length * qFrac)), cap = eq / trCount;
          const assign = (arr, side) => { const rw = arr.map((x) => (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25)); const tot = rw.reduce((p, q) => p + q, 0); return arr.map((x, idx) => ({ symbol: x.s, side, notional: cap * 0.5 * (rw[idx] / tot) })); };
          nxtLegs = [...assign(sc.slice(-k).reverse(), 'LONG'), ...assign(sc.slice(0, k), 'SHORT')];
        }
      } else {
        const histDays = days.slice(Math.max(0, di - 28), di + 1);
        const rows = syms.map((s) => {
          const dCvd = {}, dClv = {}, closes = [], highs = [];
          for (let hi = Math.max(0, di - 28); hi <= di; hi++) {
            const d = days[hi], r = dailyBySym[s][d]; if (!r) continue;
            dCvd[d] = kind === 'TSZ' ? (r.cvd * Math.log(1 + r.tsz / medTsz[hi])) : r.cvd;
            dClv[d] = r.clv; closes.push(r.c); highs.push(r.h);
          }
          return { symbol: s, price: dailyBySym[s][dk]?.c || 0, closes, highs, qv7Avg: mean(histDays.slice(-7).map((d) => dailyBySym[s][d]?.qv || 0)), dailyCvdByDay: dCvd, dailyClvByDay: dClv, source: 'binance' };
        });
        const slot = di % trCount, prev = slots[slot];
        const rk = computeP1Rankings(rows, histDays, {
          topN: 75, quantileFrac: qFrac, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false,
          prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.symbol),
          prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.symbol)
        });
        if (rk.ready) { const cap = eq / trCount; nxtLegs = [...rk.longs, ...rk.shorts].map((x) => ({ symbol: x.symbol, side: x.side, notional: Math.abs(x.sideWeight) * cap })); }
      }
      const slot = di % trCount;
      if (nxtLegs) {
        const prev = slots[slot];
        const pM = new Map(prev.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        const nM = new Map(nxtLegs.map((l) => [l.symbol, (l.side === 'LONG' ? 1 : -1) * l.notional]));
        for (const s of new Set([...pM.keys(), ...nM.keys()])) {
          const dUsd = (nM.get(s) || 0) - (pM.get(s) || 0);
          if (Math.abs(dUsd) < 10) continue;
          const fr = framesBySym[s]; const cost = adaptCostUsd(fr.arr, fr.idxByDay.get(nextDk) ?? -1, dUsd > 0 ? 'BUY' : 'SELL', Math.abs(dUsd));
          eq -= cost; costSum += cost; turnSum += Math.abs(dUsd);
        }
        slots[slot] = nxtLegs;
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = dailyBySym[l.symbol][dk], d1 = dailyBySym[l.symbol][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.side === 'LONG' ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c), stopped = false;
          if (l.side === 'SHORT' && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.side === 'LONG' && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          pnl += l.notional * ret + (l.side === 'LONG' ? -1 : 1) * l.notional * (fundBySym[l.symbol][nextDk] || 0);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      rets.push(eq / eqStart - 1);
    }
    return { rets, avgCostBps: turnSum > 0 ? (costSum / turnSum) * 10_000 : 0 };
  };

  for (const eq0 of [100_000, 1_000_000]) {
    const v7 = simSleeve(7, 0.15, eq0 * 0.5, 'V2G');
    const v3 = simSleeve(3, 0.10, eq0 * 0.5, 'V2G');
    const t7 = simSleeve(7, 0.15, eq0 * 0.25, 'TSZ');
    const c1 = simSleeve(7, 0.15, eq0 * 0.25, 'CARRY:1:45');
    const c7 = simSleeve(7, 0.15, eq0 * 0.25, 'CARRY:7:45');
    const ens = v7.rets.map((x, i) => 0.5 * (x + v3.rets[i]));
    console.log(`\n=== PHASE 42: 5.12M 1m bookDepth + ADAPT @ $${eq0 >= 1e6 ? '1M' : '100k'} (164d) ===`);
    for (const [nm, arr, cb] of [
      ['CARRY(1/45) solo',     c1.rets, c1.avgCostBps],
      ['CARRY(7/45) solo',     c7.rets, c7.avgCostBps],
      ['TSZ_REL solo',         t7.rets, t7.avgCostBps],
      ['V2G ENS (SUPER-X2)',   ens, 0.5 * (v7.avgCostBps + v3.avgCostBps)],
      ['75E + 25 CARRY(1/45)', ens.map((x, i) => 0.75 * x + 0.25 * c1.rets[i]), 0.75 * 0.5 * (v7.avgCostBps + v3.avgCostBps) + 0.25 * c1.avgCostBps],
      ['75E + 25 CARRY(7/45)', ens.map((x, i) => 0.75 * x + 0.25 * c7.rets[i]), 0.75 * 0.5 * (v7.avgCostBps + v3.avgCostBps) + 0.25 * c7.avgCostBps],
      ['55E+20TSZ+25CRY(7/45)',ens.map((x, i) => 0.55 * x + 0.20 * t7.rets[i] + 0.25 * c7.rets[i]), 0.55 * 0.5 * (v7.avgCostBps + v3.avgCostBps) + 0.20 * t7.avgCostBps + 0.25 * c7.avgCostBps]
    ]) {
      const s = stats(arr);
      console.log(`  ${nm.padEnd(23)} | +${s.retPct.toFixed(1).padStart(5)}% | DD ${s.dd.toFixed(1).padStart(4)}% | SR ${s.sr.toFixed(2)} | avgCost ${cb.toFixed(1)}bp`);
    }
  }
  console.log('=== PHASE 42 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
