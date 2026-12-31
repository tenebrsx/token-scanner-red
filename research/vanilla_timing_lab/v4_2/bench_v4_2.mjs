/**
 * bench_v4_2.mjs — Offline RAM / Storage / CPU & Worst-Case Request-Budget Benchmark (v4_2)
 *
 * Uses a COPIED & ANONYMIZED real-size snapshot sample from ~/token_scanner_cache/live_tape_v2_2/
 * (symbols rewritten to ANON_00..ANON_17; ZERO network, ZERO writes to live tape).
 * Measures: RSS, heapUsed, CPU ms, incremental byte-cursor speedup (vs full re-read),
 * compressed MiB/day, and worst-case Binance 3-req-on-settlement request cap enforcement.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readGzipIncremental, createFollowupRunner } from './followup_runner_v4_2.mjs';
import { runObserverV42Once } from './observer_v4_2.mjs';

const srcDir = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2');
const srcFiles = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.v2_2.jsonl.gz')).sort();
if (!srcFiles.length) throw new Error('No v2.2 file found for real-size fixture');

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'v4_2_bench_'));
try {
  // Read & anonymize real cycles, then tile to 200 real-density cycles (18 coins, 20 OB lvls, 60 candles)
  const raw = await readGzipIncremental(path.join(srcDir, srcFiles[0]), 0);
  const symMap = new Map();
  const anon = (s) => { if (!symMap.has(s)) symMap.set(s, `ANON_${String(symMap.size).padStart(2, '0')}USDT`); return symMap.get(s); };
  const baseRecs = raw.records.slice(0, Math.min(20, raw.records.length)).map((r) => ({
    ...r,
    entries: (r.entries || []).map((e) => ({
      ...e,
      snapshot: { ...e.snapshot, symbol: anon(e.snapshot.symbol) },
    })),
  }));

  const tapeDir = path.join(tmp, 'tape'), stDir = path.join(tmp, 'state');
  await fs.mkdir(tapeDir); await fs.mkdir(stDir);
  const gzFp = path.join(tapeDir, '2026-12-29.v2_2.jsonl.gz');
  const TARGET_CYCLES = 200;
  let totalGzBytes = 0;
  const baseStart = Date.UTC(2026, 11, 29, 18, 0, 10);
  for (let i = 0; i < TARGET_CYCLES; i++) {
    const src = baseRecs[i % baseRecs.length];
    const ts = baseStart + i * 15_000;
    const cyc = { ...src, cycleId: `auto:${ts}`, evaluatedAtMs: ts, observedWallMs: ts, iso: new Date(ts).toISOString() };
    const gz = zlib.gzipSync(`${JSON.stringify(cyc)}\n`);
    await fs.appendFile(gzFp, gz);
    totalGzBytes += gz.length;
  }

  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  await runObserverV42Once({ tapeDir, stateDir: stDir, preregPath: new URL('./PREREG_LOCK_v4_2.json', import.meta.url).pathname });
  const pass1Ms = performance.now() - t0;
  const cpu1 = process.cpuUsage(cpu0);
  const mem1 = process.memoryUsage();

  // Pass 2: incremental no-new-data tick (proves O(new bytes) cursor skips full replay!)
  const t1 = performance.now();
  const pass2 = await runObserverV42Once({ tapeDir, stateDir: stDir, preregPath: new URL('./PREREG_LOCK_v4_2.json', import.meta.url).pathname });
  const pass2Ms = performance.now() - t1;

  // Worst-case request cap audit: 16 Binance open+settlement tickets (16 * 3 = 48 reqs) vs hard cap 32!
  const evFp = path.join(tmp, 'wc_events.jsonl'), fuOut = path.join(tmp, 'wc_out'), fuSt = path.join(tmp, 'wc_st');
  const wcLines = [];
  for (let i = 0; i < 16; i++) {
    const sym = `WC${String(i).padStart(2, '0')}USDT`;
    wcLines.push(JSON.stringify({ kind: 'EXEC_FILL', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym, sigTs: baseStart + i, entryTs: baseStart + i }));
    wcLines.push(JSON.stringify({ kind: 'EXEC_CLOSE', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym, sigTs: baseStart + i, entryTs: baseStart + i, exitTs: baseStart + 600_000, censored: false, fundingVerified: false }));
    wcLines.push(JSON.stringify({ kind: 'EXEC_FILL', arm: 'C1_SL_SCORE72_EARLY', venue: 'BINANCE', sym, sigTs: baseStart + 1000 + i, entryTs: baseStart + 1000 + i })); // open too -> 1 kline + 2 funding = 3 req/sym!
  }
  await fs.writeFile(evFp, wcLines.join('\n') + '\n');
  let httpCalls = 0;
  const runner = createFollowupRunner({
    observerEventsFp: evFp, outDir: fuOut, stateDir: fuSt, maxTotalRequestsPerCycle: 32,
    fetchImpl: async () => { httpCalls++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] }; },
  });
  runner.tickOnce({ nowMs: baseStart + 900_000 });
  const wcRes = await runner.waitIdle();

  const avgGzB = totalGzBytes / TARGET_CYCLES;
  console.log(JSON.stringify({
    fixtureCycles: TARGET_CYCLES,
    uniqueAnonSymbols: symMap.size,
    avgCompressedBytesPerCycle: Math.round(avgGzB),
    estV22FullDayMiB_7535cyc: +((avgGzB * 7535) / 1024 ** 2).toFixed(2),
    pass1Full200CyclesMs: +pass1Ms.toFixed(1),
    pass1CpuUserSysMs: +((cpu1.user + cpu1.system) / 1000).toFixed(1),
    pass1RssMiB: +(mem1.rss / 1024 ** 2).toFixed(1),
    pass1HeapUsedMiB: +(mem1.heapUsed / 1024 ** 2).toFixed(1),
    pass2IncrementalIdleMs: +pass2Ms.toFixed(2),
    pass2DeltaEventsRead: pass2.deltaReadCount,
    worstCase16BinanceSettlement: {
      uncappedExpectedReqs: 48,
      hardCap: 32,
      actualHttpCalls: httpCalls,
      cappedTickets: wcRes.stats.cappedByTotalReq,
      totalReqsReported: wcRes.totalReqs,
    },
  }, null, 2));
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
