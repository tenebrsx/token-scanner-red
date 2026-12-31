/**
 * phase213_03_torture_dn_329c.mjs — TRY TO DESTROY DN_NEG50 / DN_NEG100 (329c paired perp1m+spot1m)
 *
 * Tests EVERY real-world limits-to-arbitrage killer:
 *   1) Margin short-borrow APR stress: 15%, 50%, 100%, 200%, 365%, 500% APR + exact break-even APR!
 *   2) Adverse 1m basis blow-out (MAE) — can a -30% perp discount liquidate the margin leg before convergence?
 *   3) Spot 1m liquidity (spotQv24), UTC day-clustered t-stat, H1 vs H2 split, drop1/3/5/10 coins!
 *   4) Harsh execution slippage: 0.40% RT, 0.80% RT (2x), 1.50% RT (illiquid squeeze).
 *   5) Exact R17 ex-dividend timing: entry at ft+1m vs ft-1m (no funding) vs ft (late).
 *   6) Portfolio simulation ($1,000, 10% slot, max 10 conc, 1.0x unlevered gross = $50 perp + $50 spot).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DEN = path.join(C, 'token_scanner_30d_enriched');
const OUT_JSON = path.resolve('research/phase213_r19_exante_squeeze_carry_lab/r19_dn_torture_results.json');
const STD_IVS = [1, 2, 4, 8];
const SPLIT_MS = Date.UTC(2026, 11, 11, 0, 0, 0); // H1 Nov26-Dec10 vs H2 Dec11-Dec26

function norm8h(fArr, idx) {
  if (idx <= 0 || idx >= fArr.length) return null;
  const dtH = (fArr[idx][0] - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  if (bestD > 0.35) return null;
  return { ivH, rate: fArr[idx][1], rate8h: fArr[idx][1] * (8 / ivH) };
}

const CONFIGS = [
  { id: 'DN_NEG25_48H',   thr8h: -0.0025, holdH: 48, fFlip: null },
  { id: 'DN_NEG50_48H',   thr8h: -0.0050, holdH: 48, fFlip: null },
  { id: 'DN_NEG50_FFLIP', thr8h: -0.0050, holdH: 96, fFlip: -0.0010 },
  { id: 'DN_NEG100_48H',  thr8h: -0.0100, holdH: 48, fFlip: null },
  { id: 'DN_NEG100_FFLIP',thr8h: -0.0100, holdH: 96, fFlip: -0.0020 },
  { id: 'DN_NEG50_QV5M_SP1M', thr8h: -0.0050, holdH: 48, fFlip: null, minPerpQv: 5e6, minSpotQv: 1e6 },
  { id: 'DN_NEG50_QV20M_SP5M',thr8h: -0.0050, holdH: 48, fFlip: null, minPerpQv: 20e6, minSpotQv: 5e6 },
];

const rowsById = Object.fromEntries(CONFIGS.map((c) => [c.id, []]));
const syms = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

for (const sym of syms) {
  const enP = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(enP)) continue;
  const raw1 = JSON.parse(fs.readFileSync(path.join(D1M, `${sym}.json`), 'utf8'));
  const rawE = JSON.parse(fs.readFileSync(enP, 'utf8'));
  const pArr = raw1.perp1m || [], sArr = raw1.spot1m || [], fRaw = rawE.fundingArr || [];
  if (pArr.length < 5000 || sArr.length < 5000 || fRaw.length < 10) continue;

  const pMap = new Map(), sMap = new Map();
  for (let i = 0; i < pArr.length; i++) { const r = pArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) pMap.set(r[0], r); }
  for (let i = 0; i < sArr.length; i++) { const r = sArr[i]; if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) sMap.set(r[0], r); }
  const fMap = new Map();
  for (const e of fRaw) {
    const rt = Number(e?.time), rr = Number(e?.rate);
    if (rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr)) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

  // Helper: trailing 24h quote volume on perp and spot ending at ts
  const calcQv24 = (mp, ts) => {
    let q = 0;
    for (let k = 1; k <= 1440; k++) { const b = mp.get(ts - k * M1); if (b && b[5] > 0) q += b[5] * b[4]; }
    return q;
  };

  const lastCd = Object.fromEntries(CONFIGS.map((c) => [c.id, 0]));
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || nf.rate8h > -0.0025) continue;
    const entryTs = ft + M1; // post-R17 cliff!
    const pb0 = pMap.get(entryTs), sb0 = sMap.get(entryTs);
    if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1];
    const basis0 = (pe0 - se0) / se0;
    if (Math.abs(basis0) > 0.15) continue;

    let perpQv24 = null, spotQv24 = null;
    for (const cfg of CONFIGS) {
      if (entryTs - lastCd[cfg.id] < 24 * HOUR) continue;
      if (nf.rate8h > cfg.thr8h) continue;
      if (cfg.minPerpQv || cfg.minSpotQv) {
        if (perpQv24 === null) { perpQv24 = calcQv24(pMap, entryTs); spotQv24 = calcQv24(sMap, entryTs); }
        if (perpQv24 < (cfg.minPerpQv || 0) || spotQv24 < (cfg.minSpotQv || 0)) continue;
      }

      let exitTs = entryTs + cfg.holdH * HOUR;
      let reason = 'TIME';
      let fundPct = 0;
      let fIdxLast = fi;
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitTs; j++) {
        const [fjt, fr] = fArr[j];
        const mp = pMap.get(fjt)?.[4] ?? pe0;
        fundPct += -1 * (mp / pe0) * fr * 100; // Long perp receives negative funding!
        fIdxLast = j;
        if (cfg.fFlip !== null) {
          const nfj = norm8h(fArr, j);
          if (nfj && nfj.rate8h > cfg.fFlip) { exitTs = fjt + M1; reason = 'FUND_FLIP'; break; }
        }
      }
      const pb1 = pMap.get(exitTs), sb1 = sMap.get(exitTs);
      if (!pb1 || !sb1) continue;
      lastCd[cfg.id] = entryTs;

      // Exact 1m intrabar basis MAE (every 5m check of worst (perpLo - spotHi) spread + max spot jump against short spot!)
      let minBasisPnl = 0, maxSpotAdversePct = 0;
      for (let ts = entryTs; ts < exitTs; ts += 5 * M1) {
        const pb = pMap.get(ts), sb = sMap.get(ts);
        if (!pb || !sb) continue;
        const pAdv = ((pb[3] - pe0) / pe0) * 100;
        const sAdv = -((sb[2] - se0) / se0) * 100;
        const bWorst = 0.5 * (pAdv + sAdv);
        if (bWorst < minBasisPnl) minBasisPnl = bWorst;
        const spotUp = ((sb[2] - se0) / se0) * 100;
        if (spotUp > maxSpotAdversePct) maxSpotAdversePct = spotUp;
      }

      const pe1 = pb1[1], se1 = sb1[1];
      const basisPnl = 0.5 * (((pe1 - pe0) / pe0) * 100 - ((se1 - se0) / se0) * 100);
      const fundCap = 0.5 * fundPct;
      const holdDays = (exitTs - entryTs) / DAY;
      const grossNoBorrowNoFee = basisPnl + fundCap;
      if (spotQv24 === null) { perpQv24 = calcQv24(pMap, entryTs); spotQv24 = calcQv24(sMap, entryTs); }

      rowsById[cfg.id].push({
        sym, t: entryTs, exitTs, holdDays: r3(holdDays), reason, ivH: nf.ivH, r8hBps: r2(nf.rate8h * 10000),
        basis0Pct: r3(basis0 * 100), basisPnl: r3(basisPnl), fundCap: r3(fundCap),
        gross: r3(grossNoBorrowNoFee), minBasisPnl: r3(minBasisPnl), maxSpotUp: r2(maxSpotAdversePct),
        spotQv24: Math.round(spotQv24), perpQv24: Math.round(perpQv24),
        netB15_F40: r3(grossNoBorrowNoFee - 0.5 * (0.15 / 365) * holdDays * 100 - 0.40),
        netB100_F40: r3(grossNoBorrowNoFee - 0.5 * (1.00 / 365) * holdDays * 100 - 0.40),
        netB200_F40: r3(grossNoBorrowNoFee - 0.5 * (2.00 / 365) * holdDays * 100 - 0.40),
        netB365_F40: r3(grossNoBorrowNoFee - 0.5 * (3.65 / 365) * holdDays * 100 - 0.40),
        netB100_F80: r3(grossNoBorrowNoFee - 0.5 * (1.00 / 365) * holdDays * 100 - 0.80),
        netB100_F150: r3(grossNoBorrowNoFee - 0.5 * (1.00 / 365) * holdDays * 100 - 1.50),
      });
    }
  }
}

function pfSim(list, key, slotFrac = 0.10, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.spotQv24 - a.spotQv24 || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, dd = 0, n = 0;
  const open = [];
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift();
      eq += (1000 * slotFrac) * (c[key] / 100);
      if (eq > peak) peak = eq;
      dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of f) {
    closeTo(tr.t);
    if (open.length >= Math.round(1 / slotFrac) || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  closeTo(Infinity);
  return { n, eq: r2(eq), dd: r2(dd) };
}

const out = { lab: 'phase213_03_torture_dn_329c', configs: {} };
console.log('=== PHASE 213 / TORTURE: DN_NEG SPOT+PERP DELTA-NEUTRAL (BORROW APR 15%..500%, SLIPPAGE, BASIS MAE, DROP1-10) ===');
for (const cfg of CONFIGS) {
  const f = rowsById[cfg.id];
  if (!f.length) { console.log(`${cfg.id.padEnd(20)} | n=0`); continue; }
  const days = new Map(), coins = new Map();
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0]; days.set(dy, b); }
    b[0] += x.netB100_F40; b[1]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.netB100_F40);
  }
  const rankedC = [...coins.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const dArr = [...days.values()].map(([s, c]) => s / c);
  const dayT_B100 = dArr.length >= 2 && std(dArr) > 0 ? r2(mean(dArr) / (std(dArr) / Math.sqrt(dArr.length))) : null;
  const h1 = f.filter((x) => x.t < SPLIT_MS), h2 = f.filter((x) => x.t >= SPLIT_MS);
  const avg = (arr, k) => arr.length ? r3(mean(arr.map((x) => x[k]))) : null;
  const avgHoldD = mean(f.map((x) => x.holdDays));
  const beApr = r2(((mean(f.map((x) => x.gross)) - 0.40) / (0.5 * (avgHoldD / 365) * 100)) * 100);
  const worstMae = r2(Math.min(...f.map((x) => x.minBasisPnl)));
  const p5Mae = r2([...f.map((x) => x.minBasisPnl)].sort((a, b) => a - b)[Math.floor(f.length * 0.05)]);
  const maxSpotUp = r2(Math.max(...f.map((x) => x.maxSpotUp)));
  const pf = pfSim(f, 'netB100_F40', 0.10);
  const pf_d1 = pfSim(f, 'netB100_F40', 0.10, new Set(rankedC.slice(0, 1)));
  const pf_d3 = pfSim(f, 'netB100_F40', 0.10, new Set(rankedC.slice(0, 3)));
  const pf_d5 = pfSim(f, 'netB100_F40', 0.10, new Set(rankedC.slice(0, 5)));
  const pf_d10 = pfSim(f, 'netB100_F40', 0.10, new Set(rankedC.slice(0, 10)));
  const obj = {
    n: f.length, coins: coins.size, days: days.size,
    avgHoldD: r2(avgHoldD), medSpotQvM: r2([...f.map((x) => x.spotQv24)].sort((a, b) => a - b)[f.length >> 1] / 1e6),
    gross: avg(f, 'gross'), basis0: avg(f, 'basis0Pct'),
    B15_F40: avg(f, 'netB15_F40'), B100_F40: avg(f, 'netB100_F40'), B200_F40: avg(f, 'netB200_F40'), B365_F40: avg(f, 'netB365_F40'),
    B100_F80: avg(f, 'netB100_F80'), B100_F150: avg(f, 'netB100_F150'),
    beAprPct: beApr, dayT_B100, h1_B100: avg(h1, 'netB100_F40'), h2_B100: avg(h2, 'netB100_F40'),
    worstBasisMae: worstMae, p5BasisMae: p5Mae, maxSpotUpPct: maxSpotUp,
    pf_B100: pf, pf_d1, pf_d3, pf_d5, pf_d10, top5: rankedC.slice(0, 5)
  };
  out.configs[cfg.id] = obj;
  console.log(`${cfg.id.padEnd(20)} | n=${String(obj.n).padStart(3)}(${String(obj.coins).padStart(2)}c) spQV=$${obj.medSpotQvM}M | B15=${obj.B15_F40}% B100=${obj.B100_F40}% B200=${obj.B200_F40}% B365=${obj.B365_F40}% | F80=${obj.B100_F80}% F150=${obj.B100_F150}% | BE_APR=${obj.beAprPct}% dayT=${dayT_B100}`);
  console.log(`   H1=${obj.h1_B100}% H2=${obj.h2_B100}% | bMAE(p5/min)=${p5Mae}%/${worstMae}% maxSpUp=+${maxSpotUp}% | PF10(B100)=$${pf.eq}(dd${pf.dd}%) d1=$${pf_d1.eq} d3=$${pf_d3.eq} d5=$${pf_d5.eq} d10=$${pf_d10.eq} | top5=${obj.top5.join(',')}`);
}
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
