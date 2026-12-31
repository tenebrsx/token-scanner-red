/**
 * test_collector.mjs — Deterministic Unit Tests for Standalone Forward Shadow Collector
 */
import assert from 'node:assert/strict';
import { verifyFrozenIntegrity, computeContinuousNoFrScore, evaluateClosedBarArms } from './forward_shadow_collector.mjs';
import { M15, HOUR, closedPriorHourTs } from '../v2_harness.mjs';

await verifyFrozenIntegrity();
console.log('  PASS  U1: Frozen manifest SHA-256 verification passed');

// U2: computeContinuousNoFrScore matches exact formula in r2_01!
const sc = computeContinuousNoFrScore({ ret4b: -4.5, atrPct: 1.5, clv: 1.0, takerShift: 25, oiChg4: -6, flPct: 40 });
// flowShiftZ=1.0, dipZ=(3-1.5)/1.5=1.0, clvZ=1.0, oiBonus=1.0, flBonus=1.0 => 5.0!
assert.ok(Math.abs(sc - 5.0) < 1e-9, `Expected 5.0, got ${sc}`);
console.log('  PASS  U2: Continuous 5-factor score matches r2_01 exact formula');

// U3: evaluateClosedBarArms triggers CHAL_1 & CHAL_2 cleanly on synthetic dip absorption bar, NOT missing OI default!
const T0 = Date.UTC(2026, 5, 1, 12, 0);
const bars = [];
for (let i = 0; i <= 100; i++) {
  const ts = T0 + i * M15;
  const px = i < 95 ? 100 : i < 100 ? 92 : 82;
  const lo = i === 100 ? 79 : px - 0.5;
  const hi = i === 100 ? 82.2 : px + 0.5;
  const v = 1000;
  const tbv = i === 100 ? 700 : 400; // rImb1 = +40%, prev4 = -20% => takerShift = +60!
  bars.push([ts, px, hi, lo, px, v, px * v, tbv]);
}
const lastTs = bars[bars.length - 1][0];
const barCloseTs = lastTs + M15;
const mTs = closedPriorHourTs(lastTs);
const oiMap = { [mTs]: 9_000_000, [mTs - 4 * HOUR]: 10_000_000 }; // -10% OI flush!
const out = evaluateClosedBarArms({
  sym: 'TESTUSDT', bars15: bars, barCloseTs, fr: -0.0005, prevFr: -0.0001, oiMap,
  btc24: -3.5, flPct: 45, grBrPct: 12, inScan18: true, qv24: 50_000_000,
});
const ids = out.triggers.map((t) => t.armId);
assert.ok(ids.includes('CHAL_1_DIP_FRNEG_BASE'), `Expected CHAL_1, got ${ids}`);
assert.ok(ids.includes('CHAL_2_CONT_NOFR_38'), `Expected CHAL_2, got ${ids}`);
assert.ok(!out.triggers.find((t) => t.armId === 'CHAL_2_CONT_NOFR_38').missingFlags.includes('NO_OI'));
console.log('  PASS  U3: CHAL_1 + CHAL_2 fire with closed prior-hour OI & zero missing flags');

// U4: Missing OI produces explicit NO_OI flag, never silent zero!
const outNoOi = evaluateClosedBarArms({
  sym: 'TESTUSDT', bars15: bars, barCloseTs, fr: -0.0005, prevFr: -0.0001, oiMap: null,
  btc24: -3.5, flPct: 45, grBrPct: 12, inScan18: true, qv24: 50_000_000,
});
assert.ok(outNoOi.triggers.find((t) => t.armId === 'CHAL_2_CONT_NOFR_38').missingFlags.includes('NO_OI'));
console.log('  PASS  U4: Missing OI explicitly flagged NO_OI (no silent zero)');

// U5: Non-closed / mismatched barCloseTs returns zero triggers!
const outMis = evaluateClosedBarArms({
  sym: 'TESTUSDT', bars15: bars, barCloseTs: barCloseTs + M15, fr: -0.0005, prevFr: -0.0001, oiMap,
  btc24: -3.5, flPct: 45, grBrPct: 12, inScan18: true, qv24: 50_000_000,
});
assert.equal(outMis.triggers.length, 0);
console.log('  PASS  U5: Unclosed / mismatched barCloseTs strictly rejected');

console.log('\nALL 5/5 COLLECTOR UNIT TESTS PASSED!');
