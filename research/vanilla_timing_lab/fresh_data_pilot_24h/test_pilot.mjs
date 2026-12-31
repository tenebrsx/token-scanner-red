/**
 * Comprehensive deterministic fixture unit tests for fresh_data_pilot_24h (v1.1 hardened).
 * ZERO live network calls, ZERO pilot launch, tiny fixtures only (<=64MB heap / <=128MB RSS).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_LIMITS,
  getEffectiveActiveLimit,
  parseDfAvailGiB,
  parseMemFreePct,
  parseSwapFreeGiB,
  evaluateHostGuards,
  createDeadlineGuard,
  clampTimeoutMs,
  checkPreWriteBudget,
  checkFreshRunDir,
  evaluateRateLimitResponse,
  computeBackoffMs,
  acquireLock,
  verifyLockOwner,
  releaseLock,
  assertWritesAuthorized
} from './lib/guards.mjs';
import {
  BinanceDiffBook,
  OkxDiffBook,
  BybitDiffBook,
  computeBookBands
} from './lib/orderbook.mjs';
import {
  buildEnvelope,
  validateKline1m,
  validateFundingSettle,
  buildUnsupportedRecord,
  BoundedDeduper,
  FlowMinuteAggregator,
  LiquidationThrottler
} from './lib/schema.mjs';
import { PilotStorage, sha256Hex } from './lib/storage.mjs';
import { PilotCollector } from './collector.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const COLLECTOR = path.join(__dirname, 'collector.mjs');
const PREREG_V1_1 = JSON.parse(fs.readFileSync(path.join(__dirname, 'PREREG_PILOT_24H_v1_1.json'), 'utf8'));

function makeTmpDir(prefix = 'pilot_test_') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function healthyHost() {
  return {
    checkedAtMs: 1_800_000_000_000,
    freeDiskGiB: 12.0,
    memFreePct: 45,
    freeSwapGiB: 1.5,
    heapUsedBytes: 10_000_000,
    heapTotalBytes: 20_000_000,
    rssBytes: 50_000_000,
    errors: []
  };
}

function mockResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? headers[k] ?? null },
    json: async () => data
  };
}

test('simulated time & absolute 24h deadline (wall and monotonic jump)', () => {
  const startWall = 1_800_000_000_000;
  const startMono = 10_000_000_000n;
  const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: startMono, maxElapsedMs: 86_400_000 });

  assert.equal(dl.check(startWall + 86_399_999, startMono + 86_399_999_000_000n).ok, true);
  assert.equal(dl.check(startWall + 86_400_000, startMono + 10_000_000_000n).reason, 'DEADLINE_WALL_REACHED');
  // Clock rolled backward, monotonic still catches 24h elapsed!
  assert.equal(dl.check(startWall - 5_000, startMono + 86_400_000_000_000n).reason, 'DEADLINE_MONOTONIC_REACHED');
  assert.equal(clampTimeoutMs(300_000, dl, startWall + 86_355_000, startMono + 86_355_000_000_000n), 45_000);
  assert.equal(clampTimeoutMs(300_000, dl, startWall + 86_400_000, startMono + 86_400_000_000_000n), 0);
});

test('boundary writes: deadline-1ms accepted, deadline and deadline+1ms rejected, final metadata still allowed', () => {
  const dir = makeTmpDir();
  try {
    const startWall = 1_800_000_000_000;
    const startMono = 0n;
    let nowWall = startWall;
    let nowMono = startMono;
    const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: startMono, maxElapsedMs: 1000 });
    const st = new PilotStorage({
      runDir: dir,
      runId: 'boundary_test',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000, maxLogBytes: 2_000, maxStatusBytes: 4_000, maxStopStatusBytes: 2_000, maxBlockRawBytes: 50_000 },
      deadlineGuard: dl,
      nowFn: () => nowWall,
      monoFn: () => nowMono
    });
    st.init();

    // deadline - 1ms: ALL active writes accepted
    nowWall = startWall + 999;
    nowMono = 999_000_000n;
    assert.equal(st.log('info', 'before_deadline'), true);
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 1 }).ok, true);
    assert.equal(st.writeStatusSnapshot({ runId: 'boundary_test', state: 'RUNNING' }).written, true);
    assert.equal(st.flushBlock({ reason: 'BEFORE_DL', nowMs: nowWall }).flushed, true);

    // Queue one more record at deadline-1ms, then verify deadline EXACT refuses flushBlock even with non-empty buffer!
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 'pending_before_dl' }).ok, true);

    // deadline EXACT: ALL data/log/status/block writes rejected!
    nowWall = startWall + 1000;
    nowMono = 1_000_000_000n;
    assert.equal(st.log('info', 'at_deadline'), false);
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 2 }).reason, 'DEADLINE_WALL_REACHED');
    assert.equal(st.writeStatusSnapshot({ runId: 'boundary_test', state: 'RUNNING' }).reason, 'DEADLINE_WALL_REACHED');
    assert.equal(st.flushBlock({ reason: 'AT_DL', nowMs: nowWall }).reason, 'DEADLINE_WALL_REACHED');
    assert.equal(fs.readdirSync(path.join(dir, 'blocks')).length, 1);

    // deadline + 1ms: still rejected
    nowWall = startWall + 1001;
    nowMono = 1_001_000_000n;
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 3 }).ok, false);

    // Bounded final manifest + STOP_STATUS.json STILL allowed from reserved pool!
    const fm = st.writeFinalManifest({ stopReason: 'DEADLINE_WALL_REACHED', exitCode: 0, deadlineExceededAtStop: true });
    assert.equal(fm.written, true);
    assert.equal(fm.stopStatus.written, true);
    assert.ok(fm.finalDirTotalBytes <= 20_000);
    assert.ok(fm.reservedUsedBytes <= 5_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fake clock long initialization crossing 24h deadline stops cleanly with zero data/log/status/WS', async () => {
  const dir = makeTmpDir();
  try {
    let wall = 1_800_000_000_000;
    let mono = 0n;
    let wsOpened = 0;
    const collector = new PilotCollector({
      prereg: PREREG_V1_1,
      runDir: dir,
      runId: 'long_init_test',
      writesEnabled: true,
      registerSignals: false,
      nowFn: () => wall,
      monoFn: () => mono,
      hostProbeFn: () => healthyHost(),
      fetchFn: async () => {
        // Simulate hang/delay pushing init 10s past 24h deadline!
        wall += 86_410_000;
        mono += 86_410_000_000_000n;
        return mockResponse({ serverTime: wall });
      },
      wsFactory: () => {
        wsOpened += 1;
        return { close() {}, send() {}, readyState: 1 };
      }
    });

    const res = await collector.start();
    assert.equal(res.exitCode, 0);
    assert.equal(res.deadlineExceededAtStop, true);
    assert.equal(wsOpened, 0);
    assert.equal(fs.readdirSync(path.join(dir, 'blocks')).length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'status.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'pilot.lock')), false);
    assert.equal(fs.existsSync(path.join(dir, 'FINAL_MANIFEST.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'STOP_STATUS.json')), true);
    const fm = JSON.parse(fs.readFileSync(path.join(dir, 'FINAL_MANIFEST.json'), 'utf8'));
    assert.equal(fm.blocksClosed, 0);
    assert.equal(fm.totalRecordsWritten, 0);
    assert.equal(fm.deadlineExceededAtStop, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('remaining-time timer clamping after 86,355s initialization (45s left)', async () => {
  const dir = makeTmpDir();
  try {
    let wall = 1_800_000_000_000;
    let mono = 0n;
    const timeouts = [];
    const intervals = [];
    const fakeTimer = (kind, fn, ms) => {
      const rec = { kind, fn, ms, cleared: false };
      if (kind === 'timeout') timeouts.push(rec);
      else intervals.push(rec);
      return rec;
    };

    const collector = new PilotCollector({
      prereg: PREREG_V1_1,
      runDir: dir,
      runId: 'clamp_test',
      writesEnabled: true,
      registerSignals: false,
      nowFn: () => wall,
      monoFn: () => mono,
      hostProbeFn: () => healthyHost(),
      setTimeoutFn: (fn, ms) => fakeTimer('timeout', fn, ms),
      clearTimeoutFn: (t) => { if (t) t.cleared = true; },
      setIntervalFn: (fn, ms) => fakeTimer('interval', fn, ms),
      clearIntervalFn: (t) => { if (t) t.cleared = true; },
      fetchFn: async (url) => {
        if (url.includes('/time')) {
          // Simulate init taking 86,355,000 ms (45s remaining!)
          wall += 86_355_000;
          mono += 86_355_000_000_000n;
          return mockResponse({ serverTime: wall });
        }
        return mockResponse({ symbols: [], data: [], result: { list: [] } });
      },
      wsFactory: () => ({ close() {}, send() {}, readyState: 1 })
    });

    const p = collector.start();
    // Wait a tick for async init
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const dlTimeout = timeouts.find((t) => t.ms === 45_000);
    assert.ok(dlTimeout, `Expected 45000ms deadline timer, got: ${JSON.stringify(timeouts.map((t) => t.ms))}`);
    // 300s and 3600s steady-state intervals MUST NOT be scheduled with only 45s left!
    assert.equal(intervals.some((t) => t.ms === 300_000 || t.ms === 3_600_000), false);
    // Minute rollup (>45s away since 1_800_000_000_000 + 86_355_000 => next min+3s is 48s away!) MUST NOT be scheduled!
    assert.equal(timeouts.some((t) => t.ms > 45_000), false);

    // Advance clock to deadline and trigger dlTimer
    wall += 45_000;
    mono += 45_000_000_000n;
    dlTimeout.fn();
    const res = await p;
    assert.equal(res.exitCode, 0);
    assert.equal(res.deadlineExceededAtStop, true);
    assert.equal(fs.readdirSync(path.join(dir, 'blocks')).length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'FINAL_MANIFEST.json')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pre-write byte cap reserves final manifest, accounts transient status.json.tmp, and handles stale maxActiveBytes', () => {
  assert.equal(getEffectiveActiveLimit({ maxTotalBytes: 4000, reservedFinalManifestBytes: 1500, maxActiveBytes: 24_500_000 }), 2500);
  const r1 = checkPreWriteBudget({ currentDirBytes: 24_400_000, pendingBytes: 100_000, reservedFinalManifestBytes: 500_000, maxTotalBytes: 25_000_000, useReserved: false });
  assert.equal(r1.ok, true);
  const r2 = checkPreWriteBudget({ currentDirBytes: 24_400_000, pendingBytes: 100_001, reservedFinalManifestBytes: 500_000, maxTotalBytes: 25_000_000, useReserved: false });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'ACTIVE_BYTE_CAP_REACHED');
  // Reserved pool check
  assert.equal(checkPreWriteBudget({ currentDirBytes: 24_499_000, pendingBytes: 20_000, reservedFinalManifestBytes: 500_000, maxTotalBytes: 25_000_000, useReserved: true }).ok, true);
  assert.equal(checkPreWriteBudget({ currentDirBytes: 24_499_000, pendingBytes: 500_001, reservedFinalManifestBytes: 500_000, maxTotalBytes: 25_000_000, useReserved: true }).reason, 'RESERVED_POOL_CAP_EXCEEDED');
  assert.equal(checkPreWriteBudget({ currentDirBytes: 24_990_000, pendingBytes: 10_001, reservedFinalManifestBytes: 500_000, maxTotalBytes: 25_000_000, useReserved: true }).reason, 'RESERVED_MANIFEST_BUDGET_EXCEEDED');

  // Transient duplicate test: existing status.json + new status.json.tmp coexistence > activeLimitBytes (350B)
  const dir = makeTmpDir();
  try {
    const st = new PilotStorage({
      runDir: dir,
      runId: 'transient_test',
      limits: { maxTotalBytes: 1500, reservedFinalManifestBytes: 1150, maxActiveBytes: 24_500_000, maxStatusBytes: 4000, maxStopStatusBytes: 500 }
    });
    st.init();
    const first = st.writeStatusSnapshot({ runId: 'transient_test', a: 'x'.repeat(200) });
    assert.equal(first.written, true);
    // Second write of ~250B coexists transiently with ~250B existing = ~500B > 350B active limit -> MUST refuse!
    const second = st.writeStatusSnapshot({ runId: 'transient_test', a: 'y'.repeat(200) });
    assert.equal(second.written, false);
    assert.equal(second.reason, 'ACTIVE_BYTE_CAP_REACHED');
    assert.equal(fs.existsSync(path.join(dir, 'status.json.tmp')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('crash/restart hardening: dirty runDir, leftover .tmp, and ENOSPC write error stop without retry', () => {
  const dir = makeTmpDir();
  try {
    // 0-byte logs/stderr.log is allowed on fresh run dir
    fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'logs', 'stderr.log'), '');
    assert.equal(checkFreshRunDir(dir).ok, true);

    // Non-empty blocks/.tmp blocks restart even without pilot.lock!
    fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'blocks', 'blk_0000_partial.jsonl.gz.tmp'), 'partial');
    const c1 = checkFreshRunDir(dir);
    assert.equal(c1.ok, false);
    assert.match(c1.reason, /RUN_DIR_NOT_EMPTY_NO_RESTART/);
    const lockFail = acquireLock({ lockPath: path.join(dir, 'pilot.lock'), runId: 'r_restart', entryScript: 'collector.mjs' });
    assert.equal(lockFail.ok, false);
    assert.match(lockFail.reason, /RUN_DIR_NOT_EMPTY_NO_RESTART/);

    // Write error (simulated ENOSPC) trips hard stop immediately without retry
    const dir2 = makeTmpDir();
    let hardReason = null;
    const fakeFs = {
      ...fs,
      openSync: () => { const e = new Error('ENOSPC: simulated full'); e.code = 'ENOSPC'; throw e; }
    };
    const st = new PilotStorage({
      runDir: dir2,
      runId: 'enospc_test',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000 },
      fsOps: fakeFs,
      onHardByteCap: (r) => { hardReason = r; }
    });
    st.init();
    st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 1 });
    const f = st.flushBlock({ reason: 'FAIL' });
    assert.equal(f.flushed, false);
    assert.match(f.reason, /WRITE_ERROR_BLOCK:ENOSPC/);
    assert.equal(st.writeErrorTripped, true);
    assert.match(hardReason, /WRITE_ERROR_BLOCK/);
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 2 }).ok, false);
    fs.rmSync(dir2, { recursive: true, force: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('funding missing-vs-zero semantics across Binance, OKX, Bybit, and Gate', async () => {
  // Valid real zero funding rate accepted; missing/NaN rejected
  assert.equal(validateFundingSettle({ isSettled: true, fundingTimeMs: 1000, fundingRate: 0 }, 2000).ok, true);
  assert.equal(validateFundingSettle({ isSettled: true, fundingTimeMs: 1000, fundingRate: null }, 2000).ok, false);
  assert.equal(validateFundingSettle({ isSettled: true, fundingTimeMs: 1000, fundingRate: NaN }, 2000).ok, false);
  assert.equal(validateFundingSettle({ isSettled: false, fundingTimeMs: 1000, fundingRate: 0.0001 }, 2000).reason, 'FUNDING_NOT_SETTLED');

  const records = [];
  const collector = new PilotCollector({
    prereg: { ...PREREG_V1_1, coreSymbols12: [PREREG_V1_1.coreSymbols12[0]] }, // BTC only tiny fixture
    runDir: null,
    runId: 'funding_audit',
    writesEnabled: false,
    registerSignals: false,
    nowFn: () => 1_800_000_000_000,
    monoFn: () => 0n,
    fetchFn: async (url) => {
      if (url.includes('fapi.binance.com/fapi/v1/fundingRate')) {
        return mockResponse([{ fundingTime: 1_799_990_000_000, fundingRate: '0.00000000', markPrice: '48000.5', rateType: 'Regular' }]);
      }
      if (url.includes('okx.com/api/v5/public/funding-rate-history')) {
        return mockResponse({ data: [{ fundingTime: '1799990000000', realizedRate: '0.00005', fundingRate: '0.00006', method: 'current_period' }] });
      }
      if (url.includes('bybit.com/v5/market/funding/history')) {
        return mockResponse({ result: { list: [{ fundingRateTimestamp: '1799990000000', fundingRate: '0' }] } });
      }
      return mockResponse({});
    }
  });
  const origEmit = collector.emit.bind(collector);
  collector.emit = (args) => { records.push(args); return origEmit(args); };

  // Binance missing fundingInfo must NOT default to 8!
  await collector.reconcileFundingSettlements();
  const bn = records.find((r) => r.venue === 'BINANCE_USDM' && r.recordType === 'FUNDING_SETTLE');
  assert.equal(bn.payload.fundingRate, 0);
  assert.equal(bn.payload.markPrice, 48000.5);
  assert.equal(bn.payload.markPricePresent, true);
  assert.equal(bn.payload.fundingIntervalHours, null);
  assert.equal(bn.payload.fundingIntervalSource, 'MISSING_NOT_DEFAULTED');

  const okx = records.find((r) => r.venue === 'OKX_SWAP' && r.recordType === 'FUNDING_SETTLE');
  assert.equal(okx.payload.realizedRate, 0.00005);
  assert.equal(okx.payload.announcedRateAtHist, 0.00006);
  assert.equal(okx.payload.rateSource, 'REALIZED_RATE');
  assert.equal(okx.payload.markPrice, null);
  assert.equal(okx.payload.fundingIntervalHours, null);

  const byb = records.find((r) => r.venue === 'BYBIT_LINEAR' && r.recordType === 'FUNDING_SETTLE');
  assert.equal(byb.payload.fundingRate, 0);
  assert.equal(byb.payload.markPrice, null);
  assert.equal(byb.payload.fundingIntervalHours, null);

  // Gate funding_interval=0 and funding_next_apply=0 must emit null, NOT 0h or epoch 1970!
  collector.handleGate({
    event: 'update',
    channel: 'futures.tickers',
    time_ms: 1_800_000_000_000,
    result: [{ contract: 'BTC_USDT', mark_price: '48000', index_price: '48001', funding_rate: '0', funding_interval: 0, funding_next_apply: 0, t: 0 }]
  }, 1_800_000_000_000);
  const gt = collector.markState.GATE_USDT.get('BTCUSDT');
  assert.equal(gt.announcedFundingRate, 0);
  assert.equal(gt.fundingIntervalHours, null);
  assert.equal(gt.nextFundingTsMs, null);
  assert.equal(gt.eventTsSource, 'WS_ENVELOPE_TIME_MS');
});

test('macOS host parsers and pressure auto-stop thresholds', () => {
  const df = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s5 239362496 199618188 11560584 95% /System/Volumes/Data\n';
  assert.ok(Math.abs(parseDfAvailGiB(df) - 11.025) < 0.01);
  assert.equal(parseMemFreePct('System-wide memory free percentage: 40%'), 40);
  assert.ok(Math.abs(parseSwapFreeGiB('total = 5120.00M  used = 3849.25M  free = 1270.75M  (encrypted)') - 1.241) < 0.01);
  assert.equal(parseSwapFreeGiB('total = 2.0G used = 0.5G free = 1.50G'), 1.5);

  const healthy = { freeDiskGiB: 10.01, memFreePct: 30, freeSwapGiB: 1.0, heapUsedBytes: 128_000_000, rssBytes: 220_000_000 };
  assert.equal(evaluateHostGuards(healthy, DEFAULT_LIMITS).ok, true);
  assert.equal(evaluateHostGuards({ ...healthy, freeDiskGiB: 10.0 }, DEFAULT_LIMITS).ok, false);
  assert.equal(evaluateHostGuards({ ...healthy, memFreePct: 29.9 }, DEFAULT_LIMITS).ok, false);
  assert.equal(evaluateHostGuards({ ...healthy, freeSwapGiB: 0.99 }, DEFAULT_LIMITS).ok, false);
  assert.equal(evaluateHostGuards({ ...healthy, heapUsedBytes: 128_000_001 }, DEFAULT_LIMITS).ok, false);
  assert.equal(evaluateHostGuards({ ...healthy, rssBytes: 220_000_001 }, DEFAULT_LIMITS).ok, false);
  assert.equal(evaluateHostGuards({ ...healthy, freeDiskGiB: null }, DEFAULT_LIMITS).ok, false);
});

test('HTTP 418/429, Binance weight >= 1200, and bounded jittered exponential backoff', () => {
  assert.equal(evaluateRateLimitResponse({ venue: 'BINANCE_USDM', status: 429, headers: {} }).hardStop, true);
  assert.equal(evaluateRateLimitResponse({ venue: 'OKX_SWAP', status: 418, headers: {} }).hardStop, true);
  assert.equal(evaluateRateLimitResponse({ venue: 'BINANCE_USDM', status: 200, headers: { 'x-mbx-used-weight-1m': '1200' } }).hardStop, true);
  assert.equal(evaluateRateLimitResponse({ venue: 'BINANCE_USDM', status: 200, headers: { 'x-mbx-used-weight-1m': '1199' } }).ok, true);
  assert.equal(computeBackoffMs(0, { randFn: () => 0.5 }), 2000);
  assert.equal(computeBackoffMs(1, { randFn: () => 0.5 }), 4000);
  assert.equal(computeBackoffMs(20, { randFn: () => 1.0 }), 60_000);
});

test('writes disabled by default & CLI rejects invalid --max-elapsed-ms', () => {
  assert.equal(assertWritesAuthorized({ enableWrites: false, runDir: '/tmp/x', approvalFile: '/tmp/a' }).ok, false);
  const res = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', COLLECTOR], { encoding: 'utf8' });
  assert.equal(res.status, 4);
  assert.match(res.stderr, /WRITES_DISABLED_BY_DEFAULT/);

  const res2 = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', COLLECTOR, '--max-elapsed-ms', '0'], { encoding: 'utf8' });
  assert.equal(res2.status, 1);
  assert.match(res2.stderr, /INVALID_MAX_ELAPSED_MS/);

  const res3 = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', COLLECTOR, '--enable-writes', '--run-dir', '/tmp/nonexistent'], { encoding: 'utf8' });
  assert.equal(res3.status, 4);
  assert.match(res3.stderr, /MISSING_APPROVAL_FILE/);
});

test('lock/PID ownership rejects foreign/live/stale lock and pre-populated over-cap dir', () => {
  const dir = makeTmpDir();
  const lockPath = path.join(dir, 'pilot.lock');
  try {
    const a1 = acquireLock({ lockPath, runId: 'r1', entryScript: 'collector.mjs', pid: 4242, startWallMs: 1000, isAliveFn: () => true });
    assert.equal(a1.ok, true);
    const a2 = acquireLock({ lockPath, runId: 'r2', entryScript: 'collector.mjs', pid: 9999, startWallMs: 2000, isAliveFn: (p) => p === 4242 });
    assert.equal(a2.ok, false);
    assert.match(a2.reason, /LOCK_HELD_BY_LIVE_PID:4242/);
    assert.equal(verifyLockOwner(lockPath, 'wrong-token', 4242), false);
    assert.equal(releaseLock(lockPath, 'wrong-token', 4242).released, false);
    assert.equal(releaseLock(lockPath, a1.lock.ownershipToken, 4242).released, true);

    acquireLock({ lockPath, runId: 'r3', entryScript: 'collector.mjs', pid: 5555, startWallMs: 3000, isAliveFn: () => false });
    const a4 = acquireLock({ lockPath, runId: 'r4', entryScript: 'collector.mjs', pid: 6666, startWallMs: 4000, isAliveFn: () => false });
    assert.equal(a4.ok, false);
    assert.match(a4.reason, /LOCK_EXISTS_STALE_PID:5555/);

    const dirCap = makeTmpDir();
    const capRes = acquireLock({ lockPath: path.join(dirCap, 'pilot.lock'), runId: 'tiny', entryScript: 'c', dirBytesFn: () => ({ totalBytes: 24_499_990 }), limits: DEFAULT_LIMITS });
    assert.equal(capRes.ok, false);
    assert.equal(capRes.reason, 'ACTIVE_BYTE_CAP_REACHED');
    fs.rmSync(dirCap, { recursive: true, force: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Binance/OKX/Bybit diff book sync, sequence gaps, crossed book, and partial bands', () => {
  const book = new BinanceDiffBook('BTCUSDT');
  assert.equal(book.onDiff({ U: 1, u: 5, pu: 0, b: [['100', '1']], a: [['101', '1']], E: 1000 }, 1100).action, 'BUFFERED');
  assert.equal(book.onDiff({ U: 6, u: 12, pu: 5, b: [['100.0', '2']], a: [['100.1', '2']], E: 1001 }, 1101).action, 'BUFFERED');
  assert.equal(book.onDiff({ U: 13, u: 15, pu: 12, b: [['99.7', '3']], a: [['100.4', '3']], E: 1002 }, 1102).action, 'BUFFERED');
  assert.equal(book.applySnapshot({ lastUpdateId: 10, bids: [['100.0', '1'], ['99.9', '1']], asks: [['100.1', '1'], ['100.2', '1']] }, 1050).appliedBuffered, 2);

  const bands = computeBookBands(book, { contractMult: 1, multVerified: true });
  assert.equal(bands.band02Complete, true);
  assert.equal(bands.band1Complete, false);
  assert.equal(bands.bid1Usd, null);
  assert.equal(bands.queueClaim, 'BLOCKED_AGG_BAND_ONLY');
  assert.equal(book.onDiff({ U: 10, u: 15, pu: 9, b: [], a: [] }, 1200).action, 'DROPPED_STALE');
  assert.equal(book.onDiff({ U: 18, u: 20, pu: 17, b: [['99.9', '5']], a: [] }, 1201).action, 'RESYNC_REQUIRED');

  const okx = new OkxDiffBook('BTC-USDT-SWAP');
  assert.equal(okx.onMessage('snapshot', { bids: [['100', '10'], ['98', '10']], asks: [['100.1', '10'], ['102.1', '10']], seqId: 50, prevSeqId: -1, ts: '1000' }, 1010).action, 'SNAPSHOT_APPLIED');
  assert.equal(okx.onMessage('update', { bids: [], asks: [], seqId: 70, prevSeqId: 60, ts: '1002' }, 1012).action, 'RESYNC_REQUIRED');

  const byb = new BybitDiffBook('BTCUSDT');
  assert.equal(byb.onMessage('snapshot', { b: [['100', '1'], ['95', '1']], a: [['101', '1'], ['106', '1']], u: 10, seq: 1 }, 1000, 1010).action, 'SNAPSHOT_APPLIED');
  assert.equal(byb.onMessage('delta', { b: [['95', '0'], ['99', '2']], a: [], u: 11, seq: 2 }, 1001, 1011).action, 'UPDATED');
  assert.equal(byb.bids.has(95), false);
  assert.equal(byb.onMessage('snapshot', { b: [['100', '1']], a: [['101', '1']], u: 1, seq: 3 }, 1002, 1012).action, 'RESET_SNAPSHOT_APPLIED');
  assert.equal(byb.onMessage('delta', { b: [], a: [], u: 5, seq: 4 }, 1003, 1013).action, 'RESYNC_REQUIRED');
});

test('dedupe, conflict quarantine, corrupt/missing-unit/clock-skew rejection, and Gate unverified quanto', () => {
  assert.equal(buildEnvelope({ recordType: 'KLINE_1M', venue: 'BINANCE_USDM', nativeSymbol: 'BTCUSDT', canonicalSymbol: 'BTCUSDT', eventTsMs: 1000, receiptWallMs: 1100, units: {}, payload: {} }).reason, 'MISSING_UNITS');
  assert.match(buildEnvelope({ recordType: 'KLINE_1M', venue: 'BINANCE_USDM', nativeSymbol: 'BTCUSDT', canonicalSymbol: 'BTCUSDT', eventTsMs: 5000, receiptWallMs: 2000, units: { price: 'USDT' }, payload: {} }).reason, /CLOCK_SKEW_FUTURE/);
  assert.equal(validateKline1m({ isClosed: false, barOpenTsMs: 0, barCloseTsMs: 60_000, o: 1, h: 2, l: 1, c: 2, baseVol: 1, quoteVol: 1 }, 61_000).ok, false);
  assert.equal(validateKline1m({ isClosed: true, barOpenTsMs: 0, barCloseTsMs: 60_000, o: 10, h: 9, l: 8, c: 8.5, baseVol: 1, quoteVol: 1 }, 61_000).reason, 'KLINE_OHLC_INVARIANT');

  const dd = new BoundedDeduper();
  const base = { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'BTCUSDT', fundingTimeMs: 1_700_000_000_000, fundingRate: 0.0001 };
  assert.equal(dd.check(base, ['fundingRate']).action, 'ACCEPT');
  assert.equal(dd.check({ ...base, fundingRate: 0.000100001 }, ['fundingRate']).action, 'DUPLICATE_SKIP');
  assert.equal(dd.check({ ...base, fundingRate: 0.0002 }, ['fundingRate']).action, 'CONFLICT_QUARANTINE');

  const na = buildUnsupportedRecord({ venue: 'GATE_USDT', nativeSymbol: 'ALL_12_CORE', canonicalSymbol: 'ALL_CORE', recordType: 'BOOK_BAND_1M', reason: 'N/A_TEST', receiptWallMs: 5000 });
  assert.equal(na.status, 'N/A');
  const flow = new FlowMinuteAggregator();
  flow.addTrade({ venue: 'GATE_USDT', nativeSymbol: 'BTC_USDT', canonicalSymbol: 'BTCUSDT', tradeTsMs: 65_000, receiptWallMs: 65_100, price: 50_000, rawSize: 10, side: 'BUY', contractMult: 0, multVerified: false, isStartupTimeMs: 60_000 });
  const bars = flow.flushClosedBefore(120_000, 121_000);
  assert.equal(bars[0].buyQuoteUsd, null);
  assert.equal(bars[0].unitTag, 'CONTRACTS_QUANTO_UNVERIFIED');
});

test('liquidation filtering drops non-core and aggregates burst overflow', () => {
  const th = new LiquidationThrottler({ coreSymbolsSet: new Set(['BTCUSDT']), maxEventsPerVenuePerMin: 2 });
  assert.equal(th.ingest({ venue: 'BINANCE_USDM', canonicalSymbol: 'MEMEUSDT', eventTsMs: 61_000, receiptWallMs: 61_100, quoteUsd: 5000, rawQty: 1, liqSide: 'LONG_LIQ' }).reason, 'NON_CORE_FILTERED');
  assert.equal(th.ingest({ venue: 'BINANCE_USDM', canonicalSymbol: 'BTCUSDT', eventTsMs: 61_000, receiptWallMs: 61_100, quoteUsd: 1000, rawQty: 0.02, liqSide: 'LONG_LIQ' }).emit, true);
  assert.equal(th.ingest({ venue: 'BINANCE_USDM', canonicalSymbol: 'BTCUSDT', eventTsMs: 62_000, receiptWallMs: 62_100, quoteUsd: 2000, rawQty: 0.04, liqSide: 'SHORT_LIQ' }).emit, true);
  assert.equal(th.ingest({ venue: 'BINANCE_USDM', canonicalSymbol: 'BTCUSDT', eventTsMs: 63_000, receiptWallMs: 63_100, quoteUsd: 3000, rawQty: 0.06, liqSide: 'LONG_LIQ' }).reason, 'BURST_OVERFLOW_AGGREGATED');
  const ov = th.flushOverflows(120_000);
  assert.equal(ov[0].overflowCount, 1);
  assert.equal(ov[0].overflowLongUsd, 3000);
  assert.equal(ov[0].burstTruncatedFlag, true);
});

test('immutable gzip block writer SHA-256, reserved cap, and memory stays <=64MB heap / <=128MB RSS', () => {
  const dir = makeTmpDir();
  try {
    let tripped = null;
    const st = new PilotStorage({
      runDir: dir,
      runId: 'test_storage',
      limits: { maxTotalBytes: 4000, reservedFinalManifestBytes: 1500, maxActiveBytes: 2500, maxLogBytes: 500, maxBlockRawBytes: 50000, maxStopStatusBytes: 500 },
      onHardByteCap: (r) => { tripped = r; }
    });
    st.init();
    st.log('info', 'hello');
    st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', val: 'a'.repeat(400) });
    const f1 = st.flushBlock({ reason: 'TEST', nowMs: 1_700_000_000_000 });
    assert.equal(f1.flushed, true);
    const diskBuf = fs.readFileSync(path.join(dir, 'blocks', f1.fileName));
    assert.equal(sha256Hex(diskBuf), f1.gzSha256);
    assert.match(zlib.gunzipSync(diskBuf).toString('utf8'), /BINANCE_USDM/);

    const noise = crypto.randomBytes(2200).toString('base64');
    st.enqueue({ recordType: 'TEST', venue: 'OKX_SWAP', val: noise });
    const f2 = st.flushBlock({ reason: 'OVER', nowMs: 1_700_000_060_000 });
    assert.equal(f2.flushed, false);
    assert.equal(f2.reason, 'ACTIVE_BYTE_CAP_REACHED');
    assert.equal(tripped, 'ACTIVE_BYTE_CAP_REACHED');

    const fm = st.writeFinalManifest({ stopReason: 'ACTIVE_BYTE_CAP_REACHED' });
    assert.equal(fm.written, true);
    assert.ok(fm.finalDirTotalBytes <= 4000);

    const mem = process.memoryUsage();
    assert.ok(mem.heapUsed <= 64_000_000, `heapUsed=${mem.heapUsed}`);
    assert.ok(mem.rss <= 128_000_000, `rss=${mem.rss}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('boundary race: slow dir stat before log append aborts without writing pilot.log', () => {
  const dir = makeTmpDir();
  try {
    const startWall = 1_800_000_000_000;
    let nowWall = startWall;
    let nowMono = 0n;
    let appendCalls = 0;
    const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: 0n, maxElapsedMs: 1000 });
    const fakeFs = {
      ...fs,
      appendFileSync: (...a) => { appendCalls += 1; return fs.appendFileSync(...a); }
    };
    const st = new PilotStorage({
      runDir: dir,
      runId: 'race_log',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000, maxLogBytes: 2_000 },
      deadlineGuard: dl,
      nowFn: () => nowWall,
      monoFn: () => nowMono,
      dirBytesFn: () => {
        // Advance clock to exact deadline during directory stat!
        nowWall = startWall + 1000;
        nowMono = 1_000_000_000n;
        return { totalBytes: 0, fileCount: 0 };
      },
      fsOps: fakeFs
    });
    st.init();
    assert.equal(st.log('info', 'must_not_append'), false);
    assert.equal(appendCalls, 0);
    assert.equal(fs.existsSync(path.join(dir, 'logs', 'pilot.log')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('boundary race: slow fsync in flushBlock leaves orphan .tmp, blocks rename/manifest, reports in FINAL_MANIFEST', () => {
  const dir = makeTmpDir();
  try {
    const startWall = 1_800_000_000_000;
    let nowWall = startWall;
    let nowMono = 0n;
    let renameCalls = 0;
    let manifestCalls = 0;
    const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: 0n, maxElapsedMs: 1000 });
    const fakeFs = {
      ...fs,
      fsyncSync: (fd) => {
        fs.fsyncSync(fd);
        nowWall = startWall + 1000;
        nowMono = 1_000_000_000n;
      },
      renameSync: (...a) => { renameCalls += 1; return fs.renameSync(...a); },
      appendFileSync: (...a) => { manifestCalls += 1; return fs.appendFileSync(...a); }
    };
    const st = new PilotStorage({
      runDir: dir,
      runId: 'race_flush_fsync',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000, maxStopStatusBytes: 2_000 },
      deadlineGuard: dl,
      nowFn: () => nowWall,
      monoFn: () => nowMono,
      fsOps: fakeFs
    });
    st.init();
    assert.equal(st.enqueue({ recordType: 'TEST', venue: 'BINANCE_USDM', v: 1 }).ok, true);
    const res = st.flushBlock({ reason: 'RACE', nowMs: startWall });
    assert.equal(res.flushed, false);
    assert.equal(res.reason, 'DEADLINE_WALL_REACHED');
    assert.equal(renameCalls, 0);
    assert.equal(manifestCalls, 0);
    assert.equal(res.orphanArtifact.kind, 'BLOCK_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME');
    assert.equal(fs.existsSync(path.join(dir, 'block_manifest.jsonl')), false);
    assert.equal(fs.readdirSync(path.join(dir, 'blocks')).some((f) => f.endsWith('.tmp')), true);
    assert.equal(checkFreshRunDir(dir).ok, false);

    const fm = st.writeFinalManifest({ stopReason: 'DEADLINE_WALL_REACHED', exitCode: 0, deadlineExceededAtStop: true });
    assert.equal(fm.written, true);
    const manifestJson = JSON.parse(fs.readFileSync(fm.manifestPath, 'utf8'));
    assert.equal(manifestJson.orphanArtifactCount, 1);
    assert.equal(manifestJson.orphanArtifacts[0].kind, 'BLOCK_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME');
    const stopJson = JSON.parse(fs.readFileSync(fm.stopStatus.stopPath, 'utf8'));
    assert.equal(stopJson.orphanArtifactCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('boundary race: rename crossing deadline in flushBlock leaves unindexed block, skips manifest append, reports orphan', () => {
  const dir = makeTmpDir();
  try {
    const startWall = 1_800_000_000_000;
    let nowWall = startWall;
    let nowMono = 0n;
    let manifestCalls = 0;
    const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: 0n, maxElapsedMs: 1000 });
    const fakeFs = {
      ...fs,
      renameSync: (a, b) => {
        fs.renameSync(a, b);
        nowWall = startWall + 1000;
        nowMono = 1_000_000_000n;
      },
      appendFileSync: (...a) => { manifestCalls += 1; return fs.appendFileSync(...a); }
    };
    const st = new PilotStorage({
      runDir: dir,
      runId: 'race_flush_rename',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000, maxStopStatusBytes: 2_000 },
      deadlineGuard: dl,
      nowFn: () => nowWall,
      monoFn: () => nowMono,
      fsOps: fakeFs
    });
    st.init();
    st.enqueue({ recordType: 'TEST', venue: 'OKX_SWAP', v: 2 });
    const res = st.flushBlock({ reason: 'RACE2', nowMs: startWall });
    assert.equal(res.flushed, false);
    assert.equal(res.reason, 'DEADLINE_WALL_REACHED');
    assert.equal(manifestCalls, 0);
    assert.equal(res.orphanArtifact.kind, 'UNINDEXED_BLOCK_AFTER_DEADLINE_PRE_MANIFEST');
    assert.equal(fs.existsSync(path.join(dir, 'block_manifest.jsonl')), false);
    assert.equal(fs.readdirSync(path.join(dir, 'blocks')).some((f) => f.endsWith('.jsonl.gz')), true);
    assert.equal(checkFreshRunDir(dir).ok, false);
    const fm = st.writeFinalManifest({ stopReason: 'DEADLINE_WALL_REACHED', exitCode: 0, deadlineExceededAtStop: true });
    assert.equal(fm.written, true);
    const manifestJson = JSON.parse(fs.readFileSync(fm.manifestPath, 'utf8'));
    assert.equal(manifestJson.orphanArtifacts[0].kind, 'UNINDEXED_BLOCK_AFTER_DEADLINE_PRE_MANIFEST');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('boundary race: slow fsync in writeStatusSnapshot leaves status.json.tmp, blocks rename, reports orphan', () => {
  const dir = makeTmpDir();
  try {
    const startWall = 1_800_000_000_000;
    let nowWall = startWall;
    let nowMono = 0n;
    let renameCalls = 0;
    const dl = createDeadlineGuard({ startWallMs: startWall, startMonoNs: 0n, maxElapsedMs: 1000 });
    const fakeFs = {
      ...fs,
      fsyncSync: (fd) => {
        fs.fsyncSync(fd);
        nowWall = startWall + 1000;
        nowMono = 1_000_000_000n;
      },
      renameSync: (...a) => { renameCalls += 1; return fs.renameSync(...a); }
    };
    const st = new PilotStorage({
      runDir: dir,
      runId: 'race_status',
      limits: { maxTotalBytes: 20_000, reservedFinalManifestBytes: 5_000, maxStatusBytes: 4_000, maxStopStatusBytes: 2_000 },
      deadlineGuard: dl,
      nowFn: () => nowWall,
      monoFn: () => nowMono,
      fsOps: fakeFs
    });
    st.init();
    const res = st.writeStatusSnapshot({ runId: 'race_status', state: 'RUNNING' });
    assert.equal(res.written, false);
    assert.equal(res.reason, 'DEADLINE_WALL_REACHED');
    assert.equal(renameCalls, 0);
    assert.equal(fs.existsSync(path.join(dir, 'status.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'status.json.tmp')), true);
    assert.equal(res.orphanArtifact.kind, 'STATUS_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME');
    assert.equal(checkFreshRunDir(dir).ok, false);
    const fm = st.writeFinalManifest({ stopReason: 'DEADLINE_WALL_REACHED', exitCode: 0, deadlineExceededAtStop: true });
    assert.equal(fm.written, true);
    const manifestJson = JSON.parse(fs.readFileSync(fm.manifestPath, 'utf8'));
    assert.equal(manifestJson.orphanArtifacts[0].kind, 'STATUS_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BinanceDiffBook awaitingFirstOverlap accepts valid first diff with pu < snapId and then checks pu === prev.u', () => {
  const book = new BinanceDiffBook('BTCUSDT');
  const sRes = book.applySnapshot({ lastUpdateId: 500, bids: [['100', '1']], asks: [['101', '1']] }, 1000);
  assert.equal(sRes.ok, true);
  assert.equal(sRes.note, 'AWAITING_FIRST_OVERLAP');
  assert.equal(book.synced, false);
  // Stale diff dropped
  assert.equal(book.onDiff({ U: 400, u: 499, pu: 399, b: [], a: [] }, 1010).action, 'DROPPED_STALE');
  // First valid overlapping event (pu=490 < snapId=500, U=495 <= 500 <= u=510) transitions to synced!
  assert.equal(book.onDiff({ U: 495, u: 510, pu: 490, b: [['100.1', '2']], a: [] }, 1020).action, 'APPLIED_FIRST_OVERLAP');
  assert.equal(book.synced, true);
  assert.equal(book.lastUpdateId, 510);
  // Subsequent continuous event passes
  assert.equal(book.onDiff({ U: 511, u: 520, pu: 510, b: [['100.2', '3']], a: [] }, 1030).action, 'APPLIED');
  // Subsequent gap triggers resync
  assert.equal(book.onDiff({ U: 525, u: 530, pu: 522, b: [], a: [] }, 1040).action, 'RESYNC_REQUIRED');
  assert.equal(book.synced, false);
});
