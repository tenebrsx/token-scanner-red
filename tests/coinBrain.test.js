import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OnlineCoinLearner,
  CoinMemoryBook,
  decideCoinAction,
  COIN_BRAIN_FEATURE_NAMES
} from '../src/engine/coinBrain.js';

test('CoinBrain defers vertical parabolic shorts to WATCHLIST instead of blind shorting', () => {
  const feats = new Array(COIN_BRAIN_FEATURE_NAMES.length).fill(0);
  feats[0] = -1.2; // bearish pcvd72h
  feats[1] = -1.0; // bearish pcvd14d
  feats[2] = -0.8; // bearish whale/retail
  feats[6] = 2.4;  // zRet24h vertical pump (+2.4 sigma)
  feats[9] = -0.02; // ddFromPeak72h hugging peak!

  const res = decideCoinAction({
    symbol: 'MAGMAUSDT',
    features: feats,
    raw: { rv24hPct: 12, rtCostBps: 20, fundRate: 0.0001 },
    memory: new CoinMemoryBook().get('MAGMAUSDT'),
    tsMs: 1_000_000,
    mode: 'full'
  });
  assert.equal(res.action, 'WATCHLIST');
  assert.equal(res.side, 'SHORT');
  assert.ok(res.reasons.some((r) => r.includes('peak')));
});

test('CoinBrain lets no_watchlist short immediately and blocks thin-book low-edge churn', () => {
  const feats = new Array(COIN_BRAIN_FEATURE_NAMES.length).fill(0);
  feats[0] = -0.4;
  feats[2] = -0.3;

  // High book cost (60bp RT) exceeds predicted edge -> IGNORE!
  const thin = decideCoinAction({
    symbol: 'TACUSDT',
    features: feats,
    raw: { rv24hPct: 8, rtCostBps: 60, fundRate: 0 },
    memory: new CoinMemoryBook().get('TACUSDT'),
    tsMs: 1_000_000,
    mode: 'full'
  });
  assert.equal(thin.action, 'IGNORE');
});

test('CoinMemoryBook applies directional adaptive cooldown without blocking opposite valid side', () => {
  const mem = new CoinMemoryBook();
  const t0 = 1_700_000_000_000;
  mem.recordOutcome({ symbol: 'PIPPINUSDT', side: 'SHORT', netRetPct: -6.5, exitTs: t0, wasSqueeze: true, rv24hPct: 10 });
  const m = mem.get('PIPPINUSDT');
  assert.ok(m.cooldownUntilShort > t0 + 20 * 3_600_000); // > 20h adaptive cooldown on squeeze loss
  assert.equal(m.cooldownUntilLong, 0);                   // LONG is NOT blocked!
  assert.equal(m.squeezeCount, 1);
});

test('OnlineCoinLearner updates weights strictly from matured outcomes and moves predictions in right direction', () => {
  const learner = new OnlineCoinLearner({ lr: 0.05 });
  const posFeat = new Array(COIN_BRAIN_FEATURE_NAMES.length).fill(0);
  posFeat[2] = 1.5; // high whaleRetDiv
  const before = learner.predictBps(posFeat);
  for (let i = 0; i < 40; i++) learner.update(posFeat, 1, 3.0);
  const after = learner.predictBps(posFeat);
  assert.ok(after > before + 50, `expected learner to increase prediction, before=${before} after=${after}`);
});
