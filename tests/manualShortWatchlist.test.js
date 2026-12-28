import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeWatchSymbol,
  loadManualShortWatchlist,
  addManualShortWatch,
  removeManualShortWatch,
  restoreDismissedShortWatches,
  serializeWatchlist
} from '../src/engine/manualShortWatchlist.js';

test('manualShortWatchlist normalizes, adds, updates, removes, dismisses, and restores cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-wl-'));
  const storePath = path.join(tmpDir, 'manual_short_watchlist.json');

  assert.equal(normalizeWatchSymbol('btc'), 'BTCUSDT');
  assert.equal(normalizeWatchSymbol('sol_usdt'), 'SOLUSDT');
  assert.equal(normalizeWatchSymbol('ETHUSDT'), 'ETHUSDT');

  // Empty load
  const s0 = serializeWatchlist(await loadManualShortWatchlist(storePath));
  assert.equal(s0.items.length, 0);
  assert.equal(s0.dismissed.length, 0);

  // Add manual entry
  const s1 = await addManualShortWatch({
    symbol: 'sol',
    source: 'mexc',
    price: 150,
    note: 'watching top',
    storePath
  });
  assert.equal(s1.items.length, 1);
  assert.equal(s1.items[0].symbol, 'SOLUSDT');
  assert.equal(s1.items[0].source, 'mexc');
  assert.equal(s1.items[0].addedPrice, 150);

  // Dismiss an auto-armed symbol (does not affect manual items)
  const nowMs = Date.now();
  const s2 = await removeManualShortWatch({
    symbol: 'BIGTIME',
    kind: 'auto',
    storePath,
    nowMs
  });
  assert.equal(s2.items.length, 1);
  assert.equal(s2.dismissed.length, 1);
  assert.equal(s2.dismissed[0].symbol, 'BIGTIMEUSDT');

  // Re-adding a dismissed symbol makes it visible again
  const s3 = await addManualShortWatch({ symbol: 'BIGTIME', source: 'binance', price: 0.05, storePath });
  assert.equal(s3.items.length, 2);
  assert.equal(s3.dismissed.length, 0);

  // Remove manual item
  const s4 = await removeManualShortWatch({ symbol: 'SOL', kind: 'manual', storePath });
  assert.equal(s4.items.length, 1);
  assert.equal(s4.items[0].symbol, 'BIGTIMEUSDT');

  // Dismiss & restore all
  await removeManualShortWatch({ symbol: 'TRUTH', kind: 'auto', storePath, nowMs });
  const s5 = await restoreDismissedShortWatches({ storePath });
  assert.equal(s5.dismissed.length, 0);

  await fs.rm(tmpDir, { recursive: true, force: true });
});
