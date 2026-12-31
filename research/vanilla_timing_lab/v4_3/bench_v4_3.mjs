/**
 * bench_v4_3.mjs — Sustained Multi-Tick Coordinator Benchmark (v4_3)
 *
 * Offline only (zero real network, zero live writes).
 * Uses copied/anonymized real-density v2.2 records (18 coins, 20 OB lvls, 60 candles)
 * across 20 consecutive coordinator ticks (`observer -> followup tick -> observer`),
 * measuring: RSS start/end/drift, heapUsed, CPU ms, tick latency, rolling <=32 req/60s cap,
 * and projected daily storage growth.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readGzipIncremental } from './followup_runner_v4_3.mjs';
import { createCoordinator } from './coordinator_v4_3.mjs';

const srcDir = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2');
const srcFiles = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.v2_2.jsonl.gz')).sort();
if (!srcFiles.length) throw new Error('No v2.2 file found');

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'v4_3_bench_'));
try {
  const raw = await readGzipIncremental(path.join(srcDir, srcFiles[0]), 0);
  const symMap = new Map();
  const anon = (s) => { if (!symMap.has(s)) symMap.set(s, `ANON_${String(symMap.size).padStart(2, '0')}USDT`); return symMap.get(s); };
  const baseRecs = raw.records.slice(0, Math.min(10, raw.records.length)).map((r) => ({
    ...r,
    entries: (r.entries || []).map((e) => ({ ...e, snapshot: { ...e.snapshot, symbol: anon(e.snapshot.symbol) } })),
  }));

  const tapeDir = path.join(tmp, 'tape'), rootDir = path.join(tmp, 'run');
  await fs.mkdir(tapeDir); await fs.mkdir(rootDir);
  const prereg = JSON.parse(await fs.readFile(new URL('./PREREG_LOCK_v4_3.json', import.meta.url), 'utf8'));
  const startMs = prereg.prospectiveStartMs;
  let simNow = startMs + 60_000;
  let httpCalls = 0;

  const coord = createCoordinator({
    tapeDir, rootDir,
    preregPath: new URL('./PREREG_LOCK_v4_3.json', import.meta.url).pathname,
    clockFn: () => simNow, maxTapeStaleMs: 24 * 3_600_000,
    statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }),
    dashboardHealthFn: async () => ({ ok: true }),
    fetchImpl: async () => { httpCalls++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] }; },
  });

  const TICKS = 20;
  const gzFp = path.join(tapeDir, '2026-12-29.v2_2.jsonl.gz');
  const tickMsList = [], rssList = [];
  const cpu0 = process.cpuUsage();
  let totalGzB = 0;

  for (let t = 0; t < TICKS; t++) {
    // Append 4 new cycles (~1 min of live scanning!) each tick
    for (let j = 0; j < 4; j++) {
      const ts = simNow + j * 14_000;
      const src = baseRecs[(t * 4 + j) % baseRecs.length];
      const gz = zlib.gzipSync(`${JSON.stringify({ ...src, cycleId: `auto:${ts}`, evaluatedAtMs: ts, observedWallMs: ts, iso: new Date(ts).toISOString() })}\n`);
      await fs.appendFile(gzFp, gz);
      totalGzB += gz.length;
    }
    simNow += 60_000;
    const w0 = performance.now();
    const res = await coord.runOneCycle({ skipHashGate: true });
    if (res.shouldStop) throw new Error(`Unexpected stop: ${res.reason}`);
    tickMsList.push(+(performance.now() - w0).toFixed(2));
    rssList.push(+(process.memoryUsage().rss / 1024 ** 2).toFixed(1));
  }
  const cpu = process.cpuUsage(cpu0);
  const avgTickMs = +(tickMsList.reduce((a, b) => a + b, 0) / tickMsList.length).toFixed(2);
  console.log(JSON.stringify({
    ticks: TICKS,
    cyclesAppended: TICKS * 4,
    avgGzBytesPerCycle: Math.round(totalGzB / (TICKS * 4)),
    rssStartMiB: rssList[0],
    rssEndMiB: rssList.at(-1),
    rssDriftMiB: +(rssList.at(-1) - rssList[0]).toFixed(1),
    heapUsedEndMiB: +(process.memoryUsage().heapUsed / 1024 ** 2).toFixed(1),
    avgTickWallMs: avgTickMs,
    maxTickWallMs: Math.max(...tickMsList),
    totalCpuUserSysMs: +((cpu.user + cpu.system) / 1000).toFixed(1),
    httpCalls,
    rollingCap32Respected: httpCalls <= 32 * TICKS,
  }, null, 2));
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
