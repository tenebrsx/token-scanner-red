/**
 * PHASE 49E — FINAL V3 SPEC CHECK: CASH-PARK vs REPLACE, `T11` BLOWOFF, `CARRY`,
 * NET-EXPOSURE AUDIT, & EXACT `S5<-30%` vs `S7<-35%` DESTRUCTION + `boot10k`!
 *
 * Also checks: does `CASH-PARK` create dangerous net-long drift in a sustained bear (2022),
 * or is `S5<-30%` [CASH] strictly cleaner AND stronger than [REPLACE] across ALL stresses?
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
  for (let i = 0; i < rets.length; i++) {
    eq *= 1 + rets[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + rets[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2);
  const i25 = daysSub.findIndex((d) => d >= '2025-01-01');
  const i26 = daysSub.findIndex((d) => d >= '2026-01-01');
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map((y) => byYr[y] != null ? `${y.slice(2)}:${byYr[y]>=1?'+':''}${Math.round((byYr[y]-1)*100)}` : '').filter(Boolean).join(' ');
  return { eq, cagr, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), cal: dd > 0 ? cagr / (dd * 100) : 0, sr25: srOf(rets.slice(i25)), sr26: srOf(rets.slice(i26)), yrs };
}
function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 2026; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) { const st = Math.floor(rnd() * (n - block)); for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; } }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0); dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return { srP5: srs[Math.floor(trials * 0.05)], ddP95: dds[Math.floor(trials * 0.95)], pDd20: (dds.filter((x) => x >= 20).length / trials) * 100, pDd30: (dds.filter((x) => x >= 30).length / trials) * 100 };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, lastDayBySym = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {}; let lastDk = '';
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      if (dk > lastDk) lastDk = dk; daySet.add(dk);
    }
    perp[s] = dm; lastDayBySym[s] = lastDk;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1), archiveEnd = days[days.length - 1];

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
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1]; let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length >= 50 && d0.c > mean(cs)) { const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365)); const w = 0.10 * Math.min(1, 0.25 / rvAnn); wSum += w; pnl += w * (d1.c / d0.c - 1); }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }
  const c1Rets = [], c1Active = []; let epRem = 0, epLegs = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    if (epRem === 0) {
      const top = mainPools[di] || []; let fl = 0, tot = 0; const drops = [];
      for (const [, s] of top) { const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c; if (!(c0 > 0) || !(c1 > 0)) continue; const r = c0 / c1 - 1; tot++; if (r <= -0.15) { fl++; drops.push({ r, s }); } }
      if (tot >= 15 && fl / tot >= 0.15) { drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 50).map((x) => x.s); epRem = 2; }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0 && epLegs.length) {
      const wCoin = Math.min(0.50 / epLegs.length, 0.025); let r = 0;
      for (const s of epLegs) { const d0 = perp[s][dk], d1 = perp[s][nextDk]; if (d0 && d1 && d0.c > 0) r += wCoin * Math.max(-1, d1.c / d0.c - 1); else if (d0 && !d1 && lastDayBySym[s] === dk && dk < archiveEnd) r += wCoin * -1.0; }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  const buildDayData = (pools) => {
    const buildZ = (fn) => {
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
    const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN), zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
    const evalM = (zm, s, di) => {
      let vs = 0, ws = 0;
      for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
        const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
        for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zm[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
        if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
      }
      return vs / ws;
    };
    const cands = new Array(days.length).fill(null), crys = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], top = pools[di] || [], rows = [], cry = [];
      for (const [qv7, s] of top) {
        const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
        const cvdZ = evalM(zCvd, s, di), clvZ = evalM(zClv, s, di);
        const cs = []; let pk21 = 0, qv20 = 0, qv20n = 0;
        for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (!rk || !(rk.c > 0)) continue; cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h; if (rk.qv > 0) { qv20 += rk.qv; qv20n++; } }
        const rv = computeRv20Pct(cs, 3.0);
        const rN = (n) => { const cn = perp[s][days[Math.max(0, di - n)]]?.c; return cn > 0 ? d0.c / cn - 1 : 0; };
        const qvSpike = qv20n > 0 && qv20 > 0 ? d0.qv / (qv20 / qv20n) : 1;
        const obj = { s, rv, qv7, ret1: rN(1), ret5: rN(5), ret7: rN(7), qvSpike, hug: pk21 > 0 && d0.c >= pk21 * 0.95 };
        if (Number.isFinite(cvdZ)) rows.push({ ...obj, z: Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ });
        if (Number.isFinite(fund[s]?.[dk])) {
          let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
          if (cn >= 20) cry.push({ ...obj, val: -(fund[s][dk] - sm / cn), hug: false });
        }
      }
      if (cry.length >= 12) { const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826); for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad)); }
      cands[di] = rows; crys[di] = cry;
    }
    return { cands, crys };
  };
  const mainData = buildDayData(mainPools);

  // Tests exact live buffer hysteresis (`bufferQuantileFrac = 0.25`)!
  const sim = (mix, filterFn, { data = mainData, mode = 'REPLACE', feeBps = 7, fundMult = 1.0, lag = 0, useBuf = true, applyToCarry = false, trackCoin = false } = {}) => {
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1, toSum = 0;
    let netSum = 0, netMax = 0, cashAvg = 0;
    const rets = [], coinPnl = new Map();
    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1], eqStart = eq;
      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const sc = m.kind === 'CARRY' ? (data.crys[sigDi] || []) : (data.cands[sigDi] || []);
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z), k = Math.max(2, Math.floor(sorted.length * m.q));
        const isCarry = m.kind === 'CARRY';
        const ok = (x, sign) => (isCarry && !applyToCarry) || filterFn(x, sign);
        const weightFn = (x) => (isCarry ? 1 : Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5)) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25);

        const prevSymsL = new Set(slots[mi][slot].filter((l) => l.sign > 0).map((l) => l.s));
        const prevSymsS = new Set(slots[mi][slot].filter((l) => l.sign < 0).map((l) => l.s));
        const buildSide = (basePool, sign, prevSet) => {
          let pickedBase;
          if (useBuf && !isCarry && prevSet.size) {
            const bufK = Math.max(k + 1, Math.floor(sorted.length * 0.25));
            const bufIdx = new Set(basePool.slice(0, bufK).map((x) => x.s));
            const keptPrev = basePool.filter((x) => prevSet.has(x.s) && bufIdx.has(x.s) && (mode !== 'REPLACE' || ok(x, sign)));
            const kpSet = new Set(keptPrev.map((x) => x.s));
            pickedBase = [...keptPrev, ...basePool.filter((x) => !kpSet.has(x.s) && (mode !== 'REPLACE' || ok(x, sign)))].slice(0, k);
          } else {
            pickedBase = basePool.filter((x) => mode !== 'REPLACE' || ok(x, sign)).slice(0, k);
          }
          if (!pickedBase.length) return [];
          const rw = pickedBase.map(weightFn), tot = rw.reduce((a, b) => a + b, 0);
          if (mode === 'CASH') {
            return pickedBase.map((x, idx) => ok(x, sign) ? { s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) } : null).filter(Boolean);
          }
          return pickedBase.map((x, idx) => ({ s: x.s, sign, w: (0.5 / m.tr) * (rw[idx] / tot) }));
        };
        slots[mi][slot] = [...buildSide([...sorted].reverse(), 1, prevSymsL), ...buildSide(sorted.filter((x) => !x.hug), -1, prevSymsS)];
      }
      const nextNet = new Map();
      let gross = 0, net = 0;
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1);
      for (const [, wt] of nextNet) { gross += Math.abs(wt); net += wt; }
      netSum += net; if (Math.abs(net) > netMax) netMax = Math.abs(net); cashAvg += Math.max(0, wP1 - gross);
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      toSum += dayNetted; eq -= eq * dayNetted * (feeBps / 10_000); prevNet = nextNet;
      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
        if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) p1Pnl += eqStart * Math.abs(wt) * -1.0; continue; }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) ret = -1.0; else if (wt > 0 && d1.c <= d0.c * 0.5) ret = -0.5;
        const dp = eqStart * Math.abs(wt) * ret - eqStart * wt * ((fund[sy]?.[nextDk] || 0) * fundMult);
        p1Pnl += dp; if (trackCoin) coinPnl.set(sy, (coinPnl.get(sy) || 0) + dp / eqStart);
      }
      const u1Pnl = eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]);
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl, toPct: (toSum / rets.length) * 100, netAvgPct: (netSum / rets.length) * 100, netMaxPct: netMax * 100, cashAvgPct: (cashAvg / rets.length) * 100 };
  };

  const X2 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3_15 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.425 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.425 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.15 }];
  const X3 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];
  const fNone = () => true;
  const fS5 = (x, sd) => !(sd < 0 && x.ret5 < -0.30);
  const fS7 = (x, sd) => !(sd < 0 && x.ret7 < -0.35);
  const fT11 = (x) => !(x.qvSpike > 4.0 && Math.abs(x.ret1) > 0.10);
  const fS5_B = (x, sd) => fS5(x, sd) && fT11(x);
  const fS7_B = (x, sd) => fS7(x, sd) && fT11(x);

  const pr = (nm, out) => {
    const s = stats(out.rets, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(s.eq).toLocaleString().padStart(9)} CAGR ${s.cagr.toFixed(1).padStart(5)}% DD ${s.dd.toFixed(1).padStart(4)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) Cal ${s.cal.toFixed(2)} | 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)} | TO=${out.toPct.toFixed(1)}% net=${out.netAvgPct.toFixed(1)}%(m${out.netMaxPct.toFixed(0)}%) cash=${out.cashAvgPct.toFixed(1)}% | ${s.yrs}`);
  };

  console.log('=== 1. LIVE-PARITY (buf=0.25!) CHECK: BASE vs S5<-30% vs S7<-35% vs +T11 (REPLACE & CASH) ===');
  for (const [nm, mx] of [['X2', X2], ['X3-15', X3_15], ['X3', X3]]) {
    console.log(`\n-- ${nm} (buf=0.25 live parity!) --`);
    const bOut = sim(mx, fNone, { mode: 'REPLACE', trackCoin: true });
    pr('BASE (buf=0.25)', bOut);
    pr('T11 only [REPLACE]', sim(mx, fT11, { mode: 'REPLACE' }));
    pr('T11 only [CASH]', sim(mx, fT11, { mode: 'CASH' }));
    pr('S5<-30% [REPLACE]', sim(mx, fS5, { mode: 'REPLACE' }));
    pr('S5<-30% [CASH]', sim(mx, fS5, { mode: 'CASH' }));
    pr('S7<-35% [REPLACE]', sim(mx, fS7, { mode: 'REPLACE' }));
    pr('S7<-35% [CASH]', sim(mx, fS7, { mode: 'CASH' }));
    pr('S5<-30%+T11 [REPLACE]', sim(mx, fS5_B, { mode: 'REPLACE' }));
    pr('S5<-30%+T11 [CASH]', sim(mx, fS5_B, { mode: 'CASH' }));
    pr('S7<-35%+T11 [REPLACE]', sim(mx, fS7_B, { mode: 'REPLACE' }));
    const winC = sim(mx, fS7_B, { mode: 'CASH' });
    pr('S7<-35%+T11 [CASH]', winC);
    const s5C = sim(mx, fS5, { mode: 'CASH' });
    const s7C = sim(mx, fS7, { mode: 'CASH' });
    // Destroy BOTH S5 [CASH] and S7 [CASH] and S7+T11 [CASH] on X2 only to stay crisp!
    if (nm === 'X2') {
      const t10 = new Set([...bOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
      const t20 = new Set([...bOut.coinPnl.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]));
      const p10 = buildDayData(buildPools(t10)), p20 = buildDayData(buildPools(t20));
      console.log('  -- X2 DESTRUCTION (buf=0.25): S7<-35% [CASH] vs BASE --');
      pr('  BASE lag+2d', sim(mx, fNone, { lag: 2 }));
      pr('  S7[CASH] lag+2d', sim(mx, fS7, { mode: 'CASH', lag: 2 }));
      pr('  BASE PRICE-ONLY', sim(mx, fNone, { fundMult: 0 }));
      pr('  S7[CASH] PRICE-ONLY', sim(mx, fS7, { mode: 'CASH', fundMult: 0 }));
      pr('  BASE 25bp/way', sim(mx, fNone, { feeBps: 25 }));
      pr('  S7[CASH] 25bp/way', sim(mx, fS7, { mode: 'CASH', feeBps: 25 }));
      pr('  BASE EX-TOP-10', sim(mx, fNone, { data: p10 }));
      pr('  S7[CASH] EX-TOP-10', sim(mx, fS7, { mode: 'CASH', data: p10 }));
      pr('  BASE EX-TOP-20', sim(mx, fNone, { data: p20 }));
      pr('  S7[CASH] EX-TOP-20', sim(mx, fS7, { mode: 'CASH', data: p20 }));
      const btB = boot10k(bOut.rets), bt5 = boot10k(s5C.rets), bt7 = boot10k(s7C.rets), bt7b = boot10k(winC.rets);
      console.log(`  boot10k BASE        : SR P5=${btB.srP5.toFixed(2)} DD P95=${btB.ddP95.toFixed(1)}% P>=20%=${btB.pDd20.toFixed(1)}% P>=30%=${btB.pDd30.toFixed(1)}%`);
      console.log(`  boot10k S5[CASH]    : SR P5=${bt5.srP5.toFixed(2)} DD P95=${bt5.ddP95.toFixed(1)}% P>=20%=${bt5.pDd20.toFixed(1)}% P>=30%=${bt5.pDd30.toFixed(1)}%`);
      console.log(`  boot10k S7[CASH]    : SR P5=${bt7.srP5.toFixed(2)} DD P95=${bt7.ddP95.toFixed(1)}% P>=20%=${bt7.pDd20.toFixed(1)}% P>=30%=${bt7.pDd30.toFixed(1)}%`);
      console.log(`  boot10k S7+T11[CASH]: SR P5=${bt7b.srP5.toFixed(2)} DD P95=${bt7b.ddP95.toFixed(1)}% P>=20%=${bt7b.pDd20.toFixed(1)}% P>=30%=${bt7b.pDd30.toFixed(1)}%`);
    } else {
      const btB = boot10k(bOut.rets), bt7 = boot10k(s7C.rets), bt7b = boot10k(winC.rets);
      console.log(`  boot10k BASE        : SR P5=${btB.srP5.toFixed(2)} DD P95=${btB.ddP95.toFixed(1)}% P>=20%=${btB.pDd20.toFixed(1)}% P>=30%=${btB.pDd30.toFixed(1)}%`);
      console.log(`  boot10k S7[CASH]    : SR P5=${bt7.srP5.toFixed(2)} DD P95=${bt7.ddP95.toFixed(1)}% P>=20%=${bt7.pDd20.toFixed(1)}% P>=30%=${bt7.pDd30.toFixed(1)}%`);
      console.log(`  boot10k S7+T11[CASH]: SR P5=${bt7b.srP5.toFixed(2)} DD P95=${bt7b.ddP95.toFixed(1)}% P>=20%=${bt7b.pDd20.toFixed(1)}% P>=30%=${bt7b.pDd30.toFixed(1)}%`);
    }
  }
  console.log('\n=== 2. COMPARE `useBuf=false` vs `useBuf=true` & `T11` STANDALONE PLATEAU ===');
  for (const [sp, r1] of [[3, 0.08], [3, 0.10], [4, 0.08], [4, 0.10], [4, 0.12], [5, 0.10]]) {
    const out = sim(X2, (x) => !(x.qvSpike > sp && Math.abs(x.ret1) > r1), { mode: 'CASH' });
    const s = stats(out.rets, daysSub);
    console.log(`T11 qv>${sp}x & |r1|>${Math.round(r1*100)}% [CASH] | $${Math.round(s.eq).toLocaleString().padStart(9)} DD ${s.dd.toFixed(1)}% SR ${s.sr.toFixed(2)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 25+:${s.sr25.toFixed(2)} 26:${s.sr26.toFixed(2)}`);
  }
  console.log('=== PHASE 49E DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
