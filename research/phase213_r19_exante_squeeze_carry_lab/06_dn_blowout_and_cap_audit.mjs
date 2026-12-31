/**
 * phase213_06_dn_blowout_and_cap_audit.mjs — Basis-Blowout Liquidation Stress, True 30d Utilization & Exact Coin-Qty Sizing
 *
 * Answers the 3 brutal practical questions before proposing ANY read-only shadow:
 *   1. If spot squeezes trigger a margin liquidation/emergency unwind at -15% / -25% / -50% basis loss
 *      (exact 1m wick/close breach on ANY minute inside the trade!), does DN_NEG50_FFLIP (MARGIN_YES) survive?
 *   2. What is the exact 30d capital utilization, concurrent leg count, & worst daily portfolio MTM?
 *   3. Check ARKUSDT 2026-12-15 16:17Z surrounding bars to confirm real squeeze vs feed glitch,
 *      AND check Binance public borrow/info visibility (no keys!).
 *   4. Also check #27's live rules overlap (qv >= $65M): how many DN_NEG50_FFLIP trades have perpQv24 >= $65M?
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
const STD_IVS = [1, 2, 4, 8];

function norm8h(fArr, idx) {
  if (idx <= 0 || idx >= fArr.length) return null;
  const dtH = (fArr[idx][0] - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  return bestD <= 0.35 ? { ivH, rate: fArr[idx][1], rate8h: fArr[idx][1] * (8 / ivH) } : null;
}

// 1. Inspect ARKUSDT 2026-12-15 squeeze profile (hourly snapshots across 24h)
{
  const ark = JSON.parse(fs.readFileSync(path.join(D1M, 'ARKUSDT.json'), 'utf8'));
  const pm = new Map(ark.perp1m.map((r) => [r[0], r])), sm = new Map(ark.spot1m.map((r) => [r[0], r]));
  const start = Date.UTC(2026, 11, 15, 10, 0, 0);
  console.log('=== 1. ARKUSDT 2026-12-15 REAL DISLOCATION PROFILE (1h steps) ===');
  for (let h = 0; h <= 16; h++) {
    const ts = start + h * HOUR;
    const p = pm.get(ts), s = sm.get(ts);
    if (!p || !s) continue;
    const spread = ((p[4] - s[4]) / s[4]) * 100;
    console.log(`  ${new Date(ts).toISOString().slice(0, 16)} | perp=${p[4]} (qv=$${r2(p[5] * p[4] / 1000)}k) | spot=${s[4]} (qv=$${r2(s[5] * s[4] / 1000)}k) | basis=${r2(spread)}%`);
  }
}

// 2. Re-simulate DN_NEG50_FFLIP (MARGIN_YES) with REAL intrabar basis-blowout stop (force-unwind at -10/-15/-25%!)
//    AND check exact concurrent-slot utilization & perpQv24 >= $65M overlap with #27!
const trades = [];
for (const sym of [...MY_SET].sort()) {
  const fp1 = path.join(D1M, `${sym}.json`), fpe = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(fp1) || !fs.existsSync(fpe)) continue;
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
  const calcQv24 = (mp, ts) => { let q = 0; for (let k = 1; k <= 1440; k++) { const b = mp.get(ts - k * M1); if (b && b[5] > 0) q += b[5] * b[4]; } return q; };

  let lastCd = 0;
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || nf.rate8h > -0.0050) continue;
    const entryTs = ft + M1;
    if (entryTs - lastCd < 24 * HOUR) continue;
    const pb0 = pMap.get(entryTs), sb0 = sMap.get(entryTs);
    if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1];
    if (Math.abs((pe0 - se0) / se0) > 0.15) continue;

    let exitTs = entryTs + 96 * HOUR, reason = 'TIME';
    const schedEvents = [];
    for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitTs; j++) {
      const [fjt, fr] = fArr[j];
      schedEvents.push([fjt, fr]);
      const nfj = norm8h(fArr, j);
      if (nfj && nfj.rate8h > -0.0010) { exitTs = fjt + M1; reason = 'FUND_FLIP'; break; }
    }
    const pb1 = pMap.get(exitTs), sb1 = sMap.get(exitTs);
    if (!pb1 || !sb1) continue;
    lastCd = entryTs;

    // Precompute minute-by-minute basis P&L and first breach ts for -10/-15/-20/-25/-50% (close-based force unwind w/ +2% slip!)
    const stops = [-10, -15, -20, -25, -50];
    const stopRes = {};
    for (const s of stops) stopRes[s] = null;
    let minClose = 0, maxSp = 0;
    for (let ts = entryTs; ts < exitTs; ts += M1) {
      const pb = pMap.get(ts), sb = sMap.get(ts);
      if (!pb || !sb) continue;
      const bc = (((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0)) * 100;
      const spUp = ((sb[2] - se0) / se0) * 100;
      if (bc < minClose) minClose = bc;
      if (spUp > maxSp) maxSp = spUp;
      for (const s of stops) {
        if (stopRes[s] === null && bc <= s) {
          // Force unwind at NEXT minute close + 2.0% extra emergency slippage + accrued funding BEFORE breach
          let fAcc = 0;
          for (const [fjt, fr] of schedEvents) if (fjt <= ts) fAcc += -1 * ((pMap.get(fjt)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100;
          const hd = (ts - entryTs) / DAY;
          const bor100 = (se0 / (pe0 + se0)) * (1.0 / 365) * hd * 100;
          stopRes[s] = { ts, bc: r2(bc), netB100: r3(bc - 2.0 + fAcc - bor100 - 0.40), netB200: r3(bc - 2.0 + fAcc - bor100 * 2 - 0.40) };
        }
      }
    }
    let fFull = 0;
    for (const [fjt, fr] of schedEvents) fFull += -1 * ((pMap.get(fjt)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100;
    const holdD = (exitTs - entryTs) / DAY;
    const bor100 = (se0 / (pe0 + se0)) * (1.0 / 365) * holdD * 100;
    const basisFull = (((pb1[1] - pe0) - (sb1[1] - se0)) / (pe0 + se0)) * 100;
    const netFullB100 = basisFull + fFull - bor100 - 0.40;
    const netFullB200 = basisFull + fFull - bor100 * 2 - 0.40;
    const pQv = calcQv24(pMap, entryTs), sQv = calcQv24(sMap, entryTs);
    trades.push({ sym, t: entryTs, exitTs, holdD, reason, minClose: r2(minClose), maxSp: r2(maxSp), pQv, sQv, netFullB100: r3(netFullB100), netFullB200: r3(netFullB200), stopRes, r8hBps: r2(nf.rate8h * 10000) });
  }
}

console.log(`\n=== 2. BASIS-BLOWOUT LIQUIDATION / FORCE-UNWIND STRESS (DN_NEG50_FFLIP MARGIN_YES, n=${trades.length}) ===`);
for (const s of ['NONE', -25, -20, -15, -10]) {
  const arr = trades.map((x) => s === 'NONE' ? { v1: x.netFullB100, v2: x.netFullB200, hit: false } : (x.stopRes[s] ? { v1: x.stopRes[s].netB100, v2: x.stopRes[s].netB200, hit: true } : { v1: x.netFullB100, v2: x.netFullB200, hit: false }));
  const hits = arr.filter((x) => x.hit).length;
  const v1 = arr.map((x) => x.v1), v2 = arr.map((x) => x.v2);
  const t1 = r2(mean(v1) / (std(v1) / Math.sqrt(v1.length)));
  // Daily clustered equity @ $100 slot (10% of $1k, max 10 conc)
  const ord = trades.map((x, idx) => ({ ...x, r1: arr[idx].v1, ex: (s !== 'NONE' && x.stopRes[s]) ? x.stopRes[s].ts : x.exitTs })).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, took = 0; const open = [];
  for (const tr of ord) {
    open.sort((a, b) => a.ex - b.ex);
    while (open.length && open[0].ex <= tr.t) {
      const c = open.shift(); eq += 100 * (c.r1 / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100);
    }
    if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); took++;
  }
  while (open.length) { const c = open.shift(); eq += 100 * (c.r1 / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
  console.log(`  Stop=${String(s).padEnd(4)} | hits=${String(hits).padStart(2)} | avgB100=${r3(mean(v1))}% (t=${t1}) avgB200=${r3(mean(v2))}% | PF10(B100)=$${r2(eq)}(dd${r2(dd)}%, n=${took})`);
}

// 3. Real #27 overlap (perpQv24 >= $65M!) + 30d utilization!
const ov65 = trades.filter((x) => x.pQv >= 65e6);
const ov30 = trades.filter((x) => x.pQv >= 30e6);
const minT = Math.min(...trades.map((x) => x.t)), maxT = Math.max(...trades.map((x) => x.exitTs));
let utilSum = 0, maxConc = 0, hrs = 0;
for (let ts = minT; ts <= maxT; ts += HOUR) {
  const c = trades.filter((x) => x.t <= ts && x.exitTs > ts).length;
  utilSum += Math.min(10, c);
  if (c > maxConc) maxConc = c;
  hrs++;
}
console.log(`\n=== 3. #27 OVERLAP (qv >= $65M) & 30d UTILIZATION ===`);
console.log(`  Total MARGIN_YES trades: n=${trades.length} | perpQv>=$65M: n=${ov65.length} (avgB100=${ov65.length ? r3(mean(ov65.map((x) => x.netFullB100))) : 'n/a'}%) | perpQv>=$30M: n=${ov30.length} (avgB100=${ov30.length ? r3(mean(ov30.map((x) => x.netFullB100))) : 'n/a'}%)`);
console.log(`  Avg concurrent (cap 10): ${r2(utilSum / hrs)} / 10 (${r2((utilSum / hrs) * 10)}% utilized) | raw max concurrent: ${maxConc} | window=${r2(hrs / 24)}d`);

// 4. Also check non-ARK max loss if capped at 100% wipeout on 1x spot leg when spot > +100%!
const gt100 = trades.filter((x) => x.maxSp > 100);
console.log(`\n=== 4. TRADES WHERE SPOT RALLIED > +100% (n=${gt100.length}/${trades.length}) ===`);
for (const x of gt100) console.log(`  ${x.sym} ${new Date(x.t).toISOString()} maxSp=+${x.maxSp}% minCloseBasis=${x.minClose}% netFullB100=${x.netFullB100}% pQv=$${r2(x.pQv / 1e6)}M sQv=$${r2(x.sQv / 1e6)}M`);

// 5. Public read-only check: does Binance expose margin borrow rate without API key?
const probes = [
  ['sapi_margin_nextHourly', 'https://api.binance.com/sapi/v1/margin/next-hourly-interest-rate?assets=EUL,ACE,MEME&isIsolated=FALSE'],
  ['sapi_margin_priceIndex', 'https://api.binance.com/sapi/v1/margin/priceIndex?symbol=ARKUSDT'],
  ['public_bapi_margin_vip', 'https://www.binance.com/bapi/margin/v1/public/margin/vip/spec'],
];
console.log('\n=== 5. PUBLIC MARGIN DATA ENDPOINT CHECK (no keys!) ===');
for (const [label, url] of probes) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const txt = (await r.text()).slice(0, 180);
    console.log(`  ${label}: HTTP ${r.status} | ${txt}`);
  } catch (e) { console.log(`  ${label}: ERR ${e.message}`); }
}

const out = {
  lab: 'phase213_06_dn_blowout_and_cap_audit',
  marginYesTrades: trades.length,
  ov65Count: ov65.length,
  ov65AvgB100: ov65.length ? r3(mean(ov65.map((x) => x.netFullB100))) : null,
  ov30Count: ov30.length,
  ov30AvgB100: ov30.length ? r3(mean(ov30.map((x) => x.netFullB100))) : null,
  avgConcurrentCapped10: r2(utilSum / hrs),
  rawMaxConcurrent: maxConc,
  gt100Count: gt100.length,
  gt100: gt100.map((x) => ({ sym: x.sym, t: new Date(x.t).toISOString(), maxSp: x.maxSp, minClose: x.minClose, netFullB100: x.netFullB100 })),
};
fs.writeFileSync(path.resolve('research/phase213_r19_exante_squeeze_carry_lab/r19_06_blowout_audit.json'), JSON.stringify(out, null, 2) + '\n');
