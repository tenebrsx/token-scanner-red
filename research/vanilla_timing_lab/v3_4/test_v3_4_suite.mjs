/**
 * test_v3_4_suite.mjs — Round 4E / v3_4 Production-Readiness Verification Suite (T1–T12)
 *
 * Strictly isolated inside os.tmpdir() sandboxes (ZERO live state, ZERO real network,
 * ZERO server startup, ZERO writes to repo data/ or ~/token_scanner_cache/).
 * Copies v3_4/patched/{liveTape.js, paperLogger.js, scanner.js} byte-for-byte!
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const REPO_SRC = path.resolve('src');
const V34_ORIG = path.resolve('research/vanilla_timing_lab/v3_4/orig');
const V34_PATCH = path.resolve('research/vanilla_timing_lab/v3_4/patched');

// Build an isolated ESM sandbox mirroring src/ layout (orig & patched)
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'v3_4_suite_'));
const origFetch = globalThis.fetch;

async function makeSandbox(label, variantDir) {
  const root = path.join(tmpRoot, label);
  const src = path.join(root, 'src');
  const eng = path.join(src, 'engine');
  const bt = path.join(src, 'backtest');
  const ex = path.join(src, 'exchanges');
  const al = path.join(src, 'alerts');
  const data = path.join(root, 'data');
  await Promise.all([
    fs.mkdir(eng, { recursive: true }),
    fs.mkdir(bt, { recursive: true }),
    fs.mkdir(ex, { recursive: true }),
    fs.mkdir(al, { recursive: true }),
    fs.mkdir(data, { recursive: true }),
  ]);
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}\n');
  await fs.copyFile(path.join(variantDir, 'liveTape.js'), path.join(eng, 'liveTape.js'));
  await fs.copyFile(path.join(variantDir, 'paperLogger.js'), path.join(bt, 'paperLogger.js'));
  await fs.copyFile(path.join(variantDir, 'scanner.js'), path.join(eng, 'scanner.js'));
  await fs.symlink(path.join(REPO_SRC, 'config.js'), path.join(src, 'config.js'));
  await fs.symlink(path.join(REPO_SRC, 'exchanges', 'http.js'), path.join(ex, 'http.js'));
  for (const f of ['stateMachine.js', 'meanReversion.js', 'meanReversionV3.js', 'krutonsMetrics.js', 'mathIndicators.js', 'strategies', 'longWatch.js', 'microstructure.js', 'indicators.js']) {
    await fs.symlink(path.join(REPO_SRC, 'engine', f), path.join(eng, f));
  }
  await fs.symlink(path.join(REPO_SRC, 'backtest', 'safeJsonStore.js'), path.join(bt, 'safeJsonStore.js'));
  await fs.writeFile(
    path.join(eng, 'walletAMlMonitor.js'),
    `export const WALLET_A_SL_CAP_FRAC = 0.08;
     export function fitOnlineWalletABrain() { return null; }
     export function evaluateWalletAMlMonitor() { return { status: 'HOLD', shouldClose: false, telemetry: { status: 'HOLD', pSL: null } }; }
     export async function loadWalletAMonV2() { return null; }
     export async function loadMarketBreadthFromCore25() { return { flPct: NaN, brPct: NaN }; }\n`
  );
  await fs.writeFile(path.join(al, 'telegram.js'), 'export async function dispatchTransitionAlerts() {}\n');
  await fs.writeFile(path.join(eng, 'indicatorMonitor.js'), 'export async function recordIndicatorMonitorScan() {}\n');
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
    await fs.writeFile(path.join(bt, fn), names.map((n) => `export async function ${n}() {}\n`).join(''));
  }
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  await fs.writeFile(
    path.join(ex, 'index.js'),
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
       return { source, isFallback: false, snapshots: [mk('T12BINUSDT', 'BINANCE'), mk('T12GATEUSDT', 'GATE')], universeRows: [{ symbol: 'T12BINUSDT', ret24Pct: 12, quoteVolume24h: 25e6, flatBars: 0 }] };
     }\n`
  );
  return { root, eng, bt, ex, data };
}

function makeHeaders(map = {}) {
  const lower = Object.fromEntries(Object.entries(map).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { get: (k) => lower[String(k).toLowerCase()] ?? null };
}

function synth20(sym, exchange = 'BINANCE', obiShift = 15, strong = true) {
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: T0 + i * 900_000, open: 100 + i * 0.1, high: 100.5 + i * 0.1, low: 99.6 + i * 0.1, close: 100.2 + i * 0.1, volume: 1000,
  }));
  const bids = Array.from({ length: 20 }, (_, i) => [106 - i * 0.05, i < 10 ? 10 : (10 + obiShift)]);
  const asks = Array.from({ length: 20 }, (_, i) => [106.05 + i * 0.05, 10]);
  return {
    symbol: sym, exchange, price: 106.0, change24hPct: 12, quoteVolume24h: 20e6,
    fundingRate: -0.0002, oiUsd: 15e6, oiChangePct: 6, topTraderLongShortRatio: 1.2, retailLongRatioPct: 48,
    spotCvdSlope: strong ? 18 : 2, perpCvdSlope: strong ? 14 : 2, hasOnChainData: false,
    orderBook: { bids, asks }, candles, btcRelativeStrengthPct: 5,
  };
}

async function readGzLines(fp) {
  return zlib.gunzipSync(await fs.readFile(fp)).toString('utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
}

try {
  // T1: Zero `/Users/` imports in patched files
  for (const f of ['liveTape.js', 'paperLogger.js', 'scanner.js']) {
    const txt = await fs.readFile(path.join(V34_PATCH, f), 'utf8');
    assert.ok(!txt.includes('/Users/'), `Absolute path found in patched/${f}`);
  }
  console.log('  PASS  T1: Zero absolute /Users/ imports across all 3 v3_4 patched files');

  const v1Dir = path.join(tmpRoot, 'live_tape_v1');
  const sibDir = path.join(tmpRoot, 'live_tape_v2_2');
  await fs.mkdir(v1Dir, { recursive: true });
  await fs.mkdir(sibDir, { recursive: true });
  process.env.LIVE_TAPE_DIR = v1Dir;
  process.env.LIVE_TAPE_V22_DIR = sibDir;
  delete process.env.LIVE_TAPE_VERSION;

  const sbOrig = await makeSandbox('orig', V34_ORIG);
  const sbPatch = await makeSandbox('patch', V34_PATCH);
  const origLT = await import(`${sbOrig.eng}/liveTape.js`);
  const patchLT = await import(`${sbPatch.eng}/liveTape.js`);
  const httpMod = await import(`${sbPatch.ex}/http.js`);
  const { processScanIntoPaperStore: procOrig } = await import(`${sbOrig.bt}/paperLogger.js`);
  const { processScanIntoPaperStore: procPatched, recordLiveScan, syncOpenTradePrices } = await import(`${sbPatch.bt}/paperLogger.js`);
  const { evaluateToken } = await import(`${sbPatch.eng}/stateMachine.js`);
  const { runScan } = await import(`${sbPatch.eng}/scanner.js`);

  // T2: All 5 original exports + byte-for-byte v1 body preservation
  const origExports = Object.keys(origLT).sort();
  for (const ex of origExports) assert.ok(Object.keys(patchLT).includes(ex), `Missing export ${ex}`);
  const oLines = (await fs.readFile(path.join(V34_ORIG, 'liveTape.js'), 'utf8')).split('\n');
  const pLines = (await fs.readFile(path.join(V34_PATCH, 'liveTape.js'), 'utf8')).split('\n');
  for (let i = 0; i < 13; i++) assert.equal(pLines[i], oLines[i], `Head diff at line ${i + 1}`);
  assert.equal(pLines[14], oLines[13], 'microstructure import line');
  for (let i = 14; i < 48; i++) assert.equal(pLines[i + 2], oLines[i], `Head2 diff at line ${i + 1}`);
  const bodyAnchorOrig = oLines.indexOf('  const lastAt = lastRecordedBySource.get(source) || 0;');
  const bodyAnchorPatch = pLines.indexOf('  const lastAt = lastRecordedBySource.get(source) || 0;');
  assert.ok(bodyAnchorOrig > 0 && bodyAnchorPatch > bodyAnchorOrig);
  for (let i = bodyAnchorOrig; i < oLines.length; i++) {
    assert.equal(pLines[i + (bodyAnchorPatch - bodyAnchorOrig)], oLines[i], `Body diff at orig line ${i + 1}`);
  }
  assert.ok(patchLT.DEFAULT_LIVE_TAPE_V22_DIR !== origLT.DEFAULT_LIVE_TAPE_DIR);
  console.log(`  PASS  T2: All ${origExports.length}/${origExports.length} original exports + v1 body byte-for-byte preserved; distinct sibling default dir`);

  const sB = synth20('E2EUSDT', 'BINANCE', 15, true);
  const evB = evaluateToken(sB);
  evB.strongLong = { trend5L: { enter: true, score: 80 }, v3Combo: { enter: false, score: 40 } };
  evB.squeezeSurge15m = { enter: false, score: 20, tier75: false, fundNegUw20: false };
  evB.meanReversionV3 = { stage: 'IDLE', reason: 'NONE' };

  // T3: Default OFF v1 JSON structural equivalence & zero v2.2 writes
  const tOff1 = path.join(tmpRoot, 't3_o');
  const tOff2 = path.join(tmpRoot, 't3_p');
  await origLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: tOff1, nowMs: 1_798_542_000_000, bypassDedupe: true });
  await patchLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: tOff2, nowMs: 1_798_542_000_000, bypassDedupe: true });
  assert.deepEqual(await patchLT.readLiveTapeDay('2026-12-29', tOff2), await origLT.readLiveTapeDay('2026-12-29', tOff1));
  assert.equal((await fs.readdir(sibDir)).length, 0);
  console.log('  PASS  T3: Default OFF v1 JSON-identical to orig; 0 sibling v2.2 files created');

  // T4: Sibling dir isolation — v2.2 writes ONLY to sibDir, v1 listLiveTapeDays unaffected
  await patchLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: v1Dir, nowMs: 1_798_542_000_000, bypassDedupe: true });
  process.env.LIVE_TAPE_VERSION = 'v2_2';
  const rSib = await patchLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], evaluatedAtMs: 1_798_542_060_000, observedWallMs: 1_798_542_060_100 });
  assert.equal(rSib.dir, sibDir);
  await patchLT.getDefaultV22Writer(sibDir).drain();
  const v1List = await patchLT.listLiveTapeDays(v1Dir);
  assert.equal(v1List.length, 1);
  assert.equal(v1List[0].date, '2026-12-29');
  assert.ok((await fs.readdir(v1Dir)).every((f) => !f.includes('v2_2')));
  assert.ok((await fs.readdir(sibDir)).some((f) => f.endsWith('.v2_2.jsonl.gz')));
  console.log('  PASS  T4: Sibling archive isolates v2.2 cleanly; v1 dir and listLiveTapeDays() untouched');

  // T5: enableMl false & true parity
  for (const enableMl of [false, true]) {
    const mk = () => ({ startedAt: '2026-12-29T10:00:00.000Z', openTrades: [], closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [] });
    const so = mk(), sp = mk(), evts = [];
    const dm = new Map([['E2EUSDT', 'aabbccdd11223344']]);
    const telMap = new Map([['E2EUSDT', { bars1m: [[1_798_542_000_000, 106, 106.5, 105.5, 106.2]], frBps: -2, dOi4Pct: 1, priceSource: 'binance_1m' }]]);
    assert.deepEqual(
      procPatched(sp, [evB], { nowMs: 1_798_542_000_000, enableMl, liveTelemetryBySym: telMap, decisionIdBySym: dm, onPaperEvent: (e) => evts.push(e) }),
      procOrig(so, [evB], { nowMs: 1_798_542_000_000, enableMl, liveTelemetryBySym: telMap }),
    );
    const tp2Px = evB.tradePlan.tp2 + 1;
    const telExit = new Map([['E2EUSDT', { bars1m: [[1_798_542_060_000, 106.2, tp2Px, 106.0, tp2Px]], frBps: -2, dOi4Pct: 1, priceSource: 'binance_1m' }]]);
    assert.deepEqual(
      procPatched(sp, [{ symbol: 'E2EUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_120_000, enableMl, liveTelemetryBySym: telExit, decisionIdBySym: dm, onPaperEvent: (e) => evts.push(e) }),
      procOrig(so, [{ symbol: 'E2EUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_120_000, enableMl, liveTelemetryBySym: telExit }),
    );
    const strip = (st) => ({ ...st, openTrades: st.openTrades.map(({ decisionId, ...r }) => r), closedTrades: st.closedTrades.map(({ decisionId, ...r }) => r) });
    assert.deepEqual(strip(sp), strip(so));
    assert.equal(evts[0].kind, 'ENTRY'); assert.equal(evts[1].kind, 'EXIT');
    assert.equal(evts[0].decisionId, evts[1].decisionId);
  }
  console.log('  PASS  T5: Wallet A ledger & decisions identical ON vs OFF under enableMl:false AND enableMl:true');

  // T6: Actual MEXC contract kline adapter fixture (contract symbol conversion, closed-bar filter, bad row skipped)
  const nowM = Date.UTC(2026, 11, 29, 12, 0, 20);
  const tOpen1 = Date.UTC(2026, 11, 29, 11, 58, 0) / 1000;
  const tOpen2 = Date.UTC(2026, 11, 29, 11, 59, 0) / 1000;
  const tUnclosed = Date.UTC(2026, 11, 29, 12, 0, 0) / 1000;
  let mexcUrl = '';
  const mexcOut = await patchLT.fetchSameVenueOpenTelemetryReadOnly(
    [{ id: 'm1', decisionId: 'd_m1', symbol: 'MAGMAUSDT', exchange: 'MEXC' }],
    {
      nowMs: nowM,
      fetchImpl: async (url) => {
        mexcUrl = String(url);
        return {
          ok: true, status: 200, headers: makeHeaders({}),
          json: async () => ({
            success: true, code: 0,
            data: {
              time: [tOpen2, tOpen1, tUnclosed, tOpen1 - 60],
              open: [0.61, 0.60, 0.62, null],
              high: [0.63, 0.615, 0.64, 0.60],
              low: [0.605, 0.595, 0.61, 0.59],
              close: [0.62, 0.61, 0.63, 0.60],
              vol: [1500, 1200, 800, 100],
              amount: [930, 732, 504, 60],
            },
          }),
        };
      },
    }
  );
  assert.ok(mexcUrl.includes('/contract/kline/MAGMA_USDT?interval=Min1&start=') && mexcUrl.includes('&end='));
  assert.equal(mexcOut[0].status, 'OK_SAME_VENUE');
  assert.equal(mexcOut[0].telemetryVenue, 'MEXC');
  assert.equal(mexcOut[0].bars1m.length, 2, 'Unclosed bar + null row must be excluded');
  assert.equal(mexcOut[0].bars1m[0].bar1mOpenTs, tOpen1 * 1000); // sorted ascending!
  assert.equal(mexcOut[0].bars1m[1].close, 0.62);
  assert.equal(mexcOut[0].bars1m[1].volume, 1500);
  assert.equal(mexcOut[0].fundingProvenance, 'MEXC_NOT_FETCHED_IN_LIGHT_POLL');
  console.log('  PASS  T6: Actual MEXC kline fixture (MAGMA_USDT conversion, closed-only, null skipped, sorted OHLCV)');

  // T7: Gate/OKX explicit gaps (0 Binance proxy calls) + maxPerCycle CAP_TRUNCATED
  let proxyCalls = 0;
  const gapOut = await patchLT.fetchSameVenueOpenTelemetryReadOnly(
    [
      { id: 'g1', symbol: 'AXISUSDT', exchange: 'GATE' },
      { id: 'o1', symbol: 'SOLUSDT', exchange: 'OKX' },
      { id: 'c1', symbol: 'EXTRAUSDT', exchange: 'BINANCE' },
    ],
    { maxPerCycle: 2, nowMs: nowM, fetchImpl: async () => { proxyCalls++; throw new Error('MUST_NOT_FETCH'); } }
  );
  assert.equal(proxyCalls, 0);
  assert.equal(gapOut[0].telemetryVenue, null); assert.equal(gapOut[0].status, 'GATE_UNAVAILABLE_OR_UNWIRED');
  assert.equal(gapOut[1].telemetryVenue, null); assert.equal(gapOut[1].status, 'OKX_UNAVAILABLE_OR_UNWIRED');
  assert.equal(gapOut[2].status, 'CAP_TRUNCATED');
  console.log('  PASS  T7: GATE/OKX explicitly unmapped (0 proxy calls) + CAP_TRUNCATED emitted');

  // T8: Shared rate guard (Binance used weight >=1500, HTTP 429 Retry-After, passive http.js cooldown)
  const rg = { binanceUsedWeight1m: null, binanceWeightAtMs: 0, binanceBackoffUntilMs: 0, mexcBackoffUntilMs: 0, lastRateLimitReason: null };
  let rgCalls = 0;
  await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'b1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], {
    nowMs: nowM, rateGuard: rg,
    fetchImpl: async () => { rgCalls++; return { ok: true, status: 200, headers: makeHeaders({ 'x-mbx-used-weight-1m': '1650' }), json: async () => [] }; },
  });
  assert.equal(rgCalls, 2);
  const rgSkipped = await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'b1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], {
    nowMs: nowM + 5_000, rateGuard: rg,
    fetchImpl: async () => { rgCalls++; return { ok: true, json: async () => [] }; },
  });
  assert.equal(rgCalls, 2, 'Weight >=1500 must block subsequent Binance telemetry');
  assert.ok(rgSkipped[0].status.startsWith('SKIPPED_RATE_GUARD:'));
  // 429 Retry-After
  const rg429 = { binanceUsedWeight1m: null, binanceWeightAtMs: 0, binanceBackoffUntilMs: 0, mexcBackoffUntilMs: 0, lastRateLimitReason: null };
  await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'b1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], {
    nowMs: nowM, rateGuard: rg429,
    fetchImpl: async () => ({ ok: false, status: 429, headers: makeHeaders({ 'retry-after': '45' }), json: async () => ({}) }),
  });
  assert.ok(rg429.binanceBackoffUntilMs >= nowM + 40_000);
  // Passive read of shared exchanges/http.js cooldown (no mutation)
  httpMod.resetProviderHealth();
  httpMod.recordProviderError('binance', new Error('429'), { status: 429 });
  let cdCalls = 0;
  const cdOut = await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'b1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], {
    nowMs: Date.now(), fetchImpl: async () => { cdCalls++; return { ok: true, json: async () => [] }; },
  });
  assert.equal(cdCalls, 0);
  assert.equal(cdOut[0].status, 'SKIPPED_RATE_GUARD:SHARED_HTTP_COOLDOWN_BINANCE');
  httpMod.resetProviderHealth();
  console.log('  PASS  T8: Rate guard skips on weight>=1500, 429 Retry-After backoff, and shared http.js cooldown (read-only)');

  // T9: Multi-cycle slow / overlapping telemetry (single-flight, zero queue, hard timeout)
  const slowDir = path.join(tmpRoot, 't9_slow');
  await fs.mkdir(slowDir, { recursive: true });
  let concurrent = 0, maxConcurrent = 0, batches = 0;
  const ctrl = patchLT.createV22TelemetryController({
    hardDeadlineMs: 1200,
    fetchFn: async (trades) => {
      batches++; concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 250));
      concurrent--;
      return trades.map((t) => ({ tradeId: t.id, symbol: t.symbol, tradeVenue: t.exchange, telemetryVenue: t.exchange, status: 'OK_SAME_VENUE', bars1m: [] }));
    },
  });
  const t0 = Date.now();
  const d1 = ctrl.dispatch([{ id: 's1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { cycleId: 'agg:1', evaluatedAtMs: 1000, dir: slowDir });
  const d2 = ctrl.dispatch([{ id: 's1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { cycleId: 'agg:2', evaluatedAtMs: 2000, dir: slowDir });
  const d3 = ctrl.dispatch([{ id: 's1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { cycleId: 'agg:3', evaluatedAtMs: 3000, dir: slowDir });
  assert.ok(Date.now() - t0 < 80, 'dispatch must be non-blocking');
  assert.equal(d1.status, 'DISPATCHED_ASYNC');
  assert.equal(d2.status, 'SKIPPED_IN_FLIGHT');
  assert.equal(d3.status, 'SKIPPED_IN_FLIGHT');
  await ctrl.waitIdle();
  const d4 = ctrl.dispatch([{ id: 's1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { cycleId: 'agg:4', evaluatedAtMs: 4000, dir: slowDir });
  assert.equal(d4.status, 'DISPATCHED_ASYNC');
  assert.ok(d4.lastTelemetryWallMs > 0);
  await ctrl.waitIdle();
  // Hard timeout test (hung promise)
  const ctrlHang = patchLT.createV22TelemetryController({
    hardDeadlineMs: 80,
    fetchFn: () => new Promise(() => {}),
  });
  ctrlHang.dispatch([{ id: 'h1', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { cycleId: 'agg:hang', evaluatedAtMs: 5000, dir: slowDir });
  await ctrlHang.waitIdle();
  assert.equal(ctrlHang.getState().inFlight, false, 'Hard deadline must release inFlight');
  assert.equal(ctrlHang.getState().stats.timedOut, 1);
  await patchLT.getDefaultV22Writer(slowDir).drain();
  const slowSyncFile = (await fs.readdir(slowDir)).find((f) => f.endsWith('.v2_2_sync.jsonl.gz'));
  const slowEvts = await readGzLines(path.join(slowDir, slowSyncFile));
  assert.equal(maxConcurrent, 1);
  assert.equal(batches, 2);
  assert.ok(slowEvts.filter((e) => e.status === 'SKIPPED_IN_FLIGHT').length === 2);
  assert.ok(slowEvts.some((e) => e.type === 'OPEN_POS_TELEMETRY' && e.cycleId === 'agg:1'));
  assert.ok(slowEvts.some((e) => e.type === 'TELEMETRY_STATUS' && e.status === 'TIMED_OUT' && e.cycleId === 'agg:hang'));
  console.log('  PASS  T9: Single-flight non-blocking telemetry (maxConc=1, 2 SKIPPED_IN_FLIGHT, hard timeout released)');

  // T10: Independent syncOpenTradePrices SYNC_EXIT writes to SAME sibling v2.2 dir
  const storeFp = path.join(tmpRoot, 't10_paper.json');
  const decId = patchLT.makeDecisionId('agg:100', 'BINANCE', 'E2EUSDT');
  await recordLiveScan('agg', [evB], storeFp, {
    decisionIdBySym: new Map([['E2EUSDT', decId]]),
    monModelLoader: async () => null, breadthLoader: async () => ({ flPct: 10, brPct: 50 }), telemetryFetcher: async () => new Map(),
  });
  const st10 = JSON.parse(await fs.readFile(storeFp, 'utf8'));
  const tp2Hit = evB.tradePlan.tp2 + 1;
  await syncOpenTradePrices(st10, storeFp, {
    fetchImpl: async () => ({ ok: true, json: async () => [{ symbol: 'E2EUSDT', price: String(tp2Hit) }] }),
    monModelLoader: async () => null, breadthLoader: async () => ({ flPct: 10, brPct: 50 }),
    telemetryFetcher: async () => new Map([['E2EUSDT', { bars1m: [[Date.now(), 106.1, tp2Hit, 106.0, tp2Hit]], priceSource: 'binance_1m' }]]),
  });
  await patchLT.getDefaultV22Writer(sibDir).drain();
  const sibSyncFile = (await fs.readdir(sibDir)).find((f) => f.endsWith('.v2_2_sync.jsonl.gz'));
  assert.ok(sibSyncFile, 'SYNC_EXIT must land in sibling v2.2 dir');
  const sibSyncLines = await readGzLines(path.join(sibDir, sibSyncFile));
  assert.ok(sibSyncLines.some((e) => e.kind === 'SYNC_EXIT' && e.decisionId === decId));
  assert.ok((await fs.readdir(v1Dir)).every((f) => !f.includes('v2_2')));
  console.log('  PASS  T10: syncOpenTradePrices SYNC_EXIT routed to sibling v2.2 dir linked by decisionId (v1 clean)');

  // T11: Failure containment (ENOSPC + oversized record + fetch throw)
  const badDir = path.join(tmpRoot, 't11_bad');
  const wBad = patchLT.createV22TapeWriter({
    dir: badDir, maxQueueItems: 1, maxRecordBytes: 400, mkdirFn: async () => {},
    appendFn: async (fp) => { if (!fp.endsWith('gaps.jsonl')) { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } },
  });
  const rDrop = wBad.enqueue({ source: 'agg', snapshots: [sB], evaluated: [evB], evaluatedAtMs: 1, observedWallMs: 1 });
  assert.equal(rDrop.reason, 'OVERSIZED_RECORD_DROPPED');
  const wDisk = patchLT.createV22TapeWriter({
    dir: badDir, maxQueueItems: 1, mkdirFn: async () => {},
    appendFn: async (fp) => { if (!fp.endsWith('gaps.jsonl')) { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } },
  });
  wDisk.enqueue({ source: 'agg', snapshots: [sB], evaluated: [evB], evaluatedAtMs: 2, observedWallMs: 2 });
  await wDisk.drain();
  assert.equal(wBad.getCaptureIntegrity().complete, false);
  assert.equal(wDisk.getCaptureIntegrity().complete, false);
  const badFetch = await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'x', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { fetchImpl: async () => { throw new Error('NET_DOWN'); }, nowMs: nowM });
  assert.ok(badFetch[0].status.startsWith('ERR_'));
  console.log('  PASS  T11: Oversized drop, ENOSPC, and fetch throw contained; captureIntegrity.complete === false');

  // T12: ACTUAL patched/scanner.js runScan() ON/OFF + rapid 2-cycle slow fetch in sibling dirs!
  const s12v1 = path.join(tmpRoot, 't12_v1');
  const s12v22 = path.join(tmpRoot, 't12_v22');
  await fs.mkdir(s12v1, { recursive: true });
  await fs.mkdir(s12v22, { recursive: true });
  process.env.LIVE_TAPE_DIR = s12v1; // note DEFAULT_LIVE_TAPE_DIR was captured at import, so verify s12v22 via LIVE_TAPE_V22_DIR (dynamic!)
  process.env.LIVE_TAPE_V22_DIR = s12v22;
  patchLT.resetV22TelemetryForTests();
  const seedStore = JSON.stringify({
    startedAt: '2026-12-29T10:00:00.000Z',
    openTrades: [
      { id: 'OPENBIN-1', decisionId: 'dec_open_bin', symbol: 'OPENBINUSDT', exchange: 'BINANCE', state: 'STRONG_LONG', direction: 'LONG', entryPrice: 10, stopLoss: 9, initialStopLoss: 9, tp1: 11, tp2: 12, entryTime: new Date(Date.now() - 600_000).toISOString() },
      { id: 'OPENGATE-1', decisionId: 'dec_open_gate', symbol: 'OPENGATEUSDT', exchange: 'GATE', state: 'STRONG_LONG', direction: 'LONG', entryPrice: 20, stopLoss: 18, initialStopLoss: 18, tp1: 22, tp2: 24, entryTime: new Date(Date.now() - 600_000).toISOString() },
    ],
    closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [],
  });
  await fs.writeFile(path.join(sbPatch.data, 'paper_trades.json'), seedStore);

  let phaseUrls = [], slowConc = 0, slowMaxConc = 0, slowKlinesCalls = 0;
  const closedOpen = Math.floor((Date.now() - 120_000) / 60_000) * 60_000;
  globalThis.fetch = async (url) => {
    const u = String(url);
    phaseUrls.push(u);
    if (u.includes('interval=1m&limit=5')) {
      slowKlinesCalls++; slowConc++; slowMaxConc = Math.max(slowMaxConc, slowConc);
      await new Promise((r) => setTimeout(r, 350));
      slowConc--;
      return { ok: true, status: 200, headers: makeHeaders({ 'x-mbx-used-weight-1m': '120' }), json: async () => [[closedOpen, '10.1', '10.5', '9.9', '10.3', '555']] };
    }
    if (u.includes('premiumIndex?symbol=') && (u.includes('OPENBINUSDT') || u.includes('T12BINUSDT'))) {
      return { ok: true, status: 200, headers: makeHeaders({ 'x-mbx-used-weight-1m': '121' }), json: async () => ({ lastFundingRate: '-0.00015' }) };
    }
    if (u.includes('fapi.binance.com/')) return { ok: true, status: 200, headers: makeHeaders({}), json: async () => [] };
    throw new Error(`UNEXPECTED_URL: ${u}`);
  };

  // OFF phase
  delete process.env.LIVE_TAPE_VERSION;
  phaseUrls = [];
  await runScan({ source: 'agg', limit: 18, force: true });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(phaseUrls.filter((u) => u.includes('interval=1m&limit=5')).length, 0);
  assert.equal((await fs.readdir(s12v22)).length, 0);

  // ON phase: 2 rapid overlapping runScan({ force: true }) cycles while telemetry sleeps 350ms!
  await fs.writeFile(path.join(sbPatch.data, 'paper_trades.json'), seedStore);
  process.env.LIVE_TAPE_VERSION = 'v2_2';
  phaseUrls = [];
  const wallStart = Date.now();
  await runScan({ source: 'agg', limit: 18, force: true });
  await new Promise((r) => setTimeout(r, 60));
  await runScan({ source: 'agg', limit: 18, force: true });
  await new Promise((r) => setTimeout(r, 100));
  const beforeSlowEndMs = Date.now() - wallStart;
  await patchLT.waitV22TelemetryIdle();
  await patchLT.getDefaultV22Writer(s12v22).drain();

  const s12Files = await fs.readdir(s12v22);
  const s12SnapFile = s12Files.find((f) => f.endsWith('.v2_2.jsonl.gz'));
  const s12SyncFile = s12Files.find((f) => f.endsWith('.v2_2_sync.jsonl.gz'));
  assert.ok(s12SnapFile && s12SyncFile, `Missing v2.2 files in sibling dir: ${s12Files}`);
  const s12Snaps = await readGzLines(path.join(s12v22, s12SnapFile));
  const s12Syncs = await readGzLines(path.join(s12v22, s12SyncFile));
  assert.equal(s12Snaps.length, 2, 'Both rapid cycles must capture snapshots without blocking');
  assert.notEqual(s12Snaps[0].cycleId, s12Snaps[1].cycleId, 'cycleIds must stay distinct');
  assert.equal(s12Snaps[0].telemetryMeta.status, 'DISPATCHED_ASYNC');
  assert.equal(s12Snaps[1].telemetryMeta.status, 'SKIPPED_IN_FLIGHT');
  assert.ok(s12Snaps[0].entries[0].decisionId === s12Snaps[0].entries[0].liveEval.decisionId);
  const storeAfter = JSON.parse(await fs.readFile(path.join(sbPatch.data, 'paper_trades.json'), 'utf8'));
  for (const e of s12Snaps[0].entries) {
    const tr = storeAfter.openTrades.find((x) => x.symbol === e.snapshot.symbol);
    assert.equal(tr.decisionId, e.decisionId, `decisionId mismatch in store for ${e.snapshot.symbol}`);
  }
  assert.equal(slowMaxConc, 1, 'Overlapping scanner cycles must NEVER run concurrent extra telemetry');
  assert.ok(s12Syncs.some((e) => e.type === 'TELEMETRY_STATUS' && e.status === 'SKIPPED_IN_FLIGHT'));
  const telDone = s12Syncs.find((e) => e.type === 'OPEN_POS_TELEMETRY' && e.cycleId === s12Snaps[0].cycleId);
  assert.ok(telDone, 'Completed telemetry must link back to cycle 1 cycleId');
  assert.ok(telDone.openPosTelemetry.every((x) => x.tradeVenue === 'BINANCE' ? (x.status === 'OK_SAME_VENUE' && x.bars1m[0].open === 10.1) : (x.telemetryVenue === null && x.status === 'GATE_UNAVAILABLE_OR_UNWIRED')));
  assert.ok((await fs.readdir(v1Dir)).every((f) => !f.includes('v2_2')));
  assert.ok(slowKlinesCalls === 2, `Expected 2 Binance open trades x 1 batch (0 Gate, 0 overlap), got ${slowKlinesCalls}`);
  console.log(`  PASS  T12: Actual patched/scanner.js runScan() ON/OFF + 2 rapid slow-fetch cycles (both captured in ${beforeSlowEndMs}ms, maxConc=1, distinct cycleId/decisionId, sibling dir clean, Gate unmapped)`);
} finally {
  globalThis.fetch = origFetch;
  delete process.env.LIVE_TAPE_VERSION;
  delete process.env.LIVE_TAPE_DIR;
  delete process.env.LIVE_TAPE_V22_DIR;
  await fs.rm(tmpRoot, { recursive: true, force: true });
}

console.log('\nALL 12/12 v3_4 PRODUCTION-READINESS TESTS PASSED! (TEMP SANDBOX REMOVED)');
