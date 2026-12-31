/**
 * sl1_01_audit_live_shorts.mjs — Phase 1 Real Audit of Live STRONG_SHORT (& FLIP_SHORT)
 *
 * STRICT ISOLATION & TEMPORAL BOUNDARY:
 *   - Reads ONLY under ~/token_scanner_cache/live_tape/*.jsonl.gz (strictly rec.ts < CUTOFF_MS),
 *     research/vanilla_timing_lab/v3_2/audit/frozen_paper_trades_snapshot.json (entryTime < CUTOFF_MS),
 *     research/vanilla_timing_lab/v3_3/audit/r4d_strict_cross_venue_audit.json,
 *     and research/vanilla_timing_lab/v2_1/results/r3_01_short_summary.json.
 *   - ZERO network calls, ZERO writes outside research/vanilla_timing_lab/short_lab_r1/.
 *   - ZERO reads of post-08:28 AST (2026-12-29T12:28:00.000Z = 1798547280000) trial outcomes!
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import {
  computeAnchoredVWAP,
  computeVolatilityRegime,
  computeVolumeProfile,
  analyzeStructure,
} from '../../../src/engine/indicators.js';
import {
  analyzeOrderBook,
  computeFundingClock,
  estimateLiquidationMagnets,
  classifyQuadrant,
} from '../../../src/engine/microstructure.js';
import { CONFIG } from '../../../src/config.js';

export const CUTOFF_MS = 1798547280000; // 2026-12-29T12:28:00.000Z = 08:28 AST

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/short_lab_r1/results');
const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');
const FROZEN_PATH = path.join(ROOT, 'research/vanilla_timing_lab/v3_2/audit/frozen_paper_trades_snapshot.json');
const R4D_PATH = path.join(ROOT, 'research/vanilla_timing_lab/v3_3/audit/r4d_strict_cross_venue_audit.json');
const R3_PATH = path.join(ROOT, 'research/vanilla_timing_lab/v2_1/results/r3_01_short_summary.json');

fs.mkdirSync(OUT_DIR, { recursive: true });

const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const r3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
const pct = (a, b) => (b > 0 ? Number(((a / b) * 100).toFixed(2)) : null);
const median = (arr) => {
  const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (arr) => {
  const s = arr.filter(Number.isFinite);
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
};
const quantile = (arr, q) => {
  const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
};

// Reconstruct exact candle objects from compact live_tape array [ts, o, h, l, c, v]
function hydrateCandles(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((c) =>
    Array.isArray(c)
      ? { time: +c[0], open: +c[1], high: +c[2], low: +c[3], close: +c[4], volume: +c[5] || 0 }
      : c
  );
}

// Compute exact native short components matching src/engine/stateMachine.js:93-284
export function decomposeNativeShort(snap, evalAtMs) {
  const candles = hydrateCandles(snap.candles);
  const fullSnap = { ...snap, candles, evaluatedAtMs: evalAtMs };
  const ev = evaluateToken(fullSnap);
  const vwapData = computeAnchoredVWAP(candles);
  const volRegime = computeVolatilityRegime(candles);
  const volumeProfile = computeVolumeProfile(candles);
  const structure = analyzeStructure(candles);
  const book = analyzeOrderBook(snap.orderBook?.bids || [], snap.orderBook?.asks || [], snap.price);
  const fundingClock = computeFundingClock(snap.nextFundingTimeMs || 0, evalAtMs);
  const liqMagnets = estimateLiquidationMagnets(
    snap.price,
    structure.recentSwingHigh || snap.price * 1.03,
    structure.recentSwingLow || snap.price * 0.97,
    snap.fundingRate || 0,
    snap.oiChangePct || 0
  );
  const priceChangeRecentPct =
    candles.length >= 5
      ? Number((((candles.at(-1).close - candles.at(-5).close) / candles.at(-5).close) * 100).toFixed(2))
      : Number(((snap.change24hPct || 0) * 0.25).toFixed(2));
  const quadrant = classifyQuadrant({
    priceChangeRecentPct,
    oiChangePct: snap.oiChangePct || 0,
    spotCvdSlope: snap.spotCvdSlope || 0,
    perpCvdSlope: snap.perpCvdSlope || 0,
    liqFlushDetected: !!snap.liqFlushDetected,
  });

  const fr = snap.fundingRate || 0;
  const isGhostPump = priceChangeRecentPct > 3 && (snap.perpCvdSlope || 0) >= 12 && (snap.spotCvdSlope || 0) <= 3;
  const isDeepNegFunding = fr <= CONFIG.thresholds.hardVetoNegFunding;
  const isExtremePosFunding = fr >= CONFIG.thresholds.extremePosFunding;
  const isOverextended = vwapData.zScore >= CONFIG.thresholds.overextendedZScore || (snap.change24hPct || 0) >= 35;
  const isFundingClockTrap = fundingClock.inSnipeWindow && fr <= -0.003;
  const belowVwap = vwapData.vwap > 0 && snap.price < vwapData.vwap;
  const vetoSqueezeTrap = isDeepNegFunding && ((snap.oiChangePct || 0) > 4 || (snap.spotCvdSlope || 0) > 5);
  const vetoFundingClock = isFundingClockTrap;
  const shortVetoed = vetoSqueezeTrap || vetoFundingClock;

  let derivBear = 40;
  if (isExtremePosFunding) derivBear += 25;
  if (snap.oiDivergenceBearish || quadrant.code === 'SHORT_COVERING') derivBear += 25;
  if ((snap.perpSpotBasisPct || 0) > 0.15) derivBear += 15;
  if ((snap.retailLongRatioPct ?? 50) >= 65 && (snap.topTraderLongShortRatio ?? 1) < 0.95) derivBear += 20;
  if (isDeepNegFunding) derivBear -= 35;

  let flowBear = 40;
  if (isGhostPump) flowBear += 25;
  if ((snap.spotCvdSlope || 0) <= -8) flowBear += 30;
  if (structure.upperWickAbsorption) flowBear += 20;
  if (snap.spoofFlipDetected) flowBear += 15;
  if (book.obiPct <= -15) flowBear += 10;

  let structBear = 40;
  if (isOverextended) structBear += 20;
  if (structure.sfpHigh) structBear += 25;
  if (structure.chochBearish) structBear += 25;
  if (belowVwap && volumeProfile.inAirPocket) structBear += 20;
  if (liqMagnets.dominantMagnet === 'LONG_LIQS_BELOW') structBear += 10;

  let ctxBear = 50;
  if ((snap.pumpAgeLegs || 1) >= 3) ctxBear += 25;
  if (snap.sectorLaggardAlert) ctxBear += 20;

  const condNoVeto = !shortVetoed;
  const condBelowVwap = belowVwap;
  const condAirOrBos = !!(volumeProfile.inAirPocket || structure.bosBearish);
  const condSpotCvd = (snap.spotCvdSlope || 0) <= -6;
  const condScore75 = ev.shortScore >= CONFIG.thresholds.highConvictionScore;

  // Priority blockers before STRONG_SHORT (stateMachine.js:230-264)
  const blockedBySqueezeTrap =
    shortVetoed && ((snap.change24hPct || 0) >= 20 || vwapData.zScore >= 1.5 || liqMagnets.dominantMagnet === 'SHORT_LIQS_ABOVE');
  const blockedByCapFlip =
    !blockedBySqueezeTrap &&
    (snap.liqFlushDetected || (priceChangeRecentPct <= -6 && (snap.oiChangePct || 0) <= -10)) &&
    (vwapData.zScore <= -1.4 || structure.sfpLow || (snap.perpSpotBasisPct || 0) <= -0.25) &&
    (snap.spotCvdSlope || 0) >= 6;

  return {
    ev,
    gates: { condNoVeto, condBelowVwap, condAirOrBos, condSpotCvd, condScore75 },
    flags: {
      vetoSqueezeTrap,
      vetoFundingClock,
      shortVetoed,
      belowVwap,
      inAirPocket: !!volumeProfile.inAirPocket,
      bosBearish: !!structure.bosBearish,
      chochBearish: !!structure.chochBearish,
      sfpHigh: !!structure.sfpHigh,
      upperWickAbsorption: !!structure.upperWickAbsorption,
      isGhostPump,
      isExtremePosFunding,
      isDeepNegFunding,
      isOverextended,
      oiDivergenceBearish: !!snap.oiDivergenceBearish,
      shortCovering: quadrant.code === 'SHORT_COVERING',
      basisGt015: (snap.perpSpotBasisPct || 0) > 0.15,
      crowdRetail: (snap.retailLongRatioPct ?? 50) >= 65 && (snap.topTraderLongShortRatio ?? 1) < 0.95,
      spoofFlip: !!snap.spoofFlipDetected,
      obiLeNeg15: book.obiPct <= -15,
      pumpAge3: (snap.pumpAgeLegs || 1) >= 3,
      sectorLaggard: !!snap.sectorLaggardAlert,
      blockedBySqueezeTrap,
      blockedByCapFlip,
      quadrant: quadrant.code,
      dominantMagnet: liqMagnets.dominantMagnet,
    },
    scores: {
      derivBear: Math.max(0, Math.min(100, derivBear)),
      flowBear: Math.max(0, Math.min(100, flowBear)),
      structBear: Math.max(0, Math.min(100, structBear)),
      ctxBear: Math.max(0, Math.min(100, ctxBear)),
      shortScore: ev.shortScore,
      longScore: ev.longScore,
    },
    metrics: {
      vwap: vwapData.vwap,
      zScore: vwapData.zScore,
      atrPct: volRegime.atrPct,
      bbWidthPct: volRegime.bbWidthPct,
      obiPct: book.obiPct,
      priceChangeRecentPct,
      spotCvdSlope: snap.spotCvdSlope || 0,
      perpCvdSlope: snap.perpCvdSlope || 0,
      frBps: fr * 10000,
      oiChangePct: snap.oiChangePct || 0,
      change24hPct: snap.change24hPct || 0,
      qv24: snap.quoteVolume24h || 0,
      retailLongRatioPct: snap.retailLongRatioPct ?? null,
      topTraderLongShortRatio: snap.topTraderLongShortRatio ?? null,
    },
  };
}

// Identify likely non-crypto / equity / commodity synthetic perps for separate reporting
const EQUITY_HINT = /STOCK|^(NVD|NVDA|AAPL|TSLA|MSFT|AMZN|GOOG|META|MUU|SNXX|AMD|COIN|PLTR|MSTR|HOOD|BABA|SPY|QQQ|XAU|XAG|GOLD|SILVER|OIL|WTI|BRENT|EUR|JPY|GBP)USDT$/;
export const isEquityLike = (sym) => EQUITY_HINT.test(sym);

const liqTier = (qv24, venue) => {
  if (venue === 'MEXC') return qv24 < 2e6 ? 'MEXC_<2M' : qv24 < 10e6 ? 'MEXC_2-10M' : 'MEXC_10M+';
  return qv24 < 15e6 ? 'NON_MEXC_<15M' : qv24 < 50e6 ? 'NON_MEXC_15-50M' : 'NON_MEXC_50M+';
};

async function runAudit() {
  const t0 = Date.now();
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  const r4d = JSON.parse(fs.readFileSync(R4D_PATH, 'utf8'));
  const r3Data = JSON.parse(fs.readFileSync(R3_PATH, 'utf8'));

  const r4dById = new Map((r4d.allRows || []).map((r) => [r.id, r]));

  const closedShorts = frozen.closedTrades
    .filter((t) => t.direction === 'SHORT' && Date.parse(t.entryTime) < CUTOFF_MS)
    .sort((a, b) => Date.parse(a.entryTime) - Date.parse(b.entryTime));
  const openShorts = frozen.openTrades
    .filter((t) => t.direction === 'SHORT' && Date.parse(t.entryTime) < CUTOFF_MS);

  // Target windows for exact nearest-before match (within 120s before entryTime)
  const targetByKey = new Map();
  for (const t of [...closedShorts, ...openShorts]) {
    const k = `${t.exchange}|${t.symbol}`;
    if (!targetByKey.has(k)) targetByKey.set(k, []);
    targetByKey.get(k).push({ trade: t, entryMs: Date.parse(t.entryTime) });
  }
  // Best nearest-before candidate (and nearest-any fallback strictly diagnostic)
  const matchedTradeSnap = new Map();

  // Streaming tape accumulators
  const tapeFiles = ['2026-12-27.jsonl.gz', '2026-12-28.jsonl.gz', '2026-12-29.jsonl.gz']
    .map((f) => path.join(TAPE_DIR, f))
    .filter((fp) => fs.existsSync(fp));

  let totalCycles = 0;
  let skippedPostCutoff = 0;
  let parseErrors = 0;
  let totalRows = 0;
  let firstTs = Infinity, lastTs = 0;

  const byVenue = {};
  const missingCounts = {
    noSpotData: 0, noOrderBook: 0, noOiData: 0,
    topEq1: 0, retailEq50: 0, frEq0: 0, basisEq0: 0,
    equityLike: 0, candlesLt48: 0,
  };
  const liveStateCounts = {};
  const reevalParity = {
    total: 0, exactState: 0, exactStateAndScore: 0,
    liveSS_reevalSS: 0, liveSS_reevalOther: {}, liveOther_reevalSS: {},
    scoreDiffs: [],
  };

  // Native STRONG_SHORT waterfall (using exact evaluateToken on hydrated live_tape snapshots)
  const wf = {
    all: 0,
    noVeto: 0,
    blockedSqueezeVeto: 0,
    blockedFundingClockVeto: 0,
    passBelowVwap: 0,
    passAirOrBos: 0,
    passAirOnly: 0,
    passBosOnly: 0,
    passSpotCvd6: 0,
    passScore75: 0,
    // cumulative waterfall in stateMachine order
    cum_noVeto: 0,
    cum_noVeto_belowVwap: 0,
    cum_noVeto_belowVwap_airOrBos: 0,
    cum_noVeto_belowVwap_airOrBos_cvd: 0,
    cum_all5_SS: 0,
    // how often 4/5 passed (single missing gate = bottleneck!)
    nearMissOnlyMissing: {
      condNoVeto: 0,
      condBelowVwap: 0,
      condAirOrBos: 0,
      condSpotCvd: 0,
      condScore75: 0,
    },
    blockedByHigherPriorityWhenAll5Pass: {},
  };

  // Track last-gate-to-turn-true on LIVE stateCode transitions into STRONG_SHORT
  const prevObsByKey = new Map();
  const lastGateToSS = {
    FIRST_SEEN_AS_SS: 0,
    condNoVeto: 0,
    condBelowVwap: 0,
    condAirOrBos: 0,
    condSpotCvd: 0,
    condScore75: 0,
    MULTIPLE_SIMULTANEOUS: 0,
    UNKNOWN: 0,
  };
  const ssFlagFreq = {};
  const allFlagFreq = {};
  const ssTransitions = []; // compact records for episode & timing analysis
  const fsTransitions = [];

  // Compact per-key price timeline (for objective downside & squeeze episode detection + forward markouts)
  // Sampled at >= 60s resolution per (venue, symbol) to keep RAM super small (~150k points max)
  const timelineByKey = new Map();
  const lastSampleTsByKey = new Map();

  for (const fp of tapeFiles) {
    const rs = fs.createReadStream(fp).pipe(zlib.createGunzip());
    const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        parseErrors++;
        continue;
      }
      if (!Number.isFinite(rec.ts)) continue;
      // HARD CUTOFF GUARD: NEVER inspect anything at or after 08:28 AST
      if (rec.ts >= CUTOFF_MS) {
        skippedPostCutoff++;
        continue;
      }
      totalCycles++;
      if (rec.ts < firstTs) firstTs = rec.ts;
      if (rec.ts > lastTs) lastTs = rec.ts;

      const entries = Array.isArray(rec.entries) ? rec.entries : [];
      for (const e of entries) {
        const snap = e?.snapshot;
        const liveEval = e?.liveEval;
        if (!snap || !snap.symbol || !snap.exchange || !(snap.price > 0)) continue;

        totalRows++;
        const key = `${snap.exchange}|${snap.symbol}`;
        byVenue[snap.exchange] = (byVenue[snap.exchange] || 0) + 1;

        if (!snap.hasSpotData) missingCounts.noSpotData++;
        if (!snap.hasOrderBook) missingCounts.noOrderBook++;
        if (!snap.hasOiData) missingCounts.noOiData++;
        if (snap.topTraderLongShortRatio === 1) missingCounts.topEq1++;
        if (snap.retailLongRatioPct === 50) missingCounts.retailEq50++;
        if (snap.fundingRate === 0) missingCounts.frEq0++;
        if (snap.perpSpotBasisPct === 0) missingCounts.basisEq0++;
        if (isEquityLike(snap.symbol)) missingCounts.equityLike++;
        if (!Array.isArray(snap.candles) || snap.candles.length < 48) missingCounts.candlesLt48++;

        const lCode = liveEval?.stateCode || 'MISSING';
        liveStateCounts[lCode] = (liveStateCounts[lCode] || 0) + 1;

        // Compact timeline (60s stride) for episode detection & forward markouts
        const prevSTs = lastSampleTsByKey.get(key) || 0;
        if (rec.ts - prevSTs >= 55_000) {
          lastSampleTsByKey.set(key, rec.ts);
          let arr = timelineByKey.get(key);
          if (!arr) { arr = []; timelineByKey.set(key, arr); }
          arr.push([rec.ts, snap.price, snap.change24hPct || 0, snap.quoteVolume24h || 0, snap.fundingRate || 0, snap.oiChangePct || 0, snap.spotCvdSlope || 0, snap.perpCvdSlope || 0, lCode]);
        }

        // Trade reconciliation (nearest-before within 120s)
        const targets = targetByKey.get(key);
        if (targets) {
          for (const tgt of targets) {
            const dt = tgt.entryMs - rec.ts;
            if (dt >= 0 && dt <= 120_000) {
              const cur = matchedTradeSnap.get(tgt.trade.id);
              if (!cur || dt < cur.dtMs) {
                matchedTradeSnap.set(tgt.trade.id, {
                  dtMs: dt,
                  recTs: rec.ts,
                  snap,
                  liveEval,
                });
              }
            }
          }
        }

        // Full native decomposition only when needed:
        // Wait — evaluating ALL 200k rows with evaluateToken takes ~30-60s? Let's measure fast!
        // Optimize: compute full decompose on every row whose liveEval is short/near/squeeze OR every 10th row + whenever SS/FS transitions!
        // Actually let's check fast: 200k rows * 0.05ms = ~10s, totally fine! Wait — `computeVolumeProfile` + `analyzeStructure` across 200k rows ~20s.
        // Do EVERY 5th cycle for full waterfall (2,200 cycles ~ 40k rows) AND 100% of rows where liveEval is STRONG_SHORT/FLIP_SHORT/SQUEEZE_TRAP/NEAR_EXHAUSTION or close to SS (`spotCvdSlope <= -5` or prev row was SS)!
        const isShortInteresting =
          lCode === 'STRONG_SHORT' ||
          lCode === 'FLIP_SHORT' ||
          lCode === 'SQUEEZE_TRAP' ||
          lCode === 'NEAR_EXHAUSTION' ||
          (snap.spotCvdSlope || 0) <= -5;
        const doFullWf = totalCycles % 5 === 0 || isShortInteresting;
        if (!doFullWf) {
          prevObsByKey.set(key, { ts: rec.ts, lCode, gates: null });
          continue;
        }

        const dec = decomposeNativeShort(snap, rec.ts);
        const reCode = dec.ev.state.code;
        if (totalCycles % 5 === 0) {
          reevalParity.total++;
          if (reCode === lCode) reevalParity.exactState++;
          if (reCode === lCode && dec.ev.shortScore === liveEval?.shortScore) reevalParity.exactStateAndScore++;
          if (Number.isFinite(liveEval?.shortScore)) {
            reevalParity.scoreDiffs.push(dec.ev.shortScore - liveEval.shortScore);
          }
          // Unbiased 1-in-5 sample waterfall
          wf.all++;
          if (dec.gates.condNoVeto) wf.noVeto++;
          if (dec.flags.vetoSqueezeTrap) wf.blockedSqueezeVeto++;
          if (dec.flags.vetoFundingClock) wf.blockedFundingClockVeto++;
          if (dec.gates.condBelowVwap) wf.passBelowVwap++;
          if (dec.gates.condAirOrBos) wf.passAirOrBos++;
          if (dec.flags.inAirPocket) wf.passAirOnly++;
          if (dec.flags.bosBearish) wf.passBosOnly++;
          if (dec.gates.condSpotCvd) wf.passSpotCvd6++;
          if (dec.gates.condScore75) wf.passScore75++;
          if (dec.gates.condNoVeto) {
            wf.cum_noVeto++;
            if (dec.gates.condBelowVwap) {
              wf.cum_noVeto_belowVwap++;
              if (dec.gates.condAirOrBos) {
                wf.cum_noVeto_belowVwap_airOrBos++;
                if (dec.gates.condSpotCvd) {
                  wf.cum_noVeto_belowVwap_airOrBos_cvd++;
                  if (dec.gates.condScore75) {
                    wf.cum_all5_SS++;
                    if (reCode !== 'STRONG_SHORT') {
                      wf.blockedByHigherPriorityWhenAll5Pass[reCode] = (wf.blockedByHigherPriorityWhenAll5Pass[reCode] || 0) + 1;
                    }
                  }
                }
              }
            }
          }
          const gEntries = Object.entries(dec.gates);
          const failed = gEntries.filter(([, ok]) => !ok);
          if (failed.length === 1) {
            wf.nearMissOnlyMissing[failed[0][0]]++;
          }
          for (const [fk, fv] of Object.entries(dec.flags)) {
            if (fv === true) allFlagFreq[fk] = (allFlagFreq[fk] || 0) + 1;
          }
        }
        if (lCode === 'STRONG_SHORT') {
          if (reCode === 'STRONG_SHORT') reevalParity.liveSS_reevalSS++;
          else reevalParity.liveSS_reevalOther[reCode] = (reevalParity.liveSS_reevalOther[reCode] || 0) + 1;
        } else if (reCode === 'STRONG_SHORT') {
          reevalParity.liveOther_reevalSS[lCode] = (reevalParity.liveOther_reevalSS[lCode] || 0) + 1;
        }

        // Transition detection using authoritative liveEval.stateCode
        const prev = prevObsByKey.get(key);
        const isGapReset = !prev || rec.ts - prev.ts > 15 * 60_000;
        if (lCode === 'STRONG_SHORT' && (isGapReset || prev.lCode !== 'STRONG_SHORT')) {
          let lastGate = 'UNKNOWN';
          if (isGapReset || !prev?.gates) {
            lastGate = isGapReset ? 'FIRST_SEEN_AS_SS' : 'UNKNOWN';
          } else {
            const newlyTrue = Object.keys(dec.gates).filter((gk) => dec.gates[gk] && !prev.gates[gk]);
            if (newlyTrue.length === 1) lastGate = newlyTrue[0];
            else if (newlyTrue.length > 1) lastGate = 'MULTIPLE_SIMULTANEOUS';
            else lastGate = 'UNKNOWN';
          }
          lastGateToSS[lastGate]++;
          for (const [fk, fv] of Object.entries(dec.flags)) {
            if (fv === true) ssFlagFreq[fk] = (ssFlagFreq[fk] || 0) + 1;
          }
          ssTransitions.push({
            ts: rec.ts,
            iso: new Date(rec.ts).toISOString(),
            venue: snap.exchange,
            sym: snap.symbol,
            key,
            price: snap.price,
            equityLike: isEquityLike(snap.symbol),
            liveScore: liveEval?.shortScore ?? null,
            reevalScore: dec.ev.shortScore,
            reevalState: reCode,
            scores: dec.scores,
            lastGate,
            slPct: dec.ev.tradePlan?.riskPct ?? null,
            atrPct: dec.metrics.atrPct,
            chg24: r2(snap.change24hPct),
            qv24: Math.round(snap.quoteVolume24h || 0),
            tier: liqTier(snap.quoteVolume24h || 0, snap.exchange),
            frBps: r2((snap.fundingRate || 0) * 10000),
            oiChg: r2(snap.oiChangePct),
            spotCvd: r2(snap.spotCvdSlope),
            perpCvd: r2(snap.perpCvdSlope),
            obiPct: r2(dec.metrics.obiPct),
            zScore: r2(dec.metrics.zScore),
            retailPct: r2(snap.retailLongRatioPct),
            topRatio: r3(snap.topTraderLongShortRatio),
            inAirPocket: dec.flags.inAirPocket,
            bosBearish: dec.flags.bosBearish,
            chochBearish: dec.flags.chochBearish,
            sfpHigh: dec.flags.sfpHigh,
            upperWickAbs: dec.flags.upperWickAbsorption,
            isGhostPump: dec.flags.isGhostPump,
            oiDivBear: dec.flags.oiDivergenceBearish,
          });
        }
        if (lCode === 'FLIP_SHORT' && (isGapReset || prev.lCode !== 'FLIP_SHORT')) {
          fsTransitions.push({
            ts: rec.ts,
            venue: snap.exchange,
            sym: snap.symbol,
            key,
            price: snap.price,
            equityLike: isEquityLike(snap.symbol),
            liveScore: liveEval?.shortScore ?? null,
            frBps: r2((snap.fundingRate || 0) * 10000),
            chg24: r2(snap.change24hPct),
            oiChg: r2(snap.oiChangePct),
            spotCvd: r2(snap.spotCvdSlope),
            perpCvd: r2(snap.perpCvdSlope),
            tier: liqTier(snap.quoteVolume24h || 0, snap.exchange),
          });
        }
        prevObsByKey.set(key, { ts: rec.ts, lCode, gates: dec.gates });
      }
    }
  }

  // Compute forward markouts from compact same-venue timeline (strictly contiguous <= 15m max gap!)
  function forwardMarkout(key, ts, entryPx, horizonMs) {
    const arr = timelineByKey.get(key);
    if (!arr || !arr.length) return { ok: false, reason: 'NO_TIMELINE' };
    // Binary search first index >= ts
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][0] < ts) lo = m + 1; else hi = m; }
    if (lo >= arr.length) return { ok: false, reason: 'NO_FWD' };
    const endTarget = ts + horizonMs;
    let prevTs = ts;
    let maxAdvPct = 0; // upside move against short (positive = loss)
    let maxFavPct = 0; // downside move for short (positive = gain)
    let lastPx = null, lastTs = ts;
    for (let i = lo; i < arr.length; i++) {
      const [t, px] = arr[i];
      if (t - prevTs > 15 * 60_000) return { ok: false, reason: 'GAP_GT_15M', lastObservedMs: prevTs - ts, maxAdvPct: r2(maxAdvPct), maxFavPct: r2(maxFavPct) };
      prevTs = t;
      lastPx = px;
      lastTs = t;
      const shortRet = ((entryPx - px) / entryPx) * 100;
      if (shortRet > maxFavPct) maxFavPct = shortRet;
      if (-shortRet > maxAdvPct) maxAdvPct = -shortRet;
      if (t >= endTarget) {
        return {
          ok: true,
          shortRetPct: r3(((entryPx - px) / entryPx) * 100),
          maxFavPct: r2(maxFavPct),
          maxAdvPct: r2(maxAdvPct),
          dtMs: t - ts,
        };
      }
    }
    return { ok: false, reason: 'END_OF_TAPE', lastObservedMs: lastTs - ts, maxAdvPct: r2(maxAdvPct), maxFavPct: r2(maxFavPct) };
  }

  for (const tr of ssTransitions) {
    tr.m15m = forwardMarkout(tr.key, tr.ts, tr.price, 15 * 60_000);
    tr.m1h = forwardMarkout(tr.key, tr.ts, tr.price, 60 * 60_000);
    tr.m4h = forwardMarkout(tr.key, tr.ts, tr.price, 4 * 60 * 60_000);
  }
  for (const tr of fsTransitions) {
    tr.m1h = forwardMarkout(tr.key, tr.ts, tr.price, 60 * 60_000);
    tr.m4h = forwardMarkout(tr.key, tr.ts, tr.price, 4 * 60 * 60_000);
  }

  // Objective ex-post downside & squeeze episodes strictly for MEASUREMENT (never seen by any signal!)
  // Clean downside episode: contiguous 4h visibility, hits <= -5.0% (and <= -3.0%) with prior max upside < +3.0%
  const cleanDn5 = [];
  const cleanDn3 = [];
  const cleanUp5 = []; // upside squeezes
  const EP_CD_MS = 6 * 60 * 60_000;
  for (const [key, arr] of timelineByKey.entries()) {
    const [venue, sym] = key.split('|');
    let lastDn5 = -Infinity, lastDn3 = -Infinity, lastUp5 = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      const [t0i, p0, chg24, qv24, fr] = arr[i];
      const endTarget = t0i + 4 * 60 * 60_000;
      let prevTs = t0i, ok = false, minDrop = 0, maxUp = 0, hitDn5 = false, hitDn3 = false, hitUp5 = false;
      for (let j = i + 1; j < arr.length; j++) {
        const [tj, pj] = arr[j];
        if (tj - prevTs > 15 * 60_000) break;
        prevTs = tj;
        const ret = ((pj - p0) / p0) * 100;
        if (ret < minDrop) minDrop = ret;
        if (ret > maxUp) maxUp = ret;
        if (!hitDn5 && ret <= -5.0 && maxUp < 3.0) hitDn5 = true;
        if (!hitDn3 && ret <= -3.0 && maxUp < 2.0) hitDn3 = true;
        if (!hitUp5 && ret >= 5.0 && minDrop > -3.0) hitUp5 = true;
        if (tj >= endTarget) { ok = true; break; }
      }
      if (!ok) continue;
      if (hitDn5 && t0i - lastDn5 >= EP_CD_MS) {
        lastDn5 = t0i;
        cleanDn5.push({ key, venue, sym, onsetTs: t0i, onsetPx: p0, chg24: r2(chg24), qv24: Math.round(qv24), frBps: r2(fr * 10000), maxDrop4h: r2(minDrop), equityLike: isEquityLike(sym) });
      }
      if (hitDn3 && t0i - lastDn3 >= EP_CD_MS) {
        lastDn3 = t0i;
        cleanDn3.push({ key, venue, sym, onsetTs: t0i, onsetPx: p0, maxDrop4h: r2(minDrop), equityLike: isEquityLike(sym) });
      }
      if (hitUp5 && t0i - lastUp5 >= EP_CD_MS) {
        lastUp5 = t0i;
        cleanUp5.push({ key, venue, sym, onsetTs: t0i, onsetPx: p0, maxUp4h: r2(maxUp), equityLike: isEquityLike(sym) });
      }
    }
  }

  // Dedupe live SS transitions to 2h episode cooldown per (venue, symbol) for unique episode capture / timing
  function dedupeTransitions(list, cdMs = 2 * 60 * 60_000) {
    const sorted = [...list].sort((a, b) => a.ts - b.ts);
    const lastByKey = new Map();
    const out = [];
    for (const x of sorted) {
      const prev = lastByKey.get(x.key) ?? -Infinity;
      if (x.ts - prev >= cdMs) { lastByKey.set(x.key, x.ts); out.push(x); }
    }
    return out;
  }
  const ssUnique = dedupeTransitions(ssTransitions);
  const fsUnique = dedupeTransitions(fsTransitions);

  // One-to-one capture check: match cleanDn5 episode onset to first unique SS within [onsetTs, onsetTs + 4h]
  function matchEpisodes(episodes, signals, maxLagMs = 4 * 60 * 60_000) {
    const usedSig = new Set();
    const lagsMin = [];
    const moveGonePct = [];
    let captured = 0;
    for (const ep of episodes) {
      let bestIdx = -1, bestDt = Infinity;
      for (let i = 0; i < signals.length; i++) {
        if (usedSig.has(i)) continue;
        const s = signals[i];
        if (s.key !== ep.key) continue;
        const dt = s.ts - ep.onsetTs;
        if (dt >= 0 && dt <= maxLagMs && dt < bestDt) { bestDt = dt; bestIdx = i; }
      }
      if (bestIdx >= 0) {
        usedSig.add(bestIdx);
        captured++;
        lagsMin.push(bestDt / 60_000);
        moveGonePct.push(((ep.onsetPx - signals[bestIdx].price) / ep.onsetPx) * 100);
      }
    }
    return {
      totalEpisodes: episodes.length,
      captured,
      recallPct: pct(captured, episodes.length),
      lagMinMedian: r2(median(lagsMin)),
      lagMinP75: r2(quantile(lagsMin, 0.75)),
      moveGonePctMedian: r2(median(moveGonePct)),
      uniqueSignals: signals.length,
      precisionOfSignalsPct: pct(captured, signals.length),
    };
  }

  // Reconcile all 14 closed STRONG_SHORT + 12 closed FLIP_SHORT + 2 open shorts
  function summarizeTradeCohort(trades) {
    const nets = trades.map((t) => t.netPnlPct);
    const grossArr = trades.map((t) => t.netPnlPct + 0.12); // logged feeAndSlippagePct = 0.12%
    const wins = nets.filter((x) => x > 0);
    const losses = nets.filter((x) => x <= 0);
    const sumW = wins.reduce((a, b) => a + b, 0);
    const sumL = Math.abs(losses.reduce((a, b) => a + b, 0));
    // Stress @ 0.40% RT + 2.0% SL overshoot on HARD_SL / ML stops
    const stressNets = trades.map((t) => {
      const g = t.netPnlPct + 0.12;
      const slipExtra = (t.exitReason === 'HARD_SL' || t.exitReason === 'SL_CAP_15') ? 2.0 : 0;
      return g - 0.40 - slipExtra;
    });
    const sw = stressNets.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    const sl = Math.abs(stressNets.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
    // Hypothetical SL<=15% cap risk-sizing ablation (explicitly labeled ablation!)
    const cap15Nets = trades.map((t) => {
      const slDist = ((t.initialStopLoss - t.entryPrice) / t.entryPrice) * 100;
      if (t.exitReason === 'HARD_SL' && slDist > 15) return -15.12;
      return t.netPnlPct;
    });
    const cw = cap15Nets.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    const cl = Math.abs(cap15Nets.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
    // Ex-top-1 winner / ex-worst-1 loser
    const sorted = [...nets].sort((a, b) => b - a);
    const exBest1 = sorted.slice(1);
    const exWorst1 = sorted.slice(0, -1);

    const byReason = {};
    const byEx = {};
    for (const t of trades) {
      byReason[t.exitReason] = (byReason[t.exitReason] || 0) + 1;
      if (!byEx[t.exchange]) byEx[t.exchange] = { n: 0, wins: 0, sumNet: 0 };
      byEx[t.exchange].n++;
      if (t.netPnlPct > 0) byEx[t.exchange].wins++;
      byEx[t.exchange].sumNet += t.netPnlPct;
    }
    for (const k of Object.keys(byEx)) {
      byEx[k].avgNet = r3(byEx[k].sumNet / byEx[k].n);
      byEx[k].sumNet = r3(byEx[k].sumNet);
    }

    return {
      n: trades.length,
      wins: wins.length,
      wrPct: pct(wins.length, trades.length),
      sumNetLoggedPct: r3(nets.reduce((a, b) => a + b, 0)),
      avgNetLoggedPct: r3(mean(nets)),
      medianNetLoggedPct: r3(median(nets)),
      avgGrossPct: r3(mean(grossArr)),
      pfLogged: sumL > 0 ? r2(sumW / sumL) : null,
      avgStressPct: r3(mean(stressNets)),
      pfStress: sl > 0 ? r2(sw / sl) : null,
      exBest1AvgPct: r3(mean(exBest1)),
      exWorst1AvgPct: r3(mean(exWorst1)),
      cap15Ablation: {
        avgNetPct: r3(mean(cap15Nets)),
        pfLogged: cl > 0 ? r2(cw / cl) : null,
        sumNetPct: r3(cap15Nets.reduce((a, b) => a + b, 0)),
      },
      byReason,
      byVenue: byEx,
    };
  }

  function buildReconciledRows(trades) {
    return trades.map((t) => {
      const m = matchedTradeSnap.get(t.id);
      const r4 = r4dById.get(t.id) || null;
      const slDistPct = r2(((t.initialStopLoss - t.entryPrice) / t.entryPrice) * 100);
      const holdMin = t.exitTime ? r2((Date.parse(t.exitTime) - Date.parse(t.entryTime)) / 60_000) : null;
      let matchInfo = { matched: false, cause: 'NO_PRE_ENTRY_SNAP_WITHIN_120S' };
      if (m) {
        const dec = decomposeNativeShort(m.snap, m.recTs);
        matchInfo = {
          matched: true,
          dtSec: r2(m.dtMs / 1000),
          liveState: m.liveEval?.stateCode,
          liveScore: m.liveEval?.shortScore ?? m.liveEval?.convictionScore,
          reevalState: dec.ev.state.code,
          reevalScore: dec.ev.shortScore,
          exactStoredStateMatch: m.liveEval?.stateCode === t.state,
          exactReevalStateMatch: dec.ev.state.code === t.state,
          scores: dec.scores,
          gates: dec.gates,
          atrPct: dec.metrics.atrPct,
          frBps: r2((m.snap.fundingRate || 0) * 10000),
          oiChg: r2(m.snap.oiChangePct),
          chg24: r2(m.snap.change24hPct),
          qv24: Math.round(m.snap.quoteVolume24h || 0),
          spotCvd: r2(m.snap.spotCvdSlope),
          perpCvd: r2(m.snap.perpCvdSlope),
          obiPct: r2(dec.metrics.obiPct),
          zScore: r2(dec.metrics.zScore),
          retailPct: r2(m.snap.retailLongRatioPct),
          topRatio: r3(m.snap.topTraderLongShortRatio),
          inAirPocket: dec.flags.inAirPocket,
          bosBearish: dec.flags.bosBearish,
          chochBearish: dec.flags.chochBearish,
          sfpHigh: dec.flags.sfpHigh,
          upperWickAbs: dec.flags.upperWickAbsorption,
          oiDivBear: dec.flags.oiDivergenceBearish,
        };
      }
      return {
        id: t.id,
        sym: t.symbol,
        venue: t.exchange,
        state: t.state,
        equityLike: isEquityLike(t.symbol),
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        initialStopLoss: t.initialStopLoss,
        slDistPct,
        tp1Filled: !!t.tp1Filled,
        exitReason: t.exitReason || 'OPEN',
        exitPrice: t.exitPrice ?? null,
        holdMin,
        netPnlPct: t.netPnlPct ?? null,
        crossVenue: r4
          ? {
              svStatus: r4.svStatus,
              bnStatus: r4.bnStatus,
              ambiguousBoundary: r4.ambiguousBoundary,
              cleanComparable: r4.cleanComparable,
              svFirstReason: r4.svFirstReason,
              bnFirstReason: r4.bnFirstReason,
              strictWickDiffPct: r4.strictWickDiffPct,
              cleanPxDiffPct: r4.cleanPxDiffPct,
            }
          : { note: t.exchange === 'BINANCE' ? 'NATIVE_BINANCE' : 'NOT_IN_R4D' },
        match: matchInfo,
      };
    });
  }

  const ssRows = buildReconciledRows(closedShorts.filter((t) => t.state === 'STRONG_SHORT'));
  const fsRows = buildReconciledRows(closedShorts.filter((t) => t.state === 'FLIP_SHORT'));
  const openRows = buildReconciledRows(openShorts);

  // Breakdown of unique SS forward 4h markouts by regime / funding / liquidity / equity
  function summarizeMarkoutGroup(items, labelFn) {
    const groups = {};
    for (const x of items) {
      const k = labelFn(x);
      if (!groups[k]) groups[k] = { n: 0, obs4h: 0, cen4h: 0, r4h: [], obs1h: 0, r1h: [], squeezeGe5: 0, dropLe5: 0 };
      const g = groups[k];
      g.n++;
      if (x.m1h?.ok) { g.obs1h++; g.r1h.push(x.m1h.shortRetPct); }
      if (x.m4h?.ok) {
        g.obs4h++;
        g.r4h.push(x.m4h.shortRetPct);
        if (x.m4h.maxAdvPct >= 5) g.squeezeGe5++;
        if (x.m4h.maxFavPct >= 5) g.dropLe5++;
      } else {
        g.cen4h++;
      }
    }
    const out = {};
    for (const [k, g] of Object.entries(groups)) {
      out[k] = {
        n: g.n,
        obs1h: g.obs1h,
        avg1hPct: r3(mean(g.r1h)),
        obs4h: g.obs4h,
        cen4h: g.cen4h,
        censorPct: pct(g.cen4h, g.n),
        avg4hPct: r3(mean(g.r4h)),
        wr4hPct: pct(g.r4h.filter((v) => v > 0).length, g.obs4h),
        squeezeGe5Pct: pct(g.squeezeGe5, g.obs4h),
        dropLe5Pct: pct(g.dropLe5, g.obs4h),
      };
    }
    return out;
  }

  // Verify R3 failed arms inventory (avoid repeating!)
  const r3Inventory = (r3Data.results || []).map((a) => ({
    armId: a.armId,
    executed: a.executed,
    wrPct: a.wrPct,
    avgPct: a.avgPct,
    dPF: a.mtm?.dPF ?? null,
    posMonths: a.posMonths,
    kill15: a.mtm?.kill15 ?? null,
  }));

  const scoreDiffsSorted = reevalParity.scoreDiffs.sort((a, b) => a - b);
  const out = {
    generatedAt: new Date().toISOString(),
    cutoffMs: CUTOFF_MS,
    cutoffIso: new Date(CUTOFF_MS).toISOString(),
    elapsedSec: r2((Date.now() - t0) / 1000),
    tapeProvenance: {
      files: tapeFiles.map((f) => path.basename(f)),
      totalCycles,
      skippedPostCutoff,
      parseErrors,
      totalRows,
      firstIso: new Date(firstTs).toISOString(),
      lastIso: new Date(lastTs).toISOString(),
      byVenue,
      missingCounts,
      missingPct: Object.fromEntries(Object.entries(missingCounts).map(([k, v]) => [k, pct(v, totalRows)])),
      liveStateCounts,
      uniqueVenueSymbols: timelineByKey.size,
    },
    reevalParity: {
      sampledRows: reevalParity.total,
      exactStatePct: pct(reevalParity.exactState, reevalParity.total),
      exactStateAndScorePct: pct(reevalParity.exactStateAndScore, reevalParity.total),
      scoreDiffMedian: median(scoreDiffsSorted),
      scoreDiffP05: quantile(scoreDiffsSorted, 0.05),
      scoreDiffP95: quantile(scoreDiffsSorted, 0.95),
      liveSS_reevalSS: reevalParity.liveSS_reevalSS,
      liveSS_reevalOther: reevalParity.liveSS_reevalOther,
      liveOther_reevalSS: reevalParity.liveOther_reevalSS,
    },
    waterfallSample1in5: wf,
    lastGateToStrongShort: lastGateToSS,
    flagFreqComparison: {
      sampleAllRows: wf.all,
      uniqueSSTransitions: ssTransitions.length,
      rows: Object.keys({ ...allFlagFreq, ...ssFlagFreq }).map((k) => ({
        flag: k,
        allPct: pct(allFlagFreq[k] || 0, wf.all),
        ssPct: pct(ssFlagFreq[k] || 0, ssTransitions.length),
      })),
    },
    episodesMeasurementOnly: {
      cleanDn5Count: cleanDn5.length,
      cleanDn3Count: cleanDn3.length,
      cleanUp5Count: cleanUp5.length,
      ssCaptureDn5: matchEpisodes(cleanDn5, ssUnique),
      ssCaptureDn3: matchEpisodes(cleanDn3, ssUnique),
      fsCaptureDn5: matchEpisodes(cleanDn5, fsUnique),
      ssOverlapUp5Squeeze: matchEpisodes(cleanUp5, ssUnique),
      ssUniqueCount: ssUnique.length,
      fsUniqueCount: fsUnique.length,
      ssAllTransitionsCount: ssTransitions.length,
      fsAllTransitionsCount: fsTransitions.length,
    },
    ssUniqueMarkouts: {
      overall: summarizeMarkoutGroup(ssUnique, () => 'ALL'),
      byVenue: summarizeMarkoutGroup(ssUnique, (x) => x.venue),
      byFunding: summarizeMarkoutGroup(ssUnique, (x) => x.frBps < -5 ? 'FR<-5bps' : x.frBps < 0 ? 'FR_-5..0' : x.frBps < 2 ? 'FR_0..2' : 'FR>=2bps'),
      byEquityLike: summarizeMarkoutGroup(ssUnique, (x) => x.equityLike ? 'EQUITY_PERP' : 'CRYPTO'),
      byTier: summarizeMarkoutGroup(ssUnique, (x) => x.tier),
      byChg24: summarizeMarkoutGroup(ssUnique, (x) => x.chg24 < -5 ? 'CHG<-5%' : x.chg24 < 5 ? 'CHG_-5..5%' : x.chg24 < 15 ? 'CHG_5..15%' : 'CHG>=15%'),
      byLastGate: summarizeMarkoutGroup(ssUnique, (x) => x.lastGate),
    },
    fsUniqueMarkouts: {
      overall: summarizeMarkoutGroup(fsUnique, () => 'ALL'),
      byVenue: summarizeMarkoutGroup(fsUnique, (x) => x.venue),
    },
    paperTradesSummary: {
      strongShort14: summarizeTradeCohort(closedShorts.filter((t) => t.state === 'STRONG_SHORT')),
      strongShortExEquity: summarizeTradeCohort(closedShorts.filter((t) => t.state === 'STRONG_SHORT' && !isEquityLike(t.symbol))),
      flipShort12: summarizeTradeCohort(closedShorts.filter((t) => t.state === 'FLIP_SHORT')),
      allShorts26: summarizeTradeCohort(closedShorts),
      openShortsCount: openShorts.length,
    },
    reconciledStrongShorts: ssRows,
    reconciledFlipShorts: fsRows,
    reconciledOpenShorts: openRows,
    r3FailedProxyInventory: {
      count: r3Inventory.length,
      priorMiningFlag: r3Data.priorMiningFlag,
      totalDn8Episodes: r3Data.totalDn8Episodes,
      waterfallSS: r3Data.waterfallSS,
      arms: r3Inventory,
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'sl1_01_audit.json'), JSON.stringify(out, null, 2));

  console.log('=== SL1-01 AUDIT COMPLETE ===');
  console.log(`Elapsed: ${out.elapsedSec}s | Cycles: ${totalCycles} (skipped post-08:28: ${skippedPostCutoff}) | Rows: ${totalRows}`);
  console.log(`Span: ${out.tapeProvenance.firstIso} -> ${out.tapeProvenance.lastIso}`);
  console.log('Venues:', out.tapeProvenance.byVenue);
  console.log('Missing%:', out.tapeProvenance.missingPct);
  console.log('Reeval parity:', out.reevalParity);
  console.log('Waterfall (1-in-5 sample):', JSON.stringify(wf));
  console.log('Last gate -> SS:', JSON.stringify(lastGateToSS));
  console.log('Episodes & Capture:', JSON.stringify(out.episodesMeasurementOnly, null, 2));
  console.log('SS Unique Markouts overall:', out.ssUniqueMarkouts.overall);
  console.log('SS Unique byFunding:', out.ssUniqueMarkouts.byFunding);
  console.log('SS Unique byEquity:', out.ssUniqueMarkouts.byEquityLike);
  console.log('Paper SS (14):', JSON.stringify(out.paperTradesSummary.strongShort14));
  console.log('Paper SS ex-equity:', JSON.stringify(out.paperTradesSummary.strongShortExEquity));
  console.log('Paper FS (12):', JSON.stringify(out.paperTradesSummary.flipShort12));
  console.log('Matched closed SS:', ssRows.filter((r) => r.match.matched).length + '/' + ssRows.length,
    'exactStored:', ssRows.filter((r) => r.match.exactStoredStateMatch).length,
    'exactReeval:', ssRows.filter((r) => r.match.exactReevalStateMatch).length);
  console.log('Matched closed FS:', fsRows.filter((r) => r.match.matched).length + '/' + fsRows.length,
    'exactStored:', fsRows.filter((r) => r.match.exactStoredStateMatch).length,
    'exactReeval:', fsRows.filter((r) => r.match.exactReevalStateMatch).length);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runAudit().catch((e) => { console.error(e); process.exit(1); });
}
