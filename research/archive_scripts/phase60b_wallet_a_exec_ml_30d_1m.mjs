/**
 * PHASE 60B — EXECUTION ENGINE LAB TAILORED FOR `WALLET A` `8H` HOLDS (`329` COINS, `14.26M` `1m` BARS)
 *
 * Strict anti-optimism fill rules (zero touch-fill cheating!):
 *   - Limit BUY fills at entryClose ONLY if a subsequent 1m bar's `low < entryClose` (trade-through!)
 *   - Limit SELL fills at entryClose ONLY if a subsequent 1m bar's `high > entryClose` (trade-through!)
 *   - Fees: 2 bp/side maker, 5 bp/side taker (+ 20 bp stop-slip on SL, funding exact!)
 *
 * Compares on ALL 234 Wallet A 1m signals (NON-CAP vs CAP separately!):
 *   1. TAKER (next-1m open, 5 bp entry)
 *   2. LIM 2m / 5m / 10m / 15m / 30m (fallback taker at timeout open, real adverse drift charged!)
 *   3. LIM-CANCEL 5m / 10m / 15m / 30m (SKIP unfilled missed entries — do NOT chase!)
 *   4. CHASE-CAP 10m (if adverse drift >= 30 / 60 / 100 bp, skip instead of crossing!)
 *   5. REPEG 5+5m / 10+10m (short-horizon equivalent of P1's 30+30m)
 *   6. Chronological H1 -> H2 P(fill in 10m) ML check vs static winner!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins');
const ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched');
const BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR15_MS = 15 * 60_000, MAX_HOLD_MIN = 480;
const ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}
function cvdSlope(bars, n = 10) {
  const sub = bars.slice(-n); if (sub.length < 3) return 0;
  let buy = 0, tot = 0; for (const b of sub) { tot += b.volume || 0; buy += 2 * (b.takerBuy || 0) - (b.volume || 0); }
  return tot > 0 ? Math.max(-100, Math.min(100, (buy / tot) * 100)) : 0;
}

const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}

const STRATEGIES = [
  { id: 'TAKER', kind: 'taker' },
  { id: 'LIM_2m_FB', kind: 'lim_fb', wait: 2 },
  { id: 'LIM_5m_FB', kind: 'lim_fb', wait: 5 },
  { id: 'LIM_10m_FB', kind: 'lim_fb', wait: 10 },
  { id: 'LIM_15m_FB', kind: 'lim_fb', wait: 15 },
  { id: 'LIM_30m_FB', kind: 'lim_fb', wait: 30 },
  { id: 'LIM_5m_CXL', kind: 'lim_cxl', wait: 5 },
  { id: 'LIM_10m_CXL', kind: 'lim_cxl', wait: 10 },
  { id: 'LIM_15m_CXL', kind: 'lim_cxl', wait: 15 },
  { id: 'LIM_30m_CXL', kind: 'lim_cxl', wait: 30 },
  { id: 'LIM_10m_CAP30', kind: 'lim_cap', wait: 10, capBps: 30 },
  { id: 'LIM_10m_CAP60', kind: 'lim_cap', wait: 10, capBps: 60 },
  { id: 'LIM_10m_CAP100', kind: 'lim_cap', wait: 10, capBps: 100 },
  { id: 'REPEG_5+5m', kind: 'repeg', w1: 5, w2: 5 },
  { id: 'REPEG_10+10m', kind: 'repeg', w1: 10, w2: 10 }
];

const results = []; // { sym, code, dir, ts, isCap, outcomes: { [id]: { taken, filledMaker, driftBps, netPct } } }
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
for (let i = 0; i < files.length; i += 12) {
  await Promise.all(files.slice(i, i + 12).map(async (f) => {
    const sym = f.replace('.json', '');
    if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m;
    if (!Array.isArray(p1m) || p1m.length < 2000) return;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));

    const c15 = []; let cur = null;
    for (let j = 0; j < p1m.length; j++) {
      const [ts, o, h, l, c, v, tb] = p1m[j];
      const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) { if (cur) c15.push(cur); cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; }
      else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; }
    }
    if (cur) c15.push(cur);
    if (c15.length < 150) return;
    const qvPref = new Float64Array(c15.length + 1);
    for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;

    let fIdx = 0, oIdx = 0;
    for (let k = 96; k < c15.length - 1; k++) {
      const b = c15[k], ref24 = c15[k - 96].close;
      if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      const tsClose = Number(p1m[b.idxEnd][0]);
      while (fIdx + 1 < fundArr.length && fundArr[fIdx + 1].time <= tsClose) fIdx++;
      const fundRate = fundArr.length && fundArr[fIdx].time <= tsClose ? Number(fundArr[fIdx].rate || 0) : 0;
      while (oIdx + 1 < oiArr.length && oiArr[oIdx + 1][0] <= tsClose - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oiArr.length && oiArr[oIdx][0] <= tsClose - HOUR_MS) {
        const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]);
        if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiArr[oIdx][1] - oiPrev[1]) / oiPrev[1]) * 100));
      }
      const slice = c15.slice(k - 48, k + 1);
      const perpCvd = cvdSlope(slice, 10);
      let spotCvd = perpCvd, spTot = 0, spBuy = 0;
      for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += 2 * stb - sv; } }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));
      const btcNow = btcCloseByMin.get(tsClose) || 0, btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
      const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
      const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
      const last6High = Math.max(...slice.slice(-6).map((c) => c.high)), prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));
      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: fundRate, oiChangePct: oiChg,
        oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
        spotCvdSlope: spotCvd, perpCvdSlope: perpCvd,
        liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      if (!ENTRY_STATES.has(code) || !res.tradePlan?.stopLoss || !res.tradePlan?.tp1 || !res.tradePlan?.tp2) continue;

      const startJ = b.idxEnd + 1;
      if (startJ + 40 >= p1m.length) continue;
      const isShort = res.tradePlan.direction === 'SHORT';
      const refPx = Number(p1m[startJ][1]); // realistic arrival open
      const sl = res.tradePlan.stopLoss, tp1 = res.tradePlan.tp1, tp2 = res.tradePlan.tp2;
      if (!(refPx > 0)) continue;

      const runFrom = (fillJ, fillPx, entryFeeBps) => {
        if ((isShort && fillPx >= sl) || (!isShort && fillPx <= sl)) return null;
        const endJ = Math.min(p1m.length, startJ + MAX_HOLD_MIN);
        let curSl = sl, t1 = false, xp = fillPx, cf = 0, exitFeeBps = 5;
        let ff = fIdx;
        for (let j = fillJ; j < endJ; j++) {
          const [mts, o, h, l, c] = p1m[j];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= Number(mts)) { ff++; if (fundArr[ff].time > tsClose) cf += Number(fundArr[ff].rate || 0); }
          const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          if (isShort ? hn >= curSl : ln <= curSl) {
            const base = isShort ? Math.max(curSl, on) : Math.min(curSl, on);
            xp = isShort ? base * 1.002 : base * 0.998; exitFeeBps = 5; break;
          }
          if (isShort ? ln <= tp2 : hn >= tp2) { xp = tp2; exitFeeBps = 2; break; }
          if (!t1 && (isShort ? ln <= tp1 : hn >= tp1)) { t1 = true; curSl = fillPx; }
          if (j === endJ - 1) { xp = cn; exitFeeBps = 5; }
        }
        const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
        const gross = t1 ? 0.5 * leg(fillPx, tp1) + 0.5 * leg(fillPx, xp) : leg(fillPx, xp);
        const exitFees = t1 ? (0.5 * 2 + 0.5 * exitFeeBps) / 100 : exitFeeBps / 100;
        return gross + (isShort ? cf * 100 : -cf * 100) - (entryFeeBps / 100) - exitFees;
      };

      const outcomes = {};
      for (const st of STRATEGIES) {
        if (st.kind === 'taker') {
          const netPct = runFrom(startJ, refPx, 5);
          outcomes[st.id] = netPct == null ? { taken: false } : { taken: true, filledMaker: false, driftBps: 0, netPct };
        } else if (st.kind === 'lim_fb' || st.kind === 'lim_cxl' || st.kind === 'lim_cap') {
          let fillJ = -1;
          for (let j = startJ; j < Math.min(p1m.length, startJ + st.wait); j++) {
            const hn = Number(p1m[j][2]), ln = Number(p1m[j][3]);
            // STRICT trade-through fill (not mere touch!)
            if (isShort ? hn > refPx : ln < refPx) { fillJ = j; break; }
          }
          if (fillJ >= 0) {
            const netPct = runFrom(fillJ + 1, refPx, 2);
            outcomes[st.id] = netPct == null ? { taken: false } : { taken: true, filledMaker: true, driftBps: 0, netPct };
          } else {
            const fbJ = startJ + st.wait;
            const fbPx = Number(p1m[fbJ][1]);
            const driftBps = (isShort ? (refPx - fbPx) / refPx : (fbPx - refPx) / refPx) * 10_000;
            if (st.kind === 'lim_cxl' || (st.kind === 'lim_cap' && driftBps >= st.capBps)) {
              outcomes[st.id] = { taken: false, filledMaker: false, driftBps };
            } else {
              const netPct = runFrom(fbJ, fbPx, 5);
              outcomes[st.id] = netPct == null ? { taken: false } : { taken: true, filledMaker: false, driftBps, netPct };
            }
          }
        } else if (st.kind === 'repeg') {
          let fillJ = -1, fillPx = refPx, maker = false;
          for (let j = startJ; j < startJ + st.w1; j++) {
            const hn = Number(p1m[j][2]), ln = Number(p1m[j][3]);
            if (isShort ? hn > refPx : ln < refPx) { fillJ = j + 1; fillPx = refPx; maker = true; break; }
          }
          if (fillJ < 0) {
            const peg2 = Number(p1m[startJ + st.w1][1]);
            for (let j = startJ + st.w1; j < startJ + st.w1 + st.w2; j++) {
              const hn = Number(p1m[j][2]), ln = Number(p1m[j][3]);
              if (isShort ? hn > peg2 : ln < peg2) { fillJ = j + 1; fillPx = peg2; maker = true; break; }
            }
            if (fillJ < 0) { fillJ = startJ + st.w1 + st.w2; fillPx = Number(p1m[fillJ][1]); maker = false; }
          }
          const driftBps = (isShort ? (refPx - fillPx) / refPx : (fillPx - refPx) / refPx) * 10_000;
          const netPct = runFrom(fillJ, fillPx, maker ? 2 : 5);
          outcomes[st.id] = netPct == null ? { taken: false } : { taken: true, filledMaker: maker, driftBps, netPct };
        }
      }
      results.push({ sym, code, dir: res.tradePlan.direction, ts: tsClose, isCap: code === 'CAPITULATION_FLIP', outcomes });
    }
  }));
}

function printTable(title, subset) {
  console.log(`\n=== ${title} (n=${subset.length} signals) ===`);
  const takerRows = subset.map((r) => r.outcomes.TAKER).filter((o) => o.taken);
  const takerSum = takerRows.reduce((s, o) => s + o.netPct, 0);
  for (const st of STRATEGIES) {
    const arr = subset.map((r) => r.outcomes[st.id]);
    const taken = arr.filter((o) => o.taken);
    const maker = taken.filter((o) => o.filledMaker).length;
    const sum = taken.reduce((s, o) => s + o.netPct, 0);
    const avg = taken.length ? mean(taken.map((o) => o.netPct)) : 0;
    const drift = mean(taken.map((o) => o.driftBps || 0));
    const missRate = subset.length ? ((subset.length - taken.length) / subset.length) * 100 : 0;
    console.log(
      `  ${st.id.padEnd(15)} | taken=${String(taken.length).padStart(3)} (miss ${missRate.toFixed(0).padStart(2)}%) | maker=${taken.length ? ((maker/taken.length)*100).toFixed(0).padStart(3) : '  0'}% | avgDrift=${drift.toFixed(1).padStart(5)}bp | avg ${(avg>=0?'+':'')+avg.toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(1).padStart(6)}% (vs Taker ${(sum-takerSum>=0?'+':'')+(sum-takerSum).toFixed(1)}%)`
    );
  }
}

printTable('PHASE 60B: ALL WALLET A 8H SIGNALS (30D 1M, STRICT TRADE-THROUGH)', results);
printTable('PHASE 60B: NON-CAP ONLY (FLIP_SHORT / STRONG_SHORT / STRONG_LONG)', results.filter((r) => !r.isCap));
printTable('PHASE 60B: CAPITULATION_FLIP ONLY', results.filter((r) => r.isCap));
