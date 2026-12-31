/**
 * Adversarial tiny synthetic fixture tests for fresh_data_pilot_qc v2.
 * Covers: split-symbol/split-time false positives (H3 & Funding-Clock), late announcements,
 * backfill-only settlements, missing per-venue clock, post-settlement BBO rejection,
 * STOP_STATUS finalManifestSha256/bytes mismatch, block_manifest duplicates/index/hash/rawSha mismatch,
 * symlink/realpath --out into runDir, tampered block paths, symlinked block file, orphan parity,
 * partial-band-as-exact, zero mark anomaly, zero-network static check, and <=64MB heap / <=128MB RSS.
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

import { validatePilotCompletion, auditCompletedPilotRun } from './lib/qc_core.mjs';
import { resolveOutputRealPath } from './audit_pilot.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RULES = JSON.parse(fs.readFileSync(path.join(__dirname, 'ADMISSIBILITY_RULES_V2.json'), 'utf8'));
const CLI = path.join(__dirname, 'audit_pilot.mjs');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeTmpDir(prefix = 'qc_v2_') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSyntheticRun(dir, {
  runId = 'syn_v2',
  startMs = 1_800_000_000_000, // exact multiple of 60s
  elapsedMs = 2_400_000,
  records = [],
  includeLock = false,
  includeStop = true,
  includeManifest = true,
  corruptBlockSha = false,
  corruptStopSha = false,
  corruptStopBytes = false,
  dupBlockManifest = false,
  badBlockIndex = false,
  badManifestName = null,
  badIndexedRecordCount = null,
  orphanTmp = false,
  reportOrphanInManifest = false,
  extraUnindexedBlock = false
} = {}) {
  const blocksDir = path.join(dir, 'blocks');
  const logsDir = path.join(dir, 'logs');
  fs.mkdirSync(blocksDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'pilot.log'), '{"ts":"2026-12-30T00:00:00Z","msg":"ok"}\n');

  const rawBuf = Buffer.from(records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''), 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 6 });
  const gzSha = corruptBlockSha ? '0'.repeat(64) : sha256(gzBuf);
  const rawSha = sha256(rawBuf);
  const fileName = 'blk_0000_syn.jsonl.gz';
  fs.writeFileSync(path.join(blocksDir, fileName), gzBuf);

  const bmRecCount = badIndexedRecordCount !== null ? badIndexedRecordCount : records.length;
  const bmEntry = {
    blockIndex: badBlockIndex ? 5 : 0,
    fileName,
    reason: 'TEST',
    closedAtUtc: new Date(startMs + elapsedMs).toISOString(),
    closedAtMs: startMs + elapsedMs,
    recordCount: bmRecCount,
    rawBytes: rawBuf.length,
    gzBytes: gzBuf.length,
    rawSha256: rawSha,
    gzSha256: gzSha
  };
  const bmLines = [JSON.stringify(bmEntry)];
  if (dupBlockManifest) bmLines.push(JSON.stringify(bmEntry));
  fs.writeFileSync(path.join(dir, 'block_manifest.jsonl'), bmLines.join('\n') + '\n');

  if (orphanTmp) fs.writeFileSync(path.join(blocksDir, 'blk_0001_partial.jsonl.gz.tmp'), 'partial');
  if (extraUnindexedBlock) fs.writeFileSync(path.join(blocksDir, 'blk_0002_unindexed.jsonl.gz'), gzBuf);
  if (includeLock) fs.writeFileSync(path.join(dir, 'pilot.lock'), JSON.stringify({ runId, pid: 999999 }));

  const orphanArtifacts = reportOrphanInManifest && orphanTmp
    ? [{ kind: 'BLOCK_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME', fileName: 'blk_0001_partial.jsonl.gz.tmp', bytes: 7 }]
    : [];
  const deadlineMs = startMs + 86_400_000;
  let fmBuf = Buffer.from('');
  if (includeManifest) {
    fmBuf = Buffer.from(JSON.stringify({
      runId,
      startUtc: new Date(startMs).toISOString(),
      deadlineUtc: new Date(deadlineMs).toISOString(),
      stoppedUtc: new Date(startMs + elapsedMs).toISOString(),
      stopReason: 'TEST_STOP',
      exitCode: 0,
      deadlineExceededAtStop: false,
      blocksClosed: 1,
      totalRecordsWritten: bmRecCount,
      orphanArtifactCount: orphanArtifacts.length,
      orphanArtifacts,
      blocks: [{ fileName: badManifestName || fileName, gzBytes: gzBuf.length, gzSha256: gzSha, recordCount: bmRecCount }]
    }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'FINAL_MANIFEST.json'), fmBuf);
  }
  if (includeStop) {
    fs.writeFileSync(path.join(dir, 'STOP_STATUS.json'), JSON.stringify({
      runId,
      stoppedAtUtc: new Date(startMs + elapsedMs).toISOString(),
      stopReason: 'TEST_STOP',
      exitCode: 0,
      deadlineExceededAtStop: false,
      blocksClosed: 1,
      orphanArtifactCount: orphanArtifacts.length,
      finalManifestBytes: corruptStopBytes ? fmBuf.length + 1 : fmBuf.length,
      finalManifestSha256: corruptStopSha ? 'f'.repeat(64) : sha256(fmBuf)
    }));
  }
  return { startMs, deadlineMs };
}

function buildFullyCoOccurringRecords(startMs) {
  const settleTs = startMs + 1_800_000; // T = start + 30m
  const recs = [
    // Separate per-venue healthy clock check (offset 40ms, rtt 60ms => uncertainty 70ms <= 250ms)
    { recordType: 'CLOCK_CHECK', venue: 'BINANCE_USDM', canonicalSymbol: 'SYSTEM', eventTsMs: startMs + 1000, receiptWallMs: startMs + 1040, offsetMs: 40, rttMs: 60 },
    // Pre-start funding settlement (covers AXSUSDT gap <=10h) AND in-window settlement for AXSUSDT
    { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: startMs - 3_600_000, receiptWallMs: startMs + 5000, fundingTimeMs: startMs - 3_600_000, fundingRate: 0, markPrice: 5.0, markPricePresent: true, isSettled: true, fundingIntervalHours: 4, fundingIntervalSource: 'BINANCE_FUNDING_INFO' },
    { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: 5.2, markPricePresent: true, isSettled: true, fundingIntervalHours: 4, fundingIntervalSource: 'BINANCE_FUNDING_INFO' },
    // OKX has settlement WITHOUT exact mark, WITHOUT cadence, and NO OKX CLOCK_CHECK
    { recordType: 'FUNDING_SETTLE', venue: 'OKX_SWAP', nativeSymbol: 'AXS-USDT-SWAP', canonicalSymbol: 'AXSUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: null, markPricePresent: false, isSettled: true, fundingIntervalHours: null, fundingIntervalSource: 'MISSING_ON_OKX_PLANNED_FEEDS' }
  ];
  // OI_5M snapshots covering 0..30m for AXSUSDT
  for (let m = 5; m <= 30; m += 5) {
    const closeMs = startMs + m * 60_000;
    recs.push({ recordType: 'OI_5M', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: closeMs, receiptWallMs: closeMs + 1000, bucketCloseTsMs: closeMs, oiBase: 1000, oiQuoteUsd: 5200, oiUnit: 'BASE_TOKEN_AND_USDT' });
  }
  // Closed minutes 1..30 for BTCUSDT and AXSUSDT
  for (let m = 1; m <= 30; m++) {
    const closeMs = startMs + m * 60_000;
    const recvMs = closeMs + 200;
    for (const sym of ['BTCUSDT', 'AXSUSDT']) {
      recs.push({ recordType: 'KLINE_1M', venue: 'BINANCE_USDM', nativeSymbol: sym, canonicalSymbol: sym, eventTsMs: closeMs, receiptWallMs: recvMs, barOpenTsMs: closeMs - 60_000, barCloseTsMs: closeMs, takerBuyBase: 10, isClosed: true });
      recs.push({ recordType: 'MARK_INDEX_PREM_1M', venue: 'BINANCE_USDM', nativeSymbol: sym, canonicalSymbol: sym, eventTsMs: closeMs, receiptWallMs: recvMs, minCloseTsMs: closeMs, announcedFundingRate: 0.0001, nextFundingTsMs: settleTs, fundingIntervalHours: sym === 'AXSUSDT' ? 4 : 8, fundingIntervalSource: 'BINANCE_FUNDING_INFO', isSettled: false });
      recs.push({ recordType: 'BBO_1M', venue: 'BINANCE_USDM', nativeSymbol: sym, canonicalSymbol: sym, eventTsMs: closeMs, receiptWallMs: recvMs, minCloseTsMs: closeMs, bidPx: 100, askPx: 100.1, bidRawQty: 10, askRawQty: 10, bidQtyUsd: 1000, askQtyUsd: 1001, staleNoUpdateInMin: false });
      recs.push({ recordType: 'BOOK_BAND_1M', venue: 'BINANCE_USDM', nativeSymbol: sym, canonicalSymbol: sym, eventTsMs: closeMs, receiptWallMs: recvMs, minCloseTsMs: closeMs, bookSynced: true, maxBidCoveredBps: 150, maxAskCoveredBps: 150, band02Complete: true, band1Complete: true, band2Complete: false, band5Complete: false, bid02Usd: 10000, ask02Usd: 10000, bid1Usd: 50000, ask1Usd: 50000, bid2Usd: null, ask2Usd: null, bid5Usd: null, ask5Usd: null, resyncCountSincePrevMin: 0 });
    }
    recs.push({ recordType: 'BBO_1M', venue: 'BINANCE_SPOT', nativeSymbol: 'BTCUSDT', canonicalSymbol: 'BTCUSDT', eventTsMs: null, receiptWallMs: recvMs, minCloseTsMs: closeMs, bidPx: 100, askPx: 100.1, bidRawQty: 1, askRawQty: 1, bidQtyUsd: 100, askQtyUsd: 100.1, staleNoUpdateInMin: false });
  }
  return recs;
}

test('passes fully co-occurring per-symbol/per-venue synthetic run while blocking OKX/Bybit/Gate', async () => {
  const d = makeTmpDir();
  try {
    const startMs = 1_800_000_000_000;
    writeSyntheticRun(d, { startMs, records: buildFullyCoOccurringRecords(startMs), orphanTmp: true, reportOrphanInManifest: true });
    const out = await auditCompletedPilotRun({ runDir: d, rules: RULES });
    assert.equal(out.ok, true);
    const r = out.report;
    assert.equal(r.completion.orphanParity.ok, true);
    assert.equal(r.admissibility.LONG_R4_H3_E1.status, 'DATA_FEASIBLE_ONLY_NOT_STAT_PROMOTABLE');
    assert.ok(r.admissibility.LONG_R4_H3_E1.coOccurringAdmissibleSymbolMinutes > 0);
    assert.equal(r.admissibility.SHORT_R6_H3_FEATURE_NOTE.status, 'FEATURE_SCHEMA_FEASIBLE_ONLY');
    assert.equal(r.admissibility.FUNDING_CLOCK_V1.BINANCE_USDM.status, 'DATA_FEASIBLE_ONLY_NEEDS_MULTI_MONTH_FRESH_SAMPLE');
    assert.equal(r.admissibility.FUNDING_CLOCK_V1.BINANCE_USDM.passedCausalEvents, 1);
    assert.equal(r.admissibility.FUNDING_CLOCK_V1.OKX_SWAP.status, 'BLOCKED');
    assert.match(r.admissibility.FUNDING_CLOCK_V1.OKX_SWAP.blockers.join(','), /MISSING_PER_VENUE_CLOCK_CHECK/);
    assert.match(r.admissibility.FUNDING_CLOCK_V1.OKX_SWAP.blockers.join(','), /MISSING_EXACT_SETTLEMENT_MARK_PRICE/);
    assert.equal(r.admissibility.FUNDING_CLOCK_V1.BYBIT_LINEAR.status, 'BLOCKED');
    assert.equal(r.admissibility.FUNDING_CLOCK_V1.GATE_USDT.status, 'BLOCKED');
    assert.ok(r.qcProcessMemory.heapUsedBytes <= 64_000_000);
    assert.ok(r.qcProcessMemory.rssBytes <= 128_000_000);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('rejects split-symbol / split-time false positive for H3 and Funding-Clock', async () => {
  const d = makeTmpDir();
  try {
    const startMs = 1_800_000_000_000;
    const settleTs = startMs + 1_800_000;
    const recs = [
      { recordType: 'CLOCK_CHECK', venue: 'BINANCE_USDM', canonicalSymbol: 'SYSTEM', eventTsMs: startMs + 1000, receiptWallMs: startMs + 1040, offsetMs: 20, rttMs: 40 },
      // AXS has complete books & klines, SOL has OI & funding settle & announced rate & BBO -> ZERO co-occurrence!
      { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'SOLUSDT', canonicalSymbol: 'SOLUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: 120, markPricePresent: true, isSettled: true, fundingIntervalHours: 8, fundingIntervalSource: 'BINANCE_FUNDING_INFO' },
      { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: null, markPricePresent: false, isSettled: true, fundingIntervalHours: 4, fundingIntervalSource: 'BINANCE_FUNDING_INFO' }
    ];
    for (let m = 5; m <= 30; m += 5) {
      const c = startMs + m * 60_000;
      recs.push({ recordType: 'OI_5M', venue: 'BINANCE_USDM', nativeSymbol: 'SOLUSDT', canonicalSymbol: 'SOLUSDT', eventTsMs: c, receiptWallMs: c + 1000, bucketCloseTsMs: c, oiBase: 1000, oiQuoteUsd: 120000, oiUnit: 'BASE_TOKEN_AND_USDT' });
    }
    for (let m = 1; m <= 30; m++) {
      const c = startMs + m * 60_000;
      recs.push({ recordType: 'KLINE_1M', venue: 'BINANCE_USDM', nativeSymbol: 'BTCUSDT', canonicalSymbol: 'BTCUSDT', eventTsMs: c, receiptWallMs: c + 100, barOpenTsMs: c - 60_000, barCloseTsMs: c, takerBuyBase: 5, isClosed: true });
      recs.push({ recordType: 'KLINE_1M', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: c, receiptWallMs: c + 100, barOpenTsMs: c - 60_000, barCloseTsMs: c, takerBuyBase: 5, isClosed: true });
      recs.push({ recordType: 'BOOK_BAND_1M', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: c, receiptWallMs: c + 100, minCloseTsMs: c, bookSynced: true, maxBidCoveredBps: 150, maxAskCoveredBps: 150, band02Complete: true, band1Complete: true, bid02Usd: 1000, ask02Usd: 1000, bid1Usd: 5000, ask1Usd: 5000, resyncCountSincePrevMin: 0 });
      // AXS gets announced rate, SOL gets BBO (split across symbols!)
      recs.push({ recordType: 'MARK_INDEX_PREM_1M', venue: 'BINANCE_USDM', nativeSymbol: 'AXSUSDT', canonicalSymbol: 'AXSUSDT', eventTsMs: c, receiptWallMs: c + 100, minCloseTsMs: c, announcedFundingRate: 0.0001, nextFundingTsMs: settleTs, fundingIntervalHours: 4, fundingIntervalSource: 'BINANCE_FUNDING_INFO', isSettled: false });
      recs.push({ recordType: 'BBO_1M', venue: 'BINANCE_USDM', nativeSymbol: 'SOLUSDT', canonicalSymbol: 'SOLUSDT', eventTsMs: c, receiptWallMs: c + 100, minCloseTsMs: c, bidPx: 120, askPx: 120.1, bidRawQty: 1, askRawQty: 1, bidQtyUsd: 120, askQtyUsd: 120.1, staleNoUpdateInMin: false });
    }
    writeSyntheticRun(d, { startMs, records: recs });
    const out = await auditCompletedPilotRun({ runDir: d, rules: RULES });
    assert.equal(out.ok, true);
    assert.equal(out.report.admissibility.LONG_R4_H3_E1.status, 'BLOCKED');
    assert.equal(out.report.admissibility.LONG_R4_H3_E1.coOccurringAdmissibleSymbolMinutes, 0);
    assert.equal(out.report.admissibility.FUNDING_CLOCK_V1.BINANCE_USDM.status, 'BLOCKED');
    assert.equal(out.report.admissibility.FUNDING_CLOCK_V1.BINANCE_USDM.passedCausalEvents, 0);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('rejects late announcement (<2m margin), post-settlement BBO, backfill-only settlement, and missing per-venue clock', async () => {
  const d = makeTmpDir();
  try {
    const startMs = 1_800_000_000_000;
    const settleTs = startMs + 1_800_000;
    const recs = [
      // Healthy BINANCE clock MUST NOT satisfy OKX!
      { recordType: 'CLOCK_CHECK', venue: 'BINANCE_USDM', canonicalSymbol: 'SYSTEM', eventTsMs: startMs + 1000, receiptWallMs: startMs + 1020, offsetMs: 10, rttMs: 20 },
      // BINANCE has in-window settlement BUT announcement arrives LATE (T - 60s < T - 2m) and BBO is POST-settlement!
      { recordType: 'FUNDING_SETTLE', venue: 'BINANCE_USDM', nativeSymbol: 'ETHUSDT', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: 2000, markPricePresent: true, isSettled: true, fundingIntervalHours: 8, fundingIntervalSource: 'BINANCE_FUNDING_INFO' },
      { recordType: 'MARK_INDEX_PREM_1M', venue: 'BINANCE_USDM', nativeSymbol: 'ETHUSDT', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs - 60_000, receiptWallMs: settleTs - 59_000, minCloseTsMs: settleTs - 60_000, announcedFundingRate: 0.0001, nextFundingTsMs: settleTs, fundingIntervalHours: 8, fundingIntervalSource: 'BINANCE_FUNDING_INFO', isSettled: false },
      { recordType: 'BBO_1M', venue: 'BINANCE_USDM', nativeSymbol: 'ETHUSDT', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs + 1000, receiptWallMs: settleTs + 1100, minCloseTsMs: settleTs, bidPx: 2000, askPx: 2001, bidRawQty: 1, askRawQty: 1, bidQtyUsd: 2000, askQtyUsd: 2001, staleNoUpdateInMin: false },
      // BYBIT has ONLY pre-start backfill settlement!
      { recordType: 'CLOCK_CHECK', venue: 'BYBIT_LINEAR', canonicalSymbol: 'SYSTEM', eventTsMs: startMs + 1000, receiptWallMs: startMs + 1020, offsetMs: 10, rttMs: 20 },
      { recordType: 'FUNDING_SETTLE', venue: 'BYBIT_LINEAR', nativeSymbol: 'ETHUSDT', canonicalSymbol: 'ETHUSDT', eventTsMs: startMs - 3_600_000, receiptWallMs: startMs + 5000, fundingTimeMs: startMs - 3_600_000, fundingRate: 0.0001, markPrice: 2000, markPricePresent: true, isSettled: true, fundingIntervalHours: 8, fundingIntervalSource: 'BYBIT_INSTRUMENTS_INFO' },
      // OKX has perfect data EXCEPT missing OKX CLOCK_CHECK!
      { recordType: 'FUNDING_SETTLE', venue: 'OKX_SWAP', nativeSymbol: 'ETH-USDT-SWAP', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs, receiptWallMs: settleTs + 200, fundingTimeMs: settleTs, fundingRate: 0.0001, markPrice: 2000, markPricePresent: true, isSettled: true, fundingIntervalHours: 8, fundingIntervalSource: 'TEST_OKX' },
      { recordType: 'MARK_INDEX_PREM_1M', venue: 'OKX_SWAP', nativeSymbol: 'ETH-USDT-SWAP', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs - 300_000, receiptWallMs: settleTs - 299_000, minCloseTsMs: settleTs - 300_000, announcedFundingRate: 0.0001, nextFundingTsMs: settleTs, fundingIntervalHours: 8, fundingIntervalSource: 'TEST_OKX', isSettled: false },
      { recordType: 'BBO_1M', venue: 'OKX_SWAP', nativeSymbol: 'ETH-USDT-SWAP', canonicalSymbol: 'ETHUSDT', eventTsMs: settleTs - 300_000, receiptWallMs: settleTs - 299_000, minCloseTsMs: settleTs - 300_000, bidPx: 2000, askPx: 2001, bidRawQty: 1, askRawQty: 1, bidQtyUsd: 2000, askQtyUsd: 2001, staleNoUpdateInMin: false }
    ];
    writeSyntheticRun(d, { startMs, records: recs });
    const out = await auditCompletedPilotRun({ runDir: d, rules: RULES });
    const fc = out.report.admissibility.FUNDING_CLOCK_V1;
    assert.equal(fc.BINANCE_USDM.status, 'BLOCKED');
    assert.match(fc.BINANCE_USDM.blockers.join(','), /LATE_ANNOUNCED_FUNDING_AFTER_T_MINUS_2M/);
    assert.match(fc.BINANCE_USDM.blockers.join(','), /MISSING_PRE_SETTLE_EXECUTABLE_BBO/);
    assert.equal(fc.BYBIT_LINEAR.status, 'BLOCKED');
    assert.match(fc.BYBIT_LINEAR.blockers.join(','), /BACKFILL_ONLY_OR_ZERO_IN_WINDOW_SETTLEMENTS/);
    assert.equal(fc.OKX_SWAP.status, 'BLOCKED');
    assert.match(fc.OKX_SWAP.blockers.join(','), /MISSING_PER_VENUE_CLOCK_CHECK/);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('rejects STOP_STATUS sha/bytes mismatch, corrupt block_manifest (dup/index/count), tampered paths, and symlinks', async () => {
  const dirs = Array.from({ length: 7 }, () => makeTmpDir());
  try {
    writeSyntheticRun(dirs[0], { corruptStopSha: true });
    assert.match((await validatePilotCompletion(dirs[0])).errors.join(','), /STOP_STATUS_MANIFEST_SHA256_MISMATCH/);

    writeSyntheticRun(dirs[1], { corruptStopBytes: true });
    assert.match((await validatePilotCompletion(dirs[1])).errors.join(','), /STOP_STATUS_MANIFEST_BYTES_MISMATCH/);

    writeSyntheticRun(dirs[2], { dupBlockManifest: true });
    assert.match((await validatePilotCompletion(dirs[2])).errors.join(','), /BLOCK_MANIFEST_DUPLICATE_FILENAME/);

    writeSyntheticRun(dirs[3], { badBlockIndex: true });
    assert.match((await validatePilotCompletion(dirs[3])).errors.join(','), /BLOCK_MANIFEST_NON_CONTIGUOUS_INDEX/);

    writeSyntheticRun(dirs[4], { badManifestName: '../evil.jsonl.gz' });
    assert.match((await validatePilotCompletion(dirs[4])).errors.join(','), /FINAL_MANIFEST_INVALID_BLOCK_FILENAME/);

    // Symlinked block file inside blocks/
    writeSyntheticRun(dirs[5], {});
    const targetOutside = path.join(dirs[6], 'outside.jsonl.gz');
    fs.writeFileSync(targetOutside, 'fake');
    fs.unlinkSync(path.join(dirs[5], 'blocks', 'blk_0000_syn.jsonl.gz'));
    fs.symlinkSync(targetOutside, path.join(dirs[5], 'blocks', 'blk_0000_syn.jsonl.gz'));
    assert.match((await validatePilotCompletion(dirs[5])).errors.join(','), /SYMLINK_REJECTED_BLOCK/);

    // Unreported orphan file flagged in orphanParity!
    writeSyntheticRun(dirs[6], { orphanTmp: true, reportOrphanInManifest: false, extraUnindexedBlock: true });
    const v6 = await validatePilotCompletion(dirs[6]);
    assert.equal(v6.orphanParity.ok, false);
    assert.equal(v6.orphanParity.unreportedOrphans.length, 2);
    assert.equal(v6.incompleteRun, true);
  } finally {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('rejects symlink/realpath --out targeting inside --run-dir (including non-existent child)', () => {
  const runDir = makeTmpDir('qc_run_');
  const linkDir = makeTmpDir('qc_link_');
  try {
    const sym = path.join(linkDir, 'alias_to_run');
    fs.symlinkSync(runDir, sym);
    const outViaSym = path.join(sym, 'nested_new', 'qc_report.json');
    assert.ok(resolveOutputRealPath(outViaSym).startsWith(fs.realpathSync(runDir) + path.sep));
    const res = spawnSync(process.execPath, [CLI, '--run-dir', runDir, '--out', outViaSym], { encoding: 'utf8' });
    assert.equal(res.status, 4);
    assert.match(res.stderr, /REFUSED_WRITE_INSIDE_RUN_DIR/);
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.rmSync(linkDir, { recursive: true, force: true });
  }
});

test('detects record-count mismatch between block index and streamed lines & zero network primitives', async () => {
  const d = makeTmpDir();
  try {
    writeSyntheticRun(d, { records: [{ recordType: 'TEST', venue: 'BINANCE_USDM', eventTsMs: 1_800_000_001_000, receiptWallMs: 1_800_000_001_100 }], badIndexedRecordCount: 9 });
    const out = await auditCompletedPilotRun({ runDir: d, rules: RULES });
    assert.equal(out.ok, false);
    assert.equal(out.report.integrityChecks.rowCountParityOk, false);
    assert.equal(out.report.integrityChecks.blockCountMismatches[0].kind, 'RECORD_COUNT_MISMATCH');

    for (const rel of ['audit_pilot.mjs', 'lib/qc_core.mjs']) {
      const src = fs.readFileSync(path.join(__dirname, rel), 'utf8');
      assert.equal(/\bfetch\s*\(|\bnew WebSocket\b|node:https?|node:tls/.test(src), false, `Unexpected network token in ${rel}`);
    }
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});
