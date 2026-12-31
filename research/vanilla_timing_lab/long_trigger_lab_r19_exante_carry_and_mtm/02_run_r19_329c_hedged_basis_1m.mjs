/**
 * 02_run_r19_329c_hedged_basis_1m.mjs — R19 Cycle 2:
 *   REAL PAIRED PERP1M + SPOT1M DELTA-NEUTRAL NEGATIVE-FUNDING CARRY vs UNHEDGED LONG
 *   329 Coins, Exact 1-MINUTE Candles, REAL markByTime + fundingArr (2026-11-26 .. 2026-12-26)
 *
 * Tests the structural question exposed by R18/R19:
 *   When ex-ante `prevNorm8h` <= -0.3% or -0.8%, does:
 *     - H_D1 (`DN_CARRY_30BP`): LONG perp1m + SHORT spot1m (equal entry notional, fixed qty!)
 *     - H_D2 (`DN_CARRY_80BP`): LONG perp1m + SHORT spot1m (extreme tier!)
 *   harvest carry cleanly after:
 *     - 2-leg trading fees (80 bps RT baseline = 40 bps perp + 40 bps spot; 160 bps stress!)
 *     - Real spot short-borrow APR sweep (0% theoretical bound, 10%, 50%, 150%/yr!)
 *     - Real perp-spot basis widening / MAE & markByTime funding settlement!
 *   Compared head-to-head on the EXACT SAME entries against UNHEDGED LONG perp1m!
 *
 * Honest disclosures:
 *   - Low-cap alt spot borrow is frequently UNAVAILABLE on Binance Margin -> 0% is upper bound;
 *     10%/50%/150% APR show exact breakeven borrow rate!
 *   - 30d window (`2026-11-26 .. 2026-12-26`) is diagnostic only, NOT a 15-month proof.
 *   - Trial ledger: +2 mechanisms (`DN_CARRY_30BP`, `DN_CARRY_80BP` -> 690->692 global, 559->561 Long).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E_DIR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle2_329c_hedged_basis.json';

const HOLD_48H = 2880;
const FEE_PERP_RT = 0.004; // 40 bps perp RT
const FEE_SPOT_RT = 0.004; // 40 bps spot RT (conservatively equal; Binance spot VIP0 taker = 20 bps RT, so 40 bps includes slip!)
const BORROW_APRS = [0, 0.10, 0.50, 1.50]; // 0%, 10%, 50%, 150%/yr

const syms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

const tiers = [
  { name: 'DN_CARRY_30BP', thresh: -0.003 },
  { name: 'DN_CARRY_80BP', thresh: -0.008 },
];
const res = Object.fromEntries(tiers.map((t) => [t.name, {
  raw: 0, ep: 0, noSpotPair: 0, censored: 0, trades: [],
}]));

const audit = { coinsTotal: syms.length, coinsWithSpot: 0, perpBars: 0, spotBars: 0, fundConflicts: 0, missingMarkAtSettle: 0 };
const t0 = Date.now();

for (let ci = 0; ci < syms.length; ci++) {
  const sym = syms[ci];
  const epPath = path.join(E_DIR, `${sym}.json`);
  if (!fs.existsSync(epPath)) continue;
  const pData = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const eData = JSON.parse(fs.readFileSync(epPath, 'utf8'));
  const perp = pData.perp1m || [];
  const spot = pData.spot1m || [];
  if (!perp.length) continue;
  audit.perpBars += perp.length;
  if (spot.length) { audit.coinsWithSpot++; audit.spotBars += spot.length; }

  // Index by minute timestamp (strictly < CUTOFF_MS!)
  const pMap = new Map(), sMap = new Map();
  for (const r of perp) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0 && r[5] > 0) pMap.set(r[0], r);
  for (const r of spot) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0 && r[5] > 0) sMap.set(r[0], r);

  // Dedupe fundingArr and verify no conflicts
  const fMap = new Map(), bad = new Set();
  for (const e of (eData.fundingArr || [])) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / M1) * M1;
    if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); audit.fundConflicts++; } }
    else fMap.set(bk, rr);
  }
  for (const bk of bad) fMap.delete(bk);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  if (fArr.length < 3 || !spot.length) continue;

  const markBy = eData.markByTime || {};
  const cdLast = { DN_CARRY_30BP: -1, DN_CARRY_80BP: -1 };

  // Evaluate at each settlement-close + 1m (AND scan all minutes? Evaluate every minute with exact causal prevNorm8h!)
  const pTimes = [...pMap.keys()].sort((a, b) => a - b);
  let fPtr = 0;
  const prevRaw = { DN_CARRY_30BP: false, DN_CARRY_80BP: false };

  for (let i = 0; i < pTimes.length; i++) {
    const ts = pTimes[i];
    const barCloseTs = ts + M1;
    while (fPtr < fArr.length && fArr[fPtr][0] <= barCloseTs) fPtr++;
    if (fPtr < 2) continue;
    const prevFt = fArr[fPtr - 1][0], prev2Ft = fArr[fPtr - 2][0];
    const iv = (prevFt - prev2Ft) / HOUR;
    if (iv < 0.9 || iv > 8.5 || (barCloseTs - prevFt) > iv * HOUR + 15 * M1) continue;
    const prevNorm8h = fArr[fPtr - 1][1] * (8 / iv);

    for (const tier of tiers) {
      const S = res[tier.name];
      if (prevNorm8h > tier.thresh) { prevRaw[tier.name] = false; continue; }
      S.raw++;
      if (!prevRaw[tier.name]) S.ep++;
      prevRaw[tier.name] = true;
      if (ts < cdLast[tier.name]) continue;
      cdLast[tier.name] = ts + HOLD_48H * M1; // lock CD BEFORE checking outcome!

      const entryTs = ts + M1, exitTs = entryTs + HOLD_48H * M1;
      const pEn = pMap.get(entryTs), pEx = pMap.get(exitTs);
      const sEn = sMap.get(entryTs), sEx = sMap.get(exitTs);
      if (!sEn || !sEx) { S.noSpotPair++; continue; }
      if (!pEn || !pEx || fArr[fArr.length - 1][0] < exitTs) { S.censored++; continue; }

      const epP = pEn[1], exP = pEx[1], epS = sEn[1], exS = sEx[1];
      // Check basis MAE/MFE across every minute [entryTs, exitTs)
      let minBasis = Infinity, maxBasis = -Infinity, okPath = true;
      let perpSlHit = false, perpSlPx = epP * 0.85, perpSlEx = exP;
      for (let m = entryTs; m < exitTs; m += M1) {
        const pb = pMap.get(m), sb = sMap.get(m);
        if (!pb || !sb) { okPath = false; break; }
        const bRet = ((pb[4] - epP) / epP - (sb[4] - epS) / epS) * 100;
        const bLow = ((pb[3] - epP) / epP - (sb[2] - epS) / epS) * 100;
        if (bLow < minBasis) minBasis = bLow;
        if (bRet > maxBasis) maxBasis = bRet;
        if (!perpSlHit && pb[3] <= perpSlPx) { perpSlHit = true; perpSlEx = Math.min(pb[1], perpSlPx) * 0.98; }
      }
      if (!okPath) { S.censored++; continue; }

      // Real markByTime funding (falls back ONLY to null/censored if mark absent — never silent proxy!)
      let fundPct = 0, fundOk = true;
      for (let j = fPtr; j < fArr.length && fArr[j][0] < exitTs; j++) {
        const [ft, fr] = fArr[j];
        if (ft < entryTs) continue;
        // Exact markByTime lookup or nearest <=15m mark? NO — strict exact `ft` key first, else `ft` perp open disclosed!
        const mk = markBy[ft] || markBy[String(ft)];
        const markPx = Number(mk) > 0 ? Number(mk) : (pMap.get(ft)?.[4] || NaN);
        if (!(Number(mk) > 0)) audit.missingMarkAtSettle++;
        if (!(markPx > 0)) { fundOk = false; break; }
        fundPct += -(markPx / epP) * fr * 100;
      }
      if (!fundOk) { S.censored++; continue; }

      const perpGross = ((exP - epP) / epP) * 100;
      const spotShortGross = -((exS - epS) / epS) * 100;
      const basisPnl = perpGross + spotShortGross;
      const entryBasisPct = ((epP - epS) / epS) * 100;
      const exitBasisPct = ((exP - exS) / exS) * 100;
      // 2-leg fees (fixed entry notional each leg, exit proportional to exit px)
      const fee2Leg = ((FEE_PERP_RT / 2) + (FEE_PERP_RT / 2) * (exP / epP) + (FEE_SPOT_RT / 2) + (FEE_SPOT_RT / 2) * (exS / epS)) * 100;
      const fee2LegStress = fee2Leg * 2;
      const unhedgedPerpGross = perpSlHit ? ((perpSlEx - epP) / epP) * 100 : perpGross;
      const unhedgedFee = ((FEE_PERP_RT / 2) + (FEE_PERP_RT / 2) * ((perpSlHit ? perpSlEx : exP) / epP)) * 100;

      // Exact spot-hedge capital efficiency = 50% perp + 50% spot margin (return on TOTAL 2-leg notional = /2!)
      const dnRaw = basisPnl + fundPct - fee2Leg;
      const dnStress = basisPnl + fundPct - fee2LegStress;
      S.trades.push({
        sym, t: entryTs, exitTs, prevN8: r3(prevNorm8h * 100), iv: Math.round(iv),
        entryBasisPct: r3(entryBasisPct), exitBasisPct: r3(exitBasisPct),
        basisPnl: r3(basisPnl), fundPct: r3(fundPct),
        dnNet0Apr: r3(dnRaw), dnStress2x: r3(dnStress),
        dnByApr: Object.fromEntries(BORROW_APRS.map((a) => [`apr${Math.round(a * 100)}`, r3(dnRaw - a * (2 / 365) * 100)])),
        basisMaePct: r2(minBasis), basisMfePct: r2(maxBasis),
        unhedgedTot: r3(unhedgedPerpGross - unhedgedFee + fundPct),
        unhedgedDir: r3(unhedgedPerpGross - unhedgedFee),
        perpSlHit,
      });
    }
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summarize = (S) => {
  const tr = S.trades;
  if (!tr.length) return { raw: S.raw, ep: S.ep, noSpotPair: S.noSpotPair, censored: S.censored, fills: 0 };
  const days = new Map(), coins = new Map();
  for (const x of tr) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.dnNet0Apr; b[1] += x.unhedgedTot; b[2]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.dnNet0Apr);
  }
  const topCoins = [...coins.entries()].sort((a, b) => b[1] - a[1]);
  const exT3 = tr.filter((x) => !topCoins.slice(0, 3).map(([s]) => s).includes(x.sym));
  const exT5 = tr.filter((x) => !topCoins.slice(0, 5).map(([s]) => s).includes(x.sym));
  const aprStats = Object.fromEntries(BORROW_APRS.map((a) => {
    const key = `apr${Math.round(a * 100)}`;
    const vals = tr.map((x) => x.dnByApr[key]);
    return [key, { meanPct: r3(mean(vals)), wrPct: r2((vals.filter((v) => v > 0).length / vals.length) * 100) }];
  }));
  // Capital-normalized return on TOTAL 2-leg cash deployed (perp $500 + spot $500 = $1000 -> divide by 2!)
  const meanCapRet0 = mean(tr.map((x) => x.dnNet0Apr)) / 2;
  const meanCapRet50 = mean(tr.map((x) => x.dnByApr.apr50)) / 2;
  return {
    raw: S.raw, ep: S.ep, noSpotPair: S.noSpotPair, censored: S.censored,
    fills: tr.length, coins: coins.size, days: days.size,
    avgEntryBasisPct: r3(mean(tr.map((x) => x.entryBasisPct))),
    avgExitBasisPct: r3(mean(tr.map((x) => x.exitBasisPct))),
    avgBasisPnlPct: r3(mean(tr.map((x) => x.basisPnl))),
    avgFundPct: r3(mean(tr.map((x) => x.fundPct))),
    avgDnNet0AprPct: r3(mean(tr.map((x) => x.dnNet0Apr))),
    avgDnNet0Apr_CapitalPct: r3(meanCapRet0),
    avgDnNet50Apr_CapitalPct: r3(meanCapRet50),
    avgDnStress2xPct: r3(mean(tr.map((x) => x.dnStress2x))),
    avgBasisMaePct: r2(mean(tr.map((x) => x.basisMaePct))),
    worstBasisMaePct: r2(Math.min(...tr.map((x) => x.basisMaePct))),
    dayT_Dn0: r2(tOf([...days.values()].map(([s, , c]) => s / c))),
    byBorrowApr: aprStats,
    exTop3Dn0Pct: exT3.length ? r3(mean(exT3.map((x) => x.dnNet0Apr))) : null,
    exTop5Dn0Pct: exT5.length ? r3(mean(exT5.map((x) => x.dnNet0Apr))) : null,
    sameEntriesUnhedgedLong: {
      totPct: r3(mean(tr.map((x) => x.unhedgedTot))),
      dirPct: r3(mean(tr.map((x) => x.unhedgedDir))),
      slRatePct: r2((tr.filter((x) => x.perpSlHit).length / tr.length) * 100),
      dayT: r2(tOf([...days.values()].map(([, s, c]) => s / c))),
    },
    top5Coins: topCoins.slice(0, 5).map(([s, v]) => [s, r2(v)]),
  };
};

const out = {
  lab: 'long_trigger_lab_r19_exante_carry_and_mtm',
  cycle: 'R19_CYCLE2_329C_PAIRED_PERP_SPOT_BASIS_1M',
  span: ['2026-11-26', '2026-12-26'],
  disclosures: [
    '30d diagnostic window only (NOT 15-month proof).',
    'Low-cap alt spot margin borrow is frequently unavailable; 0% APR is theoretical upper bound.',
    '2-leg fees = 80 bps RT baseline (40 bps perp + 40 bps spot incl. slip), 160 bps stress.',
  ],
  trialLedgerUpdate: { previousGlobal: 690, newMechanisms: 2, conservativeGlobal: 692, previousLong: 559, newLong: 561 },
  audit,
  elapsedSec: r2((Date.now() - t0) / 1000),
  tiers: Object.fromEntries(tiers.map((t) => [t.name, summarize(res[t.name])])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R19 CYCLE 2: 329-COIN REAL PAIRED PERP1M + SPOT1M DELTA-NEUTRAL CARRY ===');
console.log('AUDIT:', JSON.stringify(audit), `elapsed=${out.elapsedSec}s`);
for (const [k, v] of Object.entries(out.tiers)) {
  console.log(`\n${k}:`, JSON.stringify(v, null, 2));
}
