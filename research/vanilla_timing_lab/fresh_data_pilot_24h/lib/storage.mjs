/**
 * Immutable separate gzip block writer with SHA-256 hash manifest,
 * strict deadline gating (zero data/log/status/block writes at or after deadline),
 * strict pre-write byte-cap checks (including .tmp transient duplicates, logs, status,
 * manifests, and reserved final metadata pool <= 25,000,000 bytes),
 * fresh-run-dir enforcement (no silent restart after crash),
 * write-error hard stop (no retry loop), and zero delete/overwrite of data artifacts.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {
  DEFAULT_LIMITS,
  computeDirBytesSync,
  checkPreWriteBudget,
  checkFreshRunDir,
  getEffectiveActiveLimit
} from './guards.mjs';

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export class PilotStorage {
  constructor({
    runDir,
    runId,
    limits = DEFAULT_LIMITS,
    dirBytesFn = computeDirBytesSync,
    deadlineGuard = null,
    nowFn = () => Date.now(),
    monoFn = () => process.hrtime.bigint(),
    onHardByteCap = null,
    onDeadlineReached = null,
    fsOps = fs
  }) {
    this.runDir = runDir;
    this.runId = runId;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.activeLimitBytes = getEffectiveActiveLimit(this.limits);
    this.dirBytesFn = dirBytesFn;
    this.deadlineGuard = deadlineGuard;
    this.nowFn = nowFn;
    this.monoFn = monoFn;
    this.onHardByteCap = onHardByteCap;
    this.onDeadlineReached = onDeadlineReached;
    this.fs = fsOps;

    this.blocksDir = path.join(runDir, 'blocks');
    this.logsDir = path.join(runDir, 'logs');
    this.blockManifestPath = path.join(runDir, 'block_manifest.jsonl');
    this.statusPath = path.join(runDir, 'status.json');
    this.logPath = path.join(this.logsDir, 'pilot.log');

    this.pendingLines = [];
    this.pendingRawBytes = 0;
    this.blockIndex = 0;
    this.totalRecordsWritten = 0;
    this.totalCompressedBytes = 0;
    this.totalRawBytes = 0;
    this.recordTypeCounts = {};
    this.venueCounts = {};
    this.logBytesWritten = 0;
    this.logSuppressedCount = 0;
    this.statusBytesLast = 0;
    this.reservedUsedBytes = 0;
    this.byteCapTripped = false;
    this.writeErrorTripped = false;
    this.deadlineTripped = false;
    this.deadlineRejectCount = 0;
    this.orphanArtifacts = [];
    this.finalManifestWritten = false;
    this.stopStatusWritten = false;
    this.blockHashes = [];
  }

  init() {
    const fresh = checkFreshRunDir(this.runDir);
    if (!fresh.ok) {
      throw new Error(fresh.reason);
    }
    this.fs.mkdirSync(this.blocksDir, { recursive: true });
    this.fs.mkdirSync(this.logsDir, { recursive: true });
    const stat = this.dirBytesFn(this.runDir);
    if (this.fs.existsSync(this.logPath)) {
      this.logBytesWritten = this.fs.statSync(this.logPath).size;
    }
    return stat;
  }

  _checkDeadline() {
    if (!this.deadlineGuard) return { ok: true, reason: null };
    const dl = this.deadlineGuard.check(this.nowFn(), this.monoFn());
    if (!dl.ok) {
      this.deadlineRejectCount += 1;
      if (!this.deadlineTripped) {
        this.deadlineTripped = true;
        if (typeof this.onDeadlineReached === 'function') this.onDeadlineReached(dl.reason);
      }
    }
    return dl;
  }

  _tripStop(reason, isWriteError = false) {
    if (isWriteError) this.writeErrorTripped = true;
    if (this.byteCapTripped) return;
    this.byteCapTripped = true;
    if (typeof this.onHardByteCap === 'function') this.onHardByteCap(reason);
  }

  getByteAccounting() {
    const dir = this.dirBytesFn(this.runDir);
    return {
      dirTotalBytes: dir.totalBytes,
      dirFileCount: dir.fileCount,
      pendingRawBytes: this.pendingRawBytes,
      pendingRecords: this.pendingLines.length,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      reservedUsedBytes: this.reservedUsedBytes,
      maxActiveBytes: this.activeLimitBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      totalCompressedBytes: this.totalCompressedBytes,
      totalRawBytes: this.totalRawBytes,
      blocksClosed: this.blockIndex,
      totalRecordsWritten: this.totalRecordsWritten,
      deadlineRejectCount: this.deadlineRejectCount
    };
  }

  _recordOrphan(kind, filePath, extra = {}) {
    let bytes = null;
    try {
      if (this.fs.existsSync(filePath)) bytes = this.fs.statSync(filePath).size;
    } catch {}
    const entry = {
      kind,
      fileName: path.basename(filePath),
      bytes,
      recordedAtMs: this.nowFn(),
      ...extra
    };
    this.orphanArtifacts.push(entry);
    return entry;
  }

  log(level, msg, meta = null) {
    if (this.byteCapTripped || this.writeErrorTripped) return false;
    const dl = this._checkDeadline();
    if (!dl.ok) return false;

    const line = JSON.stringify({ ts: new Date(this.nowFn()).toISOString(), level, msg, ...(meta ? { meta } : {}) }) + '\n';
    const b = Buffer.byteLength(line, 'utf8');
    if (this.logBytesWritten + b > this.limits.maxLogBytes) {
      this.logSuppressedCount += 1;
      return false;
    }
    const { totalBytes } = this.dirBytesFn(this.runDir);
    const check = checkPreWriteBudget({
      currentDirBytes: totalBytes,
      pendingBytes: b,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      maxActiveBytes: this.activeLimitBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      useReserved: false
    });
    if (!check.ok) {
      this._tripStop(check.reason);
      return false;
    }
    // Re-check deadline immediately before issuing appendFileSync (catches slow serialization/dir stat)
    const dlBeforeAppend = this._checkDeadline();
    if (!dlBeforeAppend.ok) return false;
    try {
      this.fs.appendFileSync(this.logPath, line, 'utf8');
      this.logBytesWritten += b;
      return true;
    } catch (err) {
      this._tripStop(`WRITE_ERROR_LOG:${err.message}`, true);
      return false;
    }
  }

  enqueue(record) {
    if (this.byteCapTripped || this.writeErrorTripped) return { ok: false, reason: 'BYTE_CAP_OR_WRITE_ERROR_TRIPPED' };
    const dl = this._checkDeadline();
    if (!dl.ok) return { ok: false, reason: dl.reason };

    const line = JSON.stringify(record) + '\n';
    const b = Buffer.byteLength(line, 'utf8');
    if (this.pendingRawBytes + b > this.limits.maxPendingRawBytes) {
      this._tripStop('PENDING_BUFFER_CAP_REACHED');
      return { ok: false, reason: 'PENDING_BUFFER_CAP_REACHED' };
    }
    this.pendingLines.push(line);
    this.pendingRawBytes += b;
    const rt = record.recordType || 'UNKNOWN';
    const vn = record.venue || 'UNKNOWN';
    this.recordTypeCounts[rt] = (this.recordTypeCounts[rt] || 0) + 1;
    this.venueCounts[vn] = (this.venueCounts[vn] || 0) + 1;
    return {
      ok: true,
      shouldFlush: this.pendingRawBytes >= this.limits.maxBlockRawBytes
    };
  }

  flushBlock({ reason = 'INTERVAL', nowMs = this.nowFn() } = {}) {
    if (this.byteCapTripped || this.writeErrorTripped) return { flushed: false, reason: 'BYTE_CAP_OR_WRITE_ERROR_TRIPPED' };
    const dl = this._checkDeadline();
    if (!dl.ok) return { flushed: false, reason: dl.reason };
    if (this.pendingLines.length === 0) return { flushed: false, reason: 'EMPTY' };

    const rawBuf = Buffer.from(this.pendingLines.join(''), 'utf8');
    const gzBuf = zlib.gzipSync(rawBuf, { level: 6 });
    const blockHash = sha256Hex(gzBuf);
    const rawHash = sha256Hex(rawBuf);
    const idxStr = String(this.blockIndex).padStart(4, '0');
    const tsTag = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
    const fileName = `blk_${idxStr}_${tsTag}.jsonl.gz`;
    const finalPath = path.join(this.blocksDir, fileName);
    const tmpPath = `${finalPath}.tmp`;

    if (this.fs.existsSync(finalPath) || this.fs.existsSync(tmpPath)) {
      this._tripStop(`IMMUTABLE_BLOCK_EXISTS:${finalPath}`, true);
      return { flushed: false, reason: `IMMUTABLE_BLOCK_EXISTS:${fileName}` };
    }

    const manifestEntry = {
      blockIndex: this.blockIndex,
      fileName,
      reason,
      closedAtUtc: new Date(nowMs).toISOString(),
      closedAtMs: nowMs,
      recordCount: this.pendingLines.length,
      rawBytes: rawBuf.length,
      gzBytes: gzBuf.length,
      rawSha256: rawHash,
      gzSha256: blockHash
    };
    const manifestLine = JSON.stringify(manifestEntry) + '\n';
    const manifestLineBytes = Buffer.byteLength(manifestLine, 'utf8');

    const { totalBytes } = this.dirBytesFn(this.runDir);
    const check = checkPreWriteBudget({
      currentDirBytes: totalBytes,
      pendingBytes: gzBuf.length + manifestLineBytes,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      maxActiveBytes: this.activeLimitBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      useReserved: false
    });
    if (!check.ok) {
      this._tripStop(check.reason);
      return { flushed: false, reason: check.reason, projectedBytes: check.projectedBytes, limitBytes: check.limitBytes };
    }

    // Re-check deadline immediately before EACH subsequent nonfinal OS operation
    const dlBeforeOpen = this._checkDeadline();
    if (!dlBeforeOpen.ok) return { flushed: false, reason: dlBeforeOpen.reason };

    let renamed = false;
    let opened = false;
    try {
      const fd = this.fs.openSync(tmpPath, 'wx', 0o444);
      opened = true;
      try {
        this.fs.writeFileSync(fd, gzBuf);
        const dlBeforeFsync = this._checkDeadline();
        if (!dlBeforeFsync.ok) {
          const orphanArtifact = this._recordOrphan('BLOCK_TMP_ORPHAN_AFTER_DEADLINE_PRE_FSYNC', tmpPath, { gzSha256: blockHash, recordCount: this.pendingLines.length });
          return { flushed: false, reason: dlBeforeFsync.reason, orphanArtifact };
        }
        this.fs.fsyncSync(fd);
      } finally {
        this.fs.closeSync(fd);
      }

      const dlBeforeRename = this._checkDeadline();
      if (!dlBeforeRename.ok) {
        const orphanArtifact = this._recordOrphan('BLOCK_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME', tmpPath, { gzSha256: blockHash, recordCount: this.pendingLines.length });
        return { flushed: false, reason: dlBeforeRename.reason, orphanArtifact };
      }
      this.fs.renameSync(tmpPath, finalPath);
      renamed = true;

      const dlBeforeManifest = this._checkDeadline();
      if (!dlBeforeManifest.ok) {
        const orphanArtifact = this._recordOrphan('UNINDEXED_BLOCK_AFTER_DEADLINE_PRE_MANIFEST', finalPath, { gzSha256: blockHash, recordCount: this.pendingLines.length });
        return { flushed: false, reason: dlBeforeManifest.reason, orphanArtifact };
      }
      this.fs.appendFileSync(this.blockManifestPath, manifestLine, 'utf8');
    } catch (err) {
      if (renamed) {
        this._recordOrphan('UNINDEXED_BLOCK_WRITE_ERROR', finalPath, { gzSha256: blockHash, err: err.message });
      } else if (opened) {
        this._recordOrphan('BLOCK_TMP_WRITE_ERROR', tmpPath, { gzSha256: blockHash, err: err.message });
      }
      this._tripStop(`WRITE_ERROR_BLOCK:${err.message}`, true);
      return { flushed: false, reason: `WRITE_ERROR_BLOCK:${err.message}` };
    }

    const writtenCount = this.pendingLines.length;
    this.pendingLines = [];
    this.pendingRawBytes = 0;
    this.blockIndex += 1;
    this.totalRecordsWritten += writtenCount;
    this.totalCompressedBytes += gzBuf.length;
    this.totalRawBytes += rawBuf.length;
    this.blockHashes.push({ fileName, gzBytes: gzBuf.length, gzSha256: blockHash, recordCount: writtenCount });

    return { flushed: true, ...manifestEntry };
  }

  writeStatusSnapshot(obj) {
    if (this.byteCapTripped || this.writeErrorTripped) return { written: false, reason: 'BYTE_CAP_OR_WRITE_ERROR_TRIPPED' };
    const dl = this._checkDeadline();
    if (!dl.ok) return { written: false, reason: dl.reason };

    const maxStatusBytes = Math.min(this.limits.maxStatusBytes ?? 16_384, 24_000);
    let buf = Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8');
    if (buf.length > maxStatusBytes) {
      // Compact display maps so status.json always stays strictly bounded without dropping counters!
      const compact = {
        runId: obj.runId,
        pid: obj.pid,
        state: obj.state,
        stopReason: obj.stopReason,
        startUtc: obj.startUtc,
        deadlineUtc: obj.deadlineUtc,
        updatedUtc: obj.updatedUtc,
        elapsedSec: obj.elapsedSec,
        remainingSec: obj.remainingSec,
        bytes: obj.bytes,
        bytesPerHourEst: obj.bytesPerHourEst,
        projected24hBytes: obj.projected24hBytes,
        syncedBooks: obj.syncedBooks,
        duplicatesSkipped: obj.duplicatesSkipped,
        conflictsQuarantined: obj.conflictsQuarantined,
        restCallCount: obj.restCallCount,
        recordTypeCounts: obj.recordTypeCounts,
        venueCounts: obj.venueCounts,
        compactedForBound: true
      };
      buf = Buffer.from(JSON.stringify(compact) + '\n', 'utf8');
      if (buf.length > maxStatusBytes) {
        return { written: false, reason: 'STATUS_MAX_BYTES_EXCEEDED', statusBytes: buf.length, maxStatusBytes };
      }
    }

    const tmpPath = `${this.statusPath}.tmp`;
    if (this.fs.existsSync(tmpPath)) {
      this._tripStop('STALE_STATUS_TMP_EXISTS', true);
      return { written: false, reason: 'STALE_STATUS_TMP_EXISTS' };
    }

    // Transient duplicate accounting: old status.json + new status.json.tmp coexist until rename!
    const { totalBytes } = this.dirBytesFn(this.runDir);
    const check = checkPreWriteBudget({
      currentDirBytes: totalBytes,
      pendingBytes: buf.length,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      maxActiveBytes: this.activeLimitBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      useReserved: false
    });
    if (!check.ok) {
      this._tripStop(check.reason);
      return { written: false, reason: check.reason, projectedBytes: check.projectedBytes, limitBytes: check.limitBytes };
    }

    const dlBeforeOpen = this._checkDeadline();
    if (!dlBeforeOpen.ok) return { written: false, reason: dlBeforeOpen.reason };

    let opened = false;
    let renamed = false;
    try {
      const fd = this.fs.openSync(tmpPath, 'wx', 0o600);
      opened = true;
      try {
        this.fs.writeFileSync(fd, buf);
        const dlBeforeFsync = this._checkDeadline();
        if (!dlBeforeFsync.ok) {
          const orphanArtifact = this._recordOrphan('STATUS_TMP_ORPHAN_AFTER_DEADLINE_PRE_FSYNC', tmpPath);
          return { written: false, reason: dlBeforeFsync.reason, orphanArtifact };
        }
        this.fs.fsyncSync(fd);
      } finally {
        this.fs.closeSync(fd);
      }
      const dlBeforeRename = this._checkDeadline();
      if (!dlBeforeRename.ok) {
        const orphanArtifact = this._recordOrphan('STATUS_TMP_ORPHAN_AFTER_DEADLINE_PRE_RENAME', tmpPath);
        return { written: false, reason: dlBeforeRename.reason, orphanArtifact };
      }
      this.fs.renameSync(tmpPath, this.statusPath);
      renamed = true;
      this.statusBytesLast = buf.length;
      return { written: true, statusBytes: buf.length, transientPeakBytes: totalBytes + buf.length };
    } catch (err) {
      if (opened && !renamed) {
        this._recordOrphan('STATUS_TMP_WRITE_ERROR', tmpPath, { err: err.message });
      }
      this._tripStop(`WRITE_ERROR_STATUS:${err.message}`, true);
      return { written: false, reason: `WRITE_ERROR_STATUS:${err.message}` };
    }
  }

  writeFinalManifest(summary) {
    if (this.finalManifestWritten) return { written: false, reason: 'ALREADY_WRITTEN' };
    const manifestPath = path.join(this.runDir, 'FINAL_MANIFEST.json');
    if (this.fs.existsSync(manifestPath)) return { written: false, reason: 'FINAL_MANIFEST_EXISTS' };

    const dir = this.dirBytesFn(this.runDir);
    const nowMs = this.nowFn();
    const stopReserve = this.limits.maxStopStatusBytes ?? 4_096;
    const maxManifestBudget = Math.max(0, Math.min(this.limits.reservedFinalManifestBytes - this.reservedUsedBytes, this.limits.maxTotalBytes - dir.totalBytes));
    const preferManifestBudget = Math.max(0, maxManifestBudget - stopReserve);

    const payload = {
      schemaId: 'fresh_data_pilot_24h_final_manifest_v1_1',
      runId: this.runId,
      finalizedAtUtc: new Date(nowMs).toISOString(),
      finalizedAtMs: nowMs,
      blocksClosed: this.blockIndex,
      totalRecordsWritten: this.totalRecordsWritten,
      unflushedPendingRecords: this.pendingLines.length,
      unflushedPendingRawBytes: this.pendingRawBytes,
      totalRawBytes: this.totalRawBytes,
      totalCompressedBytes: this.totalCompressedBytes,
      logBytesWritten: this.logBytesWritten,
      logSuppressedCount: this.logSuppressedCount,
      deadlineRejectCount: this.deadlineRejectCount,
      orphanArtifactCount: this.orphanArtifacts.length,
      orphanArtifacts: this.orphanArtifacts.slice(0, 20),
      writeErrorTripped: this.writeErrorTripped,
      recordTypeCounts: this.recordTypeCounts,
      venueCounts: this.venueCounts,
      byteAccountingBeforeFinalManifest: dir,
      blocks: this.blockHashes,
      ...summary
    };

    let buf = Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8');
    if (buf.length > preferManifestBudget) {
      const compact = {
        schemaId: 'fresh_data_pilot_24h_final_manifest_v1_1_compact',
        runId: this.runId,
        finalizedAtUtc: new Date(nowMs).toISOString(),
        stopReason: summary?.stopReason || 'BYTE_CAP',
        exitCode: summary?.exitCode ?? null,
        deadlineExceededAtStop: Boolean(summary?.deadlineExceededAtStop),
        blocksClosed: this.blockIndex,
        totalRecordsWritten: this.totalRecordsWritten,
        unflushedPendingRecords: this.pendingLines.length,
        totalCompressedBytes: this.totalCompressedBytes,
        deadlineRejectCount: this.deadlineRejectCount,
        orphanArtifactCount: this.orphanArtifacts.length,
        dirTotalBytesBeforeFinal: dir.totalBytes,
        maxTotalBytes: this.limits.maxTotalBytes
      };
      buf = Buffer.from(JSON.stringify(compact) + '\n', 'utf8');
    }
    if (buf.length > maxManifestBudget) {
      const tiny = {
        r: this.runId,
        s: String(summary?.stopReason || 'CAP').slice(0, 64),
        b: this.blockIndex,
        n: this.totalRecordsWritten,
        d: dir.totalBytes
      };
      buf = Buffer.from(JSON.stringify(tiny) + '\n', 'utf8');
    }

    const checkFinal = checkPreWriteBudget({
      currentDirBytes: dir.totalBytes,
      pendingBytes: buf.length,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      useReserved: true,
      reservedUsedBytes: this.reservedUsedBytes
    });
    if (!checkFinal.ok) {
      return { written: false, reason: 'ABSOLUTE_CAP_EXCEEDED_NO_SPACE_FOR_MANIFEST', detail: checkFinal };
    }

    try {
      const fd = this.fs.openSync(manifestPath, 'wx', 0o444);
      try {
        this.fs.writeFileSync(fd, buf);
        this.fs.fsyncSync(fd);
      } finally {
        this.fs.closeSync(fd);
      }
      this.finalManifestWritten = true;
      this.reservedUsedBytes += buf.length;
    } catch (err) {
      return { written: false, reason: `WRITE_ERROR_FINAL_MANIFEST:${err.message}` };
    }

    // Also write compact bounded STOP_STATUS.json if space remains in reserved pool
    const stopRes = this._writeStopStatus({
      runId: this.runId,
      stoppedAtUtc: new Date(nowMs).toISOString(),
      stopReason: summary?.stopReason || null,
      exitCode: summary?.exitCode ?? null,
      deadlineUtc: summary?.deadlineUtc || null,
      deadlineExceededAtStop: Boolean(summary?.deadlineExceededAtStop),
      blocksClosed: this.blockIndex,
      totalRecordsWritten: this.totalRecordsWritten,
      unflushedPendingRecords: this.pendingLines.length,
      deadlineRejectCount: this.deadlineRejectCount,
      orphanArtifactCount: this.orphanArtifacts.length,
      finalManifestBytes: buf.length,
      finalManifestSha256: sha256Hex(buf)
    });

    const after = this.dirBytesFn(this.runDir);
    return {
      written: true,
      manifestPath,
      manifestBytes: buf.length,
      manifestSha256: sha256Hex(buf),
      stopStatus: stopRes,
      reservedUsedBytes: this.reservedUsedBytes,
      finalDirTotalBytes: after.totalBytes
    };
  }

  _writeStopStatus(stopObj) {
    if (this.stopStatusWritten) return { written: false, reason: 'ALREADY_WRITTEN' };
    const stopPath = path.join(this.runDir, 'STOP_STATUS.json');
    if (this.fs.existsSync(stopPath)) return { written: false, reason: 'STOP_STATUS_EXISTS' };
    const buf = Buffer.from(JSON.stringify(stopObj) + '\n', 'utf8');
    const maxStop = this.limits.maxStopStatusBytes ?? 4_096;
    if (buf.length > maxStop) return { written: false, reason: 'STOP_STATUS_OVER_BOUND', bytes: buf.length };

    const dir = this.dirBytesFn(this.runDir);
    const check = checkPreWriteBudget({
      currentDirBytes: dir.totalBytes,
      pendingBytes: buf.length,
      reservedFinalManifestBytes: this.limits.reservedFinalManifestBytes,
      maxTotalBytes: this.limits.maxTotalBytes,
      useReserved: true,
      reservedUsedBytes: this.reservedUsedBytes
    });
    if (!check.ok) return { written: false, reason: check.reason };
    try {
      const fd = this.fs.openSync(stopPath, 'wx', 0o444);
      try {
        this.fs.writeFileSync(fd, buf);
        this.fs.fsyncSync(fd);
      } finally {
        this.fs.closeSync(fd);
      }
      this.stopStatusWritten = true;
      this.reservedUsedBytes += buf.length;
      return { written: true, stopPath, bytes: buf.length, sha256: sha256Hex(buf) };
    } catch (err) {
      return { written: false, reason: `WRITE_ERROR_STOP_STATUS:${err.message}` };
    }
  }
}
