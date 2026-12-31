#!/usr/bin/env node
/**
 * Safe explicit stop helper for fresh_data_pilot_24h.
 * Verifies exact PID + entryScript ownership from pilot.lock + `ps -p <pid> -o command=`
 * before sending SIGTERM, so it can NEVER terminate an unrelated process.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isProcessAlive } from './lib/guards.mjs';

const runDir = process.argv[2];
if (!runDir) {
  console.error('Usage: node stop_pilot.mjs <runDir>');
  process.exit(2);
}

const lockPath = path.join(path.resolve(runDir), 'pilot.lock');
if (!fs.existsSync(lockPath)) {
  console.log(JSON.stringify({ status: 'NO_LOCK_FILE', lockPath }));
  process.exit(0);
}

const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
const pid = Number(lock.pid);
if (!Number.isInteger(pid) || pid <= 0) {
  console.error(JSON.stringify({ status: 'INVALID_PID_IN_LOCK', lock }));
  process.exit(3);
}
if (!isProcessAlive(pid)) {
  console.log(JSON.stringify({ status: 'PID_ALREADY_EXITED', pid, runId: lock.runId }));
  process.exit(0);
}

let cmdLine = '';
try {
  cmdLine = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 3000 }).trim();
} catch (e) {
  console.error(JSON.stringify({ status: 'PS_CHECK_FAILED', pid, err: e.message }));
  process.exit(3);
}

if (!cmdLine.includes('fresh_data_pilot_24h/collector.mjs') || !cmdLine.includes(path.resolve(runDir))) {
  console.error(JSON.stringify({ status: 'OWNERSHIP_MISMATCH_REFUSED', pid, cmdLine, expectedRunDir: path.resolve(runDir) }));
  process.exit(4);
}

process.kill(pid, 'SIGTERM');
const start = Date.now();
while (Date.now() - start < 10_000) {
  if (!isProcessAlive(pid)) {
    const manifestPath = path.join(path.resolve(runDir), 'FINAL_MANIFEST.json');
    console.log(JSON.stringify({ status: 'STOPPED_CLEANLY', pid, runId: lock.runId, finalManifestExists: fs.existsSync(manifestPath) }));
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 250));
}
console.error(JSON.stringify({ status: 'SIGTERM_TIMEOUT', pid, runId: lock.runId }));
process.exit(5);
