/**
 * FORENSIC AUDIT OF OUR OWN `antiCheatEngine.js` & `6M` GAUNTLET
 * Checks every single hidden leak, missing-data hole, funding interval mismatch,
 * bookDepth zero-band rejection, single-coin concentration, and margin/leverage peak!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { runAntiCheatSimulation } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const FUND_DIRS = [
  `${BASE}/token_scanner_90d_oos/funding`,
  `${BASE}/token_scanner_90d/funding`,
  `${BASE}/token_scanner_2026_h1/funding`,
  `${BASE}/unseen_2025_2026_listings/funding`
];
const SYMS = [
  'ETHUSDT','SOLUSDT','ZECUSDT','HYPEUSDT','XRPUSDT','WLDUSDT','LABUSDT','BNBUSDT','DOGEUSDT','NEARUSDT',
  'SLXUSDT','STGUSDT','UBUSDT','OPGUSDT','EPICUSDT','TACUSDT','BLESSUSDT','EIGENUSDT','AXSUSDT','DYDXUSDT'
];
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const START_MS = Date.parse('2026-07-15T00:00:00Z');
const END_MS = Date.parse('2026-12-25T23:59:00Z');

async function main() {
  // 1. Audit Funding Coverage & REAL Settlement Interval (1h / 4h / 8h!) across ALL 20 coins!
  const set = new Set(SYMS);
  const fundMap = new Map();
  for (const dir of FUND_DIRS) {
    let files = []; try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      if (!set.has(sym)) continue;
      if (!fundMap.has(sym)) fundMap.set(sym, new Map());
      try {
        for (const x of JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))) {
          const ts = x.time ?? x[0], rt = Number(x.rate ?? x[1]);
          if (Number.isFinite(ts) && Number.isFinite(rt)) {
            fundMap.get(sym).set(Math.round(ts / HOUR_MS) * HOUR_MS, rt);
          }
        }
      } catch {}
    }
  }

  console.log('=== 1. FUNDING COVERAGE & SETTLEMENT INTERVAL AUDIT (2026-07-15..2026-12-25 = 164d) ===');
  let non8hCoins = 0, missingFundCoins = 0, totalEvents = 0, skippedNon8h = 0;
  for (const s of SYMS) {
    const m = fundMap.get(s) || new Map();
    const inWin = [...m.entries()].filter(([ts]) => ts >= START_MS && ts <= END_MS).sort((a, b) => a[0] - b[0]);
    const diffs = [];
    for (let i = 1; i < inWin.length; i++) diffs.push((inWin[i][0] - inWin[i - 1][0]) / HOUR_MS);
    const medInt = diffs.length ? diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)] : 0;
    const expected = medInt > 0 ? Math.round((164 * 24) / medInt) : 492;
    const cov = expected > 0 ? (inWin.length / expected) * 100 : 0;
    const off8h = inWin.filter(([ts]) => ts % (8 * HOUR_MS) !== 0).length;
    totalEvents += inWin.length;
    skippedNon8h += off8h;
    if (medInt > 0 && medInt !== 8) non8hCoins++;
    if (cov < 90) missingFundCoins++;
    if (medInt !== 8 || cov < 95 || off8h > 0) {
      console.log(`  [FLAG] ${s.padEnd(11)} events=${String(inWin.length).padStart(4)}/${String(expected).padStart(4)} (${cov.toFixed(0)}%) | medInterval=${medInt}h | SKIPPED off-8h=${off8h} (${inWin.length ? ((off8h/inWin.length)*100).toFixed(0) : 0}%)`);
    }
  }
  console.log(`  Summary: total in-window events=${totalEvents} | SKIPPED by \`ts % 8h === 0\` = ${skippedNon8h} (${((skippedNon8h / Math.max(1, totalEvents)) * 100).toFixed(1)}%) | non-8h coins=${non8hCoins}/20 | <90% cov coins=${missingFundCoins}/20`);

  // 2. Audit `bookDepth` zero-bands, gaps, and exact `rej` causes across all 20 cached symbols!
  console.log('\n=== 2. BOOK-DEPTH ZERO-BANDS & DATA QUALITY AUDIT (2026-07-01..2026-12-25) ===');
  const timelines = new Map();
  let totalZeroBid1 = 0, totalZeroAsk1 = 0, totalNoBook = 0, totalZeroPx = 0, totalMaxGapMin = 0;
  for (const s of SYMS) {
    const full = await loadHighFidelitySymbol(s, START_DAY, END_DAY, { concurrency: 6, includeBook: true });
    let zb1 = 0, za1 = 0, nb = 0, zp = 0, maxGap = 0, thin02 = 0;
    const slim = new Array(full.length);
    for (let i = 0; i < full.length; i++) {
      const f = full[i];
      if (!f.hasBook) nb++;
      else {
        if (!(f.bid1Usd > 0)) zb1++;
        if (!(f.ask1Usd > 0)) za1++;
        if (f.bid02Usd < 5000 || f.ask02Usd < 5000) thin02++;
      }
      if (!(f.o > 0 && f.c > 0 && f.markC > 0)) zp++;
      if (i > 0) { const g = (f.ts - full[i - 1].ts) / 60_000; if (g > maxGap) maxGap = g; }
      slim[i] = { ts: f.ts, o: f.o, h: f.h, c: f.c, markH: f.markH, markC: f.markC, hasBook: f.hasBook, bid02Usd: f.bid02Usd, ask02Usd: f.ask02Usd, bid1Usd: f.bid1Usd, ask1Usd: f.ask1Usd, bid5Usd: f.bid5Usd, ask5Usd: f.ask5Usd, takerImb1m: f.takerImb1m, hasMetrics: f.hasMetrics, topPosLS: f.topPosLS, globalAcctLS: f.globalAcctLS };
    }
    timelines.set(s, slim);
    totalZeroBid1 += zb1; totalZeroAsk1 += za1; totalNoBook += nb; totalZeroPx += zp; if (maxGap > totalMaxGapMin) totalMaxGapMin = maxGap;
    if (zb1 > 0 || za1 > 0 || nb > 100 || zp > 0 || maxGap > 1 || thin02 > 10_000) {
      console.log(`  [FLAG] ${s.padEnd(11)} noBook=${nb} zeroBid1=${zb1} zeroAsk1=${za1} zeroPx=${zp} maxGap=${maxGap}m thin±0.2%(<$5k)=${((thin02/full.length)*100).toFixed(0)}%`);
    }
  }
  console.log(`  Totals: noBook=${totalNoBook} zeroBid1=${totalZeroBid1} zeroAsk1=${totalZeroAsk1} zeroPx=${totalZeroPx} maxGap=${totalMaxGapMin}m`);

  // 3. Measure EXACT Single-Coin PnL Contribution & True Funding Fix (ALL settlements, not % 8h!)
  const pcvdScore = (v) => v.rollingMean(14 * 1440, 'takerImb1m');
  const makeStrat = (fn, topK) => ({ view }) => {
    const scored = [];
    for (const [sym, v] of Object.entries(view)) { const sc = fn(v); if (Number.isFinite(sc)) scored.push([sc, sym]); }
    if (scored.length < topK * 2 + 2) return [];
    scored.sort((a, b) => a[0] - b[0]);
    const wt = 0.5 / topK;
    return [
      ...scored.slice(0, topK).map(([, s]) => ({ symbol: s, targetWeight: -wt })),
      ...scored.slice(-topK).map(([, s]) => ({ symbol: s, targetWeight: wt }))
    ];
  };

  // Track exact per-symbol gross PnL + peak gross leverage + true missed non-8h funding on PCVD q10 (2L/2S 72h)!
  const coinTrades = new Map();
  let missedNon8hFundEstimate = 0;
  let peakNotionalRatio = 0;
  const simRes = runAntiCheatSimulation({
    timelines, fundingMap: fundMap, startTs: START_MS, endTs: END_MS,
    initialEquity: 10_000, takerFeeBps: 5, execLatencyMin: 1, stopTrigger: 'mark', shortStopPct: 0.60, maxBookBandPct: 0.25,
    rebalanceEveryMin: 4320, onRebalance: makeStrat(pcvdScore, 2),
    onAuditEvent: (e) => {
      if (!coinTrades.has(e.sym)) coinTrades.set(e.sym, { fills: 0, notional: 0, fee: 0, slipAvg: [] });
      const ct = coinTrades.get(e.sym); ct.fills++; ct.notional += e.notional; ct.fee += e.feeUsd; ct.slipAvg.push(e.slipBps);
    }
  });
  // Exact per-coin PnL replay (track positions from audit events + actual 100% funding incl 4h/1h!)
  console.log('\n=== 3. PCVD q10 (2L/2S, 72h) PER-COIN EXPOSURE & REAL FUNDING DIAGNOSTIC ===');
  const pos = new Map();
  let rejCashCheck = 0, exactFundAll = 0;
  const perCoinPnl = new Map();
  const events = [];
  runAntiCheatSimulation({
    timelines, fundingMap: fundMap, startTs: START_MS, endTs: END_MS,
    initialEquity: 10_000, takerFeeBps: 5, execLatencyMin: 1, stopTrigger: 'mark', shortStopPct: 0.60, maxBookBandPct: 0.25,
    rebalanceEveryMin: 4320, onRebalance: makeStrat(pcvdScore, 2),
    onAuditEvent: (e) => events.push(e)
  });
  const byTsEv = new Map();
  for (const e of events) { if (!byTsEv.has(e.ts)) byTsEv.set(e.ts, []); byTsEv.get(e.ts).push(e); }
  const evIdx = new Map();
  for (const s of SYMS) evIdx.set(s, new Map(timelines.get(s).map((f) => [f.ts, f])));
  for (let ts = START_MS; ts <= END_MS; ts += 60_000) {
    for (const e of byTsEv.get(ts) || []) {
      const c = pos.get(e.sym) || { qty: 0, avg: 0 };
      const next = c.qty + e.qty;
      if (Math.sign(c.qty) === Math.sign(e.qty) || c.qty === 0) {
        c.avg = (Math.abs(c.qty) * c.avg + Math.abs(e.qty) * e.fillPx) / Math.abs(next);
        c.qty = next;
      } else {
        const cl = Math.min(Math.abs(c.qty), Math.abs(e.qty));
        const rz = cl * Math.sign(c.qty) * (e.fillPx - c.avg);
        perCoinPnl.set(e.sym, (perCoinPnl.get(e.sym) || 0) + rz);
        c.qty = next;
        if (Math.abs(next) < 1e-10) { pos.delete(e.sym); continue; }
        c.avg = e.fillPx;
      }
      perCoinPnl.set(e.sym, (perCoinPnl.get(e.sym) || 0) - e.feeUsd);
      pos.set(e.sym, c);
    }
    if (ts % HOUR_MS === 0) {
      let totNtl = 0, uPnl = 0;
      for (const [sym, c] of pos) {
        const f = evIdx.get(sym)?.get(ts); if (!f) continue;
        const mk = f.markC || f.c;
        totNtl += Math.abs(c.qty * mk);
        uPnl += c.qty * (mk - c.avg);
        const rt = fundMap.get(sym)?.get(ts);
        if (Number.isFinite(rt) && rt !== 0) {
          const fl = -c.qty * mk * rt;
          exactFundAll += fl;
          perCoinPnl.set(sym, (perCoinPnl.get(sym) || 0) + fl);
          if (ts % (8 * HOUR_MS) !== 0) missedNon8hFundEstimate += fl;
        }
      }
      const eq = 10_000 + [...perCoinPnl.values()].reduce((a, b) => a + b, 0) + uPnl;
      if (eq > 0 && totNtl / eq > peakNotionalRatio) peakNotionalRatio = totNtl / eq;
    }
  }
  // MTM remaining
  for (const [sym, c] of pos) {
    const f = evIdx.get(sym)?.get(END_MS); if (!f) continue;
    perCoinPnl.set(sym, (perCoinPnl.get(sym) || 0) + c.qty * ((f.markC || f.c) - c.avg));
  }
  const ranked = [...perCoinPnl.entries()].sort((a, b) => b[1] - a[1]);
  const totalPnl = ranked.reduce((a, [, v]) => a + v, 0);
  console.log(`  Engine reported 8h funding: +$${simRes.totalFundingUsd.toFixed(2)} | TRUE ALL-INTERVAL funding: $${exactFundAll.toFixed(2)} | MISSED off-8h funding: $${missedNon8hFundEstimate.toFixed(2)}!`);
  console.log(`  Peak Gross Leverage (totNotional / equity): ${peakNotionalRatio.toFixed(2)}x (expected <= 1.0x!)`);
  console.log(`  Top 5 PnL drivers: ${ranked.slice(0, 5).map(([s, v]) => `${s}:$${v.toFixed(0)}(${((v/totalPnl)*100).toFixed(0)}%)`).join('  ')}`);
  console.log(`  Bot 5 PnL drags  : ${ranked.slice(-5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join('  ')}`);

  // 4. Test real `book` micro-lookahead (30s): check `bid02Usd` at `execTs` vs `execTs - 60_000`
  let slipDiffSum = 0, slipN = 0;
  for (const e of events) {
    const fNow = evIdx.get(e.sym)?.get(e.ts);
    const fPrev = evIdx.get(e.sym)?.get(e.ts - 60_000);
    if (!fNow?.hasBook || !fPrev?.hasBook) continue;
    const dNow = e.side === 'BUY' ? fNow.ask02Usd : fNow.bid02Usd;
    const dPrev = e.side === 'BUY' ? fPrev.ask02Usd : fPrev.bid02Usd;
    if (dNow > 0 && dPrev > 0) { slipDiffSum += Math.abs(dNow - dPrev) / dPrev; slipN++; }
  }
  console.log(`\n=== 4. 30-SECOND BOOK-DEPTH SNAPSHOT DRIFT (execTs vs execTs - 1m) ===`);
  console.log(`  Mean |Δ(±0.2% USD)| across 1m boundary: ${slipN ? ((slipDiffSum / slipN) * 100).toFixed(1) : 0}% (n=${slipN} fills) — fixable by reading book[execTs - 1m]!`);
  console.log('=== DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
