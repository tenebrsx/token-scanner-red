/**
 * phase214_01_30d_deep_crack_autopsy.mjs — Try to DESTROY DN_NEG50_FFLIP / DN_NEG100_FFLIP on 30d 1m!
 *
 * Unchecked kill vectors tested:
 *   1. True TWO-WALLET Binance Classic Margin liquidation (separate perp wallet & spot-margin wallet!
 *      NO magic cross-wallet offset): spot marginLevel <= 1.15 vs perp equity <= 5% maintenance.
 *   2. basis0 bucket decomposition: how much edge is basis convergence vs funding, and which bucket blows up?
 *   3. Funding interval split (1h vs 2h vs 4h vs 8h) — is the edge ONLY on 1h-interval squeezed alts?
 *   4. Exit sweep: 24h / 48h / 96h / 168h / NO_CAP(pure FFLIP) / early basis>=+0.2% TP / basis<=-8% cut!
 *   5. Realistic 1h TWAP execution (12 x 5m slices) with sqrt market-impact penalty for $1k, $5k, $25k legs!
 *   6. Pre-squeeze ex-ante feature table (squeeze vs clean trades: basis0, spot/perp qv ratio, vol spikes, ret24h).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DEN = path.join(C, 'token_scanner_30d_enriched');
const J05 = JSON.parse(fs.readFileSync(path.resolve('research/phase213_r19_exante_squeeze_carry_lab/r19_05_dn_limits_to_arb_audit.json'), 'utf8'));
const MY_SET = new Set(J05.uniqueCoins50.marginYes);
const OUT_JSON = path.resolve('research/phase214_dn_destroy_and_rebuild/r20_30d_deep_crack_autopsy.json');
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
const STD_IVS = [1, 2, 4, 8];

function norm8h(fArr, idx) {
  if (idx <= 0 || idx >= fArr.length) return null;
  const dtH = (fArr[idx][0] - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  return bestD <= 0.35 ? { ivH, rate: fArr[idx][1], rate8h: fArr[idx][1] * (8 / ivH) } : null;
}

const coins = [];
for (const sym of [...MY_SET].sort()) {
  const fp1 = path.join(D1M, `${sym}.json`), fpe = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(fp1) || !fs.existsSync(fpe)) continue;
  coins.push({ sym, fp1, fpe });
}

const EXIT_ARMS = [
  { id: 'T48_NOFLIP',    maxH: 48,  fFlip: null,    basisTp: null,  basisSl: null },
  { id: 'T96_FF10',      maxH: 96,  fFlip: -0.0010, basisTp: null,  basisSl: null },
  { id: 'T168_FF10',     maxH: 168, fFlip: -0.0010, basisTp: null,  basisSl: null },
  { id: 'NOCAP_FF10',    maxH: 720, fFlip: -0.0010, basisTp: null,  basisSl: null },
  { id: 'T96_FF20',      maxH: 96,  fFlip: -0.0020, basisTp: null,  basisSl: null },
  { id: 'T96_FF00',      maxH: 96,  fFlip:  0.0000, basisTp: null,  basisSl: null },
  { id: 'T96_FF10_BTP02',maxH: 96,  fFlip: -0.0010, basisTp: 0.002, basisSl: null },
  { id: 'T96_FF10_BSL08',maxH: 96,  fFlip: -0.0010, basisTp: null,  basisSl: -0.08 },
];

const armRows = Object.fromEntries(EXIT_ARMS.map((a) => [a.id, []]));
const baseTrades = []; // T96_FF10 enriched for decomposition + TWAP + 2-wallet liquidation!

for (const { sym, fp1, fpe } of coins) {
  const raw1 = JSON.parse(fs.readFileSync(fp1, 'utf8'));
  const rawE = JSON.parse(fs.readFileSync(fpe, 'utf8'));
  const pMap = new Map(), sMap = new Map();
  for (const r of raw1.perp1m || []) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) pMap.set(r[0], r);
  for (const r of raw1.spot1m || []) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) sMap.set(r[0], r);
  const fMap = new Map();
  for (const e of rawE.fundingArr || []) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr)) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  const calcQv = (mp, ts, mins) => { let q = 0; for (let k = 1; k <= mins; k++) { const b = mp.get(ts - k * M1); if (b && b[5] > 0) q += b[5] * b[4]; } return q; };

  const lastCd = Object.fromEntries(EXIT_ARMS.map((a) => [a.id, 0]));
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || nf.rate8h > -0.0050) continue;
    const entryTs = ft + M1;
    const pb0 = pMap.get(entryTs), sb0 = sMap.get(entryTs);
    if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1];
    const basis0 = (pe0 - se0) / se0;
    if (Math.abs(basis0) > 0.15) continue;

    for (const arm of EXIT_ARMS) {
      if (entryTs - lastCd[arm.id] < 24 * HOUR) continue;
      let maxExitTs = Math.min(CUTOFF_MS - M1, entryTs + arm.maxH * HOUR);
      let exitTs = maxExitTs, reason = 'TIME';
      let fIdxEnd = fi, fundEvents = [];
      let ivShifted = false;
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < maxExitTs; j++) {
        const [fjt, fr] = fArr[j];
        const nfj = norm8h(fArr, j);
        if (nfj && nfj.ivH !== nf.ivH) ivShifted = true;
        fundEvents.push([fjt, fr]);
        fIdxEnd = j;
        if (arm.fFlip !== null && nfj && nfj.rate8h > arm.fFlip) { exitTs = fjt + M1; reason = 'FUND_FLIP'; break; }
      }
      // Optional intrabar basis TP or basis SL (checked every 5m close for speed, 1m for T96_FF10!)
      const step = arm.id === 'T96_FF10' ? M1 : 5 * M1;
      if (arm.basisTp !== null || arm.basisSl !== null) {
        for (let ts = entryTs + step; ts < exitTs; ts += step) {
          const pb = pMap.get(ts), sb = sMap.get(ts);
          if (!pb || !sb) continue;
          const b = (pb[4] - sb[4]) / sb[4];
          if (arm.basisTp !== null && b >= arm.basisTp) { exitTs = ts + M1; reason = 'BASIS_TP'; break; }
          if (arm.basisSl !== null && (((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0)) <= arm.basisSl) { exitTs = ts + M1; reason = 'BASIS_SL'; break; }
        }
      }
      const pb1 = pMap.get(exitTs), sb1 = sMap.get(exitTs);
      if (!pb1 || !sb1) continue;
      lastCd[arm.id] = entryTs;

      let fundEq = 0;
      for (const [fjt, fr] of fundEvents) if (fjt < exitTs) fundEq += -1 * ((pMap.get(fjt)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100;
      const pe1 = pb1[1], se1 = sb1[1];
      const basisEq = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const holdD = (exitTs - entryTs) / DAY;
      const bor100 = (se0 / (pe0 + se0)) * (1.0 / 365) * holdD * 100;
      const slipExtra = reason === 'BASIS_SL' ? 1.50 : 0;
      const netB100 = basisEq + fundEq - bor100 - 0.40 - slipExtra;
      armRows[arm.id].push({ sym, t: entryTs, exitTs, holdD, reason, ivH: nf.ivH, ivShifted, basis0Pct: r3(basis0 * 100), basisEq: r3(basisEq), fundEq: r3(fundEq), netB100: r3(netB100), bor100: r3(bor100) });

      if (arm.id === 'T96_FF10') {
        // Deep per-trade diagnostics!
        let maxSpUp = 0, minPerpDn = 0, minCloseBasis = 0, maxBasis1m = -999;
        for (let ts = entryTs; ts < exitTs; ts += M1) {
          const pb = pMap.get(ts), sb = sMap.get(ts);
          if (!pb || !sb) continue;
          const spUp = (sb[2] - se0) / se0;
          const pDn = (pb[3] - pe0) / pe0;
          const bc = ((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0);
          if (spUp > maxSpUp) maxSpUp = spUp;
          if (pDn < minPerpDn) minPerpDn = pDn;
          if (bc < minCloseBasis) minCloseBasis = bc;
          if (bc > maxBasis1m) maxBasis1m = bc;
        }
        // Ex-ante features strictly BEFORE entryTs!
        const pQv24 = calcQv(pMap, entryTs, 1440), sQv24 = calcQv(sMap, entryTs, 1440);
        const sQv1h = calcQv(sMap, entryTs, 60), pQv1h = calcQv(pMap, entryTs, 60);
        const sbPrev24 = sMap.get(entryTs - 1440 * M1);
        const sRet24 = sbPrev24 ? ((se0 - sbPrev24[4]) / sbPrev24[4]) * 100 : null;
        const sVolRatio = sQv24 > 0 ? (sQv1h * 24) / sQv24 : null;
        const spToPerpQv = pQv24 > 0 ? sQv24 / pQv24 : null;

        // TWAP 1h (12 x 5m slices) impact simulation for $1k, $5k, $25k PER LEG!
        const twapImpact = (orderUsd) => {
          let totEntrySlip = 0, totExitSlip = 0, missE = 0, missX = 0;
          for (let k = 0; k < 12; k++) {
            const slice = orderUsd / 12;
            const te = entryTs + k * 5 * M1, tx = exitTs + k * 5 * M1;
            let sqe = 0, pqe = 0, sqx = 0, pqx = 0;
            for (let m = 0; m < 5; m++) {
              const bpe = pMap.get(te + m * M1), bse = sMap.get(te + m * M1);
              if (bpe) pqe += bpe[5] * bpe[4]; if (bse) sqe += bse[5] * bse[4];
              const bpx = pMap.get(tx + m * M1), bsx = sMap.get(tx + m * M1);
              if (bpx) pqx += bpx[5] * bpx[4]; if (bsx) sqx += bsx[5] * bsx[4];
            }
            // Square-root impact model: 10bp * sqrt(slice / barQv) capped at 500bp per slice; miss if barQv < slice*0.5
            const imp = (qv) => qv > 0 ? Math.min(5.0, 0.10 * Math.sqrt(slice / qv)) : 2.0;
            totEntrySlip += 0.5 * (imp(pqe) + imp(sqe));
            totExitSlip += 0.5 * (imp(pqx) + imp(sqx));
            if (sqe < slice * 2) missE++;
            if (sqx < slice * 2) missX++;
          }
          // Round-trip total fee+impact = 0.20% taker baseline fee + avgEntryImp + avgExitImp (in % of capital!)
          return { rtImpPct: r3(totEntrySlip / 12 + totExitSlip / 12), netPct: r3(basisEq + fundEq - bor100 - 0.20 - (totEntrySlip / 12 + totExitSlip / 12)), thinSlices: missE + missX };
        };

        // True TWO-WALLET Binance Classic Margin liquidation check (no unrealized cross-wallet offset!):
        // Buffer B per side means total equity = (1 + 2*B) * legNotional -> capital multiplier = (1 + B) on each leg
        // Spot short: assets = shortProceeds($1) + cash($B), debt = $(1 + spUp). MarginLevel = (1+B)/(1+spUp). Liquidates if <= 1.10!
        // Perp long: equity = $B + pDn. Liquidates if <= 0.05 (5% MMR)!
        const liqCheck = (B) => {
          const spotLiq = (1 + B) / (1 + maxSpUp) <= 1.10;
          const perpLiq = (B + minPerpDn) <= 0.05;
          return { spotLiq, perpLiq, anyLiq: spotLiq || perpLiq };
        };

        baseTrades.push({
          sym, t: entryTs, exitTs, holdD: r2(holdD), reason, ivH: nf.ivH, ivShifted,
          basis0Pct: r3(basis0 * 100), basisEq: r3(basisEq), fundEq: r3(fundEq), bor100: r3(bor100), netB100: r3(netB100),
          maxSpUpPct: r2(maxSpUp * 100), minPerpDnPct: r2(minPerpDn * 100), minCloseBasisPct: r2(minCloseBasis * 100),
          sQv24: Math.round(sQv24), pQv24: Math.round(pQv24), sRet24: sRet24 !== null ? r2(sRet24) : null,
          sVolRatio: sVolRatio !== null ? r2(sVolRatio) : null, spToPerpQv: spToPerpQv !== null ? r3(spToPerpQv) : null,
          liq05: liqCheck(0.5), liq10: liqCheck(1.0), liq15: liqCheck(1.5), liq20: liqCheck(2.0),
          twap1k: twapImpact(1000), twap5k: twapImpact(5000), twap25k: twapImpact(25000),
        });
      }
    }
  }
}

const summ = (arr, k = 'netB100') => {
  if (!arr.length) return { n: 0 };
  const v = arr.map((x) => x[k]);
  const days = new Map();
  for (const x of arr) { const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) { b = [0, 0]; days.set(d, b); } b[0] += x[k]; b[1]++; }
  const da = [...days.values()].map(([s, c]) => s / c);
  return {
    n: arr.length, coins: new Set(arr.map((x) => x.sym)).size,
    avg: r3(mean(v)), wr: r2((v.filter((z) => z > 0).length / v.length) * 100),
    dayT: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null,
    basis: r3(mean(arr.map((x) => x.basisEq))), fund: r3(mean(arr.map((x) => x.fundEq))),
    holdD: r2(mean(arr.map((x) => x.holdD))),
  };
};

console.log('=== 1. EXIT & TIME-CAP SWEEP (30d 1m, MARGIN_YES) ===');
const exitOut = {};
for (const arm of EXIT_ARMS) {
  const s = summ(armRows[arm.id]);
  const rsnCounts = {}; for (const x of armRows[arm.id]) rsnCounts[x.reason] = (rsnCounts[x.reason] || 0) + 1;
  exitOut[arm.id] = { ...s, reasons: rsnCounts };
  console.log(`  ${arm.id.padEnd(16)} | n=${String(s.n).padStart(3)}(${s.coins}c) avg=${s.avg}% (b=${s.basis}% f=${s.fund}%) WR=${s.wr}% dayT=${s.dayT} h=${s.holdD}d | ${JSON.stringify(rsnCounts)}`);
}

console.log('\n=== 2. BASIS0 BUCKET DECOMPOSITION (T96_FF10) ===');
const buckets = [
  ['< -4%', (x) => x.basis0Pct < -4],
  ['-4..-2%', (x) => x.basis0Pct >= -4 && x.basis0Pct < -2],
  ['-2..-1%', (x) => x.basis0Pct >= -2 && x.basis0Pct < -1],
  ['-1..0%', (x) => x.basis0Pct >= -1 && x.basis0Pct < 0],
  ['>= 0%', (x) => x.basis0Pct >= 0],
];
const bOut = {};
for (const [name, fn] of buckets) {
  const sub = baseTrades.filter(fn);
  const s = summ(sub);
  const sq25 = sub.length ? r2((sub.filter((x) => x.maxSpUpPct > 25).length / sub.length) * 100) : 0;
  const worstC = sub.length ? r2(Math.min(...sub.map((x) => x.minCloseBasisPct))) : null;
  bOut[name] = { ...s, sq25Pct: sq25, worstCloseBasis: worstC };
  console.log(`  ${name.padEnd(9)} | n=${String(s.n).padStart(3)}(${s.coins}c) net=${s.avg}% (basis=${s.basis}% fund=${s.fund}%) WR=${s.wr}% t=${s.dayT} | sp>25%:${sq25}% worstC:${worstC}%`);
}

console.log('\n=== 3. FUNDING INTERVAL SPLIT (1h vs 2h vs 4h vs 8h) & IV-SHIFT ===');
const ivOut = {};
for (const iv of [1, 2, 4, 8]) {
  const s = summ(baseTrades.filter((x) => x.ivH === iv));
  ivOut[`${iv}h`] = s;
  console.log(`  iv=${iv}h | n=${String(s.n).padStart(3)}(${s.coins}c) net=${s.avg}% (b=${s.basis}% f=${s.fund}%) WR=${s.wr}% dayT=${s.dayT} h=${s.holdD}d`);
}
const sSh = summ(baseTrades.filter((x) => x.ivShifted)), sNo = summ(baseTrades.filter((x) => !x.ivShifted));
console.log(`  ivShifted=${sSh.n} (net=${sSh.avg}%) vs stable=${sNo.n} (net=${sNo.avg}%)`);

console.log('\n=== 4. TRUE TWO-WALLET SEPARATE MARGIN LIQUIDATION (NO cross-wallet offset!) ===');
const liqOut = {};
for (const [label, key, mult] of [['B=0.5x (1.5x cap)', 'liq05', 1.5], ['B=1.0x (2.0x cap)', 'liq10', 2.0], ['B=1.5x (2.5x cap)', 'liq15', 2.5], ['B=2.0x (3.0x cap)', 'liq20', 3.0]]) {
  const sLiq = baseTrades.filter((x) => x[key].spotLiq).length;
  const pLiq = baseTrades.filter((x) => x[key].perpLiq).length;
  const aLiq = baseTrades.filter((x) => x[key].anyLiq).length;
  const rawAvg = mean(baseTrades.map((x) => x.netB100));
  const rocPct = r3(rawAvg / mult);
  // Pessimistic check: every liquidated trade loses -50% of buffered leg? Report exact liq rate + names!
  const who = baseTrades.filter((x) => x[key].anyLiq).map((x) => `${x.sym}(sp+${x.maxSpUpPct}%,p${x.minPerpDnPct}%)`);
  liqOut[label] = { spotLiq: sLiq, perpLiq: pLiq, anyLiq: aLiq, rocPerTrade: rocPct, who };
  console.log(`  ${label.padEnd(18)} | spotLiq=${sLiq} perpLiq=${pLiq} any=${aLiq}/${baseTrades.length} | ROC/tr=${rocPct}% | ${who.slice(0, 6).join(', ')}`);
}

console.log('\n=== 5. REALISTIC 1h TWAP (12x5m) SQRT MARKET-IMPACT CAPACITY TEST ===');
const twapOut = {};
for (const [label, key] of [['$1k/leg', 'twap1k'], ['$5k/leg', 'twap5k'], ['$25k/leg', 'twap25k']]) {
  const avgImp = r3(mean(baseTrades.map((x) => x[key].rtImpPct)));
  const avgNet = r3(mean(baseTrades.map((x) => x[key].netPct)));
  const avgThin = r2(mean(baseTrades.map((x) => x[key].thinSlices)));
  const negPct = r2((baseTrades.filter((x) => x[key].netPct < 0).length / baseTrades.length) * 100);
  twapOut[label] = { avgImpPct: avgImp, avgNetPct: avgNet, avgThinSlicesOf24: avgThin, loserPct: negPct };
  console.log(`  ${label.padEnd(9)} | avgRT_Imp=${avgImp}% (+0.20% base fee) | avgNet(B100)=${avgNet}% | thinSlices=${avgThin}/24 | losers=${negPct}%`);
}

console.log('\n=== 6. PRE-SQUEEZE EX-ANTE FEATURES (sp>25% vs clean <=25%) ===');
const sq = baseTrades.filter((x) => x.maxSpUpPct > 25), cl = baseTrades.filter((x) => x.maxSpUpPct <= 25);
const fStats = (k) => ({ sqMed: r3([...sq.map((x) => x[k]).filter(Number.isFinite)].sort((a, b) => a - b)[sq.length >> 1]), clMed: r3([...cl.map((x) => x[k]).filter(Number.isFinite)].sort((a, b) => a - b)[cl.length >> 1]) });
const preSq = {
  nSqueeze: sq.length, nClean: cl.length,
  basis0Pct: fStats('basis0Pct'), sRet24: fStats('sRet24'), sVolRatio: fStats('sVolRatio'), spToPerpQv: fStats('spToPerpQv'),
  sQv24M: { sqMed: r2(mean(sq.map((x) => x.sQv24)) / 1e6), clMed: r2(mean(cl.map((x) => x.sQv24)) / 1e6) },
};
console.log(' ', JSON.stringify(preSq));

fs.writeFileSync(OUT_JSON, JSON.stringify({ lab: 'phase214_01_30d_deep_crack_autopsy', exitOut, bOut, ivOut, liqOut, twapOut, preSq }, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
