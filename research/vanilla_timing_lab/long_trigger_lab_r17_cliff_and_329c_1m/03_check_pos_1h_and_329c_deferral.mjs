/**
 * 03_check_pos_1h_and_329c_deferral.mjs — R17 Final Torture Check:
 *   1) Dissect `POS_3bp` at `1h` settlement interval (n=85, r01=+0.617%): real or 1-coin artifact?
 *   2) Measure EXACT UTC day-clustered paired `ft+1m` deferral delta across ALL 329 coins
 *      (testing whether R16/hires_s3's +12.9..+17.7 bps free gain generalizes to 162+ coins!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DENR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/r17_cycle3_329c_deferral_and_pos1h.json';
const SPLIT_TS = Date.UTC(2026, 11, 11, 0, 0, 0);
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

const pos1h = [];
const defDays = new Map();
const def = { m5_wf: [], m1_wf: [], ft_wf: [], ft_nf: [], coins: new Set(), n: 0, h1_m1: [], h2_m1: [] };
const defExt = { m1_wf: [], ft_wf: [], ft_nf: [], days: new Map(), coins: new Set() };

const files = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).sort();
for (const f of files) {
  const sym = f.replace('.json', ''); if (isExcludedLongSym(sym)) continue;
  const ep = path.join(DENR, f); if (!fs.existsSync(ep)) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(D1M, f), 'utf8'));
  const perp = raw.perp1m || []; if (!perp.length) continue;
  const pMap = new Map();
  for (const r of perp) if (r[0] < CUTOFF_MS && r[1] > 0 && r[3] > 0 && r[2] / r[3] < 2) pMap.set(r[0], r[1]);
  const fArr = (JSON.parse(fs.readFileSync(ep, 'utf8')).fundingArr || [])
    .map((e) => [Math.round(Number(e?.time ?? e?.[0]) / M1) * M1, Number(e?.rate ?? e?.[1])])
    .filter(([t, r]) => t > 0 && t < CUTOFF_MS && Number.isFinite(r) && Math.abs(r) <= 0.10)
    .sort((a, b) => a[0] - b[0]);

  for (let j = 1; j < fArr.length; j++) {
    const [ft, frNow] = fArr[j]; const [pt, prPrev] = fArr[j - 1];
    const ivH = Math.round((ft - pt) / HOUR);
    if (ivH === 1 && prPrev >= 0.0003) {
      const p0 = pMap.get(ft), p1 = pMap.get(ft + M1), pM1 = pMap.get(ft - M1);
      if (p0 > 0 && p1 > 0 && pM1 > 0) {
        pos1h.push({ sym, ft, prevBp: prPrev * 10000, nowBp: frNow * 10000, r01: ((p1 - p0) / p0) * 100, rm1p1: ((p1 - pM1) / pM1) * 100, netAfterFund: ((p1 - p0) / p0) * 100 - frNow * 100 });
      }
    }
    if (prPrev <= -0.0005 && ivH >= 1 && ivH <= 8) {
      const pM5 = pMap.get(ft - 5 * M1), pM1 = pMap.get(ft - M1), p0 = pMap.get(ft), pDef = pMap.get(ft + M1), x4 = pMap.get(ft + 240 * M1);
      if (!(pM5 > 0 && pM1 > 0 && p0 > 0 && pDef > 0 && x4 > 0)) continue;
      // Approximate funding cash (mark1m unavailable in 30d_enriched -> ft open proxy!)
      const rOf = (ep, xp, incF) => ((xp - ep) / ep) * 100 + (incF ? -(p0 / ep) * frNow * 100 : 0);
      const dm5 = rOf(pDef, x4, false) - rOf(pM5, x4, true);
      const dm1 = rOf(pDef, x4, false) - rOf(pM1, x4, true);
      const dftw = rOf(pDef, x4, false) - rOf(p0, x4, true);
      const dftn = rOf(pDef, x4, false) - rOf(p0, x4, false);
      def.n++; def.coins.add(sym);
      def.m5_wf.push(dm5); def.m1_wf.push(dm1); def.ft_wf.push(dftw); def.ft_nf.push(dftn);
      (ft < SPLIT_TS ? def.h1_m1 : def.h2_m1).push(dm1);
      const dy = Math.floor(ft / DAY);
      let b = defDays.get(dy); if (!b) { b = [0, 0, 0, 0, 0]; defDays.set(dy, b); }
      b[0] += dm5; b[1] += dm1; b[2] += dftw; b[3] += dftn; b[4]++;
      if (prPrev <= -0.0020) {
        defExt.m1_wf.push(dm1); defExt.ft_wf.push(dftw); defExt.ft_nf.push(dftn); defExt.coins.add(sym);
        let eb = defExt.days.get(dy); if (!eb) { eb = [0, 0, 0]; defExt.days.set(dy, eb); }
        eb[0] += dm1; eb[1] += dftw; eb[2]++;
      }
    }
  }
}

const posByCoin = {};
for (const x of pos1h) { (posByCoin[x.sym] ||= []).push(x); }
const posSummary = {
  n: pos1h.length, coins: Object.keys(posByCoin).length,
  avgR01: r3(mean(pos1h.map((x) => x.r01))),
  avgFundPaidPct: r3(mean(pos1h.map((x) => -x.nowBp / 100))),
  avgNet01AfterFund: r3(mean(pos1h.map((x) => x.netAfterFund))),
  h1: pos1h.filter((x) => x.ft < SPLIT_TS).length ? r3(mean(pos1h.filter((x) => x.ft < SPLIT_TS).map((x) => x.r01))) : null,
  h2: pos1h.filter((x) => x.ft >= SPLIT_TS).length ? r3(mean(pos1h.filter((x) => x.ft >= SPLIT_TS).map((x) => x.r01))) : null,
  byCoin: Object.entries(posByCoin).map(([s, a]) => ({ sym: s, n: a.length, r01: r3(mean(a.map((x) => x.r01))), fundPaid: r3(mean(a.map((x) => -x.nowBp / 100))) })).sort((a, b) => b.n - a.n),
};

const dVals = [...defDays.values()];
const out = {
  pos3bp_1h_autopsy: posSummary,
  deferral329c_allNeg5bp_4h: {
    n: def.n, coins: def.coins.size, days: defDays.size,
    defMinusM5_wf: r3(mean(def.m5_wf)), dayT_m5: r2(tOf(dVals.map((b) => b[0] / b[4]))),
    defMinusM1_wf: r3(mean(def.m1_wf)), dayT_m1: r2(tOf(dVals.map((b) => b[1] / b[4]))),
    defMinusFt_wf: r3(mean(def.ft_wf)), dayT_ft_wf: r2(tOf(dVals.map((b) => b[2] / b[4]))),
    defMinusFt_NO_FUND: r3(mean(def.ft_nf)), dayT_ft_nf: r2(tOf(dVals.map((b) => b[3] / b[4]))),
    h1_defMinusM1: r3(mean(def.h1_m1)), h2_defMinusM1: r3(mean(def.h2_m1)),
  },
  deferral329c_extreme20bp_4h: {
    n: defExt.m1_wf.length, coins: defExt.coins.size, days: defExt.days.size,
    defMinusM1_wf: r3(mean(defExt.m1_wf)), dayT_m1: r2(tOf([...defExt.days.values()].map((b) => b[0] / b[2]))),
    defMinusFt_wf: r3(mean(defExt.ft_wf)), dayT_ft_wf: r2(tOf([...defExt.days.values()].map((b) => b[1] / b[2]))),
    defMinusFt_NO_FUND: r3(mean(defExt.ft_nf)),
  },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('POS_3bp_1H:', JSON.stringify(posSummary));
console.log('DEFERRAL_329C_ALL_NEG5:', JSON.stringify(out.deferral329c_allNeg5bp_4h));
console.log('DEFERRAL_329C_EXTREME20:', JSON.stringify(out.deferral329c_extreme20bp_4h));
