import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, STATES } from './src/config.js';
import { runScan } from './src/engine/scanner.js';
import { evaluateToken } from './src/engine/stateMachine.js';
import { computeMeanReversionScore } from './src/engine/meanReversion.js';
import { fetchAndBacktest } from './src/backtest/runner.js';
import { getPaperScorecard } from './src/backtest/paperLogger.js';
import { getWalletALabScorecard } from './src/backtest/shadowWalletALab.js';
import { getCarryApexScorecard } from './src/backtest/shadowCarryApex.js';
import { refreshShadowCore25, tickCore25Fast1m, getCore25Scorecard } from './src/backtest/shadowCore25.js';
import { refreshShadowVanillaMl, getVanillaMlScorecard } from './src/backtest/shadowVanillaMl.js';
import { getLongLab3043Scorecard } from './src/backtest/shadowLongLab3043.js';
import { getDnBasisCarryScorecard } from './src/backtest/shadowDnBasisCarry.js';
import { getSlSsExecLabScorecard } from './src/backtest/shadowSlSsExecLab.js';
import { getWalletAM15LabScorecard, syncM15LabOpenPrices } from './src/backtest/shadowWalletAM15Lab.js';
import { refreshShadowBeast, getBeastScorecard } from './src/backtest/shadowBeast.js';
import { getWalletBScorecard } from './src/backtest/shadowWalletB.js';
import { getWalletCScorecard, getWalletCCoreScorecard } from './src/backtest/shadowWalletC.js';
import { getWalletC1mScorecard } from './src/backtest/shadowWalletC1m.js';
import { getWalletDScorecard } from './src/backtest/shadowWalletD.js';
import { getWalletD1mScorecard } from './src/backtest/shadowWalletD1m.js';
import { getWalletEScorecard, getWalletECoreScorecard } from './src/backtest/shadowWalletE.js';
import { getWalletE1mScorecard } from './src/backtest/shadowWalletE1m.js';
import { getWalletEManualScorecard, setWalletEManualAutoTrade, openWalletEManualTrade, closeWalletEManualTrade } from './src/backtest/shadowWalletEManual.js';
import { getManualWalletScorecard, openManualWalletTrade, closeManualWalletTrade } from './src/backtest/manualWalletM.js';
import { getWalletSqueezeScorecard } from './src/backtest/shadowWalletSqueeze.js';
import { getWalletSqueeze2Scorecard } from './src/backtest/shadowWalletSqueeze2.js';
import { getWalletKScorecard } from './src/backtest/shadowWalletK.js';
import { getWalletCascadeScorecard } from './src/backtest/shadowWalletCascade.js';
import { getWalletTrendScorecard, refreshShadowWalletTrend } from './src/backtest/shadowWalletTrend.js';
import { getWalletResMomScorecard, refreshShadowWalletResMom } from './src/backtest/shadowWalletResMom.js';
import { getWalletP1Scorecard, refreshShadowWalletP1, tickShadowLimitOrdersFast } from './src/backtest/shadowWalletPerpCvd.js';
import { getWalletU1Scorecard, refreshShadowWalletU1 } from './src/backtest/shadowWalletU1.js';
import { DEFAULT_LIVE_TAPE_DIR } from './src/engine/liveTape.js';
import { getIndicatorMonitorSnapshot } from './src/engine/indicatorMonitor.js';
import { harvestMlDataset, getMlDatasetSnapshot } from './src/engine/mlDatasetLogger.js';
import { runDailyAudit, getLatestDailyAudit } from './src/engine/dailyAudit.js';
import { buildPreTradeReconciliation, buildExecutionTickets } from './src/engine/preTradeReconcile.js';
import { buildRiskSnapshot } from './src/engine/riskEngine.js';
import { runSmartOrderRouterBenchmark, fetchVerifiedContractScales } from './src/engine/smartOrderRouter.js';
import {
  loadManualShortWatchlist,
  serializeWatchlist,
  addManualShortWatch,
  removeManualShortWatch,
  restoreDismissedShortWatches
} from './src/engine/manualShortWatchlist.js';
import { lookupSingleToken } from './src/exchanges/singleLookup.js';
import { fetchChartKlines } from './src/exchanges/chartKlines.js';
import { getProviderHealth, probeAllProviders, LIVE_FALLBACK_CHAIN } from './src/exchanges/index.js';
import {
  startV6bLiveLoop, getV6bLiveController, getV6bScorecard, getV6bALabPayload, reloadV6bModelNow,
  startV7SniperLiveLoop, getV7SniperController, getV7SniperScorecard, getV7SniperALabPayload, reloadV7SniperModelNow
} from './src/engine/v6bLiveLoop.js';
import {
  startInv8hLiveLoop, getInv8hController, getInv8hScorecard, getInv8hALabPayload
} from './src/engine/inv8hShadowLoop.js';
import {
  startV10bShadowLoop, getV10bController, getV10bScorecard, getV10bALabPayload
} from './src/engine/v10bShadowLoop.js';
import { buildSystemDiagnostics } from './src/engine/diagnosticsEngine.js';
import { buildDailyShadowDigest, formatDailyShadowDigestText } from './scripts/daily_shadow_digest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

async function listLiveTapeFiles() {
  return fs.readdir(DEFAULT_LIVE_TAPE_DIR).then((names) =>
    Promise.all(names.filter((n) => n.endsWith('.jsonl.gz')).sort().slice(-7).map(async (n) => {
      const st = await fs.stat(path.join(DEFAULT_LIVE_TAPE_DIR, n));
      return { file: n, sizeMb: Number((st.size / (1024 * 1024)).toFixed(2)), updatedAt: st.mtime.toISOString() };
    }))
  ).catch(() => []);
}

let lastSorReport = null;

async function runAuditAndHarvest() {
  const mlSnap = await harvestMlDataset();
  const mlView = await getMlDatasetSnapshot().catch(() => null);
  const [p1, u1, c1, t1, tapeFiles] = await Promise.all([
    getWalletP1Scorecard().catch(() => null),
    getWalletU1Scorecard().catch(() => null),
    getWalletCascadeScorecard().catch(() => null),
    getWalletTrendScorecard().catch(() => null),
    listLiveTapeFiles()
  ]);
  const legs = p1?.sleeves?.P1_CLV_7T_V2?.openLegs || p1?.openLegs || [];
  const sor = legs.length ? await runSmartOrderRouterBenchmark(legs, { maxSymbols: 18 }).catch(() => null) : null;
  if (sor) lastSorReport = sor;
  const audit = await runDailyAudit({ p1, u1, c1, t1, mlSnap, tapeFiles, sor, execUniqueStats: mlView?.execUniqueStats || null });
  return { audit, mlSnap, sor };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // --- API Routes ---
    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        status: 'ok',
        port: CONFIG.port,
        defaultSource: CONFIG.defaultSource,
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/rules') {
      return sendJson(res, 200, {
        weights: CONFIG.weights,
        thresholds: CONFIG.thresholds,
        states: STATES
      });
    }

    if (pathname === '/api/sources') {
      const probe = url.searchParams.get('probe') === '1';
      const providers = probe ? await probeAllProviders() : getProviderHealth();
      return sendJson(res, 200, {
        defaultSource: CONFIG.defaultSource,
        fallbackChain: LIVE_FALLBACK_CHAIN,
        liveCount: providers.filter((p) => p.status === 'ok').length,
        providers,
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/scan') {
      const source = url.searchParams.get('source') || CONFIG.defaultSource;
      const limit = Number(url.searchParams.get('limit') || CONFIG.scanLimit);
      const force = url.searchParams.get('force') === '1';
      const data = await runScan({ source, limit, force });
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/paper') {
      const scorecard = await getPaperScorecard();
      return sendJson(res, 200, scorecard);
    }

    if (pathname === '/api/paper/a_lab') {
      const [scorecardALab, carryApex, core25, vanillaMl, beast, longLab3043, dnBasisCarry, slSsExecLab, m15VetoLab] = await Promise.all([
        getWalletALabScorecard(),
        getCarryApexScorecard().catch(() => null),
        getCore25Scorecard().catch(() => null),
        getVanillaMlScorecard().catch(() => null),
        getBeastScorecard().catch(() => null),
        getLongLab3043Scorecard().catch(() => null),
        getDnBasisCarryScorecard().catch(() => null),
        getSlSsExecLabScorecard().catch(() => null),
        getWalletAM15LabScorecard().catch(() => null),
      ]);
      const v6bPayload = getV6bALabPayload();
      const v7Payload = getV7SniperALabPayload();
      const inv8hPayload = getInv8hALabPayload();
      const v10bPayload = getV10bALabPayload();
      const v6bLab = {
        ...v6bPayload,
        books: { ...(v6bPayload?.books || {}), ...(v7Payload?.books || {}), ...(inv8hPayload?.books || {}), ...(v10bPayload?.books || {}) }
      };
      return sendJson(res, 200, { ...scorecardALab, carryApex, core25, vanillaMl, beast, longLab3043, dnBasisCarry, slSsExecLab, v6bLab, m15VetoLab });
    }

    if (pathname === '/api/paper/m15_veto_lab') {
      const m15VetoLab = await getWalletAM15LabScorecard();
      return sendJson(res, 200, m15VetoLab);
    }

    if (pathname === '/api/paper/v6b') {
      const reloadResult = url.searchParams.get('reload') === '1' ? reloadV6bModelNow() : null;
      const v6b = getV6bScorecard();
      return sendJson(res, 200, reloadResult ? { ...v6b, reloadResult } : v6b);
    }

    if (pathname === '/api/paper/v7') {
      const reloadResult = url.searchParams.get('reload') === '1' ? reloadV7SniperModelNow() : null;
      const v7 = getV7SniperScorecard();
      return sendJson(res, 200, reloadResult ? { ...v7, reloadResult } : v7);
    }

    if (pathname === '/api/paper/inv8h') {
      const inv8h = getInv8hScorecard();
      return sendJson(res, 200, inv8h);
    }

    if (pathname === '/api/paper/v10b' || pathname === '/api/paper/v10c') {
      const v10c = getV10bScorecard();
      return sendJson(res, 200, v10c);
    }

    if (pathname === '/api/paper/digest') {
      const digest = buildDailyShadowDigest({
        v6bController: getV6bLiveController(),
        v7Controller: getV7SniperController(),
        inv8hController: getInv8hController(),
        dataDir: path.join(__dirname, 'data'),
        rootDir: __dirname
      });
      if (url.searchParams.get('format') === 'text') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(formatDailyShadowDigestText(digest));
      }
      return sendJson(res, 200, digest);
    }

    if (pathname === '/api/diagnostics') {
      const diag = buildSystemDiagnostics({
        v6bController: getV6bLiveController(),
        v7Controller: getV7SniperController(),
        inv8hController: getInv8hController(),
        dataDir: path.join(__dirname, 'data')
      });
      return sendJson(res, 200, diag);
    }

    if (pathname === '/api/paper/long_lab_3043') {
      const longLab3043 = await getLongLab3043Scorecard();
      return sendJson(res, 200, longLab3043);
    }

    if (pathname === '/api/paper/dn_basis_carry') {
      const dnBasisCarry = await getDnBasisCarryScorecard();
      return sendJson(res, 200, dnBasisCarry);
    }

    if (pathname === '/api/paper/sl_ss_exec_lab') {
      const slSsExecLab = await getSlSsExecLabScorecard();
      return sendJson(res, 200, slSsExecLab);
    }

    if (pathname === '/api/paper/beast') {
      const beast = await getBeastScorecard();
      return sendJson(res, 200, beast);
    }

    if (pathname === '/api/context/weather') {
      const beast = await getBeastScorecard().catch(() => null);
      return sendJson(res, 200, {
        weather: beast?.weather || null,
        tenYearHalfSizeActive: Boolean(beast?.tenYearHalfSizeActive),
        dataQualitySummary: beast?.dataQualitySummary || null,
        decisionLog: beast?.decisionLog || [],
        lastRefreshAt: beast?.lastRefreshAt || null
      });
    }

    if (pathname === '/api/paper/carry_apex') {
      const carryApex = await getCarryApexScorecard();
      return sendJson(res, 200, carryApex);
    }

    if (pathname === '/api/paper/core25') {
      const core25 = await getCore25Scorecard();
      return sendJson(res, 200, core25);
    }

    if (pathname === '/api/paper/vanilla_ml') {
      const vanillaMl = await getVanillaMlScorecard();
      return sendJson(res, 200, vanillaMl);
    }

    if (pathname === '/api/paper/b') {
      const scorecardB = await getWalletBScorecard();
      return sendJson(res, 200, scorecardB);
    }

    if (pathname === '/api/paper/c') {
      const scorecardC = await getWalletCScorecard();
      return sendJson(res, 200, scorecardC);
    }

    if (pathname === '/api/paper/c1m') {
      const scorecardC1m = await getWalletC1mScorecard();
      return sendJson(res, 200, scorecardC1m);
    }

    if (pathname === '/api/paper/c_core') {
      const scorecardCCore = await getWalletCCoreScorecard();
      return sendJson(res, 200, scorecardCCore);
    }

    if (pathname === '/api/paper/d') {
      const scorecardD = await getWalletDScorecard();
      return sendJson(res, 200, scorecardD);
    }

    if (pathname === '/api/paper/d1m') {
      const scorecardD1m = await getWalletD1mScorecard();
      return sendJson(res, 200, scorecardD1m);
    }

    if (pathname === '/api/paper/e') {
      const scorecardE = await getWalletEScorecard();
      return sendJson(res, 200, scorecardE);
    }

    if (pathname === '/api/paper/e1m') {
      const scorecardE1m = await getWalletE1mScorecard();
      return sendJson(res, 200, scorecardE1m);
    }

    if (pathname === '/api/paper/e_core') {
      const scorecardECore = await getWalletECoreScorecard();
      return sendJson(res, 200, scorecardECore);
    }

    if (pathname === '/api/paper/squeeze') {
      const scorecardSqz = await getWalletSqueezeScorecard();
      return sendJson(res, 200, scorecardSqz);
    }

    if (pathname === '/api/paper/squeeze2') {
      const scorecardSqz2 = await getWalletSqueeze2Scorecard();
      return sendJson(res, 200, scorecardSqz2);
    }

    if (pathname === '/api/paper/k') {
      const scorecardK = await getWalletKScorecard();
      return sendJson(res, 200, scorecardK);
    }

    if (pathname === '/api/paper/cascade') {
      const scorecardC1 = await getWalletCascadeScorecard();
      return sendJson(res, 200, scorecardC1);
    }

    if (pathname === '/api/paper/trend') {
      if (url.searchParams.get('refresh') === '1') {
        await refreshShadowWalletTrend({ force: true, source: url.searchParams.get('source') || 'auto' });
      }
      const scorecardT1 = await getWalletTrendScorecard();
      return sendJson(res, 200, scorecardT1);
    }

    if (pathname === '/api/paper/resmom') {
      if (url.searchParams.get('refresh') === '1') {
        await refreshShadowWalletResMom({ force: true, source: url.searchParams.get('source') || 'auto' });
      }
      const scorecardR1 = await getWalletResMomScorecard();
      return sendJson(res, 200, scorecardR1);
    }

    if (pathname === '/api/paper/perpcvd') {
      if (url.searchParams.get('refresh') === '1') {
        await refreshShadowWalletP1({ force: true });
      }
      const scorecardP1 = await getWalletP1Scorecard();
      return sendJson(res, 200, scorecardP1);
    }

    if (pathname === '/api/paper/u1') {
      if (url.searchParams.get('refresh') === '1') {
        await refreshShadowWalletU1();
      }
      const scorecardU1 = await getWalletU1Scorecard();
      return sendJson(res, 200, scorecardU1);
    }

    if (pathname === '/api/paper/health') {
      const [p1, u1, c1, t1, r1, tapeFiles] = await Promise.all([
        getWalletP1Scorecard().catch(() => null),
        getWalletU1Scorecard().catch(() => null),
        getWalletCascadeScorecard().catch(() => null),
        getWalletTrendScorecard().catch(() => null),
        getWalletResMomScorecard().catch(() => null),
        listLiveTapeFiles()
      ]);
      return sendJson(res, 200, {
        ts: new Date().toISOString(),
        wallets: {
          P1: p1 ? { equity: p1.equity, roiPct: p1.roiPct, openCount: p1.openCount, lastRefreshAt: p1.lastRefreshAt, lastError: p1.lastError, fundingClocks: p1.lastCoverage?.fundingClocks ?? 0, perpDislocSkipped: p1.lastCoverage?.perpDislocSkipped ?? 0 } : null,
          U1: u1 ? { equity: u1.equity, roiPct: u1.roiPct, weights: u1.weights, health: u1.health, lastUpdateAt: u1.lastUpdateAt } : null,
          C3: c1?.books?.C3 ? { equity: c1.books.C3.equity, activeEpisode: Boolean(c1.books.C3.activeEpisode) } : null,
          T1: t1 ? { equity: t1.equity, exposurePct: t1.exposurePct, lastRefreshAt: t1.lastRefreshAt ?? null } : null,
          R1: r1 ? { equity: r1.equity, openCount: r1.openCount, lastRefreshAt: r1.lastRefreshAt ?? null } : null
        },
        execTelemetry: p1?.execTelemetry ? { ...p1.execTelemetry, bySymbol: undefined } : null,
        dislocations: p1?.dislocations || [],
        limitShadow: p1?.limitShadow || null,
        limitRepegShadow: p1?.limitRepegShadow || null,
        limitSorRepegShadow: p1?.limitSorRepegShadow || null,
        limitPassive5Shadow: p1?.limitPassive5Shadow || null,
        limitQueueShadow: p1?.limitQueueShadow || null,
        limitQueueExMexcShadow: p1?.limitQueueExMexcShadow || null,
        limitQueue10kShadow: p1?.limitQueue10kShadow || null,
        liveTape: tapeFiles
      });
    }

    if (pathname === '/api/paper/audit') {
      if (url.searchParams.get('run') === '1') {
        const { audit } = await runAuditAndHarvest();
        return sendJson(res, 200, audit);
      }
      const existing = await getLatestDailyAudit();
      if (existing) return sendJson(res, 200, existing);
      const { audit } = await runAuditAndHarvest();
      return sendJson(res, 200, audit);
    }

    if (pathname === '/api/ml/dataset') {
      const snap = await getMlDatasetSnapshot();
      return sendJson(res, 200, snap);
    }

    if (pathname === '/api/paper/reconcile') {
      const body = req.method === 'POST' ? await readJsonBody(req).catch(() => ({})) : {};
      const [p1, u1, c1, t1] = await Promise.all([
        getWalletP1Scorecard().catch(() => null),
        getWalletU1Scorecard().catch(() => null),
        getWalletCascadeScorecard().catch(() => null),
        getWalletTrendScorecard().catch(() => null)
      ]);
      const bookId = body.bookId || url.searchParams.get('book') || 'U1_SUPER_X2';
      const accountEquityUsd = Number(body.accountEquityUsd || url.searchParams.get('equity') || 10_000);
      const sorBySym = new Map();
      for (const r of lastSorReport?.routes || []) if (r?.ok && r.symbol) sorBySym.set(r.symbol, r);
      const report = buildPreTradeReconciliation({
        p1, u1, c1, t1,
        sorBySym: sorBySym.size ? sorBySym : null,
        livePositions: body.livePositions || {},
        accountEquityUsd,
        bookId
      });
      return sendJson(res, 200, report);
    }

    if (pathname === '/api/execution/tickets') {
      const body = req.method === 'POST' ? await readJsonBody(req).catch(() => ({})) : {};
      const [p1, u1, c1, t1, scales] = await Promise.all([
        getWalletP1Scorecard().catch(() => null),
        getWalletU1Scorecard().catch(() => null),
        getWalletCascadeScorecard().catch(() => null),
        getWalletTrendScorecard().catch(() => null),
        fetchVerifiedContractScales().catch(() => null)
      ]);
      const bookId = body.bookId || url.searchParams.get('book') || 'U1_SUPER_X6_15';
      const accountEquityUsd = Number(body.accountEquityUsd || url.searchParams.get('equity') || 10_000);
      const sorBySym = new Map();
      for (const r of lastSorReport?.routes || []) if (r?.ok && r.symbol) sorBySym.set(r.symbol, r);
      const recon = buildPreTradeReconciliation({
        p1, u1, c1, t1,
        sorBySym: sorBySym.size ? sorBySym : null,
        livePositions: body.livePositions || {},
        accountEquityUsd,
        bookId
      });
      const tickets = buildExecutionTickets({ recon, p1, scales });
      return sendJson(res, 200, tickets);
    }

    if (pathname === '/api/risk') {
      const [p1, u1, c1, t1, wA, wB, wC, wCCore, wD, wE, wECore] = await Promise.all([
        getWalletP1Scorecard().catch(() => null),
        getWalletU1Scorecard().catch(() => null),
        getWalletCascadeScorecard().catch(() => null),
        getWalletTrendScorecard().catch(() => null),
        getPaperScorecard().catch(() => null),
        getWalletBScorecard().catch(() => null),
        getWalletCScorecard().catch(() => null),
        getWalletCCoreScorecard().catch(() => null),
        getWalletDScorecard().catch(() => null),
        getWalletEScorecard().catch(() => null),
        getWalletECoreScorecard().catch(() => null)
      ]);
      const bookId = url.searchParams.get('book') || 'U1_SUPER_X6_15';
      const snap = buildRiskSnapshot({
        u1, p1, c1, t1,
        walletsAE: { A: wA, B: wB, C: wC, 'C-Core': wCCore, D: wD, E: wE, 'E-Core': wECore },
        providerHealth: getProviderHealth(),
        bookId
      });
      return sendJson(res, 200, snap);
    }

    if (pathname === '/api/paper/sor') {
      if (url.searchParams.get('cached') === '1' && lastSorReport) {
        return sendJson(res, 200, lastSorReport);
      }
      const p1 = await getWalletP1Scorecard().catch(() => null);
      const legs = p1?.sleeves?.P1_CLV_7T_V2?.openLegs || p1?.openLegs || [];
      const maxSymbols = Math.min(25, Math.max(1, Number(url.searchParams.get('limit') || 18)));
      const excludeVenues = (url.searchParams.get('exclude') || '').split(',').map((s) => s.trim()).filter(Boolean);
      const report = await runSmartOrderRouterBenchmark(legs, { maxSymbols, excludeVenues });
      if (!excludeVenues.length) lastSorReport = report;
      return sendJson(res, 200, report);
    }

    if (pathname === '/api/monitor') {
      const monitorData = await getIndicatorMonitorSnapshot();
      return sendJson(res, 200, monitorData);
    }

    if (pathname === '/api/paper/e-manual' && req.method === 'GET') {
      const scorecardEM = await getWalletEManualScorecard();
      return sendJson(res, 200, scorecardEM);
    }

    if (pathname === '/api/paper/e-manual/toggle' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const scorecard = await setWalletEManualAutoTrade(Boolean(body.enabled));
        return sendJson(res, 200, { scorecard });
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to toggle auto-trade' });
      }
    }

    if (pathname === '/api/paper/e-manual/open' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await openWalletEManualTrade(body);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to open Wallet E manual trade' });
      }
    }

    if (pathname === '/api/paper/e-manual/close' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await closeWalletEManualTrade(body);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to close Wallet E manual trade' });
      }
    }

    if (pathname === '/api/paper/m' && req.method === 'GET') {
      const scorecardM = await getManualWalletScorecard();
      return sendJson(res, 200, scorecardM);
    }

    if (pathname === '/api/paper/m/open' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await openManualWalletTrade(body);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to open manual trade' });
      }
    }

    if (pathname === '/api/paper/m/close' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await closeManualWalletTrade(body);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to close manual trade' });
      }
    }

    if (pathname === '/api/watchlist/short') {
      if (req.method === 'GET') {
        const store = await loadManualShortWatchlist();
        return sendJson(res, 200, serializeWatchlist(store));
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          if (body?.action === 'restore') {
            return sendJson(res, 200, await restoreDismissedShortWatches({ symbol: body.symbol || '' }));
          }
          if (body?.action === 'dismiss') {
            return sendJson(res, 200, await removeManualShortWatch({ symbol: body.symbol, kind: 'auto' }));
          }
          const updated = await addManualShortWatch({
            symbol: body?.symbol,
            source: body?.source || CONFIG.defaultSource,
            price: body?.price || 0,
            peakPrice: body?.peakPrice || 0,
            note: body?.note || ''
          });
          return sendJson(res, 200, updated);
        } catch (err) {
          return sendJson(res, 400, { error: err.message || 'Invalid watchlist request' });
        }
      }
      if (req.method === 'DELETE') {
        try {
          const symbol = url.searchParams.get('symbol') || '';
          const kind = url.searchParams.get('kind') || 'manual';
          return sendJson(res, 200, await removeManualShortWatch({ symbol, kind }));
        } catch (err) {
          return sendJson(res, 400, { error: err.message || 'Failed to remove watchlist item' });
        }
      }
    }

    if (pathname === '/api/chart') {
      try {
        const symbol = url.searchParams.get('symbol') || '';
        const source = url.searchParams.get('source') || CONFIG.defaultSource;
        const interval = url.searchParams.get('interval') || '15';
        const limit = Number(url.searchParams.get('limit') || 180);
        const startMs = url.searchParams.get('startMs') ? Number(url.searchParams.get('startMs')) : null;
        const endMs = url.searchParams.get('endMs') ? Number(url.searchParams.get('endMs')) : null;
        const chart = await fetchChartKlines({ symbol, source, interval, limit, startMs, endMs });
        return sendJson(res, 200, chart);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Failed to load chart klines' });
      }
    }

    if (pathname === '/api/lookup') {
      const symbol = url.searchParams.get('symbol') || '';
      const source = url.searchParams.get('source') || CONFIG.defaultSource;
      const result = await lookupSingleToken({ symbol, source });
      if (result?.token && !result.token.meanReversion) {
        result.token.meanReversion = computeMeanReversionScore(result.token);
      }
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/backtest') {
      const symbol = url.searchParams.get('symbol') || 'SIMUSDT';
      const source = url.searchParams.get('source') || 'sim';
      const limit = Number(url.searchParams.get('limit') || 300);
      const report = await fetchAndBacktest({ symbol, source, limit });
      return sendJson(res, 200, report);
    }

    // Custom single-snapshot evaluation endpoint (for backtesting or piping external bot data)
    if (pathname === '/api/evaluate' && req.method === 'POST') {
      const snapshot = await readJsonBody(req);
      const result = evaluateToken(snapshot);
      return sendJson(res, 200, result);
    }

    // --- Static Frontend Assets ---
    const relPath = pathname === '/' ? 'index.html' : ((pathname === '/v10b' || pathname === '/v10c') ? 'v10b.html' : pathname.replace(/^\/+/, ''));
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }

    try {
      const content = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(content);
    } catch {
      return sendJson(res, 404, { error: 'Not found' });
    }
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(CONFIG.port, '127.0.0.1', () => {
  console.log(`\n[token-scanner] Active-Read Indication System running at http://localhost:${CONFIG.port}`);
  console.log(`[token-scanner] Default source: ${CONFIG.defaultSource.toUpperCase()} (Auto Multi-Exchange / Gate / MEXC / OKX / Bitget / HL DEX / Binance / Sim)`);

  // Background forward-test loop: keeps scanning & grading paper trades even when no browser tab is open
  const bgMs = Number(process.env.BACKGROUND_SCAN_MS || 60_000);
  if (bgMs > 0 && CONFIG.defaultSource !== 'sim') {
    console.log(`[token-scanner] Background paper-logger active (every ${Math.round(bgMs / 1000)}s -> data/paper_trades.json)\n`);
    const tick = () => runScan({ source: CONFIG.defaultSource, force: true }).catch(() => {});
    tick();
    setInterval(tick, bgMs);
    const trendTick = () => refreshShadowWalletTrend({ source: 'auto' }).catch(() => {});
    trendTick();
    setInterval(trendTick, 3_600_000);
    const resMomTick = () => refreshShadowWalletResMom({ source: 'auto' }).catch(() => {});
    setTimeout(resMomTick, 15_000);
    setInterval(resMomTick, 900_000);
    const p1Tick = () => refreshShadowWalletP1().catch(() => {});
    setTimeout(p1Tick, 25_000);
    setInterval(p1Tick, 900_000);
    const u1Tick = () => refreshShadowWalletU1().catch(() => {});
    setTimeout(u1Tick, 35_000);
    setInterval(u1Tick, 300_000);
    const limShadowTick = () => tickShadowLimitOrdersFast().catch(() => {});
    setTimeout(limShadowTick, 40_000);
    setInterval(limShadowTick, 60_000);
    const auditTick = () => runAuditAndHarvest().catch(() => {});
    setTimeout(auditTick, 50_000);
    setInterval(auditTick, 3_600_000);
    const core25Tick = () => refreshShadowCore25().catch(() => {});
    setTimeout(core25Tick, 60_000);
    setInterval(core25Tick, 300_000);
    const core25Fast1m = () => tickCore25Fast1m().catch(() => {});
    setTimeout(core25Fast1m, 45_000);
    setInterval(core25Fast1m, 60_000);
    const vanillaMlTick = () => refreshShadowVanillaMl().catch(() => {});
    setTimeout(vanillaMlTick, 30_000);
    setInterval(vanillaMlTick, 60_000);
    const beastTick = () => refreshShadowBeast().catch(() => {});
    setTimeout(beastTick, 42_000);
    setInterval(beastTick, 300_000);
    const m15SyncTick = () => syncM15LabOpenPrices().catch(() => {});
    setTimeout(m15SyncTick, 38_000);
    setInterval(m15SyncTick, 60_000);
    // Trade Reviewer v6-B (#57), v7-A2 (#58), INV_8H (#59), and v10-C (#61) parallel live shadow engines (strictly PAPER_SANDBOX, LIVE_TRADING=false)
    startV6bLiveLoop().catch((err) => console.warn('[v6-B STARTUP ERROR]', err?.message || err));
    setTimeout(() => {
      startV7SniperLiveLoop().catch((err) => console.warn('[v7-A2 STARTUP ERROR]', err?.message || err));
    }, 3_000);
    setTimeout(() => {
      startInv8hLiveLoop().catch((err) => console.warn('[INV_8H STARTUP ERROR]', err?.message || err));
    }, 6_000);
    setTimeout(() => {
      startV10bShadowLoop().catch((err) => console.warn('[v10-C STARTUP ERROR]', err?.message || err));
    }, 9_000);
  } else {
    console.log('');
  }
});
