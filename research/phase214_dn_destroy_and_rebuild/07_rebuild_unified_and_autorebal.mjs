/**
 * phase214_07_rebuild_unified_and_autorebal.mjs — THE REBUILD: Kill-Proof Risk Management on 6Y Real Spot+Perp 1h!
 *
 * After phase214_06 proved naive 2.0x two-wallet margin BLOWS UP ($3,587, DD 69%) from spot-side short squeezes
 * (26 liq10, 7 liq15: TNSR +312%, ENSO +226%, RARE +222%, TRB +167%, RE +151%, MAGIC +131%), we test 3 REAL fixes
 * with ZERO magical hindsight (ALL exits execute at NEXT 1h OPEN + 1.5% emergency gap slip!):
 *   FIX-A: SPOT_CAP (+35% / +50%): unwind BOTH legs immediately at next 1h open if spot rallies >= +35% / +50%!
 *          (Works on basic Binance Classic two-wallet margin — stops spot leg well before +81.8% liquidation!)
 *   FIX-B: AUTO-REBALANCE + UNIFIED PORTFOLIO MARGIN (single shared pool; only basis blowouts hurt equity!)
 *   FIX-C: NEG50_B1_FF10 + POS30_FF05_96H (Two-Sided All-Weather) with FIX-A, across:
 *          - B100/F40 (100% APR, 0.40% RT)
 *          - B100/F100 (100% APR, 1.00% RT w/ live spot spreads!)
 *          - B200/F100 (200% APR, 1.00% RT!)
 *          - B365/F100 (365% APR, 1.00% RT!)
 *          - B365/F150 (365% APR, 1.50% RT nuclear!)
 *   Also reports EX-TOP-10-COINS, 2021-23 vs 2024-26, yr-by-yr $, and 1-hour gap-liquidation audit (did ANY coin
 *   gap past +81.8% inside a SINGLE 1h candle before FIX-A could fire?!)!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding');
const P1D_DIR = path.join(C, 'mega_7y/1d');
const DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
const CACHE = path.join(DIR, 'event_cache');
const OUT_JSON = path.join(DIR, 'r20_07_rebuilt_champion.json');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const STD_IVS = [1, 2, 4, 8];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

const bySym = new Map();
for (const f of fs.readdirSync(CACHE)) {
  if (!f.endsWith('.json')) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'));
  if (!raw.spot?.length || !raw.perp?.length) continue;
  let cur = bySym.get(raw.sym);
  if (!cur) { cur = { isMargin: raw.isMargin, spot: new Map(), perp: new Map() }; bySym.set(raw.sym, cur); }
  for (const r of raw.spot) if (r[1] > 0 && r[4] > 0) cur.spot.set(r[0], r);
  for (const r of raw.perp) if (r[1] > 0 && r[4] > 0) cur.perp.set(r[0], r);
}
const norm8h = (arr, idx) => {
  if (idx <= 0 || idx >= arr.length) return null;
  const dtH = (arr[idx][0] - arr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bd = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
  return bd <= 0.35 ? { ivH, rate8h: arr[idx][1] * (8 / ivH) } : null;
};

// Build reusable trade generator supporting spot-cap / unified / two-sided!
function genTrades({ side, thr, maxH, fFlip, maxBasis0 = null, minBasis0 = null, reqMg = true, spotCapPct = null, basisSlPct = null, emergencySlip = 1.5, mult = 2.0, gapLiqThr = 0.818, maxSlot = 10, reqMaxSpotUpLiq = true }) {
  const trades = [];
  let singleBarGapLiqs = 0;
  const gapDetails = [];

  for (const [sym, data] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (reqMg && !data.isMargin) continue;
    const fp = path.join(FUND_DIR, `${sym}.json`), dp = path.join(P1D_DIR, `${sym}.json`);
    if (!fs.existsSync(fp) || !fs.existsSync(dp)) continue;
    const rawF = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const rawD = JSON.parse(fs.readFileSync(dp, 'utf8'));
    const qvByD = new Map(); for (const r of rawD) qvByD.set(Math.floor(Number(r[0]) / DAY) * DAY, Number(r[7] ?? r[5] * r[4]));
    const fMap = new Map();
    for (const e of rawF) {
      const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
      if (rt > Date.UTC(2021, 0, 1) && rt < Date.UTC(2026, 11, 1) && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
    }
    const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

    let lastCd = 0;
    for (let fi = 1; fi < fArr.length - 1; fi++) {
      const [ft] = fArr[fi];
      const nf = norm8h(fArr, fi);
      if (!nf || (side === 1 ? nf.rate8h > thr : nf.rate8h < thr)) continue;
      if ((qvByD.get(Math.floor(ft / DAY) * DAY - DAY) || 0) < 5_000_000) continue;
      const eh = Math.floor(ft / HOUR) * HOUR + HOUR;
      if (eh - lastCd < 24 * HOUR) continue;
      const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh);
      if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1];
      const basis0 = (pe0 - se0) / se0;
      if (Math.abs(basis0) > 0.20) continue;
      if (maxBasis0 !== null && basis0 > maxBasis0) continue;
      if (minBasis0 !== null && basis0 < minBasis0) continue;

      let exitH = eh + maxH * HOUR, reason = 'TIME';
      const evs = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitH; j++) {
        const [fjt, fr] = fArr[j];
        if (fjt > eh) evs.push([fjt, fr]);
        const nfj = norm8h(fArr, j);
        if (fFlip !== null && nfj && fjt > eh && (side === 1 ? nfj.rate8h > fFlip : nfj.rate8h < fFlip)) {
          exitH = Math.floor(fjt / HOUR) * HOUR + HOUR; reason = 'FUND_FLIP'; break;
        }
      }

      // Check 1h risk guard STRICTLY bar-by-bar!
      // If high/low breaches spotCapPct OR basisSlPct inside hour t, check if SAME bar gapped past liquidation!
      // Otherwise exit at t + 1h OPEN (next bar open) + emergencySlip!
      let gappedLiq = false, maxAdvLeg = 0;
      if (spotCapPct !== null || basisSlPct !== null) {
        for (let t = eh; t < exitH; t += HOUR) {
          const pb = data.perp.get(t), sb = data.spot.get(t);
          if (!pb || !sb) continue;
          const advLeg = side === 1 ? (sb[2] - se0) / se0 : (pb[2] - pe0) / pe0;
          if (advLeg > maxAdvLeg) maxAdvLeg = advLeg;
          const closeB = (side * ((pb[4] - pe0) - (sb[4] - se0))) / (pe0 + se0);
          if (reqMaxSpotUpLiq && advLeg >= gapLiqThr) {
            // SINGLE-BAR GAP LIQUIDATION (spot/perp wicked past liquidation BEFORE the 1h close check!)
            gappedLiq = true; singleBarGapLiqs++;
            gapDetails.push({ sym, t: new Date(t).toISOString(), advPct: r2(advLeg * 100), closeB: r2(closeB * 100) });
            exitH = t + HOUR; reason = 'GAP_LIQ'; break;
          }
          if (spotCapPct !== null && advLeg >= spotCapPct) { exitH = t + HOUR; reason = 'SPOT_CAP'; break; }
          if (basisSlPct !== null && closeB <= basisSlPct) { exitH = t + HOUR; reason = 'BASIS_SL'; break; }
        }
      } else if (reqMaxSpotUpLiq) {
        for (let t = eh; t < exitH; t += HOUR) {
          const pb = data.perp.get(t), sb = data.spot.get(t);
          if (!pb || !sb) continue;
          const advLeg = side === 1 ? (sb[2] - se0) / se0 : (pb[2] - pe0) / pe0;
          if (advLeg >= gapLiqThr) { gappedLiq = true; singleBarGapLiqs++; gapDetails.push({ sym, t: new Date(t).toISOString(), advPct: r2(advLeg * 100) }); break; }
        }
      }

      const pb1 = data.perp.get(exitH), sb1 = data.spot.get(exitH);
      if (!pb1 || !sb1) continue;
      lastCd = eh;

      const pe1 = pb1[1], se1 = sb1[1];
      const basisEq = (side * ((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const fundEq = evs.reduce((s, [fjt, fr]) => fjt < exitH ? s + (-side) * ((data.perp.get(Math.floor(fjt / HOUR) * HOUR)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
      const holdD = (exitH - eh) / DAY;
      const borCoef = side === 1 ? (se0 / (pe0 + se0)) * holdD * 100 / 365 : 0;
      const slipExtra = (reason === 'SPOT_CAP' || reason === 'BASIS_SL') ? emergencySlip : 0;
      let sQv24 = 0; for (let k = 1; k <= 24; k++) sQv24 += (data.spot.get(eh - k * HOUR)?.[5] || 0);
      trades.push({ sym, side, t: eh, exitH, yr: new Date(eh).getUTCFullYear(), reason, gappedLiq, basisEq: r3(basisEq), fundEq: r3(fundEq), gross: r3(basisEq + fundEq), borCoef, slipExtra, sQv24: Math.round(sQv24), holdD: r2(holdD) });
    }
  }
  return { trades, singleBarGapLiqs, gapDetails };
}

function runPf(trades, { mult = 2.0, fee = 0.40, apr = 1.00, gapPenPct = 50, maxSlot = 10, dropSet = new Set(), label = '' }) {
  const ord = trades.filter((x) => !dropSet.has(x.sym)).sort((a, b) => a.t - b.t || b.sQv24 - a.sQv24 || a.sym.localeCompare(b.sym));
  let eq = 10000, peak = 10000, dd = 0, took = 0, gaps = 0;
  const open = [], yrEq = {}, mMap = new Map(), coinSum = new Map(), rsn = {};
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitH - b.exitH);
    while (open.length && open[0].exitH <= lim) {
      const c = open.shift();
      const rawRet = c.gross - c.borCoef * apr - fee - c.slipExtra;
      const eqRet = c.gappedLiq ? -gapPenPct : rawRet / mult;
      if (c.gappedLiq) gaps++;
      rsn[c.reason] = (rsn[c.reason] || 0) + 1;
      const pnl = eq * (1 / maxSlot) * (eqRet / 100);
      eq += pnl;
      coinSum.set(c.sym, (coinSum.get(c.sym) || 0) + eqRet);
      const ym = new Date(c.exitH).toISOString().slice(0, 7);
      mMap.set(ym, (mMap.get(ym) || 0) + eqRet * (1 / maxSlot));
      const yr = new Date(c.exitH).getUTCFullYear();
      yrEq[yr] = (yrEq[yr] || 0) + pnl;
      if (eq > peak) peak = eq;
      dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) { closeTo(tr.t); if (open.length >= maxSlot || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; }
  closeTo(Infinity);
  const mArr = [];
  for (let y = 2021; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 11) break; mArr.push(mMap.get(`${y}-${String(m).padStart(2, '0')}`) || 0); }
  const srm = std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
  const cagr = r2((Math.pow(Math.max(1, eq) / 10000, 1 / 5.91) - 1) * 100);
  const top10 = [...coinSum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s);
  const yrStr = Object.fromEntries(Object.entries(yrEq).map(([k, v]) => [k, r2(v)]));
  return { label, n: took, gaps, eq: r2(eq), cagr, dd: r2(dd), srm, posM: mArr.filter((z) => z > 0).length, rsn, yrEq: yrStr, top10 };
}

console.log('=== PHASE 214 / REBUILT 6Y REAL SPOT+PERP 1h CHAMPION (1h GAP-AWARE, $10k START, 5.91Y) ===');

// Build configs
const gCap35_20 = genTrades({ side: 1, thr: -0.0050, maxH: 96, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: 0.35, basisSlPct: -0.15, mult: 2.0, gapLiqThr: 0.818, emergencySlip: 1.5 });
const gCap35_20_168 = genTrades({ side: 1, thr: -0.0050, maxH: 168, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: 0.35, basisSlPct: -0.15, mult: 2.0, gapLiqThr: 0.818, emergencySlip: 1.5 });
const gCap50_25 = genTrades({ side: 1, thr: -0.0050, maxH: 96, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: 0.50, basisSlPct: -0.15, mult: 2.5, gapLiqThr: 1.273, emergencySlip: 1.5 });
const gN100_Cap35 = genTrades({ side: 1, thr: -0.0100, maxH: 168, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: 0.35, basisSlPct: -0.15, mult: 2.0, gapLiqThr: 0.818, emergencySlip: 1.5 });
const gPos30 = genTrades({ side: -1, thr: 0.0030, maxH: 96, fFlip: 0.0005, reqMg: false, spotCapPct: 0.35, basisSlPct: -0.15, mult: 2.0, gapLiqThr: 0.818, emergencySlip: 1.5 });
// Unified portfolio-margin (no spot-side standalone liq; ONLY basisSl -15%!)
const gUnif = genTrades({ side: 1, thr: -0.0050, maxH: 96, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: null, basisSlPct: -0.15, mult: 1.5, reqMaxSpotUpLiq: false, emergencySlip: 2.0 });
const gUnif2 = genTrades({ side: 1, thr: -0.0050, maxH: 168, fFlip: -0.0010, maxBasis0: -0.010, spotCapPct: null, basisSlPct: -0.15, mult: 1.5, reqMaxSpotUpLiq: false, emergencySlip: 2.0 });

// Also check ALL-YEAR NEG50 (no B1 filter) with Cap35 for comparison!
const gAllCap35 = genTrades({ side: 1, thr: -0.0050, maxH: 96, fFlip: -0.0010, spotCapPct: 0.35, basisSlPct: -0.15, mult: 2.0, gapLiqThr: 0.818, emergencySlip: 1.5 });

const tests = [
  ['ALL_NEG50_CAP35 (2x,B100,F40)', gAllCap35.trades, { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['N50_B1_CAP35_96 (2x,B100,F40)', gCap35_20.trades, { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['N50_B1_CAP35_96 (2x,B100,F100)',gCap35_20.trades, { mult: 2.0, fee: 1.0, apr: 1.0 }],
  ['N50_B1_CAP35_96 (2x,B200,F100)',gCap35_20.trades, { mult: 2.0, fee: 1.0, apr: 2.0 }],
  ['N50_B1_CAP35_96 (2x,B365,F100)',gCap35_20.trades, { mult: 2.0, fee: 1.0, apr: 3.65 }],
  ['N50_B1_CAP35_96 (2x,B365,F150)',gCap35_20.trades, { mult: 2.0, fee: 1.5, apr: 3.65 }],
  ['N50_B1_CAP35_168(2x,B100,F40)', gCap35_20_168.trades, { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['N50_B1_CAP35_168(2x,B200,F100)',gCap35_20_168.trades, { mult: 2.0, fee: 1.0, apr: 2.0 }],
  ['N50_B1_CAP50_96 (2.5x,B100,F40)',gCap50_25.trades, { mult: 2.5, fee: 0.4, apr: 1.0 }],
  ['N50_B1_CAP50_96 (2.5x,B200,F100)',gCap50_25.trades, { mult: 2.5, fee: 1.0, apr: 2.0 }],
  ['N100_B1_CAP35_168(2x,B100,F40)',gN100_Cap35.trades, { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['N100_B1_CAP35_168(2x,B200,F100)',gN100_Cap35.trades, { mult: 2.0, fee: 1.0, apr: 2.0 }],
  ['N100_B1_CAP35_168(2x,B365,F150)',gN100_Cap35.trades, { mult: 2.0, fee: 1.5, apr: 3.65 }],
  ['UNIF_N50B1_96 (1.5x,B100,F40)', gUnif.trades, { mult: 1.5, fee: 0.4, apr: 1.0 }],
  ['UNIF_N50B1_96 (1.5x,B365,F100)',gUnif.trades, { mult: 1.5, fee: 1.0, apr: 3.65 }],
  ['UNIF_N50B1_168(1.5x,B100,F100)',gUnif2.trades, { mult: 1.5, fee: 1.0, apr: 1.0 }],
  ['TWO_N50B1+P30 (2x,B100,F40)',   [...gCap35_20.trades, ...gPos30.trades], { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['TWO_N50B1+P30 (2x,B100,F100)',  [...gCap35_20.trades, ...gPos30.trades], { mult: 2.0, fee: 1.0, apr: 1.0 }],
  ['TWO_N50B1+P30 (2x,B200,F100)',  [...gCap35_20.trades, ...gPos30.trades], { mult: 2.0, fee: 1.0, apr: 2.0 }],
  ['TWO_N50B1+P30 (2x,B365,F150)',  [...gCap35_20.trades, ...gPos30.trades], { mult: 2.0, fee: 1.5, apr: 3.65 }],
  ['TWO_168+P30   (2x,B100,F40)',   [...gCap35_20_168.trades, ...gPos30.trades], { mult: 2.0, fee: 0.4, apr: 1.0 }],
  ['TWO_168+P30   (2x,B200,F100)',  [...gCap35_20_168.trades, ...gPos30.trades], { mult: 2.0, fee: 1.0, apr: 2.0 }],
];

const out = {};
for (const [label, trs, opts] of tests) {
  const res = runPf(trs, { ...opts, label });
  const ex10 = runPf(trs, { ...opts, dropSet: new Set(res.top10) });
  out[label] = { ...res, ex10Eq: ex10.eq, ex10Cagr: ex10.cagr, ex10Dd: ex10.dd, ex10Srm: ex10.srm };
  console.log(`${label.padEnd(32)} | n=${String(res.n).padStart(4)} gap=${res.gaps} | $${String(res.eq).padStart(8)} (CAGR ${String(res.cagr).padStart(5)}%, DD ${String(res.dd).padStart(5)}%, SRm ${String(res.srm).padStart(4)}, ${res.posM}/71m) | EX10=$${ex10.eq} | ${JSON.stringify(res.rsn)}`);
}

// Print yearly $ for TWO_168+P30 (B100/F40 & B200/F100) and N50_B1_CAP35_96 (B100/F100)
console.log('\nYEARLY $ P&L:');
for (const k of ['N50_B1_CAP35_96 (2x,B100,F40)', 'N50_B1_CAP35_96 (2x,B100,F100)', 'TWO_N50B1+P30 (2x,B100,F100)', 'TWO_168+P30   (2x,B200,F100)', 'UNIF_N50B1_168(1.5x,B100,F100)']) {
  console.log(`  ${k}: ${JSON.stringify(out[k].yrEq)}`);
}
console.log('\nSINGLE-BAR GAP LIQUIDATIONS (2x, Cap35):', JSON.stringify(gCap35_20.gapDetails));
console.log('SINGLE-BAR GAP LIQUIDATIONS (2.5x, Cap50):', JSON.stringify(gCap50_25.gapDetails));
fs.writeFileSync(OUT_JSON, JSON.stringify({ lab: 'phase214_07_rebuilt_champion', gapCap35: gCap35_20.gapDetails, gapCap50: gCap50_25.gapDetails, out }, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
