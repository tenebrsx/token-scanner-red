/**
 * Pure offline streaming QC validator and aggregator (v2 hardened) for completed fresh_data_pilot_24h runs.
 * - ZERO network calls, ZERO writes to runDir, ZERO strategy scoring / PnL / signal evaluation.
 * - Per-symbol/minute causal co-occurrence for LONG_R4_H3_E1 & SHORT_R6_H3_FEATURE_NOTE.
 * - Per-venue/native-symbol/in-window-settlement causal co-occurrence for FUNDING_CLOCK_V1
 *   (strictly requires per-venue clock check — NEVER borrows Binance clock for another venue!).
 * - Strict STOP_STATUS finalManifestSha256/bytes parity, exact block_manifest.jsonl index/dup/hash/rawSha parity,
 *   orphan parity, single-segment non-symlink realpath containment.
 * - Constant-memory histograms + compact per-minute maps (<=64MB heap / <=128MB RSS).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import readline from 'node:readline';

const HEX64_RE = /^[0-9a-f]{64}$/;
const INVALID_INTERVAL_SOURCES = new Set([
  'MISSING',
  'MISSING_NOT_DEFAULTED',
  'MISSING_ON_OKX_PLANNED_FEEDS',
  'MISSING_OR_ZERO',
  'UNSPECIFIED',
  ''
]);

export function sha256FileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const s = fs.createReadStream(filePath);
    s.on('data', (chunk) => {
      bytes += chunk.length;
      hash.update(chunk);
    });
    s.on('error', reject);
    s.on('end', () => resolve({ sha256: hash.digest('hex'), bytes }));
  });
}

function isSingleSegmentBlockName(name) {
  return typeof name === 'string'
    && name.length > 0
    && path.basename(name) === name
    && !name.includes('/')
    && !name.includes('\\')
    && !name.includes('..')
    && !name.includes('\0')
    && name.endsWith('.jsonl.gz');
}

function assertRegularContainedFile(filePath, containerRealDir, label, errors) {
  let lst;
  try {
    lst = fs.lstatSync(filePath);
  } catch {
    errors.push(`MISSING_${label}:${path.basename(filePath)}`);
    return null;
  }
  if (lst.isSymbolicLink()) {
    errors.push(`SYMLINK_REJECTED_${label}:${path.basename(filePath)}`);
    return null;
  }
  if (!lst.isFile()) {
    errors.push(`NOT_REGULAR_FILE_${label}:${path.basename(filePath)}`);
    return null;
  }
  let realFile;
  try {
    realFile = fs.realpathSync(filePath);
  } catch (e) {
    errors.push(`REALPATH_FAILED_${label}:${e.message}`);
    return null;
  }
  if (!realFile.startsWith(containerRealDir + path.sep)) {
    errors.push(`PATH_ESCAPE_REJECTED_${label}:${path.basename(filePath)}`);
    return null;
  }
  return { realFile, size: lst.size };
}

function createHistogram(edges) {
  return { edges, counts: new Array(edges.length + 1).fill(0), n: 0, min: null, max: null, sum: 0 };
}

function histAdd(h, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  h.n += 1;
  h.sum += value;
  if (h.min === null || value < h.min) h.min = value;
  if (h.max === null || value > h.max) h.max = value;
  let idx = h.edges.length;
  for (let i = 0; i < h.edges.length; i++) {
    if (value <= h.edges[i]) { idx = i; break; }
  }
  h.counts[idx] += 1;
}

function histQuantileUpper(h, q) {
  if (h.n === 0) return null;
  const target = Math.ceil(q * h.n);
  let cum = 0;
  for (let i = 0; i < h.counts.length; i++) {
    cum += h.counts[i];
    if (cum >= target) return i < h.edges.length ? `<= ${h.edges[i]}` : `> ${h.edges[h.edges.length - 1]}`;
  }
  return null;
}

function histSummary(h) {
  if (h.n === 0) return { n: 0, min: null, max: null, mean: null, p50Bucket: null, p95Bucket: null, p99Bucket: null };
  return {
    n: h.n,
    min: Number(h.min.toFixed(3)),
    max: Number(h.max.toFixed(3)),
    mean: Number((h.sum / h.n).toFixed(3)),
    p50Bucket: histQuantileUpper(h, 0.50),
    p95Bucket: histQuantileUpper(h, 0.95),
    p99Bucket: histQuantileUpper(h, 0.99)
  };
}

function listFilesRecursiveNoFollow(dirPath, relBase = dirPath, symlinksFound = []) {
  const out = [];
  if (!fs.existsSync(dirPath)) return { files: out, symlinksFound };
  for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, ent.name);
    const rel = path.relative(relBase, full);
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink()) {
      symlinksFound.push(rel);
      continue;
    }
    if (lst.isDirectory()) listFilesRecursiveNoFollow(full, relBase, symlinksFound).files.forEach((f) => out.push(f));
    else if (lst.isFile()) out.push({ rel, full, bytes: lst.size });
  }
  return { files: out, symlinksFound };
}

export async function validatePilotCompletion(runDir, limits = { maxTotalBytes: 25_000_000 }) {
  const errors = [];
  const warnings = [];
  const resolved = path.resolve(runDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { ok: false, errors: [`RUN_DIR_NOT_FOUND:${resolved}`], warnings };
  }
  const runDirReal = fs.realpathSync(resolved);

  // 1. Refuse live/running pilot!
  if (fs.existsSync(path.join(runDirReal, 'pilot.lock'))) {
    errors.push('PILOT_LOCK_STILL_PRESENT_REFUSING_LIVE_OR_UNCLEAN_RUN');
    return { ok: false, errors, warnings };
  }

  // 2. Validate STOP_STATUS.json & FINAL_MANIFEST.json are regular contained non-symlink files
  const stopPath = path.join(runDirReal, 'STOP_STATUS.json');
  const manifestPath = path.join(runDirReal, 'FINAL_MANIFEST.json');
  const stopInfo = assertRegularContainedFile(stopPath, runDirReal, 'STOP_STATUS_JSON', errors);
  const manInfo = assertRegularContainedFile(manifestPath, runDirReal, 'FINAL_MANIFEST_JSON', errors);
  if (!stopInfo || !manInfo) {
    return { ok: false, errors, warnings };
  }

  let stopStatus;
  let finalManifest;
  try {
    stopStatus = JSON.parse(fs.readFileSync(stopInfo.realFile, 'utf8'));
  } catch (e) {
    return { ok: false, errors: [`CORRUPT_STOP_STATUS_JSON:${e.message}`], warnings };
  }
  try {
    finalManifest = JSON.parse(fs.readFileSync(manInfo.realFile, 'utf8'));
  } catch (e) {
    return { ok: false, errors: [`CORRUPT_FINAL_MANIFEST_JSON:${e.message}`], warnings };
  }

  if (!stopStatus.runId || !stopStatus.stoppedAtUtc || !stopStatus.stopReason) {
    errors.push('STOP_STATUS_MISSING_REQUIRED_FIELDS');
  }
  const fmRunId = finalManifest.runId ?? finalManifest.r;
  if (!fmRunId || fmRunId !== stopStatus.runId) {
    errors.push(`RUN_ID_MISMATCH:stop=${stopStatus.runId},manifest=${fmRunId}`);
  }

  // Exact STOP_STATUS -> FINAL_MANIFEST byte & SHA-256 parity!
  const manDigest = await sha256FileStream(manInfo.realFile);
  if (!Number.isInteger(stopStatus.finalManifestBytes)) {
    errors.push('STOP_STATUS_MISSING_FINAL_MANIFEST_BYTES');
  } else if (stopStatus.finalManifestBytes !== manDigest.bytes) {
    errors.push(`STOP_STATUS_MANIFEST_BYTES_MISMATCH:stop=${stopStatus.finalManifestBytes},disk=${manDigest.bytes}`);
  }
  if (typeof stopStatus.finalManifestSha256 !== 'string' || !HEX64_RE.test(stopStatus.finalManifestSha256)) {
    errors.push('STOP_STATUS_MISSING_OR_INVALID_FINAL_MANIFEST_SHA256');
  } else if (stopStatus.finalManifestSha256 !== manDigest.sha256) {
    errors.push(`STOP_STATUS_MANIFEST_SHA256_MISMATCH:stop=${stopStatus.finalManifestSha256},disk=${manDigest.sha256}`);
  }
  if (stopStatus.blocksClosed !== undefined && stopStatus.blocksClosed !== finalManifest.blocksClosed) {
    errors.push(`STOP_STATUS_BLOCKS_CLOSED_MISMATCH:stop=${stopStatus.blocksClosed},fm=${finalManifest.blocksClosed}`);
  }
  if (stopStatus.orphanArtifactCount !== undefined && finalManifest.orphanArtifactCount !== undefined
      && stopStatus.orphanArtifactCount !== finalManifest.orphanArtifactCount) {
    errors.push(`STOP_STATUS_ORPHAN_COUNT_MISMATCH:stop=${stopStatus.orphanArtifactCount},fm=${finalManifest.orphanArtifactCount}`);
  }

  if (!Array.isArray(finalManifest.blocks)) {
    errors.push('FINAL_MANIFEST_COMPACT_OR_MISSING_BLOCKS_INDEX');
    return { ok: false, errors, warnings, stopStatus, finalManifest };
  }
  if (finalManifest.blocksClosed !== finalManifest.blocks.length) {
    errors.push(`BLOCKS_CLOSED_MISMATCH:closed=${finalManifest.blocksClosed},indexed=${finalManifest.blocks.length}`);
  }

  const startMs = finalManifest.startUtc ? Date.parse(finalManifest.startUtc) : null;
  const deadlineMs = finalManifest.deadlineUtc ? Date.parse(finalManifest.deadlineUtc) : null;
  const stoppedMs = finalManifest.stoppedUtc ? Date.parse(finalManifest.stoppedUtc) : Date.parse(stopStatus.stoppedAtUtc);
  if (!Number.isFinite(startMs) || !Number.isFinite(deadlineMs) || deadlineMs <= startMs) {
    errors.push('INVALID_START_OR_DEADLINE_UTC');
  } else if (deadlineMs - startMs > (limits.maxPilotElapsedMs ?? 86_400_000)) {
    errors.push(`DEADLINE_SPAN_EXCEEDS_24H:${deadlineMs - startMs}ms`);
  }

  // 3. Exact block_manifest.jsonl parity (duplicates, index sequence, order, hash, bytes, recordCount)
  const bmPath = path.join(runDirReal, 'block_manifest.jsonl');
  const bmEntries = [];
  const bmByName = new Map();
  const bmIndexes = new Set();
  if (fs.existsSync(bmPath) || finalManifest.blocks.length > 0) {
    const bmInfo = assertRegularContainedFile(bmPath, runDirReal, 'BLOCK_MANIFEST_JSONL', errors);
    if (bmInfo) {
      const rawLines = fs.readFileSync(bmInfo.realFile, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
      for (let i = 0; i < rawLines.length; i++) {
        let entry;
        try {
          entry = JSON.parse(rawLines[i]);
        } catch {
          errors.push(`CORRUPT_BLOCK_MANIFEST_JSONL_LINE:${i}`);
          continue;
        }
        if (!isSingleSegmentBlockName(entry?.fileName)) {
          errors.push(`BLOCK_MANIFEST_INVALID_FILENAME:${entry?.fileName}`);
        }
        if (bmByName.has(entry.fileName)) {
          errors.push(`BLOCK_MANIFEST_DUPLICATE_FILENAME:${entry.fileName}`);
        } else {
          bmByName.set(entry.fileName, entry);
        }
        if (!Number.isInteger(entry.blockIndex) || entry.blockIndex !== i) {
          errors.push(`BLOCK_MANIFEST_NON_CONTIGUOUS_INDEX:line=${i},blockIndex=${entry.blockIndex}`);
        }
        if (bmIndexes.has(entry.blockIndex)) {
          errors.push(`BLOCK_MANIFEST_DUPLICATE_INDEX:${entry.blockIndex}`);
        } else {
          bmIndexes.add(entry.blockIndex);
        }
        if (!HEX64_RE.test(entry.gzSha256 || '') || !Number.isInteger(entry.gzBytes) || entry.gzBytes < 0 || !Number.isInteger(entry.recordCount) || entry.recordCount < 0) {
          errors.push(`BLOCK_MANIFEST_INVALID_FIELDS:${entry.fileName}`);
        }
        bmEntries.push(entry);
      }
      if (bmEntries.length !== finalManifest.blocks.length) {
        errors.push(`BLOCK_MANIFEST_COUNT_MISMATCH:bm=${bmEntries.length},fm=${finalManifest.blocks.length}`);
      }
    }
  }

  // 4. Verify blocks/ directory and every indexed gzip block (path safety, non-symlink, SHA-256, parity)
  const blocksDir = path.join(runDirReal, 'blocks');
  let blocksDirReal = null;
  if (fs.existsSync(blocksDir)) {
    const bLst = fs.lstatSync(blocksDir);
    if (bLst.isSymbolicLink() || !bLst.isDirectory()) {
      errors.push('BLOCKS_DIR_SYMLINK_OR_INVALID');
    } else {
      blocksDirReal = fs.realpathSync(blocksDir);
      if (!blocksDirReal.startsWith(runDirReal + path.sep)) {
        errors.push('BLOCKS_DIR_ESCAPES_RUN_DIR');
        blocksDirReal = null;
      }
    }
  } else if (finalManifest.blocks.length > 0) {
    errors.push('MISSING_BLOCKS_DIR_WITH_NONZERO_BLOCKS');
  }

  const indexedNames = new Set();
  const verifiedBlocks = [];
  for (let i = 0; i < finalManifest.blocks.length; i++) {
    const blk = finalManifest.blocks[i];
    if (!isSingleSegmentBlockName(blk?.fileName)) {
      errors.push(`FINAL_MANIFEST_INVALID_BLOCK_FILENAME:${blk?.fileName}`);
      continue;
    }
    if (!HEX64_RE.test(blk?.gzSha256 || '') || !Number.isInteger(blk?.gzBytes) || !Number.isInteger(blk?.recordCount)) {
      errors.push(`INVALID_BLOCK_INDEX_ENTRY:${blk.fileName}`);
      continue;
    }
    if (indexedNames.has(blk.fileName)) {
      errors.push(`DUPLICATE_INDEXED_BLOCK:${blk.fileName}`);
      continue;
    }
    indexedNames.add(blk.fileName);

    const bm = bmEntries[i];
    if (bm && (bm.fileName !== blk.fileName || bm.gzSha256 !== blk.gzSha256 || bm.gzBytes !== blk.gzBytes || bm.recordCount !== blk.recordCount)) {
      errors.push(`BLOCK_MANIFEST_FINAL_MANIFEST_MISMATCH:idx=${i},bm=${bm.fileName},fm=${blk.fileName}`);
      continue;
    }
    if (bm && Number.isFinite(deadlineMs) && Number.isFinite(bm.closedAtMs) && bm.closedAtMs >= deadlineMs) {
      errors.push(`BLOCK_CLOSED_AT_OR_AFTER_DEADLINE:${blk.fileName}`);
    }
    if (!blocksDirReal) continue;

    const full = path.join(blocksDirReal, blk.fileName);
    const info = assertRegularContainedFile(full, blocksDirReal, `BLOCK_${blk.fileName}`, errors);
    if (!info) continue;

    const { sha256, bytes } = await sha256FileStream(info.realFile);
    if (bytes !== blk.gzBytes) {
      errors.push(`BLOCK_SIZE_MISMATCH:${blk.fileName}:disk=${bytes},idx=${blk.gzBytes}`);
      continue;
    }
    if (sha256 !== blk.gzSha256) {
      errors.push(`BLOCK_SHA256_MISMATCH:${blk.fileName}:disk=${sha256},idx=${blk.gzSha256}`);
      continue;
    }
    verifiedBlocks.push({
      blockIndex: i,
      fileName: blk.fileName,
      fullPath: info.realFile,
      gzBytes: bytes,
      gzSha256: sha256,
      indexedRecordCount: blk.recordCount,
      closedAtMs: bm?.closedAtMs ?? null,
      rawBytes: bm?.rawBytes ?? null,
      rawSha256: bm?.rawSha256 ?? null
    });
  }

  // 5. Inventory all files (no symlink follow), orphans, and orphan parity
  const inv = listFilesRecursiveNoFollow(runDirReal);
  for (const s of inv.symlinksFound) {
    errors.push(`SYMLINK_FOUND_INSIDE_RUN_DIR:${s}`);
  }
  let totalBytes = 0;
  let blockBytes = 0;
  let logBytes = 0;
  let manifestBytes = 0;
  let otherBytes = 0;
  const orphanFiles = [];
  for (const f of inv.files) {
    totalBytes += f.bytes;
    if (f.rel.endsWith('.tmp')) {
      orphanFiles.push({ rel: f.rel, fileName: path.basename(f.rel), kind: 'TEMP_FILE_LEFTOVER', bytes: f.bytes });
      otherBytes += f.bytes;
    } else if (f.rel.startsWith('blocks' + path.sep)) {
      blockBytes += f.bytes;
      if (!indexedNames.has(path.basename(f.rel))) {
        orphanFiles.push({ rel: f.rel, fileName: path.basename(f.rel), kind: 'UNINDEXED_BLOCK_FILE', bytes: f.bytes });
      }
    } else if (f.rel.startsWith('logs' + path.sep)) {
      logBytes += f.bytes;
    } else if (f.rel === 'FINAL_MANIFEST.json' || f.rel === 'STOP_STATUS.json' || f.rel === 'block_manifest.jsonl') {
      manifestBytes += f.bytes;
    } else {
      otherBytes += f.bytes;
    }
  }

  const reportedOrphans = Array.isArray(finalManifest.orphanArtifacts) ? finalManifest.orphanArtifacts : [];
  const reportedNames = new Set(reportedOrphans.map((o) => o?.fileName).filter(Boolean));
  const diskOrphanNames = new Set(orphanFiles.map((o) => o.fileName));
  const unreportedOrphans = orphanFiles.filter((o) => !reportedNames.has(o.fileName));
  const missingReportedOrphans = reportedOrphans.filter((o) => o?.fileName && !diskOrphanNames.has(o.fileName));
  const orphanParityOk = unreportedOrphans.length === 0 && missingReportedOrphans.length === 0
    && (finalManifest.orphanArtifactCount === undefined || finalManifest.orphanArtifactCount === reportedOrphans.length);
  if (orphanFiles.length > 0) warnings.push(`ORPHAN_FILES_ON_DISK:${orphanFiles.length}`);
  if (!orphanParityOk) warnings.push(`ORPHAN_PARITY_MISMATCH:unreported=${unreportedOrphans.length},missingReported=${missingReportedOrphans.length}`);
  if (totalBytes > limits.maxTotalBytes) {
    errors.push(`TOTAL_BYTES_EXCEEDED:${totalBytes}>${limits.maxTotalBytes}`);
  }

  const incompleteRun = Boolean(finalManifest.unflushedPendingRecords > 0 || orphanFiles.length > 0 || stopStatus.exitCode !== 0);
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    incompleteRun,
    runId: finalManifest.runId,
    startUtc: finalManifest.startUtc || null,
    startMs,
    deadlineUtc: finalManifest.deadlineUtc || null,
    deadlineMs,
    stoppedUtc: stopStatus.stoppedAtUtc,
    stoppedMs,
    stopReason: stopStatus.stopReason,
    exitCode: stopStatus.exitCode,
    deadlineExceededAtStop: Boolean(stopStatus.deadlineExceededAtStop || finalManifest.deadlineExceededAtStop),
    finalManifestSha256: manDigest.sha256,
    finalManifestBytes: manDigest.bytes,
    manifestOrphanCount: finalManifest.orphanArtifactCount ?? reportedOrphans.length,
    manifestOrphans: reportedOrphans,
    orphanParity: { ok: orphanParityOk, unreportedOrphans, missingReportedOrphans },
    manifestTotalRecords: finalManifest.totalRecordsWritten ?? null,
    manifestUnflushedPendingRecords: finalManifest.unflushedPendingRecords ?? 0,
    manifestDeadlineRejectCount: finalManifest.deadlineRejectCount ?? 0,
    manifestDuplicatesSkipped: finalManifest.duplicatesSkipped ?? 0,
    manifestConflictsQuarantined: finalManifest.conflictsQuarantined ?? 0,
    byteSummary: {
      totalBytes,
      maxTotalBytes: limits.maxTotalBytes,
      withinCap: totalBytes <= limits.maxTotalBytes,
      blockBytes,
      logBytes,
      manifestBytes,
      otherBytes,
      fileCount: inv.files.length,
      symlinkCount: inv.symlinksFound.length,
      orphanFileCount: orphanFiles.length,
      orphanFiles
    },
    verifiedBlocks
  };
}

function getOrMap(parent, key, initFn) {
  let v = parent.get(key);
  if (v === undefined) { v = initFn(); parent.set(key, v); }
  return v;
}

export function createQcAggregator({ startMs, deadlineMs, rules }) {
  const coreSet = new Set(rules.coreSymbols12);
  const altSymbols = rules.altSymbols11;
  const latLim = rules.limits?.maxAllowedReceiptLatencyMs || { KLINE_1M: 15000, BOOK_BAND_1M: 15000, MARK_INDEX_PREM_1M: 15000, OI_5M: 120000, FUNDING_SETTLE: 600000 };
  const fcRule = rules.admissibilityExperiments?.FUNDING_CLOCK_V1 || {};
  const fcLookaheadMs = fcRule.preSettleLookaheadMs ?? 900_000;
  const fcMarginMs = fcRule.minExecutionMarginMs ?? 120_000;
  const fcTolMs = fcRule.deadlineMatchToleranceMs ?? 1000;
  const fcMaxOffset = fcRule.maxAbsClockOffsetMs ?? 250;
  const fcMaxUncert = fcRule.maxClockUncertaintyBoundMs ?? 250;
  const fcMaxAnnAgeMs = fcRule.maxAnnouncementAgeMs ?? 60_000;
  const maxFundGapMs = rules.limits?.maxExpectedFundingGapMs ?? 36_000_000;
  const skewTolMs = rules.limits?.clockSkewToleranceFutureMs ?? 2000;
  const ntpWarnMs = rules.limits?.ntpWarnAbsOffsetMs ?? 250;

  const latencyEdges = [-2000, -500, -250, -100, -1, 0, 50, 100, 250, 500, 1000, 2000, 5000, 15000, 60000];
  const covBpsEdges = [5, 10, 20, 50, 100, 200, 500, 1000];

  // Compact per-symbol causal stores (small for 12 symbols × 24h)
  const bnKlines = new Map(); // canonical -> Map<minBucket, { recvMs, closeMs, takerBuyOk, causalOk }>
  const bnBooks = new Map();  // canonical -> Map<minBucket, { recvMs, complete, causalOk }>
  const bnPrem = new Map();   // canonical -> Map<minBucket, { recvMs, causalOk }>
  const bnOi5m = new Map();   // canonical -> Array<{ bucketCloseTsMs, recvMs, unitOk }>
  const bnFundBySym = new Map(); // canonical -> Array<{ fundingTimeMs, recvMs, valid }>

  // Funding-Clock V1 stores keyed strictly by venue|nativeSymbol!
  const fcSettleByKey = new Map(); // "VENUE|NATIVE_SYM" -> Array<settlement>
  const fcAnnByKey = new Map();    // "VENUE|NATIVE_SYM" -> Array<announcement inside pre-settle window>
  const fcBboByKey = new Map();    // "VENUE|NATIVE_SYM" -> Map<minBucket, { eventTsMs, recvMs, eligible }>
  const clockByVenue = {};         // venue -> stats

  const state = {
    streamedRows: 0,
    malformedRows: 0,
    postDeadlineDataRows: 0,
    backfillPreStartCounts: {},
    freshInWindowCounts: {},
    eventTsAbsentCounts: {},
    causalOrdering: {
      freshChecked: 0,
      receiptGteEvent: 0,
      eventAheadWithin2s: 0,
      futureViolationGt2s: 0,
      futureViolationSamples: []
    },
    latencyByVenueType: {},
    minuteCoverage: {},
    minObservedCloseMs: null,
    maxObservedCloseMs: null,
    bookStats: {},
    bboStats: {},
    fundingSettle: {},
    fundingAnnounced: {},
    oiStats: {},
    liqStats: {},
    availabilityNa: [],
    gapCounts: {},
    healthSeries: { count: 0, firstTsMs: null, lastTsMs: null, firstDirBytes: null, lastDirBytes: null, maxDirBytes: null, maxHeapUsedBytes: null, maxRssBytes: null },
    blockGrowth: []
  };

  const bump = (obj, k, d = 1) => { obj[k] = (obj[k] || 0) + d; };
  const getMinBucket = (r) => {
    const t = r.barCloseTsMs ?? r.minCloseTsMs ?? r.bucketCloseTsMs;
    return Number.isFinite(t) ? Math.round(t / 60_000) : null;
  };
  const trackCov = (venue, sym, rt, bucket, isPartial = false) => {
    const key = `${venue}|${sym}|${rt}`;
    if (!state.minuteCoverage[key]) state.minuteCoverage[key] = { mins: new Set(), dups: 0, partialFlow: 0 };
    const c = state.minuteCoverage[key];
    if (bucket !== null) {
      if (c.mins.has(bucket)) c.dups += 1;
      else c.mins.add(bucket);
    }
    if (isPartial) c.partialFlow += 1;
  };

  const isValidIntervalSource = (src) => typeof src === 'string' && !INVALID_INTERVAL_SOURCES.has(src);
  const ensureClockObj = (venue) => {
    if (!clockByVenue[venue]) {
      clockByVenue[venue] = {
        count: 0, minOffsetMs: null, maxOffsetMs: null, maxAbsOffsetMs: null,
        maxRttMs: null, maxUncertaintyBoundMs: null, skewAbove250msCount: 0, uncertaintyAbove250msCount: 0
      };
    }
    return clockByVenue[venue];
  };

  function ingest(rec) {
    state.streamedRows += 1;
    if (!rec || typeof rec !== 'object' || !rec.recordType || !rec.venue) {
      state.malformedRows += 1;
      return;
    }
    const rt = rec.recordType;
    const venue = rec.venue;
    const sym = rec.canonicalSymbol || 'UNKNOWN';
    const nativeSym = rec.nativeSymbol || sym;
    const recv = Number.isFinite(rec.receiptWallMs) ? rec.receiptWallMs : null;
    const ev = rec.eventTsMs === null || rec.eventTsMs === undefined ? null : (Number.isFinite(rec.eventTsMs) ? rec.eventTsMs : NaN);
    if (recv === null || Number.isNaN(ev)) { state.malformedRows += 1; return; }
    if (Number.isFinite(deadlineMs) && recv >= deadlineMs) state.postDeadlineDataRows += 1;

    const vk = `${venue}:${rt}`;
    const isBackfill = Number.isFinite(startMs) && ev !== null && ev < startMs;
    if (isBackfill) bump(state.backfillPreStartCounts, vk);
    else if (ev === null) { bump(state.eventTsAbsentCounts, vk); bump(state.freshInWindowCounts, vk); }
    else {
      bump(state.freshInWindowCounts, vk);
      const lat = recv - ev;
      state.causalOrdering.freshChecked += 1;
      if (lat >= 0) state.causalOrdering.receiptGteEvent += 1;
      else if (lat >= -skewTolMs) state.causalOrdering.eventAheadWithin2s += 1;
      else {
        state.causalOrdering.futureViolationGt2s += 1;
        if (state.causalOrdering.futureViolationSamples.length < 10) {
          state.causalOrdering.futureViolationSamples.push({ vk, sym, ev, recv, diffMs: ev - recv });
        }
      }
      if (!state.latencyByVenueType[vk]) state.latencyByVenueType[vk] = createHistogram(latencyEdges);
      histAdd(state.latencyByVenueType[vk], lat);
    }

    if (rt === 'CLOCK_CHECK') {
      const cc = ensureClockObj(venue);
      cc.count += 1;
      const off = rec.offsetMs;
      const rtt = rec.rttMs;
      if (Number.isFinite(off)) {
        cc.minOffsetMs = cc.minOffsetMs === null ? off : Math.min(cc.minOffsetMs, off);
        cc.maxOffsetMs = cc.maxOffsetMs === null ? off : Math.max(cc.maxOffsetMs, off);
        cc.maxAbsOffsetMs = cc.maxAbsOffsetMs === null ? Math.abs(off) : Math.max(cc.maxAbsOffsetMs, Math.abs(off));
        if (Math.abs(off) > ntpWarnMs) cc.skewAbove250msCount += 1;
        if (Number.isFinite(rtt)) {
          cc.maxRttMs = cc.maxRttMs === null ? rtt : Math.max(cc.maxRttMs, rtt);
          const upper = Math.abs(off) + Math.max(0, rtt) / 2;
          cc.maxUncertaintyBoundMs = cc.maxUncertaintyBoundMs === null ? upper : Math.max(cc.maxUncertaintyBoundMs, upper);
          if (upper > ntpWarnMs) cc.uncertaintyAbove250msCount += 1;
        }
      }
      return;
    }

    if (rt === 'AVAILABILITY_NA') {
      state.availabilityNa.push({ venue, unavailableRecordType: rec.unavailableRecordType, status: rec.status, reason: rec.reason });
      return;
    }
    if (rt === 'GAP_EVENT') {
      bump(state.gapCounts, `${venue}:${rec.gapKind || 'UNKNOWN'}`);
      return;
    }
    if (rt === 'HEALTH_1M') {
      const hs = state.healthSeries;
      hs.count += 1;
      if (hs.firstTsMs === null) { hs.firstTsMs = recv; hs.firstDirBytes = rec.dirTotalBytes ?? null; }
      hs.lastTsMs = recv; hs.lastDirBytes = rec.dirTotalBytes ?? null;
      if (Number.isFinite(rec.dirTotalBytes)) hs.maxDirBytes = hs.maxDirBytes === null ? rec.dirTotalBytes : Math.max(hs.maxDirBytes, rec.dirTotalBytes);
      if (Number.isFinite(rec.heapUsedBytes)) hs.maxHeapUsedBytes = hs.maxHeapUsedBytes === null ? rec.heapUsedBytes : Math.max(hs.maxHeapUsedBytes, rec.heapUsedBytes);
      if (Number.isFinite(rec.rssBytes)) hs.maxRssBytes = hs.maxRssBytes === null ? rec.rssBytes : Math.max(hs.maxRssBytes, rec.rssBytes);
      return;
    }

    if (rt === 'KLINE_1M' || rt === 'FLOW_1M' || rt === 'MARK_INDEX_PREM_1M') {
      const b = getMinBucket(rec);
      const closeMs = rec.barCloseTsMs ?? rec.minCloseTsMs;
      if (Number.isFinite(closeMs) && !isBackfill) {
        state.minObservedCloseMs = state.minObservedCloseMs === null ? closeMs : Math.min(state.minObservedCloseMs, closeMs);
        state.maxObservedCloseMs = state.maxObservedCloseMs === null ? closeMs : Math.max(state.maxObservedCloseMs, closeMs);
      }
      trackCov(venue, sym, rt, b, rt === 'FLOW_1M' && Boolean(rec.isPartialMinute));

      if (rt === 'KLINE_1M' && venue === 'BINANCE_USDM' && b !== null && !isBackfill) {
        const takerBuyOk = typeof rec.takerBuyBase === 'number' && Number.isFinite(rec.takerBuyBase) && rec.takerBuyBase >= 0;
        const causalOk = rec.isClosed === true && ev !== null && (ev - recv <= skewTolMs) && (recv - closeMs <= latLim.KLINE_1M) && (!Number.isFinite(deadlineMs) || recv < deadlineMs);
        getOrMap(bnKlines, sym, () => new Map()).set(b, { recvMs: recv, closeMs, takerBuyOk, causalOk });
      }
      if (rt === 'MARK_INDEX_PREM_1M') {
        if (!state.fundingAnnounced[venue]) {
          state.fundingAnnounced[venue] = { total: 0, withRate: 0, withNextTs: 0, nextTsAfterRecv: 0, withInterval: 0, intervalSources: {}, separateFundingTsCount: 0, separateMarkTsCount: 0, separateIndexTsCount: 0 };
        }
        const fa = state.fundingAnnounced[venue];
        fa.total += 1;
        const hasRate = typeof rec.announcedFundingRate === 'number' && Number.isFinite(rec.announcedFundingRate);
        const hasNext = Number.isFinite(rec.nextFundingTsMs) && rec.nextFundingTsMs > 0;
        const hasIv = typeof rec.fundingIntervalHours === 'number' && rec.fundingIntervalHours > 0;
        const hasValidIvSrc = isValidIntervalSource(rec.fundingIntervalSource || '');
        if (hasRate) fa.withRate += 1;
        if (hasNext) { fa.withNextTs += 1; if (rec.nextFundingTsMs > recv) fa.nextTsAfterRecv += 1; }
        if (hasIv) fa.withInterval += 1;
        bump(fa.intervalSources, rec.fundingIntervalSource || 'UNSPECIFIED');
        if (rec.fundingRateTsMs !== undefined && rec.fundingRateTsMs !== null) fa.separateFundingTsCount += 1;
        if (rec.markPriceTsMs !== undefined && rec.markPriceTsMs !== null) fa.separateMarkTsCount += 1;
        if (rec.indexTsMs !== undefined && rec.indexTsMs !== null) fa.separateIndexTsCount += 1;

        if (venue === 'BINANCE_USDM' && b !== null && !isBackfill) {
          const causalOk = ev !== null && (ev - recv <= skewTolMs) && (recv - closeMs <= latLim.MARK_INDEX_PREM_1M) && (!Number.isFinite(deadlineMs) || recv < deadlineMs);
          getOrMap(bnPrem, sym, () => new Map()).set(b, { recvMs: recv, causalOk });
        }

        // Store pre-settlement announcement ONLY within lookahead before nextFundingTsMs (bounded memory!)
        if (!isBackfill && rec.isSettled === false && hasNext && rec.nextFundingTsMs >= recv && (rec.nextFundingTsMs - recv) <= fcLookaheadMs + 120_000) {
          const annTs = rec.fundingRateTsMs ?? ev;
          const ageOk = annTs !== null && Number.isFinite(annTs) && (annTs - recv <= skewTolMs) && (recv - annTs <= fcMaxAnnAgeMs);
          getOrMap(fcAnnByKey, `${venue}|${nativeSym}`, () => []).push({
            canonicalSymbol: sym,
            nextFundingTsMs: rec.nextFundingTsMs,
            recvMs: recv,
            annTsMs: annTs,
            ageOk,
            hasRate,
            hasCadence: hasIv && hasValidIvSrc,
            cadenceSource: rec.fundingIntervalSource || 'UNSPECIFIED',
            isDeltaTsCaveat: rec.fundingTsSemantics === 'TICKER_LAST_DELTA_TS_NOT_FUNDING_CHANGE_TS'
          });
        }
      }
      return;
    }

    if (rt === 'BBO_1M') {
      const b = getMinBucket(rec);
      trackCov(venue, sym, rt, b);
      const bk = `${venue}|${sym}`;
      if (!state.bboStats[bk]) state.bboStats[bk] = { total: 0, withBothSizeAndPx: 0, withQtyUsd: 0, withEventTs: 0, staleNoUpdate: 0 };
      const bs = state.bboStats[bk];
      bs.total += 1;
      const hasBoth = rec.bidPx > 0 && rec.askPx > rec.bidPx && rec.bidRawQty > 0 && rec.askRawQty > 0;
      const hasUsd = rec.bidQtyUsd > 0 && rec.askQtyUsd > 0;
      const hasEv = ev !== null && (ev - recv <= skewTolMs);
      const freshBbo = rec.staleNoUpdateInMin === false;
      if (hasBoth) bs.withBothSizeAndPx += 1;
      if (hasUsd) bs.withQtyUsd += 1;
      if (ev !== null) bs.withEventTs += 1;
      if (rec.staleNoUpdateInMin === true) bs.staleNoUpdate += 1;

      if (b !== null && !isBackfill) {
        const eligible = hasBoth && hasUsd && hasEv && freshBbo && (!Number.isFinite(deadlineMs) || recv < deadlineMs);
        getOrMap(fcBboByKey, `${venue}|${nativeSym}`, () => new Map()).set(b, { eventTsMs: ev, recvMs: recv, eligible });
      }
      return;
    }

    if (rt === 'BOOK_BAND_1M') {
      const b = getMinBucket(rec);
      const closeMs = rec.minCloseTsMs;
      trackCov(venue, sym, rt, b);
      const bk = `${venue}|${sym}`;
      if (!state.bookStats[bk]) {
        state.bookStats[bk] = {
          total: 0, synced: 0, b02: 0, b1: 0, b2: 0, b5: 0,
          partialAsExactViolations: 0, resyncSum: 0,
          bidCov: createHistogram(covBpsEdges),
          askCov: createHistogram(covBpsEdges)
        };
      }
      const bs = state.bookStats[bk];
      bs.total += 1;
      bs.resyncSum += Number(rec.resyncCountSincePrevMin || 0);
      const bidC = Number(rec.maxBidCoveredBps || 0);
      const askC = Number(rec.maxAskCoveredBps || 0);
      histAdd(bs.bidCov, bidC);
      histAdd(bs.askCov, askC);

      const trueB02 = Boolean(rec.bookSynced) && bidC >= 20 && askC >= 20;
      const trueB1 = Boolean(rec.bookSynced) && bidC >= 100 && askC >= 100;
      const trueB2 = Boolean(rec.bookSynced) && bidC >= 200 && askC >= 200;
      const trueB5 = Boolean(rec.bookSynced) && bidC >= 500 && askC >= 500;
      if (rec.bookSynced === true) bs.synced += 1;
      if (rec.band02Complete === true && trueB02) bs.b02 += 1;
      if (rec.band1Complete === true && trueB1) bs.b1 += 1;
      if (rec.band2Complete === true && trueB2) bs.b2 += 1;
      if (rec.band5Complete === true && trueB5) bs.b5 += 1;
      if ((rec.band02Complete === true && !trueB02) || (rec.band1Complete === true && !trueB1)
          || (rec.band2Complete === true && !trueB2) || (rec.band5Complete === true && !trueB5)
          || (!trueB02 && (rec.bid02Usd !== null && rec.bid02Usd !== undefined || rec.ask02Usd !== null && rec.ask02Usd !== undefined))
          || (!trueB1 && (rec.bid1Usd !== null && rec.bid1Usd !== undefined || rec.ask1Usd !== null && rec.ask1Usd !== undefined))) {
        bs.partialAsExactViolations += 1;
      }
      if (venue === 'BINANCE_USDM' && b !== null && !isBackfill) {
        const complete = rec.bookSynced === true && rec.band02Complete === true && rec.band1Complete === true && trueB02 && trueB1;
        const causalOk = Number.isFinite(closeMs) && (recv - closeMs <= latLim.BOOK_BAND_1M) && (ev === null || ev - recv <= skewTolMs) && (!Number.isFinite(deadlineMs) || recv < deadlineMs);
        getOrMap(bnBooks, sym, () => new Map()).set(b, { recvMs: recv, complete, causalOk });
      }
      return;
    }

    if (rt === 'OI_5M' || rt === 'OI_1M') {
      const ok = `${venue}|${rt}`;
      if (!state.oiStats[ok]) state.oiStats[ok] = { total: 0, unitCounts: {}, missingUnitCount: 0 };
      const os = state.oiStats[ok];
      os.total += 1;
      if (!rec.oiUnit) os.missingUnitCount += 1;
      else bump(os.unitCounts, rec.oiUnit);
      if (rt === 'OI_5M' && venue === 'BINANCE_USDM' && Number.isFinite(rec.bucketCloseTsMs)) {
        const unitOk = rec.oiUnit === 'BASE_TOKEN_AND_USDT' && rec.oiBase > 0 && rec.oiQuoteUsd > 0;
        getOrMap(bnOi5m, sym, () => []).push({ bucketCloseTsMs: rec.bucketCloseTsMs, recvMs: recv, unitOk });
      }
      return;
    }

    if (rt === 'FUNDING_SETTLE') {
      if (!state.fundingSettle[venue]) {
        state.fundingSettle[venue] = {
          total: 0, fresh: 0, backfill: 0, exactMark: 0, missingMark: 0, zeroMarkAnomaly: 0,
          validZeroRate: 0, invalidRate: 0, isSettledViolation: 0, intervalSources: {}, settledTsBySym: new Map()
        };
      }
      const fsObj = state.fundingSettle[venue];
      fsObj.total += 1;
      if (isBackfill) fsObj.backfill += 1; else fsObj.fresh += 1;
      if (rec.isSettled !== true) fsObj.isSettledViolation += 1;
      const exactMark = typeof rec.markPrice === 'number' && Number.isFinite(rec.markPrice) && rec.markPrice > 0 && rec.markPricePresent === true;
      const zeroMark = rec.markPrice === 0;
      if (exactMark) fsObj.exactMark += 1;
      else if (zeroMark) fsObj.zeroMarkAnomaly += 1;
      else fsObj.missingMark += 1;

      const rateValid = typeof rec.fundingRate === 'number' && Number.isFinite(rec.fundingRate);
      if (rateValid) { if (rec.fundingRate === 0) fsObj.validZeroRate += 1; } else fsObj.invalidRate += 1;
      bump(fsObj.intervalSources, rec.fundingIntervalSource || 'UNSPECIFIED');

      if (Number.isFinite(rec.fundingTimeMs)) {
        getOrMap(fsObj.settledTsBySym, sym, () => new Set()).add(rec.fundingTimeMs);
        if (venue === 'BINANCE_USDM') {
          getOrMap(bnFundBySym, sym, () => []).push({ fundingTimeMs: rec.fundingTimeMs, recvMs: recv, valid: rec.isSettled === true && rateValid });
        }
        getOrMap(fcSettleByKey, `${venue}|${nativeSym}`, () => []).push({
          canonicalSymbol: sym,
          fundingTimeMs: rec.fundingTimeMs,
          recvMs: recv,
          inWindow: Number.isFinite(startMs) && Number.isFinite(deadlineMs) && rec.fundingTimeMs >= startMs && rec.fundingTimeMs < deadlineMs,
          isSettled: rec.isSettled === true,
          rateValid,
          exactMark,
          zeroMark,
          causalOk: recv >= rec.fundingTimeMs - skewTolMs && (!Number.isFinite(deadlineMs) || recv < deadlineMs)
        });
      }
      return;
    }

    if (rt === 'LIQ_PRINT' || rt === 'LIQ_OVERFLOW_1M') {
      if (!state.liqStats[venue]) {
        state.liqStats[venue] = { total: 0, throttledCount: 0, nonCoreCount: 0, quoteUsdPresent: 0, quoteUsdNull: 0, overflowRows: 0, overflowEvents: 0 };
      }
      const ls = state.liqStats[venue];
      if (rt === 'LIQ_OVERFLOW_1M') { ls.overflowRows += 1; ls.overflowEvents += Number(rec.overflowCount || 0); }
      else {
        ls.total += 1;
        if (rec.isThrottledFeed === true) ls.throttledCount += 1;
        if (!coreSet.has(sym)) ls.nonCoreCount += 1;
        if (typeof rec.quoteUsd === 'number' && Number.isFinite(rec.quoteUsd)) ls.quoteUsdPresent += 1;
        else ls.quoteUsdNull += 1;
      }
    }
  }

  function recordBlock(blk) {
    state.blockGrowth.push({
      blockIndex: blk.blockIndex,
      fileName: blk.fileName,
      gzBytes: blk.gzBytes,
      rawBytes: blk.rawBytes,
      indexedRecordCount: blk.indexedRecordCount,
      closedAtMs: blk.closedAtMs
    });
  }

  function evaluateH3CoOccurrence(integralOk) {
    const btcMap = bnKlines.get('BTCUSDT') || new Map();
    const h3Rule = rules.admissibilityExperiments?.LONG_R4_H3_E1 || {};
    const oiNowLo = h3Rule.oiNowWindowBeforeExecMs?.[0] ?? 300_000;
    const oiNowHi = h3Rule.oiNowWindowBeforeExecMs?.[1] ?? 600_000;
    const oiPrevLo = h3Rule.oiPrevWindowBeforeExecMs?.[0] ?? 1_200_000;
    const oiPrevHi = h3Rule.oiPrevWindowBeforeExecMs?.[1] ?? 1_500_000;

    const perSymbolH3 = {};
    const funnel = { candidateSymbolMinutes: 0, passKline15m: 0, passBook14of15: 0, passBook12of15: 0, passOiPair: 0, passBtcMacro: 0, passFundingSameSym: 0, passAllLongH3: 0, passAllShortR6H3: 0 };
    let totalLongH3Mins = 0;
    let totalShortR6Mins = 0;

    for (const sym of altSymbols) {
      const kMap = bnKlines.get(sym);
      const bMap = bnBooks.get(sym);
      const pMap = bnPrem.get(sym);
      const oiList = bnOi5m.get(sym) || [];
      const fList = (bnFundBySym.get(sym) || []).filter((x) => x.valid).sort((a, b) => a.fundingTimeMs - b.fundingTimeMs);
      let symLongPass = 0;
      let symShortPass = 0;
      let symBook14 = 0;
      let symBook12 = 0;
      if (kMap && kMap.size >= 15) {
        const sortedBuckets = Array.from(kMap.keys()).sort((a, b) => a - b);
        const hi = sortedBuckets[sortedBuckets.length - 1];
        const lo = sortedBuckets[0];
        for (let mPrev = lo + 14; mPrev <= hi; mPrev++) {
          const execMin = mPrev + 1;
          const execTs = execMin * 60_000;
          funnel.candidateSymbolMinutes += 1;

          // 1. All 15 closed kline bars [execMin-15 .. execMin-1] with takerBuyBase & causal receipt
          let kOk = true;
          for (let m = execMin - 15; m <= execMin - 1; m++) {
            const k = kMap.get(m);
            if (!k || !k.causalOk || !k.takerBuyOk) { kOk = false; break; }
          }
          if (!kOk) continue;
          funnel.passKline15m += 1;

          // 2. Complete both-side book windows in [execMin-15 .. execMin-1]
          let bCnt = 0;
          if (bMap) {
            for (let m = execMin - 15; m <= execMin - 1; m++) {
              const bk = bMap.get(m);
              if (bk && bk.complete && bk.causalOk) bCnt += 1;
            }
          }
          if (bCnt >= 12) { symBook12 += 1; funnel.passBook12of15 += 1; }
          if (bCnt >= 14) { symBook14 += 1; funnel.passBook14of15 += 1; }
          if (bCnt < 12) continue;

          // 3. Fresh as-of OI_5M pair received strictly <= execTs (NEVER future OI, NEVER other symbol!)
          const oiNowOk = oiList.some((o) => o.unitOk && o.recvMs <= execTs && o.bucketCloseTsMs >= execTs - oiNowHi && o.bucketCloseTsMs <= execTs - oiNowLo);
          const oiPrevOk = oiList.some((o) => o.unitOk && o.recvMs <= execTs && o.bucketCloseTsMs >= execTs - oiPrevHi && o.bucketCloseTsMs <= execTs - oiPrevLo);
          if (!oiNowOk || !oiPrevOk) continue;
          funnel.passOiPair += 1;

          // 4. Simultaneous BTCUSDT macro closed bar at mPrev
          const btcBar = btcMap.get(mPrev);
          if (!btcBar || !btcBar.causalOk) continue;
          funnel.passBtcMacro += 1;

          // 5. Same-symbol verified FUNDING_SETTLE received <= execTs with gap <= 10h
          const fundOk = fList.some((f) => f.recvMs <= execTs && f.fundingTimeMs <= execTs && (execTs - f.fundingTimeMs) <= maxFundGapMs);
          if (!fundOk) continue;
          funnel.passFundingSameSym += 1;

          const pBar = pMap?.get(mPrev);
          if (pBar && pBar.causalOk) { symShortPass += 1; funnel.passAllShortR6H3 += 1; totalShortR6Mins += 1; }
          if (bCnt >= 14) { symLongPass += 1; funnel.passAllLongH3 += 1; totalLongH3Mins += 1; }
        }
      }
      perSymbolH3[sym] = { completeBook14of15: symBook14, completeBook12of15: symBook12, coOccurringLongH3Mins: symLongPass, coOccurringShortR6H3Mins: symShortPass };
    }

    const longBlockers = [];
    if (!integralOk) longBlockers.push('INTEGRITY_OR_DEADLINE_OR_CAUSAL_OR_PARTIAL_BAND_FAILURE');
    if (totalLongH3Mins === 0) {
      if (funnel.passKline15m === 0) longBlockers.push('NO_SYMBOL_WITH_15_CLOSED_CAUSAL_KLINES_AND_TAKER_BUY');
      if (funnel.passBook14of15 === 0) longBlockers.push('NO_CO_OCCURRING_14_OF_15_COMPLETE_BOTH_SIDE_BOOK_WINDOW');
      if (funnel.passOiPair === 0) longBlockers.push('NO_CO_OCCURRING_FRESH_AS_OF_OI_5M_PAIR');
      if (funnel.passBtcMacro === 0) longBlockers.push('NO_SIMULTANEOUS_BTCUSDT_MACRO_BAR');
      if (funnel.passFundingSameSym === 0) longBlockers.push('NO_SAME_SYMBOL_VERIFIED_FUNDING_SETTLE');
      if (longBlockers.length === 0) longBlockers.push('ZERO_CO_OCCURRING_H3_ADMISSIBLE_MINUTES');
    }
    const r6Blockers = [];
    if (!integralOk) r6Blockers.push('INTEGRITY_OR_DEADLINE_OR_CAUSAL_OR_PARTIAL_BAND_FAILURE');
    if (totalShortR6Mins === 0) r6Blockers.push('ZERO_CO_OCCURRING_SHORT_R6_H3_MINUTES');

    return {
      funnel,
      perSymbol: perSymbolH3,
      longH3Verdict: {
        status: longBlockers.length === 0 ? 'DATA_FEASIBLE_ONLY_NOT_STAT_PROMOTABLE' : 'BLOCKED',
        blockers: longBlockers,
        coOccurringAdmissibleSymbolMinutes: totalLongH3Mins,
        statisticalSampleGate: 'FAIL_PILOT_SIZE_ONLY (12 sym / <=24h << 40 sym / 182.5d / 150 episodes)'
      },
      shortR6Note: {
        status: r6Blockers.length === 0 ? 'FEATURE_SCHEMA_FEASIBLE_ONLY' : 'BLOCKED',
        blockers: r6Blockers,
        coOccurringAdmissibleSymbolMinutes: totalShortR6Mins
      }
    };
  }

  function evaluateFundingClockCausal(integralOk) {
    const out = {};
    for (const venue of ['BINANCE_USDM', 'OKX_SWAP', 'BYBIT_LINEAR', 'GATE_USDT']) {
      // Strictly PER-VENUE clock check — NEVER substitute Binance clock for another venue!
      const vc = clockByVenue[venue];
      const clockBlockers = [];
      if (!vc || vc.count === 0) clockBlockers.push('MISSING_PER_VENUE_CLOCK_CHECK');
      else {
        if (vc.maxAbsOffsetMs === null || vc.maxAbsOffsetMs > fcMaxOffset) clockBlockers.push(`PER_VENUE_CLOCK_OFFSET_GT_${fcMaxOffset}MS`);
        if (vc.maxUncertaintyBoundMs === null || vc.maxUncertaintyBoundMs > fcMaxUncert) clockBlockers.push(`PER_VENUE_CLOCK_UNCERTAINTY_GT_${fcMaxUncert}MS`);
      }

      const venueKeys = Array.from(fcSettleByKey.keys()).filter((k) => k.startsWith(venue + '|'));
      const perNativeSymbol = {};
      let venueInWindowTotal = 0;
      let venueBackfillTotal = 0;
      let venuePassEvents = 0;
      const venueReasonCounts = {};

      for (const k of venueKeys) {
        const nativeSym = k.split('|')[1];
        const settles = fcSettleByKey.get(k) || [];
        const anns = fcAnnByKey.get(k) || [];
        const bboMap = fcBboByKey.get(k) || new Map();
        let inWin = 0;
        let bf = 0;
        let passed = 0;
        const reasons = {};

        for (const s of settles) {
          if (!s.inWindow) { bf += 1; continue; }
          inWin += 1;
          const evReasons = [];
          if (!integralOk) evReasons.push('INTEGRITY_OR_DEADLINE_OR_CAUSAL_FAILURE');
          evReasons.push(...clockBlockers);
          if (!s.isSettled || !s.rateValid) evReasons.push('INVALID_SETTLEMENT_RATE_OR_FLAG');
          if (!s.causalOk) evReasons.push('SETTLEMENT_RECEIPT_NON_CAUSAL');
          if (!s.exactMark) evReasons.push(s.zeroMark ? 'ZERO_SETTLEMENT_MARK_ANOMALY' : 'MISSING_EXACT_SETTLEMENT_MARK_PRICE');

          // Matching pre-settlement announced rate + exact deadline + valid cadence + causal receipt <= T - 2m
          const matchedAnns = anns.filter((a) => Math.abs(a.nextFundingTsMs - s.fundingTimeMs) <= fcTolMs);
          const timelyAnns = matchedAnns.filter((a) => a.recvMs <= s.fundingTimeMs - fcMarginMs);
          const validAnn = timelyAnns.find((a) => a.hasRate && a.hasCadence && a.ageOk);
          if (!validAnn) {
            if (matchedAnns.length === 0) evReasons.push('MISSING_MATCHED_PRE_SETTLE_ANNOUNCEMENT');
            else if (timelyAnns.length === 0) evReasons.push('LATE_ANNOUNCED_FUNDING_AFTER_T_MINUS_2M');
            else if (!timelyAnns.some((a) => a.hasCadence)) evReasons.push('MISSING_CADENCE_PROVENANCE');
            else if (!timelyAnns.some((a) => a.ageOk)) evReasons.push('STALE_ANNOUNCEMENT_AGE_GT_60S');
            else evReasons.push('MISSING_ANNOUNCED_RATE');
          }

          // Matching pre-settlement eligible BBO strictly BEFORE settlement (eventTsMs & receiptWallMs < fundingTimeMs)
          const loMin = Math.ceil((s.fundingTimeMs - fcLookaheadMs) / 60_000);
          const hiMin = Math.floor((s.fundingTimeMs - fcMarginMs) / 60_000);
          let hasPreBbo = false;
          for (let m = loMin; m <= hiMin; m++) {
            const bm = bboMap.get(m);
            if (bm && bm.eligible && bm.eventTsMs < s.fundingTimeMs && bm.recvMs < s.fundingTimeMs) {
              hasPreBbo = true;
              break;
            }
          }
          if (!hasPreBbo) evReasons.push('MISSING_PRE_SETTLE_EXECUTABLE_BBO');

          if (evReasons.length === 0) passed += 1;
          else {
            for (const r of evReasons) { bump(reasons, r); bump(venueReasonCounts, r); }
          }
        }
        venueInWindowTotal += inWin;
        venueBackfillTotal += bf;
        venuePassEvents += passed;
        perNativeSymbol[nativeSym] = { inWindowSettlements: inWin, backfillExcluded: bf, passedEvents: passed, failureReasons: reasons };
      }

      const venueBlockers = [...clockBlockers];
      if (!integralOk) venueBlockers.unshift('INTEGRITY_OR_DEADLINE_OR_CAUSAL_FAILURE');
      if (venueInWindowTotal === 0) venueBlockers.push('BACKFILL_ONLY_OR_ZERO_IN_WINDOW_SETTLEMENTS');
      else if (venuePassEvents === 0) venueBlockers.push('ZERO_CO_OCCURRING_CAUSAL_FUNDING_CLOCK_EVENTS');
      for (const r of Object.keys(venueReasonCounts)) if (!venueBlockers.includes(r)) venueBlockers.push(r);

      let status = 'BLOCKED';
      if (venuePassEvents > 0 && integralOk && clockBlockers.length === 0) {
        status = venuePassEvents === venueInWindowTotal
          ? 'DATA_FEASIBLE_ONLY_NEEDS_MULTI_MONTH_FRESH_SAMPLE'
          : 'DATA_FEASIBLE_ONLY_PARTIAL_EVENTS';
      }
      out[venue] = {
        status,
        perVenueClockCheck: vc || { count: 0, status: 'MISSING' },
        inWindowSettlements: venueInWindowTotal,
        backfillSettlementsExcluded: venueBackfillTotal,
        passedCausalEvents: venuePassEvents,
        blockers: venueBlockers,
        perNativeSymbol
      };
    }
    return out;
  }

  function finalize(completion, parseErrors = [], blockCountMismatches = []) {
    const expectedMins = (state.minObservedCloseMs !== null && state.maxObservedCloseMs !== null)
      ? Math.max(1, Math.round((state.maxObservedCloseMs - state.minObservedCloseMs) / 60_000) + 1)
      : 0;
    const coverageSummary = {};
    for (const [k, v] of Object.entries(state.minuteCoverage)) {
      const present = v.mins.size;
      coverageSummary[k] = {
        presentMins: present, expectedMins, missingMins: Math.max(0, expectedMins - present),
        coveragePct: expectedMins > 0 ? Number(((present / expectedMins) * 100).toFixed(2)) : null,
        dupMins: v.dups, partialFlowMins: v.partialFlow
      };
    }

    const bookSummary = {};
    let totalPartialAsExact = 0;
    for (const [k, bs] of Object.entries(state.bookStats)) {
      totalPartialAsExact += bs.partialAsExactViolations;
      bookSummary[k] = {
        total: bs.total, synced: bs.synced, band02Complete: bs.b02, band1Complete: bs.b1, band2Complete: bs.b2, band5Complete: bs.b5,
        partialAsExactViolations: bs.partialAsExactViolations, resyncSum: bs.resyncSum,
        bidCovBps: histSummary(bs.bidCov), askCovBps: histSummary(bs.askCov)
      };
    }

    const fundingSettleSummary = {};
    for (const [venue, fsObj] of Object.entries(state.fundingSettle)) {
      let maxGapMs = 0;
      for (const [, tsSet] of fsObj.settledTsBySym) {
        const arr = Array.from(tsSet).sort((a, b) => a - b);
        for (let i = 1; i < arr.length; i++) maxGapMs = Math.max(maxGapMs, arr[i] - arr[i - 1]);
      }
      fundingSettleSummary[venue] = {
        total: fsObj.total, freshInWindow: fsObj.fresh, backfillPreStart: fsObj.backfill,
        exactMark: fsObj.exactMark, missingMark: fsObj.missingMark, zeroMarkAnomaly: fsObj.zeroMarkAnomaly,
        validZeroRate: fsObj.validZeroRate, invalidRate: fsObj.invalidRate, isSettledViolation: fsObj.isSettledViolation,
        maxConsecutiveGapHours: maxGapMs > 0 ? Number((maxGapMs / 3_600_000).toFixed(2)) : null,
        intervalSources: fsObj.intervalSources
      };
    }

    const latencySummary = {};
    for (const [k, h] of Object.entries(state.latencyByVenueType)) latencySummary[k] = histSummary(h);

    let cumGz = 0;
    const blockGrowth = state.blockGrowth.map((b) => { cumGz += b.gzBytes; return { ...b, cumGzBytes: cumGz }; });
    const elapsedHrs = (state.healthSeries.firstTsMs && state.healthSeries.lastTsMs && state.healthSeries.lastTsMs > state.healthSeries.firstTsMs)
      ? (state.healthSeries.lastTsMs - state.healthSeries.firstTsMs) / 3_600_000 : null;
    const dirDelta = (state.healthSeries.lastDirBytes !== null && state.healthSeries.firstDirBytes !== null)
      ? state.healthSeries.lastDirBytes - state.healthSeries.firstDirBytes : null;

    const rowCountParityOk = (completion.manifestTotalRecords === null || completion.manifestTotalRecords === state.streamedRows)
      && blockCountMismatches.length === 0;
    const integralOk = completion.ok
      && rowCountParityOk
      && parseErrors.length === 0
      && state.postDeadlineDataRows === 0
      && state.malformedRows === 0
      && state.causalOrdering.futureViolationGt2s === 0
      && totalPartialAsExact === 0;

    const h3 = evaluateH3CoOccurrence(integralOk);
    const fc = evaluateFundingClockCausal(integralOk);
    const mem = process.memoryUsage();

    return {
      schemaId: 'fresh_data_pilot_qc_report_v2',
      disclaimer: 'ENGINEERING_DATA_QUALITY_ONLY — NO strategy scoring, NO PnL, NO signal evaluation, NO parameter tuning, NO model fitting.',
      completion,
      integrityChecks: {
        completionOk: completion.ok,
        rowCountParityOk,
        blockCountMismatches,
        parseErrorCount: parseErrors.length,
        streamedRows: state.streamedRows,
        manifestTotalRecords: completion.manifestTotalRecords,
        malformedRows: state.malformedRows,
        postDeadlineDataRows: state.postDeadlineDataRows,
        futureTimestampViolationsGt2s: state.causalOrdering.futureViolationGt2s,
        partialBandAsExactViolations: totalPartialAsExact,
        allIntegralChecksOk: integralOk
      },
      freshVsBackfill: {
        startUtc: completion.startUtc,
        backfillPreStartCounts: state.backfillPreStartCounts,
        freshInWindowCounts: state.freshInWindowCounts,
        eventTsAbsentCounts: state.eventTsAbsentCounts
      },
      causalOrdering: state.causalOrdering,
      latencyMsByVenueAndType: latencySummary,
      clockUncertaintyByVenue: clockByVenue,
      expectedClosedMinutes: expectedMins,
      minuteCoverageByVenueSymbolType: coverageSummary,
      bookBandCompleteness: bookSummary,
      bboSummary: state.bboStats,
      fundingSettlementSummary: fundingSettleSummary,
      fundingAnnouncedAndCadenceSummary: state.fundingAnnounced,
      oiUnitSummary: state.oiStats,
      liquidationSummary: state.liqStats,
      availabilityNa: state.availabilityNa,
      gapCounts: state.gapCounts,
      byteGrowth: {
        healthSeries: state.healthSeries,
        dirBytesDelta: dirDelta,
        elapsedHoursFromHealth: elapsedHrs !== null ? Number(elapsedHrs.toFixed(4)) : null,
        bytesPerHourSteadyEst: (dirDelta !== null && elapsedHrs !== null && elapsedHrs > 0) ? Math.round(dirDelta / elapsedHrs) : null,
        blockCount: blockGrowth.length,
        blocks: blockGrowth
      },
      admissibility: {
        LONG_R4_H3_E1: h3.longH3Verdict,
        LONG_R4_H3_E1_FUNNEL: h3.funnel,
        LONG_R4_H3_E1_PER_SYMBOL: h3.perSymbol,
        SHORT_R6_H3_FEATURE_NOTE: h3.shortR6Note,
        FUNDING_CLOCK_V1: fc
      },
      parseErrors,
      qcProcessMemory: {
        heapUsedBytes: mem.heapUsed,
        rssBytes: mem.rss,
        withinLimits: mem.heapUsed <= (rules.limits?.maxQcHeapBytes ?? 64_000_000) && mem.rss <= (rules.limits?.maxQcRssBytes ?? 128_000_000)
      }
    };
  }

  return { ingest, recordBlock, finalize };
}

export async function auditCompletedPilotRun({ runDir, rules, maxHeapBytes = 64_000_000, maxRssBytes = 128_000_000 }) {
  const completion = await validatePilotCompletion(runDir, rules.limits);
  if (!completion.ok) {
    return { ok: false, status: 'REJECTED_PREFLIGHT', completion };
  }
  const agg = createQcAggregator({ startMs: completion.startMs, deadlineMs: completion.deadlineMs, rules });
  const parseErrors = [];
  const blockCountMismatches = [];

  for (const blk of completion.verifiedBlocks) {
    agg.recordBlock(blk);
    const rawHash = crypto.createHash('sha256');
    let rawBytesRead = 0;
    let lineCount = 0;

    await new Promise((resolve, reject) => {
      const fileStream = fs.createReadStream(blk.fullPath);
      const gunzip = zlib.createGunzip();
      const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });
      let failed = false;
      const fail = (err) => {
        if (failed) return;
        failed = true;
        rl.close();
        fileStream.destroy();
        gunzip.destroy();
        reject(err);
      };
      gunzip.on('data', (chunk) => { rawBytesRead += chunk.length; rawHash.update(chunk); });
      fileStream.on('error', fail);
      gunzip.on('error', fail);
      rl.on('line', (line) => {
        if (!line.trim()) return;
        lineCount += 1;
        try { agg.ingest(JSON.parse(line)); }
        catch (e) { parseErrors.push({ file: blk.fileName, line: lineCount, err: e.message }); }
        if (lineCount % 500 === 0) {
          const m = process.memoryUsage();
          if (m.heapUsed > maxHeapBytes || m.rss > maxRssBytes) {
            fail(new Error(`QC_MEMORY_CAP_EXCEEDED:heap=${m.heapUsed},rss=${m.rss}`));
          }
        }
      });
      rl.on('close', () => { if (!failed) resolve(); });
      fileStream.pipe(gunzip);
    });

    if (blk.indexedRecordCount !== null && lineCount !== blk.indexedRecordCount) {
      blockCountMismatches.push({ fileName: blk.fileName, kind: 'RECORD_COUNT_MISMATCH', streamed: lineCount, indexed: blk.indexedRecordCount });
    }
    if (blk.rawBytes !== null && rawBytesRead !== blk.rawBytes) {
      blockCountMismatches.push({ fileName: blk.fileName, kind: 'RAW_BYTES_MISMATCH', streamed: rawBytesRead, indexed: blk.rawBytes });
    }
    if (blk.rawSha256 && rawHash.digest('hex') !== blk.rawSha256) {
      blockCountMismatches.push({ fileName: blk.fileName, kind: 'RAW_SHA256_MISMATCH' });
    }
  }

  const report = agg.finalize(completion, parseErrors, blockCountMismatches);
  const ok = report.integrityChecks.allIntegralChecksOk;
  return { ok, status: ok ? 'QC_AUDIT_COMPLETE' : 'QC_AUDIT_FOUND_ISSUES', report };
}
