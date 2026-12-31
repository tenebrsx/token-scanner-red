/**
 * coordinator_v4_3.mjs — Minimal Persistent Single-Instance Launch Coordinator (v4_3)
 *
 * NOT LAUNCHED / REFUSES LIVE NETWORK WITHOUT `--allow-network-reviewed`!
 * Sequence per tick (single persistent instance):
 *   health/disk/start-time gates -> observer pass 1 -> followup tick (>=60s spacing, rolling <=32 req/60s) -> observer pass 2
 * Stops ONLY itself gracefully on low disk (<= 5 GiB), main recorder staleness (>15m post-start),
 * dashboard unhealthy, RSS pressure (>512 MiB), or >=5 consecutive errors. NEVER touches main server!
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, openSync, closeSync, writeSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runObserverV43Once } from './observer_v4_3.mjs';
import { createFollowupRunnerV43 } from './followup_runner_v4_3.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIVE_GIB = 5 * 1024 ** 3;
const isPidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export async function verifyPreregHashes(preregPath) {
  const prereg = JSON.parse(await fs.readFile(preregPath, 'utf8'));
  const mismatches = [];
  for (const [fp, expected] of Object.entries(prereg.codeAndReferenceHashes || {})) {
    const abs = path.resolve(fp);
    if (!existsSync(abs)) { mismatches.push({ fp, reason: 'MISSING' }); continue; }
    const got = crypto.createHash('sha256').update(await fs.readFile(abs)).digest('hex');
    if (got !== expected) mismatches.push({ fp, reason: 'HASH_MISMATCH', expected, got });
  }
  return { ok: mismatches.length === 0, prereg, mismatches };
}

export async function acquireCoordinatorLock(lockFp) {
  await fs.mkdir(path.dirname(lockFp), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(lockFp, 'wx');
      writeSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return () => { try { unlinkSync(lockFp); } catch { /* ignore */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number((await fs.readFile(lockFp, 'utf8').catch(() => '')).trim());
      if (Number.isInteger(pid) && pid > 0 && isPidAlive(pid)) {
        throw Object.assign(new Error(`COORDINATOR_ALREADY_RUNNING_PID_${pid}`), { code: 'ALREADY_RUNNING', pid });
      }
      await fs.unlink(lockFp).catch(() => {});
    }
  }
  throw new Error(`FAILED_LOCK:${lockFp}`);
}

export async function checkDiskAndMainHealth({
  tapeDir,
  nowMs,
  startMs,
  statfsFn = (d) => fs.statfs(d),
  dashboardHealthFn = null,
  minFreeBytes = FIVE_GIB,
  maxTapeStaleMs = 15 * 60_000,
  maxRssBytes = 512 * 1024 ** 2,
  rssBytes = process.memoryUsage().rss,
} = {}) {
  try {
    const st = await statfsFn(tapeDir);
    const freeBytes = Number(st?.bavail) * Number(st?.bsize);
    if (!Number.isFinite(freeBytes) || freeBytes <= minFreeBytes) {
      return { ok: false, stopReason: 'STOP_LOW_DISK', freeBytes };
    }
  } catch (e) {
    return { ok: false, stopReason: 'STOP_DISK_CHECK_ERR', detail: e?.code || e?.message };
  }
  if (rssBytes > maxRssBytes) return { ok: false, stopReason: 'STOP_RSS_PRESSURE', rssBytes };

  // Main v2.2 recorder freshness check (active once startMs reached)
  if (nowMs >= startMs) {
    try {
      const names = (await fs.readdir(tapeDir)).filter((f) => f.endsWith('.v2_2.jsonl.gz')).sort();
      if (!names.length) return { ok: false, stopReason: 'STOP_MAIN_RECORDER_MISSING' };
      const st = await fs.stat(path.join(tapeDir, names.at(-1)));
      if (nowMs - st.mtimeMs > maxTapeStaleMs) {
        return { ok: false, stopReason: 'STOP_MAIN_RECORDER_STALE', ageMs: nowMs - st.mtimeMs };
      }
    } catch (e) {
      return { ok: false, stopReason: 'STOP_MAIN_RECORDER_ERR', detail: e?.code || e?.message };
    }
  }
  if (dashboardHealthFn) {
    const h = await dashboardHealthFn().catch(() => ({ ok: false, reason: 'DASHBOARD_ERR' }));
    if (!h?.ok) return { ok: false, stopReason: 'STOP_MAIN_DASHBOARD_UNHEALTHY', detail: h?.reason || 'UNHEALTHY' };
  }
  return { ok: true, stopReason: null };
}

export function createCoordinator({
  tapeDir = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2'),
  rootDir = path.join(__dirname, 'run_state'),
  preregPath = path.join(__dirname, 'PREREG_LOCK_v4_3.json'),
  fetchImpl = null,
  allowNetwork = false,
  clockFn = () => Date.now(),
  statfsFn = (d) => fs.statfs(d),
  dashboardHealthFn = null,
  evalTokenFn = undefined,
  maxConsecutiveErrors = 5,
  minLaunchSpacingMs = 60_000,
  rollingMaxReqPer60s = 32,
  minFreeBytes = FIVE_GIB,
  maxTapeStaleMs = 15 * 60_000,
  maxRssBytes = 512 * 1024 ** 2,
} = {}) {
  const obsStateDir = path.join(rootDir, 'observer_state');
  const fuStateDir = path.join(rootDir, 'followup_state');
  const fuOutDir = path.join(rootDir, 'followup_bars');
  const logFp = path.join(rootDir, 'coordinator.jsonl');
  const ckptFp = path.join(rootDir, 'coordinator_checkpoint.json');
  let consecutiveErrors = 0;

  const runner = createFollowupRunnerV43({
    observerEventsFp: path.join(obsStateDir, 'events.jsonl'),
    syncTapeDir: tapeDir,
    outDir: fuOutDir,
    stateDir: fuStateDir,
    fetchImpl,
    allowNetwork,
    clockFn,
    minLaunchSpacingMs,
    rollingMaxReqPer60s,
  });

  const appendLog = async (entry) => {
    await fs.mkdir(rootDir, { recursive: true });
    await fs.appendFile(logFp, `${JSON.stringify({ ts: clockFn(), ...entry })}\n`);
  };
  const saveCkpt = async (ck) => {
    await fs.mkdir(rootDir, { recursive: true });
    const tmp = `${ckptFp}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(ck));
    await fs.rename(tmp, ckptFp);
  };

  async function runOneCycle({ skipHashGate = false } = {}) {
    const nowMs = clockFn();
    let prereg;
    if (!skipHashGate) {
      const vg = await verifyPreregHashes(preregPath);
      if (!vg.ok) {
        await appendLog({ event: 'STOP_HASH_MISMATCH', mismatches: vg.mismatches });
        return { shouldStop: true, reason: 'STOP_HASH_MISMATCH', mismatches: vg.mismatches };
      }
      prereg = vg.prereg;
    } else {
      prereg = JSON.parse(await fs.readFile(preregPath, 'utf8'));
    }

    const startMs = Number(prereg.prospectiveStartMs);
    const health = await checkDiskAndMainHealth({ tapeDir, nowMs, startMs, statfsFn, dashboardHealthFn, minFreeBytes, maxTapeStaleMs, maxRssBytes });
    if (!health.ok) {
      await appendLog({ event: 'GRACEFUL_STOP', ...health });
      await saveCkpt({ stoppedAtMs: nowMs, stopReason: health.stopReason });
      return { shouldStop: true, reason: health.stopReason, health };
    }

    // Strict start-time gate: ZERO network calls before prospectiveStartMs!
    if (nowMs < startMs) {
      await appendLog({ event: 'WAITING_FOR_START', nowMs, startMs, remainingMs: startMs - nowMs });
      return { shouldStop: false, status: 'WAITING_FOR_START', remainingMs: startMs - nowMs };
    }

    try {
      // Strictly: observer -> followup tick -> observer!
      const obs1 = await runObserverV43Once({ tapeDir, followupDir: fuOutDir, stateDir: obsStateDir, preregPath, ...(evalTokenFn ? { evalTokenFn } : {}) });
      runner.tickOnce({ nowMs: clockFn() });
      const fu = await runner.waitIdle();
      const obs2 = await runObserverV43Once({ tapeDir, followupDir: fuOutDir, stateDir: obsStateDir, preregPath, ...(evalTokenFn ? { evalTokenFn } : {}) });
      consecutiveErrors = 0;
      const status = { event: 'CYCLE_OK', obs1Appended: obs1.appendedEvents, followupStatus: fu?.status, totalReqs: fu?.totalReqs ?? 0, rollingUsed60s: fu?.rollingUsed60s ?? 0, obs2Appended: obs2.appendedEvents, rssMiB: +(process.memoryUsage().rss / 1024 ** 2).toFixed(1) };
      await appendLog(status);
      await saveCkpt({ lastCycleOkAtMs: clockFn(), consecutiveErrors: 0, lastFollowupStatus: fu?.status, totalReqs: fu?.totalReqs ?? 0 });
      return { shouldStop: false, status: 'CYCLE_OK', obs1, fu, obs2 };
    } catch (e) {
      consecutiveErrors++;
      await appendLog({ event: 'CYCLE_ERR', consecutiveErrors, error: e?.message || String(e) });
      await saveCkpt({ lastErrAtMs: clockFn(), consecutiveErrors });
      if (consecutiveErrors >= maxConsecutiveErrors) {
        await appendLog({ event: 'GRACEFUL_STOP', stopReason: 'STOP_CONSECUTIVE_ERRORS', consecutiveErrors });
        return { shouldStop: true, reason: 'STOP_CONSECUTIVE_ERRORS' };
      }
      return { shouldStop: false, status: 'CYCLE_ERR', consecutiveErrors };
    }
  }

  return { runOneCycle, waitIdle: () => runner.waitIdle(), rootDir, obsStateDir, fuStateDir, fuOutDir };
}

// Explicit CLI entry point (NOT launched! Refuses live network without --allow-network-reviewed!)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  if (!args.includes('--allow-network-reviewed')) {
    console.error('REFUSED: coordinator_v4_3.mjs requires explicit --allow-network-reviewed after Dot approval.');
    process.exit(2);
  }
  const preregPath = get('--prereg', path.join(__dirname, 'PREREG_LOCK_v4_3.json'));
  const rootDir = get('--root-dir', path.join(__dirname, 'run_state'));
  const tapeDir = get('--tape-dir', path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2'));
  const intervalMs = Math.max(60_000, Number(get('--interval-ms', 60_000)));
  const dashUrl = get('--dashboard-url', 'http://127.0.0.1:3040/api/health');
  const once = args.includes('--once');

  const vg = await verifyPreregHashes(preregPath);
  if (!vg.ok) { console.error('HASH_GATE_FAILED:', JSON.stringify(vg.mismatches)); process.exit(3); }

  const release = await acquireCoordinatorLock(path.join(rootDir, 'coordinator.pid'));
  let stopping = false;
  const onStop = () => { stopping = true; };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);

  const coord = createCoordinator({
    tapeDir, rootDir, preregPath, allowNetwork: true,
    dashboardHealthFn: async () => {
      const r = await fetch(dashUrl, { signal: AbortSignal.timeout(4000) });
      return { ok: r.ok, reason: r.ok ? null : `HTTP_${r.status}` };
    },
  });

  try {
    do {
      const res = await coord.runOneCycle();
      if (res.shouldStop) { console.error('COORDINATOR_STOPPED:', res.reason); process.exitCode = 1; break; }
      if (once || stopping) break;
      await new Promise((r) => setTimeout(r, intervalMs));
    } while (!stopping);
  } finally {
    await coord.waitIdle();
    release();
  }
}
