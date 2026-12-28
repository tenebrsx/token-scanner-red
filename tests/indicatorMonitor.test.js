import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getIndicatorMonitorSnapshot,
  recordIndicatorMonitorScan
} from '../src/engine/indicatorMonitor.js';

test('indicatorMonitor records distinct calls, dedupes via cooldown, and grades 1h/4h/12h returns', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ind-mon-test-'));
  const storePath = path.join(tmpDir, 'monitor.json');
  const tapeDir = path.join(tmpDir, 'tape');
  try {
    const t0 = Date.UTC(2026, 11, 27, 0, 0, 0);
    const token0 = {
      symbol: 'MONUSDT',
      price: 100,
      convictionScore: 78,
      state: { code: 'NEAR_EXHAUSTION' },
      metrics: { fundingRatePct: -0.4 },
      meanReversion: { stage: 'TRIGGER_READY', score: 82 },
      squeezeSurge15m: { enter: false, score: 0, tier75: false, ret15Pct: 1 }
    };

    // Initial scan logs 2 distinct calls (MR_TRIGGER_READY + NEAR_EXHAUSTION)
    await recordIndicatorMonitorScan('binance', [token0], { storePath, nowMs: t0 });
    // Duplicate 5m later should be deduped by 12h cooldown
    await recordIndicatorMonitorScan('binance', [{ ...token0, price: 99 }], { storePath, nowMs: t0 + 300_000 });

    let snap = await getIndicatorMonitorSnapshot({ storePath, tapeDir });
    assert.equal(snap.totalCalls, 2);

    // 1h later: price dropped to 96 (-4%)
    await recordIndicatorMonitorScan('binance', [{ ...token0, price: 96, state: { code: 'CHOP_NO_TRADE' }, meanReversion: null }], {
      storePath,
      nowMs: t0 + 3_600_000
    });
    // 4h later: price dropped to 94 (-6%)
    await recordIndicatorMonitorScan('binance', [{ ...token0, price: 94, state: { code: 'CHOP_NO_TRADE' }, meanReversion: null }], {
      storePath,
      nowMs: t0 + 4 * 3_600_000
    });
    // 12h later: price dropped to 92 (-8%)
    await recordIndicatorMonitorScan('binance', [{ ...token0, price: 92, state: { code: 'CHOP_NO_TRADE' }, meanReversion: null }], {
      storePath,
      nowMs: t0 + 12 * 3_600_000
    });

    snap = await getIndicatorMonitorSnapshot({ storePath, tapeDir });
    const trig = snap.indicators.find((i) => i.key === 'MR_TRIGGER_READY');
    assert.equal(trig.totalCalls, 1);
    assert.equal(trig.pending, 0);
    assert.equal(trig.h1.hitPct, 100);
    assert.equal(trig.h1.avgRetPct, -4);
    assert.equal(trig.h4.hitPct, 100);
    assert.equal(trig.h4.avgRetPct, -6);
    assert.equal(trig.h12.hitPct, 100);
    assert.equal(trig.h12.avgRetPct, -8);
    assert.equal(trig.hist12hHitPct, 61.8);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
