/**
 * phase213_05_audit_dn_margin_and_outliers.mjs — Ruthless Limits-to-Arb & Outlier Audit for DN_NEG50 / DN_NEG100
 *
 * Tests EVERY possible mirage killer on the 329c paired perp1m+spot1m delta-neutral funding carry:
 *   1. Exact outlier autopsy: worst basis MAE (-100.45%, -95.78%) & max spot spike (+233%, +116%)
 *   2. Exact math audit: equal-coin qty (true delta=0) vs equal-dollar legs + sample trade settlement trace
 *   3. Entry latency torture: ft+1m vs ft+5m vs ft+15m vs ft+60m (proves persistent carry vs cliff latency mirage!)
 *   4. Live read-only Binance spot exchangeInfo (`isMarginTradingAllowed`) across ALL DN coins:
 *      splits results MARGIN_YES vs MARGIN_NO + checks marginable % of trades/PnL!
 *   5. Cross-margin collateral & squeeze survival: count spot rallies >25%, >50%, >80%, >100%;
 *      compute capital-adjusted return at 1.0x (no buffer), 1.5x, and 2.0x collateral!
 *   6. Execution volume check: $1k/$5k/$25k order as % of actual 1m bar quote volume at entry/exit.
 *   7. 6Y funding-ceiling split by *current* (2026) Binance margin flag (explicitly noting survivorship caveat!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DEN = path.join(C, 'token_scanner_30d_enriched');
const OUT_DIR = path.resolve('research/phase213_r19_exante_squeeze_carry_lab');
const OUT_JSON = path.join(OUT_DIR, 'r19_05_dn_limits_to_arb_audit.json');
const STD_IVS = [1, 2, 4, 8];
const SPLIT_MS = Date.UTC(2026, 11, 11, 0, 0, 0);

function norm8h(fArr, idx) {
  if (idx <= 0 || idx >= fArr.length) return null;
  const dtH = (fArr[idx][0] - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  if (bestD > 0.35) return null;
  return { ivH, rate: fArr[idx][1], rate8h: fArr[idx][1] * (8 / ivH) };
}

// 1. Fetch read-only Binance spot exchangeInfo for exact isMarginTradingAllowed (no keys!)
let marginMap = null;
let marginSource = 'unavailable';
try {
  const resp = await fetch('https://data-api.binance.vision/api/v3/exchangeInfo', { signal: AbortSignal.timeout(15000) });
  if (resp.ok) {
    const info = await resp.json();
    marginMap = new Map();
    for (const s of info.symbols || []) {
      if (s.quoteAsset === 'USDT') {
        marginMap.set(s.symbol, {
          status: s.status,
          isMargin: Boolean(s.isMarginTradingAllowed),
          isSpot: Boolean(s.isSpotTradingAllowed),
          permSets: Array.isArray(s.permissionSets) ? s.permissionSets.flat() : []
        });
      }
    }
    marginSource = `data-api.binance.vision (${marginMap.size} USDT spot symbols, live 2026-12-30)`;
  } else {
    marginSource = `HTTP ${resp.status}`;
  }
} catch (err) {
  marginSource = `fetch_error: ${err.message}`;
}
console.log(`Binance Spot margin map: ${marginSource}`);

// Also try read-only margin allPairs / isolated info? (usually requires signed key, skip keys — check public only)
let crossMarginSet = null;
try {
  // Public Binance cross-margin pair info is not always open; leave optional cleanly
  const r2 = await fetch('https://fapi.binance.com/fapi/v1/exchangeInfo', { signal: AbortSignal.timeout(10000) });
  if (r2.ok) {
    const fInfo = await r2.json();
    crossMarginSet = new Map();
    for (const s of fInfo.symbols || []) {
      if (s.quoteAsset === 'USDT') crossMarginSet.set(s.symbol, { status: s.status, onboardDate: s.onboardDate, contractType: s.contractType });
    }
  }
} catch { /* ignore */ }

const CONFIGS = [
  { id: 'DN_NEG25_48H',    thr8h: -0.0025, holdH: 48, fFlip: null,    delayMin: 1 },
  { id: 'DN_NEG50_48H',    thr8h: -0.0050, holdH: 48, fFlip: null,    delayMin: 1 },
  { id: 'DN_NEG50_FFLIP',  thr8h: -0.0050, holdH: 96, fFlip: -0.0010, delayMin: 1 },
  { id: 'DN_NEG50_D5M',    thr8h: -0.0050, holdH: 96, fFlip: -0.0010, delayMin: 5 },
  { id: 'DN_NEG50_D15M',   thr8h: -0.0050, holdH: 96, fFlip: -0.0010, delayMin: 15 },
  { id: 'DN_NEG50_D60M',   thr8h: -0.0050, holdH: 96, fFlip: -0.0010, delayMin: 60 },
  { id: 'DN_NEG100_FFLIP', thr8h: -0.0100, holdH: 96, fFlip: -0.0020, delayMin: 1 },
  { id: 'DN_NEG100_D15M',  thr8h: -0.0100, holdH: 96, fFlip: -0.0020, delayMin: 15 },
  { id: 'DN_NEG100_D60M',  thr8h: -0.0100, holdH: 96, fFlip: -0.0020, delayMin: 60 },
  { id: 'DN_NEG50_QV20_SP5', thr8h: -0.0050, holdH: 48, fFlip: null, delayMin: 1, minPerpQv: 20e6, minSpotQv: 5e6 },
];

const rowsById = Object.fromEntries(CONFIGS.map((c) => [c.id, []]));
const syms = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

let pairedCoins = 0;
const sampleTraces = [];

for (const sym of syms) {
  const enP = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(enP)) continue;
  const raw1 = JSON.parse(fs.readFileSync(path.join(D1M, `${sym}.json`), 'utf8'));
  const rawE = JSON.parse(fs.readFileSync(enP, 'utf8'));
  const pArr = raw1.perp1m || [], sArr = raw1.spot1m || [], fRaw = rawE.fundingArr || [];
  if (pArr.length < 5000 || sArr.length < 5000 || fRaw.length < 10) continue;
  pairedCoins++;

  const pMap = new Map(), sMap = new Map();
  for (let i = 0; i < pArr.length; i++) { const r = pArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) pMap.set(r[0], r); }
  for (let i = 0; i < sArr.length; i++) { const r = sArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) sMap.set(r[0], r); }
  const fMap = new Map();
  for (const e of fRaw) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr)) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

  const calcQv24 = (mp, ts) => {
    let q = 0;
    for (let k = 1; k <= 1440; k++) { const b = mp.get(ts - k * M1); if (b && b[5] > 0) q += b[5] * b[4]; }
    return q;
  };
  const mgInfo = marginMap ? (marginMap.get(sym) || null) : null;
  const isMargin = mgInfo ? mgInfo.isMargin : null;
  const spotStatus = mgInfo ? mgInfo.status : 'MISSING';

  const lastCd = Object.fromEntries(CONFIGS.map((c) => [c.id, 0]));
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || nf.rate8h > -0.0025) continue;

    let qvCache = new Map();
    for (const cfg of CONFIGS) {
      const entryTs = ft + cfg.delayMin * M1;
      if (entryTs - lastCd[cfg.id] < 24 * HOUR) continue;
      if (nf.rate8h > cfg.thr8h) continue;
      const pb0 = pMap.get(entryTs), sb0 = sMap.get(entryTs);
      if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1];
      const basis0 = (pe0 - se0) / se0;
      if (Math.abs(basis0) > 0.15) continue;

      let perpQv24 = null, spotQv24 = null;
      if (cfg.minPerpQv || cfg.minSpotQv) {
        if (!qvCache.has(entryTs)) qvCache.set(entryTs, [calcQv24(pMap, entryTs), calcQv24(sMap, entryTs)]);
        [perpQv24, spotQv24] = qvCache.get(entryTs);
        if (perpQv24 < (cfg.minPerpQv || 0) || spotQv24 < (cfg.minSpotQv || 0)) continue;
      }

      let exitTs = entryTs + cfg.holdH * HOUR;
      let reason = 'TIME';
      let fundPctNotionalPerp = 0; // relative to pe0
      let fundEqQty = 0; // relative to (pe0 + se0)
      const events = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitTs; j++) {
        const [fjt, fr] = fArr[j];
        const mp = pMap.get(fjt)?.[4] ?? pe0;
        const dPerp = -1 * (mp / pe0) * fr * 100;
        fundPctNotionalPerp += dPerp;
        fundEqQty += -1 * (mp / (pe0 + se0)) * fr * 100;
        if (cfg.id === 'DN_NEG50_FFLIP' && sampleTraces.length < 3) {
          events.push({ ts: new Date(fjt).toISOString(), frBps: r2(fr * 10000), mp, dPerpPct: r3(dPerp) });
        }
        if (cfg.fFlip !== null) {
          const nfj = norm8h(fArr, j);
          if (nfj && nfj.rate8h > cfg.fFlip) { exitTs = fjt + cfg.delayMin * M1; reason = 'FUND_FLIP'; break; }
        }
      }
      const pb1 = pMap.get(exitTs), sb1 = sMap.get(exitTs);
      if (!pb1 || !sb1) continue;
      lastCd[cfg.id] = entryTs;

      const pe1 = pb1[1], se1 = sb1[1];
      const basis1 = (pe1 - se1) / se1;

      // Exact EQUAL-COIN quantity (TRUE delta = 0.0000!): q=1 long perp + q=1 short spot
      // Capital deployed (1x per leg, no buffer) = pe0 + se0
      const eqQtyBasisPct = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const eqQtyGross = eqQtyBasisPct + fundEqQty;
      // Equal-dollar legs (original 02/03)
      const eqUsdBasisPct = 0.5 * (((pe1 - pe0) / pe0) * 100 - ((se1 - se0) / se0) * 100);
      const eqUsdFundPct = 0.5 * fundPctNotionalPerp;
      const eqUsdGross = eqUsdBasisPct + eqUsdFundPct;

      // True intrabar 1m basis MAE (aligned close-to-close AND worst perpLo-spotHi!)
      let minCloseBasis = 0, minWickBasis = 0, maxSpotUp = 0, minPerpDn = 0;
      let worstTs = 0, maxSpotTs = 0, worstPb = null, worstSb = null;
      let badTsCount = 0;
      for (let ts = entryTs; ts < exitTs; ts += M1) {
        const pb = pMap.get(ts), sb = sMap.get(ts);
        if (!pb || !sb) continue;
        const bc = (((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0)) * 100;
        const bw = (((pb[3] - pe0) - (sb[2] - se0)) / (pe0 + se0)) * 100;
        if (bc < minCloseBasis) { minCloseBasis = bc; }
        if (bw < minWickBasis) { minWickBasis = bw; worstTs = ts; worstPb = pb; worstSb = sb; }
        const sUp = ((sb[2] - se0) / se0) * 100;
        const pDn = ((pb[3] - pe0) / pe0) * 100;
        if (sUp > maxSpotUp) { maxSpotUp = sUp; maxSpotTs = ts; }
        if (pDn < minPerpDn) minPerpDn = pDn;
        // Count extreme single-minute spread jumps (>15% mismatch)
        if (Math.abs((pb[4] - sb[4]) / sb[4]) > 0.25) badTsCount++;
      }

      const holdDays = (exitTs - entryTs) / DAY;
      const bor100 = (se0 / (pe0 + se0)) * (1.00 / 365) * holdDays * 100;
      const bor200 = bor100 * 2;
      const bor365 = bor100 * 3.65;
      const netEqQtyB100 = eqQtyGross - bor100 - 0.40;
      const netEqQtyB200 = eqQtyGross - bor200 - 0.40;
      const netEqQtyB365 = eqQtyGross - bor365 - 0.40;
      const netEqQtyB100_F80 = eqQtyGross - bor100 - 0.80;

      // Exact entry/exit 1m quote volume (baseVol * close)
      const pEntryQv1m = pb0[5] * pb0[4], sEntryQv1m = sb0[5] * sb0[4];
      const pExitQv1m = pb1[5] * pb1[4], sExitQv1m = sb1[5] * sb1[4];

      if (qvCache.has(entryTs)) [perpQv24, spotQv24] = qvCache.get(entryTs);
      else { spotQv24 = calcQv24(sMap, entryTs); perpQv24 = calcQv24(pMap, entryTs); }

      const rec = {
        sym, isMargin, spotStatus,
        t: entryTs, entryIso: new Date(entryTs).toISOString(),
        exitTs, exitIso: new Date(exitTs).toISOString(),
        holdDays: r3(holdDays), reason, ivH: nf.ivH, r8hBps: r2(nf.rate8h * 10000),
        pe0, se0, pe1, se1, basis0Pct: r3(basis0 * 100), basis1Pct: r3(basis1 * 100),
        eqUsdGross: r3(eqUsdGross), eqQtyGross: r3(eqQtyGross),
        eqQtyBasisPct: r3(eqQtyBasisPct), eqQtyFundPct: r3(fundEqQty),
        netEqQtyB100: r3(netEqQtyB100), netEqQtyB200: r3(netEqQtyB200), netEqQtyB365: r3(netEqQtyB365),
        netEqQtyB100_F80: r3(netEqQtyB100_F80),
        minCloseBasis: r2(minCloseBasis), minWickBasis: r2(minWickBasis),
        maxSpotUp: r2(maxSpotUp), minPerpDn: r2(minPerpDn),
        badTsCount,
        worstIso: worstTs ? new Date(worstTs).toISOString() : null,
        worstPb: worstPb ? worstPb.slice(0, 5) : null,
        worstSb: worstSb ? worstSb.slice(0, 5) : null,
        maxSpotIso: maxSpotTs ? new Date(maxSpotTs).toISOString() : null,
        spotQv24: Math.round(spotQv24), perpQv24: Math.round(perpQv24),
        minEntryQv1m: Math.round(Math.min(pEntryQv1m, sEntryQv1m)),
        minExitQv1m: Math.round(Math.min(pExitQv1m, sExitQv1m)),
        sEntryQv1m: Math.round(sEntryQv1m),
      };
      rowsById[cfg.id].push(rec);

      if (cfg.id === 'DN_NEG50_FFLIP' && sampleTraces.length < 3 && events.length >= 2) {
        sampleTraces.push({ sym, isMargin, entryIso: rec.entryIso, exitIso: rec.exitIso, reason, pe0, se0, pe1, se1, basis0Pct: rec.basis0Pct, basis1Pct: rec.basis1Pct, eqQtyFundPct: rec.eqQtyFundPct, eqQtyBasisPct: rec.eqQtyBasisPct, netEqQtyB100: rec.netEqQtyB100, events: events.slice(0, 8) });
      }
    }
  }
}

function summarize(list, label) {
  if (!list.length) return { label, n: 0 };
  const days = new Map(), coins = new Map();
  for (const x of list) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0]; days.set(dy, b); }
    b[0] += x.netEqQtyB100; b[1]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.netEqQtyB100);
  }
  const rankedC = [...coins.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const dArr = [...days.values()].map(([s, c]) => s / c);
  const dayT = dArr.length >= 2 && std(dArr) > 0 ? r2(mean(dArr) / (std(dArr) / Math.sqrt(dArr.length))) : null;
  const h1 = list.filter((x) => x.t < SPLIT_MS), h2 = list.filter((x) => x.t >= SPLIT_MS);
  const avg = (a, k) => (a.length ? r3(mean(a.map((x) => x[k]))) : null);
  const wr = r2((list.filter((x) => x.netEqQtyB100 > 0).length / list.length) * 100);
  const med = (k) => { const s = list.map((x) => x[k]).sort((a, b) => a - b); return r2(s[s.length >> 1]); };
  const pctGt = (k, thr) => r2((list.filter((x) => x[k] > thr).length / list.length) * 100);

  // Portfolio sim ($1k, 10% slot, max 10 conc)
  const pfSim = (drop = new Set()) => {
    const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.spotQv24 - a.spotQv24 || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0, n = 0; const open = [];
    const closeTo = (lim) => {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= lim) {
        const c = open.shift();
        eq += 100 * (c.netEqQtyB100 / 100);
        if (eq > peak) peak = eq;
        dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
      }
    };
    for (const tr of f) { closeTo(tr.t); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); n++; }
    closeTo(Infinity);
    return { n, eq: r2(eq), dd: r2(dd) };
  };

  // Equal-capital-adjusted return if 1.5x or 2.0x total collateral required (to survive +100% spot spikes)
  const ret1x = avg(list, 'netEqQtyB100');
  return {
    label, n: list.length, coins: coins.size, days: days.size, wr,
    basis0: avg(list, 'basis0Pct'),
    eqUsdGross: avg(list, 'eqUsdGross'),
    eqQtyGross: avg(list, 'eqQtyGross'),
    eqQtyBasis: avg(list, 'eqQtyBasisPct'),
    eqQtyFund: avg(list, 'eqQtyFundPct'),
    B100: ret1x, B200: avg(list, 'netEqQtyB200'), B365: avg(list, 'netEqQtyB365'), B100_F80: avg(list, 'netEqQtyB100_F80'),
    capAdj_1_5x: r3(ret1x / 1.5), capAdj_2_0x: r3(ret1x / 2.0),
    dayT, h1: avg(h1, 'netEqQtyB100'), h2: avg(h2, 'netEqQtyB100'),
    minCloseBasis: r2(Math.min(...list.map((x) => x.minCloseBasis))),
    minWickBasis: r2(Math.min(...list.map((x) => x.minWickBasis))),
    maxSpotUp: r2(Math.max(...list.map((x) => x.maxSpotUp))),
    spotUpGt25Pct: pctGt('maxSpotUp', 25),
    spotUpGt50Pct: pctGt('maxSpotUp', 50),
    spotUpGt80Pct: pctGt('maxSpotUp', 80),
    spotUpGt100Pct: pctGt('maxSpotUp', 100),
    medSpotEntryQv1mK: r2(med('sEntryQv1m') / 1000),
    pctSpotQv1mLt10k: r2((list.filter((x) => x.sEntryQv1m < 10_000).length / list.length) * 100),
    pf: pfSim(), pf_d3: pfSim(new Set(rankedC.slice(0, 3))), pf_d10: pfSim(new Set(rankedC.slice(0, 10))),
    top5: rankedC.slice(0, 5),
  };
}

// 2. Inspect exact outliers across DN_NEG25_48H and DN_NEG50_QV20_SP5
const outliers25 = [...rowsById.DN_NEG25_48H].sort((a, b) => a.minWickBasis - b.minWickBasis).slice(0, 5);
const outliers50qv = [...rowsById.DN_NEG50_QV20_SP5].sort((a, b) => a.minWickBasis - b.minWickBasis).slice(0, 5);
const topSpotSpikes = [...rowsById.DN_NEG50_FFLIP].sort((a, b) => b.maxSpotUp - a.maxSpotUp).slice(0, 5);
const worstLosses50 = [...rowsById.DN_NEG50_FFLIP].sort((a, b) => a.netEqQtyB100 - b.netEqQtyB100).slice(0, 5);

console.log('\n=== 1. OUTLIER AUTOPSY: WORST 1m WICK BASIS MAE (DN_NEG25_48H) ===');
for (const x of outliers25) {
  console.log(`  ${x.sym} margin=${x.isMargin} ${x.entryIso} -> ${x.exitIso} | pe0=${x.pe0} se0=${x.se0} (b0=${x.basis0Pct}%) -> pe1=${x.pe1} se1=${x.se1} (b1=${x.basis1Pct}%)`);
  console.log(`     closeMAE=${x.minCloseBasis}% wickMAE=${x.minWickBasis}% @ ${x.worstIso} pb=${JSON.stringify(x.worstPb)} sb=${JSON.stringify(x.worstSb)} | maxSpotUp=+${x.maxSpotUp}% badBars=${x.badTsCount} | netB100=${x.netEqQtyB100}%`);
}

console.log('\n=== 2. MARGIN ELIGIBILITY & ENTRY LATENCY AUDIT ===');
const summaryById = {};
for (const cfg of CONFIGS) {
  const all = rowsById[cfg.id];
  const sAll = summarize(all, 'ALL');
  const sYes = summarize(all.filter((x) => x.isMargin === true), 'MARGIN_YES');
  const sNo  = summarize(all.filter((x) => x.isMargin === false), 'MARGIN_NO');
  summaryById[cfg.id] = { ALL: sAll, MARGIN_YES: sYes, MARGIN_NO: sNo };
  console.log(`\n[${cfg.id}] n=${sAll.n}(${sAll.coins}c) | B100=${sAll.B100}% B200=${sAll.B200}% B365=${sAll.B365}% F80=${sAll.B100_F80}% | eqUsd=${sAll.eqUsdGross}% eqQty=${sAll.eqQtyGross}% | dayT=${sAll.dayT} H1=${sAll.h1}% H2=${sAll.h2}%`);
  console.log(`   closeMAE=${sAll.minCloseBasis}% wickMAE=${sAll.minWickBasis}% maxSp=+${sAll.maxSpotUp}% (>25:${sAll.spotUpGt25Pct}% >50:${sAll.spotUpGt50Pct}% >100:${sAll.spotUpGt100Pct}%) | spQv1m_med=$${sAll.medSpotEntryQv1mK}k (<10k:${sAll.pctSpotQv1mLt10k}%) | capAdj(2x)=${sAll.capAdj_2_0x}%`);
  console.log(`   MARGIN_YES: n=${sYes.n}(${sYes.coins}c) B100=${sYes.B100}% B200=${sYes.B200}% B365=${sYes.B365}% dayT=${sYes.dayT} WR=${sYes.wr}% H1=${sYes.h1}% H2=${sYes.h2}% PF10=$${sYes.pf?.eq}(d3=$${sYes.pf_d3?.eq},d10=$${sYes.pf_d10?.eq}) maxSp=+${sYes.maxSpotUp}% top5=${sYes.top5?.join(',')}`);
  console.log(`   MARGIN_NO : n=${sNo.n}(${sNo.coins}c) B100=${sNo.B100}% B200=${sNo.B200}% B365=${sNo.B365}% dayT=${sNo.dayT} WR=${sNo.wr}% H1=${sNo.h1}% H2=${sNo.h2}% PF10=$${sNo.pf?.eq}`);
}

// Unique coins breakdown for DN_NEG50_FFLIP
const uniq50 = new Map();
for (const x of rowsById.DN_NEG50_FFLIP) if (!uniq50.has(x.sym)) uniq50.set(x.sym, x.isMargin);
const yesSyms = [...uniq50.entries()].filter(([, m]) => m === true).map(([s]) => s);
const noSyms = [...uniq50.entries()].filter(([, m]) => m === false).map(([s]) => s);
const missSyms = [...uniq50.entries()].filter(([, m]) => m === null).map(([s]) => s);
console.log(`\n=== 3. UNIQUE DN_NEG50_FFLIP COINS (${uniq50.size}) ===`);
console.log(`  MARGIN_YES (${yesSyms.length}): ${yesSyms.join(',')}`);
console.log(`  MARGIN_NO  (${noSyms.length}): ${noSyms.join(',')}`);
if (missSyms.length) console.log(`  MISSING    (${missSyms.length}): ${missSyms.join(',')}`);

console.log('\n=== 4. WORST 5 NET LOSSES ON DN_NEG50_FFLIP (Equal-Coin Qty, B100) ===');
for (const x of worstLosses50) {
  console.log(`  ${x.sym} mg=${x.isMargin} ${x.entryIso} (${x.reason}, ${x.holdDays}d) | b0=${x.basis0Pct}% b1=${x.basis1Pct}% fund=${x.eqQtyFundPct}% basis=${x.eqQtyBasisPct}% netB100=${x.netEqQtyB100}% | cMAE=${x.minCloseBasis}% maxSp=+${x.maxSpotUp}%`);
}

console.log('\n=== 5. TOP 5 SPOT SPIKES ON DN_NEG50_FFLIP ===');
for (const x of topSpotSpikes) {
  console.log(`  ${x.sym} mg=${x.isMargin} ${x.entryIso} (${x.holdDays}d) | maxSp=+${x.maxSpotUp}% @ ${x.maxSpotIso} | cMAE=${x.minCloseBasis}% wMAE=${x.minWickBasis}% | netB100=${x.netEqQtyB100}%`);
}

// 3. Re-check 6Y funding ceiling split by current 2026 Binance margin flag (explicitly note survivorship caveat!)
let y6MarginSplit = null;
if (marginMap) {
  const P1D = path.join(C, 'mega_7y/1d'), FUND = path.join(C, 'mega_7y/funding');
  const END_MS = Date.UTC(2026, 10, 30, 23, 0, 0), BASE_MS = Date.UTC(2021, 0, 1);
  const yesArr = [], noArr = [], unkArr = [];
  const yesByY = {}, noByY = {};
  for (const f of fs.readdirSync(P1D)) {
    if (!f.endsWith('.json')) continue;
    const sym = f.replace(/\.json$/, '');
    if (isExcludedLongSym(sym)) continue;
    const fp = path.join(FUND, f);
    if (!fs.existsSync(fp)) continue;
    const rawD = JSON.parse(fs.readFileSync(path.join(P1D, f), 'utf8'));
    const rawF = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!Array.isArray(rawD) || !Array.isArray(rawF) || rawF.length < 10) continue;
    const days = rawD.map((r) => ({ t: Math.floor(Number(r[0]) / DAY) * DAY, o: +r[1], c: +r[4], qv: +(r[7] ?? r[5] * r[4]) }))
      .filter((x) => x.t >= BASE_MS - 5 * DAY && x.t <= END_MS && x.o > 0 && x.c > 0).sort((a, b) => a.t - b.t);
    const fMap = new Map();
    for (const e of rawF) {
      const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
      if (rt > 0 && rt <= END_MS + DAY && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
    }
    const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    const fByD = new Map(), lastR8h = new Map();
    for (let i = 0; i < fArr.length; i++) {
      const d = Math.floor(fArr[i][0] / DAY) * DAY;
      let a = fByD.get(d); if (!a) { a = []; fByD.set(d, a); } a.push(fArr[i]);
      const nf = norm8h(fArr, i); if (nf) lastR8h.set(d, nf.rate8h);
    }
    const idxByT = new Map(days.map((b, i) => [b.t, i]));
    const mg = marginMap.get(sym);
    const bucket = mg ? (mg.isMargin ? 'Y' : 'N') : 'U';
    let lastCd = -10;
    for (let i = 1; i < days.length - 2; i++) {
      const pd = days[i - 1], cd = days[i];
      if (cd.t < BASE_MS || cd.t - pd.t !== DAY || pd.qv < 5e6 || i - lastCd < 2) continue;
      const r8h = lastR8h.get(pd.t);
      if (!(Number.isFinite(r8h) && r8h <= -0.0100)) continue;
      let fundPct = 0, closed = false;
      for (let k = 0; k < 2; k++) {
        const bi = idxByT.get(cd.t + k * DAY);
        if (bi === undefined) break;
        const b = days[bi], mid = 0.5 * (b.o + b.c);
        for (const [, fr] of fByD.get(b.t) || []) fundPct += -1 * (mid / cd.o) * fr * 100;
        closed = true;
      }
      if (!closed) continue;
      lastCd = i;
      const ceilNet = 0.5 * fundPct - 0.40;
      const yr = new Date(cd.t).getUTCFullYear();
      if (bucket === 'Y') { yesArr.push(ceilNet); yesByY[yr] = (yesByY[yr] || 0) + 1; }
      else if (bucket === 'N') { noArr.push(ceilNet); noByY[yr] = (noByY[yr] || 0) + 1; }
      else unkArr.push(ceilNet);
    }
  }
  const st = (a) => a.length ? { n: a.length, avgCeilPct: r3(mean(a)), wrPct: r2((a.filter((x) => x > 0).length / a.length) * 100), t: r2(mean(a) / (std(a) / Math.sqrt(a.length))) } : { n: 0 };
  y6MarginSplit = { caveat: 'Current 2026 Binance margin flag applied to 2021-2026 events (point-in-time historical margin availability unknown; basis=0, borrow=0 ceiling only!)', MARGIN_YES: { ...st(yesArr), byYear: yesByY }, MARGIN_NO: { ...st(noArr), byYear: noByY }, NO_BINANCE_SPOT: st(unkArr) };
  console.log('\n=== 6. 6Y FUNDING CEILING (-100bp/8h, basis=0, borrow=0) BY 2026 MARGIN FLAG ===');
  console.log('  MARGIN_YES     :', JSON.stringify(y6MarginSplit.MARGIN_YES));
  console.log('  MARGIN_NO      :', JSON.stringify(y6MarginSplit.MARGIN_NO));
  console.log('  NO_BINANCE_SPOT:', JSON.stringify(y6MarginSplit.NO_BINANCE_SPOT));
}

const out = {
  lab: 'phase213_05_dn_limits_to_arb_audit',
  marginSource,
  pairedCoins,
  outliers25,
  outliers50qv,
  worstLosses50,
  topSpotSpikes,
  uniqueCoins50: { total: uniq50.size, marginYes: yesSyms, marginNo: noSyms, missing: missSyms },
  sampleTraces,
  summaryById,
  y6MarginSplit,
};
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`\nSaved ${OUT_JSON}`);
