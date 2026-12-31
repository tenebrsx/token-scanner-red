/**
 * run_r6b_parity_queued.mjs — PREPARED ONLY (NOT EXECUTED NOW!).
 *
 * Parity-only R6 cloned harness:
 *   - Recomputes frozen Short Lab R6 EXACT signals, thresholds, and purged walk-forward folds
 *     (ZERO new signal selection, ZERO threshold retuning, ZERO new model fitting) under:
 *       (a) Fixed-quantity linear funding cashflow using MARK_1M_OPEN_DIAG_PROXY (explicitly
 *           diagnostic because cached funding arrays lack exact exchange settlement mark!)
 *       (b) Explicit entry notional fee + exit notional fee (qty * exitPx * exitFeeRate)
 *       (c) Fail-closed conflict-excluding funding merge + causal 1h/2h/4h/8h cadence gap checks
 *       (d) Fixed intrabar SL/TP vs funding settlement boundary ordering (exclude tie) + alt-tie sensitivity
 *       (e) As-of H3 test candidate pool (does NOT drop future-censored test candidates before ranking;
 *           censors missing labels strictly in training target fit and logs test censoring post-selection!)
 *
 * QUEUED EXECUTION POLICY:
 *   DO NOT run while host free swap < 1.0 GiB, memory free < 30%, disk free < 10 GiB,
 *   or ports 3040/3043 unhealthy, or any competing heavy job is active.
 *   Requires explicit future owner/Dot clearance and --headroom-verified flag:
 *     nice -n 15 node --max-old-space-size=512 \
 *       research/vanilla_timing_lab/short_lab_r6b_accounting/run_r6b_parity_queued.mjs --headroom-verified
 */
import fs from 'node:fs/promises';
import { statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  mergeFundingFailClosed, simulateShortParity1m,
} from './lib_r6b_parity.mjs';
import {
  r2, r3, pct, mean, median, isExcludedLongSym,
  lastFundingBpsAsOf, computeRollingBeta,
  evaluateH1MirrorAskAbsorp, evaluateH2AggAskRecoveryRev,
  fitHuberRidgeFold, predictLinearFold,
} from '../short_lab_r6/lib_short_lab_r6.mjs';

if (!process.argv.includes('--headroom-verified')) {
  console.error('REFUSED (QUEUED_NOT_LAUNCHED): pass --headroom-verified ONLY after owner/Dot confirms disk>=10GiB, mem>=30%, swap>=1GiB, 3040/3043 healthy, zero competing heavy jobs.');
  process.exit(2);
}

function assertLiveHostGuards() {
  const mu = process.memoryUsage();
  const rssMb = Math.round(mu.rss / 1048576);
  const heapMb = Math.round(mu.heapUsed / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  const swapOut = execFileSync('sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8' });
  const mSwap = /free\s*=\s*([0-9.]+)M/.exec(swapOut);
  const freeSwapMb = mSwap ? parseFloat(mSwap[1]) : 0;
  if (freeGiB < 10.0) throw new Error(`GUARD_ABORT_DISK: ${freeGiB}GiB < 10GiB`);
  if (freeSwapMb < 1024.0) throw new Error(`GUARD_ABORT_SWAP: ${freeSwapMb}MB < 1024MB`);
  if (rssMb > 740 || heapMb > 490) throw new Error(`GUARD_ABORT_MEM: rss=${rssMb}MB heap=${heapMb}MB`);
  return { rssMb, heapMb, freeGiB, freeSwapMb };
}

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HIRES = path.join(CACHE, 'hires_s3');
const FDIR_M7 = path.join(CACHE, 'mega_7y/funding');
const FDIR_HM = path.join(HIRES, '_funding_monthly');
const VAULT_FDIRS = [
  'token_scanner_2025_h2/funding',
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
];
const BTC_15M_VAULTS = [
  'token_scanner_2026_h1/klines15m/BTCUSDT.json',
  'token_scanner_90d_oos/klines15m/BTCUSDT.json',
  'token_scanner_90d/klines15m/BTCUSDT.json',
];
const OUT = path.join('/Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/results');
const D0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 59, 0);
const DEDUP_MS = 12 * HOUR;
const M5 = 5 * M1;
const E1 = { notionalUsd: 50, maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };
const E2 = { notionalUsd: 50, maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 };
const FOLDS = [
  { name: 'F1', trEnd: Date.UTC(2026, 7, 16), teStart: Date.UTC(2026, 7, 18), teEnd: Date.UTC(2026, 9, 16) },
  { name: 'F2', trEnd: Date.UTC(2026, 9, 16), teStart: Date.UTC(2026, 9, 18), teEnd: CUTOFF_MS },
];
const FEAT_NAMES = [
  'res72s4', 'ret4h', 'chg24', 'distEma16Pct', 'atr15mPct', 'bbPct7d',
  'takerImb15m', 'oiBaseChg4h', 'frBps', 'premClosePct',
  'logDepth02Ratio', 'obi02Prev15', 'obi1Slope15',
];

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

async function loadBtcPx15() {
  const mp = new Map();
  for (const rel of BTC_15M_VAULTS) {
    const a = await readJson(path.join(CACHE, rel));
    if (!Array.isArray(a)) continue;
    for (const r of a) { const ts = +r[0], c = +r[4]; if (ts > 0 && c > 0 && ts < CUTOFF_MS) mp.set(ts, c); }
  }
  const btcDir = path.join(HIRES, 'BTCUSDT');
  for (const fn of (await fs.readdir(btcDir)).filter((f) => f.endsWith('.json')).sort()) {
    const d = await readJson(path.join(btcDir, fn)); if (!d) continue;
    const last = new Map();
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], c = +r[4]; if (!(ts > 0 && c > 0 && ts < CUTOFF_MS)) continue;
      const t15 = Math.floor(ts / M15) * M15; const p = last.get(t15); if (!p || ts >= p[0]) last.set(t15, [ts, c]);
    }
    for (const [t15, [, c]] of last.entries()) mp.set(t15, c);
  }
  return mp;
}

async function loadCoin(sym, monthlyFiles) {
  const dir = path.join(HIRES, sym);
  const days = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  if (!days.length) return null;
  const firstDayMs = Date.parse(`${days[0].slice(0, 10)}T00:00:00Z`);
  const lastDayMs = Date.parse(`${days[days.length - 1].slice(0, 10)}T00:00:00Z`);
  const totalMin = Math.floor((lastDayMs + DAY - firstDayMs) / M1);
  const totalM5 = Math.ceil(totalMin / 5);
  const m1O = new Float64Array(totalMin), m1H = new Float64Array(totalMin), m1L = new Float64Array(totalMin), m1C = new Float64Array(totalMin);
  const m1MkO = new Float64Array(totalMin).fill(NaN);
  const m1Prem = new Float64Array(totalMin).fill(NaN);
  const m1B02 = new Float64Array(totalMin), m1A02 = new Float64Array(totalMin), m1B1 = new Float64Array(totalMin), m1A1 = new Float64Array(totalMin);
  const m1Obi02 = new Float64Array(totalMin).fill(NaN), m1Obi1 = new Float64Array(totalMin).fill(NaN);
  const m1BookOk = new Uint8Array(totalMin);
  const m5OiBase = new Float64Array(totalM5);
  const barsMap = new Map();
  for (const fn of days) {
    if (Date.parse(`${fn.slice(0, 10)}T00:00:00Z`) >= CUTOFF_MS) continue;
    const d = await readJson(path.join(dir, fn)); if (!d) continue;
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS && o > 0 && h > 0 && l > 0 && c > 0)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) { m1O[mi] = o; m1H[mi] = h; m1L[mi] = l; m1C[mi] = c; }
      const t15 = Math.floor(ts / M15) * M15;
      let b = barsMap.get(t15);
      if (!b) { b = { ts: t15, o, h, l, c, v: 0, qv: 0, tbv: 0, cnt: 0, fTs: ts, lTs: ts }; barsMap.set(t15, b); }
      if (ts < b.fTs) { b.o = o; b.fTs = ts; } if (ts >= b.lTs) { b.c = c; b.lTs = ts; }
      if (h > b.h) b.h = h; if (l < b.l) b.l = l;
      b.v += +r[5] || 0; b.qv += +r[6] || 0; b.tbv += +r[8] || 0; b.cnt++;
    }
    for (const r of (d.mark1m || [])) {
      const ts = +r[0], o = +r[1];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS && o > 0)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1); if (mi >= 0 && mi < totalMin) m1MkO[mi] = o;
    }
    for (const r of (d.premium1m || [])) {
      const ts = +r[0], pv = +r[4];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS) || !Number.isFinite(pv)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1); if (mi >= 0 && mi < totalMin) m1Prem[mi] = pv * 100;
    }
    for (const r of (d.book1m || [])) {
      if (!Array.isArray(r) || r.length < 11) continue;
      const ts = +r[0]; if (!(ts >= firstDayMs && ts < CUTOFF_MS && ts % M1 === 0)) continue;
      const b02 = +r[1], a02 = +r[2], b1 = +r[3], a1 = +r[4], o02 = +r[7], o1 = +r[8];
      if (!(b02 + a02 > 0 && b1 + a1 > 0 && Number.isFinite(o02) && Number.isFinite(o1))) continue;
      if (Math.abs((b02 - a02) / (b02 + a02) - o02) > 0.002 || Math.abs((b1 - a1) / (b1 + a1) - o1) > 0.002) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) { m1B02[mi] = b02; m1A02[mi] = a02; m1B1[mi] = b1; m1A1[mi] = a1; m1Obi02[mi] = o02; m1Obi1[mi] = o1; m1BookOk[mi] = 1; }
    }
    for (const r of (d.metrics5m || [])) {
      const ts = +r?.ts; if (!(ts >= firstDayMs && ts < CUTOFF_MS)) continue;
      const i5 = Math.floor((ts - firstDayMs) / M5); if (i5 >= 0 && i5 < totalM5) m5OiBase[i5] = +r.oiBase || 0;
    }
  }
  const fSrcs = [];
  const m7 = await readJson(path.join(FDIR_M7, `${sym}.json`)); if (m7) fSrcs.push(m7);
  for (const mf of monthlyFiles) if (mf.startsWith(`${sym}-`)) { const a = await readJson(path.join(FDIR_HM, mf)); if (a?.length) fSrcs.push(a); }
  for (const vf of VAULT_FDIRS) { const a = await readJson(path.join(CACHE, vf, `${sym}.json`)); if (a?.length) fSrcs.push(a); }
  const fMerged = mergeFundingFailClosed(fSrcs);
  const fBpsList = fMerged.list.filter((r) => !r.conflicted).map((r) => [r.ts, r.rate]);

  return {
    bars: [...barsMap.values()].sort((a, b) => a.ts - b.ts),
    m1Get: (ts) => { const mi = Math.floor((ts - firstDayMs) / M1); return (mi < 0 || mi >= totalMin || !(m1O[mi] > 0)) ? undefined : [m1O[mi], m1H[mi], m1L[mi], m1C[mi]]; },
    mark1mOpenGet: (ts) => { const mi = Math.floor((ts - firstDayMs) / M1); return (mi < 0 || mi >= totalMin || !Number.isFinite(m1MkO[mi])) ? null : m1MkO[mi]; },
    bookPrevRow: (ts) => { const mi = Math.floor((ts - M1 - firstDayMs) / M1); return (mi < 0 || mi >= totalMin || !m1BookOk[mi]) ? null : [ts - M1, m1B02[mi], m1A02[mi], m1B1[mi], m1A1[mi], 0, 0, m1Obi02[mi], m1Obi1[mi], 0, 0]; },
    getBookWindow: (s, e) => { const o = []; for (let ts = s; ts < e; ts += M1) { const mi = Math.floor((ts - firstDayMs) / M1); if (mi >= 0 && mi < totalMin && m1BookOk[mi]) o.push([ts, m1B02[mi], m1A02[mi], m1B1[mi], m1A1[mi], 0, 0, m1Obi02[mi], m1Obi1[mi], 0, 0]); } return o; },
    premPrevPct: (ts) => { const mi = Math.floor((ts - M1 - firstDayMs) / M1); return (mi < 0 || mi >= totalMin || !Number.isFinite(m1Prem[mi])) ? null : m1Prem[mi]; },
    oiAsOf: (ts) => { const i5 = Math.floor((ts - M5 - firstDayMs) / M5); return (i5 < 0 || i5 >= totalM5 || !(m5OiBase[i5] > 0)) ? null : m5OiBase[i5]; },
    fList: fMerged.list, fBpsList, fConflicts: fMerged.conflicts, fExactMarks: fMerged.rowsWithExactMark,
  };
}

function agg(arr, label) {
  const exec = arr.filter((t) => t.status === 'EXECUTED');
  const cens = {}; for (const t of arr) if (t.status !== 'EXECUTED') cens[t.status + (t.blockReason ? `:${t.blockReason}` : '')] = (cens[t.status + (t.blockReason ? `:${t.blockReason}` : '')] || 0) + 1;
  const ties = exec.filter((t) => t.exitBoundaryTie).length;
  return {
    label, total: arr.length, executed: exec.length, cens,
    exitBoundaryTies: ties,
    cadenceShiftTrades: exec.filter((t) => t.cadenceShiftEvents > 0).length,
    meanFundProxyUsd: exec.length ? r3(mean(exec.map((t) => t.fundingUsd))) : null,
    meanFundLegacyUsd: exec.length ? r3(mean(exec.map((t) => t.legacyFundingUsd))) : null,
    maxAbsFundDiffUsd: exec.length ? r3(Math.max(...exec.map((t) => Math.abs(t.fundingDiffVsLegacyUsd)))) : null,
    meanFeeDiffUsd: exec.length ? r3(mean(exec.map((t) => t.feeDiffVsLegacyUsd))) : null,
    meanNetProxyPct: exec.length ? r3(mean(exec.map((t) => t.netPctOnEntryNotional))) : null,
    meanDirProxyPct: exec.length ? r3(mean(exec.map((t) => t.dirNetPctOnEntryNotional))) : null,
    wrNetPct: exec.length ? pct(exec.filter((t) => t.netUsd > 0).length, exec.length) : null,
  };
}

async function main() {
  const startGuard = assertLiveHostGuards();
  const monthlyFiles = (await fs.readdir(FDIR_HM)).filter((f) => f.endsWith('.json')).sort();
  const btcPx = await loadBtcPx15();
  const allDirs = (await fs.readdir(HIRES)).filter((d) => !d.startsWith('_') && !isExcludedLongSym(d)).sort();
  const h1E1 = [], h1E2 = [], h2E1 = [], h2E2 = [], h3AsOf = [];
  let totalConflicts = 0, totalExactMarks = 0;

  for (let ci = 0; ci < allDirs.length; ci++) {
    assertLiveHostGuards();
    const sym = allDirs[ci];
    const data = await loadCoin(sym, monthlyFiles); if (!data || data.bars.length < 400) continue;
    totalConflicts += data.fConflicts; totalExactMarks += data.fExactMarks;
    const bars = data.bars, n = bars.length;
    const qvPref = new Float64Array(n + 1), ema16 = new Float64Array(n), tr = new Float64Array(n);
    const bbW = new Float64Array(n).fill(NaN), atrPct15 = new Float64Array(n).fill(NaN);
    const pxMap = new Map(), barMap = new Map();
    let sum20 = 0, sq20 = 0, trSum14 = 0;
    for (let i = 0; i < n; i++) {
      const b = bars[i]; pxMap.set(b.ts, b.c); barMap.set(b.ts, b); qvPref[i + 1] = qvPref[i] + b.qv;
      ema16[i] = i === 0 ? b.c : b.c * (2 / 17) + ema16[i - 1] * (15 / 17);
      tr[i] = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
      sum20 += b.c; sq20 += b.c * b.c; if (i >= 20) { sum20 -= bars[i - 20].c; sq20 -= bars[i - 20].c * bars[i - 20].c; }
      if (i >= 19) { const m = sum20 / 20; bbW[i] = m > 0 ? (2 * Math.sqrt(Math.max(0, sq20 / 20 - m * m))) / m : NaN; }
      trSum14 += tr[i]; if (i >= 14) trSum14 -= tr[i - 14]; if (i >= 13 && b.c > 0) atrPct15[i] = (trSum14 / 14 / b.c) * 100;
    }
    const hrTs = [], hrC = [], hrAltR = [], hrBtcR = [], hrIdx = new Map();
    for (let i = 0; i < n; i++) {
      const ts = bars[i].ts; if (ts % HOUR !== 0) continue;
      const pPrev = pxMap.get(ts - HOUR), bNow = btcPx.get(ts), bPrev = btcPx.get(ts - HOUR);
      hrIdx.set(ts, hrTs.length); hrTs.push(ts); hrC.push(bars[i].c);
      hrAltR.push(pPrev > 0 ? (bars[i].c - pPrev) / pPrev : NaN); hrBtcR.push(bNow > 0 && bPrev > 0 ? (bNow - bPrev) / bPrev : NaN);
    }
    let cdH1 = -Infinity, cdH2 = -Infinity, cdH3AsOf = -Infinity;
    for (let k = 292; k < n - 2; k++) {
      const b = bars[k]; if (b.cnt < 15 || bars[k - 96].ts !== b.ts - 96 * M15) continue;
      const execTs = b.ts + M15; if (execTs < D0 || execTs > D1 || execTs >= CUTOFF_MS) continue;
      if (qvPref[k + 1] - qvPref[k + 1 - 96] < 5e6) continue;
      const p24 = pxMap.get(b.ts - DAY), p4 = pxMap.get(b.ts - 4 * HOUR), p1 = pxMap.get(b.ts - HOUR);
      if (!(p24 > 0 && p4 > 0 && p1 > 0)) continue;
      const chg24 = ((b.c - p24) / p24) * 100, ret4h = ((b.c - p4) / p4) * 100, ret1h = ((b.c - p1) / p1) * 100;
      const ret15m = ((b.c - b.o) / b.o) * 100;
      const takerImb15m = b.v > 0 ? ((2 * b.tbv - b.v) / b.v) * 100 : null;
      const atr15 = Number.isFinite(atrPct15[k]) ? atrPct15[k] : null;
      const bNow = btcPx.get(b.ts), bPrev15 = btcPx.get(b.ts - M15);
      const btcRet15m = bNow > 0 && bPrev15 > 0 ? ((bNow - bPrev15) / bPrev15) * 100 : null;
      const bpPrev = data.bookPrevRow(execTs);

      // Frozen H1 (exact parity rules!)
      if (Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5 && takerImb15m != null && takerImb15m >= 5.0) {
        const oiNow = data.oiAsOf(execTs), oiPrev15 = data.oiAsOf(execTs - M15);
        if (oiNow != null && oiPrev15 != null && oiNow >= oiPrev15) {
          const bw15 = data.getBookWindow(execTs - M15, execTs);
          if (evaluateH1MirrorAskAbsorp(execTs, { ret15m, ret1h, takerImb15m, oiNow, oiPrev15, bookWindow15: bw15 }).fire && execTs - cdH1 >= DEDUP_MS) {
            cdH1 = execTs;
            h1E1.push(simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E1, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet }));
            h1E2.push(simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E2, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet }));
          }
        }
      }
      // Frozen H2 (exact parity rules!)
      if (takerImb15m != null && takerImb15m <= 0 && ret15m < 0 && btcRet15m != null && (ret15m - btcRet15m) < 0 && b.h > b.l && ((b.c - b.l) / (b.h - b.l)) <= 0.35) {
        const b1 = barMap.get(b.ts - M15), b2 = barMap.get(b.ts - 2 * M15), b3 = barMap.get(b.ts - 3 * M15);
        const bwEnd = btcPx.get(b.ts - M15), bwStart = btcPx.get(b.ts - 4 * M15);
        if (b1 && b2 && b3 && b1.cnt >= 15 && b2.cnt >= 15 && b3.cnt >= 15 && bwEnd > 0 && bwStart > 0 && b3.o > 0) {
          const sV = b1.v + b2.v + b3.v, sTb = b1.tbv + b2.tbv + b3.tbv;
          const tW1 = sV > 0 ? ((2 * sTb - sV) / sV) * 100 : null;
          const rW1 = ((b1.c - b3.o) / b3.o) * 100, rB1 = ((bwEnd - bwStart) / bwStart) * 100;
          const oiNow = data.oiAsOf(execTs), oiPrev60 = data.oiAsOf(execTs - HOUR);
          if (tW1 != null && tW1 >= 5.0 && (rW1 - rB1) <= 0.50 && oiNow != null && oiPrev60 != null && oiNow >= 0.99 * oiPrev60) {
            const h2r = evaluateH2AggAskRecoveryRev(execTs, { takerImbW1: tW1, retW1Alt: rW1, retW1Btc: rB1, ret15m, btcRet15m, clv15m: (b.c - b.l) / (b.h - b.l), h15: b.h, l15: b.l, takerImb15m, oiNow, oiPrev60, bookW1: data.getBookWindow(execTs - 60 * M1, execTs - 15 * M1), bookW2: data.getBookWindow(execTs - 15 * M1, execTs) });
            if (h2r.fire && execTs - cdH2 >= DEDUP_MS) {
              cdH2 = execTs;
              h2E1.push(simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E1, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet }));
              h2E2.push(simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E2, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet }));
            }
          }
        }
      }
      // AS-OF H3 candidate pool (NO future label filter before cooldown or test-time scoring!)
      if ((Math.abs(chg24) >= 2 || (atr15 != null && atr15 >= 0.8)) && execTs - cdH3AsOf >= DEDUP_MS && bpPrev) {
        const bw15 = data.getBookWindow(execTs - M15, execTs);
        const oiNow = data.oiAsOf(execTs), oi4h = data.oiAsOf(execTs - 4 * HOUR);
        const prem = data.premPrevPct(execTs);
        const frBps = lastFundingBpsAsOf(data.fBpsList, execTs);
        const j = hrIdx.get(Math.floor(b.ts / HOUR) * HOUR);
        if (bw15.length >= 12 && oiNow > 0 && oi4h > 0 && prem != null && frBps != null && j != null && j >= 72 && Number.isFinite(bbW[k]) && takerImb15m != null && atr15 != null) {
          const beta = computeRollingBeta(hrAltR.slice(j - 72, j), hrBtcR.slice(j - 72, j));
          const bEnd = btcPx.get(hrTs[j - 4]), bSt = btcPx.get(hrTs[j - 72]);
          let cntBb = 0, leBb = 0; for (let i = Math.max(0, k - 671); i <= k; i++) if (Number.isFinite(bbW[i])) { cntBb++; if (bbW[i] <= bbW[k]) leBb++; }
          if (beta != null && bEnd > 0 && bSt > 0 && hrC[j - 72] > 0 && cntBb >= 96) {
            cdH3AsOf = execTs; // strictly AS-OF cooldown!
            const ret72s4 = ((hrC[j - 4] - hrC[j - 72]) / hrC[j - 72]) * 100;
            const res72s4 = ret72s4 - beta * (((bEnd - bSt) / bSt) * 100);
            const obi1Arr = bw15.map((r) => +r[8]);
            const e1 = simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E1, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet });
            const e2 = simulateShortParity1m(execTs, data.m1Get, data.fList, { ...E2, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: data.mark1mOpenGet });
            h3AsOf.push({ sym, entryTs: execTs, x: [res72s4, ret4h, chg24, ((b.c - ema16[k]) / ema16[k]) * 100, atr15, leBb / cntBb, takerImb15m, ((oiNow - oi4h) / oi4h) * 100, frBps, prem, Math.log10(Math.max(1, bpPrev[1] + bpPrev[2])), mean(bw15.map((r) => +r[7])), mean(obi1Arr.slice(-3)) - mean(obi1Arr.slice(0, 3))], e1, e2 });
          }
        }
      }
    }
  }

  // Re-evaluate frozen M3A architecture using AS-OF test pool (censor missing labels ONLY inside train!)
  const h3Parity = {};
  for (const [ek, field] of [['E1', 'e1'], ['E2', 'e2']]) {
    const sel = [];
    let asOfTestN = 0;
    for (const f of FOLDS) {
      const tr = h3AsOf.filter((r) => r.entryTs < f.trEnd && r[field].status === 'EXECUTED').map((r) => ({ x: r.x, y: r[field].dirNetPctOnEntryNotional }));
      const te = h3AsOf.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd); // ALL as-of candidates!
      asOfTestN += te.length;
      if (tr.length < 100) continue;
      const mA = fitHuberRidgeFold(tr, FEAT_NAMES, { topK: 6, lambda: 25.0, delta: 4.0, lr: 0.05, iters: 300 });
      for (const r of te) if (predictLinearFold(mA, r.x) >= mA.trainTop10Cut) sel.push(r[field]);
    }
    h3Parity[ek] = { asOfTestCandidates: asOfTestN, ...agg(sel, `M3A_ASOF_TEST_PARITY_${ek}`) };
  }

  await fs.mkdir(OUT, { recursive: true });
  const out = {
    label: 'R6B_PARITY_MARK_1M_OPEN_DIAG_PROXY_NOT_EXACT_SETTLEMENT_MARK',
    startGuard, totalConflicts, totalExactMarks,
    h1E1: agg(h1E1, 'H1_E1'), h1E2: agg(h1E2, 'H1_E2'),
    h2E1: agg(h2E1, 'H2_E1'), h2E2: agg(h2E2, 'H2_E2'),
    h3Parity,
  };
  await fs.writeFile(path.join(OUT, 'r6b_parity_summary.json'), JSON.stringify(out, null, 2) + '\n');
  console.log('R6B PARITY COMPLETE (DIAGNOSTIC PROXY ONLY).');
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });
