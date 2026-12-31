/**
 * 02b_run_r19_329c_hedged_basis_fixed_1m.mjs — R19 Cycle 2 (Fixed Zero-Vol Spot Handling!)
 *
 * Bug fixed from 02: low-cap Binance `spot1m` legitimately prints zero-volume quiet minutes (`vol === 0`).
 * `02` discarded `r[5] === 0` bars, censoring 137/174 paired events down to n=7 / n=5!
 * `02b` keeps ALL valid `1m` price bars (`o>0, c>0, h>=l>0`) for continuous MTM basis tracking,
 * while strictly requiring `vol > 0` (real liquidity!) at **ENTRY and EXIT** executable opens!
 * (If an exact minute is completely missing from spot1m, carries last known close ONLY for MTM basis
 *  telemetry and counts `ffilledSpotMtmBars`; NEVER invents entry/exit fills!)
 *
 * ALSO checks:
 *   - EXACT same `48h` hold & `DN_CARRY_30BP` / `DN_CARRY_80BP` tiers as `02` (zero retuning!)
 *   - Full `basisMaePct` (intrabar worst low-vs-high vs close-vs-close!)
 *   - `exTop3` / `exTop5` / `drop1` coin concentration & UTC day-clustered `t`
 *   - Real `markByTime` funding & `0% / 10% / 50% / 150%` spot borrow APR
 *   - Same-entry `UNHEDGED LONG perp1m` head-to-head comparison
 *   - Discloses `+0` new trial (bugfix re-run of Cycle 2's 2 preregistered arms -> stays 692 / 561 Long!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E_DIR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle2b_329c_hedged_basis_fixed.json';

const HOLD_48H = 2880;
const FEE_PERP_RT = 0.004;
const FEE_SPOT_RT = 0.004;
const BORROW_APRS = [0, 0.10, 0.50, 1.50];

const syms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();
const tiers = [
  { name: 'DN_CARRY_30BP', thresh: -0.003 },
  { name: 'DN_CARRY_80BP', thresh: -0.008 },
];
const res = Object.fromEntries(tiers.map((t) => [t.name, {
  raw: 0, ep: 0, noSpotPair: 0, noExecVol: 0, censored: 0, trades: [],
}]));
const audit = { coinsTotal: syms.length, coinsWithSpot: 0, perpBars: 0, spotBars: 0, fundConflicts: 0, missingMarkAtSettle: 0, totalFfilledSpotMtmBars: 0 };
const t0 = Date.now();

for (let ci = 0; ci < syms.length; ci++) {
  const sym = syms[ci];
  const epPath = path.join(E_DIR, `${sym}.json`);
  if (!fs.existsSync(epPath)) continue;
  const pData = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const eData = JSON.parse(fs.readFileSync(epPath, 'utf8'));
  const perp = pData.perp1m || [], spot = pData.spot1m || [];
  if (!perp.length) continue;
  audit.perpBars += perp.length;
  if (spot.length) { audit.coinsWithSpot++; audit.spotBars += spot.length; }
  if (!spot.length) continue;

  const pMap = new Map(), sMap = new Map();
  for (const r of perp) if (r[0] < CUTOFF_MS && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) pMap.set(r[0], r);
  for (const r of spot) if (r[0] < CUTOFF_MS && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) sMap.set(r[0], r);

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
  if (fArr.length < 3) continue;

  const markBy = eData.markByTime || {};
  const cdLast = { DN_CARRY_30BP: -1, DN_CARRY_80BP: -1 };
  const prevRaw = { DN_CARRY_30BP: false, DN_CARRY_80BP: false };
  const pTimes = [...pMap.keys()].sort((a, b) => a - b);
  let fPtr = 0;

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
      cdLast[tier.name] = ts + HOLD_48H * M1;

      const entryTs = ts + M1, exitTs = entryTs + HOLD_48H * M1;
      const pEn = pMap.get(entryTs), pEx = pMap.get(exitTs);
      const sEn = sMap.get(entryTs), sEx = sMap.get(exitTs);
      if (!sEn || !sEx) { S.noSpotPair++; continue; }
      if (!(pEn && pEx && fArr[fArr.length - 1][0] >= exitTs)) { S.censored++; continue; }
      // Strictly require REAL executable trading volume at BOTH entry and exit opens!
      if (!(pEn[5] > 0 && pEx[5] > 0 && sEn[5] > 0 && sEx[5] > 0)) { S.noExecVol++; continue; }

      const epP = pEn[1], exP = pEx[1], epS = sEn[1], exS = sEx[1];
      let minBasisClose = Infinity, minBasisWick = Infinity, maxBasisClose = -Infinity, okPath = true, ffilled = 0;
      let perpSlHit = false, perpSlPx = epP * 0.85, perpSlEx = exP;
      let lastSC = epS;
      for (let m = entryTs; m < exitTs; m += M1) {
        const pb = pMap.get(m);
        if (!pb) { okPath = false; break; }
        const sb = sMap.get(m);
        let sc = lastSC, sh = lastSC;
        if (sb) { sc = sb[4]; sh = sb[2]; lastSC = sc; }
        else { ffilled++; }
        const bClose = ((pb[4] - epP) / epP - (sc - epS) / epS) * 100;
        const bWick = ((pb[3] - epP) / epP - (sh - epS) / epS) * 100;
        if (bClose < minBasisClose) minBasisClose = bClose;
        if (bWick < minBasisWick) minBasisWick = bWick;
        if (bClose > maxBasisClose) maxBasisClose = bClose;
        if (!perpSlHit && pb[3] <= perpSlPx) { perpSlHit = true; perpSlEx = Math.min(pb[1], perpSlPx) * 0.98; }
      }
      if (!okPath) { S.censored++; continue; }
      audit.totalFfilledSpotMtmBars += ffilled;

      let fundPct = 0, fundOk = true;
      for (let j = fPtr; j < fArr.length && fArr[j][0] < exitTs; j++) {
        const [ft, fr] = fArr[j];
        if (ft < entryTs) continue;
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
      const fee2Leg = ((FEE_PERP_RT / 2) + (FEE_PERP_RT / 2) * (exP / epP) + (FEE_SPOT_RT / 2) + (FEE_SPOT_RT / 2) * (exS / epS)) * 100;
      const dnRaw = basisPnl + fundPct - fee2Leg;
      const dnStress = basisPnl + fundPct - fee2Leg * 2;
      const unhedgedPerpGross = perpSlHit ? ((perpSlEx - epP) / epP) * 100 : perpGross;
      const unhedgedFee = ((FEE_PERP_RT / 2) + (FEE_PERP_RT / 2) * ((perpSlHit ? perpSlEx : exP) / epP)) * 100;
      const totByApr = Object.fromEntries(BORROW_APRS.map((a) => [`apr${Math.round(a * 100)}`, r3(dnRaw - a * (2 / 365) * 100)]));

      S.trades.push({
        sym, t: entryTs, exitTs, iv: Math.round(iv), prevN8: r3(prevNorm8h * 100),
        entryBasisPct: r3(entryBasisPct), exitBasisPct: r3(exitBasisPct),
        basisPnl: r3(basisPnl), fundPct: r3(fundPct), fee2Leg: r3(fee2Leg),
        dnNet0Apr: r3(dnRaw), dnStress2x: r3(dnStress), dnByApr: totByApr,
        basisMaeClosePct: r2(minBasisClose), basisMaeWickPct: r2(minBasisWick),
        ffilledSpotBars: ffilled,
        unhedgedTot: r3(unhedgedPerpGross - unhedgedFee + fundPct),
        unhedgedDir: r3(unhedgedPerpGross - unhedgedFee),
        perpSlHit,
      });
    }
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ = (S) => {
  const tr = S.trades;
  if (!tr.length) return { raw: S.raw, ep: S.ep, noSpotPair: S.noSpotPair, noExecVol: S.noExecVol, censored: S.censored, fills: 0 };
  const days = new Map(), coins = new Map();
  for (const x of tr) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.dnNet0Apr; b[1] += x.unhedgedTot; b[2]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.dnNet0Apr);
  }
  const topCoins = [...coins.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const drop = new Set(topCoins.slice(0, k).map(([s]) => s)); const s = tr.filter((x) => !drop.has(x.sym)); return s.length ? { n: s.length, mean0: r3(mean(s.map((x) => x.dnNet0Apr))), meanCap50: r3(mean(s.map((x) => x.dnByApr.apr50)) / 2), wr: r2((s.filter((x) => x.dnNet0Apr > 0).length / s.length) * 100) } : null; };
  const midTs = Date.UTC(2026, 11, 11, 0, 0, 0);
  const h1 = tr.filter((x) => x.t < midTs), h2 = tr.filter((x) => x.t >= midTs);
  return {
    raw: S.raw, ep: S.ep, noSpotPair: S.noSpotPair, noExecVol: S.noExecVol, censored: S.censored,
    fills: tr.length, coins: coins.size, days: days.size,
    avgEntryBasisPct: r3(mean(tr.map((x) => x.entryBasisPct))),
    avgExitBasisPct: r3(mean(tr.map((x) => x.exitBasisPct))),
    avgBasisPnlPct: r3(mean(tr.map((x) => x.basisPnl))),
    avgFundPct: r3(mean(tr.map((x) => x.fundPct))),
    avgFee2LegPct: r3(mean(tr.map((x) => x.fee2Leg))),
    avgDnNet0AprPct: r3(mean(tr.map((x) => x.dnNet0Apr))),
    medDnNet0AprPct: r3(median(tr.map((x) => x.dnNet0Apr))),
    avgDnNet0Apr_CapitalPct: r3(mean(tr.map((x) => x.dnNet0Apr)) / 2),
    avgDnNet50Apr_CapitalPct: r3(mean(tr.map((x) => x.dnByApr.apr50)) / 2),
    avgDnNet150Apr_CapitalPct: r3(mean(tr.map((x) => x.dnByApr.apr150)) / 2),
    avgDnStress2xPct: r3(mean(tr.map((x) => x.dnStress2x))),
    avgBasisMaeClosePct: r2(mean(tr.map((x) => x.basisMaeClosePct))),
    worstBasisMaeWickPct: r2(Math.min(...tr.map((x) => x.basisMaeWickPct))),
    dayT_Dn0: r2(tOf([...days.values()].map(([s, , c]) => s / c))),
    h1_h2: {
      H1: h1.length ? { n: h1.length, mean0: r3(mean(h1.map((x) => x.dnNet0Apr))), wr: r2((h1.filter((x) => x.dnNet0Apr > 0).length / h1.length) * 100) } : null,
      H2: h2.length ? { n: h2.length, mean0: r3(mean(h2.map((x) => x.dnNet0Apr))), wr: r2((h2.filter((x) => x.dnNet0Apr > 0).length / h2.length) * 100) } : null,
    },
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5),
    byBorrowApr: Object.fromEntries(BORROW_APRS.map((a) => {
      const k = `apr${Math.round(a * 100)}`, v = tr.map((x) => x.dnByApr[k]);
      return [k, { meanPct: r3(mean(v)), wrPct: r2((v.filter((z) => z > 0).length / v.length) * 100) }];
    })),
    sameEntriesUnhedgedLong: {
      totPct: r3(mean(tr.map((x) => x.unhedgedTot))),
      dirPct: r3(mean(tr.map((x) => x.unhedgedDir))),
      slRatePct: r2((tr.filter((x) => x.perpSlHit).length / tr.length) * 100),
      dayT: r2(tOf([...days.values()].map(([, s, c]) => s / c))),
    },
    top5Coins: topCoins.slice(0, 5).map(([s, v]) => [s, r2(v)]),
    breakevenBorrowAprPct: r2(((mean(tr.map((x) => x.dnNet0Apr)) / 100) / (2 / 365)) * 100),
  };
};

const out = {
  lab: 'long_trigger_lab_r19_exante_carry_and_mtm',
  cycle: 'R19_CYCLE2B_329C_FIXED_ZEROVOL_SPOT_1M',
  span: ['2026-11-26', '2026-12-26'],
  trialDelta: '+0 (bugfix re-run of Cycle 2 2 preregistered arms -> stays 692 / 561 Long)',
  audit,
  elapsedSec: r2((Date.now() - t0) / 1000),
  tiers: Object.fromEntries(tiers.map((t) => [t.name, summ(res[t.name])])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('AUDIT:', JSON.stringify(audit), `elapsed=${out.elapsedSec}s`);
console.log(JSON.stringify(out.tiers, null, 2));
