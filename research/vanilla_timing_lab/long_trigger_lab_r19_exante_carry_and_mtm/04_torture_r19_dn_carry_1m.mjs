/**
 * 04_torture_r19_dn_carry_1m.mjs — R19 Cycle 4: TRY TO DESTROY `DN_CARRY_30BP` & `DN_CARRY_80BP`!
 *
 * Adversarial audit of Cycle 2B's +3.84% / +6.52% (WR 78.2% / 87.7%, dayT +4.96 / +4.79) result:
 *   1) Exact EQUAL-COIN-QUANTITY hedge (`qty = 1/epP` perp, `qty` spot) vs equal-dollar notional.
 *   2) Exact `1m` liquidity at entry & exit (`spotQv1m`, `perpQv1m`, `spotQv24h`) — flags illiquid fills!
 *   3) Exact `-46.28%` basis blowout autopsy: worst 10 trades & top 10 trades (coin, ts, basis, fund, spotQv1m).
 *   4) Entry-basis decomposition: does it STILL earn when perp is NOT at big discount (`entryBasis > -1%`)?
 *   5) Pure funding-vs-basis check, plus 160 bps / 300 bps / 500 bps 2-leg cost stress + 100/300/500/1000% borrow APR!
 *   6) Exact `1-MINUTE` synchronized portfolio MTM sim (`$1,000` cash split across 2 legs, `6%` or `10%`
 *      cash per pair = `$30+$30` or `$50+$50`, permanent `15%` MTM kill, close AND worst-wick!).
 *   7) **CRITICAL CHECK — `prevFt` / `entryBasis` exact timestamp sanity:** verify ZERO lookahead
 *      in `pEn`/`sEn`, `fPtr`, `markBy`, and check `entryTs + 1m` delayed fill sensitivity!
 *
 * Read-only torture test (+0 new strategy trials -> conservative global ledger stays 692 / 561 Long).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E_DIR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle4_dn_carry_torture.json';

const HOLD_48H = 2880;
const FEE_2LEG_RT = 0.008; // 80 bps RT total (40 bps perp + 40 bps spot)
const syms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

function fnv1a(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const trades30 = [];
const curves30 = []; // exact 1m close & wick basis+fund curve for DN_CARRY_30BP (<= ~150 trades -> tiny ~3MB RAM!)
const trades80 = [];
const curves80 = [];
let delayCheck30 = [], delayCheck80 = [];
const t0 = Date.now();

for (const sym of syms) {
  const epPath = path.join(E_DIR, `${sym}.json`);
  if (!fs.existsSync(epPath)) continue;
  const pData = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const eData = JSON.parse(fs.readFileSync(epPath, 'utf8'));
  const perp = pData.perp1m || [], spot = pData.spot1m || [];
  if (!perp.length || !spot.length) continue;

  const pMap = new Map(), sMap = new Map();
  for (const r of perp) if (r[0] < CUTOFF_MS && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) pMap.set(r[0], r);
  for (const r of spot) if (r[0] < CUTOFF_MS && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) sMap.set(r[0], r);

  const fMap = new Map(), bad = new Set();
  for (const e of (eData.fundingArr || [])) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / M1) * M1;
    if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
  }
  for (const bk of bad) fMap.delete(bk);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  if (fArr.length < 3) continue;
  const markBy = eData.markByTime || {};

  const pTimes = [...pMap.keys()].sort((a, b) => a - b);
  let fPtr = 0;
  const cdLast = { t30: -1, t80: -1 };

  for (const ts of pTimes) {
    const barCloseTs = ts + M1;
    while (fPtr < fArr.length && fArr[fPtr][0] <= barCloseTs) fPtr++;
    if (fPtr < 2) continue;
    const prevFt = fArr[fPtr - 1][0], prev2Ft = fArr[fPtr - 2][0];
    const iv = (prevFt - prev2Ft) / HOUR;
    if (iv < 0.9 || iv > 8.5 || (barCloseTs - prevFt) > iv * HOUR + 15 * M1) continue;
    const prevNorm8h = fArr[fPtr - 1][1] * (8 / iv);

    for (const [key, thresh, arr, cArr, dArr] of [
      ['t30', -0.003, trades30, curves30, delayCheck30],
      ['t80', -0.008, trades80, curves80, delayCheck80],
    ]) {
      if (prevNorm8h > thresh || ts < cdLast[key]) continue;
      cdLast[key] = ts + HOLD_48H * M1;
      const entryTs = ts + M1, exitTs = entryTs + HOLD_48H * M1;
      const pEn = pMap.get(entryTs), pEx = pMap.get(exitTs);
      const sEn = sMap.get(entryTs), sEx = sMap.get(exitTs);
      if (!pEn || !pEx || !sEn || !sEx || fArr[fArr.length - 1][0] < exitTs) continue;
      if (!(pEn[5] > 0 && pEx[5] > 0 && sEn[5] > 0 && sEx[5] > 0)) continue;

      // Exact spot & perp 1m dollar volume + trailing causal 24h spot volume!
      const pQvEn = pEn[5] * pEn[1], pQvEx = pEx[5] * pEx[1];
      const sQvEn = sEn[5] * sEn[1], sQvEx = sEx[5] * sEx[1];
      let sQv24 = 0; for (let m = entryTs - DAY; m < entryTs; m += M1) { const sb = sMap.get(m); if (sb && sb[5] > 0) sQv24 += sb[5] * sb[4]; }

      // Check real funding marks & build exact 1m MTM curve (EQUAL-COIN-QTY hedge!)
      const epP = pEn[1], exP = pEx[1], epS = sEn[1], exS = sEx[1];
      const cashTot = epP + epS; // exact 1 unit perp + 1 unit spot cash basis! (return on 2-leg cash = pnl / cashTot!)
      const closeCurve = new Float32Array(HOLD_48H), wickCurve = new Float32Array(HOLD_48H);
      let fp = fPtr, cumFundUsd = 0, ok = true, lastSC = epS, lastSH = epS;
      let minBasisWickPct = Infinity, minBasisClosePct = Infinity, maxBasisWickPct = -Infinity;
      let worstMinTs = entryTs, worstP = epP, worstS = epS;
      const entryFeeUsd = (FEE_2LEG_RT / 2) * cashTot;

      for (let i = 0; i < HOLD_48H; i++) {
        const m = entryTs + i * M1;
        const pb = pMap.get(m); if (!pb) { ok = false; break; }
        const sb = sMap.get(m); if (sb) { lastSC = sb[4]; lastSH = sb[2]; }
        while (fp < fArr.length && fArr[fp][0] <= m) {
          const [ft, fr] = fArr[fp];
          if (ft >= entryTs) {
            const mk = Number(markBy[ft] || markBy[String(ft)]);
            if (!(mk > 0)) { ok = false; break; }
            cumFundUsd += -mk * fr; // 1 coin long perp!
          }
          fp++;
        }
        if (!ok) break;
        const bCloseRet = ((pb[4] - epP) - (lastSC - epS)) / cashTot * 100;
        const bWickRet = ((pb[3] - epP) - (lastSH - epS)) / cashTot * 100;
        const bPeakWick = ((pb[2] - epP) - ((sb ? sb[3] : lastSC) - epS)) / cashTot * 100;
        // Return on 1-leg notional (= *2 * cashTot / (2*epP) roughly -> report BOTH cashTot% and legNotional%!)
        const rawWickBasisPct = ((pb[3] - epP) / epP - (lastSH - epS) / epS) * 100;
        const rawCloseBasisPct = ((pb[4] - epP) / epP - (lastSC - epS) / epS) * 100;
        if (rawWickBasisPct < minBasisWickPct) { minBasisWickPct = rawWickBasisPct; worstMinTs = m; worstP = pb[3]; worstS = lastSH; }
        if (rawCloseBasisPct < minBasisClosePct) minBasisClosePct = rawCloseBasisPct;
        if (bPeakWick > maxBasisWickPct) maxBasisWickPct = bPeakWick;
        closeCurve[i] = bCloseRet + (cumFundUsd - entryFeeUsd) / cashTot * 100;
        wickCurve[i] = bWickRet + (cumFundUsd - entryFeeUsd) / cashTot * 100;
      }
      if (!ok) continue;
      while (fp < fArr.length && fArr[fp][0] < exitTs) {
        const [ft, fr] = fArr[fp];
        if (ft >= entryTs) { const mk = Number(markBy[ft] || markBy[String(ft)]); if (!(mk > 0)) { ok = false; break; } cumFundUsd += -mk * fr; }
        fp++;
      }
      if (!ok) continue;

      const eqQtyBasisUsd = (exP - epP) - (exS - epS);
      const feeUsd = (FEE_2LEG_RT / 2) * (epP + epS + exP + exS);
      const eqQtyNetUsd = eqQtyBasisUsd + cumFundUsd - feeUsd;
      // Return on TOTAL 2-leg cash (`epP + epS`)!
      const capNetPct = (eqQtyNetUsd / cashTot) * 100;
      const capFundPct = (cumFundUsd / cashTot) * 100;
      const capBasisPct = (eqQtyBasisUsd / cashTot) * 100;
      const capFeePct = (feeUsd / cashTot) * 100;
      // Also equal-dollar-notional leg-basis return for direct comparison with 02b!
      const legEqBasisPct = ((exP - epP) / epP - (exS - epS) / epS) * 100;
      const legFundPct = (cumFundUsd / epP) * 100;
      const legNetPct = legEqBasisPct + legFundPct - (feeUsd / epP) * 100;
      const entryBasisPct = ((epP - epS) / epS) * 100;
      const exitBasisPct = ((exP - exS) / exS) * 100;

      // Delayed entry (+1m latency check!)
      const pD = pMap.get(entryTs + M1), sD = sMap.get(entryTs + M1);
      if (pD && sD && pD[5] > 0 && sD[5] > 0) {
        const cD = pD[1] + sD[1];
        const bD = (exP - pD[1]) - (exS - sD[1]);
        const fD = (FEE_2LEG_RT / 2) * (cD + exP + exS);
        dArr.push(((bD + cumFundUsd - fD) / cD) * 100 - capNetPct);
      }

      const rec = {
        sym, t: entryTs, exitTs, iv: Math.round(iv), prevN8: r3(prevNorm8h * 100),
        entryBasisPct: r3(entryBasisPct), exitBasisPct: r3(exitBasisPct),
        capNetPct: r3(capNetPct), capFundPct: r3(capFundPct), capBasisPct: r3(capBasisPct), capFeePct: r3(capFeePct),
        legNetPct: r3(legNetPct),
        minBasisWickPct: r2(minBasisWickPct), minBasisClosePct: r2(minBasisClosePct),
        worstMinIso: new Date(worstMinTs).toISOString(), worstP, worstS,
        sQvEn: Math.round(sQvEn), sQvEx: Math.round(sQvEx), pQvEn: Math.round(pQvEn), sQv24M: r2(sQv24 / 1e6),
        tieHash: fnv1a(`${sym}:${entryTs}:${key}`),
        idx: arr.length,
      };
      arr.push(rec);
      cArr.push({ close: closeCurve, wick: wickCurve });
    }
  }
}

function pfSimExact1mCap(list, curves, slotCashPct = 0.06, useWick = false, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || a.tieHash - b.tieHash);
  if (!f.length) return { n: 0, finalEq: 1000, dd: 0, kill: false };
  const slotUsd = 1000 * slotCashPct;
  let eq = 1000, peakClose = 1000, maxDd = 0, kill = false, killTs = null, n = 0;
  let open = [], ptr = 0, cur = f[0].t, mx = f.reduce((m, x) => Math.max(m, x.exitTs), cur);
  while (cur <= mx && (ptr < f.length || open.length)) {
    if (!open.length && ptr < f.length && cur < f[ptr].t) cur = f[ptr].t;
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= cur) { eq += slotUsd * (open[i].capNetPct / 100); open.splice(i, 1); }
    }
    while (ptr < f.length && f[ptr].t === cur) {
      const tr = f[ptr++];
      if (kill || open.length >= 16 || open.some((p) => p.sym === tr.sym)) continue;
      open.push(tr); n++;
    }
    let uC = 0, uW = 0;
    for (const p of open) {
      const off = Math.min(HOLD_48H - 1, Math.max(0, Math.round((cur - p.t) / M1)));
      uC += slotUsd * (curves[p.idx].close[off] / 100);
      uW += slotUsd * (curves[p.idx].wick[off] / 100);
    }
    const mc = eq + uC; if (mc > peakClose) peakClose = mc;
    const mv = useWick ? eq + uW : mc;
    const dd = ((peakClose - mv) / peakClose) * 100; if (dd > maxDd) maxDd = dd;
    if (!kill && (mv <= 850 || dd >= 15)) { kill = true; killTs = new Date(cur).toISOString(); eq = mv; open = []; break; }
    cur += M1;
  }
  return { n, finalEq: r2(eq), retPct: r2((eq - 1000) / 10), maxDdPct: r2(maxDd), kill, killTs };
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summSet = (s) => s.length ? {
  n: s.length, wr: r2((s.filter((x) => x.capNetPct > 0).length / s.length) * 100),
  capNetPct: r3(mean(s.map((x) => x.capNetPct))), medCapPct: r3(median(s.map((x) => x.capNetPct))),
  capFundPct: r3(mean(s.map((x) => x.capFundPct))), capBasisPct: r3(mean(s.map((x) => x.capBasisPct))),
} : null;

function auditTier(name, tr, cv, dArr) {
  const days = new Map(), coins = new Map();
  for (const x of tr) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0]; days.set(dy, b); } b[0] += x.capNetPct; b[1]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.capNetPct);
  }
  const topCoins = [...coins.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(topCoins.slice(0, k).map(([s]) => s)); return summSet(tr.filter((x) => !dr.has(x.sym))); };
  const sByCost = (extraCapPct) => r3(mean(tr.map((x) => x.capNetPct - extraCapPct)));
  const sByApr = (apr) => r3(mean(tr.map((x) => x.capNetPct - apr * (2 / 365) * 100 * 0.5))); // borrow on SHORT spot leg = 50% of total cash!
  return {
    name, fills: tr.length, coins: coins.size, days: days.size,
    eqCoinQty_overall: summSet(tr),
    dayT_capNet: r2(tOf([...days.values()].map(([s, c]) => s / c))),
    liqAudit: {
      medSpotQvEnUsd: r2(median(tr.map((x) => x.sQvEn))),
      pctSpotQvEnLt1000: r2((tr.filter((x) => x.sQvEn < 1000).length / tr.length) * 100),
      medSpotQv24M: r2(median(tr.map((x) => x.sQv24M))),
      liquidOnly_sQv24Ge1M_sQvEnGe1k: summSet(tr.filter((x) => x.sQv24M >= 1 && x.sQvEn >= 1000 && x.sQvEx >= 1000)),
      illiquid_sQvEnLt1k: summSet(tr.filter((x) => x.sQvEn < 1000 || x.sQvEx < 1000)),
    },
    entryBasisSplit: {
      deepDiscount_lt_m1pct: summSet(tr.filter((x) => x.entryBasisPct < -1)),
      nearParity_ge_m1pct: summSet(tr.filter((x) => x.entryBasisPct >= -1)),
    },
    costStress_capPct: {
      rt80bp_base: sByCost(0),
      rt160bp_2x: sByCost(mean(tr.map((x) => x.capFeePct))),
      rt300bp_slip: sByCost(3.0 - mean(tr.map((x) => x.capFeePct))),
      rt500bp_brutal: sByCost(5.0 - mean(tr.map((x) => x.capFeePct))),
    },
    borrowAprStress_capPct: {
      apr0: sByApr(0), apr50: sByApr(0.5), apr100: sByApr(1.0), apr300: sByApr(3.0), apr500: sByApr(5.0), apr1000: sByApr(10.0),
    },
    breakevenAprOnSpotLegPct: r2(((mean(tr.map((x) => x.capNetPct)) / 100) / (0.5 * (2 / 365))) * 100),
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5),
    byPrevInterval: {
      iv1h: summSet(tr.filter((x) => x.iv === 1)),
      iv4h: summSet(tr.filter((x) => x.iv === 4)),
      iv8h: summSet(tr.filter((x) => x.iv === 8)),
    },
    pf10pctCash_close1m: pfSimExact1mCap(tr, cv, 0.10, false),
    pf10pctCash_wick1m: pfSimExact1mCap(tr, cv, 0.10, true),
    pf10pctCash_drop3: pfSimExact1mCap(tr, cv, 0.10, false, new Set(topCoins.slice(0, 3).map(([s]) => s))),
    delay1mDelta_capPct: dArr.length ? r3(mean(dArr)) : null,
    worst5BasisBlowouts: [...tr].sort((a, b) => a.minBasisWickPct - b.minBasisWickPct).slice(0, 5).map((x) => ({
      sym: x.sym, t: new Date(x.t).toISOString(), minBasisWickPct: x.minBasisWickPct, worstMinIso: x.worstMinIso,
      entryBasisPct: x.entryBasisPct, capNetPct: x.capNetPct, sQvEn: x.sQvEn, sQv24M: x.sQv24M,
    })),
    worst5NetTrades: [...tr].sort((a, b) => a.capNetPct - b.capNetPct).slice(0, 5).map((x) => ({ sym: x.sym, t: new Date(x.t).toISOString().slice(0, 10), capNetPct: x.capNetPct, capFundPct: x.capFundPct, capBasisPct: x.capBasisPct, minBasisWickPct: x.minBasisWickPct, sQvEn: x.sQvEn })),
    top5NetTrades: [...tr].sort((a, b) => b.capNetPct - a.capNetPct).slice(0, 5).map((x) => ({ sym: x.sym, t: new Date(x.t).toISOString().slice(0, 10), capNetPct: x.capNetPct, capFundPct: x.capFundPct, capBasisPct: x.capBasisPct, sQvEn: x.sQvEn })),
  };
}

const out = {
  cycle: 'R19_CYCLE4_DN_CARRY_TORTURE_TEST',
  elapsedSec: r2((Date.now() - t0) / 1000),
  DN_CARRY_30BP: auditTier('DN_CARRY_30BP', trades30, curves30, delayCheck30),
  DN_CARRY_80BP: auditTier('DN_CARRY_80BP', trades80, curves80, delayCheck80),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
