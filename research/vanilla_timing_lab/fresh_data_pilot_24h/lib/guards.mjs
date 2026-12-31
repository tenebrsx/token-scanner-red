/**
 * Hard operational guards, macOS resource parsers, byte-cap accounting,
 * deadline clamping, fresh-run-dir enforcement, exponential backoff,
 * and single-process PID/lock ownership for fresh_data_pilot_24h.
 * Pure functions + injectable probes so unit tests never rely on live host state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const GIB = 1024 * 1024 * 1024;
export const MIB = 1024 * 1024;

export const DEFAULT_LIMITS = Object.freeze({
  maxElapsedMs: 86_400_000,
  maxTotalBytes: 25_000_000,
  reservedFinalManifestBytes: 500_000,
  maxActiveBytes: 24_500_000,
  maxStatusBytes: 16_384,
  maxStopStatusBytes: 4_096,
  maxLogBytes: 200_000,
  maxPendingRawBytes: 2_000_000,
  minFreeDiskGiB: 10.0,
  minAvailableMemPct: 30.0,
  minFreeSwapGiB: 1.0,
  maxHeapUsedBytes: 128_000_000,
  maxRssBytes: 220_000_000,
  binanceMaxUsedWeight1m: 1200,
  stopOnHttpStatuses: [418, 429]
});

export function getEffectiveActiveLimit(limits = DEFAULT_LIMITS) {
  const maxTotal = Number(limits.maxTotalBytes);
  const reserve = Number(limits.reservedFinalManifestBytes);
  const derived = maxTotal - reserve;
  const explicit = limits.maxActiveBytes !== null && limits.maxActiveBytes !== undefined && Number.isFinite(Number(limits.maxActiveBytes))
    ? Number(limits.maxActiveBytes)
    : derived;
  return Math.max(0, Math.min(derived, explicit));
}

export function parseDfAvailGiB(dfOutput) {
  const lines = String(dfOutput || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const cols = lines[lines.length - 1].trim().split(/\s+/);
  const availKiB = Number(cols[3]);
  if (!Number.isFinite(availKiB) || availKiB < 0) return null;
  return (availKiB * 1024) / GIB;
}

export function parseMemFreePct(memPressureOutput) {
  const m = String(memPressureOutput || '').match(/System-wide memory free percentage:\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
}

export function parseSwapFreeGiB(sysctlSwapOutput) {
  const m = String(sysctlSwapOutput || '').match(/free\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*([KMGT]?)/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val < 0) return null;
  const unit = (m[2] || 'M').toUpperCase();
  const mult = unit === 'T' ? 1024 : unit === 'G' ? 1 : unit === 'M' ? 1 / 1024 : unit === 'K' ? 1 / (1024 * 1024) : 1 / GIB;
  return val * mult;
}

export function probeHostMac(targetPath = '/System/Volumes/Data') {
  const mem = process.memoryUsage();
  let freeDiskGiB = null;
  let memFreePct = null;
  let freeSwapGiB = null;
  const errors = [];
  try {
    const dfOut = execFileSync('df', ['-k', targetPath], { encoding: 'utf8', timeout: 4000 });
    freeDiskGiB = parseDfAvailGiB(dfOut);
  } catch (e) {
    errors.push(`df:${e.message}`);
  }
  try {
    const mpOut = execFileSync('memory_pressure', [], { encoding: 'utf8', timeout: 5000 });
    memFreePct = parseMemFreePct(mpOut);
  } catch (e) {
    errors.push(`memory_pressure:${e.message}`);
  }
  try {
    const swOut = execFileSync('sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8', timeout: 4000 });
    freeSwapGiB = parseSwapFreeGiB(swOut);
  } catch (e) {
    errors.push(`sysctl_swap:${e.message}`);
  }
  return {
    checkedAtMs: Date.now(),
    freeDiskGiB,
    memFreePct,
    freeSwapGiB,
    heapUsedBytes: mem.heapUsed,
    heapTotalBytes: mem.heapTotal,
    rssBytes: mem.rss,
    errors
  };
}

export function evaluateHostGuards(snap, limits = DEFAULT_LIMITS) {
  const reasons = [];
  if (snap.freeDiskGiB === null || !Number.isFinite(snap.freeDiskGiB)) {
    reasons.push('DISK_PROBE_FAILED');
  } else if (snap.freeDiskGiB <= limits.minFreeDiskGiB) {
    reasons.push(`DISK_LOW:${snap.freeDiskGiB.toFixed(3)}GiB<=${limits.minFreeDiskGiB}GiB`);
  }
  if (snap.memFreePct === null || !Number.isFinite(snap.memFreePct)) {
    reasons.push('MEM_PROBE_FAILED');
  } else if (snap.memFreePct < limits.minAvailableMemPct) {
    reasons.push(`MEM_LOW:${snap.memFreePct.toFixed(1)}%<${limits.minAvailableMemPct}%`);
  }
  if (snap.freeSwapGiB === null || !Number.isFinite(snap.freeSwapGiB)) {
    reasons.push('SWAP_PROBE_FAILED');
  } else if (snap.freeSwapGiB < limits.minFreeSwapGiB) {
    reasons.push(`SWAP_LOW:${snap.freeSwapGiB.toFixed(3)}GiB<${limits.minFreeSwapGiB}GiB`);
  }
  if (!Number.isFinite(snap.heapUsedBytes) || snap.heapUsedBytes > limits.maxHeapUsedBytes) {
    reasons.push(`HEAP_HIGH:${snap.heapUsedBytes}>${limits.maxHeapUsedBytes}`);
  }
  if (!Number.isFinite(snap.rssBytes) || snap.rssBytes > limits.maxRssBytes) {
    reasons.push(`RSS_HIGH:${snap.rssBytes}>${limits.maxRssBytes}`);
  }
  return { ok: reasons.length === 0, reasons, snapshot: snap };
}

export function createDeadlineGuard({
  startWallMs,
  startMonoNs = process.hrtime.bigint(),
  maxElapsedMs = DEFAULT_LIMITS.maxElapsedMs
}) {
  const deadlineWallMs = startWallMs + maxElapsedMs;
  return {
    startWallMs,
    startMonoNs,
    deadlineWallMs,
    maxElapsedMs,
    check(nowWallMs = Date.now(), nowMonoNs = process.hrtime.bigint()) {
      const wallElapsedMs = nowWallMs - startWallMs;
      const monoElapsedMs = Number((nowMonoNs - startMonoNs) / 1_000_000n);
      const remainingWallMs = deadlineWallMs - nowWallMs;
      const remainingMonoMs = maxElapsedMs - monoElapsedMs;
      const remainingMs = Math.min(remainingWallMs, remainingMonoMs);
      if (nowWallMs >= deadlineWallMs) {
        return { ok: false, reason: 'DEADLINE_WALL_REACHED', wallElapsedMs, monoElapsedMs, remainingMs: 0 };
      }
      if (monoElapsedMs >= maxElapsedMs) {
        return { ok: false, reason: 'DEADLINE_MONOTONIC_REACHED', wallElapsedMs, monoElapsedMs, remainingMs: 0 };
      }
      return { ok: true, reason: null, wallElapsedMs, monoElapsedMs, remainingMs };
    }
  };
}

export function clampTimeoutMs(desiredMs, deadlineGuard, nowWallMs = Date.now(), nowMonoNs = process.hrtime.bigint()) {
  if (!Number.isFinite(desiredMs) || desiredMs <= 0) return 0;
  if (!deadlineGuard) return Math.floor(desiredMs);
  const dl = deadlineGuard.check(nowWallMs, nowMonoNs);
  if (!dl.ok || dl.remainingMs <= 0) return 0;
  return Math.max(0, Math.min(Math.floor(desiredMs), Math.floor(dl.remainingMs)));
}

export function computeDirBytesSync(dirPath) {
  let total = 0;
  let files = 0;
  if (!fs.existsSync(dirPath)) return { totalBytes: 0, fileCount: 0 };
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        total += fs.statSync(full).size;
        files += 1;
      }
    }
  }
  return { totalBytes: total, fileCount: files };
}

export function checkFreshRunDir(runDir) {
  if (!fs.existsSync(runDir)) return { ok: true, reason: null };
  const entries = fs.readdirSync(runDir, { withFileTypes: true });
  const blockers = [];
  for (const ent of entries) {
    if (ent.name === 'pilot.lock') continue;
    const full = path.join(runDir, ent.name);
    if (ent.name === 'blocks' && ent.isDirectory()) {
      const kids = fs.readdirSync(full);
      if (kids.length > 0) blockers.push(`blocks_non_empty:${kids.length}`);
      continue;
    }
    if (ent.name === 'logs' && ent.isDirectory()) {
      for (const k of fs.readdirSync(full)) {
        const kf = path.join(full, k);
        const st = fs.statSync(kf);
        if (k === 'stderr.log' && st.size === 0) continue;
        blockers.push(`logs_artifact:${k}(${st.size}B)`);
      }
      continue;
    }
    blockers.push(`unexpected_entry:${ent.name}`);
  }
  if (blockers.length > 0) {
    return { ok: false, reason: `RUN_DIR_NOT_EMPTY_NO_RESTART:${blockers.join(',')}` };
  }
  return { ok: true, reason: null };
}

export function checkPreWriteBudget({
  currentDirBytes,
  pendingBytes,
  reservedFinalManifestBytes = DEFAULT_LIMITS.reservedFinalManifestBytes,
  maxActiveBytes = null,
  maxTotalBytes = DEFAULT_LIMITS.maxTotalBytes,
  useReserved = false,
  reservedUsedBytes = 0
}) {
  if (!Number.isFinite(currentDirBytes) || currentDirBytes < 0 || !Number.isFinite(pendingBytes) || pendingBytes < 0) {
    return { ok: false, reason: 'INVALID_BYTE_ACCOUNTING', projectedBytes: null, limitBytes: null };
  }
  if (useReserved) {
    const projectedBytes = currentDirBytes + pendingBytes;
    const projectedReserve = reservedUsedBytes + pendingBytes;
    if (projectedReserve > reservedFinalManifestBytes) {
      return {
        ok: false,
        reason: 'RESERVED_POOL_CAP_EXCEEDED',
        projectedBytes,
        limitBytes: maxTotalBytes,
        projectedReserve,
        reservedFinalManifestBytes
      };
    }
    if (projectedBytes > maxTotalBytes) {
      return {
        ok: false,
        reason: 'RESERVED_MANIFEST_BUDGET_EXCEEDED',
        projectedBytes,
        limitBytes: maxTotalBytes,
        maxTotalBytes,
        reservedFinalManifestBytes
      };
    }
    return { ok: true, reason: null, projectedBytes, limitBytes: maxTotalBytes, maxTotalBytes, reservedFinalManifestBytes };
  }
  const limitBytes = getEffectiveActiveLimit({ maxTotalBytes, reservedFinalManifestBytes, maxActiveBytes });
  const projectedBytes = currentDirBytes + pendingBytes;
  if (projectedBytes > limitBytes) {
    return {
      ok: false,
      reason: 'ACTIVE_BYTE_CAP_REACHED',
      projectedBytes,
      limitBytes,
      maxTotalBytes,
      reservedFinalManifestBytes
    };
  }
  return { ok: true, reason: null, projectedBytes, limitBytes, maxTotalBytes, reservedFinalManifestBytes };
}

export function evaluateRateLimitResponse({ venue, status, headers }) {
  if (status === 418 || status === 429) {
    return { ok: false, hardStop: true, reason: `HTTP_${status}_${venue}` };
  }
  if (venue === 'BINANCE_USDM' || venue === 'BINANCE_SPOT') {
    const raw = headers?.get ? headers.get('x-mbx-used-weight-1m') : headers?.['x-mbx-used-weight-1m'];
    const w = raw !== null && raw !== undefined && raw !== '' ? Number(raw) : null;
    if (w !== null && Number.isFinite(w) && w >= DEFAULT_LIMITS.binanceMaxUsedWeight1m) {
      return { ok: false, hardStop: true, reason: `BINANCE_WEIGHT_HIGH_${venue}:${w}` };
    }
  }
  return { ok: true, hardStop: false, reason: null };
}

export function computeBackoffMs(attempt, { baseMs = 2000, maxMs = 60_000, jitterFrac = 0.2, randFn = Math.random } = {}) {
  const exp = Math.max(0, Math.min(10, Math.floor(attempt)));
  const raw = Math.min(maxMs, baseMs * (2 ** exp));
  const j = (randFn() * 2 - 1) * jitterFrac * raw;
  return Math.max(250, Math.min(maxMs, Math.round(raw + j)));
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function acquireLock({
  lockPath,
  runId,
  entryScript,
  pid = process.pid,
  startWallMs = Date.now(),
  isAliveFn = isProcessAlive,
  limits = DEFAULT_LIMITS,
  dirBytesFn = computeDirBytesSync
}) {
  const runDir = path.dirname(lockPath);
  fs.mkdirSync(runDir, { recursive: true });
  const fresh = checkFreshRunDir(runDir);
  if (!fresh.ok) {
    return { ok: false, reason: fresh.reason, existing: null };
  }
  const payload = {
    runId,
    pid,
    entryScript,
    ownershipToken: `${runId}:${pid}:${startWallMs}`,
    acquiredAtUtc: new Date(startWallMs).toISOString(),
    acquiredAtMs: startWallMs
  };
  const lockText = JSON.stringify(payload, null, 2) + '\n';
  const lockBytes = Buffer.byteLength(lockText, 'utf8');
  const curBytes = dirBytesFn(runDir).totalBytes;
  const budget = checkPreWriteBudget({
    currentDirBytes: curBytes,
    pendingBytes: lockBytes,
    reservedFinalManifestBytes: limits.reservedFinalManifestBytes,
    maxActiveBytes: limits.maxActiveBytes,
    maxTotalBytes: limits.maxTotalBytes,
    useReserved: false
  });
  if (!budget.ok) {
    return { ok: false, reason: budget.reason, existing: null };
  }
  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, lockText, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true, lock: payload };
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    let existing = null;
    try {
      existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    } catch {
      return { ok: false, reason: 'LOCK_EXISTS_UNREADABLE', existing: null };
    }
    const alive = existing?.pid ? isAliveFn(existing.pid) : false;
    return {
      ok: false,
      reason: alive ? `LOCK_HELD_BY_LIVE_PID:${existing.pid}` : `LOCK_EXISTS_STALE_PID:${existing?.pid ?? 'UNKNOWN'}`,
      existing
    };
  }
}

export function verifyLockOwner(lockPath, expectedToken, expectedPid = process.pid) {
  try {
    const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    return cur?.ownershipToken === expectedToken && cur?.pid === expectedPid;
  } catch {
    return false;
  }
}

export function releaseLock(lockPath, expectedToken, expectedPid = process.pid) {
  if (!verifyLockOwner(lockPath, expectedToken, expectedPid)) {
    return { released: false, reason: 'OWNERSHIP_MISMATCH' };
  }
  try {
    fs.unlinkSync(lockPath);
    return { released: true, reason: null };
  } catch (err) {
    return { released: false, reason: err.message };
  }
}

export function assertWritesAuthorized({ enableWrites, runDir, approvalFile }) {
  if (!enableWrites) return { ok: false, reason: 'WRITES_DISABLED_BY_DEFAULT' };
  if (!runDir) return { ok: false, reason: 'MISSING_RUN_DIR' };
  if (!approvalFile) return { ok: false, reason: 'MISSING_APPROVAL_FILE' };
  if (!fs.existsSync(approvalFile)) return { ok: false, reason: 'APPROVAL_FILE_NOT_FOUND' };
  let approval;
  try {
    approval = JSON.parse(fs.readFileSync(approvalFile, 'utf8'));
  } catch (e) {
    return { ok: false, reason: `APPROVAL_FILE_INVALID_JSON:${e.message}` };
  }
  if (approval.writesEnabled !== true || !approval.ownerApprovedAtUtc || !approval.runId) {
    return { ok: false, reason: 'APPROVAL_NOT_ACTIVE' };
  }
  return { ok: true, approval };
}
