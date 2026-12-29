/**
 * Full-Year 2025–2026 Intraday Backtest (2025-07-01 -> 2026-06-30)
 * Replays REAL 15m OHLCV + funding + oi1h + whale1h/retail1h through the exact
 * `evaluateToken()` 7-layer state machine for Wallets A, B, C, D, E, E-Core,
 * AND overlays our new P1/V5 signal-engine filters & TP rules (strictly causal, ZERO lookahead!).
 *
 * Also splits 2025 H2 vs 2026 H1 so regime luck cannot hide.
 * Honest scope note:
 *   - Uses cached real Binance 15m candles (no TBQ field on 15m -> candleCVDProxy, same as runner.js).
 *   - WATCHLIST_SHORT & POS_FUND_PRE are omitted because they rely on sub-15m live polling
 *     (and POS_FUND_PRE is already retired on C/D/E).
 *   - Checks intrabar 15m HIGH/LOW strictly SL-first (more conservative than close-only polling!).
 *   - P1/V5 daily signals (multi-EWM 3/7/21d MAD RobZ of 85% CVD + 15% CLV, rv20Pct, ret7Z)
 *     come strictly from completed prior UTC daily bars in `mega_7y/1d`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { computeP1Rankings, computeCarryAccelRanking } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const H2_DIR = path.join(CACHE, 'token_scanner_2025_h2');
const H1_DIR = path.join(CACHE, 'token_scanner_2026_h1');
const MEGA_1D = path.join(CACHE, 'mega_7y', '1d');
const MEGA_FUND = path.join(CACHE, 'mega_7y', 'funding');

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const BAR_MS = 15 * 60_000;
const START_MS = Date.UTC(2025, 6, 1);  // 2025-07-01
const MID_MS   = Date.UTC(2026, 0, 1);  // 2026-01-01
const END_MS   = Date.UTC(2026, 5, 29); // 2026-06-29 (end of H1 cache)
const FEE_RT_PCT = 0.12;
const WINDOW = 48;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}

function mergeByTs(a = [], b = [], getTs) {
  const mp = new Map();
  for (const r of a || []) { const t = getTs(r); if (Number.isFinite(t)) mp.set(t, r); }
  for (const r of b || []) { const t = getTs(r); if (Number.isFinite(t)) mp.set(t, r); }
  return [...mp.entries()].sort((x, y) => x[0] - y[0]).map((x) => x[1]);
}

function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans >= 0 ? arr[ans] : null;
}

// Compute strictly causal daily V5 features (prior closed UTC days <= dayMs - DAY_MS)
function buildCausalDailyV5(dailyRowsBySym) {
  // Build sorted list of all UTC days in [2025-05-15 .. 2026-06-29]
  const dayStart = Date.UTC(2025, 4, 15);
  const daySet = [];
  for (let d = dayStart; d <= END_MS; d += DAY_MS) daySet.push(d);

  // Per-symbol map dayMs -> { c, h, l, qv, cvd, clv }
  const syms = Object.keys(dailyRowsBySym);
  const bySymDay = {};
  for (const sym of syms) {
    const mp = new Map();
    for (const r of dailyRowsBySym[sym]) {
      const ts = Number(r[0]);
      const h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), qv = Number(r[5] || 0), tbq = Number(r[7] || 0);
      if (!(c > 0)) continue;
      mp.set(ts, {
        c, h, l, qv,
        cvd: qv > 0 ? (2 * tbq - qv) / qv : null,
        clv: h > l ? (2 * c - h - l) / (h - l) : null
      });
    }
    bySymDay[sym] = mp;
  }

  // Output: features[sym][activeDayMs] = { robz, rv20Pct, ret7Z, ret7 }
  // Computed ONLY using closed days <= activeDayMs - DAY_MS (zero lookahead!)
  const feat = {};
  for (const sym of syms) feat[sym] = new Map();

  const wMulti = [[3, 0.25], [7, 0.50], [21, 0.25]];
  const ewmVal = (vals, hl) => {
    const alpha = 1 - Math.exp(-Math.LN2 / hl);
    let num = 0, den = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (!Number.isFinite(v)) continue;
      const w = (1 - alpha) ** (vals.length - 1 - i);
      num += v * w; den += w;
    }
    return den > 0 ? num / den : null;
  };
  const robustZ = (arr) => {
    const vals = arr.filter((x) => Number.isFinite(x));
    if (vals.length < 5) return new Map();
    const med = median(vals);
    const mad = median(vals.map((x) => Math.abs(x - med))) * 1.4826 || std(vals) || 1;
    const out = new Map();
    for (const [k, v] of arr.map((v, idx) => [idx, v])) {
      out.set(k, Math.max(-4, Math.min(4, (v - med) / mad)));
    }
    return out;
  };

  for (let di = 30; di < daySet.length; di++) {
    const activeDay = daySet[di];
    if (activeDay < START_MS - DAY_MS) continue;
    const histDays = daySet.slice(Math.max(0, di - 28), di); // ends at activeDay - DAY_MS!
    const activeList = [];
    const cvdRaw = [];
    const clvRaw = [];

    for (const sym of syms) {
      const mp = bySymDay[sym];
      const cvdArr = [];
      const clvArr = [];
      const closes = [];
      for (const hd of histDays) {
        const b = mp.get(hd);
        cvdArr.push(b ? b.cvd : null);
        clvArr.push(b ? b.clv : null);
        if (b?.c > 0) closes.push(b.c);
      }
      if (closes.length < 15) continue;
      let scCvd = 0, wCvd = 0, scClv = 0, wClv = 0;
      for (const [hl, wt] of wMulti) {
        const ec = ewmVal(cvdArr, hl); if (ec != null) { scCvd += ec * wt; wCvd += wt; }
        const el = ewmVal(clvArr, hl); if (el != null) { scClv += el * wt; wClv += wt; }
      }
      if (wCvd <= 0) continue;
      const rets = [];
      for (let i = Math.max(1, closes.length - 20); i < closes.length; i++) {
        rets.push(Math.log(closes[i] / closes[i - 1]));
      }
      const rv20Pct = Math.max(3.0, std(rets) * 100);
      const ret7 = closes.length >= 8 ? (closes.at(-1) / closes.at(-8) - 1) : 0;
      const ret7Z = (ret7 * 100) / (rv20Pct * Math.sqrt(7));
      activeList.push({ sym, rv20Pct, ret7, ret7Z });
      cvdRaw.push(scCvd / wCvd);
      clvRaw.push(wClv > 0 ? scClv / wClv : 0);
    }
    const zC = robustZ(cvdRaw);
    const zL = robustZ(clvRaw);
    for (let i = 0; i < activeList.length; i++) {
      const a = activeList[i];
      const robz = 0.85 * (zC.get(i) ?? 0) + 0.15 * (zL.get(i) ?? 0);
      feat[a.sym].set(activeDay, { robz, rv20Pct: a.rv20Pct, ret7: a.ret7, ret7Z: a.ret7Z });
    }
  }
  return feat;
}

// Compute baseline daily V5 / X6 equity on the exact same 2025-07-01 -> 2026-06-29 window ($1,000 start)
async function runV5DailyReference() {
  const files = (await fs.readdir(MEGA_1D)).filter((f) => f.endsWith('.json'));
  const allRows = {};
  const fundBySym = {};
  for (const f of files) {
    const sym = f.replace('.json', '');
    if (sym === 'USDCUSDT' || sym === 'BUSDUSDT' || sym === 'TUSDUSDT' || sym === 'FDUSDUSDT') continue;
    const raw = await readJson(path.join(MEGA_1D, f));
    if (!Array.isArray(raw) || raw.length < 60) continue;
    const clipped = raw.filter((r) => r[0] >= Date.UTC(2025, 3, 1) && r[0] <= END_MS);
    if (clipped.length >= 40) allRows[sym] = clipped;
  }
  const btcMap = new Map((allRows.BTCUSDT || []).map((r) => [Number(r[0]), Number(r[4])]));
  const loadFund = async (sym) => {
    const rf = await readJson(path.join(MEGA_FUND, `${sym}.json`));
    const mp = new Map();
    for (const e of rf || []) {
      const t = Math.floor(Number(e.time ?? e[0]) / DAY_MS) * DAY_MS;
      const r = Number(e.rate ?? e[1]);
      if (Number.isFinite(t) && Number.isFinite(r)) mp.set(t, (mp.get(t) || 0) + r);
    }
    return mp;
  };
  const syms = Object.keys(allRows);
  const dayData = new Map();
  for (const sym of syms) {
    for (const r of allRows[sym]) {
      const t = Number(r[0]);
      if (!dayData.has(t)) dayData.set(t, new Map());
      dayData.get(t).set(sym, { o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), qv: Number(r[5] || 0), tbq: Number(r[7] || 0) });
    }
  }
  // Load funding in parallel for symbols active during [START_MS..END_MS]
  const activeSyms = syms.filter((s) => allRows[s].some((r) => r[0] >= START_MS && r[0] <= END_MS));
  await Promise.all(activeSyms.map(async (s) => { fundBySym[s] = await loadFund(s); }));

  const days = [];
  for (let d = START_MS; d <= END_MS; d += DAY_MS) days.push(d);

  // Simple exact leg-by-leg V5 7T+3T runner (matches Phase 51B logic, $1,000 start)
  const simV5 = (tranches, qFrac, { zCap = -1.5, tpRvMult = 6, label }) => {
    let eq = 1000, peak = 1000, maxDd = 0;
    const dailyRets = [];
    const slots = Array.from({ length: tranches }, () => []);
    for (let di = 0; di < days.length - 1; di++) {
      const d = days[di];
      const dNext = days[di + 1];
      const dayList = [];
      for (let k = 28; k >= 1; k--) dayList.push(new Date(d - k * DAY_MS).toISOString().slice(0, 10));
      const btcCloses = [];
      for (let k = 25; k >= 1; k--) { const c = btcMap.get(d - k * DAY_MS); if (c > 0) btcCloses.push(c); }
      const pool = [];
      for (const sym of activeSyms) {
        const yBar = dayData.get(d - DAY_MS)?.get(sym);
        if (!yBar || yBar.qv < 3_000_000) continue;
        let qv7 = 0, qvN = 0;
        const dailyCvdByDay = {}, dailyClvByDay = {}, closes = [], highs = [];
        for (let k = 28; k >= 1; k--) {
          const hd = d - k * DAY_MS;
          const b = dayData.get(hd)?.get(sym);
          if (!b) continue;
          const dk = new Date(hd).toISOString().slice(0, 10);
          dailyCvdByDay[dk] = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : null;
          dailyClvByDay[dk] = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : null;
          closes.push(b.c); highs.push(b.h);
          if (k <= 7) { qv7 += b.qv; qvN++; }
        }
        if (closes.length < 18) continue;
        pool.push({ symbol: sym, price: yBar.c, closes, highs, qv7Avg: qvN ? qv7 / qvN : yBar.qv, dailyCvdByDay, dailyClvByDay });
      }
      pool.sort((a, b) => b.qv7Avg - a.qv7Avg);
      const top = pool.slice(0, 75);
      const slot = di % tranches;
      const prevLegs = slots[slot];
      const rk = computeP1Rankings(top, dayList, {
        btcCloses, betaHedge: false, quantileFrac: qFrac, bufferQuantileFrac: 0.25,
        clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: zCap, shortDeferMode: 'cash',
        prevLongSyms: prevLegs.filter((l) => l.side === 'LONG').map((l) => l.sym),
        prevShortSyms: prevLegs.filter((l) => l.side === 'SHORT').map((l) => l.sym)
      });
      // Rebalance expiring slot
      let turnover = 0;
      const prevW = new Map(prevLegs.map((l) => [`${l.side}:${l.sym}`, l.w]));
      const nextLegs = [];
      for (const l of [...rk.longs, ...rk.shorts]) {
        const key = `${l.side}:${l.symbol}`;
        const pw = prevW.get(key) || 0;
        const w = l.sideWeight / tranches;
        if (pw > 0 && Math.abs(w - pw) < 0.005 / tranches) {
          nextLegs.push({ sym: l.symbol, side: l.side, w: pw, rv: l.rv20Pct, entry: l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * tpRvMult)) : 0 });
        } else {
          turnover += Math.abs(w - pw);
          const barToday = dayData.get(d)?.get(l.symbol);
          const ep = barToday?.o > 0 ? barToday.o : l.price;
          nextLegs.push({ sym: l.symbol, side: l.side, w, rv: l.rv20Pct, entry: ep, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * tpRvMult)) : 0 });
        }
        prevW.delete(key);
      }
      for (const pw of prevW.values()) turnover += pw;
      slots[slot] = nextLegs;

      // Mark day return d -> dNext (SL-first, 7bp one-way turnover fee, real funding!)
      let dayRet = -turnover * 0.0007;
      for (let s = 0; s < tranches; s++) {
        const kept = [];
        for (const l of slots[s]) {
          const b = dayData.get(d)?.get(l.sym);
          if (!b || !(b.o > 0) || !(b.c > 0)) { kept.push(l); continue; }
          const fund = fundBySym[l.sym]?.get(d) || 0;
          if (l.side === 'SHORT') {
            if (b.h >= l.entry * 2.0) {
              const fill = Math.max(l.entry * 2.0, b.o);
              dayRet += l.w * (Math.max(-1, 1 - fill / l.entry) - 0.0007 + fund);
              continue;
            }
            if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) {
              dayRet += l.w * (l.tpPct / 100 - 0.0007 + fund);
              continue;
            }
            dayRet += l.w * (1 - b.c / b.o + fund);
          } else {
            dayRet += l.w * (b.c / b.o - 1 - fund);
            if (b.c <= l.entry * 0.50) { dayRet -= l.w * 0.0007; continue; }
          }
          kept.push(l);
        }
        slots[s] = kept;
      }
      eq *= Math.max(0.01, 1 + dayRet);
      if (eq > peak) peak = eq;
      maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
      dailyRets.push(dayRet);
    }
    const sr = std(dailyRets) > 0 ? (mean(dailyRets) / std(dailyRets)) * Math.sqrt(365) : 0;
    return { label, eq, retPct: (eq / 1000 - 1) * 100, maxDd, sr, dailyRets };
  };

  console.log('\n=== DAILY V5 BENCHMARK (EXACT SAME 2025-07-01 -> 2026-06-29, $1,000 START, <=1.0x) ===');
  const v5_7t = simV5(7, 0.15, { label: 'P1_CLV_7T_V5' });
  const v5_3t = simV5(3, 0.10, { label: 'P1_FAST_3T_V5' });
  let eqE = 1000, pkE = 1000, ddE = 0; const drE = [];
  for (let i = 0; i < v5_7t.dailyRets.length; i++) {
    const r = 0.5 * v5_7t.dailyRets[i] + 0.5 * v5_3t.dailyRets[i];
    eqE *= (1 + r); pkE = Math.max(pkE, eqE); ddE = Math.max(ddE, (pkE - eqE) / pkE * 100); drE.push(r);
  }
  const srE = std(drE) > 0 ? (mean(drE) / std(drE)) * Math.sqrt(365) : 0;
  for (const x of [v5_7t, v5_3t, { label: 'P1_ENS_V5 (7+3T)', eq: eqE, retPct: (eqE / 1000 - 1) * 100, maxDd: ddE, sr: srE }]) {
    console.log(`  ${x.label.padEnd(22)} | Eq $${x.eq.toFixed(2).padStart(8)} (${x.retPct >= 0 ? '+' : ''}${x.retPct.toFixed(1)}%) | MaxDD ${x.maxDd.toFixed(1)}% | SR ${x.sr.toFixed(2)}`);
  }
  return buildCausalDailyV5(allRows);
}

// ---------- Load & Stitch 2025 H2 + 2026 H1 15m Candles ----------
const t0 = Date.now();
console.log('Loading mega_7y daily V5 features & running exact 2025-2026 V5 benchmark...');
const dailyV5 = await runV5DailyReference();
console.log(`Daily V5 loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const h2Files = new Set((await fs.readdir(path.join(H2_DIR, 'klines15m'))).filter((f) => f.endsWith('.json')));
const h1Files = new Set((await fs.readdir(path.join(H1_DIR, 'klines15m'))).filter((f) => f.endsWith('.json')));
const commonSyms = [...h2Files].filter((f) => h1Files.has(f)).map((f) => f.replace('.json', '')).sort();
console.log(`Common 2025H2+2026H1 coins with full-year 15m data: ${commonSyms.length}`);

// Load BTC first
const loadCoin = async (sym) => {
  const [k2, k1, f2, f1, m2, m1] = await Promise.all([
    readJson(path.join(H2_DIR, 'klines15m', `${sym}.json`)),
    readJson(path.join(H1_DIR, 'klines15m', `${sym}.json`)),
    readJson(path.join(H2_DIR, 'funding', `${sym}.json`)),
    readJson(path.join(H1_DIR, 'funding', `${sym}.json`)),
    readJson(path.join(H2_DIR, 'metrics_h2_2025', `${sym}.json`)),
    readJson(path.join(H1_DIR, 'metrics_h1', `${sym}.json`))
  ]);
  const klines = mergeByTs(k2, k1, (r) => Number(r[0]));
  const funding = mergeByTs(f2, f1, (r) => Number(r.time));
  const oiMap = new Map();
  for (const m of [m2, m1]) {
    if (!m?.oi1h) continue;
    for (const [ts, v] of Object.entries(m.oi1h)) oiMap.set(Number(ts), Number(v));
  }
  const oiArr = [...oiMap.entries()].sort((a, b) => a[0] - b[0]);
  return { sym, klines, funding, oiArr };
};

const btcData = await loadCoin('BTCUSDT');
const btcCloseByTs = new Map(btcData.klines.map((r) => [Number(r[0]), Number(r[4])]));

// Generate causal 15m scanner signals ONCE across all coins!
// Evaluate at every 15m bar ONLY for active movers (|chg24h| >= 8%, qv24h >= $5M) — exact scanner.js gate!
const eventsByTs = new Map(); // ts -> array of { sym, code, dir, price, stopLoss, tp1, tp2, atr, chg24h, low48, robz, rv20Pct, ret7Z, fundRate }
const barsBySymTs = new Map(); // fast bar lookup for open trades: sym -> Map(ts -> bar)
const breadthByTs = new Map(); // ts -> % of coins green over 24h

// Step 1: preload coins in chunks to keep RAM modest & speed high
const allCoins = [];
for (let i = 0; i < commonSyms.length; i += 20) {
  const chunk = await Promise.all(commonSyms.slice(i, i + 20).map(loadCoin));
  allCoins.push(...chunk);
}
console.log(`Loaded ${allCoins.length} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const greenCnt = new Map();
const totalCnt = new Map();
let totalSig = 0;
const sigCounts = {};
const ENTRY_SET = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const ALL_TRACK_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP', 'FORCE_EXIT', 'SQUEEZE_TRAP', 'NEAR_EXHAUSTION']);

const stateBySymTs = new Map(); // only stores non-neutral states to keep RAM small
const ohlcBySym = {};
const tsIndex = new Set();

for (const coin of allCoins) {
  const k = coin.klines;
  if (k.length < 200) continue;
  const mp = new Map();
  const stMp = new Map();
  ohlcBySym[coin.sym] = mp;
  stateBySymTs.set(coin.sym, stMp);
  const v5Map = dailyV5[coin.sym];

  // Prefix quote volume for fast O(1) 24h qv
  const qvPref = new Float64Array(k.length + 1);
  for (let i = 0; i < k.length; i++) qvPref[i + 1] = qvPref[i] + Number(k[i][6] || 0);

  let fIdx = 0;
  let oIdx = 0;
  for (let i = 96; i < k.length; i++) {
    const row = k[i];
    const ts = Number(row[0]);
    if (ts < START_MS || ts > END_MS) continue;
    const close = Number(row[4]);
    const ref24 = Number(k[i - 96][4]);
    if (!(close > 0) || !(ref24 > 0)) continue;
    const chg24h = ((close - ref24) / ref24) * 100;
    const qv24 = qvPref[i + 1] - qvPref[i + 1 - 96];

    mp.set(ts, [Number(row[1]), Number(row[2]), Number(row[3]), close]);
    totalCnt.set(ts, (totalCnt.get(ts) || 0) + 1);
    if (chg24h > 0) greenCnt.set(ts, (greenCnt.get(ts) || 0) + 1);

    // Only invoke full 7-layer evaluateToken on real scanner movers (|chg24h|>=8% && qv24>=$5M)
    if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
    tsIndex.add(ts);

    // Strictly causal funding & OI
    while (fIdx + 1 < coin.funding.length && coin.funding[fIdx + 1].time <= ts) fIdx++;
    const fundRate = coin.funding.length && coin.funding[fIdx].time <= ts ? coin.funding[fIdx].rate : 0;

    while (oIdx + 1 < coin.oiArr.length && coin.oiArr[oIdx + 1][0] <= ts - HOUR_MS) oIdx++;
    let oiChangePct = 0;
    if (coin.oiArr.length && coin.oiArr[oIdx][0] <= ts - HOUR_MS) {
      const oiNow = coin.oiArr[oIdx][1];
      const oiPrevObj = lastAtOrBefore(coin.oiArr, ts - 5 * HOUR_MS, (x) => x[0]);
      if (oiPrevObj && oiPrevObj[1] > 0) oiChangePct = Math.max(-30, Math.min(40, ((oiNow - oiPrevObj[1]) / oiPrevObj[1]) * 100));
    }

    const slice = [];
    let low48 = Infinity;
    for (let j = i - WINDOW; j <= i; j++) {
      const b = k[j];
      const lo = Number(b[3]);
      if (lo < low48) low48 = lo;
      slice.push({ time: Number(b[0]), open: Number(b[1]), high: Number(b[2]), low: lo, close: Number(b[4]), volume: Number(b[5] || 0) });
    }
    const cvd = computeCandleCVDProxy(slice, 10);
    const btcNow = btcCloseByTs.get(ts) || 0;
    const btc24 = btcCloseByTs.get(ts - 96 * BAR_MS) || 0;
    const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;

    const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
    const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
    const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
    const last6High = Math.max(...slice.slice(-6).map((c) => c.high));
    const prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));

    const res = evaluateToken({
      symbol: coin.sym,
      exchange: 'BACKTEST',
      price: close,
      change24hPct: chg24h,
      quoteVolume24h: qv24,
      candles: slice,
      fundingRate: fundRate,
      oiChangePct,
      oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
      spotCvdSlope: cvd.normalizedSlope,
      perpCvdSlope: cvd.normalizedSlope,
      liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
      hasOnChainData: false,
      btcRelativeStrengthPct: chg24h - btcChg24,
      pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
    });

    const code = res.state?.code;
    if (ALL_TRACK_STATES.has(code)) {
      stMp.set(ts, { code, spotCvd: cvd.normalizedSlope, struct: res.metrics?.structure || {} });
    }
    if (ENTRY_SET.has(code) && res.tradePlan?.stopLoss && res.tradePlan?.tp1 && res.tradePlan?.tp2) {
      const dayMs = Math.floor(ts / DAY_MS) * DAY_MS;
      const v5 = v5Map?.get(dayMs) || null;
      const ev = {
        sym: coin.sym,
        code,
        dir: res.tradePlan.direction,
        price: close,
        stopLoss: res.tradePlan.stopLoss,
        tp1: res.tradePlan.tp1,
        tp2: res.tradePlan.tp2,
        atr: res.metrics?.volRegime?.atr || close * 0.015,
        chg24h,
        low48,
        robz: v5 ? v5.robz : null,
        rv20Pct: v5 ? v5.rv20Pct : null,
        ret7Z: v5 ? v5.ret7Z : null,
        ret7: v5 ? v5.ret7 : null,
        fundRate
      };
      if (!eventsByTs.has(ts)) eventsByTs.set(ts, []);
      eventsByTs.get(ts).push(ev);
      sigCounts[code] = (sigCounts[code] || 0) + 1;
      totalSig++;
    }
  }
}

const allTs = [];
for (let ts = START_MS; ts <= END_MS; ts += BAR_MS) allTs.push(ts);
for (const ts of allTs) {
  const tot = totalCnt.get(ts) || 0;
  breadthByTs.set(ts, tot ? ((greenCnt.get(ts) || 0) / tot) * 100 : 50);
}
console.log(`Generated ${totalSig} causal entry signals in ${((Date.now() - t0) / 1000).toFixed(1)}s |`, sigCounts);

// ---------- Exact OHLC SL-First Portfolio Simulator matching Wallets A–E ----------
function runWallet(cfg) {
  const {
    name,
    startEq = 1000,
    leverage = 3,
    fixedMargin = 100,
    compPct = 0,       // >0 for C/D/E (10% clamped [$60,$250])
    minMargin = 60,
    maxMargin = 250,
    tp1Scale = 0.5,
    maxHoldBars = 32,  // 8h on 15m
    entryStates,       // Set of allowed states
    longSlAtrCap = 0,
    shortSlMaxPct = 0, // e.g. 0.08 on Wallet C
    catSlPct = 0,      // e.g. 0.20 on D, 0.165 on E
    profitLock = false,
    step2Lock = false,
    breadthGate = false,
    floorGuard = false,
    btcVeto = false,
    lossCdBars = 0,
    thesisExit = false,
    // New engine overlays!
    shortChg24Floor = null,   // e.g. -15 (E-Core waterfall filter)
    shortRet7ZCap = null,     // e.g. -1.5 (V5 dimensionless waterfall filter)
    v5FlowMode = 'off',       // 'off' | 'align' | 'strong' | 'contra'
    v5TpMode = false,         // replace TP1/TP2 with V5 TP = clamp(6*rv20, 15%, 55%)
    noSameBarTp = true
  } = cfg;

  let realizedPnl = 0;
  let peak = startEq, maxDd = 0;
  let open = [];
  const closed = [];
  const lossCd = new Map();
  let skips = { wf24: 0, zCap: 0, flow: 0, btc: 0, breadth: 0, floor: 0, liq: 0, cap: 0 };

  const calcPnlPct = (dir, e, x) => (dir === 'SHORT' ? (e - x) / e : (x - e) / e) * 100;
  const getLiqPx = (dir, e, lev) => {
    const dist = Math.max(0.01, (1 / lev) - 0.005);
    return dir === 'SHORT' ? e * (1 + dist) : e * (1 - dist);
  };

  for (const ts of allTs) {
    const btcNow = btcCloseByTs.get(ts) || 0;
    const btc1h = btcCloseByTs.get(ts - 4 * BAR_MS) || 0;
    const btc1hPct = btcNow > 0 && btc1h > 0 ? ((btcNow - btc1h) / btc1h) * 100 : 0;

    // 1. Manage open positions on real 15m OHLC (SL-FIRST!)
    const stillOpen = [];
    for (const t of open) {
      const bar = ohlcBySym[t.sym]?.get(ts);
      if (!bar) { stillOpen.push(t); continue; }
      const [, hi, lo, cl] = bar;
      const isShort = t.dir === 'SHORT';
      t.bars++;
      const favDist = isShort ? (t.entry - lo) : (hi - t.entry);
      const favAtr = t.atr > 0 ? favDist / t.atr : 0;
      if (favAtr > t.mfeAtr) t.mfeAtr = favAtr;
      if (favDist > t.mfeDist) t.mfeDist = favDist;

      const liqHit = !t.tp1Filled && leverage >= 5 && (isShort ? hi >= t.liqPx : lo <= t.liqPx);
      const slHit = isShort ? hi >= t.sl : lo <= t.sl;
      const tp1Hit = !t.tp1Filled && t.tp1 > 0 && (isShort ? lo <= t.tp1 : hi >= t.tp1);
      const tp2Hit = t.tp2 > 0 && (isShort ? lo <= t.tp2 : hi >= t.tp2);

      let exitPx = null, reason = null;
      if (liqHit) { exitPx = t.liqPx; reason = 'LIQ'; skips.liq++; }
      else if (slHit) { exitPx = t.sl; reason = t.lock2 ? 'PL2' : t.lock1 ? 'PL1' : t.tp1Filled ? 'BE' : 'SL'; }
      else if (tp2Hit) { exitPx = t.tp2; reason = 'TP2'; }
      else {
        if (tp1Hit && !(noSameBarTp && t.bars === 0)) {
          if (v5TpMode && isShort) { exitPx = t.tp1; reason = 'V5_TP'; }
          else { t.tp1Filled = true; t.sl = t.entry; }
        }
        if (exitPx === null && t.tp1Filled && profitLock && !t.lock1 && t.atr > 0 && t.mfeAtr >= 2.2) {
          const lv = isShort ? t.entry - t.atr * 1.0 : t.entry + t.atr * 1.0;
          if ((isShort && lv < t.sl && lv > cl) || (!isShort && lv > t.sl && lv < cl)) { t.sl = lv; t.lock1 = true; }
        }
        if (exitPx === null && t.tp1Filled && step2Lock && !t.lock2) {
          const d2 = Math.abs(t.tp2 - t.entry);
          if (d2 > 0 && t.mfeDist >= d2 * 0.75) {
            const lv2 = isShort ? t.entry - d2 * 0.5 : t.entry + d2 * 0.5;
            if ((isShort && lv2 < t.sl && lv2 > cl) || (!isShort && lv2 > t.sl && lv2 < cl)) { t.sl = lv2; t.lock2 = true; }
          }
        }
        if (exitPx === null && thesisExit) {
          const st = stateBySymTs.get(t.sym)?.get(ts);
          if (st) {
            const curPct = calcPnlPct(t.dir, t.entry, cl);
            if (st.code === 'FORCE_EXIT' || (isShort && st.code === 'SQUEEZE_TRAP')) {
              exitPx = cl; reason = 'THESIS_KILL';
            } else if (!t.tp1Filled) {
              const opp = isShort
                ? (st.code === 'CAPITULATION_FLIP' || st.code === 'STRONG_LONG' || (curPct < -0.5 && st.struct.bosBullish && st.spotCvd >= 12))
                : (st.code === 'FLIP_SHORT' || st.code === 'STRONG_SHORT' || (curPct < -0.5 && st.struct.chochBearish && st.spotCvd <= -12));
              if (opp) { t.invStreak++; if (t.invStreak >= 2) { exitPx = cl; reason = 'THESIS_DEAD'; } }
              else t.invStreak = 0;
            }
          }
        }
        if (exitPx === null && t.bars >= maxHoldBars) { exitPx = cl; reason = 'TIME'; }
      }

      if (exitPx !== null) {
        let pnlUsd, netPct;
        if (reason === 'LIQ') { pnlUsd = -t.margin; netPct = -100 / leverage; }
        else {
          const gross = t.tp1Filled
            ? calcPnlPct(t.dir, t.entry, t.tp1) * tp1Scale + calcPnlPct(t.dir, t.entry, exitPx) * (1 - tp1Scale)
            : calcPnlPct(t.dir, t.entry, exitPx);
          netPct = gross - FEE_RT_PCT;
          pnlUsd = Math.max(-t.margin, (netPct / 100) * t.notional);
        }
        realizedPnl += pnlUsd;
        const eq = startEq + realizedPnl;
        if (eq > peak) peak = eq;
        maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
        if (pnlUsd < 0 && lossCdBars > 0) lossCd.set(t.sym, ts + lossCdBars * BAR_MS);
        closed.push({ sym: t.sym, state: t.state, dir: t.dir, entryTs: t.entryTs, exitTs: ts, netPct, pnlUsd, reason });
      } else {
        stillOpen.push(t);
      }
    }
    open = stillOpen;

    // 2. Open new trades from strictly closed current 15m bar events
    const evs = eventsByTs.get(ts);
    if (!evs) continue;
    const openSyms = new Set(open.map((t) => t.sym));
    const breadth = breadthByTs.get(ts) ?? 50;

    for (const ev of evs) {
      if (!entryStates.has(ev.code) || openSyms.has(ev.sym)) continue;
      if (lossCdBars > 0 && (lossCd.get(ev.sym) || 0) > ts) continue;
      if (breadthGate && ev.code === 'STRONG_SHORT' && breadth > 70) { skips.breadth++; continue; }
      if (floorGuard && ev.code === 'FLIP_SHORT' && ev.low48 > 0 && ev.atr > 0 && ((ev.price - ev.low48) / ev.atr) < 1.0) { skips.floor++; continue; }
      if (btcVeto && ((ev.dir === 'SHORT' && btc1hPct >= 1.0) || (ev.dir === 'LONG' && btc1hPct <= -1.5))) { skips.btc++; continue; }
      if (shortChg24Floor != null && ev.dir === 'SHORT' && ev.chg24h < shortChg24Floor) { skips.wf24++; continue; }
      if (shortRet7ZCap != null && ev.dir === 'SHORT' && ev.ret7Z != null && ev.ret7Z < shortRet7ZCap) { skips.zCap++; continue; }

      if (v5FlowMode !== 'off' && ev.robz != null) {
        const sgn = ev.dir === 'LONG' ? 1 : -1;
        if (v5FlowMode === 'align' && sgn * ev.robz <= 0) { skips.flow++; continue; }
        if (v5FlowMode === 'strong' && sgn * ev.robz < 0.5) { skips.flow++; continue; }
        if (v5FlowMode === 'contra' && sgn * ev.robz >= 0) { skips.flow++; continue; }
      }

      const eqNow = startEq + realizedPnl;
      const margin = compPct > 0 ? Math.max(minMargin, Math.min(maxMargin, eqNow * compPct)) : fixedMargin;
      const used = open.reduce((s, t) => s + t.margin, 0);
      if (eqNow - used < margin || eqNow < minMargin) continue;

      let sl = ev.stopLoss;
      if (ev.dir === 'LONG' && longSlAtrCap > 0) sl = Math.max(sl, ev.price - ev.atr * longSlAtrCap);
      if (ev.dir === 'SHORT' && shortSlMaxPct > 0) sl = Math.min(sl, ev.price * (1 + shortSlMaxPct));
      if (catSlPct > 0) {
        if (ev.dir === 'LONG') sl = Math.max(sl, ev.price * (1 - catSlPct));
        else sl = Math.min(sl, ev.price * (1 + catSlPct));
      }
      let tp1 = ev.tp1, tp2 = ev.tp2;
      if (v5TpMode && ev.dir === 'SHORT') {
        const tpPct = Math.max(15, Math.min(55, (ev.rv20Pct || 5) * 6));
        tp1 = ev.price * (1 - tpPct / 100);
        tp2 = tp1 * 0.5;
      }
      open.push({
        sym: ev.sym, state: ev.code, dir: ev.dir, entryTs: ts, entry: ev.price, sl, tp1, tp2,
        atr: ev.atr, margin, notional: margin * leverage, liqPx: getLiqPx(ev.dir, ev.price, leverage),
        tp1Filled: false, lock1: false, lock2: false, mfeAtr: 0, mfeDist: 0, invStreak: 0, bars: 0
      });
      openSyms.add(ev.sym);
    }
  }

  const eq = startEq + realizedPnl;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(closed.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  const pf = gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
  const h2 = closed.filter((t) => t.exitTs < MID_MS).reduce((s, t) => s + t.pnlUsd, 0);
  const h1 = closed.filter((t) => t.exitTs >= MID_MS).reduce((s, t) => s + t.pnlUsd, 0);
  const bySt = {};
  for (const t of closed) {
    const b = (bySt[t.state] ||= { n: 0, w: 0, pnl: 0 });
    b.n++; if (t.pnlUsd > 0) b.w++; b.pnl += t.pnlUsd;
  }
  return { name, eq, retPct: (eq / startEq - 1) * 100, pnl: realizedPnl, h2, h1, maxDd, n: closed.length, wr: closed.length ? wins.length / closed.length * 100 : 0, pf, bySt, skips };
}

const S4 = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const S3_NOFLIP = new Set(['STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const SE = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'CAPITULATION_FLIP']);
const SE_CORE = new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']);

const configs = [
  // Baselines A–E
  { name: 'A BASE (3x fixed)', entryStates: S4, leverage: 3, fixedMargin: 100 },
  { name: 'B BASE (3x thesis)', entryStates: S4, leverage: 3, fixedMargin: 100, longSlAtrCap: 1.8, thesisExit: true },
  { name: 'C BASE (3x comp SL8%)', entryStates: S4, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, shortSlMaxPct: 0.08, profitLock: true, breadthGate: true, floorGuard: true, thesisExit: true },
  { name: 'D BASE (3x cat20+BTC)', entryStates: S4, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true },
  { name: 'E BASE (5x cat16.5)', entryStates: SE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true },

  // With new Core / Waterfall / V5 signal-engine overlays!
  { name: 'A + V5_FLOW_ALIGN', entryStates: S4, leverage: 3, fixedMargin: 100, v5FlowMode: 'align' },
  { name: 'A + V5_ZCAP(-1.5σ)', entryStates: S4, leverage: 3, fixedMargin: 100, shortRet7ZCap: -1.5 },
  { name: 'A + V5_ALIGN+ZCAP', entryStates: S4, leverage: 3, fixedMargin: 100, v5FlowMode: 'align', shortRet7ZCap: -1.5 },
  { name: 'A + V5_CONTRA (sanity)', entryStates: S4, leverage: 3, fixedMargin: 100, v5FlowMode: 'contra' },

  { name: 'C + exFLIP + ZCAP', entryStates: S3_NOFLIP, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, shortSlMaxPct: 0.08, profitLock: true, breadthGate: true, floorGuard: true, thesisExit: true, shortRet7ZCap: -1.5 },
  { name: 'C + V5_FLOW_ALIGN', entryStates: S4, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, shortSlMaxPct: 0.08, profitLock: true, breadthGate: true, floorGuard: true, thesisExit: true, v5FlowMode: 'align' },
  { name: 'C + CORE+ZCAP+ALIGN', entryStates: S3_NOFLIP, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, shortSlMaxPct: 0.08, profitLock: true, breadthGate: true, floorGuard: true, thesisExit: true, shortRet7ZCap: -1.5, v5FlowMode: 'align' },

  { name: 'D + exFLIP + ZCAP', entryStates: S3_NOFLIP, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortRet7ZCap: -1.5 },
  { name: 'D + V5_FLOW_ALIGN', entryStates: S4, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, v5FlowMode: 'align' },
  { name: 'D + CORE+ZCAP+ALIGN', entryStates: S3_NOFLIP, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortRet7ZCap: -1.5, v5FlowMode: 'align' },
  { name: 'D + CORE+ALIGN+STR0.5', entryStates: S3_NOFLIP, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortRet7ZCap: -1.5, v5FlowMode: 'strong' },
  { name: 'D + V5_CONTRA (sanity)', entryStates: S4, leverage: 3, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, v5FlowMode: 'contra' },

  { name: 'E-Core (noFLIP/wf<-15)', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortChg24Floor: -15 },
  { name: 'E-Core + V5_ZCAP', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortChg24Floor: -15, shortRet7ZCap: -1.5 },
  { name: 'E-Core + V5_ALIGN', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortChg24Floor: -15, shortRet7ZCap: -1.5, v5FlowMode: 'align' },
  { name: 'E-Core + V5_STR0.5', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortChg24Floor: -15, shortRet7ZCap: -1.5, v5FlowMode: 'strong' },
  { name: 'E-Core + V5_CONTRA', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, v5FlowMode: 'contra' },
  { name: 'E-Core + V5_TP6RV(72h)', entryStates: SE_CORE, leverage: 5, compPct: 0.10, tp1Scale: 0.65, maxHoldBars: 288, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, shortChg24Floor: -15, shortRet7ZCap: -1.5, v5FlowMode: 'align', v5TpMode: true }
];

console.log('\n=== FULL-YEAR 2025-07-01 -> 2026-06-29 WALLETS A–E + NEW V5 ENGINE OVERLAYS ($1,000 START, 15m OHLC SL-FIRST, 0.12% RT) ===');
console.log('Config                  | End Eq   | Return   | 25H2 $  | 26H1 $  | MaxDD  | Trades | WR%   | PF   | Liq');
console.log('------------------------|----------|----------|---------|---------|--------|--------|-------|------|----');
const results = [];
for (const c of configs) {
  const r = runWallet(c);
  results.push(r);
  console.log(
    `${r.name.padEnd(23)} | $${r.eq.toFixed(0).padStart(7)} | ${(r.retPct >= 0 ? '+' : '') + r.retPct.toFixed(1).padStart(6)}% | ${(r.h2 >= 0 ? '+' : '') + r.h2.toFixed(0).padStart(6)} | ${(r.h1 >= 0 ? '+' : '') + r.h1.toFixed(0).padStart(6)} | ${r.maxDd.toFixed(1).padStart(5)}% | ${String(r.n).padStart(6)} | ${r.wr.toFixed(1).padStart(5)} | ${r.pf.toFixed(2).padStart(4)} | ${r.skips.liq}`
  );
}

// Print per-state breakdown for baseline A, C, D, E
console.log('\n=== BASELINE STATE BREAKDOWN (2025-07 -> 2026-06) ===');
for (const r of results.filter((x) => x.name.includes('BASE'))) {
  const parts = Object.entries(r.bySt).map(([k, v]) => `${k}: n=${v.n} WR=${(v.w / v.n * 100).toFixed(0)}% $${v.pnl.toFixed(0)}`);
  console.log(`  ${r.name.padEnd(23)} -> ${parts.join(' | ')}`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
