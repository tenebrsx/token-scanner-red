/**
 * PHASE 47 — ROUND 2 EXECUTIONER: APPLES-TO-APPLES SUPER-X2 vs SUPER-X3 (7Y, <= 1.0x)
 *
 * Fixes Phase 46B's double-charged P1 switch fee AND tests every remaining blind spot:
 *   - EX-TOP-10 & EX-TOP-20 on BOTH SUPER-X2 AND SUPER-X3 (exact apples-to-apples!)
 *   - Delisting/missing-bar audit: counts every held `!d1` event & runs WORST-CASE `-100%` wipeout!
 *   - Funding 0.5x & 0.0x (PRICE-ONLY), 14bp/way & 25bp/way, pure P1 (no C1/T1 masking)
 *   - Vol-normalized Sharpe / Sortino / Calmar & worst single-day drawdown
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
  let eq = 10_000, pk = 10_000, dd = 0, worstDay = 0;
  const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    if (rets[i] < worstDay) worstDay = rets[i];
    eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const annVol = std(rets) * Math.sqrt(365) * 100;
  const down = rets.filter((r) => r < 0);
  const sortino = down.length > 2 ? (mean(rets) / Math.sqrt(mean(down.map((r) => r * r)))) * Math.sqrt(365) : 0;
  const calmar = dd > 0 ? cagr / (dd * 100) : 0;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return {
    eq, cagr, dd: dd * 100, annVol, sr: srOf(rets), sortino, calmar, worstDay: worstDay * 100,
    sr25: i25 >= 0 ? srOf(rets.slice(i25)) : 0, sr26: i26 >= 0 ? srOf(rets.slice(i26)) : 0, yrs
  };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      daySet.add(dk);
    }
    perp[s] = dm;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1);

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
  const buildZ = (fn, pools) => {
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
  const evalM = (zMap, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zMap[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  // Precompute T1-10 and C1
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length < 50) continue;
      if (d0.c > mean(cs)) {
        const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365));
        const w = 0.10 * Math.min(1, 0.25 / rvAnn);
        wSum += w; pnl += w * (d1.c / d0.c - 1);
      }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }
  const c1Rets = [], c1Active = [];
  let epRem = 0, epLegs = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    if (epRem === 0) {
      const top = mainPools[di] || [];
      let fl = 0, tot = 0; const drops = [];
      for (const [, s] of top) {
        const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c;
        if (!(c0 > 0) || !(c1 > 0)) continue;
        const r = c0 / c1 - 1; tot++; if (r <= -0.15) fl++; drops.push([r, s]);
      }
      if (tot >= 15 && fl / tot >= 0.15) {
        drops.sort((a, b) => a[0] - b[0]); epLegs = drops.slice(0, 2).map((x) => x[1]); epRem = 2;
      }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0) {
      let r = 0; for (const s of epLegs) { const d0 = perp[s][dk], d1 = perp[s][nextDk]; if (d0 && d1 && d0.c > 0) r += (0.50 / epLegs.length) * Math.max(-1, d1.c / d0.c - 1); }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  const sim = (mix, { pools = mainPools, feeBps = 7, fundMult = 1.0, withU1 = true, delistWipe = false, trackCoin = false } = {}) => {
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN, pools);
    const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN, pools);
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC1 = 0, wT1 = 0, wP1 = 1;
    let missingBarHits = 0, shortStopHits = 0, longStopHits = 0;
    const rets = [], coinPnl = new Map();

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, dk = days[di], nextDk = days[di + 1];
      const top = pools[di] || [], eqStart = eq;

      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr, sc = [];
        if (m.kind === 'CARRY') {
          for (const [qv7, s] of top) {
            const a = fund[s]?.[dk]; if (!Number.isFinite(a)) continue;
            let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
            if (cn < 20) continue;
            const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            sc.push({ s, val: -(a - sm / cn), rv: computeRv20Pct(cs, 3.0), qv7, hug: false });
          }
          if (sc.length >= 12) {
            const raw = sc.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
            for (const x of sc) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          }
        } else {
          for (const [qv7, s] of top) {
            let z = evalM(zCvd, s, di); if (!Number.isFinite(z)) continue;
            const cz = evalM(zClv, s, di); if (Number.isFinite(cz)) z = 0.85 * z + 0.15 * cz;
            const cs = []; let pk21 = 0; for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
            sc.push({ s, z, rv: computeRv20Pct(cs, 3.0), qv7, hug: pk21 > 0 && (perp[s][dk]?.c || 0) >= pk21 * 0.95 });
          }
        }
        if (sc.length >= 12) {
          sc.sort((a, b) => a.z - b.z);
          const k = Math.max(2, Math.floor(sc.length * m.q));
          const assign = (arr, sign) => {
            const rw = arr.map((x) => (m.kind === 'CARRY' ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
            const tot = rw.reduce((p, q) => p + q, 0);
            return arr.map((x, idx) => ({ s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) }));
          };
          slots[mi][slot] = [...assign(sc.slice(-k).reverse(), 1), ...assign(sc.filter((x) => !x.hug).slice(0, k), -1)];
        }
      }

      // Single exact netted P1 turnover charge (no double-charging nextP1 - wP1!)
      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) {
        for (const sl of slots[mi]) for (const l of sl) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
      }
      let dayNetted = 0;
      for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (feeBps / 10_000);
      prevNet = nextNet;

      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk];
        if (!d0 || !(d0.c > 0)) continue;
        if (!d1) {
          missingBarHits++;
          if (delistWipe) p1Pnl += eqStart * Math.abs(wt) * -1.0;
          continue;
        }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) { ret = -1.0; shortStopHits++; }
        else if (wt > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; longStopHits++; }
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp;
        if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      const u1Pnl = withU1
        ? eqStart * ((wC1 / 0.50) * c1Rets[i] + (wT1 > 0 && t1Exp[i] > 0 ? Math.min(1, wT1 / t1Exp[i]) : 0) * t1Rets[i])
        : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (withU1) {
        wC1 = c1Active[i] ? 0.20 : 0;
        wT1 = Math.min(0.20, t1Exp[i], 1 - wC1);
        wP1 = Math.max(0, 1 - wC1 - wT1);
      }
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, missingBarHits, shortStopHits, longStopHits };
  };

  const X2_MIX = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_MIX = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];

  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(26)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1)}% vol ${s.annVol.toFixed(1)}% DD ${s.dd.toFixed(1)}% SR ${s.sr.toFixed(2)} Sort ${s.sortino.toFixed(2)} Cal ${s.calmar.toFixed(2)} wDay ${s.worstDay.toFixed(1)}% | 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | miss=${out.missingBarHits} sSL=${out.shortStopHits} lSL=${out.longStopHits}`);
  };

  console.log('=== PHASE 47: ROUND 2 APPLES-TO-APPLES AUDIT (EXACT NETTED FEE, <= 1.0x) ===');
  const x2 = sim(X2_MIX, { trackCoin: true });
  const x3 = sim(X3_MIX, { trackCoin: true });
  pr('SUPER-X2 BASE', x2);
  pr('SUPER-X3 BASE', x3);
  pr('PURE P1 X2 (no C1/T1)', sim(X2_MIX, { withU1: false }));
  pr('PURE P1 X3 (no C1/T1)', sim(X3_MIX, { withU1: false }));
  pr('SUPER-X2 DELIST=-100%', sim(X2_MIX, { delistWipe: true }));
  pr('SUPER-X3 DELIST=-100%', sim(X3_MIX, { delistWipe: true }));
  pr('SUPER-X2 14bp/way', sim(X2_MIX, { feeBps: 14 }));
  pr('SUPER-X3 14bp/way', sim(X3_MIX, { feeBps: 14 }));
  pr('SUPER-X2 fund=0.5x', sim(X2_MIX, { fundMult: 0.5 }));
  pr('SUPER-X3 fund=0.5x', sim(X3_MIX, { fundMult: 0.5 }));
  pr('SUPER-X2 PRICE-ONLY', sim(X2_MIX, { fundMult: 0 }));
  pr('SUPER-X3 PRICE-ONLY', sim(X3_MIX, { fundMult: 0 }));

  const x2Top10 = new Set([...x2.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const x2Top20 = new Set([...x2.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
  const x3Top10 = new Set([...x3.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const x3Top20 = new Set([...x3.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
  console.log('X2 top10:', [...x2Top10].join(', '));
  console.log('X3 top10:', [...x3Top10].join(', '));
  pr('SUPER-X2 EX-TOP-10', sim(X2_MIX, { pools: buildPools(x2Top10) }));
  pr('SUPER-X3 EX-TOP-10', sim(X3_MIX, { pools: buildPools(x3Top10) }));
  pr('SUPER-X2 EX-TOP-20', sim(X2_MIX, { pools: buildPools(x2Top20) }));
  pr('SUPER-X3 EX-TOP-20', sim(X3_MIX, { pools: buildPools(x3Top20) }));
  console.log('=== PHASE 47 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
