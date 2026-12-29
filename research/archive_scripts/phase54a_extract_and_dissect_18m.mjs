/**
 * PHASE 54A — ARCHITECT + EXECUTIONER 18-MONTH EXTRACTION & DISSECTION
 * Full 18M (2025-07-01 -> 2026-12-25) across 155 common coins in ALL 4 archives:
 *   H2_25 (2025-07-01..2025-12-31) | H1_26 (2026-01-01..2026-06-30) | H2_26 (2026-07-01..2026-12-25)
 *
 * STRICT ANTI-CHEAT:
 *   - Signal evaluated strictly at closed 15m bar `i` (using bars [i-48..i], oi/whale/retail <= ts-1h, funding <= ts)
 *   - V5 daily features (CVD+CLV multi-EWM MAD RobZ, rv20Pct, ret7Z) strictly from closed UTC days < activeDay
 *   - Captures next 288 15m bars (72h) with exact funding settlement delta per bar + state exit flags
 *   - Saves compact `phase54_events_18m.json` so Phase 54B/54C torture & fusion run in <1s!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const ARCHIVES = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];
const MEGA_1D = path.join(CACHE, 'mega_7y', '1d');
const OUT_JSON = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const BAR_MS = 15 * 60_000;
const START_MS = Date.UTC(2025, 6, 1);   // 2025-07-01
const MID1_MS  = Date.UTC(2026, 0, 1);   // 2026-01-01
const MID2_MS  = Date.UTC(2026, 6, 1);   // 2026-07-01
const END_MS   = Date.UTC(2026, 11, 25); // 2026-12-25
const WINDOW = 48;
const FWD_BARS = 288; // 72h

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[midOr(m - 1)] + s[m]) / 2; };
const midOr = (i) => Math.max(0, i);

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}
function mergeByTs(lists, getTs) {
  const mp = new Map();
  for (const arr of lists) for (const r of arr || []) { const t = getTs(r); if (Number.isFinite(t)) mp.set(t, r); }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}

async function buildCausalDailyV5() {
  const files = (await fs.readdir(MEGA_1D)).filter((f) => f.endsWith('.json'));
  const bySymDay = {};
  const syms = [];
  for (const f of files) {
    const sym = f.replace('.json', '');
    const raw = await readJson(path.join(MEGA_1D, f));
    if (!Array.isArray(raw) || raw.length < 40) continue;
    const mp = new Map();
    for (const r of raw) {
      const ts = Number(r[0]);
      if (ts < Date.UTC(2025, 4, 1) || ts > END_MS) continue;
      const h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), qv = Number(r[5] || 0), tbq = Number(r[7] || 0);
      if (!(c > 0)) continue;
      mp.set(ts, { c, h, l, qv, cvd: qv > 0 ? (2 * tbq - qv) / qv : null, clv: h > l ? (2 * c - h - l) / (h - l) : null });
    }
    if (mp.size >= 30) { bySymDay[sym] = mp; syms.push(sym); }
  }

  // BTC SMA50 causal map
  const btcDay = bySymDay.BTCUSDT || new Map();
  const btcSma50 = new Map();
  const allDays = [];
  for (let d = Date.UTC(2025, 4, 1); d <= END_MS; d += DAY_MS) allDays.push(d);
  for (let di = 50; di < allDays.length; di++) {
    const active = allDays[di];
    const cs = [];
    for (let k = 50; k >= 1; k--) { const b = btcDay.get(active - k * DAY_MS); if (b?.c > 0) cs.push(b.c); }
    if (cs.length >= 40) btcSma50.set(active, { lastC: cs.at(-1), sma50: mean(cs), above: cs.at(-1) > mean(cs) });
  }

  const feat = {};
  for (const sym of syms) feat[sym] = new Map();
  const wMulti = [[3, 0.25], [7, 0.50], [21, 0.25]];
  const ewm = (vals, hl) => {
    const alpha = 1 - Math.exp(-Math.LN2 / hl);
    let num = 0, den = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i]; if (!Number.isFinite(v)) continue;
      const w = (1 - alpha) ** (vals.length - 1 - i);
      num += v * w; den += w;
    }
    return den > 0 ? num / den : null;
  };
  const robZ = (arr) => {
    const vals = arr.filter((x) => Number.isFinite(x));
    if (vals.length < 5) return arr.map(() => 0);
    const med = median(vals);
    const mad = median(vals.map((x) => Math.abs(x - med))) * 1.4826 || std(vals) || 1;
    return arr.map((v) => Math.max(-4, Math.min(4, (v - med) / mad)));
  };
  for (let di = 30; di < allDays.length; di++) {
    const activeDay = allDays[di];
    if (activeDay < START_MS - DAY_MS) continue;
    const hist = allDays.slice(Math.max(0, di - 28), di);
    const rows = [], cvds = [], clvs = [];
    for (const sym of syms) {
      const mp = bySymDay[sym];
      const ca = [], la = [], cs = [];
      for (const hd of hist) {
        const b = mp.get(hd); ca.push(b ? b.cvd : null); la.push(b ? b.clv : null); if (b?.c > 0) cs.push(b.c);
      }
      if (cs.length < 15) continue;
      let scC = 0, wC = 0, scL = 0, wL = 0;
      for (const [hl, wt] of wMulti) {
        const ec = ewm(ca, hl); if (ec != null) { scC += ec * wt; wC += wt; }
        const el = ewm(la, hl); if (el != null) { scL += el * wt; wL += wt; }
      }
      if (wC <= 0) continue;
      const rets = [];
      for (let i = Math.max(1, cs.length - 20); i < cs.length; i++) rets.push(Math.log(cs[i] / cs[i - 1]));
      const rv20Pct = Math.max(3.0, std(rets) * 100);
      const ret7 = cs.length >= 8 ? (cs.at(-1) / cs.at(-8) - 1) : 0;
      const ret7Z = (ret7 * 100) / (rv20Pct * Math.sqrt(7));
      rows.push({ sym, rv20Pct, ret7, ret7Z });
      cvds.push(scC / wC); clvs.push(wL > 0 ? scL / wL : 0);
    }
    const zC = robZ(cvds), zL = robZ(clvs);
    for (let i = 0; i < rows.length; i++) {
      feat[rows[i].sym].set(activeDay, {
        robz: Number((0.85 * zC[i] + 0.15 * zL[i]).toFixed(3)),
        cvdZ: Number(zC[i].toFixed(3)),
        clvZ: Number(zL[i].toFixed(3)),
        rv20Pct: Number(rows[i].rv20Pct.toFixed(2)),
        ret7: Number(rows[i].ret7.toFixed(4)),
        ret7Z: Number(rows[i].ret7Z.toFixed(3))
      });
    }
  }
  return { feat, btcSma50 };
}

const t0 = Date.now();
console.log('Building causal 18M daily V5 features & BTC SMA50...');
const { feat: dailyV5, btcSma50 } = await buildCausalDailyV5();
console.log(`Daily V5 done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const sets = [];
for (const [d] of ARCHIVES) {
  sets.push(new Set((await fs.readdir(path.join(CACHE, d, 'klines15m'))).filter((f) => f.endsWith('.json'))));
}
const commonSyms = [...sets[0]].filter((f) => sets.every((s) => s.has(f))).map((f) => f.replace('.json', '')).sort();
console.log(`Common 18M coins across all 4 archives: ${commonSyms.length}`);

async function loadCoin18m(sym) {
  const kLists = [], fLists = [], oiMp = new Map(), whMp = new Map(), rtMp = new Map();
  await Promise.all(ARCHIVES.map(async ([d, md]) => {
    const [k, f, m] = await Promise.all([
      readJson(path.join(CACHE, d, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, d, 'funding', `${sym}.json`)),
      readJson(path.join(CACHE, d, md, `${sym}.json`))
    ]);
    kLists.push(k); fLists.push(f);
    if (m?.oi1h) for (const [ts, v] of Object.entries(m.oi1h)) oiMp.set(Number(ts), Number(v));
    if (m?.whale1h) for (const [ts, v] of Object.entries(m.whale1h)) whMp.set(Number(ts), Number(v));
    if (m?.retail1h) for (const [ts, v] of Object.entries(m.retail1h)) rtMp.set(Number(ts), Number(v));
  }));
  return {
    sym,
    klines: mergeByTs(kLists, (r) => Number(r[0])),
    funding: mergeByTs(fLists, (r) => Number(r.time)),
    oiArr: [...oiMp.entries()].sort((a, b) => a[0] - b[0]),
    whArr: [...whMp.entries()].sort((a, b) => a[0] - b[0]),
    rtArr: [...rtMp.entries()].sort((a, b) => a[0] - b[0])
  };
}

const btcData = await loadCoin18m('BTCUSDT');
const btcClose = new Map(btcData.klines.map((r) => [Number(r[0]), Number(r[4])]));

const greenCnt = new Map(), totCnt = new Map();
const rawCoins = [];
for (let i = 0; i < commonSyms.length; i += 20) {
  rawCoins.push(...await Promise.all(commonSyms.slice(i, i + 20).map(loadCoin18m)));
}
console.log(`Loaded ${rawCoins.length} coins (18M) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Pass 1: build exact breadthGreenPct across ALL 155 coins
for (const c of rawCoins) {
  const k = c.klines;
  for (let i = 96; i < k.length; i++) {
    const ts = Number(k[i][0]);
    if (ts < START_MS || ts > END_MS) continue;
    const cl = Number(k[i][4]), r24 = Number(k[i - 96][4]);
    if (!(cl > 0 && r24 > 0)) continue;
    totCnt.set(ts, (totCnt.get(ts) || 0) + 1);
    if (cl > r24) greenCnt.set(ts, (greenCnt.get(ts) || 0) + 1);
  }
}

// Pass 2: run evaluateToken once per coin on active-mover bars, extract events + compact forward 72h bars
const ENTRY_SET = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const events = [];
const countsByHalf = { H2_25: {}, H1_26: {}, H2_26: {} };
const halfOf = (ts) => (ts < MID1_MS ? 'H2_25' : ts < MID2_MS ? 'H1_26' : 'H2_26');

for (const coin of rawCoins) {
  const k = coin.klines;
  if (k.length < 200) continue;
  const qvPref = new Float64Array(k.length + 1);
  for (let i = 0; i < k.length; i++) qvPref[i + 1] = qvPref[i] + Number(k[i][6] || 0);
  const v5Map = dailyV5[coin.sym];

  // Quick index map ts -> k index for funding summation
  let fIdx = 0, oIdx = 0, wIdx = 0, rIdx = 0;
  // Precompute active entry indices first, then also evaluate opp/kill flags ONLY on bars within +288 of an entry!
  const sigAt = new Map();
  for (let i = 96; i < k.length - 2; i++) {
    const ts = Number(k[i][0]);
    if (ts < START_MS || ts > END_MS) continue;
    const cl = Number(k[i][4]), r24 = Number(k[i - 96][4]);
    if (!(cl > 0 && r24 > 0)) continue;
    const chg24h = ((cl - r24) / r24) * 100;
    const qv24 = qvPref[i + 1] - qvPref[i + 1 - 96];
    if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;

    while (fIdx + 1 < coin.funding.length && coin.funding[fIdx + 1].time <= ts) fIdx++;
    const fundRate = coin.funding.length && coin.funding[fIdx].time <= ts ? coin.funding[fIdx].rate : 0;

    while (oIdx + 1 < coin.oiArr.length && coin.oiArr[oIdx + 1][0] <= ts - HOUR_MS) oIdx++;
    let oiChg4h = 0;
    if (coin.oiArr.length && coin.oiArr[oIdx][0] <= ts - HOUR_MS) {
      const oiNow = coin.oiArr[oIdx][1];
      const oiPrev = lastAtOrBefore(coin.oiArr, ts - 5 * HOUR_MS, (x) => x[0]);
      if (oiPrev && oiPrev[1] > 0) oiChg4h = Math.max(-30, Math.min(40, ((oiNow - oiPrev[1]) / oiPrev[1]) * 100));
    }
    while (wIdx + 1 < coin.whArr.length && coin.whArr[wIdx + 1][0] <= ts - HOUR_MS) wIdx++;
    const whale = coin.whArr.length && coin.whArr[wIdx][0] <= ts - HOUR_MS ? coin.whArr[wIdx][1] : null;
    while (rIdx + 1 < coin.rtArr.length && coin.rtArr[rIdx + 1][0] <= ts - HOUR_MS) rIdx++;
    const retail = coin.rtArr.length && coin.rtArr[rIdx][0] <= ts - HOUR_MS ? coin.rtArr[rIdx][1] : null;

    const slice = [];
    let low48 = Infinity, high48 = -Infinity;
    for (let j = i - WINDOW; j <= i; j++) {
      const b = k[j]; const hi = Number(b[2]), lo = Number(b[3]);
      if (lo < low48) low48 = lo; if (hi > high48) high48 = hi;
      slice.push({ time: Number(b[0]), open: Number(b[1]), high: hi, low: lo, close: Number(b[4]), volume: Number(b[5] || 0) });
    }
    const cvd = computeCandleCVDProxy(slice, 10);
    const btcNow = btcClose.get(ts) || 0;
    const btc1h = btcClose.get(ts - 4 * BAR_MS) || 0;
    const btc24 = btcClose.get(ts - 96 * BAR_MS) || 0;
    const btc7d = btcClose.get(ts - 672 * BAR_MS) || 0;
    const btc1hPct = btcNow > 0 && btc1h > 0 ? ((btcNow - btc1h) / btc1h) * 100 : 0;
    const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
    const btcChg7d = btcNow > 0 && btc7d > 0 ? ((btcNow - btc7d) / btc7d) * 100 : 0;

    const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
    const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
    const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
    const last6High = Math.max(...slice.slice(-6).map((c) => c.high));
    const prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));

    const res = evaluateToken({
      symbol: coin.sym, exchange: 'BACKTEST', price: cl, change24hPct: chg24h, quoteVolume24h: qv24,
      candles: slice, fundingRate: fundRate, oiChangePct: oiChg4h,
      oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
      spotCvdSlope: cvd.normalizedSlope, perpCvdSlope: cvd.normalizedSlope,
      liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
      hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
      pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
    });
    const code = res.state?.code;
    sigAt.set(i, { code, spotCvd: cvd.normalizedSlope, bosBull: Boolean(res.metrics?.structure?.bosBullish), chochBear: Boolean(res.metrics?.structure?.chochBearish) });
    if (!ENTRY_SET.has(code) || !res.tradePlan?.stopLoss || !res.tradePlan?.tp1 || !res.tradePlan?.tp2) continue;

    const dayMs = Math.floor(ts / DAY_MS) * DAY_MS;
    const v5 = v5Map?.get(dayMs) || null;
    const sma = btcSma50.get(dayMs) || null;
    const chg72h = i >= 288 && k[i - 288][4] > 0 ? ((cl - Number(k[i - 288][4])) / Number(k[i - 288][4])) * 100 : null;
    const atr = res.metrics?.volRegime?.atr || cl * 0.015;
    const slDistPct = Math.abs(res.tradePlan.stopLoss - cl) / cl * 100;
    const tot = totCnt.get(ts) || 0;
    const breadth = tot ? ((greenCnt.get(ts) || 0) / tot) * 100 : 50;

    // Compact forward 288 bars: [o, h, l, c, fundInBar, flagBits]
    // flagBits: 1=FORCE_EXIT, 2=SQUEEZE_TRAP, 4=OPP_SHORT, 8=OPP_LONG
    const fwd = [];
    let ff = fIdx;
    const endJ = Math.min(k.length - 1, i + FWD_BARS);
    for (let j = i + 1; j <= endJ; j++) {
      const b = k[j], bts = Number(b[0]);
      let barFund = 0;
      while (ff + 1 < coin.funding.length && coin.funding[ff + 1].time <= bts) {
        ff++;
        if (coin.funding[ff].time > ts) barFund += coin.funding[ff].rate;
      }
      fwd.push([Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4]), Number(barFund.toFixed(6)), 0]);
    }
    const ev = {
      sym: coin.sym, ts, half: halfOf(ts), code, dir: res.tradePlan.direction,
      score: res.convictionScore || 0,
      entryClose: cl, nextOpen: fwd[0]?.[0] || cl,
      sl: res.tradePlan.stopLoss, tp1: res.tradePlan.tp1, tp2: res.tradePlan.tp2,
      atr: Number(atr.toPrecision(6)),
      slDistPct: Number(slDistPct.toFixed(2)),
      chg24h: Number(chg24h.toFixed(2)),
      chg72h: chg72h != null ? Number(chg72h.toFixed(2)) : null,
      qv24: Math.round(qv24),
      distLowAtr: Number(((cl - low48) / Math.max(1e-9, atr)).toFixed(2)),
      distHighAtr: Number(((high48 - cl) / Math.max(1e-9, atr)).toFixed(2)),
      fundRate: Number(fundRate.toFixed(6)),
      oiChg4h: Number(oiChg4h.toFixed(2)),
      whale, retail,
      btc1hPct: Number(btc1hPct.toFixed(2)),
      btcChg24: Number(btcChg24.toFixed(2)),
      btcChg7d: Number(btcChg7d.toFixed(2)),
      btcAboveSma50: sma ? sma.above : null,
      breadth: Number(breadth.toFixed(1)),
      v5: v5, // { robz, cvdZ, clvZ, rv20Pct, ret7, ret7Z }
      _i: i,
      fwd
    };
    events.push(ev);
    countsByHalf[ev.half][code] = (countsByHalf[ev.half][code] || 0) + 1;
  }
  // Fill forward opp/kill flags from sigAt (already strictly causal at each bar j close!)
  for (let ei = events.length - 1; ei >= 0 && events[ei].sym === coin.sym; ei--) {
    const ev = events[ei];
    for (let f = 0; f < ev.fwd.length; f++) {
      const s = sigAt.get(ev._i + 1 + f);
      if (!s) continue;
      const cl = ev.fwd[f][3];
      const pnlS = (ev.entryClose - cl) / ev.entryClose * 100;
      const pnlL = (cl - ev.entryClose) / ev.entryClose * 100;
      let bits = 0;
      if (s.code === 'FORCE_EXIT') bits |= 1;
      if (s.code === 'SQUEEZE_TRAP') bits |= 2;
      if (s.code === 'CAPITULATION_FLIP' || s.code === 'STRONG_LONG' || (pnlS < -0.5 && s.bosBull && s.spotCvd >= 12)) bits |= 4;
      if (s.code === 'FLIP_SHORT' || s.code === 'STRONG_SHORT' || (pnlL < -0.5 && s.chochBear && s.spotCvd <= -12)) bits |= 8;
      ev.fwd[f][5] = bits;
    }
    delete ev._i;
  }
}

events.sort((a, b) => a.ts - b.ts);
await fs.writeFile(OUT_JSON, JSON.stringify({ meta: { start: '2025-07-01', end: '2026-12-25', coins: commonSyms.length, count: events.length, countsByHalf }, events }));
console.log(`\nSaved ${events.length} causal 18M events to phase54_events_18m.json in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log('Counts by half:', JSON.stringify(countsByHalf));
