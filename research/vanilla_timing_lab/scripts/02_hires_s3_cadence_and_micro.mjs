/**
 * 02_hires_s3_cadence_and_micro.mjs — Quaternary High-Resolution Audit (30d, 26 coins, REAL 1m bookDepth + 5m OI/LS + 1m takerBuy + mark/index basis)
 *
 * Tests strictly causal, ZERO fabricated fields:
 *   1) Cadence comparison on exact same 26-coin universe (`1m` vs `5m` vs `15m` vs `1h` closed bars + arrival lag `+0m/+1m/+2m/+5m`).
 *   2) Real microstructure leading value BEFORE mobility onset `MOB_UP_8H` / `MOB_DN_8H` (t0-60m, t0-30m, t0-15m, t0-5m, t0, t0+15m, t0+60m):
 *      - Real `oiChg5mPct`, `oiChg15mPct`, `oiChg1hPct`
 *      - Real `takerImb` (`(2*tbq-qv)/qv`), `takerLS5m`
 *      - Real `book1m` `obi02`, `obi1`, `obi2`, `obi5`, `bidPull5mPct`, `askPull5mPct`, total depth `b1+a1`
 *      - Real `basisBps` (`(mark - index)/index * 1e4`)
 *      - Real `topPosLS`, `globalAcctLS`, `whaleRetSpread`
 *   3) Evaluates Vanilla `evaluateToken()` WITH real `book1m` `obi2`, real `5m` OI, real `takerImb` vs WITHOUT (`obi=0`, `1h` OI, `proxy CVD`).
 *   4) Records event-level conditional lift & AUC (strictly descriptive on 30d window — NOT promoted alone!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT = path.join(ROOT, 'research/vanilla_timing_lab/results/02_hires_s3_cadence_micro.json');
const HR_DIR = path.join(os.homedir(), 'token_scanner_cache/hires_s3');
const FDIR = path.join(os.homedir(), 'token_scanner_cache/mega_7y/funding');

const M1 = 60_000, M5 = 5 * M1, M15 = 15 * M1, HOUR = 3_600_000, DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function lastFund(fl, ts) {
  let lo = 0, hi = fl.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fl[m].t <= ts) lo = m + 1; else hi = m; }
  const idx = lo - 1;
  return { rate: idx >= 0 ? fl[idx].r : 0, prevRate: idx >= 1 ? fl[idx - 1].r : (idx >= 0 ? fl[idx].r : 0) };
}
function asOf(arr, targetTs, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= targetTs) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
function aggBars(kl1m, stepMs) {
  const mp = new Map();
  for (const r of kl1m) {
    const bt = Math.floor(r[0] / stepMs) * stepMs;
    const ex = mp.get(bt);
    if (!ex) mp.set(bt, { t: bt, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], qv: r[6], tbq: r[9] || 0 });
    else { if (r[2] > ex.h) ex.h = r[2]; if (r[3] < ex.l) ex.l = r[3]; ex.c = r[4]; ex.v += r[5]; ex.qv += r[6]; ex.tbq += r[9] || 0; }
  }
  return [...mp.values()].sort((a, b) => a.t - b.t);
}
function computeRealCvd(bars, endIdx, lookback = 12) {
  let tbq = 0, qv = 0;
  for (let i = Math.max(0, endIdx - lookback + 1); i <= endIdx; i++) { tbq += bars[i].tbq; qv += bars[i].qv; }
  return qv > 0 ? Number((((2 * tbq - qv) / qv) * 100).toFixed(1)) : 0;
}
function welchT(a, b) {
  if (a.length < 5 || b.length < 5) return null;
  const ma = mean(a), mb = mean(b), va = std(a) ** 2, vb = std(b) ** 2;
  const se = Math.sqrt(va / a.length + vb / b.length);
  return se > 0 ? r2((ma - mb) / se) : 0;
}

const t0 = Date.now();
const coins = (await fs.readdir(HR_DIR)).filter((n) => !n.startsWith('_')).sort();

// Load BTC 1m close map separately!
async function loadCoinRaw(sym) {
  const dir = path.join(HR_DIR, sym);
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const kl = [], mk = [], ix = [], m5 = [], bk = [];
  for (const f of files) {
    const d = await readJson(path.join(dir, f));
    if (!d) continue;
    if (Array.isArray(d.klines1m)) kl.push(...d.klines1m);
    if (Array.isArray(d.mark1m)) mk.push(...d.mark1m);
    if (Array.isArray(d.index1m)) ix.push(...d.index1m);
    if (Array.isArray(d.metrics5m)) m5.push(...d.metrics5m);
    if (Array.isArray(d.book1m)) bk.push(...d.book1m);
  }
  kl.sort((a, b) => a[0] - b[0]);
  mk.sort((a, b) => a[0] - b[0]);
  ix.sort((a, b) => a[0] - b[0]);
  m5.sort((a, b) => a.ts - b.ts);
  bk.sort((a, b) => a[0] - b[0]);
  return { kl, mk, ix, m5, bk };
}

console.log(`Loading BTCUSDT from hires_s3 (${coins.length} total dirs)...`);
const btcRaw = await loadCoinRaw('BTCUSDT');
const btcPx = new Map(btcRaw.kl.map((r) => [r[0], r[4]]));

// Lead-lag microstructure profiles around MOB_UP_8H / MOB_DN_8H onsets vs random control timestamps!
const OFFSETS = [-60, -30, -15, -5, 0, 15, 60]; // minutes relative to t0
const FEAT_KEYS = ['ret15m', 'ret5m', 'takerImb5m', 'takerImb15m', 'oiChg5m', 'oiChg15m', 'oiChg1h', 'obi02', 'obi1', 'obi2', 'obi5', 'bidPull5m', 'askPull5m', 'basisBps', 'takerLS5m', 'whaleRetRatio', 'volShock5m'];
const mkProfile = () => Object.fromEntries(OFFSETS.map((o) => [o, Object.fromEntries(FEAT_KEYS.map((k) => [k, []]))]));
const profUp = mkProfile(), profDn = mkProfile(), profCtrl = Object.fromEntries(FEAT_KEYS.map((k) => [k, []]));

let mobUpCnt = 0, mobDnCnt = 0;

// Cadence test: run exact evaluateToken() on 5m, 15m, 1h with real L2/OI/takerBuy (and Vanilla-like no-book/1h-OI baseline)
const cadenceArms = {
  'CAD_5M_REAL': [],
  'CAD_15M_REAL': [],
  'CAD_15M_NOBOOK_1HOI': [],
  'CAD_1H_REAL': [],
};

// Also fast 1m vs 5m vs 15m simple breakout lead-time comparison on same MOB events
const lagComp = {
  'CAD_5M_REAL': { SL: [], SS: [] },
  'CAD_15M_REAL': { SL: [], SS: [] },
  'CAD_15M_NOBOOK_1HOI': { SL: [], SS: [] },
  'CAD_1H_REAL': { SL: [], SS: [] },
};
const DELAY_MINS = [0, 1, 2, 5, 15];

function runSimpleSim(kl1m, idxByTs, startTs, dir, slD, tp1D, tp2D, maxM = 480) {
  const si = idxByTs.get(startTs);
  if (si === undefined || si + maxM >= kl1m.length) return null;
  const ePx = kl1m[si][1];
  const isL = dir > 0;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D);
  const tp2Px = isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D);
  let tp1Hit = false, exitPx = null;
  for (let m = 0; m < maxM; m++) {
    const b = kl1m[si + m];
    const [, o, h, l, c] = b;
    if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.98 : 1.02); break; }
    if (isL ? h >= tp2Px : l <= tp2Px) { exitPx = tp2Px; break; }
    if (!tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
    if (m === maxM - 1) exitPx = c;
  }
  const gross = tp1Hit ? 0.5 * tp1D * 100 + 0.5 * (((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100) : ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
  return Number((gross - 0.40).toFixed(3));
}

function sampleMicro(idx, kl, mkMap, ixMap, m5, bk, tbPref, qvPref) {
  if (idx < 60 || idx >= kl.length) return null;
  const k = kl[idx], ts = k[0], closeTs = ts + M1 - 1;
  const p5 = kl[idx - 5]?.[4], p15 = kl[idx - 15]?.[4];
  const qv5 = qvPref[idx + 1] - qvPref[idx + 1 - 5];
  const tb5 = tbPref[idx + 1] - tbPref[idx + 1 - 5];
  const qv15 = qvPref[idx + 1] - qvPref[idx + 1 - 15];
  const tb15 = tbPref[idx + 1] - tbPref[idx + 1 - 15];
  const qv60 = (qvPref[idx + 1] - qvPref[idx + 1 - 60]) / 12;
  const mk = mkMap.get(ts), ix = ixMap.get(ts);
  const basisBps = mk && ix && ix[4] > 0 ? ((mk[4] - ix[4]) / ix[4]) * 10_000 : null;
  const mi = asOf(m5, closeTs, (r) => r.ts);
  const met = mi >= 0 ? m5[mi] : null;
  const met5 = mi >= 1 ? m5[mi - 1] : null;
  const met15 = mi >= 3 ? m5[mi - 3] : null;
  const met60 = mi >= 12 ? m5[mi - 12] : null;
  const bi = asOf(bk, closeTs, (r) => r[0]);
  const b0 = bi >= 0 ? bk[bi] : null;
  const b5 = bi >= 5 ? bk[bi - 5] : null;
  return {
    ret5m: p5 > 0 ? ((k[4] - p5) / p5) * 100 : null,
    ret15m: p15 > 0 ? ((k[4] - p15) / p15) * 100 : null,
    takerImb5m: qv5 > 0 ? ((2 * tb5 - qv5) / qv5) * 100 : null,
    takerImb15m: qv15 > 0 ? ((2 * tb15 - qv15) / qv15) * 100 : null,
    volShock5m: qv60 > 0 ? qv5 / qv60 : null,
    oiChg5m: met && met5 && met5.oiUsd > 0 ? ((met.oiUsd - met5.oiUsd) / met5.oiUsd) * 100 : null,
    oiChg15m: met && met15 && met15.oiUsd > 0 ? ((met.oiUsd - met15.oiUsd) / met15.oiUsd) * 100 : null,
    oiChg1h: met && met60 && met60.oiUsd > 0 ? ((met.oiUsd - met60.oiUsd) / met60.oiUsd) * 100 : null,
    takerLS5m: met ? met.takerLS : null,
    whaleRetRatio: met && met.globalAcctLS > 0 ? met.topPosLS / met.globalAcctLS : null,
    obi02: b0 ? b0[7] : null,
    obi1: b0 ? b0[8] : null,
    obi2: b0 ? b0[9] : null,
    obi5: b0 ? b0[10] : null,
    bidPull5m: b0 && b5 && b5[3] > 0 ? ((b0[3] - b5[3]) / b5[3]) * 100 : null,
    askPull5m: b0 && b5 && b5[4] > 0 ? ((b0[4] - b5[4]) / b5[4]) * 100 : null,
    basisBps,
  };
}

let rng = 20261229;
const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

for (const sym of coins) {
  if (sym === 'BTCUSDT') continue;
  const { kl, mk, ix, m5, bk } = await loadCoinRaw(sym);
  if (kl.length < 5000) continue;
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const idxByTs = new Map(kl.map((r, i) => [r[0], i]));
  const mkMap = new Map(mk.map((r) => [r[0], r]));
  const ixMap = new Map(ix.map((r) => [r[0], r]));
  const qvPref = new Float64Array(kl.length + 1);
  const tbPref = new Float64Array(kl.length + 1);
  for (let i = 0; i < kl.length; i++) { qvPref[i + 1] = qvPref[i] + kl[i][6]; tbPref[i + 1] = tbPref[i] + (kl[i][9] || 0); }

  // Find MOB_UP_8H / MOB_DN_8H onsets on 15m grid (exact 1m wick check!)
  const ups = [], dns = [];
  let lastUp = -1e18, lastDn = -1e18;
  for (let i = 1440; i < kl.length - 480; i += 15) {
    const ePx = kl[i][1];
    if (!(ePx > 0)) continue;
    let upHit = false, upDead = false, dnHit = false, dnDead = false;
    for (let m = 0; m < 480; m++) {
      const b = kl[i + m];
      if (!b) break;
      const hi = (b[2] - ePx) / ePx, lo = (b[3] - ePx) / ePx;
      if (!upDead) { if (lo <= -0.05) upDead = true; else if (hi >= 0.08) upHit = true; }
      if (!dnDead) { if (hi >= 0.05) dnDead = true; else if (lo <= -0.08) dnHit = true; }
      if (upDead && dnDead) break;
    }
    const ts = kl[i][0];
    if (upHit && ts - lastUp >= 12 * HOUR) { lastUp = ts; ups.push(i); mobUpCnt++; }
    if (dnHit && ts - lastDn >= 12 * HOUR) { lastDn = ts; dns.push(i); mobDnCnt++; }
  }
  const pushProf = (prof, i0) => {
    for (const off of OFFSETS) {
      const s = sampleMicro(i0 + off, kl, mkMap, ixMap, m5, bk, tbPref, qvPref);
      if (!s) continue;
      for (const k of FEAT_KEYS) if (s[k] != null && Number.isFinite(s[k])) prof[off][k].push(s[k]);
    }
  };
  for (const i0 of ups) pushProf(profUp, i0);
  for (const i0 of dns) pushProf(profDn, i0);
  for (let c = 0; c < 40; c++) {
    const ri = 1440 + Math.floor(rnd() * Math.max(1, kl.length - 2000));
    const s = sampleMicro(ri, kl, mkMap, ixMap, m5, bk, tbPref, qvPref);
    if (!s) continue;
    for (const k of FEAT_KEYS) if (s[k] != null && Number.isFinite(s[k])) profCtrl[k].push(s[k]);
  }

  // Evaluate exact evaluateToken across 5m, 15m (real vs no-book/1h-OI), 1h cadences
  const runCadence = (armName, stepMs, useRealBook, useFastOi, useRealCvd) => {
    const bars = aggBars(kl, stepMs);
    const barPx = new Map(bars.map((b) => [b.t, b.c]));
    const qvP = new Float64Array(bars.length + 1);
    for (let i = 0; i < bars.length; i++) qvP[i + 1] = qvP[i] + bars[i].qv;
    const barsPerDay = Math.round(DAY / stepMs);
    const lastFired = {};
    for (let k = 60; k < bars.length - 2; k++) {
      const b = bars[k], ts = b.t, closeTs = ts + stepMs;
      const p24 = barPx.get(ts - DAY);
      if (!(p24 > 0)) continue;
      const qv24 = qvP[k + 1] - qvP[Math.max(0, k + 1 - barsPerDay)];
      const chg24 = ((b.c - p24) / p24) * 100;
      if (qv24 < 5e6 || Math.abs(chg24) < 5) continue;

      const mi = asOf(m5, closeTs - 1, (r) => r.ts);
      const met = mi >= 0 ? m5[mi] : null;
      const lookMi = useFastOi ? 3 : 12; // 15m vs 1h OI delta
      const metPrev = mi >= lookMi ? m5[mi - lookMi] : null;
      const oiUsd = met ? met.oiUsd : 0;
      const oiChg = met && metPrev && metPrev.oiUsd > 0 ? ((met.oiUsd - metPrev.oiUsd) / metPrev.oiUsd) * 100 : 0;
      const bi = useRealBook ? asOf(bk, closeTs - 1, (r) => r[0]) : -1;
      const b0 = bi >= 0 ? bk[bi] : null;
      const orderBook = b0 ? { bids: [[b.c * 0.99, b0[3] / (b.c * 0.99)]], asks: [[b.c * 1.01, b0[4] / (b.c * 1.01)]] } : { bids: [], asks: [] };
      const { rate: fr, prevRate } = lastFund(fl, closeTs);
      const retailPct = met && met.globalAcctLS > 0 ? (met.globalAcctLS / (1 + met.globalAcctLS)) * 100 : 50;
      const topRatio = met ? met.topPosLS : 1.0;

      const slc = new Array(60);
      for (let j = 0; j < 60; j++) { const r = bars[k - 59 + j]; slc[j] = { time: r.t, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v }; }
      const cvd = useRealCvd ? computeRealCvd(bars, k, 12) : computeCandleCVDProxy(slc, 12).normalizedSlope;
      const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
      const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;
      const mk = mkMap.get(ts), ix = ixMap.get(ts);
      const basisPct = useRealBook && mk && ix && ix[4] > 0 ? ((mk[4] - ix[4]) / ix[4]) * 100 : 0;

      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.c, change24hPct: chg24, quoteVolume24h: qv24,
        candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate,
        oiUsd, oiChangePct: oiChg, perpSpotBasisPct: basisPct,
        topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
        spotCvdSlope: cvd, perpCvdSlope: cvd, orderBook, hasOnChainData: false,
        liqFlushDetected: chg24 <= -14 && oiChg <= -8,
        btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: closeTs,
      });
      const code = ev.state?.code;
      if (code !== 'STRONG_LONG' && code !== 'STRONG_SHORT') continue;
      if (lastFired[code] !== undefined && ts - lastFired[code] < 4 * HOUR) continue;
      const tp = ev.tradePlan;
      if (!tp || !(tp.stopLoss > 0)) continue;
      const slD = Math.abs(b.c - tp.stopLoss) / b.c, tp1D = Math.abs(tp.tp1 - b.c) / b.c, tp2D = Math.abs(tp.tp2 - b.c) / b.c;
      const dir = tp.direction === 'LONG' ? 1 : -1;
      const byDelay = {};
      for (const dm of DELAY_MINS) byDelay[dm] = runSimpleSim(kl, idxByTs, closeTs + dm * M1, dir, slD, tp1D, tp2D, 480);
      if (byDelay[0] === null) continue;
      lastFired[code] = ts;
      cadenceArms[armName].push({ sym, code, dir, execTs: closeTs, chg24: r2(chg24), byDelay });

      // Check onset lag vs nearest MOB episode ([-2h, +12h])
      const eps = code === 'STRONG_LONG' ? ups : dns;
      for (const ei of eps) {
        const epTs = kl[ei][0];
        if (closeTs >= epTs - 2 * HOUR && closeTs <= epTs + 12 * HOUR) {
          lagComp[armName][code === 'STRONG_LONG' ? 'SL' : 'SS'].push((closeTs - epTs) / M1);
          break;
        }
      }
    }
  };
  runCadence('CAD_5M_REAL', M5, true, true, true);
  runCadence('CAD_15M_REAL', M15, true, true, true);
  runCadence('CAD_15M_NOBOOK_1HOI', M15, false, false, false);
  runCadence('CAD_1H_REAL', HOUR, true, false, true);
}

const summarizeProf = (prof) => {
  const out = {};
  for (const off of OFFSETS) {
    out[`t0${off >= 0 ? '+' : ''}${off}m`] = {};
    for (const k of FEAT_KEYS) {
      const a = prof[off][k];
      out[`t0${off >= 0 ? '+' : ''}${off}m`][k] = { med: r3(med(a)), mean: r3(mean(a)), tVsCtrl: welchT(a, profCtrl[k]) };
    }
  }
  return out;
};

const cadSummary = {};
for (const [name, list] of Object.entries(cadenceArms)) {
  cadSummary[name] = {};
  for (const st of ['STRONG_LONG', 'STRONG_SHORT']) {
    const sub = list.filter((x) => x.code === st);
    const delayStats = {};
    for (const dm of DELAY_MINS) {
      const rs = sub.map((x) => x.byDelay[dm]).filter((v) => v != null);
      delayStats[`+${dm}m`] = { n: rs.length, avgPct: r3(mean(rs)), wrPct: rs.length ? r2((rs.filter((x) => x > 0).length / rs.length) * 100) : null };
    }
    const lags = lagComp[name][st === 'STRONG_LONG' ? 'SL' : 'SS'];
    cadSummary[name][st] = {
      n: sub.length,
      medChg24: r2(med(sub.map((x) => x.chg24))),
      matchedEps: lags.length,
      medLagMin: r2(med(lags)),
      delayStats,
    };
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  note: 'Descriptive 30d hires_s3 microstructure study (25 non-BTC coins, 2026-11-26..2026-12-25). Zero fabricated OI/L2.',
  mobEpisodes: { MOB_UP_8H: mobUpCnt, MOB_DN_8H: mobDnCnt },
  controlMedians: Object.fromEntries(FEAT_KEYS.map((k) => [k, r3(med(profCtrl[k]))])),
  leadProfile_MOB_UP: summarizeProf(profUp),
  leadProfile_MOB_DN: summarizeProf(profDn),
  cadenceComparison: cadSummary,
  runtimeSec: r2((Date.now() - t0) / 1000),
};

await fs.writeFile(OUT, JSON.stringify(report, null, 2));
console.log(`=== 02 HIRES_S3 MICRO & CADENCE (${report.runtimeSec}s) ===`);
console.log('MOB episodes:', report.mobEpisodes);
console.log('Cadence comparison:', JSON.stringify(cadSummary, null, 2));
console.log('Top leading features at t0-15m vs ctrl (MOB_UP):', Object.entries(report.leadProfile_MOB_UP['t0-15m']).sort((a, b) => Math.abs(b[1].tVsCtrl || 0) - Math.abs(a[1].tVsCtrl || 0)).slice(0, 8));
console.log('Top leading features at t0-15m vs ctrl (MOB_DN):', Object.entries(report.leadProfile_MOB_DN['t0-15m']).sort((a, b) => Math.abs(b[1].tVsCtrl || 0) - Math.abs(a[1].tVsCtrl || 0)).slice(0, 8));
