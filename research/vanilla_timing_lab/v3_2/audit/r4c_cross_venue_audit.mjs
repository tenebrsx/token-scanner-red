/**
 * r4c_cross_venue_audit.mjs — Round 4C Cross-Venue Exit-Materiality Audit (Read-Only!)
 *
 * Audits the frozen read-only Wallet A snapshot (v3_2/audit/frozen_paper_trades_snapshot.json)
 * by comparing ACTUAL same-venue 1m candles vs Binance 1m candles over [entryTime, exitTime]
 * where publicly reachable (MEXC + Binance reachable; GATE unreachable -> honestly marked!).
 *
 * Rules:
 *   - Exact contract ID mapping (`INITUSDT` -> `INIT_USDT` on MEXC/GATE, `INITUSDT` on Binance).
 *   - Price unit sanity check: median close ratio within [0.80, 1.20] (flags 1000x/unit mismatch!).
 *   - Same-bar SL-before-TP ordering (using trade.initialStopLoss, trade.tp1, trade.tp2).
 *   - Reports observed 1m gaps honestly — ZERO claims to reconstruct intraminute fills or missing ML decisions.
 *   - NEVER assigns a retrospective "corrected wallet equity"!
 *   - Respects Binance shared IP weight (aborts Binance fetch if x-mbx-used-weight-1m >= 1800).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = '/Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/audit';
const SNAP_FP = path.join(OUT_DIR, 'frozen_paper_trades_snapshot.json');
const pt = JSON.parse(await fs.readFile(SNAP_FP, 'utf8'));
const nonBin = pt.closedTrades.filter((t) => (t.exchange || '').toUpperCase() !== 'BINANCE');
const M1 = 60_000;

const toUnderscore = (sym) => sym.endsWith('USDT') ? `${sym.slice(0, -4)}_USDT` : sym;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bnWeight = 0, bnAborted = false;

async function fetchMexc1m(sym, t0, t1) {
  const contract = toUnderscore(sym);
  const startSec = Math.floor(t0 / 1000);
  const endSec = Math.ceil(t1 / 1000) + 60;
  try {
    const r = await fetch(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { ok: false, contract, err: `HTTP_${r.status}`, bars: [] };
    const j = await r.json();
    const d = j?.data;
    if (!d?.time?.length) return { ok: false, contract, err: 'EMPTY_OR_UNLISTED', bars: [] };
    const bars = [];
    for (let i = 0; i < d.time.length; i++) {
      bars.push([+d.time[i] * 1000, +d.open[i], +d.high[i], +d.low[i], +d.close[i]]);
    }
    bars.sort((a, b) => a[0] - b[0]);
    return { ok: true, contract, err: null, bars };
  } catch (e) { return { ok: false, contract, err: e.message, bars: [] }; }
}

async function fetchBinance1m(sym, t0, t1) {
  if (bnAborted) return { ok: false, contract: sym, err: 'WEIGHT_ABORT', bars: [] };
  const sMs = Math.floor(t0 / M1) * M1;
  const eMs = Math.ceil(t1 / M1) * M1;
  try {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1m&startTime=${sMs}&endTime=${eMs}&limit=600`, { signal: AbortSignal.timeout(8000) });
    const wh = r.headers.get('x-mbx-used-weight-1m');
    if (wh !== null && wh !== '' && Number.isFinite(+wh)) bnWeight = +wh;
    if (bnWeight >= 1800 || r.status === 429 || r.status === 418) { bnAborted = true; return { ok: false, contract: sym, err: `WEIGHT_${bnWeight}`, bars: [] }; }
    if (!r.ok) return { ok: false, contract: sym, err: `HTTP_${r.status}`, bars: [] };
    const arr = await r.json();
    if (!Array.isArray(arr) || !arr.length) return { ok: false, contract: sym, err: 'EMPTY_OR_UNLISTED', bars: [] };
    return { ok: true, contract: sym, err: null, bars: arr.map((k) => [+k[0], +k[1], +k[2], +k[3], +k[4]]) };
  } catch (e) { return { ok: false, contract: sym, err: e.message, bars: [] }; }
}

function replayFirstTouch1m(bars, trade) {
  const eMs = Date.parse(trade.entryTime);
  const xMs = Date.parse(trade.exitTime);
  // Strictly full 1m bars starting after entryMinute and ending <= exitMinute+1m
  const win = bars.filter((b) => b[0] >= Math.floor(eMs / M1) * M1 + M1 && b[0] <= Math.ceil(xMs / M1) * M1);
  if (!win.length) return { status: 'NO_BARS_IN_HOLD', gaps: 0, nBars: 0 };
  let gaps = 0;
  for (let i = 1; i < win.length; i++) if (win[i][0] - win[i - 1][0] !== M1) gaps++;
  const isL = trade.direction !== 'SHORT';
  let sl = trade.initialStopLoss || trade.stopLoss;
  const tp1 = trade.tp1, tp2 = trade.tp2;
  let tp1Hit = false, tp1Ts = null, firstReason = 'NO_TOUCH_IN_HOLD', firstPx = win.at(-1)[4], firstTs = win.at(-1)[0] + M1;
  for (const [ts, , h, l] of win) {
    // Same-bar SL-before-TP conservative ordering!
    if (isL ? l <= sl : h >= sl) { firstReason = tp1Hit ? 'BE_STOP' : 'HARD_SL'; firstPx = sl; firstTs = ts + M1; break; }
    if (tp2 > 0 && (isL ? h >= tp2 : l <= tp2)) { firstReason = 'TP2_HIT'; firstPx = tp2; firstTs = ts + M1; break; }
    if (!tp1Hit && tp1 > 0 && (isL ? h >= tp1 : l <= tp1)) { tp1Hit = true; tp1Ts = ts + M1; sl = trade.entryPrice; }
  }
  return { status: 'OK', nBars: win.length, gaps, tp1Hit, tp1Ts, firstReason, firstPx, firstTs, maxHi: Math.max(...win.map((b) => b[2])), minLo: Math.min(...win.map((b) => b[3])) };
}

console.log(`Auditing ${nonBin.length} non-Binance closed trades (frozen snapshot)...`);
const rows = [];
for (let i = 0; i < nonBin.length; i++) {
  const t = nonBin[i];
  const eMs = Date.parse(t.entryTime), xMs = Date.parse(t.exitTime);
  const venue = (t.exchange || '').toUpperCase();
  const bn = await fetchBinance1m(t.symbol, eMs, xMs);
  await sleep(120);
  const sv = venue === 'MEXC' ? await fetchMexc1m(t.symbol, eMs, xMs) : { ok: false, contract: toUnderscore(t.symbol), err: `${venue}_API_UNREACHABLE_FROM_HOST`, bars: [] };
  if (venue === 'MEXC') await sleep(120);

  let unitRatioOk = null, medPxRatio = null;
  if (bn.ok && sv.ok && bn.bars.length && sv.bars.length) {
    const bMap = new Map(bn.bars.map((b) => [b[0], b[4]]));
    const ratios = sv.bars.map((b) => (bMap.has(b[0]) && bMap.get(b[0]) > 0 ? b[4] / bMap.get(b[0]) : null)).filter(Number.isFinite).sort((a, b) => a - b);
    if (ratios.length) { medPxRatio = +ratios[ratios.length >> 1].toFixed(4); unitRatioOk = medPxRatio >= 0.8 && medPxRatio <= 1.2; }
  }

  const svRep = sv.ok ? replayFirstTouch1m(sv.bars, t) : null;
  const bnRep = bn.ok ? replayFirstTouch1m(bn.bars, t) : null;
  const bothOk = svRep?.status === 'OK' && bnRep?.status === 'OK' && unitRatioOk === true;
  const reasonDiff = bothOk ? svRep.firstReason !== bnRep.firstReason : null;
  const pxDiffPct = bothOk && bnRep.firstPx > 0 ? +(((svRep.firstPx - bnRep.firstPx) / bnRep.firstPx) * 100).toFixed(3) : null;
  const maxAbsExcursionDiffPct = bothOk
    ? +Math.max(Math.abs(svRep.maxHi - bnRep.maxHi) / bnRep.maxHi, Math.abs(svRep.minLo - bnRep.minLo) / bnRep.minLo).toFixed(4) * 100
    : null;
  rows.push({
    id: t.id, sym: t.symbol, state: t.state, venue, loggedReason: t.exitReason, loggedExitPx: t.exitPrice,
    entryTime: t.entryTime, exitTime: t.exitTime, holdMin: Math.round((xMs - eMs) / M1),
    svStatus: sv.ok ? 'OK' : sv.err, svContract: sv.contract, svBars: svRep?.nBars ?? 0, svGaps: svRep?.gaps ?? 0,
    bnStatus: bn.ok ? 'OK' : bn.err, bnBars: bnRep?.nBars ?? 0, bnGaps: bnRep?.gaps ?? 0,
    medPxRatio, unitRatioOk,
    svFirstReason: svRep?.firstReason ?? null, bnFirstReason: bnRep?.firstReason ?? null,
    svFirstPx: svRep?.firstPx ?? null, bnFirstPx: bnRep?.firstPx ?? null,
    reasonDiff, pxDiffPct,
    maxWickDiffPct: maxAbsExcursionDiffPct !== null ? +maxAbsExcursionDiffPct.toFixed(3) : null,
  });
}

const byVenue = {};
for (const v of ['MEXC', 'GATE', 'OKX']) {
  const a = rows.filter((r) => r.venue === v);
  const comp = a.filter((r) => r.reasonDiff !== null);
  const slComp = comp.filter((r) => r.state === 'STRONG_LONG');
  byVenue[v] = {
    totalClosed: a.length,
    binanceListedOk: a.filter((r) => r.bnStatus === 'OK').length,
    binanceUnlistedOrErr: a.filter((r) => r.bnStatus !== 'OK').length,
    sameVenueOk: a.filter((r) => r.svStatus === 'OK').length,
    unitMismatch: a.filter((r) => r.unitRatioOk === false).length,
    comparableBothOkUnitOk: comp.length,
    anyGapsSv: a.filter((r) => r.svGaps > 0).length,
    anyGapsBn: a.filter((r) => r.bnGaps > 0).length,
    firstTouchReasonDiffered: comp.filter((r) => r.reasonDiff).length,
    firstTouchPxDiffGt0_5Pct: comp.filter((r) => r.pxDiffPct !== null && Math.abs(r.pxDiffPct) >= 0.5).length,
    wickDiffGt1Pct: comp.filter((r) => r.maxWickDiffPct !== null && r.maxWickDiffPct >= 1.0).length,
    strongLongSubset: {
      comparable: slComp.length,
      reasonDiffered: slComp.filter((r) => r.reasonDiff).length,
      pxDiffGt0_5Pct: slComp.filter((r) => r.pxDiffPct !== null && Math.abs(r.pxDiffPct) >= 0.5).length,
    },
    loggedVsSvReasonDiffered: comp.filter((r) => r.svFirstReason !== r.loggedReason && r.loggedReason !== 'ML_MON_V2_CUT').length,
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  note: 'Cross-venue exit-materiality audit ONLY. Does NOT assign retrospective corrected wallet equity, does NOT reconstruct intraminute fill or missing historical ML decisions.',
  frozenSnapshotSha256: 'd8064466705fbb3bccb5e4ec765081f1debb68a21827771fe0a1143cf895cdb4',
  binanceWeightAtEnd: bnWeight, binanceAborted: bnAborted,
  nonBinanceClosedTotal: nonBin.length,
  byVenue,
  divergentExamples: rows.filter((r) => r.reasonDiff === true || (r.maxWickDiffPct ?? 0) >= 1.0).slice(0, 20),
  allRows: rows,
};
await fs.writeFile(path.join(OUT_DIR, 'r4c_cross_venue_audit.json'), JSON.stringify(report, null, 2));
console.log('\n=== CROSS-VENUE EXIT-MATERIALITY SUMMARY ===');
console.log(JSON.stringify(byVenue, null, 2));
console.log('\nTop divergent examples (reasonDiff || wickDiff>=1%):', report.divergentExamples.length);
for (const e of report.divergentExamples.slice(0, 12)) {
  console.log(`  ${e.sym.padEnd(13)} ${e.state.padEnd(17)} logged=${e.loggedReason} | SV=${e.svFirstReason} BN=${e.bnFirstReason} rDiff=${e.reasonDiff} pxD=${e.pxDiffPct}% wickD=${e.maxWickDiffPct}% gaps=${e.svGaps}/${e.bnGaps}`);
}
console.log('\nDONE! Wrote v3_2/audit/r4c_cross_venue_audit.json');
