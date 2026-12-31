/**
 * cycle2_pathway_a_showdown.mjs — R14 Cycle 2: Destroy R11A & Fair Matched-ARL0 Showdown
 * for Pathway A (winSize=48, guardGap=6, warmup=10)
 *
 * Calibrates each detector's threshold `h` so its WORST-CASE ARL0 on AR1_075 is ~1,000 bars
 * (fair matched false-alarm budget — zero raw-h cheating!), then evaluates:
 *   - Nulls: IID, AR1_075, AR1_085 (brutal intraday persistence!), STUDENT_T3, CRYPTO_HELL
 *   - Signals: FAST_1_0, MED_0_6, SLOW_0_3, DEC8_0_8, SPIKE_1BAR
 *
 * Bounded CPU/RAM (<64MB heap, <80MB RSS, ~5-10s). Zero market/network/pilot reads.
 */
import fs from 'node:fs';
import { makeRng, mean, r2 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { createChangepointDetectorR9 } from '../long_trigger_lab_r9_first_principles/lab_r9.mjs';
import { createDetectorR11 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';

const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r14_roadmap_cycles/cycle2_pathway_a_results.json';
const randNorm = (rng) => Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
const randT3 = (rng) => {
  const z = randNorm(rng);
  const c = randNorm(rng) ** 2 + randNorm(rng) ** 2 + randNorm(rng) ** 2;
  return (z / Math.sqrt(Math.max(c / 3, 1e-6))) * 0.577; // unit-ish scale
};

const SPECS = [
  { name: 'R9D_MSSD_SR_NW4', mk: (h) => createChangepointDetectorR9({ arch: 'R9D_MSSD_SR', winSize: 48, guardGap: 6, warmup: 10, nwLag: 4, thresholdH: h }) },
  { name: 'R11A_NW4', mk: (h) => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', winSize: 48, guardGap: 6, warmup: 10, nwLag: 4, thresholdH: h }) },
  { name: 'R14A_NW8', mk: (h) => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', winSize: 48, guardGap: 6, warmup: 10, nwLag: 8, thresholdH: h }) },
  { name: 'R14B_NW12', mk: (h) => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', winSize: 48, guardGap: 6, warmup: 10, nwLag: 12, thresholdH: h }) },
];

function evalNull(mkFn, mode, nStreams = 28, nBars = 360, seedBase = 1000) {
  let bars = 0, fa = 0;
  for (let s = 0; s < nStreams; s++) {
    const rng = makeRng(seedBase + s * 7919);
    const det = mkFn();
    let x = 0, sig = 0.5;
    for (let t = 0; t < nBars; t++) {
      const eps = randNorm(rng);
      let u = 0;
      if (mode === 'IID') u = 0.5 * eps;
      else if (mode === 'AR1_075') { x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * eps; u = 0.5 * x; }
      else if (mode === 'AR1_085') { x = 0.85 * x + Math.sqrt(1 - 0.85 * 0.85) * eps; u = 0.5 * x; }
      else if (mode === 'STUDENT_T3') u = 0.5 * randT3(rng);
      else if (mode === 'CRYPTO_HELL') {
        const z = rng() < 0.03 ? (rng() < 0.5 ? 1 : -1) * 3.0 : eps;
        sig = Math.sqrt(0.05 + 0.15 * x * x + 0.75 * sig * sig);
        x = 0.65 * x + sig * z * 0.5;
        u = x;
      }
      const r = det.step(u);
      if (r.ready) { bars++; if (r.fired) fa++; }
    }
  }
  return { fa, bars, arl0: fa > 0 ? Math.round(bars / fa) : bars };
}

// Binary search h on AR1_075 targeting ARL0 ≈ 1000 (uses dedicated calibration seed=5000, evaluated on seed=9000!)
function calibrateH(spec, targetArl0 = 1000) {
  let lo = 1.0, hi = 12.0;
  let bestH = hi, bestDiff = Infinity;
  for (let it = 0; it < 12; it++) {
    const mid = (lo + hi) / 2;
    const res = evalNull(() => spec.mk(mid), 'AR1_075', 24, 340, 5000);
    const diff = Math.abs(res.arl0 - targetArl0);
    if (diff < bestDiff) { bestDiff = diff; bestH = mid; }
    if (res.arl0 < targetArl0) lo = mid;
    else hi = mid;
  }
  return Number(bestH.toFixed(2));
}

function evalSig(mkFn, sc, nStreams = 50, seedBase = 30000) {
  let hits = 0;
  const delays = [];
  for (let s = 0; s < nStreams; s++) {
    const rng = makeRng(seedBase + s * 6151);
    const det = mkFn();
    // 64-bar quiet warmup
    for (let t = 0; t < 64; t++) det.step(0.5 * randNorm(rng));
    for (let d = 1; d <= 50; d++) {
      let sh = 0;
      if (sc === 'FAST_1_0') sh = 1.0;
      else if (sc === 'MED_0_6') sh = 0.6;
      else if (sc === 'SLOW_0_3') sh = 0.3;
      else if (sc === 'DEC8_0_8') sh = d <= 8 ? 0.8 : 0;
      else if (sc === 'SPIKE_1BAR') sh = d === 1 ? 1.2 : 0;
      if (det.step(sh + 0.5 * randNorm(rng)).fired) { hits++; delays.push(d); break; }
    }
  }
  return { recallPct: r2((hits / nStreams) * 100), meanDelay: delays.length ? r2(mean(delays)) : null };
}

console.log('=== R14 CYCLE 2: MATCHED-ARL0 (~1000 on AR1_075, held-out eval seeds) ===');
const results = {};
for (const spec of SPECS) {
  const h = calibrateH(spec, 1000);
  const nulls = {};
  for (const m of ['IID', 'AR1_075', 'AR1_085', 'STUDENT_T3', 'CRYPTO_HELL']) nulls[m] = evalNull(() => spec.mk(h), m, 28, 360, 9000);
  const sigs = {};
  for (const sc of ['FAST_1_0', 'MED_0_6', 'SLOW_0_3', 'DEC8_0_8', 'SPIKE_1BAR']) sigs[sc] = evalSig(() => spec.mk(h), sc, 50, 30000);
  results[spec.name] = { h, nulls, sigs };
  console.log(`${spec.name.padEnd(16)} h=${h.toFixed(2)} | IID=${String(nulls.IID.arl0).padStart(4)} AR75=${String(nulls.AR1_075.arl0).padStart(4)} AR85=${String(nulls.AR1_085.arl0).padStart(4)} t3=${String(nulls.STUDENT_T3.arl0).padStart(4)} HELL=${String(nulls.CRYPTO_HELL.arl0).padStart(4)} | FAST=${sigs.FAST_1_0.recallPct}%/${sigs.FAST_1_0.meanDelay} MED=${sigs.MED_0_6.recallPct}%/${sigs.MED_0_6.meanDelay} SLOW=${sigs.SLOW_0_3.recallPct}%/${sigs.SLOW_0_3.meanDelay} DEC8=${sigs.DEC8_0_8.recallPct}% 1BAR=${sigs.SPIKE_1BAR.recallPct}%`);
}
fs.writeFileSync(OUT, JSON.stringify({ cycle: 'R14_CYCLE2_PATHWAY_A_MATCHED_ARL0', results }, null, 2) + '\n');
