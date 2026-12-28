import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCleanBarWindow,
  computeParkinsonVol,
  computeYangZhangVol,
  computeWilderRsi,
  computeRobustMadZ,
  computeKaufmanER,
  computeSignedVolImpulse,
  computeOlsBetaResidual,
  computeAmihudIlliq,
  computeSystemicBreadth,
  normCdf,
  normInv,
  computeDeflatedSharpeRatio,
  assessSkewTrap
} from '../src/engine/mathIndicators.js';

function approx(actual, expected, tol, msg) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg}: expected ${expected} ± ${tol}, got ${actual}`
  );
}

test('Parkinson volatility recovers exact analytical constant for uniform H/L ratio', () => {
  // If every bar has H/L = e^0.02, then ln(H/L) = 0.02 -> sigma_PK = 100 * 0.02 / sqrt(4 ln 2)
  const ratio = Math.exp(0.02);
  const bars = Array.from({ length: 24 }, (_, i) => ({
    time: i * 3600_000,
    open: 100,
    high: 100 * ratio,
    low: 100,
    close: 100 * Math.sqrt(ratio),
    volume: 1000,
    quoteVol: 100_000
  }));
  const expected = (0.02 / Math.sqrt(4 * Math.LN2)) * 100;
  approx(computeParkinsonVol(bars, 24), expected, 1e-9, 'Parkinson constant');
});

test('Yang-Zhang volatility matches close-to-close synthetic vol on driftless zero-gap bars', () => {
  // Deterministic alternating ±1% open-to-close, H=max(O,C), L=min(O,C), no overnight gaps
  const bars = [{ time: 0, open: 100, high: 100, low: 100, close: 100, volume: 100, quoteVol: 10_000 }];
  let p = 100;
  for (let i = 1; i <= 48; i++) {
    const r = i % 2 === 0 ? 0.01 : -0.01;
    const o = p;
    const c = o * Math.exp(r);
    bars.push({ time: i * 3600_000, open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, volume: 100, quoteVol: 10_000 });
    p = c;
  }
  const yz = computeYangZhangVol(bars, 48);
  // Exact closed form when ro=0 & H=max(O,C), L=min(O,C) (rsVar=0):
  // k = 0.34 / (1.34 + 49/47), sample var of alternating ±0.01 (N=48) = 48 * 0.0001 / 47
  const k = 0.34 / (1.34 + 49 / 47);
  const cVar = (48 * 0.01 * 0.01) / 47;
  const expectedYz = Math.sqrt(k * cVar) * 100;
  approx(yz, expectedYz, 1e-9, 'Yang-Zhang exact analytical value');
  // Must return 0 for completely flat bars
  const flat = Array.from({ length: 50 }, (_, i) => ({ time: i, open: 10, high: 10, low: 10, close: 10, volume: 10, quoteVol: 100 }));
  assert.equal(computeYangZhangVol(flat, 48), 0);
});

test('Wilder RMA-14 RSI matches exact hand-verified textbook progression', () => {
  // Classic rising-then-pullback series (15 closes -> exact 1st Wilder step + 1 recursive step)
  const closes = [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 110];
  // First 14 diffs: all +1 -> avgG=1, avgL=0. Step 15 diff: -4 -> avgG=13/14, avgL=4/14 -> RS=13/4=3.25 -> RSI = 100 - 100/4.25
  const expected = 100 - 100 / (1 + 13 / 4);
  approx(computeWilderRsi(closes, 14), expected, 1e-9, 'Wilder RSI-14');
  // Pure flat -> 50; pure up -> 100
  assert.equal(computeWilderRsi(Array(20).fill(50), 14), 50);
  assert.equal(computeWilderRsi(Array.from({ length: 20 }, (_, i) => 50 + i), 14), 100);
});

test('MAD Robust Z-score is immune to single extreme kurtosis outlier unlike population Z-score', () => {
  // 9x 99, 9x 101, 1x 600, 1x 102 -> sorted[9..10] = 101, 101 -> median = 101
  // |dev| = 9x 0, 1x 1, 9x 2, 1x 499 -> sorted[9..10] = 1, 2 -> MAD = 1.5
  const vals = [99, 101, 99, 101, 99, 101, 99, 101, 99, 101, 99, 101, 99, 101, 99, 101, 99, 101, 600, 102];
  const madZ = computeRobustMadZ(vals, 20);
  approx(madZ, (102 - 101) / (1.4826 * 1.5), 1e-9, 'MAD-Z exact analytical value');
  // Compare pop std Z-score which collapses negative due to the single +600 spike!
  const mean = vals.reduce((a, v) => a + v, 0) / vals.length;
  const popSd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length);
  const popZ = (102 - mean) / popSd;
  assert.ok(madZ > 0.4 && popZ < 0, `Pop-Z distorted negative (${popZ}) while MAD-Z stayed positive (${madZ})`);
});

test('OLS Rolling Beta recovers exact linear synthetic beta and zero log-residual', () => {
  // Asset log-return = 1.8 * BTC log-return exactly
  const btc = [100];
  const asset = [50];
  for (let i = 1; i <= 48; i++) {
    const rb = (i % 3 === 0 ? -0.02 : 0.015) + (i % 5 === 0 ? 0.01 : 0);
    btc.push(btc[i - 1] * Math.exp(rb));
    asset.push(asset[i - 1] * Math.exp(1.8 * rb));
  }
  const out = computeOlsBetaResidual(asset, btc, 48);
  approx(out.beta, 1.8, 1e-9, 'OLS beta recovery');
  approx(out.logResidualPct, 0, 1e-9, 'Exact zero log-return residual');
});

test('Kaufman ER, Signed Vol Impulse, Amihud ILLIQ, and Clean Bar Hygiene behave identically to spec', () => {
  const straightUp = Array.from({ length: 25 }, (_, i) => 100 + i);
  approx(computeKaufmanER(straightUp, 24), 1.0, 1e-9, 'Straight trend ER=1');
  const pureChop = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? 100 : 102));
  approx(computeKaufmanER(pureChop, 24), 0.0, 1e-9, 'Pure chop ER=0');

  // Seller-closed 4x volume bar -> CLV=-1, log2(4)=2 -> -2
  approx(computeSignedVolImpulse({ open: 105, high: 110, low: 100, close: 100 }, 4), -2.0, 1e-9, 'SVI bearish');
  // Buyer-closed 2x volume bar -> CLV=+1, log2(2)=1 -> +1
  approx(computeSignedVolImpulse({ open: 100, high: 110, low: 100, close: 110 }, 2), 1.0, 1e-9, 'SVI bullish');

  const amihud = computeAmihudIlliq(
    Array.from({ length: 25 }, (_, i) => ({ time: i, open: 100, high: 101, low: 99, close: i % 2 === 0 ? 100 : 101, volume: 1000, quoteVol: 1_000_000 })),
    24
  );
  assert.ok(Number.isFinite(amihud) && amihud > -1 && amihud < 1, `Amihud expected near ~0, got ${amihud}`);

  // Hygiene gate rejects >=6 flat bars and accepts active liquid bars
  const frozen = Array.from({ length: 24 }, (_, i) => ({ time: i, open: 1, high: 1, low: 1, close: 1, volume: 100, quoteVol: 200_000 }));
  assert.equal(isCleanBarWindow(frozen).clean, false);
  assert.equal(isCleanBarWindow(frozen).reason, 'too_many_flat_bars');
  const healthy = Array.from({ length: 24 }, (_, i) => ({ time: i, open: 1, high: 1.02, low: 0.99, close: 1.01, volume: 50_000, quoteVol: 60_000 }));
  assert.equal(isCleanBarWindow(healthy).clean, true);
});

test('Systemic Breadth, Skew-Trap guard, Normal CDF/Inverse, and DSR pass analytical checks', () => {
  const rows = [
    { symbol: 'A', ret24Pct: -20, quoteVol24h: 2_000_000, flatBars: 0 },
    { symbol: 'B', ret24Pct: -18, quoteVol24h: 2_000_000, flatBars: 0 },
    { symbol: 'C', ret24Pct: -5, quoteVol24h: 2_000_000, flatBars: 0 },
    { symbol: 'D', ret24Pct: 3, quoteVol24h: 2_000_000, flatBars: 0 },
    { symbol: 'DEAD', ret24Pct: -50, quoteVol24h: 10_000, flatBars: 0 } // filtered out!
  ];
  const br = computeSystemicBreadth(rows);
  assert.equal(br.activeCount, 4);
  assert.equal(br.down15Count, 2);
  assert.equal(br.flushBreadthPct, 50);
  assert.equal(br.regime, 'SYSTEMIC_CASCADE');

  // Skew trap fires when overboughtMR >= 80 outside cascade
  assert.equal(assessSkewTrap({ overboughtMR: 85, flushBreadthPct: 2 }).isSkewTrap, true);
  assert.equal(assessSkewTrap({ overboughtMR: 85, flushBreadthPct: 20 }).isSkewTrap, false);

  // Normal CDF/Inverse round-trip accuracy
  approx(normCdf(0), 0.5, 1e-6, 'normCdf(0)');
  approx(normCdf(1.959964), 0.975, 1e-5, 'normCdf(1.96)');
  approx(normInv(normCdf(1.5)), 1.5, 1e-4, 'normInv round-trip');

  // DSR penalizes multiple testing: same positive series has lower DSR at M=200 than M=1
  const rets = Array.from({ length: 365 }, (_, i) => (i % 5 === 0 ? 0.025 : i % 5 === 1 ? -0.01 : 0.002));
  const d1 = computeDeflatedSharpeRatio(rets, { numTrials: 1 });
  const d200 = computeDeflatedSharpeRatio(rets, { numTrials: 200 });
  assert.ok(d1.dsr > d200.dsr, `Expected DSR(M=1)=${d1.dsr} > DSR(M=200)=${d200.dsr}`);
  approx(d1.sr0Ann, 0, 1e-9, 'M=1 null SR0=0');
  assert.ok(d200.sr0Ann > 2.0, `Expected high M=200 null SR0 over 365d, got ${d200.sr0Ann}`);
});
