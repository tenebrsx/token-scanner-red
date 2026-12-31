/**
 * phase213_02_spot_perp_dn_329c_1m.mjs — REAL Paired Spot+Perp Delta-Neutral Funding Carry (329c, 1m Exact!)
 *
 * Uses token_scanner_30d_1m_coins/ (exact paired perp1m + spot1m) + token_scanner_30d_enriched/ (fundingArr)
 * to test TRUE delta-neutral funding arbitrage (ZERO directional price gamble!):
 *   - SHORT_PERP + LONG_SPOT when ex-ante prevFund8hEq >= +10bp / +25bp / +50bp (borrow cost=0 baseline & 10%/yr stress!)
 *   - LONG_PERP + SHORT_SPOT when ex-ante prevFund8hEq <= -25bp / -50bp / -100bp (with explicit margin-borrow stress: 0% / 15%/yr / 30%/yr!)
 *   - Evaluates exact 1m basis drift, dynamic funding-flip exit, BOTH 0.10% RT maker & 0.40% RT taker fees per leg,
 *     and R17 exact settlement-cliff protection!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DEN = path.join(C, 'token_scanner_30d_enriched');
const OUT_DIR = path.resolve('research/phase213_r19_exante_squeeze_carry_lab');
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_JSON = path.join(OUT_DIR, 'r19_329c_spot_perp_dn_results.json');
const STD_IVS = [1, 2, 4, 8];

function norm8h(fArr, idx) {
  if (idx <= 0 || idx >= fArr.length) return null;
  const dtH = (fArr[idx][0] - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  if (bestD > 0.35) return null;
  return { ivH, rate: fArr[idx][1], rate8h: fArr[idx][1] * (8 / ivH) };
}

const ARMS = [
  { id: 'DN_NEG25_48H',  perpSide:  1, thr8h: -0.0025, op: 'le', holdH: 48, borrowYr: 0.15 },
  { id: 'DN_NEG50_48H',  perpSide:  1, thr8h: -0.0050, op: 'le', holdH: 48, borrowYr: 0.15 },
  { id: 'DN_NEG100_48H', perpSide:  1, thr8h: -0.0100, op: 'le', holdH: 48, borrowYr: 0.15 },
  { id: 'DN_NEG50_FFLIP',perpSide:  1, thr8h: -0.0050, op: 'le', holdH: 96, borrowYr: 0.15, fFlip: -0.0010 },
  { id: 'DN_POS10_48H',  perpSide: -1, thr8h:  0.0010, op: 'ge', holdH: 48, borrowYr: 0.05 },
  { id: 'DN_POS25_48H',  perpSide: -1, thr8h:  0.0025, op: 'ge', holdH: 48, borrowYr: 0.05 },
  { id: 'DN_POS25_FFLIP',perpSide: -1, thr8h:  0.0025, op: 'ge', holdH: 96, borrowYr: 0.05, fFlip: 0.0005 },
  { id: 'DN_NEG50_B30',  perpSide:  1, thr8h: -0.0050, op: 'le', holdH: 48, borrowYr: 0.30 },
];

const rowsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const syms = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();
let pairedCoins = 0, totalFundingEvents = 0;
const t0 = Date.now();

for (const sym of syms) {
  const enP = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(enP)) continue;
  const raw1 = JSON.parse(fs.readFileSync(path.join(D1M, `${sym}.json`), 'utf8'));
  const rawE = JSON.parse(fs.readFileSync(enP, 'utf8'));
  const pArr = raw1.perp1m || [], sArr = raw1.spot1m || [], fRaw = rawE.fundingArr || [];
  if (pArr.length < 5000 || sArr.length < 5000 || fRaw.length < 10) continue;
  pairedCoins++;

  // Build fast timestamp -> open/close Maps (bounded ~43k bars per coin)
  const pMap = new Map(), sMap = new Map();
  for (let i = 0; i < pArr.length; i++) { const r = pArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) pMap.set(r[0], r); }
  for (let i = 0; i < sArr.length; i++) { const r = sArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) sMap.set(r[0], r); }

  const fMap = new Map();
  for (const e of fRaw) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr)) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  totalFundingEvents += fArr.length;

  const lastCdTs = Object.fromEntries(ARMS.map((a) => [a.id, 0]));
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft, ] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf) continue;
    // Enter strictly 1m AFTER settlement closes (post-cliff R17 safe!)
    const entryTs = ft + M1;
    const pb0 = pMap.get(entryTs), sb0 = sMap.get(entryTs);
    if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1];
    const basis0 = (pe0 - se0) / se0;
    if (Math.abs(basis0) > 0.10) continue; // block broken/mismatched spot pair

    for (const a of ARMS) {
      if (entryTs - lastCdTs[a.id] < 24 * HOUR) continue;
      if (a.op === 'le' ? !(nf.rate8h <= a.thr8h) : !(nf.rate8h >= a.thr8h)) continue;

      let exitTs = entryTs + a.holdH * HOUR;
      let reason = 'TIME';
      let fundPct = 0;
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitTs; j++) {
        const [fjt, fr] = fArr[j];
        const mp = pMap.get(fjt)?.[4] ?? pe0;
        fundPct += (-a.perpSide) * (mp / pe0) * fr * 100;
        if (a.fFlip !== undefined) {
          const nfj = norm8h(fArr, j);
          if (nfj && (a.perpSide === 1 ? nfj.rate8h > a.fFlip : nfj.rate8h < a.fFlip)) {
            exitTs = fjt + M1; reason = 'FUND_FLIP'; break;
          }
        }
      }
      const pb1 = pMap.get(exitTs), sb1 = sMap.get(exitTs);
      if (!pb1 || !sb1) continue;
      lastCdTs[a.id] = entryTs;

      const pe1 = pb1[1], se1 = sb1[1];
      // Exact paired fixed-qty P&L divided by total deployed capital ($1 spot + $1 perp = $2 -> 1.0x unlevered!)
      const pRet = a.perpSide * ((pe1 - pe0) / pe0) * 100;
      const sRet = (-a.perpSide) * ((se1 - se0) / se0) * 100;
      const basisPnl = 0.5 * (pRet + sRet);
      const fundCap = 0.5 * fundPct; // half capital on perp leg, half on spot hedge
      const holdDays = (exitTs - entryTs) / (24 * HOUR);
      const borrowCost = 0.5 * (a.borrowYr / 365) * holdDays * 100;
      // Report BOTH taker (0.40% RT each leg = 0.40% of total cap!) and maker (0.10% RT each leg = 0.10% of total cap!)
      const netTaker40 = basisPnl + fundCap - borrowCost - 0.40;
      const netMaker10 = basisPnl + fundCap - borrowCost - 0.10;
      const netBps20 = basisPnl + fundCap - borrowCost - 0.20;
      rowsByArm[a.id].push({
        sym, t: entryTs, exitTs, reason, ivH: nf.ivH, r8hBps: r2(nf.rate8h * 10000),
        basis0Pct: r3(basis0 * 100), basisPnl: r3(basisPnl), fundCap: r3(fundCap), borrowCost: r3(borrowCost),
        netMaker10: r3(netMaker10), netBps20: r3(netBps20), netTaker40: r3(netTaker40)
      });
    }
  }
}

const out = { lab: 'phase213_r19_329c_spot_perp_dn_1m', pairedCoins, totalFundingEvents, elapsedSec: r2((Date.now() - t0) / 1000), arms: {} };
console.log(`\n=== PHASE 213 / R19: REAL PAIRED SPOT+PERP DELTA-NEUTRAL CARRY (${pairedCoins} coins, 30d 1m exact) ===`);
for (const a of ARMS) {
  const f = rowsByArm[a.id];
  if (!f.length) { console.log(`${a.id.padEnd(18)} | n=0`); out.arms[a.id] = { n: 0 }; continue; }
  const coins = new Set(f.map((x) => x.sym));
  const avg = (k) => r3(mean(f.map((x) => x[k])));
  const wrOf = (k) => r2((f.filter((x) => x[k] > 0).length / f.length) * 100);
  const tOf = (k) => { const v = f.map((x) => x[k]); return v.length >= 2 && std(v) > 0 ? r2(mean(v) / (std(v) / Math.sqrt(v.length))) : null; };
  const s = {
    n: f.length, coins: coins.size, fflipPct: r2((f.filter((x) => x.reason === 'FUND_FLIP').length / f.length) * 100),
    basisPnl: avg('basisPnl'), fundCap: avg('fundCap'), borrowCost: avg('borrowCost'),
    maker10: avg('netMaker10'), wrM10: wrOf('netMaker10'), tM10: tOf('netMaker10'),
    mid20: avg('netBps20'), wrM20: wrOf('netBps20'),
    taker40: avg('netTaker40'), wrT40: wrOf('netTaker40'), tT40: tOf('netTaker40'),
    p10_taker: r3([...f.map((x) => x.netTaker40)].sort((u, v) => u - v)[Math.floor(f.length * 0.1)]),
    p50_taker: r3([...f.map((x) => x.netTaker40)].sort((u, v) => u - v)[Math.floor(f.length * 0.5)]),
  };
  out.arms[a.id] = s;
  console.log(`${a.id.padEnd(18)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) FF=${s.fflipPct}% | basis=${s.basisPnl}% fundCap=${s.fundCap}% bor=${s.borrowCost}% | MKR10=${s.maker10}%(WR ${s.wrM10}%,t=${s.tM10}) MID20=${s.mid20}% TKR40=${s.taker40}%(WR ${s.wrT40}%,t=${s.tT40}) p10=${s.p10_taker}%`);
}
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`Saved ${OUT_JSON} (${out.elapsedSec}s)`);
