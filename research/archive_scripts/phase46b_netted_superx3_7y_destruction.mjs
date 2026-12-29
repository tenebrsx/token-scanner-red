/**
 * PHASE 46B — EXACT UNIFIED NETTED `SUPER-X3` `7Y` (`2020-03 → 2026-12-26`) DESTRUCTION!
 *
 * Tests `SUPER-X2` (`50% V7 + 50% V3 + C1 48h + T1-10`) vs **`SUPER-X3` (`37.5% V7 + 37.5% V3 + 25% CARRY_1_45 + C1 48h + T1-10`)**
 * **WITH TRUE POSITION NETTING** (zero fake self-crossing fees!), exact pre-fee `eqStart`, real `7Y` funding,
 * `C1(br>=15%, 48h <= 20%)`, `T1-10(SMA50 <= 20%)`, `<= 1.0x` gross cap, AND:
 *   - Netted turnover savings (`gross_sub_turnover` vs `netted_turnover`!)
 *   - `lag+2d`, `PRICE-ONLY`, `25bp/way`, `50bp/way`, `EX-TOP-10`, `EX-TOP-20`
 *   - `2025–2026` blind, `2026 YTD`, worst `30d/90d/180d/365d` rolling windows
 *   - `10,000`-trial stationary block bootstrap (`block=14d`)!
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
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  const eqs = [10_000];
  for (let i = 0; i < rets.length; i++) {
    eq *= 1 + rets[i]; eqs.push(eq); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const h = Math.floor(rets.length / 2), srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const rollWorst = (w) => { let worst = 1e9, neg = 0, tot = 0; for (let i = w; i < eqs.length; i++) { const r = (eqs[i] / eqs[i - w] - 1) * 100; if (r < worst) worst = r; if (r < 0) neg++; tot++; } return { worst, negPct: tot ? (neg / tot) * 100 : 0 }; };
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return {
    eq, cagr, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)),
    sr25: i25 >= 0 ? srOf(rets.slice(i25)) : 0, sr26: i26 >= 0 ? srOf(rets.slice(i26)) : 0,
    yrs, r30: rollWorst(30), r90: rollWorst(90), r180: rollWorst(180), r365: rollWorst(365)
  };
}

function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 2026; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [], cagrs = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; }
    }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0);
    dds.push(dd * 100);
    cagrs.push((Math.pow(eq, 365 / n) - 1) * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b); cagrs.sort((a, b) => a - b);
  return {
    cagrMed: cagrs[Math.floor(trials * 0.5)], cagrP5: cagrs[Math.floor(trials * 0.05)],
    ddMed: dds[Math.floor(trials * 0.5)], ddP95: dds[Math.floor(trials * 0.95)],
    srP5: srs[Math.floor(trials * 0.05)],
    pDd30: (dds.filter((x) => x >= 30).length / trials) * 100,
    pDd50: (dds.filter((x) => x >= 50).length / trials) * 100,
    pLoss: (cagrs.filter((x) => x < 0).length / trials) * 100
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

  const buildPools = (excludeCoins = null) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [];
      for (const s of symsAll) {
        if (excludeCoins && excludeCoins.has(s)) continue;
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

  // Precompute T1-10 (SMA50 + Vol25% capped 1.0x) and C1 (br>=15%, 48h, 0.5x internal)
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length < 50) continue;
      const sma50 = mean(cs);
      if (d0.c > sma50) {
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
        drops.sort((a, b) => a[0] - b[0]);
        epLegs = drops.slice(0, 2).map((x) => x[1]);
        epRem = 2; // 48h!
      }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0) {
      let r = 0; for (const s of epLegs) { const d0 = perp[s][dk], d1 = perp[s][nextDk]; if (d0 && d1 && d0.c > 0) r += (0.50 / epLegs.length) * Math.max(-1, d1.c / d0.c - 1); }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  // Simulate unified NETTED P1 (tracks exact sub-sleeve target weights, nets overlapping coins BEFORE charging fee!)
  const simNetted = (mix, { pools = mainPools, feeBps = 7, fundMult = 1.0, lag = 0, withU1 = true, trackCoin = false } = {}) => {
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN, pools);
    const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN, pools);
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), unnettedTurn = 0, nettedTurn = 0;
    const prevSubs = mix.map(() => new Map());
    let wC1 = 0, wT1 = 0, wP1 = 1;
    const rets = [], coinPnl = new Map();

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1];
      const top = pools[sigDi] || [], eqStart = eq;

      // Rotate each P1 sub-sleeve slot weights (normalized to unit gross per sub-sleeve)
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const sc = [];
        if (m.kind === 'CARRY') {
          for (const [qv7, s] of top) {
            const a = fund[s]?.[days[sigDi]]; if (!Number.isFinite(a)) continue;
            let sm = 0, cn = 0; for (let k = Math.max(0, sigDi - 44); k <= sigDi; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
            if (cn < 20) continue;
            const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
            sc.push({ s, val: -(a - sm / cn), rv: computeRv20Pct(cs, 3.0), qv7, hug: false });
          }
          if (sc.length >= 12) {
            const raw = sc.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
            for (const x of sc) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          }
        } else {
          for (const [qv7, s] of top) {
            let z = evalM(zCvd, s, sigDi); if (!Number.isFinite(z)) continue;
            const cz = evalM(zClv, s, sigDi); if (Number.isFinite(cz)) z = 0.85 * z + 0.15 * cz;
            const cs = []; let pk21 = 0; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
            sc.push({ s, z, rv: computeRv20Pct(cs, 3.0), qv7, hug: pk21 > 0 && (perp[s][days[sigDi]]?.c || 0) >= pk21 * 0.95 });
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

      // Aggregate target netted weights across all P1 sub-sleeves scaled by wP1!
      const nextNet = new Map();
      let dayUnnetted = 0;
      for (let mi = 0; mi < mix.length; mi++) {
        const subMap = new Map();
        for (const sl of slots[mi]) for (const l of sl) subMap.set(l.s, (subMap.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
        for (const sy of new Set([...prevSubs[mi].keys(), ...subMap.keys()])) dayUnnetted += Math.abs((subMap.get(sy) || 0) - (prevSubs[mi].get(sy) || 0));
        prevSubs[mi] = subMap;
        for (const [sy, wt] of subMap) nextNet.set(sy, (nextNet.get(sy) || 0) + wt);
      }
      let dayNetted = 0;
      for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      unnettedTurn += dayUnnetted; nettedTurn += dayNetted;
      eq -= eq * dayNetted * (feeBps / 10_000);
      prevNet = nextNet;

      // Apply realized 1d PnL + funding + stops on netted P1 book
      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk];
        if (!d0 || !d1 || !(d0.c > 0)) continue;
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) ret = -1.0;
        else if (wt > 0 && d1.c <= d0.c * 0.5) ret = -0.5;
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp;
        if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      // Also mix U1 (C1 <= 20% + T1 <= 20%) strictly <= 1.0x!
      const u1Pnl = withU1
        ? eqStart * ((wC1 / 0.50) * c1Rets[i] + (wT1 > 0 && t1Exp[i] > 0 ? Math.min(1, wT1 / t1Exp[i]) : 0) * t1Rets[i])
        : 0;
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      if (withU1) {
        const nextC1 = c1Active[i] ? 0.20 : 0;
        const nextT1 = Math.min(0.20, t1Exp[i], 1 - nextC1);
        const nextP1 = Math.max(0, 1 - nextC1 - nextT1);
        eq -= eq * Math.abs(nextP1 - wP1) * (feeBps / 10_000);
        wC1 = nextC1; wT1 = nextT1; wP1 = nextP1;
      }
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, netSavePct: unnettedTurn > 0 ? (1 - nettedTurn / unnettedTurn) * 100 : 0, dailyNetToPct: (nettedTurn / rets.length) * 100 };
  };

  const X2_MIX = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_MIX = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];

  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(24)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1)}% DD ${s.dd.toFixed(1)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | netSav=${out.netSavePct.toFixed(1)}% TO=${out.dailyNetToPct.toFixed(1)}% | ${s.yrs}`);
  };

  console.log('=== PHASE 46B: TRUE UNIFIED NETTED SUPER-X2 vs SUPER-X3 (7Y, <= 1.0x) ===');
  const x2 = simNetted(X2_MIX, { trackCoin: true });
  const x3 = simNetted(X3_MIX, { trackCoin: true });
  pr('SUPER-X2 BASE (netted)', x2);
  pr('SUPER-X3 BASE (netted)', x3);
  pr('SUPER-X2 lag+2d', simNetted(X2_MIX, { lag: 2 }));
  pr('SUPER-X3 lag+2d', simNetted(X3_MIX, { lag: 2 }));
  pr('SUPER-X2 PRICE-ONLY', simNetted(X2_MIX, { fundMult: 0 }));
  pr('SUPER-X3 PRICE-ONLY', simNetted(X3_MIX, { fundMult: 0 }));
  pr('SUPER-X2 25bp/way', simNetted(X2_MIX, { feeBps: 25 }));
  pr('SUPER-X3 25bp/way', simNetted(X3_MIX, { feeBps: 25 }));
  pr('SUPER-X2 50bp/way', simNetted(X2_MIX, { feeBps: 50 }));
  pr('SUPER-X3 50bp/way', simNetted(X3_MIX, { feeBps: 50 }));

  const x3Top10 = new Set([...x3.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const x3Top20 = new Set([...x3.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
  pr('SUPER-X3 EX-TOP-10', simNetted(X3_MIX, { pools: buildPools(x3Top10) }));
  pr('SUPER-X3 EX-TOP-20', simNetted(X3_MIX, { pools: buildPools(x3Top20) }));

  console.log('\n=== ROLLING WORST WINDOWS & 10,000-TRIAL BLOCK BOOTSTRAP ===');
  for (const [nm, out] of [['SUPER-X2', x2], ['SUPER-X3', x3]]) {
    const s = stats(out.rets, daysSub);
    const bt = boot10k(out.rets, 10_000, 14);
    console.log(`  ${nm}: 30d=${s.r30.worst.toFixed(1)}%(${s.r30.negPct.toFixed(1)}%n) | 90d=${s.r90.worst.toFixed(1)}%(${s.r90.negPct.toFixed(1)}%n) | 180d=${s.r180.worst.toFixed(1)}%(${s.r180.negPct.toFixed(1)}%n) | 365d=${s.r365.worst.toFixed(1)}%(${s.r365.negPct.toFixed(1)}%n)`);
    console.log(`     boot10k: CAGR ${bt.cagrMed.toFixed(1)}% [P5 ${bt.cagrP5.toFixed(1)}%] | DD ${bt.ddMed.toFixed(1)}% [P95 ${bt.ddP95.toFixed(1)}%] | SR P5=${bt.srP5.toFixed(2)} | P(DD>=30%)=${bt.pDd30.toFixed(1)}% | P(DD>=50%)=${bt.pDd50.toFixed(2)}% | P(Loss)=${bt.pLoss.toFixed(2)}%`);
  }
  console.log('=== PHASE 46B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
