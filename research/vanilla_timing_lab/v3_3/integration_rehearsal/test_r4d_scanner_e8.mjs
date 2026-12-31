/**
 * test_r4d_scanner_e8.mjs — Round 4D E8: Execute ACTUAL patched/scanner.js `runScan()`
 *
 * Copies patched/{scanner.js, liveTape.js, paperLogger.js} byte-for-byte into a throwaway
 * os.tmpdir() sandbox (ZERO edits to production, ZERO writes to repo data/, ZERO real network),
 * stubs unrelated side-effect loggers/exchanges/telegram as no-ops, mocks globalThis.fetch,
 * and invokes `runScan()` BOTH with LIVE_TAPE_VERSION unset (OFF) and `='v2_2'` (ON).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const REPO_SRC = path.resolve('src');
const PATCHED = path.resolve('research/vanilla_timing_lab/v3_3/integration_rehearsal/patched');

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'r4d_e8_scanner_'));
const srcDir = path.join(tmpRoot, 'src');
const engDir = path.join(srcDir, 'engine');
const btDir = path.join(srcDir, 'backtest');
const exDir = path.join(srcDir, 'exchanges');
const alDir = path.join(srcDir, 'alerts');
const tapeDir = path.join(tmpRoot, 'tape');
const dataDir = path.join(tmpRoot, 'data');

const origFetch = globalThis.fetch;
const fetchUrls = [];

try {
  await Promise.all([
    fs.mkdir(engDir, { recursive: true }),
    fs.mkdir(btDir, { recursive: true }),
    fs.mkdir(exDir, { recursive: true }),
    fs.mkdir(alDir, { recursive: true }),
    fs.mkdir(tapeDir, { recursive: true }),
    fs.mkdir(dataDir, { recursive: true }),
  ]);

  // Mark sandbox as ESM and copy the 3 patched files VERBATIM into the sandbox
  await fs.writeFile(path.join(tmpRoot, 'package.json'), '{"type":"module"}\n');
  await fs.copyFile(path.join(PATCHED, 'scanner.js'), path.join(engDir, 'scanner.js'));
  await fs.copyFile(path.join(PATCHED, 'liveTape.js'), path.join(engDir, 'liveTape.js'));
  await fs.copyFile(path.join(PATCHED, 'paperLogger.js'), path.join(btDir, 'paperLogger.js'));

  // Symlink pure config / strategy / math / store helpers (read-only)
  await fs.symlink(path.join(REPO_SRC, 'config.js'), path.join(srcDir, 'config.js'));
  for (const f of ['stateMachine.js', 'meanReversion.js', 'meanReversionV3.js', 'krutonsMetrics.js', 'mathIndicators.js', 'strategies', 'longWatch.js', 'microstructure.js', 'indicators.js']) {
    await fs.symlink(path.join(REPO_SRC, 'engine', f), path.join(engDir, f));
  }
  await fs.symlink(path.join(REPO_SRC, 'backtest', 'safeJsonStore.js'), path.join(btDir, 'safeJsonStore.js'));
  await fs.writeFile(
    path.join(engDir, 'walletAMlMonitor.js'),
    `export const WALLET_A_SL_CAP_FRAC = 0.08;
     export function fitOnlineWalletABrain() { return null; }
     export function evaluateWalletAMlMonitor() { return { status: 'HOLD', shouldClose: false, telemetry: { status: 'HOLD', pSL: null } }; }
     export async function loadWalletAMonV2() { return null; }
     export async function loadMarketBreadthFromCore25() { return { flPct: NaN, brPct: NaN }; }\n`
  );

  // Stub unrelated side-effect loggers & alerts as no-ops
  await fs.writeFile(path.join(alDir, 'telegram.js'), 'export async function dispatchTransitionAlerts() {}\n');
  await fs.writeFile(path.join(engDir, 'indicatorMonitor.js'), 'export async function recordIndicatorMonitorScan() {}\n');
  const stubMap = {
    'shadowWalletSqueeze.js': ['recordShadowWalletSqueezeScan'],
    'shadowWalletSqueeze2.js': ['recordShadowWalletSqueeze2Scan'],
    'shadowWalletK.js': ['recordShadowWalletKScan'],
    'shadowWalletCascade.js': ['recordShadowWalletCascadeScan'],
    'shadowWalletResMom.js': ['recordShadowWalletResMomScan'],
    'shadowWalletALab.js': ['recordShadowWalletALabScan'],
    'shadowCarryApex.js': ['recordShadowCarryApexScan'],
    'shadowWalletB.js': ['recordShadowWalletBScan'],
    'shadowWalletC.js': ['recordShadowWalletCScan', 'recordShadowWalletCCoreScan'],
    'shadowWalletC1m.js': ['recordShadowWalletC1mScan'],
    'shadowWalletD.js': ['recordShadowWalletDScan'],
    'shadowWalletD1m.js': ['recordShadowWalletD1mScan'],
    'shadowWalletE.js': ['recordShadowWalletEScan', 'recordShadowWalletECoreScan'],
    'shadowWalletE1m.js': ['recordShadowWalletE1mScan'],
    'shadowWalletEManual.js': ['recordShadowWalletEManualScan'],
    'manualWalletM.js': ['recordManualWalletMScan'],
  };
  for (const [fn, names] of Object.entries(stubMap)) {
    await fs.writeFile(path.join(btDir, fn), names.map((n) => `export async function ${n}() {}\n`).join(''));
  }

  // Build synthetic 20-lvl production-shaped snapshot (strong bull + clean liquidity)
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  const makeSnap = (sym, exchange) => {
    const candles = Array.from({ length: 60 }, (_, i) => {
      const base = i < 45 ? 100 : 100 + (i - 45) * 0.6;
      return { time: T0 + i * 900_000, open: base, high: base + 0.8, low: base - 0.3, close: base + 0.6, volume: i < 45 ? 1000 : 3000 };
    });
    const bids = Array.from({ length: 20 }, (_, i) => [109 - i * 0.05, 30]);
    const asks = Array.from({ length: 20 }, (_, i) => [109.05 + i * 0.05, 10]);
    return {
      symbol: sym, exchange, price: 109.0, change24hPct: 12, quoteVolume24h: 25e6,
      fundingRate: -0.0002, oiUsd: 20e6, oiChangePct: 8, topTraderLongShortRatio: 1.4, retailLongRatioPct: 45,
      spotCvdSlope: 25, perpCvdSlope: 18, hasOnChainData: false, btcRelativeStrengthPct: 7,
      orderBook: { bids, asks }, candles,
    };
  };

  await fs.writeFile(
    path.join(exDir, 'index.js'),
    `export async function fetchMarketSnapshots(source) {
       const T0 = ${T0};
       const mk = (sym, exchange) => {
         const candles = Array.from({ length: 60 }, (_, i) => {
           const base = i < 45 ? 100 : 100 + (i - 45) * 0.6;
           return { time: T0 + i * 900_000, open: base, high: base + 0.8, low: base - 0.3, close: base + 0.6, volume: i < 45 ? 1000 : 3000 };
         });
         return {
           symbol: sym, exchange, price: 109.0, change24hPct: 12, quoteVolume24h: 25e6,
           fundingRate: -0.0002, oiUsd: 20e6, oiChangePct: 8, topTraderLongShortRatio: 1.4, retailLongRatioPct: 45,
           spotCvdSlope: 25, perpCvdSlope: 18, hasOnChainData: false, btcRelativeStrengthPct: 7,
           orderBook: {
             bids: Array.from({ length: 20 }, (_, i) => [109 - i * 0.05, 30]),
             asks: Array.from({ length: 20 }, (_, i) => [109.05 + i * 0.05, 10]),
           },
           candles,
         };
       };
       return { source, isFallback: false, snapshots: [mk('E8BINUSDT', 'BINANCE'), mk('E8GATEUSDT', 'GATE')], universeRows: [{ symbol: 'E8BINUSDT', ret24Pct: 12, quoteVolume24h: 25e6, flatBars: 0 }] };
     }\n`
  );

  // Seed 2 pre-existing open trades (1 BINANCE, 1 GATE) in TEMP data/paper_trades.json so telemetry runs!
  const seedStoreJson = JSON.stringify({
    startedAt: '2026-12-29T10:00:00.000Z',
    openTrades: [
      { id: 'OPENBIN-1', decisionId: 'dec_open_bin', symbol: 'OPENBINUSDT', exchange: 'BINANCE', state: 'STRONG_LONG', direction: 'LONG', entryPrice: 10, stopLoss: 9, initialStopLoss: 9, tp1: 11, tp2: 12, entryTime: new Date(Date.now() - 600_000).toISOString() },
      { id: 'OPENGATE-1', decisionId: 'dec_open_gate', symbol: 'OPENGATEUSDT', exchange: 'GATE', state: 'STRONG_LONG', direction: 'LONG', entryPrice: 20, stopLoss: 18, initialStopLoss: 18, tp1: 22, tp2: 24, entryTime: new Date(Date.now() - 600_000).toISOString() },
    ],
    closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [],
  });
  await fs.writeFile(path.join(dataDir, 'paper_trades.json'), seedStoreJson);

  // Mock globalThis.fetch — NEVER hits real network; tracks exact URLs per phase
  const closedOpen = Math.floor((Date.now() - 120_000) / 60_000) * 60_000;
  let phaseUrls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    fetchUrls.push(u);
    phaseUrls.push(u);
    if (u.includes('fapi.binance.com/fapi/v1/klines') && u.includes('interval=1m&limit=5') && (u.includes('OPENBINUSDT') || u.includes('E8BINUSDT'))) {
      return { ok: true, json: async () => [[closedOpen, '10.1', '10.5', '9.9', '10.3', '555']] };
    }
    if (u.includes('fapi.binance.com/fapi/v1/premiumIndex') && (u.includes('OPENBINUSDT') || u.includes('E8BINUSDT'))) {
      return { ok: true, json: async () => ({ lastFundingRate: '-0.00015' }) };
    }
    // Stub existing paperLogger fetchLiveTelemetryForOpen calls safely (read-only dry responses)
    if (u.includes('fapi.binance.com/')) {
      return { ok: true, json: async () => [] };
    }
    throw new Error(`UNEXPECTED_FETCH_IN_E8: ${u}`);
  };

  process.env.LIVE_TAPE_DIR = tapeDir;
  delete process.env.LIVE_TAPE_VERSION;
  const { runScan } = await import(`${engDir}/scanner.js`);
  const { getDefaultV22Writer } = await import(`${engDir}/liveTape.js`);

  // Phase 1: Default OFF -> v1 written, ZERO v2.2 files, ZERO new v2.2 telemetry fetches!
  phaseUrls = [];
  const pOff = await runScan({ source: 'agg', limit: 18, force: true });
  await new Promise((r) => setTimeout(r, 200));
  const offUrls = [...phaseUrls];
  assert.equal(pOff.tokens.length, 2);
  const filesOff = await fs.readdir(tapeDir);
  assert.ok(filesOff.some((f) => /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(f)), `Expected v1 file, got ${filesOff}`);
  assert.ok(!filesOff.some((f) => f.includes('v2_2')), `Unexpected v2.2 file when OFF: ${filesOff}`);
  assert.equal(offUrls.filter((u) => u.includes('interval=1m&limit=5')).length, 0, `Unexpected v2.2 telemetry fetch when OFF: ${offUrls}`);
  console.log(`  PASS  E8a: Actual patched/scanner.js runScan() OFF -> v1 written, 0 v2.2 files, 0 v2.2 telemetry fetches (existing paperLogger calls=${offUrls.length})`);

  // Phase 2: Reset store to identical seed, LIVE_TAPE_VERSION=v2_2 -> full chain through scanner.js!
  await fs.writeFile(path.join(dataDir, 'paper_trades.json'), seedStoreJson);
  phaseUrls = [];
  process.env.LIVE_TAPE_VERSION = 'v2_2';
  const pOn = await runScan({ source: 'agg', limit: 18, force: true });
  await new Promise((r) => setTimeout(r, 300));
  await getDefaultV22Writer(tapeDir).drain();
  const onUrls = [...phaseUrls];
  assert.equal(pOn.tokens.length, 2);
  const filesOn = await fs.readdir(tapeDir);
  const v22File = filesOn.find((f) => f.endsWith('.v2_2.jsonl.gz'));
  assert.ok(v22File, `Expected .v2_2.jsonl.gz file, got ${filesOn}`);
  const recs = zlib.gunzipSync(await fs.readFile(path.join(tapeDir, v22File))).toString('utf8').trim().split('\n').map(JSON.parse);
  assert.ok(recs.length >= 1, 'Expected >=1 v2.2 record');
  const rec = recs[0];
  assert.equal(rec.v, '2.2');
  assert.equal(rec.entries.length, 2);
  assert.equal(rec.entries[0].provenance.obLevelsStored, 20);
  // Confirm decisionId linked across entries, liveEval, entryExitEvents, AND persisted paper_trades.json!
  const storeAfter = JSON.parse(await fs.readFile(path.join(dataDir, 'paper_trades.json'), 'utf8'));
  for (const e of rec.entries) {
    assert.ok(e.decisionId && e.decisionId === e.liveEval.decisionId);
    const ev = rec.entryExitEvents.find((x) => x.kind === 'ENTRY' && x.symbol === e.snapshot.symbol);
    assert.ok(ev && ev.decisionId === e.decisionId, `Missing/mismatched ENTRY decisionId for ${e.snapshot.symbol}`);
    const tr = storeAfter.openTrades.find((x) => x.symbol === e.snapshot.symbol);
    assert.ok(tr && tr.decisionId === e.decisionId, `Missing/mismatched stored trade decisionId for ${e.snapshot.symbol}`);
  }
  // Confirm open-position same-venue telemetry invoked by scanner.js (full OHLCV for BINANCE, GATE unmapped!)
  assert.equal(rec.openPosTelemetry.length, 4);
  for (const x of rec.openPosTelemetry) {
    if (x.tradeVenue === 'BINANCE') {
      assert.equal(x.status, 'OK_SAME_VENUE');
      assert.equal(x.bars1m[0].open, 10.1);
      assert.equal(x.bars1m[0].high, 10.5);
      assert.equal(x.bars1m[0].low, 9.9);
      assert.equal(x.bars1m[0].close, 10.3);
      assert.equal(x.fundingProvenance, 'BINANCE_PREMIUM_INDEX_LIVE');
    } else {
      assert.equal(x.telemetryVenue, null);
      assert.equal(x.status, 'GATE_UNAVAILABLE_OR_UNWIRED');
    }
  }
  // Confirm EXACT delta of v2.2 telemetry fetches: +4 (2 BINANCE open trades x [klines limit=5 + premiumIndex]), 0 GATE!
  const v22NewKlines = onUrls.filter((u) => u.includes('interval=1m&limit=5'));
  assert.equal(v22NewKlines.length, 2, `Expected 2 new v2.2 kline fetches (OPENBIN+E8BIN), got ${JSON.stringify(v22NewKlines)}`);
  assert.ok(v22NewKlines.every((u) => u.includes('BINUSDT')), `GATE must NOT be fetched from Binance: ${JSON.stringify(v22NewKlines)}`);
  assert.equal(onUrls.length, offUrls.length + 4, `Expected exact +4 URL delta ON vs OFF: off=${offUrls.length} on=${onUrls.length}`);
  console.log(`  PASS  E8b: Actual patched/scanner.js runScan() ON -> v2.2 tape w/ 20-lvl OB, decisionId linked across tape/events/store, full OHLC BINANCE telemetry, GATE unmapped (+${onUrls.length - offUrls.length} exact fetch delta)`);
} finally {
  globalThis.fetch = origFetch;
  delete process.env.LIVE_TAPE_VERSION;
  delete process.env.LIVE_TAPE_DIR;
  await fs.rm(tmpRoot, { recursive: true, force: true });
}
console.log('\nALL E8 (E8a + E8b) SCANNER.JS END-TO-END TESTS PASSED! (TEMP SANDBOX REMOVED)');
