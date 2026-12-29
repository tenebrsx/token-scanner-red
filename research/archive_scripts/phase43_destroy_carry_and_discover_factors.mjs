/**
 * PHASE 43 — DESTROY `CARRY_ACCEL(1/45)` + HUNT NEW ORTHOGONAL `mega_7y` ALPHAS!
 *
 * Strictly causal (`<= di`), exact pre-fee `eqStart`, `BTC + 693` pure crypto perps (`2020-03 → 2026-12-26`),
 * `14 bp` RT baseline (`7 bp/way`), `SL+100%w / longSL-50%c`, `1/rv20(floor 3%) * adv^0.25`, `<= 1.0x`.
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
  let eq = 10_000, pk = 10_000, dd = 0;
  const byYr = {};
  for (let i = 0; i < rets.length; i++) {
    const r = rets[i]; eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
    const y = daysSub[i].slice(0, 4);
    byYr[y] = (byYr[y] ?? 1) * (1 + r);
  }
  const h = Math.floor(rets.length / 2);
  const srOf = (a) => (std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0);
  const yrs = ['2020','21','22','23','24','25','26'].map((yy) => {
    const k = yy.length === 4 ? yy : '20' + yy;
    return byYr[k] != null ? `${k.slice(2)}:${((byYr[k] - 1) * 100) >= 0 ? '+' : ''}${Math.round((byYr[k] - 1) * 100)}` : '';
  }).filter(Boolean).join(' ');
  return { eq, dd: dd * 100, sr: srOf(rets), h1: srOf(rets.slice(0, h)), h2: srOf(rets.slice(h)), yrs };
}

function seededShuffle(arr, seed) {
  const a = [...arr]; let x = seed >>> 0;
  const rnd = () => { x = (Math.imul(1664525, x) + 1013904223) >>> 0; return x / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, fundCnt = {};
  const daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const qv = r[5], tr = r[6], tbq = r[7];
      const h = r[2], l = r[3], c = r[4], o = r[1];
      dm[dk] = {
        o, h, l, c, qv, tr, tbq,
        cvd: qv > 0 ? (2 * tbq - qv) / qv : NaN,
        clv: h > l ? (2 * c - h - l) / (h - l) : NaN,
        rng: c > 0 ? Math.max(0.005, (h - l) / c) : NaN,
        tsz: tr > 0 ? qv / tr : NaN
      };
      daySet.add(dk);
    }
    perp[s] = dm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = {}, fc = {};
      for (const [ts, rt] of fa) {
        const dk = new Date(ts).toISOString().slice(0, 10);
        fm[dk] = (fm[dk] || 0) + Number(rt || 0);
        fc[dk] = (fc[dk] || 0) + 1;
      }
      fund[s] = fm; fundCnt[s] = fc;
    } catch { fund[s] = {}; fundCnt[s] = {}; }
  }
  const days = [...daySet].sort();
  const symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1);

  // Precompute cross-sectional median trade size per day
  const medTszByDi = days.map((dk) => {
    const a = []; for (const s of symsAll) { const v = perp[s][dk]?.tsz; if (v > 0) a.push(v); }
    return a.length >= 10 ? Math.max(10, medOf(a)) : 500;
  });

  // Precompute top-75 pools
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

  // Precompute daily funding helper
  const fundArr = (s, di, w, capAbs = Infinity) => {
    const a = [];
    for (let k = Math.max(0, di - w + 1); k <= di; k++) {
      let v = fund[s]?.[days[k]];
      if (v != null && Number.isFinite(v)) {
        if (capAbs < Infinity) v = Math.max(-capAbs, Math.min(capAbs, v));
        a.push(v);
      }
    }
    return a;
  };

  // Precompute multi-EWM(3/7/21) helper
  const evalMultiEwm = (vals) => {
    const weights = [[3, 0.25], [7, 0.50], [21, 0.25]];
    let vs = 0, ws = 0;
    for (const [hl, wt] of weights) {
      const dec = Math.exp(-Math.LN2 / hl);
      let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < vals.length; d++) {
        const v = vals[vals.length - 1 - d]; if (!Number.isFinite(v)) continue;
        const w = Math.pow(dec, d); num += w * v; den += w; cnt++;
      }
      if (cnt < 7 || den <= 0) return NaN;
      vs += wt * (num / den); ws += wt;
    }
    return ws > 0 ? vs / ws : NaN;
  };

  // Generic exact runner with pre-fee eqStart, SL+100w/-50c, 1/rv20(floor 3%)*adv^0.25, <=1.0x
  const sim = (sigFn, {
    pools = mainPools, feeBps = 7, fundMult = 1.0, lag = 0, trCount = 7, qFrac = 0.15,
    mode = 'LS', useConv = false, filterFn = null, trackCoin = false
  } = {}) => {
    let eq = 10_000; const rets = [], coinPnl = new Map();
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1];
      const top = pools[sigDi] || [];
      const eqStart = eq;
      const scored = [];
      for (const [qv7, s] of top) {
        if (filterFn && !filterFn(s, sigDi)) continue;
        const val = sigFn(s, sigDi, top);
        if (!Number.isFinite(val)) continue;
        const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
        scored.push({ s, val, rv: computeRv20Pct(cs, 3.0), qv7 });
      }
      if (scored.length >= 12) {
        const vals = scored.map((x) => x.val);
        const med = medOf(vals);
        const mad = Math.max(1e-7, medOf(vals.map((v) => Math.abs(v - med))) * 1.4826);
        for (const x of scored) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
        scored.sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(scored.length * qFrac));
        const slot = di % trCount, prev = slots[slot], cap = eq / trCount;
        const assign = (arr, sign, sideFrac) => {
          const rw = arr.map((x) => (useConv ? Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5) : 1) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
          const tot = rw.reduce((p, q) => p + q, 0);
          return arr.map((x, idx) => ({ s: x.s, sign, notional: cap * sideFrac * (rw[idx] / tot) }));
        };
        const nxt = mode === 'LONG' ? assign(scored.slice(-k).reverse(), 1, 0.5)
          : mode === 'SHORT' ? assign(scored.slice(0, k), -1, 0.5)
            : [...assign(scored.slice(-k).reverse(), 1, 0.5), ...assign(scored.slice(0, k), -1, 0.5)];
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
          pnl += dp;
          if (trackCoin) coinPnl.set(l.s, (coinPnl.get(l.s) || 0) + dp / eqStart);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl };
  };

  // V2G baseline (Multi-EWM RobZ CVD+CLV 85/15) for exact correlations & portfolio mixes
  const sigV2g = (s, di) => {
    const cv = [], cl = [];
    for (let k = Math.max(0, di - 27); k <= di; k++) {
      const r = perp[s][days[k]];
      cv.push(r?.cvd ?? NaN); cl.push(r?.clv ?? NaN);
    }
    const c = evalMultiEwm(cv), l = evalMultiEwm(cl);
    return Number.isFinite(c) ? (Number.isFinite(l) ? 0.85 * c + 0.15 * l : c) : NaN;
  };
  const rV2g7 = sim(sigV2g, { useConv: true, trCount: 7, qFrac: 0.15 }).rets;
  const rV2g3 = sim(sigV2g, { useConv: true, trCount: 3, qFrac: 0.10 }).rets;
  const rEns = rV2g7.map((x, i) => 0.5 * (x + rV2g3[i]));

  // Carry signal builders
  const carryRaw = (sw, lw, capAbs = Infinity, minL = 20) => (s, di) => {
    const a = fundArr(s, di, sw, capAbs), b = fundArr(s, di, lw, capAbs);
    if (a.length < Math.min(2, sw) || b.length < minL) return NaN;
    return -(mean(a) - mean(b));
  };
  const carryZ = (sw, lw, capAbs = Infinity, minL = 20) => (s, di) => {
    const a = fundArr(s, di, sw, capAbs), b = fundArr(s, di, lw, capAbs);
    if (a.length < Math.min(2, sw) || b.length < minL) return NaN;
    return -((mean(a) - mean(b)) / Math.max(1e-4, std(b)));
  };
  const carryMed = (sw, lw) => (s, di) => {
    const a = fundArr(s, di, sw), b = fundArr(s, di, lw);
    if (a.length < Math.min(2, sw) || b.length < 20) return NaN;
    return -(mean(a) - medOf(b));
  };
  const fundVolBreak = (s, di) => {
    const a = fundArr(s, di, 1), b = fundArr(s, di, 45);
    if (!a.length || b.length < 20) return NaN;
    return -(Math.abs(a[0]) - mean(b.map(Math.abs)));
  };
  const is8hOnly = (s, di) => {
    const cnt = fundCnt[s]?.[days[di]] || 0;
    return cnt > 0 && cnt <= 3;
  };
  const isFastFreq = (s, di) => (fundCnt[s]?.[days[di]] || 0) >= 6;

  const pr = (nm, r, ref = rEns) => {
    const st = stats(r, daysSub);
    console.log(`${nm.padEnd(28)} | $${Math.round(st.eq).toLocaleString().padStart(7)} DD ${st.dd.toFixed(1).padStart(4)}% SR ${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)}) c=${corr(r, ref).toFixed(2)} | ${st.yrs}`);
  };

  console.log('=== [1] DESTROYING CARRY_ACCEL(1/45) ON mega_7y ===');
  const rC145 = sim(carryRaw(1, 45), { trackCoin: true });
  pr('V2G ENS (SUPER-X2 ref)', rEns, rEns);
  pr('CARRY(1/45) BASE', rC145.rets);
  pr('CARRY(1/45) lag+1d', sim(carryRaw(1, 45), { lag: 1 }).rets);
  pr('CARRY(1/45) lag+2d', sim(carryRaw(1, 45), { lag: 2 }).rets);
  pr('CARRY(1/45) PRICE-ONLY', sim(carryRaw(1, 45), { fundMult: 0 }).rets);
  pr('CARRY(1/45) 25bp/way', sim(carryRaw(1, 45), { feeBps: 25 }).rets);
  pr('CARRY(1/45) 50bp/way', sim(carryRaw(1, 45), { feeBps: 50 }).rets);
  pr('CARRY(1/45) LONG-ONLY (0.5x)', sim(carryRaw(1, 45), { mode: 'LONG' }).rets);
  pr('CARRY(1/45) SHORT-ONLY(0.5x)', sim(carryRaw(1, 45), { mode: 'SHORT' }).rets);
  pr('CARRY(1/45) cap ±30bp/d', sim(carryRaw(1, 45, 0.003)).rets);
  pr('CARRY(1/45) cap ±50bp/d', sim(carryRaw(1, 45, 0.005)).rets);
  pr('CARRY(1/45) 8h-ONLY coins', sim(carryRaw(1, 45), { filterFn: is8hOnly }).rets);
  pr('CARRY(1/45) 1h/4h-ONLY coins', sim(carryRaw(1, 45), { filterFn: isFastFreq }).rets);
  pr('CARRY_Z(1/45) (own std)', sim(carryZ(1, 45)).rets);
  pr('CARRY_Z(3/45) (own std)', sim(carryZ(3, 45)).rets);
  pr('CARRY_MED(1/45) (vs med45)', sim(carryMed(1, 45)).rets);
  pr('CARRY_Z(1/45) lag+1d', sim(carryZ(1, 45), { lag: 1 }).rets);
  pr('CARRY_Z(1/45) PRICE-ONLY', sim(carryZ(1, 45), { fundMult: 0 }).rets);
  pr('CARRY_Z(1/45) 8h-ONLY', sim(carryZ(1, 45), { filterFn: is8hOnly }).rets);
  pr('CARRY_Z(1/45) LONG-ONLY', sim(carryZ(1, 45), { mode: 'LONG' }).rets);
  pr('CARRY_Z(1/45) SHORT-ONLY', sim(carryZ(1, 45), { mode: 'SHORT' }).rets);
  pr('FUND_VOL_BREAK (-|f|+m|f|)', sim(fundVolBreak).rets);

  // EX-TOP-10 / EX-TOP-20 on CARRY(1/45)
  const topCoins = [...rC145.coinPnl.entries()].sort((a, b) => b[1] - a[1]);
  const ex10 = new Set(topCoins.slice(0, 10).map((x) => x[0]));
  const ex20 = new Set(topCoins.slice(0, 20).map((x) => x[0]));
  pr('CARRY(1/45) EX-TOP-10', sim(carryRaw(1, 45), { pools: buildPools(null, ex10) }).rets);
  pr('CARRY(1/45) EX-TOP-20', sim(carryRaw(1, 45), { pools: buildPools(null, ex20) }).rets);

  // Live non-Binance vs Binance TAIL overlap check (top 10 LONG & bot 10 SHORT)!
  console.log('\n=== [1B] LIVE NON-BINANCE vs BINANCE CARRY(1/45) TAIL OVERLAP ===');
  const nbDir = path.join(BASE, 'wallet_p1_funding_daily');
  const nbFiles = (await fs.readdir(nbDir)).filter((f) => f.endsWith('.json') && fund[f.replace('.json', '')]);
  const ov = [];
  for (const f of nbFiles) {
    const s = f.replace('.json', '');
    const nb = JSON.parse(await fs.readFile(path.join(nbDir, f), 'utf8'));
    const common = Object.keys(nb).filter((d) => d in fund[s] && d <= '2026-12-26').sort();
    if (common.length < 25) continue;
    const last = common.at(-1);
    const nbA = -(nb[last] - mean(common.map((d) => nb[d])));
    const bnA = -(fund[s][last] - mean(common.map((d) => fund[s][d])));
    const nbSd = Math.max(1e-4, std(common.map((d) => nb[d])));
    const bnSd = Math.max(1e-4, std(common.map((d) => fund[s][d])));
    ov.push({ s, nbA, bnA, nbZ: nbA / nbSd, bnZ: bnA / bnSd });
  }
  const ovTop = (arr, k) => new Set([...ov].sort((a, b) => b[k] - a[k]).slice(0, 10).map((x) => x.s));
  const ovBot = (arr, k) => new Set([...ov].sort((a, b) => a[k] - b[k]).slice(0, 10).map((x) => x.s));
  const inter = (A, B) => [...A].filter((x) => B.has(x)).length;
  console.log(`  RAW: Long10 overlap=${inter(ovTop(ov,'nbA'), ovTop(ov,'bnA'))}/10 | Short10 overlap=${inter(ovBot(ov,'nbA'), ovBot(ov,'bnA'))}/10`);
  console.log(`  Z45: Long10 overlap=${inter(ovTop(ov,'nbZ'), ovTop(ov,'bnZ'))}/10 | Short10 overlap=${inter(ovBot(ov,'nbZ'), ovBot(ov,'bnZ'))}/10`);

  console.log('\n=== [2] HUNTING NEW ORTHOGONAL mega_7y FACTORS ===');
  const sigTszRel = (s, di) => {
    const vals = [];
    for (let k = Math.max(0, di - 27); k <= di; k++) {
      const r = perp[s][days[k]];
      vals.push(r && Number.isFinite(r.cvd) && r.tsz > 0 ? r.cvd * Math.log(1 + r.tsz / medTszByDi[k]) : NaN);
    }
    return evalMultiEwm(vals);
  };
  const sigTszOwn = (s, di) => {
    const histT = []; for (let k = Math.max(0, di - 27); k <= di; k++) { const t = perp[s][days[k]]?.tsz; if (t > 0) histT.push(t); }
    const ownMed = histT.length >= 10 ? Math.max(10, medOf(histT)) : NaN;
    if (!Number.isFinite(ownMed)) return NaN;
    const vals = [];
    for (let k = Math.max(0, di - 27); k <= di; k++) {
      const r = perp[s][days[k]];
      vals.push(r && Number.isFinite(r.cvd) && r.tsz > 0 ? r.cvd * Math.log(1 + r.tsz / ownMed) : NaN);
    }
    return evalMultiEwm(vals);
  };
  const sigTszSolo = (s, di) => {
    const a = []; for (let k = Math.max(0, di - 4); k <= di; k++) { const t = perp[s][days[k]]?.tsz; if (t > 0) a.push(t); }
    const b = []; for (let k = Math.max(0, di - 27); k <= di; k++) { const t = perp[s][days[k]]?.tsz; if (t > 0) b.push(t); }
    return a.length >= 3 && b.length >= 14 ? Math.log(mean(a) / Math.max(10, mean(b))) : NaN;
  };
  const sigFlowAbsorb = (s, di) => {
    const vals = [];
    for (let k = Math.max(0, di - 27); k <= di; k++) {
      const r = perp[s][days[k]];
      vals.push(r && Number.isFinite(r.cvd) && r.rng > 0 ? r.cvd / Math.max(0.02, r.rng) : NaN);
    }
    return evalMultiEwm(vals);
  };
  const sigFlowVolEff = (s, di) => {
    const qvs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const q = perp[s][days[k]]?.qv; if (q > 0) qvs.push(q); }
    const qAvg = qvs.length >= 10 ? mean(qvs) : NaN; if (!Number.isFinite(qAvg)) return NaN;
    const vals = [];
    for (let k = Math.max(0, di - 27); k <= di; k++) {
      const r = perp[s][days[k]];
      vals.push(r && Number.isFinite(r.cvd) && r.rng > 0 ? (r.cvd * Math.min(4, r.qv / qAvg)) / Math.max(0.02, r.rng) : NaN);
    }
    return evalMultiEwm(vals);
  };
  const sigFlowPriceDiv = (s, di) => {
    const c0 = perp[s][days[Math.max(0, di - 7)]]?.c, c1 = perp[s][days[di]]?.c;
    const cv = []; for (let k = Math.max(0, di - 6); k <= di; k++) { const v = perp[s][days[k]]?.cvd; if (Number.isFinite(v)) cv.push(v); }
    if (!(c0 > 0) || !(c1 > 0) || cv.length < 5) return NaN;
    return mean(cv) * 5 - (c1 / c0 - 1);
  };
  const sigClvAccel = (s, di) => {
    const a = []; for (let k = Math.max(0, di - 2); k <= di; k++) { const v = perp[s][days[k]]?.clv; if (Number.isFinite(v)) a.push(v); }
    const b = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const v = perp[s][days[k]]?.clv; if (Number.isFinite(v)) b.push(v); }
    return a.length >= 2 && b.length >= 14 ? (mean(a) - mean(b)) : NaN;
  };
  const sigAmihudShift = (s, di) => {
    const am = (w) => { const x = []; for (let k = Math.max(0, di - w + 1); k <= di; k++) { const r = perp[s][days[k]]; if (r && r.qv > 0 && r.rng > 0) x.push(r.rng / r.qv); } return x.length >= Math.min(3, w) ? mean(x) : NaN; };
    const a = am(5), b = am(30);
    return a > 0 && b > 0 ? -Math.log(a / b) : NaN;
  };
  const sigRangePos21 = (s, di) => {
    let hi = -Infinity, lo = Infinity;
    for (let k = Math.max(0, di - 20); k <= di; k++) { const r = perp[s][days[k]]; if (!r) continue; if (r.h > hi) hi = r.h; if (r.l < lo) lo = r.l; }
    const c = perp[s][days[di]]?.c;
    return hi > lo && c > 0 ? (c - lo) / (hi - lo) : NaN;
  };
  const sigRvExpand = (s, di) => {
    const r5 = [], r20 = [];
    for (let k = Math.max(0, di - 4); k <= di; k++) { const v = perp[s][days[k]]?.rng; if (v > 0) r5.push(v); }
    for (let k = Math.max(0, di - 19); k <= di; k++) { const v = perp[s][days[k]]?.rng; if (v > 0) r20.push(v); }
    return r5.length >= 3 && r20.length >= 12 ? -(mean(r5) / mean(r20)) : NaN;
  };

  const cands = [
    ['TSZ_REL (cvd*log tsz/med)', sigTszRel],
    ['TSZ_OWN (cvd*log tsz/own)', sigTszOwn],
    ['TSZ_SOLO (log tsz5/28)', sigTszSolo],
    ['FLOW_ABSORB (cvd/rng)', sigFlowAbsorb],
    ['FLOW_VOL_EFF (cvd*qv/rng)', sigFlowVolEff],
    ['FLOW_PRICE_DIV (cvd7-ret7)', sigFlowPriceDiv],
    ['CLV_ACCEL (clv3 - clv21)', sigClvAccel],
    ['AMIHUD_SHIFT (-am5/am30)', sigAmihudShift],
    ['RANGE_POS_21 (breakout)', sigRangePos21],
    ['RV_COMPRESS (-rng5/rng20)', sigRvExpand],
    ['CARRY_Z(1/45) (own std)', carryZ(1, 45)]
  ];
  const candRets = {};
  for (const [nm, fn] of cands) {
    const r = sim(fn, { useConv: true }).rets;
    candRets[nm] = r;
    pr(nm, r);
  }

  console.log('\n=== [3] 6 TRUE DISJOINT 380-COIN HALVES FOR TOP NEW CANDIDATES ===');
  for (const [nm, fn] of [
    ['CARRY(1/45) raw', carryRaw(1, 45)],
    ['CARRY_Z(1/45) own-std', carryZ(1, 45)],
    ['TSZ_REL', sigTszRel],
    ['TSZ_OWN', sigTszOwn],
    ['FLOW_ABSORB', sigFlowAbsorb],
    ['CLV_ACCEL', sigClvAccel]
  ]) {
    const srs = [];
    for (let pair = 1; pair <= 3; pair++) {
      const sh = seededShuffle(symsAll, pair * 104729 + 17);
      const A = new Set(sh.slice(0, Math.floor(sh.length / 2)));
      const B = new Set(sh.slice(Math.floor(sh.length / 2)));
      srs.push(stats(sim(fn, { pools: buildPools(A) }).rets, daysSub).sr);
      srs.push(stats(sim(fn, { pools: buildPools(B) }).rets, daysSub).sr);
    }
    console.log(`  ${nm.padEnd(22)} 6 halves: ${srs.map((v) => v.toFixed(2)).join(' / ')} | mean=${mean(srs).toFixed(2)} | pos=${srs.filter((v)=>v>0).length}/6`);
  }

  console.log('\n=== [4] PORTFOLIO BLENDS (EXACT <= 1.0x) ===');
  const rCZ = candRets['CARRY_Z(1/45) (own std)'];
  const rTszR = candRets['TSZ_REL (cvd*log tsz/med)'];
  const rTszO = candRets['TSZ_OWN (cvd*log tsz/own)'];
  const rAbs = candRets['FLOW_ABSORB (cvd/rng)'];
  const rClvA = candRets['CLV_ACCEL (clv3 - clv21)'];
  pr('75E + 25 CARRY(1/45) [X3]', rEns.map((x, i) => 0.75 * x + 0.25 * rC145.rets[i]));
  pr('75E + 25 CARRY_Z(1/45)', rEns.map((x, i) => 0.75 * x + 0.25 * rCZ[i]));
  pr('65E + 35 CARRY_Z(1/45)', rEns.map((x, i) => 0.65 * x + 0.35 * rCZ[i]));
  pr('60E+25CZ+15CLV_ACCEL', rEns.map((x, i) => 0.60 * x + 0.25 * rCZ[i] + 0.15 * rClvA[i]));
  pr('55E+25CZ+20FLOW_ABSORB', rEns.map((x, i) => 0.55 * x + 0.25 * rCZ[i] + 0.20 * rAbs[i]));
  pr('55E+25CZ+20TSZ_OWN', rEns.map((x, i) => 0.55 * x + 0.25 * rCZ[i] + 0.20 * rTszO[i]));
  pr('55E+25C145+20TSZ_REL', rEns.map((x, i) => 0.55 * x + 0.25 * rC145.rets[i] + 0.20 * rTszR[i]));
  console.log('=== PHASE 43 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
