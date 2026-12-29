/**
 * PHASE 43B — APPLES-TO-APPLES `TSZ_OWN` / `TSZ_REL` / `FLOW_ABSORB` vs LIVE `V2G` (`daily MAD RobZ -> Multi-EWM`!)
 *
 * Strictly matches `shadowWalletPerpCvd.js` exact pipeline:
 *   1. Daily cross-sectional `MAD RobZ (±4.0)` FIRST (removes market-wide days!)
 *   2. Causal `Multi-EWM (0.25*hl3 + 0.50*hl7 + 0.25*hl21)`
 *   3. `√|z| * (1/rv20(floor 3%)) * adv^0.25`, `SL+100%w / longSL-50%c`, exact pre-fee `eqStart`, `<= 1.0x`
 * Plus `lag+2d`, `PRICE-ONLY`, `50bp/way`, `EX-TOP-10/20`, `6` disjoint halves, and `SUPER-X4` blend + `4k` bootstrap!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const corr = (a, b) => {
  const n = Math.min(a.length, b.length); if (n < 10) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return num / Math.sqrt(da * db + 1e-18);
};
function stats(rets, daysSub) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const h = Math.floor(rets.length / 2);
  const srOf = (a) => (std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0);
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const sr25 = i25 >= 0 ? srOf(rets.slice(i25)) : 0;
  return { eq, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), sr25, yrs };
}
function seededShuffle(arr, seed) {
  const a = [...arr]; let x = seed >>> 0;
  const rnd = () => { x = (Math.imul(1664525, x) + 1013904223) >>> 0; return x / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function blockBoot(rets, trials = 4000, block = 14) {
  let seed = 1337; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0; const sample = [];
    while (sample.length < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let k = 0; k < block && sample.length < n; k++) { const r = rets[st + k]; sample.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
    }
    srs.push(std(sample) > 1e-9 ? (mean(sample) / std(sample)) * Math.sqrt(365) : 0);
    dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return { srP5: srs[Math.floor(trials * 0.05)], ddP95: dds[Math.floor(trials * 0.95)], pDd30: (dds.filter((d) => d >= 30).length / trials) * 100 };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const h = r[2], l = r[3], c = r[4], qv = r[5], tr = r[6], tbq = r[7];
      dm[dk] = {
        h, l, c, qv,
        cvd: qv > 0 ? (2 * tbq - qv) / qv : NaN,
        clv: h > l ? (2 * c - h - l) / (h - l) : NaN,
        rng: c > 0 ? Math.max(0.02, (h - l) / c) : NaN,
        tsz: tr > 0 ? qv / tr : NaN
      };
      daySet.add(dk);
    }
    perp[s] = dm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); }
      fund[s] = fm;
    } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort();
  const symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1);

  // Precompute causal cross-sectional median tsz & causal own trailing 28d median tsz
  const medTszByDi = days.map((dk) => {
    const a = []; for (const s of symsAll) { const v = perp[s][dk]?.tsz; if (v > 0) a.push(v); }
    return a.length >= 10 ? Math.max(10, medOf(a)) : 500;
  });
  for (const s of symsAll) {
    const tsArr = [];
    for (let di = 0; di < days.length; di++) {
      const r = perp[s][days[di]];
      if (r && r.tsz > 0) {
        tsArr.push(r.tsz);
        if (tsArr.length > 28) tsArr.shift();
        r.ownMedTsz = tsArr.length >= 7 ? Math.max(10, medOf(tsArr)) : NaN;
      }
    }
  }

  const buildPools = (allowedSet, excludeCoins = null) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [];
      for (const s of symsAll) {
        if (allowedSet && !allowedSet.has(s)) continue;
        if (excludeCoins && excludeCoins.has(s)) continue;
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
        if (qN < 5) continue; cands.push([qSum / qN, s]);
      }
      cands.sort((a, b) => b[0] - a[0]); pools[di] = cands.slice(0, 75);
    }
    return pools;
  };
  const mainPools = buildPools(null);

  // Build daily cross-sectional MAD RobZ map for ANY raw feature extractor!
  const buildDailyRobZ = (rawFn, pools = mainPools) => {
    const zByDi = new Array(days.length).fill(null);
    for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
      const top = pools[di] || pools[startIdx] || [];
      const vals = [];
      for (const [, s] of top) { const v = rawFn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
      if (vals.length < 8) continue;
      const raw = vals.map((x) => x[0]), med = medOf(raw);
      const mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      const m = new Map();
      for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad)));
      zByDi[di] = m;
    }
    return zByDi;
  };

  const evalMulti = (zByDi, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) {
        const v = zByDi[di - d]?.get(s);
        if (!Number.isFinite(v)) continue;
        const w = Math.pow(dec, d); num += w * v; den += w; cnt++;
      }
      if (cnt < 7 || den <= 0) return NaN;
      vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  const simFromZ = (zPrimary, zClv = null, {
    clvW = 0.15, pools = mainPools, trCount = 7, qFrac = 0.15,
    feeBps = 7, fundMult = 1.0, lag = 0, useConv = true, trackCoin = false, peakDef = true
  } = {}) => {
    let eq = 10_000; const rets = [], coinPnl = new Map();
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1];
      const top = pools[sigDi] || [], eqStart = eq;
      const scored = [];
      for (const [qv7, s] of top) {
        let z = evalMulti(zPrimary, s, sigDi);
        if (!Number.isFinite(z)) continue;
        if (zClv && clvW > 0) { const cz = evalMulti(zClv, s, sigDi); if (Number.isFinite(cz)) z = (1 - clvW) * z + clvW * cz; }
        const cs = []; let pk21 = 0;
        for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
        const cNow = perp[s][days[sigDi]]?.c || 0;
        scored.push({ s, z, rv: computeRv20Pct(cs, 3.0), qv7, hug: peakDef && pk21 > 0 && cNow >= pk21 * 0.95 });
      }
      if (scored.length >= 12) {
        scored.sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(scored.length * qFrac));
        const shorts = scored.filter((x) => !x.hug).slice(0, k);
        const longs = scored.slice(-k).reverse();
        const slot = di % trCount, prev = slots[slot], cap = eq / trCount;
        const assign = (arr, sign) => {
          const rw = arr.map((x) => (useConv ? Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5) : 1) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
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
          let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c), stopped = false;
          if (l.sign < 0 && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.sign > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          const dp = l.notional * ret - l.sign * l.notional * ((fund[l.s]?.[nextDk] || 0) * fundMult);
          pnl += dp; if (trackCoin) coinPnl.set(l.s, (coinPnl.get(l.s) || 0) + dp / eqStart);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl };
  };

  // Exact CARRY(1/45)
  const simCarry = (pools = mainPools) => {
    let eq = 10_000; const rets = []; const slots = Array.from({ length: 7 }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1], top = pools[di] || [], eqStart = eq;
      const sc = [];
      for (const [qv7, s] of top) {
        const a = fund[s]?.[dk]; if (!Number.isFinite(a)) continue;
        let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
        if (cn < 20) continue;
        const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
        sc.push({ s, val: -(a - sm / cn), rv: computeRv20Pct(cs, 3.0), qv7 });
      }
      if (sc.length >= 12) {
        const vals = sc.map((x) => x.val), med = medOf(vals), mad = Math.max(1e-7, medOf(vals.map((v) => Math.abs(v - med))) * 1.4826);
        for (const x of sc) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
        sc.sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(sc.length * 0.15)), slot = di % 7, prev = slots[slot], cap = eq / 7;
        const assign = (arr, sign) => { const rw = arr.map((x) => (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25)); const tot = rw.reduce((p, q) => p + q, 0); return arr.map((x, idx) => ({ s: x.s, sign, notional: cap * 0.5 * (rw[idx] / tot) })); };
        const nxt = [...assign(sc.slice(-k).reverse(), 1), ...assign(sc.slice(0, k), -1)];
        const pMap = new Map(prev.map((l) => [l.s, l.sign * l.notional])), nMap = new Map(nxt.map((l) => [l.s, l.sign * l.notional]));
        let turn = 0; for (const sy of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(sy) || 0) - (pMap.get(sy) || 0));
        eq -= turn * (7 / 10_000); slots[slot] = nxt;
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.s][dk], d1 = perp[l.s][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c), stopped = false;
          if (l.sign < 0 && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.sign > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          pnl += l.notional * ret - l.sign * l.notional * (fund[l.s]?.[nextDk] || 0);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl); rets.push(eq / eqStart - 1);
    }
    return rets;
  };

  const fCvd = (s, di) => perp[s][days[di]]?.cvd ?? NaN;
  const fClv = (s, di) => perp[s][days[di]]?.clv ?? NaN;
  const fTszOwn = (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.tsz > 0 && r.ownMedTsz > 0 ? r.cvd * Math.log(1 + r.tsz / r.ownMedTsz) : NaN; };
  const fTszRel = (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.tsz > 0 ? r.cvd * Math.log(1 + r.tsz / medTszByDi[di]) : NaN; };
  const fAbsorb = (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.rng > 0 ? r.cvd / r.rng : NaN; };
  const fTszSign = (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.tsz > 0 && r.ownMedTsz > 0 ? Math.sign(r.cvd) * Math.log(1 + r.tsz / r.ownMedTsz) : NaN; };
  const fTszOwnSq = (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.tsz > 0 && r.ownMedTsz > 0 ? r.cvd * Math.sqrt(r.tsz / r.ownMedTsz) : NaN; };

  const zCvd = buildDailyRobZ(fCvd);
  const zClv = buildDailyRobZ(fClv);
  const zTszOwn = buildDailyRobZ(fTszOwn);
  const zTszRel = buildDailyRobZ(fTszRel);
  const zAbsorb = buildDailyRobZ(fAbsorb);
  const zTszSign = buildDailyRobZ(fTszSign);
  const zTszOwnSq = buildDailyRobZ(fTszOwnSq);

  const rV7 = simFromZ(zCvd, zClv, { trCount: 7, qFrac: 0.15, trackCoin: true });
  const rV3 = simFromZ(zCvd, zClv, { trCount: 3, qFrac: 0.10 });
  const rEns = rV7.rets.map((x, i) => 0.5 * (x + rV3.rets[i]));
  const rCry = simCarry();

  const pr = (nm, r, ref = rEns) => {
    const st = stats(r, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(st.eq).toLocaleString().padStart(7)} DD ${st.dd.toFixed(1).padStart(4)}% SR ${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)}) 25+:${st.sr25.toFixed(2)} c=${corr(r, ref).toFixed(2)} | ${st.yrs}`);
  };

  console.log('=== [1] APPLES-TO-APPLES DAILY MAD RobZ -> Multi-EWM (mega_7y) ===');
  pr('V2G 7T (live baseline)', rV7.rets);
  pr('V2G ENS (SUPER-X2 ref)', rEns);
  pr('CARRY(1/45) solo', rCry);

  const rTO = simFromZ(zTszOwn, zClv, { trCount: 7, qFrac: 0.15, trackCoin: true });
  const rTO0 = simFromZ(zTszOwn, null, { clvW: 0, trCount: 7, qFrac: 0.15 });
  const rTO3 = simFromZ(zTszOwn, zClv, { trCount: 3, qFrac: 0.10 });
  const rTOens = rTO.rets.map((x, i) => 0.5 * (x + rTO3.rets[i]));
  const rTR = simFromZ(zTszRel, zClv, { trCount: 7, qFrac: 0.15, trackCoin: true });
  const rTR0 = simFromZ(zTszRel, null, { clvW: 0, trCount: 7, qFrac: 0.15 });
  const rAbs = simFromZ(zAbsorb, zClv, { trCount: 7, qFrac: 0.15 });
  const rTS = simFromZ(zTszSign, zClv, { trCount: 7, qFrac: 0.15 });
  const rTOSq = simFromZ(zTszOwnSq, zClv, { trCount: 7, qFrac: 0.15 });

  pr('TSZ_OWN 7T (no CLV)', rTO0.rets);
  pr('TSZ_OWN 7T (+CLV15)', rTO.rets);
  pr('TSZ_OWN ENS (7T+3T +CLV15)', rTOens);
  pr('TSZ_OWN_SQRT 7T (+CLV15)', rTOSq.rets);
  pr('TSZ_SIGN_ONLY 7T (+CLV15)', rTS.rets);
  pr('TSZ_REL 7T (no CLV)', rTR0.rets);
  pr('TSZ_REL 7T (+CLV15)', rTR.rets);
  pr('FLOW_ABSORB 7T (+CLV15)', rAbs.rets);

  console.log('\n=== [2] BRUTAL STRESS TESTS ON TSZ_OWN vs V2G (7T) ===');
  const vTop = new Set([...rV7.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const tTop = new Set([...rTO.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const tRelTop = new Set([...rTR.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  pr('V2G 7T lag+2d', simFromZ(zCvd, zClv, { lag: 2 }).rets);
  pr('TSZ_OWN 7T lag+2d', simFromZ(zTszOwn, zClv, { lag: 2 }).rets);
  pr('TSZ_REL 7T lag+2d', simFromZ(zTszRel, zClv, { lag: 2 }).rets);
  pr('V2G 7T PRICE-ONLY', simFromZ(zCvd, zClv, { fundMult: 0 }).rets);
  pr('TSZ_OWN 7T PRICE-ONLY', simFromZ(zTszOwn, zClv, { fundMult: 0 }).rets);
  pr('TSZ_REL 7T PRICE-ONLY', simFromZ(zTszRel, zClv, { fundMult: 0 }).rets);
  pr('V2G 7T 50bp/way', simFromZ(zCvd, zClv, { feeBps: 50 }).rets);
  pr('TSZ_OWN 7T 50bp/way', simFromZ(zTszOwn, zClv, { feeBps: 50 }).rets);
  pr('TSZ_REL 7T 50bp/way', simFromZ(zTszRel, zClv, { feeBps: 50 }).rets);
  pr('V2G 7T EX-TOP-10', simFromZ(buildDailyRobZ(fCvd, buildPools(null, vTop)), buildDailyRobZ(fClv, buildPools(null, vTop)), { pools: buildPools(null, vTop) }).rets);
  pr('TSZ_OWN 7T EX-TOP-10', simFromZ(buildDailyRobZ(fTszOwn, buildPools(null, tTop)), buildDailyRobZ(fClv, buildPools(null, tTop)), { pools: buildPools(null, tTop) }).rets);
  pr('TSZ_REL 7T EX-TOP-10', simFromZ(buildDailyRobZ(fTszRel, buildPools(null, tRelTop)), buildDailyRobZ(fClv, buildPools(null, tRelTop)), { pools: buildPools(null, tRelTop) }).rets);

  console.log('\n=== [3] 6 TRUE DISJOINT 380-COIN HALVES (exact RobZ pipeline) ===');
  for (const [nm, fn] of [['V2G 7T', fCvd], ['TSZ_OWN 7T', fTszOwn], ['TSZ_REL 7T', fTszRel]]) {
    const srs = [];
    for (let pair = 1; pair <= 3; pair++) {
      const sh = seededShuffle(symsAll, pair * 104729 + 17);
      for (const half of [new Set(sh.slice(0, Math.floor(sh.length / 2))), new Set(sh.slice(Math.floor(sh.length / 2)))]) {
        const pl = buildPools(half);
        srs.push(stats(simFromZ(buildDailyRobZ(fn, pl), buildDailyRobZ(fClv, pl), { pools: pl }).rets, daysSub).sr);
      }
    }
    console.log(`  ${nm.padEnd(12)} 6 halves: ${srs.map((v)=>v.toFixed(2)).join(' / ')} | mean=${mean(srs).toFixed(2)} | pos=${srs.filter(v=>v>0).length}/6`);
  }

  console.log('\n=== [4] CORR & BOOTSTRAP: X2 vs X3 vs X4 ===');
  console.log(`  corr(V2G, TSZ_OWN)=${corr(rV7.rets, rTO.rets).toFixed(3)} | corr(V2G, TSZ_REL)=${corr(rV7.rets, rTR.rets).toFixed(3)} | corr(TSZ_OWN, CARRY)=${corr(rTO.rets, rCry).toFixed(3)} | corr(TSZ_REL, CARRY)=${corr(rTR.rets, rCry).toFixed(3)}`);
  const x3 = rEns.map((x, i) => 0.75 * x + 0.25 * rCry[i]);
  const x4Own = rEns.map((x, i) => 0.45 * x + 0.30 * rTOens[i] + 0.25 * rCry[i]);
  const x4OwnR = rTOens.map((x, i) => 0.75 * x + 0.25 * rCry[i]);
  const x4Rel = rEns.map((x, i) => 0.45 * x + 0.30 * rTR.rets[i] + 0.25 * rCry[i]);
  for (const [nm, arr] of [
    ['X2: 100% V2G ENS', rEns],
    ['X3: 75% V2G + 25% CRY', x3],
    ['X4a: 45V+30TO_ENS+25CRY', x4Own],
    ['X4b: 75% TO_ENS + 25% CRY', x4OwnR],
    ['X4c: 45V+30TSZ_REL+25CRY', x4Rel]
  ]) {
    pr(nm, arr);
    const bt = blockBoot(arr, 4000, 14);
    console.log(`     boot(4k): SR_P5=${bt.srP5.toFixed(2)} | DD_P95=${bt.ddP95.toFixed(1)}% | P(DD>=30%)=${bt.pDd30.toFixed(1)}%`);
  }
  console.log('=== PHASE 43B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
