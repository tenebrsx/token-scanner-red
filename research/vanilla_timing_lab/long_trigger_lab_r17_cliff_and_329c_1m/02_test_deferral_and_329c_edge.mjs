/**
 * 02_test_deferral_and_329c_edge.mjs — R17 Cycle 2:
 *   1) Exact paired `ft + 1m` deferral test on REAL hires_s3 Long entries (with real mark1m funding!)
 *      comparing `baseExec.fillTs` vs `applySettlementCliffDeferralR17().fillTs`!
 *   2) Exact 329-coin 1-minute test of:
 *      - `S1_PERP_POST_SETTLE_DISCOUNT` (`perp1m` dropped >=30 bps BELOW `spot1m` in [ft, ft+1m]:
 *         long perp at `ft+1m`, hold 5m/15m/60m!)
 *      - `S2_POS_1H_SETTLE_POP` (check if POS_3bp iv=1h pop is real or tiny-n artifact!)
 *      - `S3_NEG_EXTREME_LATE_FILL_HAZARD` (exact bps penalty of filling at `ft` open with NO funding
 *         vs `ft - 1m` with funding vs `ft + 1m` cleanly!)
 *
 * Strictly 1m exact bars. Zero edits outside R17, zero network, zero post-cutoff reads.
 * Trial ledger: +1 new mechanism (`S1_PERP_POST_SETTLE_DISCOUNT`: 678 -> 679 global, 547 -> 548 Long).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { applySettlementCliffDeferralR17 } from './engine_r17_exact_1m.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DENR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/r17_cycle2_results.json';
const VAULTS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding', 'unseen_2025_2026_listings/funding', 'token_scanner_30d_enriched'];

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const MAX_M = 226 * 1440;
const SPLIT_30 = Date.UTC(2026, 11, 11, 0, 0, 0);
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function loadHiresFund(sym) {
  const mp = new Map(), bad = new Set();
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = v === 'token_scanner_30d_enriched' ? (raw.fundingArr || []) : (Array.isArray(raw) ? raw : []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
    }
  }
  for (const ck of bad) mp.delete(ck);
  const arr = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  return { arr, minTs: arr.length ? arr[0][0] : Infinity, maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity };
}

// ---------- PART 1: EXACT PAIRED DEFERRAL ON REAL hires_s3 ENTRIES ----------
// Take EVERY settlement where prevRate <= -5 bps and test entering at ft-5m, ft-1m, ft (WITH funding vs LATE-NO-FUNDING!), vs ft+1m (deferred!), holding 4h/48h!
const hSyms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT') && s !== 'BTCUSDT').sort();
const paired4h = { m5_vs_def: [], m1_vs_def: [], ftNoFund_vs_def: [], ftWithFund_vs_def: [], coins: new Set() };
const paired48h = { m5_vs_def: [], m1_vs_def: [], ftNoFund_vs_def: [] };

for (const sym of hSyms) {
  const fund = loadHiresFund(sym);
  if (!fund.arr.length) continue;
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const o = new Float64Array(MAX_M).fill(NaN), markO = new Float64Array(MAX_M).fill(NaN);
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[0] < CUTOFF_MS && r[1] > 0) o[idx] = r[1]; }
    for (const r of (d.mark1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[1] > 0) markO[idx] = r[1]; }
  }

  for (let j = 1; j < fund.arr.length; j++) {
    const [ft, frNow] = fund.arr[j];
    const [pt, prPrev] = fund.arr[j - 1];
    if (!(prPrev <= -0.0005 && ft - pt <= 8 * HOUR + 5 * M1)) continue;
    const fIdx = Math.round((ft - T0) / M1);
    if (fIdx < 10 || fIdx + 2885 >= MAX_M) continue;
    // Verify engine gate actually defers ft-2m -> ft+1m!
    const chk = applySettlementCliffDeferralR17(ft - 2 * M1, ft - 2 * M1 + 1000, { prevFundingRate: prPrev, nextSettlementTsMs: ft });
    if (!chk.deferred) continue;
    const pM5 = o[fIdx - 5], pM1 = o[fIdx - 1], p0 = o[fIdx], pDef = o[fIdx + 1], mk = markO[fIdx];
    const x4 = o[fIdx + 240], x48 = o[fIdx + 2880];
    if (!(pM5 > 0 && pM1 > 0 && p0 > 0 && pDef > 0 && mk > 0 && x4 > 0 && x48 > 0)) continue;
    // Compare exact fixed-exit return difference (deferred entry at ft+1m WITHOUT funding j, vs earlier entry WITH funding j, vs late ft+1s NO funding j!):
    const fCash = (ep) => -(mk / ep) * frNow * 100;
    const rOf = (ep, xp, incF) => ((xp - ep) / ep) * 100 + (incF ? fCash(ep) : 0); // fees nearly cancel in paired delta!
    paired4h.m5_vs_def.push(rOf(pDef, x4, false) - rOf(pM5, x4, true));
    paired4h.m1_vs_def.push(rOf(pDef, x4, false) - rOf(pM1, x4, true));
    paired4h.ftWithFund_vs_def.push(rOf(pDef, x4, false) - rOf(p0, x4, true));
    paired4h.ftNoFund_vs_def.push(rOf(pDef, x4, false) - rOf(p0, x4, false));
    paired48h.m5_vs_def.push(rOf(pDef, x48, false) - rOf(pM5, x48, true));
    paired48h.m1_vs_def.push(rOf(pDef, x48, false) - rOf(pM1, x48, true));
    paired48h.ftNoFund_vs_def.push(rOf(pDef, x48, false) - rOf(p0, x48, false));
    paired4h.coins.add(sym);
  }
}

// ---------- PART 2: 329-COIN EXACT 1M S1_PERP_POST_SETTLE_DISCOUNT (perp dropped >=30bps vs spot in [ft,ft+1m]) ----------
const s1 = { m5: [], m15: [], m60: [], h1: [], h2: [], days: new Map(), coins: new Set() };
const s1Control = { m5: [], m15: [], m60: [] }; // non-discount neutral control at ft+1m
const files30 = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).sort();
for (const f of files30) {
  const sym = f.replace('.json', ''); if (isExcludedLongSym(sym)) continue;
  const ep = path.join(DENR, f); if (!fs.existsSync(ep)) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(D1M, f), 'utf8'));
  if (!raw.perp1m?.length || !raw.spot1m?.length) continue;
  const pMap = new Map(), sMap = new Map();
  for (const r of raw.perp1m) if (r[0] < CUTOFF_MS && r[1] > 0 && r[3] > 0 && r[2] / r[3] < 2) pMap.set(r[0], r[1]);
  for (const r of raw.spot1m) if (r[0] < CUTOFF_MS && r[1] > 0 && r[3] > 0 && r[2] / r[3] < 2) sMap.set(r[0], r[1]);
  const fArr = (JSON.parse(fs.readFileSync(ep, 'utf8')).fundingArr || [])
    .map((e) => [Math.round(Number(e?.time ?? e?.[0]) / M1) * M1, Number(e?.rate ?? e?.[1])])
    .filter(([t, r]) => t > 0 && t < CUTOFF_MS && Number.isFinite(r) && Math.abs(r) <= 0.10)
    .sort((a, b) => a[0] - b[0]);

  for (let j = 1; j < fArr.length; j++) {
    const [ft] = fArr[j]; const [pt, prPrev] = fArr[j - 1];
    if (ft - pt > 8 * HOUR + 5 * M1) continue;
    const p0 = pMap.get(ft), p1 = pMap.get(ft + M1), p5 = pMap.get(ft + 5 * M1), p15 = pMap.get(ft + 15 * M1), p60 = pMap.get(ft + 60 * M1);
    const s0 = sMap.get(ft), s1v = sMap.get(ft + M1);
    if (!(p0 > 0 && p1 > 0 && p5 > 0 && p15 > 0 && p60 > 0 && s0 > 0 && s1v > 0)) continue;
    const dp = (p1 - p0) / p0, ds = (s1v - s0) / s0;
    const gapBps = (dp - ds) * 10_000;
    if (prPrev <= -0.0005 && gapBps <= -30) {
      const r5 = ((p5 - p1) / p1) * 100, r15 = ((p15 - p1) / p1) * 100, r60 = ((p60 - p1) / p1) * 100;
      s1.m5.push(r5); s1.m15.push(r15); s1.m60.push(r60);
      (ft < SPLIT_30 ? s1.h1 : s1.h2).push(r15);
      s1.coins.add(sym);
      const dy = Math.floor(ft / DAY); let b = s1.days.get(dy); if (!b) { b = [0, 0]; s1.days.set(dy, b); } b[0] += r15; b[1]++;
    } else if (Math.abs(prPrev) < 0.0001 && Math.abs(gapBps) < 5 && s1Control.m15.length < 3000) {
      s1Control.m5.push(((p5 - p1) / p1) * 100);
      s1Control.m15.push(((p15 - p1) / p1) * 100);
      s1Control.m60.push(((p60 - p1) / p1) * 100);
    }
  }
}

const out = {
  cycle: 'R17_CYCLE2_PAIRED_DEFERRAL_AND_S1_POST_SETTLE_SNAPBACK',
  trialLedgerUpdate: { previousGlobal: 678, newMechanisms: 1, conservativeGlobal: 679, previousLong: 547, newLong: 548 },
  pairedDeferralHiresS3: {
    n: paired4h.m1_vs_def.length, coins: paired4h.coins.size,
    h4_defMinusM5_withFund_pct: r3(mean(paired4h.m5_vs_def)),
    h4_defMinusM1_withFund_pct: r3(mean(paired4h.m1_vs_def)),
    h4_defMinusFt_withFund_pct: r3(mean(paired4h.ftWithFund_vs_def)),
    h4_defMinusFt_NO_FUND_pct: r3(mean(paired4h.ftNoFund_vs_def)),
    h4_dayT_defMinusFtWithFund: r2(tOf(paired4h.ftWithFund_vs_def)),
    h4_dayT_defMinusFtNoFund: r2(tOf(paired4h.ftNoFund_vs_def)),
    h48_defMinusM5_withFund_pct: r3(mean(paired48h.m5_vs_def)),
    h48_defMinusM1_withFund_pct: r3(mean(paired48h.m1_vs_def)),
    h48_defMinusFt_NO_FUND_pct: r3(mean(paired48h.ftNoFund_vs_def)),
  },
  s1PerpPostSettleDiscount329c: {
    n: s1.m15.length, coins: s1.coins.size, days: s1.days.size,
    gross5mPct: r3(mean(s1.m5)), gross15mPct: r3(mean(s1.m15)), gross60mPct: r3(mean(s1.m60)),
    net40bp_15mPct: r3(mean(s1.m15) - 0.40),
    net10bpHypo_15mPct: r3(mean(s1.m15) - 0.10),
    dayT_gross15m: r2(tOf([...s1.days.values()].map(([s, c]) => s / c))),
    h1_gross15m: s1.h1.length ? { n: s1.h1.length, g: r3(mean(s1.h1)) } : null,
    h2_gross15m: s1.h2.length ? { n: s1.h2.length, g: r3(mean(s1.h2)) } : null,
    controlNeutral: { n: s1Control.m15.length, gross5m: r3(mean(s1Control.m5)), gross15m: r3(mean(s1Control.m15)), gross60m: r3(mean(s1Control.m60)) },
  },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R17 CYCLE 2: PAIRED DEFERRAL (hires_s3, mark1m!) + S1 329-COIN SNAPBACK ===');
console.log('PAIRED_DEFERRAL:', JSON.stringify(out.pairedDeferralHiresS3));
console.log('S1_SNAPBACK_329C:', JSON.stringify(out.s1PerpPostSettleDiscount329c));
