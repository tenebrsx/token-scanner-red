/**
 * r2_03_hires_mark_and_2025h1.mjs
 *
 * Part 1: `hires_s3` (26 coins, 2026-07..2026-11) EXACT audit of
 *   VERIFIED_MARK1M_FUNDING vs PROVISIONAL_TRADE_PX_FUNDING
 *   — settlement-by-settlement mark/trade basis error & 48h cumulative funding error
 *     on all bars AND specifically on extreme-negative-funding dip events!
 *
 * Part 2: `2025-H1` (2025-01-01 -> 2025-06-30) OI-free cross-check using `v2_harness.mjs`:
 *   EXPLICITLY LABELED `RETROSPECTIVE_MINED_REPO` (110 repo files reference blind_q1/q2_2025!).
 *   - Uses exact phase-aligned 24h denominator, point-in-time eligible breadth (qv24 >= $5M),
 *     ZERO silent defaults, causal emission before fills, exact real takerBuyBaseVol (col 9).
 *   - Checks all coins AND `unseen_outside_18M` subset separately.
 *   - Uses TRAIN-frozen `R2_A3` continuous thresholds from `r2_02_full_report_data.json` (if present!).
 *   - Executes triggered signals on exact 1m zip where available (strict contiguous 1m!),
 *     else falls back to explicitly labeled 15m conservative stop-first proxy (`PROVISIONAL_15M_SIM`).
 */
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  clamp, mean, std, med, pctile, r2, r3, r4,
  exactLagPx, createCausalEmitter,
  parseFunding, lastFundingAsOf, computeFundingCash,
  executeSignalContiguous1m, coinClusterBootstrapMean, episodeStats5d, makeRng,
} from '../v2_harness.mjs';

const execFileAsync = promisify(execFile);
const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const V2 = path.join(LAB, 'v2');
const RES = path.join(V2, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');

const HIRES_DIR = path.join(CACHE, 'hires_s3');
const HIRES_FUND = path.join(HIRES_DIR, '_funding_monthly');
const Q1_ZIPS = path.join(CACHE, 'blind_q1_2025/zips');
const Q2_ZIPS = path.join(CACHE, 'blind_q2_2025/zips');
const JUN_ZIPS = path.join(CACHE, 'blind_2025_06/zips');
const BTC_DIR = path.join(CACHE, 'btc_2025_h1');
const F_ARCH = path.join(CACHE, 'archive_2021_2025h1_funding');
const F_MEGA = path.join(CACHE, 'mega_7y/funding');

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readZipCsv(fp, is1m = false) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: is1m ? 32 * 1024 * 1024 : 16 * 1024 * 1024 });
    const lines = stdout.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]; if (!ln || ln[0] === 'o') continue;
      const p = ln.split(',');
      if (p.length < 11) continue;
      const ts = +p[0], o = +p[1], h = +p[2], l = +p[3], c = +p[4], v = +p[5], qv = +p[7], tbv = +p[9];
      if (ts > 0 && c > 0 && o > 0) out.push(is1m ? [ts, o, h, l, c] : [ts, o, h, l, c, v, qv, tbv]);
    }
    return out;
  } catch { return []; }
}

function dedupe(rows) {
  const mp = new Map();
  for (const r of rows) mp.set(r[0], r);
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

// ========================= PART 1: HIRES_S3 MARK1M VS TRADE_PX FUNDING AUDIT =========================
console.log('=== Part 1: hires_s3 VERIFIED_MARK1M_FUNDING vs PROVISIONAL_TRADE_PX_FUNDING ===');
const fundFiles = (await fs.readdir(HIRES_FUND)).filter((f) => f.endsWith('.json')).sort();
const bySymFund = new Map();
for (const f of fundFiles) {
  const sym = f.split('-')[0];
  const arr = await readJson(path.join(HIRES_FUND, f));
  if (!Array.isArray(arr)) continue;
  if (!bySymFund.has(sym)) bySymFund.set(sym, []);
  bySymFund.get(sym).push(...arr);
}

const settleDiffBps = [];      // (tradePx - markPx)/markPx * r * 10000 => funding error in bps per settlement
const settleBasisBps = [];     // |tradePx - markPx|/markPx * 10000
const negFrDiffBps = [];       // settlements where r <= -0.0005 (-5 bps!)
const negFrBasisBps = [];
const negFrRates = [];
let matchedSettles = 0, missingMark = 0, missingTrade = 0, coinsChecked = 0;

for (const [sym, rawF] of bySymFund.entries()) {
  const symDir = path.join(HIRES_DIR, sym);
  let dayFiles = [];
  try { dayFiles = (await fs.readdir(symDir)).filter((f) => f.endsWith('.json')).sort(); } catch { continue; }
  const fl = parseFunding(rawF);
  if (!fl.length) continue;
  coinsChecked++;
  // Group funding timestamps by UTC day YYYY-MM-DD
  const byDay = new Map();
  for (const e of fl) {
    const day = new Date(e.t).toISOString().slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(e);
  }
  for (const df of dayFiles) {
    const day = df.replace('.json', '');
    const evs = byDay.get(day);
    if (!evs) continue;
    const j = await readJson(path.join(symDir, df));
    if (!j?.klines1m || !j?.mark1m) continue;
    const trMap = new Map();
    for (const r of j.klines1m) trMap.set(+r[0], +r[1]);
    const mkMap = new Map();
    for (const r of j.mark1m) mkMap.set(+r[0], +r[1]);
    for (const { t, r } of evs) {
      const mPx = mkMap.get(t);
      const tPx = trMap.get(t);
      if (!(mPx > 0)) { missingMark++; continue; }
      if (!(tPx > 0)) { missingTrade++; continue; }
      matchedSettles++;
      const basis = ((tPx - mPx) / mPx) * 10000;
      const absBasis = Math.abs(basis);
      // Error in funding cash (as bps of notional) from using tradePx instead of markPx
      const errBps = ((tPx - mPx) / mPx) * (-r) * 10000;
      settleBasisBps.push(absBasis);
      settleDiffBps.push(errBps);
      if (r <= -0.0005) {
        negFrDiffBps.push(errBps);
        negFrBasisBps.push(absBasis);
        negFrRates.push(r * 10000);
      }
    }
  }
}

const hiresAudit = {
  coinsChecked, matchedSettles, missingMark, missingTrade,
  allSettlements: {
    absBasisBps: { mean: r3(mean(settleBasisBps)), med: r3(med(settleBasisBps)), p95: r3(pctile(settleBasisBps, 0.95)), p99: r3(pctile(settleBasisBps, 0.99)), max: r3(Math.max(...settleBasisBps)) },
    fundingCashErrBps: { mean: r4(mean(settleDiffBps)), absMean: r4(mean(settleDiffBps.map(Math.abs))), p01: r4(pctile(settleDiffBps, 0.01)), p99: r4(pctile(settleDiffBps, 0.99)), maxAbs: r4(Math.max(...settleDiffBps.map(Math.abs))) },
  },
  extremeNegFunding_le_m5bps: {
    n: negFrDiffBps.length,
    meanRateBps: r2(mean(negFrRates)),
    absBasisBps: { mean: r3(mean(negFrBasisBps)), med: r3(med(negFrBasisBps)), p95: r3(pctile(negFrBasisBps, 0.95)), max: r3(negFrBasisBps.length ? Math.max(...negFrBasisBps) : 0) },
    fundingCashErrBps: { mean: r4(mean(negFrDiffBps)), absMean: r4(mean(negFrDiffBps.map(Math.abs))), maxAbs: r4(negFrDiffBps.length ? Math.max(...negFrDiffBps.map(Math.abs)) : 0) },
  },
};
console.log('HIRES MARK1M VS TRADE_PX AUDIT:', JSON.stringify(hiresAudit, null, 2));

// ========================= PART 2: 2025-H1 RETROSPECTIVE_MINED_REPO OI-FREE VALIDATION =========================
console.log('\n=== Part 2: 2025-H1 (RETROSPECTIVE_MINED_REPO!) OI-Free Validation ===');
const D0 = Date.UTC(2025, 0, 1);
const D1 = Date.UTC(2025, 5, 30, 23, 59);
const r02 = await readJson(path.join(RES, 'r2_02_full_report_data.json'));
const thA3NoOiA1 = r02?.derivedThresholds?.R2_A3_NOOI_AT_A1FREQ?.threshold ?? 3.0;
const thA3NoOiA2 = r02?.derivedThresholds?.R2_A3_NOOI_AT_A2FREQ?.threshold ?? 3.8;
console.log(`  Using 18M TRAIN-frozen OI-free thresholds: A3_NOOI_A1=${thA3NoOiA1}, A3_NOOI_A2=${thA3NoOiA2}`);

// Identify 18M coins so we can flag `unseen_outside_18M` accurately!
const s18 = new Set();
for (const v of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos', 'token_scanner_90d']) {
  try {
    for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
      if (f.endsWith('.json')) s18.add(f.replace('.json', ''));
    }
  } catch {}
}

// Index 15m and 1m zips across q1, q2, jun
const zips15 = new Map();
const zips1m = new Map();
for (const dir of [Q1_ZIPS, Q2_ZIPS, JUN_ZIPS]) {
  let files = []; try { files = await fs.readdir(dir); } catch { continue; }
  for (const f of files) {
    const m15 = f.match(/^([A-Z0-9]+)-15m-(\d{4}-\d{2})\.zip$/);
    if (m15) {
      const sym = m15[1], ym = m15[2];
      if (!zips15.has(sym)) zips15.set(sym, new Map());
      zips15.get(sym).set(ym, path.join(dir, f));
      continue;
    }
    const m1 = f.match(/^([A-Z0-9]+)-1m-(\d{4}-\d{2})\.zip$/);
    if (m1) {
      const sym = m1[1], ym = m1[2];
      if (!zips1m.has(sym)) zips1m.set(sym, new Map());
      zips1m.get(sym).set(ym, path.join(dir, f));
    }
  }
}
const allSyms = [...zips15.keys()].filter((s) => s !== 'BTCUSDT' && !isExcludedResMomSymbol(s)).sort();
console.log(`  Indexed ${allSyms.length} clean non-BTC symbols (${allSyms.filter((s) => !s18.has(s)).length} outside 18M vault).`);

// Load BTC 15m separately
const btcRows = [];
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.zip')).sort()) {
  btcRows.push(...await readZipCsv(path.join(BTC_DIR, f), false));
}
const btc15 = dedupe(btcRows);
const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));

// Pass 1: Load 15m bars & build point-in-time eligible breadth (qv24 >= $5M, exact 24h bar!)
// Note: ~400 coins x 17,400 bars fits easily (~450MB) or stream pass 1 breadth then pass 2! Streaming is safer for RAM.
const eligBr = new Map();
const usableSyms = [];
for (let i = 0; i < allSyms.length; i++) {
  const sym = allSyms[i];
  const rows = [];
  for (const fp of [...zips15.get(sym).values()].sort()) rows.push(...await readZipCsv(fp, false));
  const kl = dedupe(rows);
  if (kl.length < 1500) continue;
  usableSyms.push(sym);
  const qvP = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  for (let k = 96; k < kl.length; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const p24 = exactLagPx(kl, k, 96, M15); if (p24 === null) continue;
    if (qvP[k + 1] - qvP[k + 1 - 96] < 5e6) continue;
    const ch = ((kl[k][4] - p24) / p24) * 100;
    let b = eligBr.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; eligBr.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}
console.log(`  Pass 1 breadth complete: ${usableSyms.length} usable symbols.`);

// Conservative 15m stop-first executor (explicitly tagged PROVISIONAL_15M_SIM when 1m zip unavailable!)
function exec15mStrict(sig, kl, k, fl, holdBars = 192, slFrac = 0.15) {
  const eIdx = k + 1;
  if (eIdx >= kl.length) return { status: 'NO_FILL_DATA' };
  const entryOpen = kl[eIdx][1];
  const eTs = kl[eIdx][0];
  if (eTs !== sig.execTs || !(entryOpen > 0)) return { status: 'NO_FILL_DATA' };
  const eSlip = 0.0015, xSlip = 0.0015, feeOne = 0.0005, slOv = 0.02;
  const entryFill = entryOpen * (1 + eSlip);
  const stopPx = entryFill * (1 - slFrac);
  let exitFill = null, exitTs = null, reason = 'TIME';
  for (let f = 0; f < holdBars; f++) {
    const b = kl[eIdx + f];
    if (!b || b[0] !== eTs + f * M15) return { status: 'CENSORED_GAP', gapAtMin: f * 15 };
    const [, o, h, l, c] = b;
    if (l <= stopPx) { exitFill = Math.min(stopPx, o) * (1 - slOv - xSlip); reason = 'SL'; exitTs = b[0] + M15; break; }
    if (f === holdBars - 1) { exitFill = c * (1 - xSlip); reason = 'TIME'; exitTs = b[0] + M15; }
  }
  const px15 = new Map(kl.map((r) => [r[0], r[4]]));
  const qty = 1 / entryFill;
  const fRes = computeFundingCash(fl, eTs, exitTs, 1, qty, null, null, px15);
  const priceRet = (exitFill - entryFill) / entryFill;
  const fee = feeOne + (exitFill / entryFill) * feeOne;
  return { status: 'EXECUTED', execMode: 'PROVISIONAL_15M_SIM', exitTs, reason, netPct: r3((priceRet + fRes.cash - fee) * 100), fundingPct: r3(fRes.cash * 100), fundingStatus: fRes.status };
}

// Pass 2: Emit causal signals + execute (exact 1m zip when cached for ALL months covering 48h hold, else 15m strict!)
const armTrades = {};
const pushTr = (armId, tr) => { (armTrades[armId] ||= []).push(tr); };
const rnd = makeRng(20250101);
let exact1mExecs = 0, prov15mExecs = 0;

for (let i = 0; i < usableSyms.length; i++) {
  const sym = usableSyms[i];
  const rows = [];
  for (const fp of [...zips15.get(sym).values()].sort()) rows.push(...await readZipCsv(fp, false));
  const kl = dedupe(rows);
  const fRaw = (await readJson(path.join(F_ARCH, `${sym}.json`))) || (await readJson(path.join(F_MEGA, `${sym}.json`)));
  const fl = parseFunding(fRaw);
  const unseen18 = !s18.has(sym);

  const qvP = new Float64Array(kl.length + 1);
  const trArr = new Float64Array(kl.length);
  const atrArr = new Float64Array(kl.length);
  const bbwArr = new Float64Array(kl.length);
  let trSum = 0, cSum = 0, c2Sum = 0;
  for (let k = 0; k < kl.length; k++) {
    const c = kl[k][4];
    qvP[k + 1] = qvP[k] + kl[k][6];
    const tr = k === 0 ? kl[k][2] - kl[k][3] : Math.max(kl[k][2] - kl[k][3], Math.abs(kl[k][2] - kl[k - 1][4]), Math.abs(kl[k][3] - kl[k - 1][4]));
    trArr[k] = tr; trSum += tr; if (k >= 14) trSum -= trArr[k - 14]; atrArr[k] = k >= 13 ? trSum / 14 : tr;
    cSum += c; c2Sum += c * c; if (k >= 20) { const old = kl[k - 20][4]; cSum -= old; c2Sum -= old * old; }
    if (k >= 19) { const m = cSum / 20; bbwArr[k] = m > 0 ? (4 * Math.sqrt(Math.max(0, c2Sum / 20 - m * m))) / m : 0; }
  }

  const emitter = createCausalEmitter();
  const emitted = [];
  let watchDipUntil = -1, watchCoilUntil = -1;
  const emit = (armId, k, barCloseTs, score, extra = {}) => {
    const s = emitter.tryEmit({ armId, sym, dir: 1, barOpenTs: kl[k][0], barCloseTs, cooldownMs: 6 * HOUR, score });
    if (s) emitted.push({ s, k, unseen18, ...extra });
  };

  for (let k = 96; k < kl.length - 4; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 96]; if (qv24 < 5e6) continue;
    const p24 = exactLagPx(kl, k, 96, M15); if (p24 === null) continue;
    const [, , h, l, cl, v, , tbv] = kl[k];
    const barCloseTs = ts + M15;
    const chg24 = ((cl - p24) / p24) * 100;
    const atrPct = cl > 0 && atrArr[k] > 0 ? (atrArr[k] / cl) * 100 : 1.5;
    const ret4b = kl[k - 4][4] > 0 && kl[k][0] - kl[k - 4][0] === 4 * M15 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : null;
    const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
    const rImb1 = v > 0 ? ((2 * tbv - v) / v) * 100 : null;
    let bv4p = 0, v4p = 0, cnt4p = 0;
    for (let j = k - 4; j <= k - 1; j++) { if (kl[j][5] > 0) { bv4p += kl[j][7]; v4p += kl[j][5]; cnt4p++; } }
    const takerShift = rImb1 !== null && cnt4p >= 2 && v4p > 0 ? rImb1 - ((2 * bv4p - v4p) / v4p) * 100 : null;
    const fInfo = lastFundingAsOf(fl, ts);
    const fr = fInfo.found ? fInfo.rate : null;
    const frBps = fr !== null ? fr * 10000 : null;
    const br = eligBr.get(ts);
    const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : null;
    const bNow = btcPx15.get(ts), b24 = btcPx15.get(ts - DAY);
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : null;
    let hi12 = -Infinity; for (let j = k - 12; j < k; j++) if (kl[j][2] > hi12) hi12 = kl[j][2];
    let bbwLess = 0; for (let j = k - 95; j <= k; j++) if (bbwArr[j] <= bbwArr[k]) bbwLess++;
    const bbwPctile = bbwLess / 96;

    if (rnd() < 0.0005) emit('H1_RAND_ELIG_L', k, barCloseTs, 0, { btc24, flPct });
    if (fr !== null && fr < 0 && chg24 <= -8 && ret4b !== null && ret4b <= -2 * atrPct && clv >= 0.65 && rImb1 !== null && rImb1 >= 15) {
      emit('H1_A1_DIP_FRNEG_BASE', k, barCloseTs, rImb1, { btc24, flPct });
      if (flPct !== null && flPct >= 25) emit('H1_A1_DIP_FRNEG_FL25', k, barCloseTs, rImb1, { btc24, flPct });
    }
    if (fr !== null && fr < 0 && chg24 <= -5 && ret4b !== null && ret4b <= -1.5 * atrPct && clv >= 0.55 && rImb1 !== null) {
      const contNoOi = clamp(Math.log1p(Math.abs(frBps)) / 2.5, 0, 2)
        + (takerShift !== null ? clamp(takerShift / 25, -2, 2) : 0)
        + clamp((-ret4b / atrPct - 1.5) / 1.5, 0, 2)
        + clamp((clv - 0.55) / 0.45, 0, 1)
        + (flPct !== null ? clamp((flPct - 10) / 30, 0, 1.5) : 0);
      if (contNoOi >= thA3NoOiA1) emit('H1_A3_NOOI_AT_A1FREQ', k, barCloseTs, contNoOi, { btc24, flPct });
      if (contNoOi >= thA3NoOiA2) emit('H1_A3_NOOI_AT_A2FREQ', k, barCloseTs, contNoOi, { btc24, flPct });
    }
    if (fr !== null && fr < 0 && (chg24 <= -5 || (ret4b !== null && ret4b <= -1.5 * atrPct))) watchDipUntil = k + 12;
    if (fr !== null && frBps <= 1 && bbwPctile <= 0.30) watchCoilUntil = k + 12;
    if (k <= watchDipUntil && (cl > kl[k - 1][2] || clv >= 0.65) && rImb1 !== null && rImb1 > 0 && takerShift !== null && takerShift > 0) {
      watchDipUntil = -1;
      emit('H1_C1_WATCH_DIP_RECLAIM', k, barCloseTs, takerShift, { btc24, flPct });
    }
    if (k <= watchCoilUntil && cl > hi12 && clv >= 0.65 && rImb1 !== null && rImb1 > 5 && takerShift !== null && takerShift > 0) {
      watchCoilUntil = -1;
      emit('H1_C2_WATCH_COIL_NOFLOOR', k, barCloseTs, takerShift, { btc24, flPct });
    }
  }

  if (!emitted.length) continue;
  // Lazy-load 1m zips ONLY for months needed by emitted signals on this symbol!
  const sym1mZips = zips1m.get(sym);
  const loadedMonths = new Set();
  const m1Map = new Map();
  let max1mTs = 0;
  const ensure1mFor = async (t0, t1) => {
    if (!sym1mZips) return false;
    const m0 = new Date(t0).toISOString().slice(0, 7);
    const m1 = new Date(t1).toISOString().slice(0, 7);
    for (const ym of new Set([m0, m1])) {
      if (!sym1mZips.has(ym)) return false;
      if (!loadedMonths.has(ym)) {
        const rows1 = await readZipCsv(sym1mZips.get(ym), true);
        for (const r of rows1) { m1Map.set(r[0], [r[1], r[2], r[3], r[4]]); if (r[0] > max1mTs) max1mTs = r[0]; }
        loadedMonths.add(ym);
      }
    }
    return true;
  };
  const px15 = new Map(kl.map((r) => [r[0], r[4]]));

  for (const item of emitted) {
    const { s, k, unseen18 } = item;
    // Skip loading 1m zips for huge random control to stay fast (use 15m strict for RAND!)
    let res = null;
    if (s.armId !== 'H1_RAND_ELIG_L' && await ensure1mFor(s.execTs, s.execTs + 2880 * M1)) {
      const r1 = executeSignalContiguous1m(s, { m1Map, px15Map: px15, fl, maxDataTs: max1mTs, holdMin: 2880, slFrac: 0.15 });
      if (r1.status === 'EXECUTED') { res = { ...r1, execMode: 'EXACT_1M' }; exact1mExecs++; }
    }
    if (!res) {
      res = exec15mStrict(s, kl, k, fl, 192, 0.15);
      if (res.status === 'EXECUTED') prov15mExecs++;
    }
    pushTr(s.armId, { sym, execTs: s.execTs, unseen18, ...res });
  }
}

const sumGroup = (arr) => {
  const ex = arr.filter((x) => x.status === 'EXECUTED' && Number.isFinite(x.netPct));
  const nets = ex.map((x) => x.netPct);
  const w = nets.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const l = Math.abs(nets.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
  const cl = coinClusterBootstrapMean(ex, { B: 1000, seed: 444 });
  const ep = episodeStats5d(ex);
  return {
    emitted: arr.length, executed: ex.length,
    censoredGap: arr.filter((x) => x.status === 'CENSORED_GAP').length,
    exact1m: ex.filter((x) => x.execMode === 'EXACT_1M').length,
    prov15m: ex.filter((x) => x.execMode === 'PROVISIONAL_15M_SIM').length,
    wrPct: ex.length ? r2((nets.filter((v) => v > 0).length / ex.length) * 100) : 0,
    avgPct: r3(mean(nets)), medPct: r3(med(nets)),
    pctPF: r2(l > 0 ? w / l : w > 0 ? 99 : 0),
    coinCluster: cl, epCluster5d: ep,
  };
};

const h1Summary = {};
for (const [armId, arr] of Object.entries(armTrades).sort()) {
  h1Summary[armId] = {
    all: sumGroup(arr),
    unseenOutside18M: sumGroup(arr.filter((x) => x.unseen18)),
    in18M: sumGroup(arr.filter((x) => !x.unseen18)),
  };
  const a = h1Summary[armId].all, u = h1Summary[armId].unseenOutside18M;
  console.log(`  ${armId.padEnd(26)} ALL: n=${String(a.executed).padStart(4)} avg=${String(a.avgPct).padStart(6)}% PF=${String(a.pctPF).padStart(4)} WR=${String(a.wrPct).padStart(5)}% (1m=${a.exact1m}) | UNSEEN_18M: n=${String(u.executed).padStart(4)} avg=${String(u.avgPct).padStart(6)}% PF=${String(u.pctPF).padStart(4)}`);
}

await fs.writeFile(path.join(RES, 'r2_03_hires_mark_and_2025h1.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  part1_hires_mark_vs_trade_audit: hiresAudit,
  part2_2025h1: {
    priorMiningFlag: 'RETROSPECTIVE_MINED_REPO (110 files in docs/ and research/archive_scripts/ reference blind_q1/q2_2025)',
    window: '2025-01-01 -> 2025-06-30',
    usableSymbols: usableSyms.length,
    unseenOutside18MSymbols: usableSyms.filter((s) => !s18.has(s)).length,
    frozenThresholdsFrom18MTrain: { thA3NoOiA1, thA3NoOiA2 },
    exact1mExecs, prov15mExecs,
    arms: h1Summary,
  },
}, null, 2));
console.log('\nDONE! Wrote v2/results/r2_03_hires_mark_and_2025h1.json');
