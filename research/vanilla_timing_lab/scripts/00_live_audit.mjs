/**
 * 00_live_audit.mjs — Read-only forensic audit of live Vanilla triggers
 *
 * Audits:
 *   1) data/paper_trades.json (closed + open + vetoes): direction, exchange, forming-bar offset (mm:ss),
 *      SL/TP1/TP2 distance %, metrics, MFE/MAE, hold hours, PnL by state & venue & liquidity tier.
 *   2) data/paper_trades_vanilla_ml.json (#35-#37 live mirror parity check vs Wallet A).
 *   3) ~/token_scanner_cache/live_tape/*.jsonl.gz (2026-12-27..29): exact scan cadence,
 *      state distribution, STRONG_LONG / STRONG_SHORT occurrences, first-seen -> state-fire lead/lag,
 *      MEXC fake retail/whale prevalence, obiPct===0 rate, top-18 ranking turnover.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { createReadStream } from 'node:fs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT = path.join(ROOT, 'research/vanilla_timing_lab/results/00_live_audit.json');
const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const med = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pctile = (a, p) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
};

const pt = JSON.parse(await fs.readFile(path.join(ROOT, 'data/paper_trades.json'), 'utf8'));
const vml = JSON.parse(await fs.readFile(path.join(ROOT, 'data/paper_trades_vanilla_ml.json'), 'utf8'));

// 1. Analyze paper_trades.json
const allTrades = [...pt.closedTrades];
const byState = {};
const byStateEx = {};
const minuteInBar = [];
const slDists = { STRONG_LONG: [], STRONG_SHORT: [], CAPITULATION_FLIP: [], FLIP_SHORT: [] };
const tp1Dists = { STRONG_LONG: [], STRONG_SHORT: [], CAPITULATION_FLIP: [], FLIP_SHORT: [] };
const tp2Dists = { STRONG_LONG: [], STRONG_SHORT: [], CAPITULATION_FLIP: [], FLIP_SHORT: [] };
const holdHours = {};

for (const t of allTrades) {
  const eMs = Date.parse(t.entryTime);
  const xMs = Date.parse(t.exitTime);
  const mod15 = (eMs % (15 * 60_000)) / 60_000;
  minuteInBar.push(mod15);

  const st = t.state;
  const ex = t.exchange || 'UNKNOWN';
  const sm = t.snapshotMetrics || {};
  const rawSl = Number(t.rawStopLoss || t.initialStopLoss || t.stopLoss || 0);
  const ep = Number(t.entryPrice || 0);
  if (ep > 0 && rawSl > 0 && slDists[st]) slDists[st].push((Math.abs(ep - rawSl) / ep) * 100);
  if (ep > 0 && t.tp1 > 0 && tp1Dists[st]) tp1Dists[st].push((Math.abs(t.tp1 - ep) / ep) * 100);
  if (ep > 0 && t.tp2 > 0 && tp2Dists[st]) tp2Dists[st].push((Math.abs(t.tp2 - ep) / ep) * 100);

  (holdHours[st] ||= []).push((xMs - eMs) / 3_600_000);
  const rec = (byState[st] ||= { n: 0, wins: 0, sumPct: 0, sumMfe: 0, sumMae: 0, obiZero: 0, mexc: 0, gate: 0, binance: 0, okx: 0, slCapped: 0, reasons: {}, rets: [] });
  rec.n++;
  rec.rets.push(t.netPnlPct);
  if (t.netPnlPct > 0) rec.wins++;
  rec.sumPct += t.netPnlPct;
  rec.sumMfe += Number(t.mfePct || 0);
  rec.sumMae += Number(t.maePct || 0);
  if (Number(sm.obiPct || 0) === 0) rec.obiZero++;
  if (ex === 'MEXC') rec.mexc++;
  else if (ex === 'GATE') rec.gate++;
  else if (ex === 'BINANCE') rec.binance++;
  else if (ex === 'OKX') rec.okx++;
  if (t.slCapped) rec.slCapped++;
  rec.reasons[t.exitReason] = (rec.reasons[t.exitReason] || 0) + 1;

  const ke = `${st}:${ex}`;
  const re = (byStateEx[ke] ||= { n: 0, wins: 0, sumPct: 0, rets: [] });
  re.n++;
  if (t.netPnlPct > 0) re.wins++;
  re.sumPct += t.netPnlPct;
  re.rets.push(t.netPnlPct);
}

const summarizeState = (r) => {
  const gw = r.rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gl = Math.abs(r.rets.filter((x) => x <= 0).reduce((s, x) => s + x, 0));
  return {
    n: r.n,
    wrPct: Number(((r.wins / r.n) * 100).toFixed(1)),
    pf: Number((gl > 0 ? gw / gl : 99).toFixed(2)),
    avgPct: Number((r.sumPct / r.n).toFixed(3)),
    sumPct: Number(r.sumPct.toFixed(2)),
    medPct: Number(med(r.rets).toFixed(3)),
    avgMfe: Number((r.sumMfe / r.n).toFixed(2)),
    avgMae: Number((r.sumMae / r.n).toFixed(2)),
    obiZeroPct: Number(((r.obiZero / r.n) * 100).toFixed(1)),
    venues: { MEXC: r.mexc, GATE: r.gate, BINANCE: r.binance, OKX: r.okx },
    slCapped: r.slCapped,
    reasons: r.reasons,
  };
};

// 2. Check #35-#37 live mirror
const vmlSummary = {};
for (const [id, b] of Object.entries(vml.books || {})) {
  const rets = b.closedTrades.map((t) => Number(t.netRetPct || 0));
  vmlSummary[id] = {
    open: b.openTrades.length,
    closed: b.closedTrades.length,
    equity: Number(b.equity.toFixed(2)),
    maxDD: Number((b.maxDrawdownPct || 0).toFixed(2)),
    avgNetRetPct: Number(mean(rets).toFixed(3)),
    byState: b.closedTrades.reduce((acc, t) => {
      const s = t.state;
      acc[s] = acc[s] || { n: 0, sum: 0, wins: 0 };
      acc[s].n++; acc[s].sum += Number(t.netRetPct || 0); if (t.netRetPct > 0) acc[s].wins++;
      return acc;
    }, {}),
  };
}

// 3. Stream live_tape (*.jsonl.gz) cleanly without blowing string size limits
const tapeFiles = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();
const scanGaps = [];
const stateDist = {};
const slssEvents = []; // { ts, iso, sym, ex, code, chg24, qv24, fr, oiChg, spotCvd, perpCvd, zScore, obiPct, retailPct, topRatio, hasSpot, hasOi, hasWhale, price, minIn15m }
const firstSeenInTop18 = new Map(); // sym -> firstTs
const stateFiredSeen = new Set(); // sym:code:hourBucket
let totalScans = 0, totalRows = 0;
let mexcObiZero = 0, mexcTotal = 0, gateObiZero = 0, gateTotal = 0, binObiZero = 0, binTotal = 0;
let lastScanTs = null;
const triggerEpisodes = []; // trace time from firstSeenInTop18 -> first SL/SS call (per sym, reset after >6h absent)
const lastSeenInTop18 = new Map();

for (const f of tapeFiles) {
  const gunzip = zlib.createGunzip();
  const stream = createReadStream(path.join(TAPE_DIR, f)).pipe(gunzip);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    totalScans++;
    const ts = Number(row.ts);
    if (lastScanTs && ts > lastScanTs && ts - lastScanTs < 300_000) scanGaps.push((ts - lastScanTs) / 1000);
    lastScanTs = ts;
    for (const e of (row.entries || [])) {
      totalRows++;
      const s = e.snapshot || {};
      const ev = e.liveEval || {};
      const ob = e.obSummary || {};
      const sym = s.symbol;
      const ex = s.exchange || '?';
      const code = ev.stateCode || '?';
      stateDist[code] = (stateDist[code] || 0) + 1;

      if (ex === 'MEXC') { mexcTotal++; if ((ob.obiPct ?? 0) === 0) mexcObiZero++; }
      if (ex === 'GATE') { gateTotal++; if ((ob.obiPct ?? 0) === 0) gateObiZero++; }
      if (ex === 'BINANCE') { binTotal++; if ((ob.obiPct ?? 0) === 0) binObiZero++; }

      if (sym) {
        const prev = lastSeenInTop18.get(sym);
        if (!prev || ts - prev > 6 * 3_600_000) firstSeenInTop18.set(sym, ts);
        lastSeenInTop18.set(sym, ts);
      }

      if (code === 'STRONG_LONG' || code === 'STRONG_SHORT' || code === 'CAPITULATION_FLIP' || code === 'FLIP_SHORT') {
        const bucket = `${sym}:${code}:${Math.floor(ts / (2 * 3_600_000))}`;
        if (!stateFiredSeen.has(bucket)) {
          stateFiredSeen.add(bucket);
          const firstTs = firstSeenInTop18.get(sym) || ts;
          const item = {
            iso: row.iso, ts, sym, ex, code,
            price: s.price, chg24: s.change24hPct, qv24: s.quoteVolume24h,
            frBps: Number(((s.fundingRate || 0) * 10000).toFixed(2)),
            oiChg: Number((s.oiChangePct || 0).toFixed(2)),
            spotCvd: s.spotCvdSlope, perpCvd: s.perpCvdSlope,
            obiPct: ob.obiPct, bidNotional2Pct: ob.bidNotional2Pct, askNotional2Pct: ob.askNotional2Pct,
            retailPct: s.retailLongRatioPct, topRatio: s.topTraderLongShortRatio,
            hasSpot: s.hasSpotData, hasOi: s.hasOiData, hasWhale: s.hasWhaleRatio,
            minIn15m: Number(((ts % 900_000) / 60_000).toFixed(2)),
            minsSinceEnteredTop18: Number(((ts - firstTs) / 60_000).toFixed(1)),
          };
          slssEvents.push(item);
          if (code === 'STRONG_LONG' || code === 'STRONG_SHORT') triggerEpisodes.push(item);
        }
      }
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  paperTrades: {
    startedAt: pt.startedAt,
    openCount: pt.openTrades.length,
    closedCount: pt.closedTrades.length,
    vetoesCount: pt.vetoesLogged.length,
    minuteIn15mBar: {
      p10: Number(pctile(minuteInBar, 0.1).toFixed(2)),
      p25: Number(pctile(minuteInBar, 0.25).toFixed(2)),
      p50: Number(med(minuteInBar).toFixed(2)),
      p75: Number(pctile(minuteInBar, 0.75).toFixed(2)),
      p90: Number(pctile(minuteInBar, 0.9).toFixed(2)),
      pctMidBar_1to14m: Number(((minuteInBar.filter((m) => m >= 1 && m < 14).length / minuteInBar.length) * 100).toFixed(1)),
    },
    byState: Object.fromEntries(Object.entries(byState).map(([k, v]) => [k, summarizeState(v)])),
    byStateExchange: Object.fromEntries(Object.entries(byStateEx).map(([k, v]) => [k, { n: v.n, wrPct: Number(((v.wins / v.n) * 100).toFixed(1)), avgPct: Number((v.sumPct / v.n).toFixed(3)), sumPct: Number(v.sumPct.toFixed(2)) }])),
    slDistPct: Object.fromEntries(Object.entries(slDists).map(([k, a]) => [k, { p25: Number(pctile(a, 0.25).toFixed(2)), p50: Number(med(a).toFixed(2)), p75: Number(pctile(a, 0.75).toFixed(2)), max: Number(Math.max(0, ...a).toFixed(2)) }])),
    tp1DistPct: Object.fromEntries(Object.entries(tp1Dists).map(([k, a]) => [k, { p50: Number(med(a).toFixed(2)) }])),
    tp2DistPct: Object.fromEntries(Object.entries(tp2Dists).map(([k, a]) => [k, { p50: Number(med(a).toFixed(2)) }])),
    holdHoursMed: Object.fromEntries(Object.entries(holdHours).map(([k, a]) => [k, Number(med(a).toFixed(2))])),
  },
  vanillaMlMirror: vmlSummary,
  liveTape: {
    files: tapeFiles,
    totalScans,
    totalCoinSnapshots: totalRows,
    scanGapSec: {
      p10: Number(pctile(scanGaps, 0.1).toFixed(1)),
      p50: Number(med(scanGaps).toFixed(1)),
      p90: Number(pctile(scanGaps, 0.9).toFixed(1)),
      mean: Number(mean(scanGaps).toFixed(1)),
    },
    stateDist,
    obiZeroRateByVenue: {
      MEXC: mexcTotal ? Number(((mexcObiZero / mexcTotal) * 100).toFixed(1)) : null,
      GATE: gateTotal ? Number(((gateObiZero / gateTotal) * 100).toFixed(1)) : null,
      BINANCE: binTotal ? Number(((binObiZero / binTotal) * 100).toFixed(1)) : null,
    },
    unique2hEvents: slssEvents.reduce((acc, e) => { acc[e.code] = (acc[e.code] || 0) + 1; return acc; }, {}),
    slssEventsSample: triggerEpisodes.slice(0, 25),
    all2hEventsCount: slssEvents.length,
    slssByVenue: triggerEpisodes.reduce((acc, e) => { const k = `${e.code}:${e.ex}`; acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
  },
};

await fs.writeFile(OUT, JSON.stringify(report, null, 2));
console.log('=== 00 LIVE AUDIT ===');
console.log('paper_trades closed:', report.paperTrades.closedCount, '| open:', report.paperTrades.openCount, '| vetoes:', report.paperTrades.vetoesCount);
console.log('entry minute within 15m forming bar:', report.paperTrades.minuteIn15mBar);
console.log('byState:', JSON.stringify(report.paperTrades.byState, null, 2));
console.log('byStateExchange:', JSON.stringify(report.paperTrades.byStateExchange));
console.log('SL/TP1/TP2 med %:', { sl: report.paperTrades.slDistPct, tp1: report.paperTrades.tp1DistPct, tp2: report.paperTrades.tp2DistPct });
console.log('holdHoursMed:', report.paperTrades.holdHoursMed);
console.log('vanillaMlMirror:', JSON.stringify(report.vanillaMlMirror));
console.log('liveTape:', { scans: totalScans, snaps: totalRows, scanGapSec: report.liveTape.scanGapSec, obiZeroRateByVenue: report.liveTape.obiZeroRateByVenue, stateDist: report.liveTape.stateDist, unique2hEvents: report.liveTape.unique2hEvents, slssByVenue: report.liveTape.slssByVenue });
