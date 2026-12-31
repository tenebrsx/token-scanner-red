/**
 * r4d_strict_cross_venue_audit.mjs — Round 4D Strict Full-Bar Cross-Venue Exit Audit
 *
 * Fixes Round 4C's `ceil(exitTime)` boundary leak:
 *   - Uses STRICT full closed 1m bars ONLY: `barOpenTs >= ceil(entryTime / M1) * M1`
 *     AND `barCloseTs = barOpenTs + M1 <= exitTime`!
 *   - Flags any trade whose entry or exit falls inside a partial boundary minute (or where
 *     the logged exit sits outside strict full-bar range) separately as `AMBIGUOUS_BOUNDARY_BAR`.
 *   - Saves ALL raw fetched same-venue + Binance 1m OHLC bars + observedWallMs to
 *     `v3_3/audit/raw_venue_1m_bars.jsonl` for 100% offline repeatability!
 *   - NEVER assigns a retrospective "corrected wallet equity".
 */
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';

const SNAP_FP = '/Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/audit/frozen_paper_trades_snapshot.json';
const OUT_DIR = '/Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/audit';
await fs.mkdir(OUT_DIR, { recursive: true });
const rawOut = createWriteStream(path.join(OUT_DIR, 'raw_venue_1m_bars.jsonl'));

const pt = JSON.parse(await fs.readFile(SNAP_FP, 'utf8'));
const nonBin = pt.closedTrades.filter((t) => (t.exchange || '').toUpperCase() !== 'BINANCE');
const M1 = 60_000;
const toUnderscore = (sym) => (sym.endsWith('USDT') ? `${sym.slice(0, -4)}_USDT` : sym);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bnWeight = 0, bnAborted = false;

async function fetchMexc1m(sym, t0, t1) {
  const contract = toUnderscore(sym);
  const startSec = Math.floor(t0 / 1000) - 60;
  const endSec = Math.ceil(t1 / 1000) + 60;
  const obsWallMs = Date.now();
  try {
    const r = await fetch(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { ok: false, contract, obsWallMs, err: `HTTP_${r.status}`, bars: [] };
    const d = (await r.json())?.data;
    if (!d?.time?.length) return { ok: false, contract, obsWallMs, err: 'EMPTY_OR_UNLISTED', bars: [] };
    const bars = [];
    for (let i = 0; i < d.time.length; i++) {
      bars.push([+d.time[i] * 1000, +d.open[i], +d.high[i], +d.low[i], +d.close[i], +(d.vol?.[i] ?? 0)]);
    }
    bars.sort((a, b) => a[0] - b[0]);
    return { ok: true, contract, obsWallMs, err: null, bars };
  } catch (e) { return { ok: false, contract, obsWallMs, err: e.message, bars: [] }; }
}

async function fetchBinance1m(sym, t0, t1) {
  const obsWallMs = Date.now();
  if (bnAborted) return { ok: false, contract: sym, obsWallMs, err: 'WEIGHT_ABORT', bars: [] };
  const sMs = Math.floor(t0 / M1) * M1 - M1;
  const eMs = Math.ceil(t1 / M1) * M1 + M1;
  try {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1m&startTime=${sMs}&endTime=${eMs}&limit=600`, { signal: AbortSignal.timeout(8000) });
    const wh = r.headers.get('x-mbx-used-weight-1m');
    if (wh !== null && wh !== '' && Number.isFinite(+wh)) bnWeight = +wh;
    if (bnWeight >= 1800 || r.status === 429 || r.status === 418) { bnAborted = true; return { ok: false, contract: sym, obsWallMs, err: `WEIGHT_${bnWeight}`, bars: [] }; }
    if (!r.ok) return { ok: false, contract: sym, obsWallMs, err: `HTTP_${r.status}`, bars: [] };
    const arr = await r.json();
    if (!Array.isArray(arr) || !arr.length) return { ok: false, contract: sym, obsWallMs, err: 'EMPTY_OR_UNLISTED', bars: [] };
    return { ok: true, contract: sym, obsWallMs, err: null, bars: arr.map((k) => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]) };
  } catch (e) { return { ok: false, contract: sym, obsWallMs, err: e.message, bars: [] }; }
}

function replayStrictFullBars(bars, trade) {
  const eMs = Date.parse(trade.entryTime);
  const xMs = Date.parse(trade.exitTime);
  const firstFullOpen = Math.ceil(eMs / M1) * M1; // excludes partial entry minute!
  const lastFullClose = Math.floor(xMs / M1) * M1; // STRICT barCloseTs <= exitTime!
  const strict = bars.filter((b) => b[0] >= firstFullOpen && b[0] + M1 <= lastFullClose);
  // Boundary partial bars (touching entryTime or exitTime!)
  const entryBoundBar = bars.find((b) => b[0] < eMs && b[0] + M1 > eMs) || null;
  const exitBoundBar = bars.find((b) => b[0] < xMs && b[0] + M1 > xMs) || null;

  const isL = trade.direction !== 'SHORT';
  const origSl = trade.initialStopLoss || trade.stopLoss;
  const tp1 = trade.tp1, tp2 = trade.tp2;
  const touchesAny = (b, slPx) => b && ((isL ? b[3] <= slPx : b[2] >= slPx) || (tp1 > 0 && (isL ? b[2] >= tp1 : b[3] <= tp1)) || (tp2 > 0 && (isL ? b[2] >= tp2 : b[3] <= tp2)));

  let gaps = 0;
  for (let i = 1; i < strict.length; i++) if (strict[i][0] - strict[i - 1][0] !== M1) gaps++;

  let sl = origSl, tp1Hit = false, firstReason = 'NO_TOUCH_IN_STRICT_FULL_BARS', firstPx = strict.length ? strict.at(-1)[4] : null;
  for (const [, , h, l] of strict) {
    if (isL ? l <= sl : h >= sl) { firstReason = tp1Hit ? 'BE_STOP' : 'HARD_SL'; firstPx = sl; break; }
    if (tp2 > 0 && (isL ? h >= tp2 : l <= tp2)) { firstReason = 'TP2_HIT'; firstPx = tp2; break; }
    if (!tp1Hit && tp1 > 0 && (isL ? h >= tp1 : l <= tp1)) { tp1Hit = true; sl = trade.entryPrice; }
  }
  const boundaryAmbiguous = Boolean(touchesAny(entryBoundBar, origSl) || (firstReason === 'NO_TOUCH_IN_STRICT_FULL_BARS' && touchesAny(exitBoundBar, sl)));
  return {
    status: strict.length ? 'OK' : 'NO_STRICT_FULL_BARS',
    nStrictBars: strict.length, gaps,
    firstReason, firstPx, boundaryAmbiguous,
    entryBoundTouched: touchesAny(entryBoundBar, origSl),
    exitBoundTouched: touchesAny(exitBoundBar, sl),
    maxHi: strict.length ? Math.max(...strict.map((b) => b[2])) : null,
    minLo: strict.length ? Math.min(...strict.map((b) => b[3])) : null,
  };
}

const rows = [];
for (const t of nonBin) {
  const eMs = Date.parse(t.entryTime), xMs = Date.parse(t.exitTime);
  const venue = (t.exchange || '').toUpperCase();
  const bn = await fetchBinance1m(t.symbol, eMs, xMs); await sleep(110);
  const sv = venue === 'MEXC' ? await fetchMexc1m(t.symbol, eMs, xMs) : { ok: false, contract: toUnderscore(t.symbol), obsWallMs: Date.now(), err: `${venue}_UNREACHABLE_FROM_HOST`, bars: [] };
  if (venue === 'MEXC') await sleep(110);

  // Persist RAW OHLC bars + observed wall times for offline repeatability!
  rawOut.write(JSON.stringify({ tradeId: t.id, sym: t.symbol, tradeVenue: venue, entryTime: t.entryTime, exitTime: t.exitTime, sv: { ok: sv.ok, contract: sv.contract, obsWallMs: sv.obsWallMs, err: sv.err, bars: sv.bars }, bn: { ok: bn.ok, contract: bn.contract, obsWallMs: bn.obsWallMs, err: bn.err, bars: bn.bars } }) + '\n');

  let unitOk = null, medRatio = null;
  if (bn.ok && sv.ok && bn.bars.length && sv.bars.length) {
    const bm = new Map(bn.bars.map((b) => [b[0], b[4]]));
    const rs = sv.bars.map((b) => (bm.has(b[0]) && bm.get(b[0]) > 0 ? b[4] / bm.get(b[0]) : null)).filter(Number.isFinite).sort((a, b) => a - b);
    if (rs.length) { medRatio = +rs[rs.length >> 1].toFixed(4); unitOk = medRatio >= 0.8 && medRatio <= 1.2; }
  }
  const svR = sv.ok ? replayStrictFullBars(sv.bars, t) : null;
  const bnR = bn.ok ? replayStrictFullBars(bn.bars, t) : null;
  const bothOk = svR?.status === 'OK' && bnR?.status === 'OK' && unitOk === true;
  const ambiguous = Boolean(svR?.boundaryAmbiguous || bnR?.boundaryAmbiguous);
  const cleanComparable = bothOk && !ambiguous;
  rows.push({
    id: t.id, sym: t.symbol, state: t.state, venue, loggedReason: t.exitReason,
    svStatus: sv.ok ? 'OK' : sv.err, bnStatus: bn.ok ? 'OK' : bn.err, unitOk, medRatio,
    svStrictBars: svR?.nStrictBars ?? 0, bnStrictBars: bnR?.nStrictBars ?? 0,
    svGaps: svR?.gaps ?? 0, bnGaps: bnR?.gaps ?? 0,
    svFirstReason: svR?.firstReason ?? null, bnFirstReason: bnR?.firstReason ?? null,
    svFirstPx: svR?.firstPx ?? null, bnFirstPx: bnR?.firstPx ?? null,
    ambiguousBoundary: ambiguous,
    cleanComparable,
    cleanReasonDiff: cleanComparable ? svR.firstReason !== bnR.firstReason : null,
    cleanPxDiffPct: cleanComparable && bnR.firstPx > 0 ? +(((svR.firstPx - bnR.firstPx) / bnR.firstPx) * 100).toFixed(3) : null,
    strictWickDiffPct: bothOk && bnR.maxHi > 0 && bnR.minLo > 0
      ? +(Math.max(Math.abs(svR.maxHi - bnR.maxHi) / bnR.maxHi, Math.abs(svR.minLo - bnR.minLo) / bnR.minLo) * 100).toFixed(3)
      : null,
  });
}
await new Promise((r) => rawOut.end(r));

const byVenue = {};
for (const v of ['MEXC', 'GATE', 'OKX']) {
  const a = rows.filter((r) => r.venue === v);
  const both = a.filter((r) => r.cleanReasonDiff !== null || r.ambiguousBoundary && r.svStatus === 'OK' && r.bnStatus === 'OK' && r.unitOk);
  const clean = a.filter((r) => r.cleanComparable);
  const slClean = clean.filter((r) => r.state === 'STRONG_LONG');
  byVenue[v] = {
    totalClosed: a.length,
    sameVenueOk: a.filter((r) => r.svStatus === 'OK').length,
    binanceOk: a.filter((r) => r.bnStatus === 'OK').length,
    ambiguousBoundaryCount: a.filter((r) => r.ambiguousBoundary).length,
    cleanStrictFullBarComparable: clean.length,
    cleanReasonDiffered: clean.filter((r) => r.cleanReasonDiff).length,
    cleanPxDiffGt0_5Pct: clean.filter((r) => r.cleanPxDiffPct !== null && Math.abs(r.cleanPxDiffPct) >= 0.5).length,
    strongLongClean: { n: slClean.length, reasonDiffered: slClean.filter((r) => r.cleanReasonDiff).length, pxDiffGt0_5Pct: slClean.filter((r) => r.cleanPxDiffPct !== null && Math.abs(r.cleanPxDiffPct) >= 0.5).length },
    strictWickDiffGt1Pct: both.filter((r) => (r.strictWickDiffPct ?? 0) >= 1.0).length,
  };
}

await fs.writeFile(path.join(OUT_DIR, 'r4d_strict_cross_venue_audit.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  rule: 'STRICT full closed 1m bars only: barOpenTs >= ceil(entryTime/M1)*M1 AND barCloseTs <= floor(exitTime/M1)*M1. Partial boundary touches labeled AMBIGUOUS_BOUNDARY_BAR. Raw OHLC saved in raw_venue_1m_bars.jsonl.',
  binanceWeightAtEnd: bnWeight, binanceAborted: bnAborted, byVenue,
  cleanDivergences: rows.filter((r) => r.cleanReasonDiff === true),
  ambiguousExamples: rows.filter((r) => r.ambiguousBoundary).slice(0, 15),
  allRows: rows,
}, null, 2));
console.log('=== ROUND 4D STRICT FULL-BAR CROSS-VENUE AUDIT ===');
console.log(JSON.stringify(byVenue, null, 2));
console.log('\nClean strict full-bar divergences:');
for (const d of rows.filter((r) => r.cleanReasonDiff === true)) {
  console.log(`  ${d.sym.padEnd(13)} ${d.state.padEnd(16)} SV=${d.svFirstReason} BN=${d.bnFirstReason} pxD=${d.cleanPxDiffPct}% wickD=${d.strictWickDiffPct}%`);
}
console.log('\nDONE! Wrote v3_3/audit/r4d_strict_cross_venue_audit.json + raw_venue_1m_bars.jsonl');
