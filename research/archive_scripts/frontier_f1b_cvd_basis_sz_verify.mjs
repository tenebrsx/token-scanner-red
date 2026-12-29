/**
 * FRONTIER F1B: Follow-up EXACT BACKTEST on the 3 H1+H2-Consistent Non-OHLCV Discoveries in F1!
 *   1. `spotCVD_24h (+)` & `spotCVD_72h (+)` & `spotCVD_168h (+)` (aggressive spot buyer flow!)
 *   2. `spotToPerpSzRatio_24h (-)` (t = -8.0, H1 -0.03 / H2 -0.09! perp whale ticket size vs spot!)
 *   3. `perpBasis_168h (-)` (t = -9.1, H1 -0.09 / H2 -0.05! 7-tranche + L/S fee check + correlation vs T1!)
 *   4. `spotCVD_minus_Ret_24h (+)` (t = +3.9, H1 +0.01 / H2 +0.05! stealth spot absorption!)
 *   5. `DVOL_ETH_minus_BTC` (BTC 30d IC = -0.182, H1 -0.21 / H2 -0.19 — exact non-overlap t-stat & timing test!)
 *   6. `STABLE_USDT_30d%` (BTC 30d IC = -0.137, H1 -0.19 / H2 -0.08 — exact non-overlap check!)
 *   7. ALSO check: is `spotCVD_24h (+)` just disguised `ret24h` momentum (compare residual CVD vs pure ret)?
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
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (ds, n) => new Date(Date.parse(ds + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (a, b) => { const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { n += (a[i]-ma)*(b[i]-mb); da += (a[i]-ma)**2; db += (b[i]-mb)**2; } return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0; };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }

function stats(rets, label) {
  let eq = 1, peak = 1, maxDD = 0; const byYr = {};
  for (const { d, r } of rets) { eq *= (1 + r); if (eq > peak) peak = eq; maxDD = Math.max(maxDD, (peak - eq) / peak); const y = d.slice(0, 4); byYr[y] = (byYr[y] ?? 1) * (1 + r); }
  const vals = rets.map(x => x.r);
  const sr = std(vals) > 0 ? mean(vals) / std(vals) * Math.sqrt(365) : 0;
  const h1 = rets.filter(x => x.d < '2024-01-01').map(x => x.r), h2 = rets.filter(x => x.d >= '2024-01-01').map(x => x.r);
  const sr1 = std(h1) > 0 ? mean(h1) / std(h1) * Math.sqrt(365) : 0;
  const sr2 = std(h2) > 0 ? mean(h2) / std(h2) * Math.sqrt(365) : 0;
  const yrs = rets.length / 365;
  const cagr = yrs > 0 ? (eq ** (1 / yrs) - 1) * 100 : 0;
  const yStr = Object.keys(byYr).sort().map(y => `${y.slice(2)}:${((byYr[y]-1)*100).toFixed(0)}`).join(' ');
  console.log(`${label.padEnd(36)} $${String(Math.round(10000*eq)).padStart(7)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${(maxDD*100).toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yStr}`);
  return rets;
}

async function loadFundingMap(sym) {
  const out = new Map();
  try { for (const [ts, rate] of await loadJson(path.join(ARCH_FUND, `${sym}.json`))) { const ds = dayKey(ts); out.set(ds, (out.get(ds) || 0) + Number(rate)); } } catch {}
  for (const v of H2_VAULTS) {
    try { for (const item of await loadJson(path.join(v, 'funding', `${sym}.json`))) {
      const ts = Array.isArray(item) ? item[0] : (item.fundingTime ?? item.t ?? item.time);
      const rate = Array.isArray(item) ? item[1] : Number(item.fundingRate ?? item.r ?? 0);
      if (ts > 0 && Number.isFinite(rate)) { const ds = dayKey(ts); if (ds >= '2025-07-01') out.set(ds, (out.get(ds) || 0) + rate); }
    } } catch {}
  }
  return out;
}

async function main() {
  const sm = {}, pm = {}, bm = {}, perpD = {}, spotD = {}, fundD = {};
  for (const s of L10) {
    const sp = await loadJson(path.join(FDATA, 'l10_spot_flow_1h', `${s}.json`));
    const pp = await loadJson(path.join(FDATA, 'l10_perp_flow_1h', `${s}.json`));
    const bp = await loadJson(path.join(FDATA, 'l10_premium_1h', `${s}.json`));
    sm[s] = new Map(sp.map(r => [r[0], r]));
    pm[s] = new Map(pp.map(r => [r[0], r]));
    bm[s] = new Map(bp.map(r => [r[0], r]));
    perpD[s] = new Map(); spotD[s] = new Map();
    for (const r of pp) perpD[s].set(dayKey(r[0]), r[4]);
    for (const r of sp) spotD[s].set(dayKey(r[0]), r[4]);
    fundD[s] = await loadFundingMap(s);
  }
  const dvolBtc = new Map((await loadJson(path.join(FDATA, 'dvol_BTC.json'))).map(r => [dayKey(r[0]), r[4]]));
  const dvolEth = new Map((await loadJson(path.join(FDATA, 'dvol_ETH.json'))).map(r => [dayKey(r[0]), r[4]]));
  const days = []; for (let ms = Date.UTC(2021, 1, 1); ms <= Date.UTC(2026, 10, 29); ms += DAY_MS) days.push(dayKey(ms));
  const startIdx = days.indexOf('2021-04-01');

  const rollFlow = (map, ts, hours) => {
    let qv = 0, tbq = 0, tr = 0, cnt = 0;
    for (let k = 0; k < hours; k++) { const r = map.get(ts - k * HOUR_MS); if (r) { qv += r[6]; tbq += r[9]; tr += r[7]; cnt++; } }
    if (cnt < hours * 0.8 || qv <= 0) return null;
    return { cvd: (2 * tbq - qv) / qv, avgSz: tr > 0 ? qv / tr : 0, qv };
  };
  const rollPrem = (map, ts, hours) => { let s = 0, c = 0; for (let k = 0; k < hours; k++) { const r = map.get(ts - k * HOUR_MS); if (r) { s += r[4]; c++; } } return c >= hours * 0.8 ? s / c : null; };
  const retH = (map, ts, h) => { const a = map.get(ts - h * HOUR_MS)?.[4], b = map.get(ts)?.[4]; return (a > 0 && b > 0) ? b / a - 1 : null; };

  // Also check correlation between spotCVD_24h and ret24h (is it just momentum?!)
  const cArr = [], rArr = [];
  for (let i = startIdx; i < days.length; i++) {
    const ts = Date.parse(days[i] + 'T00:00:00Z') - HOUR_MS;
    for (const s of L10) {
      const a = rollFlow(sm[s], ts, 24)?.cvd, r = retH(sm[s], ts, 24);
      if (a != null && r != null) { cArr.push(a); rArr.push(r); }
    }
  }
  console.log(`Collinearity check: corr(spotCVD_24h, ret24h) = ${pearson(cArr, rArr).toFixed(3)}`);

  // Staggered k-tranche runner (eliminates rebalance day luck!)
  function runL10Stag(label, fn, sign = 1, holdD = 7, k = 2, oneWayFee = 0.0005, legMode = 'LS') {
    const prevW = Object.fromEntries(L10.map(s => [s, 0]));
    const tranches = Array.from({ length: holdD }, () => Object.fromEntries(L10.map(s => [s, 0])));
    const rets = [];
    for (let i = startIdx; i < days.length; i++) {
      const ds = days[i];
      const ts = Date.parse(ds + 'T00:00:00Z') - HOUR_MS;
      const tIdx = (i - startIdx) % holdD;
      const scored = [];
      for (const s of L10) { const v = fn(s, ts); if (v !== null && Number.isFinite(v)) scored.push({ s, v: v * sign }); }
      if (scored.length >= 8) {
        scored.sort((a, b) => a.v - b.v);
        const nw = Object.fromEntries(L10.map(s => [s, 0]));
        if (legMode === 'LS' || legMode === 'SHORT') for (let j = 0; j < k; j++) nw[scored[j].s] = legMode === 'LS' ? -0.5 / k : -1 / k;
        if (legMode === 'LS' || legMode === 'LONG') for (let j = scored.length - k; j < scored.length; j++) nw[scored[j].s] = legMode === 'LS' ? 0.5 / k : 1 / k;
        tranches[tIdx] = nw;
      }
      const wNow = Object.fromEntries(L10.map(s => [s, 0]));
      for (const tr of tranches) for (const s of L10) wNow[s] += tr[s] / holdD;
      let fee = 0, gross = 0, fund = 0;
      for (const s of L10) {
        fee += Math.abs(wNow[s] - prevW[s]) * oneWayFee;
        const p0 = perpD[s].get(days[i - 1]), p1 = perpD[s].get(ds);
        gross += wNow[s] * ((p0 > 0 && p1 > 0) ? p1 / p0 - 1 : 0);
        fund += -wNow[s] * (fundD[s].get(ds) || 0);
        prevW[s] = wNow[s];
      }
      rets.push({ d: ds, r: gross + fund - fee });
    }
    return stats(rets, label);
  }

  console.log('\n--- STAGGERED L10 POSITIVE-SIGN & DISCOVERY CHECK (10bp RT perp, exact funding!) ---');
  runL10Stag('CONTROL: ret_24h (+, 1d)', (s, ts) => retH(sm[s], ts, 24), 1, 1, 2);
  runL10Stag('SPOT_CVD_24h (+, 1d, 2L2S)', (s, ts) => rollFlow(sm[s], ts, 24)?.cvd ?? null, 1, 1, 2);
  runL10Stag('SPOT_CVD_24h (+, 3d stag)', (s, ts) => rollFlow(sm[s], ts, 24)?.cvd ?? null, 1, 3, 2);
  runL10Stag('SPOT_CVD_24h (+, 7d stag)', (s, ts) => rollFlow(sm[s], ts, 24)?.cvd ?? null, 1, 7, 2);
  runL10Stag('SPOT_CVD_24h (+, 1d, 20bp RT!)', (s, ts) => rollFlow(sm[s], ts, 24)?.cvd ?? null, 1, 1, 2, 0.001);
  runL10Stag('PERP_CVD_24h (+, 1d)', (s, ts) => rollFlow(pm[s], ts, 24)?.cvd ?? null, 1, 1, 2);
  runL10Stag('PERP_CVD_24h (+, 7d stag)', (s, ts) => rollFlow(pm[s], ts, 24)?.cvd ?? null, 1, 7, 2);
  runL10Stag('SPOT_CVD_72h (+, 7d stag)', (s, ts) => rollFlow(sm[s], ts, 72)?.cvd ?? null, 1, 7, 2);
  runL10Stag('SPOT_CVD_168h (+, 7d stag)', (s, ts) => rollFlow(sm[s], ts, 168)?.cvd ?? null, 1, 7, 2);
  runL10Stag('SPOT_CVD_minus_RET_24h (+, 3d)', (s, ts) => { const a = rollFlow(sm[s], ts, 24)?.cvd, r = retH(sm[s], ts, 24); return (a != null && r != null) ? a - r * 2 : null; }, 1, 3, 2);
  runL10Stag('PERP_VS_SPOT_SZ (-, 7d stag)', (s, ts) => { const a = rollFlow(sm[s], ts, 24), b = rollFlow(pm[s], ts, 24); return (a && b && b.avgSz > 0) ? a.avgSz / b.avgSz : null; }, -1, 7, 2);
  runL10Stag('PERP_VS_SPOT_SZ (-, 14d stag)', (s, ts) => { const a = rollFlow(sm[s], ts, 72), b = rollFlow(pm[s], ts, 72); return (a && b && b.avgSz > 0) ? a.avgSz / b.avgSz : null; }, -1, 14, 2);
  runL10Stag('PERP_BASIS_168h (-, 7d stag)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7, 2);
  runL10Stag('PERP_BASIS_168h (-, 7d, 3L3S)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7, 3);
  runL10Stag('PERP_BASIS_168h (-, 20bp RT!)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7, 2, 0.001);
  runL10Stag('PERP_BASIS_168h (-, LONG ONLY)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7, 2, 0.0005, 'LONG');
  runL10Stag('PERP_BASIS_168h (-, SHORT ONLY)', (s, ts) => rollPrem(bm[s], ts, 168), -1, 7, 2, 0.0005, 'SHORT');
  // Pure orthogonal test: spotCVD_24h (+) WITHOUT price return!
  runL10Stag('RET_24h (+, 7d stag CONTROL)', (s, ts) => retH(sm[s], ts, 24), 1, 7, 2);
  runL10Stag('RET_168h (+, 7d stag CONTROL)', (s, ts) => retH(sm[s], ts, 168), 1, 7, 2);
  // Check DVOL_ETH_minus_BTC non-overlapping 30d BTC timing!
  console.log('\n--- NON-OVERLAPPING 30d CHECK: DVOL_ETH - DVOL_BTC -> BTC / ETH/BTC ---');
  const diffs = [];
  for (let i = startIdx; i + 30 < days.length; i += 30) {
    const ds = addDays(days[i], -1);
    const db = dvolBtc.get(ds), de = dvolEth.get(ds);
    const p0 = spotD['BTCUSDT'].get(days[i - 1]), p1 = spotD['BTCUSDT'].get(days[i - 1 + 30]);
    const e0 = spotD['ETHUSDT'].get(days[i - 1]), e1 = spotD['ETHUSDT'].get(days[i - 1 + 30]);
    if (db && de && p0 && p1 && e0 && e1) diffs.push({ d: days[i], sp: de - db, btcR: p1 / p0 - 1, ebR: (e1/e0)/(p1/p0) - 1 });
  }
  const medSp = [...diffs.map(x=>x.sp)].sort((a,b)=>a-b)[Math.floor(diffs.length/2)];
  const lo = diffs.filter(x => x.sp <= medSp), hi = diffs.filter(x => x.sp > medSp);
  console.log(`n=${diffs.length} non-overlapping 30d windows | med(ETH-BTC DVOL)=${medSp.toFixed(1)}`);
  console.log(`  LOW spread (<=med): BTC 30d avg=${(mean(lo.map(x=>x.btcR))*100).toFixed(2)}% | ETH/BTC=${(mean(lo.map(x=>x.ebR))*100).toFixed(2)}%`);
  console.log(`  HIGH spread (>med): BTC 30d avg=${(mean(hi.map(x=>x.btcR))*100).toFixed(2)}% | ETH/BTC=${(mean(hi.map(x=>x.ebR))*100).toFixed(2)}%`);
  // BTC vs L10 SPOT: check correlation of SPOT_CVD_24h (+) with BTC!
  const btcRets = []; for (let i = startIdx; i < days.length; i++) { const p0 = spotD['BTCUSDT'].get(days[i-1]), p1 = spotD['BTCUSDT'].get(days[i]); btcRets.push((p0 && p1) ? p1/p0 - 1 : 0); }
  const cvdR = runL10Stag('SPOT_CVD_24h (+) [corr chk]', (s, ts) => rollFlow(sm[s], ts, 24)?.cvd ?? null, 1, 1, 2);
  console.log(`corr(SPOT_CVD_24h (+), BTC) = ${pearson(cvdR.map(x=>x.r), btcRets).toFixed(3)}`);
}
main().catch(e => { console.error(e); process.exit(1); });
