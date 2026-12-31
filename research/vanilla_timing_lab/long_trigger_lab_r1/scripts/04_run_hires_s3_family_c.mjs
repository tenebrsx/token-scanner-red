/**
 * 04_run_hires_s3_family_c.mjs — Dedicated Venue-Rich Diagnostic (25 alts + BTC, 2026-11-26..2026-12-25)
 *
 * Strictly small-sample diagnostic testing whether genuine same-venue:
 *   - book1m (real L2 depth & OBI)
 *   - mark1m/index1m/premium1m (real perp-spot basis!)
 *   - metrics5m (real 5m OI, topAcctLS, topPosLS, globalAcctLS, takerLS!)
 * add incremental value to Family C beyond OHLCV + real takerBuy + funding!
 *
 * Missing = UNKNOWN (never fabricated). Fixed $100 qty, 48h SL15, 0.40% RT + 2% SL.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  clamp, ramp, mean, r2, r3,
  parseFundingList, buildFundingPrefix, lastFundingCausal,
  sim1mLongConservative, computeOpportunityLabels1m,
  simulateFixedQtyPortfolio, weightedAvailable,
} from './lib_long_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HIRES = path.join(CACHE, 'hires_s3');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0_STR = '2026-11-26';
const D1_STR = '2026-12-25';
const DEDUP_MS = 12 * HOUR;

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}

const coins = (await fs.readdir(HIRES)).filter((x) => !x.startsWith('_')).sort();
const altCoins = coins.filter((c) => !isExcludedResMomSymbol(c));

// Load BTC 15m close series first
async function loadCoinDaily(sym) {
  const days = (await fs.readdir(path.join(HIRES, sym)))
    .filter((f) => f.endsWith('.json') && f.slice(0, 10) >= D0_STR && f.slice(0, 10) <= D1_STR)
    .sort();
  const m1Map = new Map();
  const bars15 = new Map(); // ts15 -> { o, h, l, c, v, qv, tbv, obi, prem, oiUsd, topPosLS, globalAcctLS, takerLS }
  const m5Map = new Map();
  const premMap = new Map();
  const bookMap = new Map();
  for (const fn of days) {
    const d = await readJson(path.join(HIRES, sym, fn));
    if (!d) continue;
    for (const r of (d.klines1m || [])) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0)) continue;
      m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]);
      const t15 = Math.floor(ts / M15) * M15;
      let b = bars15.get(t15);
      if (!b) { b = { ts: t15, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: 0, qv: 0, tbv: 0, lastTs: ts }; bars15.set(t15, b); }
      if (+r[2] > b.h) b.h = +r[2];
      if (+r[3] < b.l) b.l = +r[3];
      if (ts >= b.lastTs) { b.c = +r[4]; b.lastTs = ts; }
      b.v += +r[5] || 0;
      b.qv += +r[6] || 0;
      b.tbv += +r[8] || 0;
    }
    for (const r of (d.premium1m || [])) {
      const ts = +r[0]; if (ts > 0 && Number.isFinite(+r[4])) premMap.set(ts, +r[4] * 100); // %
    }
    for (const r of (d.book1m || [])) {
      // [ts, bid1, ask1, bid2, ask2, bid5, ask5, obi1, obi2, obi5, ...] -> obi2% = r[8]*100
      const ts = +r[0]; if (ts > 0 && Number.isFinite(+r[8])) bookMap.set(ts, +r[8] * 100);
    }
    for (const r of (d.metrics5m || [])) {
      if (r?.ts > 0) m5Map.set(+r.ts, r);
    }
  }
  const kl15 = [...bars15.values()].sort((a, b) => a.ts - b.ts);
  return { m1Map, kl15, m5Map, premMap, bookMap };
}

const btc = await loadCoinDaily('BTCUSDT');
const btcPx15 = new Map(btc.kl15.map((b) => [b.ts, b.c]));

const ARMS = ['H_C3_BASE', 'H_C3_PLUS_L2_BASIS_5MOI', 'H_C_L2_OBI_POS', 'H_C_NEG_BASIS_ACCUM', 'H_C_5MOI_FLUSH_RECLAIM', 'H_BASE_MOM'];
const evByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
const fieldCov = { bars: 0, hasBook: 0, hasPrem: 0, has5mOi: 0, hasTopLS: 0, hasTakerLS: 0 };

for (const sym of altCoins) {
  const { m1Map, kl15, m5Map, premMap, bookMap } = await loadCoinDaily(sym);
  if (kl15.length < 150) continue;
  const fl = parseFundingList((await readJson(path.join(FDIR, `${sym}.json`))) || []);
  const fp = buildFundingPrefix(fl);
  const px15 = new Map(kl15.map((b) => [b.ts, b.c]));
  const lastTs = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));

  for (let k = 96; k < kl15.length - 2; k++) {
    const b = kl15[k];
    const execTs = b.ts + M15;
    const endMinTs = b.ts + 14 * M1; // last closed 1m bar inside [b.ts .. b.ts+15m)
    const p24 = px15.get(b.ts - DAY);
    const p4 = px15.get(b.ts - 4 * HOUR);
    const p1 = px15.get(b.ts - HOUR);
    if (!(p24 > 0 && p4 > 0 && p1 > 0)) continue;
    let qv24 = 0; for (let i = k - 95; i <= k; i++) qv24 += kl15[i].qv;
    if (qv24 < 5_000_000) continue;
    fieldCov.bars++;

    const chg24 = ((b.c - p24) / p24) * 100;
    const ret4h = ((b.c - p4) / p4) * 100;
    const ret1h = ((b.c - p1) / p1) * 100;
    const bNow = btcPx15.get(b.ts), b4 = btcPx15.get(b.ts - 4 * HOUR);
    const rs4h = bNow > 0 && b4 > 0 ? ret4h - ((bNow - b4) / b4) * 100 : null;
    const clv = b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0.5;
    const fInfo = lastFundingCausal(fl, execTs);
    const fund8hEq = fInfo ? fInfo.rate8hEq : null;

    // Real 1h taker flow (last 4 x 15m bars)
    let v1h = 0, tb1h = 0;
    for (let i = k - 3; i <= k; i++) { v1h += kl15[i].v; tb1h += kl15[i].tbv; }
    const imb1h = v1h > 0 ? ((2 * tb1h - v1h) / v1h) * 100 : null;

    // Strictly closed same-venue L2 OBI (avg over last 15 closed 1m bars), basis, 5m OI
    let obiSum = 0, obiCnt = 0, premSum = 0, premCnt = 0;
    for (let m = 0; m < 15; m++) {
      const mts = b.ts + m * M1;
      const ov = bookMap.get(mts); if (ov != null) { obiSum += ov; obiCnt++; }
      const pv = premMap.get(mts); if (pv != null) { premSum += pv; premCnt++; }
    }
    const obi15m = obiCnt >= 10 ? obiSum / obiCnt : null;
    const prem15m = premCnt >= 10 ? premSum / premCnt : null;
    // Closed 5m metrics <= b.ts + 10m (strictly inside closed 15m bar!)
    const m5Key = b.ts + 10 * M1;
    const m5Now = m5Map.get(m5Key) || m5Map.get(b.ts + 5 * M1) || null;
    const m5_1h = m5Map.get(m5Key - HOUR) || null;
    const m5_4h = m5Map.get(m5Key - 4 * HOUR) || null;
    const oiChg1h = m5Now?.oiUsd > 0 && m5_1h?.oiUsd > 0 ? ((m5Now.oiUsd - m5_1h.oiUsd) / m5_1h.oiUsd) * 100 : null;
    const oiChg4h = m5Now?.oiUsd > 0 && m5_4h?.oiUsd > 0 ? ((m5Now.oiUsd - m5_4h.oiUsd) / m5_4h.oiUsd) * 100 : null;
    const topPosLS = m5Now?.topPosLS > 0 ? +m5Now.topPosLS : null;
    const globalLS = m5Now?.globalAcctLS > 0 ? +m5Now.globalAcctLS : null;
    const takerLS = m5Now?.takerLS > 0 ? +m5Now.takerLS : null;
    if (obi15m != null) fieldCov.hasBook++;
    if (prem15m != null) fieldCov.hasPrem++;
    if (oiChg4h != null) fieldCov.has5mOi++;
    if (topPosLS != null) fieldCov.hasTopLS++;
    if (takerLS != null) fieldCov.hasTakerLS++;

    // Base C3 (OHLCV + takerFlow + funding + 1h-equiv OI only)
    const oiStruct = oiChg4h != null
      ? (oiChg4h <= -1 ? ramp(-oiChg4h, 1, 6) : oiChg4h <= 10 ? 0.5 + 0.5 * ramp(oiChg4h, 0, 6) : Math.max(0, 1 - (oiChg4h - 10) / 15))
      : null;
    const whVsRet = topPosLS != null && globalLS != null ? ramp(topPosLS - globalLS, -0.4, 0.8) : null;
    const wBase = weightedAvailable([
      [0.30, imb1h != null ? ramp(imb1h, -5, 25) : null],
      [0.20, ramp(clv, 0.2, 0.85)],
      [0.25, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0012, 0.0003) : null],
      [0.15, oiStruct],
      [0.10, whVsRet],
    ]);
    // Enhanced C3 adding real L2 OBI + negative-basis discount + real 5m takerLS
    const wEnh = weightedAvailable([
      [0.20, imb1h != null ? ramp(imb1h, -5, 25) : null],
      [0.15, ramp(clv, 0.2, 0.85)],
      [0.20, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0012, 0.0003) : null],
      [0.15, oiStruct],
      [0.15, obi15m != null ? ramp(obi15m, -15, 25) : null],
      [0.10, prem15m != null ? 1 - ramp(prem15m, -0.15, 0.15) : null],
      [0.05, whVsRet],
    ]);

    const trig = {
      H_C3_BASE: wBase.cov >= 0.60 && wBase.score >= 70 && imb1h != null && imb1h >= 3,
      H_C3_PLUS_L2_BASIS_5MOI: wEnh.cov >= 0.70 && wEnh.score >= 70 && imb1h != null && imb1h >= 3 && obi15m != null && obi15m >= 5,
      H_C_L2_OBI_POS: obi15m != null && obi15m >= 15 && imb1h != null && imb1h >= 5 && clv >= 0.55 && chg24 <= 15,
      H_C_NEG_BASIS_ACCUM: prem15m != null && prem15m <= -0.05 && imb1h != null && imb1h >= 5 && clv >= 0.55 && chg24 <= 15,
      H_C_5MOI_FLUSH_RECLAIM: oiChg4h != null && oiChg4h <= -2.0 && oiChg1h != null && oiChg1h >= -0.3 && ret1h > 0 && imb1h != null && imb1h >= 3 && fund8hEq != null && fund8hEq <= 0,
      H_BASE_MOM: ret4h >= 3.0 && rs4h != null && rs4h > 0 && chg24 <= 30,
    };

    for (const arm of ARMS) {
      if (!trig[arm] || b.ts - lastTs[arm] < DEDUP_MS) continue;
      lastTs[arm] = b.ts;
      const tr = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, rtFeePct: 0.40, slOvershootFrac: 0.02 });
      const lbl = computeOpportunityLabels1m(execTs, m1Map, px15, btcPx15);
      evByArm[arm].push({ sym, execTs, qv24, tr, lbl });
    }
  }
}

const summary = {};
for (const arm of ARMS) {
  const evs = evByArm[arm];
  const filled = evs.filter((e) => !e.tr.censored);
  const lab12 = evs.filter((e) => e.lbl?.opp12_7_24h != null);
  const ex24 = evs.filter((e) => e.lbl?.exBtc24h != null);
  const pt = simulateFixedQtyPortfolio(filled.map((e) => ({ sym: e.sym, execTs: e.execTs, exitTs: e.tr.exitTs, qv24: e.qv24, pricePnlPct: e.tr.pricePnlPct, fundPnlPct: e.tr.fundPnlPct, feePnlPct: e.tr.feePnlPct, netPnlPct: e.tr.netPnlPct })), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE' });
  summary[arm] = {
    signals: evs.length,
    filled: filled.length,
    censored: evs.length - filled.length,
    uniqueCoins: new Set(evs.map((e) => e.sym)).size,
    opp12Pct: lab12.length ? r2((lab12.filter((e) => e.lbl.opp12_7_24h === 1).length / lab12.length) * 100) : null,
    exBtc24h: ex24.length ? r3(mean(ex24.map((e) => e.lbl.exBtc24h))) : null,
    avgNet48Pct: filled.length ? r3(mean(filled.map((e) => e.tr.netPnlPct))) : null,
    portEq: pt.finalEq,
    pf: pt.pf,
    maxDdPct: pt.maxDdPct,
  };
}

const out = { generatedAtUtc: new Date().toISOString(), window: `${D0_STR}..${D1_STR}`, altCoinsCount: altCoins.length, fieldCov, note: 'Small-sample 25-alt diagnostic with real L2 OBI, mark/index basis, and 5m OI (NOT pooled with 18M 1h OI).', summary };
await fs.writeFile(path.join(OUT, '04_hires_s3_family_c.json'), JSON.stringify(out, null, 2));
console.log('HIRES_S3 FAMILY C DIAGNOSTIC:', JSON.stringify(out, null, 2));
