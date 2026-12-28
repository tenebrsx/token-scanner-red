/**
 * Live Indicator Accuracy Monitor — Forward-Test Observatory
 *
 * Tracks distinct live calls across key indicators (12h per-coin per-indicator cooldown),
 * auto-grades forward returns at 1h, 4h, and 12h using real live prices, and reports
 * live accuracy side-by-side against our 12-month historical benchmarks (H2 2025 + H1 2026).
 *
 * Zero extra API calls. Atomic persistence via `safeJsonStore.js`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listLiveTapeDays, DEFAULT_LIVE_TAPE_DIR } from './liveTape.js';
import { getWalletSqueezeScorecard } from '../backtest/shadowWalletSqueeze.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'indicator_monitor.json');

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_CALLS_KEPT = 1500;

// Frozen 12-month historical baselines (from H2 2025 + H1 2026 audits)
export const INDICATOR_META = {
  SQUEEZE_SURGE_15M: {
    label: '15m Squeeze Surge (>=70)',
    expectDir: 'UP',
    hist12hHitPct: null,
    histNote: 'PF 1.42 REAL / 1.30 STRESS (+259% 12m)'
  },
  SQUEEZE_SURGE_75: {
    label: '15m Squeeze Surge (>=75)',
    expectDir: 'UP',
    hist12hHitPct: null,
    histNote: 'PF 1.69 REAL / 1.54 STRESS (+337% 12m)'
  },
  MR_TRIGGER_READY: {
    label: 'Mean Rev · Trigger ready',
    expectDir: 'DOWN',
    hist12hHitPct: 61.8,
    histNote: '61.8% <0%@12h (68.0% if fund <= -0.35%)'
  },
  MR_NEAR_SHORT: {
    label: 'Mean Rev · Near short',
    expectDir: 'DOWN',
    hist12hHitPct: 58.8,
    histNote: '58.8% <0%@12h · med -1.13%'
  },
  MR_WATCH: {
    label: 'Mean Rev · Watch',
    expectDir: 'DOWN',
    hist12hHitPct: 53.5,
    histNote: '53.5% <0%@12h · med -0.41%'
  },
  MR_SQUEEZE_ACTIVE: {
    label: 'Mean Rev · Squeeze active (guard)',
    expectDir: 'UP',
    hist12hHitPct: 40.4,
    histNote: 'Guard: shorting here scored PF 0.84'
  },
  MRV3_CRACKING: {
    label: 'MR v3 (shadow) · Cracking',
    expectDir: 'DOWN',
    hist12hHitPct: 55.0,
    histNote: '40%→24h VWAP · 25%→72h VWAP · 0% flag/bleeder leaks (PF 0.81–0.93 perp-only)'
  },
  MRV3_CRACKING_SPOT: {
    label: 'MR v3 (shadow) · Cracking + Spot sell',
    expectDir: 'DOWN',
    hist12hHitPct: null,
    histNote: 'Live Spot CVD <= -6 confirmation test (missing in historical vaults)'
  },
  MRV3_HOLDING: {
    label: 'MR v3 (shadow) · Holding flag (warn)',
    expectDir: 'UP',
    hist12hHitPct: 66.0,
    histNote: 'Bull-flag warning: 66% continued +1.5 ATR upward (PF 0.71–0.85 short)'
  },
  MRV3_STRETCHED: {
    label: 'MR v3 (shadow) · Stretched',
    expectDir: 'DOWN',
    hist12hHitPct: 57.0,
    histNote: '15%→72h VWAP before +1.5 ATR (waiting for crack)'
  },
  KRUTONS_SHORT_OB: {
    label: 'Krutons · Short OB-MR (f<0 + vol≥1.8×)',
    expectDir: 'DOWN',
    hist12hHitPct: 61.8,
    histNote: '61.8% WR · PF 1.11 (H1 1.09 / H2 1.12) · S-PF 1.04 on -5%@15m drops'
  },
  KRUTONS_S2_QUAL: {
    label: 'Krutons · Fresh Squeeze Quality',
    expectDir: 'UP',
    hist12hHitPct: null,
    histNote: 'volReg≥68 + vol≥1.8× + mom<70 · PF 1.76–1.97 on S2 longs'
  },
  NEAR_EXHAUSTION: {
    label: 'State · Near Exhaustion',
    expectDir: 'DOWN',
    hist12hHitPct: 58.2,
    histNote: '58.2% <0%@8h · 60.3%@24h (PF 0.97 blind)'
  },
  FLIP_SHORT: {
    label: 'State · Flip -> Short',
    expectDir: 'DOWN',
    hist12hHitPct: null,
    histNote: 'PF 1.02 (SL+8/TP-8/-18, 24h)'
  },
  STRONG_SHORT: {
    label: 'State · Strong Short',
    expectDir: 'DOWN',
    hist12hHitPct: null,
    histNote: 'PF 0.90 (SL+8/TP-8/-18, 24h)'
  }
};

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    frozenRulesNote: 'Thresholds frozen for clean forward-test window',
    calls: [],
    cooldowns: {},
    lastScanAt: null,
    totalScans: 0
  };
}

export async function loadIndicatorMonitorStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    calls: Array.isArray(parsed.calls) ? parsed.calls : [],
    cooldowns: parsed.cooldowns || {}
  };
}

export async function saveIndicatorMonitorStore(store, storePath = DEFAULT_STORE_PATH) {
  if (store.calls.length > MAX_CALLS_KEPT) {
    store.calls = store.calls.slice(-MAX_CALLS_KEPT);
  }
  await writeJsonStoreAtomic(storePath, store);
}

function recordIfReady(store, { key, symbol, price, nowMs, meta = {} }) {
  const cdKey = `${key}:${symbol}`;
  if ((store.cooldowns[cdKey] || 0) > nowMs) return false;
  store.cooldowns[cdKey] = nowMs + COOLDOWN_MS;
  store.calls.push({
    id: `${key}:${symbol}:${nowMs}`,
    key,
    symbol,
    expectDir: INDICATOR_META[key]?.expectDir || 'DOWN',
    entryPrice: price,
    openedAtMs: nowMs,
    openedAt: new Date(nowMs).toISOString(),
    lastPrice: price,
    maxUpPct: 0,
    maxDropPct: 0,
    ret1hPct: null,
    ret4hPct: null,
    ret12hPct: null,
    meta
  });
  return true;
}

/**
 * Updates pending call grades and records new distinct indicator firings on a live scan.
 */
export async function recordIndicatorMonitorScan(
  source,
  evaluatedTokens = [],
  { storePath = DEFAULT_STORE_PATH, nowMs = Date.now() } = {}
) {
  if (!evaluatedTokens.length || source === 'sim') return null;
  const store = await loadIndicatorMonitorStore(storePath);
  const priceBySym = new Map();
  for (const t of evaluatedTokens) {
    if (t?.symbol && t?.price > 0) priceBySym.set(t.symbol, t.price);
  }

  // 1. Grade open/pending calls at 1h, 4h, and 12h
  for (const c of store.calls) {
    if (c.ret12hPct !== null) continue;
    const price = priceBySym.get(c.symbol);
    if (!price) continue;
    c.lastPrice = price;
    const chgPct = ((price - c.entryPrice) / c.entryPrice) * 100;
    if (chgPct > (c.maxUpPct || 0)) c.maxUpPct = Number(chgPct.toFixed(2));
    if (chgPct < (c.maxDropPct || 0)) c.maxDropPct = Number(chgPct.toFixed(2));

    const elapsed = nowMs - c.openedAtMs;
    if (c.ret1hPct === null && elapsed >= HOUR_MS) c.ret1hPct = Number(chgPct.toFixed(2));
    if (c.ret4hPct === null && elapsed >= 4 * HOUR_MS) c.ret4hPct = Number(chgPct.toFixed(2));
    if (c.ret12hPct === null && elapsed >= 12 * HOUR_MS) c.ret12hPct = Number(chgPct.toFixed(2));
  }

  // 2. Capture new distinct indicator firings (deduped by 12h cooldown)
  for (const t of evaluatedTokens) {
    const { symbol, price } = t;
    if (!symbol || !(price > 0)) continue;
    const fundPct = t.metrics?.fundingRatePct ?? 0;

    if (t.squeezeSurge15m?.enter) {
      recordIfReady(store, {
        key: 'SQUEEZE_SURGE_15M',
        symbol,
        price,
        nowMs,
        meta: { score: t.squeezeSurge15m.score, ret15: t.squeezeSurge15m.ret15Pct, fundPct }
      });
      if (t.squeezeSurge15m.tier75) {
        recordIfReady(store, {
          key: 'SQUEEZE_SURGE_75',
          symbol,
          price,
          nowMs,
          meta: { score: t.squeezeSurge15m.score, ret15: t.squeezeSurge15m.ret15Pct, fundPct }
        });
      }
    }

    const mr = t.meanReversion;
    if (mr) {
      const stageMap = {
        TRIGGER_READY: 'MR_TRIGGER_READY',
        NEAR_SHORT: 'MR_NEAR_SHORT',
        WATCH: 'MR_WATCH',
        SQUEEZE_ACTIVE: 'MR_SQUEEZE_ACTIVE'
      };
      const k = stageMap[mr.stage];
      if (k) {
        recordIfReady(store, {
          key: k,
          symbol,
          price,
          nowMs,
          meta: { score: mr.score, fundPct, extremeNeg: fundPct <= -0.35 }
        });
      }
    }

    const v3 = t.meanReversionV3;
    if (v3) {
      if (v3.stage === 'CRACKING') {
        recordIfReady(store, {
          key: 'MRV3_CRACKING',
          symbol,
          price,
          nowMs,
          meta: { score: v3.hitRate24hVwapPct, reason: v3.reason, inv: v3.invalidationPrice, fundPct }
        });
        if (v3.spotSellingConfirm) {
          recordIfReady(store, {
            key: 'MRV3_CRACKING_SPOT',
            symbol,
            price,
            nowMs,
            meta: { score: v3.hitRate24hVwapPct, reason: v3.reason, spotCvd: t.metrics?.spotCvdSlope, fundPct }
          });
        }
      } else if (v3.stage === 'HOLDING') {
        recordIfReady(store, {
          key: 'MRV3_HOLDING',
          symbol,
          price,
          nowMs,
          meta: { score: v3.contRiskPct, reason: v3.reason, fundPct }
        });
      } else if (v3.stage === 'STRETCHED') {
        recordIfReady(store, {
          key: 'MRV3_STRETCHED',
          symbol,
          price,
          nowMs,
          meta: { score: v3.hitRateMacroVwapPct, reason: v3.reason, fundPct }
        });
      }
    }

    const kr = t.krutons;
    if (kr?.ready) {
      if (kr.flags?.shortObReady) {
        recordIfReady(store, {
          key: 'KRUTONS_SHORT_OB',
          symbol,
          price,
          nowMs,
          meta: { score: kr.overboughtMR, volRatio: kr.volRatio, fundPct }
        });
      }
      if (kr.flags?.s2Supercharged && kr.flags?.freshSqueezeWindow && (t.longWatch?.ret15BestPct || 0) >= 3) {
        recordIfReady(store, {
          key: 'KRUTONS_S2_QUAL',
          symbol,
          price,
          nowMs,
          meta: { score: kr.volRegime, volRatio: kr.volRatio, mom: kr.momScore, fundPct }
        });
      }
    }

    const sc = t.state?.code;
    if (sc === 'NEAR_EXHAUSTION' || sc === 'FLIP_SHORT' || sc === 'STRONG_SHORT') {
      recordIfReady(store, {
        key: sc,
        symbol,
        price,
        nowMs,
        meta: { score: t.convictionScore, fundPct }
      });
    }
  }

  store.lastScanAt = new Date(nowMs).toISOString();
  store.totalScans = (store.totalScans || 0) + 1;
  await saveIndicatorMonitorStore(store, storePath);
  return store;
}

function summarizeBucket(key, calls) {
  const meta = INDICATOR_META[key];
  const mine = calls.filter((c) => c.key === key);
  const isHit = (ret, dir) => (dir === 'UP' ? ret > 0 : ret < 0);

  const horizon = (field) => {
    const graded = mine.filter((c) => c[field] !== null);
    if (!graded.length) return { n: 0, hitPct: null, avgRetPct: null };
    const hits = graded.filter((c) => isHit(c[field], meta.expectDir)).length;
    const avg = graded.reduce((s, c) => s + c[field], 0) / graded.length;
    return {
      n: graded.length,
      hitPct: Number(((hits / graded.length) * 100).toFixed(1)),
      avgRetPct: Number(avg.toFixed(2))
    };
  };

  return {
    key,
    label: meta.label,
    expectDir: meta.expectDir,
    totalCalls: mine.length,
    pending: mine.filter((c) => c.ret12hPct === null).length,
    h1: horizon('ret1hPct'),
    h4: horizon('ret4hPct'),
    h12: horizon('ret12hPct'),
    hist12hHitPct: meta.hist12hHitPct,
    histNote: meta.histNote
  };
}

export async function getIndicatorMonitorSnapshot({
  storePath = DEFAULT_STORE_PATH,
  tapeDir = DEFAULT_LIVE_TAPE_DIR
} = {}) {
  const [store, tapeDays, squeezeWallet] = await Promise.all([
    loadIndicatorMonitorStore(storePath),
    listLiveTapeDays(tapeDir),
    getWalletSqueezeScorecard().catch(() => null)
  ]);

  const totalTapeBytes = tapeDays.reduce((s, d) => s + d.bytes, 0);
  const indicators = Object.keys(INDICATOR_META).map((k) => summarizeBucket(k, store.calls));

  return {
    startedAt: store.startedAt,
    lastScanAt: store.lastScanAt,
    totalScans: store.totalScans || 0,
    totalCalls: store.calls.length,
    frozenRulesNote: store.frozenRulesNote,
    liveTape: {
      dir: tapeDir,
      days: tapeDays.length,
      totalMb: Number((totalTapeBytes / (1024 * 1024)).toFixed(2)),
      latestDate: tapeDays.at(-1)?.date || null
    },
    squeezeWallet: squeezeWallet
      ? {
          equity: squeezeWallet.equity,
          roiPct: squeezeWallet.roiPct,
          totalTrades: squeezeWallet.totalTrades,
          openCount: squeezeWallet.openCount,
          winRatePct: squeezeWallet.winRatePct,
          profitFactor: squeezeWallet.profitFactor,
          seenCandidates: squeezeWallet.seenCandidates,
          skippedLowScore: squeezeWallet.skippedLowScore
        }
      : null,
    indicators,
    recentCalls: store.calls.slice(-24).reverse()
  };
}
