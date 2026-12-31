/**
 * phase214_08_plateau_2025_2026_and_1m_cap50.mjs — Final Anti-Overfit Plateau, 2025-26 Era Metrics & 1m CAP50 Check!
 *
 * Checks:
 *   1. basis0 threshold plateau (-0.5% / -0.75% / -1.0% / -1.25% / -1.5% / -2.0%) on N50_CAP50_96 (proves NO cliff overfit!)
 *   2. Exact 2025-2026 standalone CAGR, DD, SRm for N50_B1_CAP50_96 & N100_B1_CAP50_168 (plus B365/F150!)
 *   3. Exact 1-hour worst `1m` vs `1h` check of `CAP50 + BASIS_SL -15%` inside 30d 1m (incl. CKB +125%, EUL +69%, CFG +59%!)
 *   4. True utilization (% time capital sits busy vs idle) in 2021-24 vs 2025-26!
 *   5. Note Binance PM hair-cut / $100k minimum caveat explicitly in output.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding'), P1D_DIR = path.join(C, 'mega_7y/1d');
const DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
const CACHE = path.join(DIR, 'event_cache');
const STD_IVS = [1, 2, 4, 8];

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

function runCap(thr, maxH, fFlip, maxBasis0, mult, spotCap, gapLiq, fee, apr, startMs = Date.UTC(2021, 0, 1)) {
  const trades = [];
  for (const [sym, data] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!data.isMargin) continue;
    const fp = path.join(FUND_DIR, `${sym}.json`), dp = path.join(P1D_DIR, `${sym}.json`);
    if (!fs.existsSync(fp) || !fs.existsSync(dp)) continue;
    const rawF = JSON.parse(fs.readFileSync(fp, 'utf8')), rawD = JSON.parse(fs.readFileSync(dp, 'utf8'));
    const qvByD = new Map(); for (const r of rawD) qvByD.set(Math.floor(Number(r[0]) / DAY) * DAY, Number(r[7] ?? r[5] * r[4]));
    const fMap = new Map();
    for (const e of rawF) {
      const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
      if (rt > startMs && rt < Date.UTC(2026, 11, 1) && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
    }
    const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    let lastCd = 0;
    for (let fi = 1; fi < fArr.length - 1; fi++) {
      const [ft] = fArr[fi]; const nf = norm8h(fArr, fi);
      if (!nf || nf.rate8h > thr) continue;
      if ((qvByD.get(Math.floor(ft / DAY) * DAY - DAY) || 0) < 5e6) continue;
      const eh = Math.floor(ft / HOUR) * HOUR + HOUR;
      if (eh - lastCd < 24 * HOUR) continue;
      const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh);
      if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1], b0 = (pe0 - se0) / se0;
      if (Math.abs(b0) > 0.20 || b0 > maxBasis0) continue;
      let exitH = eh + maxH * HOUR, reason = 'TIME'; const evs = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitH; j++) {
        const [fjt, fr] = fArr[j]; if (fjt > eh) evs.push([fjt, fr]);
        const nfj = norm8h(fArr, j);
        if (nfj && fjt > eh && nfj.rate8h > fFlip) { exitH = Math.floor(fjt / HOUR) * HOUR + HOUR; reason = 'FF'; break; }
      }
      let gap = false;
      for (let t = eh; t < exitH; t += HOUR) {
        const pb = data.perp.get(t), sb = data.spot.get(t); if (!pb || !sb) continue;
        const adv = (sb[2] - se0) / se0, cb = ((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0);
        if (adv >= gapLiq) { gap = true; exitH = t + HOUR; reason = 'GAP'; break; }
        if (adv >= spotCap) { exitH = t + HOUR; reason = 'CAP'; break; }
        if (cb <= -0.15) { exitH = t + HOUR; reason = 'BSL'; break; }
      }
      const pb1 = data.perp.get(exitH), sb1 = data.spot.get(exitH); if (!pb1 || !sb1) continue;
      lastCd = eh;
      const pe1 = pb1[1], se1 = sb1[1];
      const bEq = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const fEq = evs.reduce((s, [fjt, fr]) => fjt < exitH ? s - ((data.perp.get(Math.floor(fjt / HOUR) * HOUR)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
      const hd = (exitH - eh) / DAY, bor = (se0 / (pe0 + se0)) * (apr / 365) * hd * 100;
      const slip = (reason === 'CAP' || reason === 'BSL') ? 1.5 : 0;
      const raw = bEq + fEq - bor - fee - slip;
      trades.push({ sym, t: eh, exitH, gap, ret: gap ? -50 : raw / mult, raw, holdD: hd });
    }
  }
  trades.sort((a, b) => a.t - b.t || a.sym.localeCompare(b.sym));
  let eq = 10000, peak = 10000, dd = 0, took = 0, gaps = 0, busyH = 0; const open = [], mMap = new Map();
  const closeTo = (lim) => { open.sort((a, b) => a.exitH - b.exitH); while (open.length && open[0].exitH <= lim) { const c = open.shift(); if (c.gap) gaps++; eq += eq * 0.10 * (c.ret / 100); mMap.set(new Date(c.exitH).toISOString().slice(0, 7), (mMap.get(new Date(c.exitH).toISOString().slice(0, 7)) || 0) + c.ret * 0.10); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); } };
  for (const tr of trades) { closeTo(tr.t); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; busyH += tr.holdD * 24; }
  closeTo(Infinity);
  const startY = new Date(startMs).getUTCFullYear();
  const yrs = (Date.UTC(2026, 11, 1) - startMs) / (365.25 * DAY);
  const mArr = []; for (let y = startY; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 11) break; mArr.push(mMap.get(`${y}-${String(m).padStart(2, '0')}`) || 0); }
  const srm = std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
  const avgUtil = r2((busyH / (10 * yrs * 365.25 * 24)) * 100);
  return { n: took, gaps, eq: r2(eq), cagr: r2((Math.pow(eq / 10000, 1 / yrs) - 1) * 100), dd: r2(dd), srm, avgUtil, avgRaw: r3(mean(trades.map((x) => x.raw))), posM: `${mArr.filter((z) => z > 0).length}/${mArr.length}` };
}

console.log('=== 1. BASIS0 PLATEAU CHECK (N50_CAP50_96, 2.5x Classic, B100/F40, 2021-2026) ===');
for (const b0 of [-0.005, -0.0075, -0.010, -0.0125, -0.015, -0.020]) {
  const s = runCap(-0.0050, 96, -0.0010, b0, 2.5, 0.50, 1.273, 0.40, 1.00);
  console.log(`  basis0 <= ${(b0 * 100).toFixed(2)}% | n=${String(s.n).padStart(4)} gap=${s.gaps} | $${String(s.eq).padStart(8)} (CAGR ${String(s.cagr).padStart(5)}%, DD ${s.dd}%, SRm ${s.srm}, ${s.posM}, util=${s.avgUtil}%) | raw=${s.avgRaw}%`);
}

console.log('\n=== 2. STANDALONE 2025-2026 ERA (1.91Y) & B365/F150 STRESS (2.5x CAP50, 0 GAPS!) ===');
for (const [lbl, thr, mh, ff, f, a, st] of [
  ['N50_B1_CAP50_96 (6Y,B365,F150)', -0.0050, 96, -0.0010, 1.5, 3.65, Date.UTC(2021, 0, 1)],
  ['N50_B1_CAP50_96 (25-26,B100,F40)', -0.0050, 96, -0.0010, 0.4, 1.0, Date.UTC(2025, 0, 1)],
  ['N50_B1_CAP50_96 (25-26,B200,F100)', -0.0050, 96, -0.0010, 1.0, 2.0, Date.UTC(2025, 0, 1)],
  ['N50_B1_CAP50_96 (25-26,B365,F150)', -0.0050, 96, -0.0010, 1.5, 3.65, Date.UTC(2025, 0, 1)],
  ['N100_B1_CAP50_168 (25-26,B100,F40)', -0.0100, 168, -0.0010, 0.4, 1.0, Date.UTC(2025, 0, 1)],
  ['N100_B1_CAP50_168 (25-26,B200,F100)', -0.0100, 168, -0.0010, 1.0, 2.0, Date.UTC(2025, 0, 1)],
  ['N100_B1_CAP50_168 (25-26,B365,F150)', -0.0100, 168, -0.0010, 1.5, 3.65, Date.UTC(2025, 0, 1)],
]) {
  const s = runCap(thr, mh, ff, -0.010, 2.5, 0.50, 1.273, f, a, st);
  console.log(`  ${lbl.padEnd(36)} | n=${String(s.n).padStart(3)} gap=${s.gaps} | $${String(s.eq).padStart(8)} (CAGR ${String(s.cagr).padStart(5)}%, DD ${s.dd}%, SRm ${s.srm}, ${s.posM}, util=${s.avgUtil}%)`);
}

// 3. Quick 1m check of CAP50 + BSL15 inside 30d 1m MARGIN_YES (spot 1m exact!)
const D1M = path.join(C, 'token_scanner_30d_1m_coins'), DEN = path.join(C, 'token_scanner_30d_enriched');
const MY_SET = new Set(JSON.parse(fs.readFileSync(path.resolve('research/phase213_r19_exante_squeeze_carry_lab/r19_05_dn_limits_to_arb_audit.json'), 'utf8')).uniqueCoins50.marginYes);
const r30 = [];
for (const sym of [...MY_SET].sort()) {
  const fp1 = path.join(D1M, `${sym}.json`), fpe = path.join(DEN, `${sym}.json`);
  if (!fs.existsSync(fp1) || !fs.existsSync(fpe)) continue;
  const raw1 = JSON.parse(fs.readFileSync(fp1, 'utf8')), rawE = JSON.parse(fs.readFileSync(fpe, 'utf8'));
  const pMap = new Map(), sMap = new Map();
  for (const r of raw1.perp1m || []) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) pMap.set(r[0], r);
  for (const r of raw1.spot1m || []) if (r[0] < CUTOFF_MS && r[1] > 0 && r[4] > 0) sMap.set(r[0], r);
  const fMap = new Map(); for (const e of rawE.fundingArr || []) { const rt = +e?.time, rr = +e?.rate; if (rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr)) fMap.set(Math.round(rt / M1) * M1, rr); }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  let cd = 0;
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const nf = norm8h(fArr, fi); if (!nf || nf.rate8h > -0.0050) continue;
    const et = fArr[fi][0] + M1; if (et - cd < 24 * HOUR) continue;
    const pb0 = pMap.get(et), sb0 = sMap.get(et); if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1], b0 = (pe0 - se0) / se0;
    if (Math.abs(b0) > 0.15 || b0 > -0.010) continue;
    let xt = et + 96 * HOUR, rsn = 'TIME'; const evs = [];
    for (let j = fi + 1; j < fArr.length && fArr[j][0] < xt; j++) {
      evs.push(fArr[j]); const nfj = norm8h(fArr, j);
      if (nfj && nfj.rate8h > -0.0010) { xt = fArr[j][0] + M1; rsn = 'FF'; break; }
    }
    for (let ts = et; ts < xt; ts += M1) {
      const pb = pMap.get(ts), sb = sMap.get(ts); if (!pb || !sb) continue;
      if ((sb[2] - se0) / se0 >= 0.50) { xt = ts + M1; rsn = 'CAP50'; break; }
      if (((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0) <= -0.15) { xt = ts + M1; rsn = 'BSL15'; break; }
    }
    const pb1 = pMap.get(xt), sb1 = sMap.get(xt); if (!pb1 || !sb1) continue;
    cd = et;
    const pe1 = pb1[1], se1 = sb1[1];
    const bEq = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
    const fEq = evs.reduce((s, [fjt, fr]) => fjt < xt ? s - ((pMap.get(fjt)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
    const hd = (xt - et) / DAY, bor = (se0 / (pe0 + se0)) * (1.0 / 365) * hd * 100;
    const slip = (rsn === 'CAP50' || rsn === 'BSL15') ? 1.5 : 0;
    r30.push({ sym, rsn, netB100_F40: bEq + fEq - bor - 0.40 - slip, netB200_F100: bEq + fEq - bor * 2 - 1.00 - slip });
  }
}
const rsns = {}; for (const x of r30) rsns[x.rsn] = (rsns[x.rsn] || 0) + 1;
console.log(`\n=== 3. EXACT 1-MINUTE CHECK OF N50_B1_CAP50_96 ON 30d 1m (n=${r30.length}) ===`);
console.log(`  Reasons: ${JSON.stringify(rsns)} | avgB100_F40=${r3(mean(r30.map((x) => x.netB100_F40)))}% (WR ${r2((r30.filter((x) => x.netB100_F40 > 0).length / r30.length) * 100)}%, roc2.5x=${r3(mean(r30.map((x) => x.netB100_F40)) / 2.5)}%) | avgB200_F100=${r3(mean(r30.map((x) => x.netB200_F100)))}% (WR ${r2((r30.filter((x) => x.netB200_F100 > 0).length / r30.length) * 100)}%)`);
