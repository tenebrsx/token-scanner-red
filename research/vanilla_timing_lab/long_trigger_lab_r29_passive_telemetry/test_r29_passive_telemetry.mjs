/**
 * test_r29_passive_telemetry.mjs — Isolated Offline Verification Suite for R29 (updated R30 guard fixes)
 * Proves:
 *   1) Strict breadth excludes unknown `qv`/`flatBars`, fails closed to `null` (NEVER `33.3%` or snapshot fallback!)
 *   2) Non-live (`sim` / `isFallback`) skipped; 55s dedupe works; zero mutation to input feed
 *   3) Causal `oiChg1h` / `oiChg4h` computed ONLY from same-venue prior real samples (else `null`)
 *   4) Missing real spot sets `spotCvdBlend: null` & `basisPct: null` (ZERO proxy fabrication!)
 *   5) `4h` causal lookback survives 58s cadence (`251` pts > old `240` cap)
 *   6) R30 FIX: `maxDailyBytes=1` writes `0` bytes (strict pre-append cap incl. `item.gz.length`!)
 *   7) R30 FIX: exact boundary cap (`bytes + nextBytes > maxDailyBytes`) never overshoots
 *   8) R30 FIX: throwing `statfsFn` writes `0` bytes (`freeBytes === null`, `DISK_PROBE_UNAVAILABLE`) AND recovers when healthy!
 *   9) R30 FIX: non-`ENOENT` `statFn` failure fails closed (`DISK_STAT_UNAVAILABLE`)
 *  10) Low free-disk floor fails closed cleanly; `universeHealth` flags partial/missing provenance honestly
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeStrictBreadth, createR29TelemetryWriter } from '../../../src/engine/r29PassiveTelemetry.js';

const T0 = Date.UTC(2026, 11, 30, 0, 0, 0);
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r29-tel-test-'));

try {
  // 1) Strict breadth fails closed on fallback/unknowns/small universe
  assert.equal(computeStrictBreadth([{ ret24Pct: -20, quoteVolume24h: 2e6, flatBars: 0 }], { usedFallbackSnapshots: true }).flushBreadthPct, null);
  const bRows = [
    ...Array.from({ length: 20 }, (_, i) => ({ symbol: `A${i}`, ret24Pct: i < 4 ? -20 : 1, quoteVolume24h: 2e6, flatBars: 0 })),
    { symbol: 'UNK', ret24Pct: -30, quoteVolume24h: null, flatBars: 0 },
    { symbol: 'FLAT', ret24Pct: -30, quoteVolume24h: 2e6, flatBars: 7 },
    { symbol: 'ILLIQ', ret24Pct: -30, quoteVolume24h: 1e5, flatBars: 0 },
  ];
  const bm15 = computeStrictBreadth(bRows, { flushDropPct: -15 });
  assert.equal(bm15.valid, true);
  assert.equal(bm15.activeCount, 20);
  assert.equal(bm15.flushCount, 4);
  assert.equal(bm15.excludedUnknown, 1);
  assert.equal(bm15.excludedFlat, 1);
  assert.equal(bm15.excludedLowQv, 1);
  assert.equal(bm15.flushBreadthPct, 20);

  // 2) Full writer lifecycle: non-live skip, dedupe, causal 1h OI delta, null spot proxy, gzip round-trip!
  const writer = createR29TelemetryWriter({ dir: tmpDir, dedupeMs: 55_000, maxDailyBytes: 512 * 1024, minFreeDiskBytes: 1024, statfsFn: async () => ({ bavail: 10000, bsize: 4096 }) });
  assert.equal((await writer.record({ feed: { source: 'sim', snapshots: [{}] }, nowMs: T0 })).reason, 'SKIP_NON_LIVE');
  assert.equal((await writer.record({ feed: { source: 'auto', isFallback: true, snapshots: [{}] }, nowMs: T0 })).reason, 'SKIP_NON_LIVE');

  const mkFeed = (px, oi, hasSpot) => ({
    source: 'auto', isFallback: false, activeVenues: ['gate', 'binance-spot'],
    universeRows: bRows.concat([{ symbol: 'BTCUSDT', source: 'gate', price: px * 1000, ret24Pct: 1, quoteVolume24h: 1e9, flatBars: 0 }]),
    snapshots: [{ symbol: 'AAAUSDT', exchange: 'gate', price: px, change24hPct: 4, quoteVolume24h: 5e6, hasSpotData: hasSpot, spotCvdSlope: 18, perpCvdSlope: 12, perpSpotBasisPct: -0.1, hasOiData: oi !== null, oiUsd: oi, oiChangePct: 2, fundingRate: -0.0001, nextFundingTimeMs: T0 + 3600_000, dataSources: { spotCvdSource: hasSpot ? 'binance-spot' : null } }],
  });
  const feed0 = mkFeed(10, 1_000_000, false);
  const feed0Snap = JSON.stringify(feed0);
  const r0 = await writer.record({ feed: feed0, results: [{ symbol: 'AAAUSDT', state: { code: 'CHOP_NO_TRADE' } }], systemicBreadth: { activeCount: 20, flushBreadthPct: 20, regime: 'SYSTEMIC_CASCADE' }, nowMs: T0 });
  assert.equal(r0.recorded, true);
  assert.equal(r0.universeValidForVeto, false, 'Partial 1/5 venue feed without providers must NOT be validForVeto');
  assert.equal(JSON.stringify(feed0), feed0Snap, 'Must NOT mutate live feed object!');
  assert.equal((await writer.record({ feed: feed0, nowMs: T0 + 10_000 })).reason, 'DEDUPED');
  const r1 = await writer.record({ feed: mkFeed(10.5, 1_050_000, true), nowMs: T0 + 3600_000 });
  assert.equal(r1.recorded, true);
  await writer.flush();

  const buf = await fs.readFile(path.join(tmpDir, '2026-12-30.r29.jsonl.gz'));
  const lines = zlib.gunzipSync(buf).toString('utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].snapshots[0].spotCvdBlend, null);
  assert.equal(lines[0].snapshots[0].basisPct, null);
  assert.equal(lines[0].snapshots[0].oiChg1hCausal, null);
  assert.equal(lines[0].universeHealth.isPartialSource, true);
  assert.equal(lines[0].universeHealth.validForVeto, false);
  assert.equal(lines[1].snapshots[0].oiChg1hCausal, 5);
  assert.equal(lines[1].snapshots[0].spotCvdBlend, 18);
  assert.equal(lines[1].btcCtx.ret1hPct, 5);
  assert.ok(lines[1].schemaGaps.includes('NO_CLOSED_1M_SPOT_TAKER_STREAM'));
  assert.ok(lines[1].schemaGaps.includes('FLAT_BARS_24H_RANGE_PROXY_HL_ZERO'));

  // 3) 4h causal lookback survives 58s cadence (251 pts > old 240 cap!)
  const h4W = createR29TelemetryWriter({ dir: path.join(tmpDir, 'h4'), dedupeMs: 55_000, maxDailyBytes: 512 * 1024, minFreeDiskBytes: 1024, statfsFn: async () => ({ bavail: 10000, bsize: 4096 }) });
  for (let m = 0; m <= 250; m++) {
    await h4W.record({ feed: mkFeed(10, m === 0 ? 1_000_000 : 1_100_000, true), nowMs: T0 + m * 58_000, bypassDedupe: true });
    if ((m + 1) % 8 === 0) await h4W.flush();
  }
  await h4W.flush();
  const h4Lines = zlib.gunzipSync(await fs.readFile(path.join(tmpDir, 'h4', '2026-12-30.r29.jsonl.gz'))).toString('utf8').trim().split('\n').map(JSON.parse);
  assert.equal(h4Lines.length, 251);
  assert.equal(h4Lines[248].snapshots[0].oiChg4hCausal, 10);

  // 4) R30 FIX: maxDailyBytes=1 MUST write 0 bytes!
  const cap1Dir = path.join(tmpDir, 'cap1');
  let cap1Appended = 0;
  const cap1W = createR29TelemetryWriter({
    dir: cap1Dir,
    maxDailyBytes: 1,
    minFreeDiskBytes: 1024,
    statfsFn: async () => ({ bavail: 10000, bsize: 4096 }),
    appendFn: async (_fp, b) => { cap1Appended += b.length; },
  });
  await cap1W.record({ feed: mkFeed(11, 1e6, true), nowMs: T0 + 7200_000 });
  await cap1W.flush();
  assert.equal(cap1Appended, 0, 'maxDailyBytes=1 MUST write 0 bytes!');
  assert.equal(cap1W.getStatus().writtenBytes, 0);
  assert.equal(cap1W.getStatus().lastError, 'DAILY_BYTE_CAP');
  assert.equal(cap1W.getStatus().droppedByReason.DAILY_BYTE_CAP, 1);

  // 5) R30 FIX: exact pre-append boundary allows item 1 and blocks item 2 without overshooting
  const exactDir = path.join(tmpDir, 'exact');
  let exactBytes = 0;
  const exactW = createR29TelemetryWriter({
    dir: exactDir,
    maxDailyBytes: r0.bytes + 250, // fits 1 record, NOT 2
    minFreeDiskBytes: 1024,
    statfsFn: async () => ({ bavail: 10000, bsize: 4096 }),
    appendFn: async (_fp, b) => { exactBytes += b.length; },
  });
  await exactW.record({ feed: mkFeed(11, 1e6, true), nowMs: T0, bypassDedupe: true });
  await exactW.record({ feed: mkFeed(12, 1e6, true), nowMs: T0 + 60_000, bypassDedupe: true });
  await exactW.flush();
  assert.equal(exactW.getStatus().writtenCount, 1);
  assert.equal(exactW.getStatus().droppedByReason.DAILY_BYTE_CAP, 1);
  assert.ok(exactBytes <= r0.bytes + 250, `Must never overshoot cap (${exactBytes})`);

  // 6) R30 FIX: throwing statfsFn MUST write 0 bytes (fail closed), then RECOVER cleanly!
  let probeHealthy = false;
  let probeAppended = 0;
  const recW = createR29TelemetryWriter({
    dir: path.join(tmpDir, 'probe'),
    maxDailyBytes: 512 * 1024,
    minFreeDiskBytes: 1024,
    statfsFn: async () => {
      if (!probeHealthy) throw new Error('EIO_STATFS_DOWN');
      return { bavail: 10000, bsize: 4096 };
    },
    appendFn: async (_fp, b) => { probeAppended += b.length; },
  });
  await recW.record({ feed: mkFeed(11, 1e6, true), nowMs: T0, bypassDedupe: true });
  await recW.flush();
  assert.equal(probeAppended, 0, 'Throwing statfsFn MUST write 0 bytes!');
  assert.equal(recW.getStatus().freeBytes, null);
  assert.equal(recW.getStatus().lastError, 'DISK_PROBE_UNAVAILABLE');
  assert.equal(recW.getStatus().lastDiskError, 'EIO_STATFS_DOWN');
  assert.equal(recW.getStatus().droppedByReason.DISK_PROBE_UNAVAILABLE, 1);

  // Recovery when disk probe succeeds again!
  probeHealthy = true;
  await recW.record({ feed: mkFeed(12, 1e6, true), nowMs: T0 + 60_000, bypassDedupe: true });
  await recW.flush();
  assert.ok(probeAppended > 0, 'Writer must recover and resume once statfsFn is healthy');
  assert.equal(recW.getStatus().writtenCount, 1);
  assert.equal(recW.getStatus().lastError, null);
  assert.equal(recW.getStatus().lastDiskError, null);

  // 7) R30 FIX: non-ENOENT statFn failure fails closed
  let statAppended = 0;
  const statErrW = createR29TelemetryWriter({
    dir: path.join(tmpDir, 'staterr'),
    minFreeDiskBytes: 1024,
    statfsFn: async () => ({ bavail: 10000, bsize: 4096 }),
    statFn: async () => { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; },
    appendFn: async (_fp, b) => { statAppended += b.length; },
  });
  await statErrW.record({ feed: mkFeed(11, 1e6, true), nowMs: T0, bypassDedupe: true });
  await statErrW.flush();
  assert.equal(statAppended, 0);
  assert.equal(statErrW.getStatus().lastError, 'DISK_STAT_UNAVAILABLE');

  // 8) Low free-disk floor fails closed safely
  const lowDiskW = createR29TelemetryWriter({ dir: path.join(tmpDir, 'low'), minFreeDiskBytes: 10e9, statfsFn: async () => ({ bavail: 100, bsize: 4096 }) });
  await lowDiskW.record({ feed: mkFeed(11, 1e6, true), nowMs: T0 + 7200_000 });
  await lowDiskW.flush();
  assert.equal(lowDiskW.getStatus().lastError, 'LOW_FREE_DISK');

  console.log('ALL R29/R30 PASSIVE TELEMETRY GUARD TESTS PASSED! (compressed sample bytes/cycle =', r0.bytes, ')');
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
