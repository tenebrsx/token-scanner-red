/**
 * FRONTIER F1: NON-OHLCV Macro / Options DVOL / Stablecoin Liquidity / FRED
 *              + 6-Year Liquid-10 Spot-vs-Perp CVD, Basis & Trade-Size Microstructure
 *
 * Strict Zero-Lookahead Rules:
 *   - All macro series lagged: FRED +2d, DefiLlama +1d, FNG +1d, DVOL closed UTC d-1
 *   - All trading signals computed strictly <= close of bar t, executed on t+1 open/close
 *   - Spot fees: 20bp RT (10bp/side). Perp fees: 10bp RT (5bp/side) + exact 8h/4h/1h funding
 *   - Every test split into H1 (2021-2023) vs H2 (2024-2026)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const FDATA = '/Users/tenebrisx/token_scanner_cache/frontier_data';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const H2_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const L10 = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (ds, n) => new Date(Date.parse(ds + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function spearman(x, y) {
  const n = x.length; if (n < 5) return 0;
  const rank = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n);
    for (let i = 0; i < n; ) {
      let j = i; while (j < n && idx[j][0] === idx[i][0]) j++;
      const rv = (i + j + 1) / 2;
      for (let k = i; k < j; k++) r[idx[k][1]] = rv;
      i = j;
    }
    return r;
  };
  const rx = rank(x), ry = rank(y);
  const mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}

function stats(rets, label = '') {
  if (!rets.length) return { label, n: 0 };
  let eq = 1, peak = 1, maxDD = 0;
  const byYr = {};
  for (const { d, r } of rets) {
    eq *= (1 + r);
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak; if (dd > maxDD) maxDD = dd;
    const y = d.slice(0, 4);
    byYr[y] = (byYr[y] ?? 1) * (1 + r);
  }
  const vals = rets.map(x => x.r);
  const sr = std(vals) > 0 ? (mean(vals) / std(vals)) * Math.sqrt(365) : 0;
  const h1 = rets.filter(x => x.d < '2024-01-01').map(x => x.r);
  const h2 = rets.filter(x => x.d >= '2024-01-01').map(x => x.r);
  const sr1 = std(h1) > 0 ? (mean(h1) / std(h1)) * Math.sqrt(365) : 0;
  const sr2 = std(h2) > 0 ? (mean(h2) / std(h2)) * Math.sqrt(365) : 0;
  const yrs = rets.length / 365;
  const cagr = yrs > 0 ? (eq ** (1 / yrs) - 1) * 100 : 0;
  const yStr = Object.keys(byYr).sort().map(y => `${y.slice(2)}:${((byYr[y] - 1) * 100).toFixed(0)}`).join(' ');
  console.log(`${label.padEnd(36)} $${String(Math.round(10000 * eq)).padStart(7)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${(maxDD * 100).toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yStr}`);
  return { label, end: 10000 * eq, cagr, maxDD: maxDD * 100, sr, sr1, sr2, byYr };
}

async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
async function loadFredCsv(id) {
  const txt = await fs.readFile(path.join(FDATA, `fred_${id}.csv`), 'utf8');
  const map = new Map();
  for (const line of txt.trim().split('\n').slice(1)) {
    const [d, v] = line.split(',');
    const n = Number(v);
    if (d && Number.isFinite(n)) map.set(d, n);
  }
  return map;
}
function getLagged(map, ds, lagDays = 1, maxBack = 7) {
  const base = addDays(ds, -lagDays);
  for (let k = 0; k <= maxBack; k++) {
    const v = map.get(addDays(base, -k));
    if (v !== undefined) return v;
  }
  return null;
}

async function loadFundingMap(sym) {
  const out = new Map();
  try {
    const arr = await loadJson(path.join(ARCH_FUND, `${sym}.json`));
    for (const [ts, rate] of arr) {
      const ds = dayKey(ts);
      out.set(ds, (out.get(ds) || 0) + Number(rate));
    }
  } catch {}
  for (const v of H2_VAULTS) {
    try {
      const arr = await loadJson(path.join(v, 'funding', `${sym}.json`));
      for (const item of arr) {
        const ts = Array.isArray(item) ? item[0] : (item.fundingTime ?? item.t ?? item.time);
        const rate = Array.isArray(item) ? item[1] : Number(item.fundingRate ?? item.r ?? 0);
        if (ts > 0 && Number.isFinite(rate)) {
          const ds = dayKey(ts);
          // Avoid double counting H1 2025 boundary
          if (ds >= '2025-07-01') out.set(ds, (out.get(ds) || 0) + rate);
        }
      }
    } catch {}
  }
  return out;
}

function aggDailyFrom1h(rows, kind) {
  // kind 'flow': [ts,o,h,l,c,v,qv,trades,tbBase,tbQuote]
  // kind 'prem': [ts,o,h,l,c]
  const byDay = new Map();
  for (const r of rows) {
    const ds = dayKey(r[0]);
    let d = byDay.get(ds);
    if (!d) {
      d = kind === 'prem'
        ? { close: r[4], sum: r[4], n: 1 }
        : { open: r[1], close: r[4], qv: r[6], trades: r[7], tbq: r[9], n: 1 };
      byDay.set(ds, d);
    } else {
      d.close = r[4]; d.n++;
      if (kind === 'prem') { d.sum += r[4]; }
      else { d.qv += r[6]; d.trades += r[7]; d.tbq += r[9]; }
    }
  }
  if (kind === 'prem') {
    for (const d of byDay.values()) d.mean = d.sum / d.n;
  }
  return byDay;
}

async function main() {
  console.log('=== FRONTIER F1: Loading Non-OHLCV Macro/Options/Liquidity + L10 Flow/Basis ===');
  const dvolBtcArr = await loadJson(path.join(FDATA, 'dvol_BTC.json'));
  const dvolEthArr = await loadJson(path.join(FDATA, 'dvol_ETH.json'));
  const scAllArr = await loadJson(path.join(FDATA, 'defillama_stables.json'));
  const scUsdtArr = await loadJson(path.join(FDATA, 'defillama_usdt.json'));
  const scUsdcArr = await loadJson(path.join(FDATA, 'defillama_usdc.json'));
  const fngArr = await loadJson(path.join(FDATA, 'fng.json'));
  const dff = await loadFredCsv('DFF');
  const dgs10 = await loadFredCsv('DGS10');
  const vix = await loadFredCsv('VIXCLS');
  const usd = await loadFredCsv('DTWEXBGS');

  const dvolBtc = new Map(dvolBtcArr.map(r => [dayKey(r[0]), r[4]]));
  const dvolEth = new Map(dvolEthArr.map(r => [dayKey(r[0]), r[4]]));
  const scAll = new Map(scAllArr.map(r => [dayKey(r[0]), r[1]]));
  const scUsdt = new Map(scUsdtArr.map(r => [dayKey(r[0]), r[1]]));
  const scUsdc = new Map(scUsdcArr.map(r => [dayKey(r[0]), r[1]]));
  const fng = new Map(fngArr.map(r => [dayKey(r[0]), r[1]]));

  // Load L10 1h spot flow, perp flow, premium index, funding
  const spot1h = {}, perp1h = {}, prem1h = {};
  const spotD = {}, perpD = {}, premD = {}, fundD = {};
  for (const s of L10) {
    spot1h[s] = await loadJson(path.join(FDATA, 'l10_spot_flow_1h', `${s}.json`));
    perp1h[s] = await loadJson(path.join(FDATA, 'l10_perp_flow_1h', `${s}.json`));
    prem1h[s] = await loadJson(path.join(FDATA, 'l10_premium_1h', `${s}.json`));
    spotD[s] = aggDailyFrom1h(spot1h[s], 'flow');
    perpD[s] = aggDailyFrom1h(perp1h[s], 'flow');
    premD[s] = aggDailyFrom1h(prem1h[s], 'prem');
    fundD[s] = await loadFundingMap(s);
  }

  // Build aligned daily timeline 2021-04-01 -> 2026-11-29 (DVOL started 2021-03-24!)
  const days = [];
  for (let ms = Date.UTC(2021, 1, 1); ms <= Date.UTC(2026, 10, 29); ms += DAY_MS) days.push(dayKey(ms));
  const startIdx = days.indexOf('2021-04-01');

  // Helper: realized annual vol of symbol up to day idx-1
  const spotClose = (s, i) => spotD[s].get(days[i])?.close ?? null;
  const spotRet = (s, i) => {
    const p0 = spotClose(s, i - 1), p1 = spotClose(s, i);
    return (p0 > 0 && p1 > 0) ? (p1 / p0 - 1) : 0;
  };
  const sma = (s, i, n) => {
    let sum = 0, cnt = 0;
    for (let k = i - n; k < i; k++) { if (k < 0) continue; const c = spotClose(s, k); if (c > 0) { sum += c; cnt++; } }
    return cnt === n ? sum / cnt : null;
  };
  const rvAnn = (s, i, n = 20) => {
    const rs = [];
    for (let k = i - n; k < i; k++) if (k > 0) rs.push(spotRet(s, k));
    return rs.length >= 10 ? std(rs) * Math.sqrt(365) * 100 : null;
  };

  // Evaluate portfolio on L10 SPOT (20bp RT = 10bp one-way exact |Δw| fee!)
  function runSpotL10(name, weightFn, oneWayFee = 0.001) {
    const prevW = Object.fromEntries(L10.map(s => [s, 0]));
    const rets = [];
    for (let i = startIdx; i < days.length; i++) {
      const ds = days[i];
      const w = weightFn(i, ds);
      let gross = 0, fee = 0;
      for (const s of L10) {
        const target = w[s] || 0;
        fee += Math.abs(target - prevW[s]) * oneWayFee;
        gross += target * spotRet(s, i);
        prevW[s] = target;
      }
      rets.push({ d: ds, r: gross - fee });
    }
    return stats(rets, name);
  }

  console.log('\n--- PART A1: L10 SPOT MACRO / OPTIONS DVOL / STABLECOIN / FRED (2021-04..2026-11, 20bp RT) ---');
  const eqL10 = () => Object.fromEntries(L10.map(s => [s, 0.1]));
  const btcBH = () => ({ BTCUSDT: 1 });
  runSpotL10('BENCH: BTC Buy & Hold', btcBH, 0.001);
  runSpotL10('BENCH: L10 Equal B&H', eqL10, 0.001);

  const t1SpotFn = (n = 50, vTgt = 25) => (i) => {
    const w = {};
    for (const s of L10) {
      const c = spotClose(s, i - 1), m = sma(s, i, n), rv = rvAnn(s, i, 20);
      if (c > 0 && m > 0 && c > m && rv > 0) w[s] = 0.1 * Math.min(1, vTgt / rv);
      else w[s] = 0;
    }
    return w;
  };
  runSpotL10('T1_SPOT Base (SMA50 Vol25%)', t1SpotFn(50, 25));

  // Parameter-free multi-horizon spot trend ensemble
  runSpotL10('T1_ENS (SMA20/50/100/200 Vol25%)', (i) => {
    const w = {};
    for (const s of L10) {
      const c = spotClose(s, i - 1), rv = rvAnn(s, i, 20);
      if (!(c > 0 && rv > 0)) { w[s] = 0; continue; }
      let vote = 0, avail = 0;
      for (const n of [20, 50, 100, 200]) {
        const m = sma(s, i, n);
        if (m > 0) { avail++; if (c > m) vote++; }
      }
      w[s] = avail > 0 ? 0.1 * (vote / avail) * Math.min(1, 25 / rv) : 0;
    }
    return w;
  });

  // T1_SPOT sized by FORWARD-LOOKING Deribit DVOL instead of backward RV20!
  runSpotL10('T1_DVOL_SIZE (BTC/ETH DVOL 50%)', (i, ds) => {
    const dvB = getLagged(dvolBtc, ds, 1), dvE = getLagged(dvolEth, ds, 1);
    const w = {};
    for (const s of L10) {
      const c = spotClose(s, i - 1), m = sma(s, i, 50), rv = rvAnn(s, i, 20);
      if (!(c > 0 && m > 0 && c > m && rv > 0)) { w[s] = 0; continue; }
      const dv = s === 'ETHUSDT' ? dvE : (s === 'BTCUSDT' ? dvB : (dvB && rv ? Math.max(rv, dvB) : rv));
      w[s] = 0.1 * Math.min(1, 25 / Math.max(10, dv));
    }
    return w;
  });

  // Standalone Macro / Liquidity Timers (L10 Equal, gated by ONE orthogonal macro signal!)
  const stableChg = (map, ds, lb) => {
    const a = getLagged(map, ds, 1), b = getLagged(map, addDays(ds, -lb), 1);
    return (a > 0 && b > 0) ? (a / b - 1) * 100 : null;
  };
  const fredChg = (map, ds, lb) => {
    const a = getLagged(map, ds, 2), b = getLagged(map, addDays(ds, -lb), 2);
    return (a !== null && b !== null) ? (a - b) : null;
  };
  const fredSma = (map, ds, n) => {
    let s = 0, c = 0;
    for (let k = 0; k < n; k++) { const v = getLagged(map, addDays(ds, -k), 2); if (v !== null) { s += v; c++; } }
    return c >= n * 0.7 ? s / c : null;
  };
  const dvolSma = (map, ds, n) => {
    let s = 0, c = 0;
    for (let k = 0; k < n; k++) { const v = getLagged(map, addDays(ds, -k), 1); if (v !== null) { s += v; c++; } }
    return c >= n * 0.7 ? s / c : null;
  };
  const dvolZ = (map, ds, n = 60) => {
    const vals = [];
    for (let k = 1; k <= n; k++) { const v = getLagged(map, addDays(ds, -k), 1); if (v !== null) vals.push(v); }
    const cur = getLagged(map, ds, 1);
    if (cur === null || vals.length < 20 || std(vals) === 0) return null;
    return (cur - mean(vals)) / std(vals);
  };

  runSpotL10('MACRO: STABLE_ALL 30d > 0%', (i, ds) => (stableChg(scAll, ds, 30) ?? -1) > 0 ? eqL10() : {});
  runSpotL10('MACRO: STABLE_USDT 30d > 0%', (i, ds) => (stableChg(scUsdt, ds, 30) ?? -1) > 0 ? eqL10() : {});
  runSpotL10('MACRO: STABLE_USDC 30d > 0%', (i, ds) => (stableChg(scUsdc, ds, 30) ?? -1) > 0 ? eqL10() : {});
  runSpotL10('MACRO: STABLE_ALL 7d > 0%', (i, ds) => (stableChg(scAll, ds, 7) ?? -1) > 0 ? eqL10() : {});
  runSpotL10('MACRO: DVOL_BTC < SMA30 (vol fall)', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), m = dvolSma(dvolBtc, ds, 30); return (d && m && d < m) ? eqL10() : {}; });
  runSpotL10('MACRO: VRP_BTC (DVOL-RV30) > 0', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), rv = rvAnn('BTCUSDT', i, 30); return (d && rv && d - rv > 0) ? eqL10() : {}; });
  runSpotL10('MACRO: VRP_BTC > 10 (opt fear)', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), rv = rvAnn('BTCUSDT', i, 30); return (d && rv && d - rv > 10) ? eqL10() : {}; });
  runSpotL10('MACRO: DVOL_BTC z60 >= +1.5 (14d)', (() => {
    let hold = 0;
    return (i, ds) => { const z = dvolZ(dvolBtc, ds, 60); if (z !== null && z >= 1.5) hold = 14; if (hold > 0) { hold--; return eqL10(); } return {}; };
  })());
  runSpotL10('MACRO: FNG <= 25 (contra 14d)', (() => {
    let hold = 0;
    return (i, ds) => { const f = getLagged(fng, ds, 1); if (f !== null && f <= 25) hold = 14; if (hold > 0) { hold--; return eqL10(); } return {}; };
  })());
  runSpotL10('MACRO: FNG > 50 (trend greed)', (i, ds) => (getLagged(fng, ds, 1) ?? 0) > 50 ? eqL10() : {});
  runSpotL10('MACRO: VIX < 25', (i, ds) => (getLagged(vix, ds, 2) ?? 99) < 25 ? eqL10() : {});
  runSpotL10('MACRO: VIX < SMA30', (i, ds) => { const v = getLagged(vix, ds, 2), m = fredSma(vix, ds, 30); return (v && m && v < m) ? eqL10() : {}; });
  runSpotL10('MACRO: USD < SMA60', (i, ds) => { const v = getLagged(usd, ds, 2), m = fredSma(usd, ds, 60); return (v && m && v < m) ? eqL10() : {}; });
  runSpotL10('MACRO: DGS10 d60d <= +0.50%', (i, ds) => (fredChg(dgs10, ds, 60) ?? 9) <= 0.5 ? eqL10() : {});

  console.log('\n--- PART A2: T1_SPOT + ORTHOGONAL MACRO OVERLAYS (does anything beat raw T1_SPOT?) ---');
  runSpotL10('T1_SPOT + STABLE_ALL 30d > 0%', (i, ds) => (stableChg(scAll, ds, 30) ?? -1) > 0 ? t1SpotFn(50, 25)(i) : {});
  runSpotL10('T1_SPOT + STABLE_ALL 30d > -1%', (i, ds) => (stableChg(scAll, ds, 30) ?? -9) > -1 ? t1SpotFn(50, 25)(i) : {});
  runSpotL10('T1_SPOT + DVOL_BTC < SMA30', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), m = dvolSma(dvolBtc, ds, 30); return (d && m && d < m) ? t1SpotFn(50, 25)(i) : {}; });
  runSpotL10('T1_SPOT + VRP > 0', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), rv = rvAnn('BTCUSDT', i, 30); return (d && rv && d > rv) ? t1SpotFn(50, 25)(i) : {}; });
  runSpotL10('T1_SPOT + FNG < 80', (i, ds) => (getLagged(fng, ds, 1) ?? 0) < 80 ? t1SpotFn(50, 25)(i) : {});
  runSpotL10('T1_SPOT + USD < SMA60', (i, ds) => { const v = getLagged(usd, ds, 2), m = fredSma(usd, ds, 60); return (v && m && v < m) ? t1SpotFn(50, 25)(i) : {}; });
  runSpotL10('T1_SPOT + VIX < 25', (i, ds) => (getLagged(vix, ds, 2) ?? 99) < 25 ? t1SpotFn(50, 25)(i) : {});
  runSpotL10('T1_SPOT + BTC > SMA50 (regime)', (i) => { const c = spotClose('BTCUSDT', i - 1), m = sma('BTCUSDT', i, 50); return (c > m) ? t1SpotFn(50, 25)(i) : {}; });

  // BTC+ETH Pure Vol-Targeting with DVOL (no SMA filter vs SMA50)
  runSpotL10('BTC+ETH VRP>0 (Vol25% DVOL)', (i, ds) => {
    const d = getLagged(dvolBtc, ds, 1), rv = rvAnn('BTCUSDT', i, 30);
    if (!(d && rv && d > rv)) return {};
    return { BTCUSDT: 0.5 * Math.min(1, 25 / d), ETHUSDT: 0.5 * Math.min(1, 25 / (getLagged(dvolEth, ds, 1) || d)) };
  });

  // PART A3: Pure Daily Feature Predictive IC on BTCUSDT (next 7d / 30d return!)
  console.log('\n--- PART A3: BTC NON-OHLCV FORWARD RETURN IC (7d / 30d, H1 vs H2) ---');
  const btcFeats = [
    ['STABLE_30d%', (i, ds) => stableChg(scAll, ds, 30)],
    ['STABLE_USDT_30d%', (i, ds) => stableChg(scUsdt, ds, 30)],
    ['STABLE_USDC_30d%', (i, ds) => stableChg(scUsdc, ds, 30)],
    ['DVOL_BTC_lvl', (i, ds) => getLagged(dvolBtc, ds, 1)],
    ['VRP_BTC (DVOL-RV30)', (i, ds) => { const d = getLagged(dvolBtc, ds, 1), r = rvAnn('BTCUSDT', i, 30); return (d && r) ? d - r : null; }],
    ['DVOL_ETH_minus_BTC', (i, ds) => { const b = getLagged(dvolBtc, ds, 1), e = getLagged(dvolEth, ds, 1); return (b && e) ? e - b : null; }],
    ['DVOL_z60', (i, ds) => dvolZ(dvolBtc, ds, 60)],
    ['FNG', (i, ds) => getLagged(fng, ds, 1)],
    ['VIX_lvl', (i, ds) => getLagged(vix, ds, 2)],
    ['USD_d60', (i, ds) => { const v = getLagged(usd, ds, 2), p = getLagged(usd, addDays(ds, -60), 2); return (v && p) ? (v / p - 1) * 100 : null; }],
    ['DGS10_d60', (i, ds) => fredChg(dgs10, ds, 60)],
    ['DFF_d90', (i, ds) => fredChg(dff, ds, 90)],
  ];
  for (const [fn, getter] of btcFeats) {
    const line = [];
    for (const h of [7, 30]) {
      const xsAll = [], ysAll = [], xs1 = [], ys1 = [], xs2 = [], ys2 = [];
      for (let i = startIdx; i + h < days.length; i += Math.max(1, Math.floor(h / 7))) {
        const x = getter(i, days[i]);
        const p0 = spotClose('BTCUSDT', i - 1), p1 = spotClose('BTCUSDT', i - 1 + h);
        if (x === null || !(p0 > 0 && p1 > 0)) continue;
        const y = p1 / p0 - 1;
        xsAll.push(x); ysAll.push(y);
        if (days[i] < '2024-01-01') { xs1.push(x); ys1.push(y); } else { xs2.push(x); ys2.push(y); }
      }
      line.push(`${h}d: ${spearman(xsAll, ysAll).toFixed(3)} (${spearman(xs1, ys1).toFixed(2)}/${spearman(xs2, ys2).toFixed(2)})`);
    }
    console.log(`${fn.padEnd(22)} ${line.join(' | ')}`);
  }

  // PART B: Liquid-10 Exact Derivatives Microstructure (2021-01..2026-11)
  console.log('\n--- PART B: LIQUID-10 6Y MICROSTRUCTURE (Spot vs Perp CVD, Basis, TradeSize) ---');
  // Build fast ts maps per coin at 1h
  const sm = {}, pm = {}, bm = {};
  for (const s of L10) {
    sm[s] = new Map(spot1h[s].map(r => [r[0], r]));
    pm[s] = new Map(perp1h[s].map(r => [r[0], r]));
    bm[s] = new Map(prem1h[s].map(r => [r[0], r]));
  }
  const hTimes = [];
  for (let ms = Date.UTC(2021, 0, 8); ms <= Date.UTC(2026, 10, 28); ms += HOUR_MS * 4) hTimes.push(ms); // 4h sample

  const rollFlow = (map, ts, hours) => {
    let qv = 0, tbq = 0, tr = 0, cnt = 0;
    for (let k = 0; k < hours; k++) {
      const r = map.get(ts - k * HOUR_MS);
      if (r) { qv += r[6]; tbq += r[9]; tr += r[7]; cnt++; }
    }
    if (cnt < hours * 0.8 || qv <= 0) return null;
    return { tbr: tbq / qv, cvdNorm: (2 * tbq - qv) / qv, avgSize: tr > 0 ? qv / tr : 0, qv };
  };
  const rollPrem = (map, ts, hours) => {
    let sum = 0, cnt = 0;
    for (let k = 0; k < hours; k++) { const r = map.get(ts - k * HOUR_MS); if (r) { sum += r[4]; cnt++; } }
    return cnt >= hours * 0.8 ? sum / cnt : null;
  };

  // Cross-sectional Rank IC at 4h / 24h / 72h / 168h
  const microFeats = [
    ['spotCVD_24h', (s, ts) => rollFlow(sm[s], ts, 24)?.cvdNorm ?? null],
    ['perpCVD_24h', (s, ts) => rollFlow(pm[s], ts, 24)?.cvdNorm ?? null],
    ['spotMinusPerpCVD_24h', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b) ? a.cvdNorm - b.cvdNorm : null; }],
    ['spotMinusPerpCVD_72h', (s, ts) => { const a = rollFlow(sm[s], ts, 72), b = rollFlow(pm[s], ts, 72); return (a && b) ? a.cvdNorm - b.cvdNorm : null; }],
    ['spotMinusPerpCVD_168h', (s, ts) => { const a = rollFlow(sm[s], ts, 168), b = rollFlow(pm[s], ts, 168); return (a && b) ? a.cvdNorm - b.cvdNorm : null; }],
    ['perpBasis_24h', (s, ts) => rollPrem(bm[s], ts, 24)],
    ['perpBasis_168h', (s, ts) => rollPrem(bm[s], ts, 168)],
    ['basisMinusFund_24h', (s, ts) => { const p = rollPrem(bm[s], ts, 24), f = fundD[s].get(dayKey(ts)) ?? 0; return p !== null ? p - f / 3 : null; }],
    ['perpAvgSzRatio_24v168', (s, ts) => { const a = rollFlow(pm[s], ts, 24), b = rollFlow(pm[s], ts, 168); return (a && b && b.avgSize > 0) ? a.avgSize / b.avgSize : null; }],
    ['spotToPerpSzRatio_24h', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b && b.avgSize > 0) ? a.avgSize / b.avgSize : null; }],
    ['spotToPerpVolShare_24h', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b && b.qv > 0) ? a.qv / b.qv : null; }],
    ['perpSpotCloseSpread_1h', (s, ts) => { const a = pm[s].get(ts), b = sm[s].get(ts); return (a && b && b[4] > 0) ? Math.log(a[4] / b[4]) : null; }],
    ['spotCVD_minus_Ret_24h', (s, ts) => { const a = rollFlow(sm[s], ts, 24), r0 = sm[s].get(ts - 24 * HOUR_MS), r1 = sm[s].get(ts); return (a && r0 && r1 && r0[4] > 0) ? a.cvdNorm - (r1[4] / r0[4] - 1) * 2 : null; }],
  ];

  // Sample every 24h for independent IC reading + split H1/H2
  const icTimes = hTimes.filter(ts => new Date(ts).getUTCHours() === 0);
  console.log(`IC Sample: ${icTimes.length} daily timestamps × 10 majors (2021-01..2026-11)`);
  for (const [name, fn] of microFeats) {
    const parts = [];
    for (const h of [24, 72, 168]) {
      const a = [], h1 = [], h2 = [];
      for (const ts of icTimes) {
        const xs = [], ys = [];
        for (const s of L10) {
          const x = fn(s, ts);
          const p0 = pm[s].get(ts + HOUR_MS)?.[1], p1 = pm[s].get(ts + h * HOUR_MS)?.[4];
          if (x === null || !(p0 > 0 && p1 > 0)) continue;
          xs.push(x); ys.push(p1 / p0 - 1);
        }
        if (xs.length >= 8) {
          const ic = spearman(xs, ys);
          a.push(ic);
          if (dayKey(ts) < '2024-01-01') h1.push(ic); else h2.push(ic);
        }
      }
      const m = mean(a), t = std(a) > 0 ? m / (std(a) / Math.sqrt(a.length)) : 0;
      parts.push(`${h}h:${m >= 0 ? '+' : ''}${m.toFixed(3)}(t${t.toFixed(1)}, ${mean(h1).toFixed(2)}/${mean(h2).toFixed(2)})`);
    }
    console.log(`${name.padEnd(24)} ${parts.join(' | ')}`);
  }

  // Also test Time-Series L10 BTC+ETH spotMinusPerpCVD_24h & perpBasis L/S portfolio if any feature looks strong!
  console.log('\n--- PART B2: L10 CROSS-SECTIONAL L/S BACKTEST (2L/2S, 10bp RT, exact funding!) ---');
  function runL10CS(label, fn, sign = 1, rebalDays = 1) {
    const prevW = Object.fromEntries(L10.map(s => [s, 0]));
    const rets = [];
    for (let i = startIdx; i < days.length; i++) {
      const ds = days[i];
      const ts = Date.parse(ds + 'T00:00:00Z') - HOUR_MS; // closed prior hour!
      if ((i - startIdx) % rebalDays === 0) {
        const scored = [];
        for (const s of L10) {
          const v = fn(s, ts);
          if (v !== null && Number.isFinite(v)) scored.push({ s, v: v * sign });
        }
        if (scored.length >= 8) {
          scored.sort((a, b) => a.v - b.v);
          const nextW = Object.fromEntries(L10.map(s => [s, 0]));
          for (let k = 0; k < 2; k++) nextW[scored[k].s] = -0.25;
          for (let k = scored.length - 2; k < scored.length; k++) nextW[scored[k].s] = 0.25;
          var targetW = nextW;
        }
      }
      let fee = 0, gross = 0, fund = 0;
      const wNow = targetW || prevW;
      for (const s of L10) {
        fee += Math.abs(wNow[s] - prevW[s]) * 0.0005;
        const p0 = perpD[s].get(days[i - 1])?.close, p1 = perpD[s].get(ds)?.close;
        const r = (p0 > 0 && p1 > 0) ? (p1 / p0 - 1) : 0;
        const f = fundD[s].get(ds) || 0;
        gross += wNow[s] * r;
        fund += -wNow[s] * f;
        prevW[s] = wNow[s];
      }
      rets.push({ d: ds, r: gross + fund - fee });
    }
    return stats(rets, label);
  }
  runL10CS('CS_L10: spot-perpCVD_72h (+, 3d)', (s, ts) => { const a = rollFlow(sm[s], ts, 72), b = rollFlow(pm[s], ts, 72); return (a && b) ? a.cvdNorm - b.cvdNorm : null; }, 1, 3);
  runL10CS('CS_L10: spot-perpCVD_72h (-, 3d)', (s, ts) => { const a = rollFlow(sm[s], ts, 72), b = rollFlow(pm[s], ts, 72); return (a && b) ? a.cvdNorm - b.cvdNorm : null; }, -1, 3);
  runL10CS('CS_L10: perpBasis_168h (-, 7d)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7);
  runL10CS('CS_L10: perpBasis_168h (+, 7d)', (s, ts) => rollPrem(bm[s], ts, 168), 1, 7);
  runL10CS('CS_L10: spotCVD_24h (-, 1d)', (s, ts) => rollFlow(sm[s], ts, 24)?.cvdNorm ?? null, -1, 1);
  runL10CS('CS_L10: perpCVD_24h (-, 1d)', (s, ts) => rollFlow(pm[s], ts, 24)?.cvdNorm ?? null, -1, 1);
  runL10CS('CS_L10: spotToPerpVolShare (+, 7d)', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b && b.qv > 0) ? a.qv / b.qv : null; }, 1, 7);
  runL10CS('CS_L10: spotToPerpVolShare (-, 7d)', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b && b.qv > 0) ? a.qv / b.qv : null; }, -1, 7);

  console.log('\n=== FRONTIER F1 COMPLETE ===');
}

main().catch(e => { console.error(e); process.exit(1); });
