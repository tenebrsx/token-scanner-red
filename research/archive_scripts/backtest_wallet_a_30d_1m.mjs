/**
 * FULL 30-DAY `1m` BACKTEST OF `Wallet A (Control)` (`2026-11-26 -> 2026-12-26`)
 * Universe: ALL 329 coins in `token_scanner_30d_1m_coins` (~14.26M real Binance 1m bars!)
 * Real inputs:
 *   - Real `perp1m` OHLC + taker-buy volume (`tbv` at index 6!)
 *   - Real `spotCompact` (15m spot CVD) + `fundingArr` + `oi1h` from `token_scanner_30d_enriched`
 *   - Real `BTCUSDT` 1m from `hires_s3/BTCUSDT` (exact 2026-11-26..2026-12-25!)
 *
 * Exact `Wallet A` (`paperLogger.js`) rules:
 *   - `$1,000` start, fixed `$100 × 3x` (`$300` notional), max 1 open/symbol, available >= `$100`
 *   - States: FLIP_SHORT, STRONG_SHORT, STRONG_LONG, CAPITULATION_FLIP (no WATCHLIST_SHORT / PFP / FU)
 *   - Scanner gate: |change24hPct| >= 8% and quoteVol24h >= $5M
 *   - 50% TP1 scale-out -> SL to BE, TP2 runner, Hard SL, 8h (480 1m bars) TIME_EXIT, 0.12% RT fee
 *
 * Evaluates 4 execution realities side-by-side on the exact same signals:
 *   1. A_60S_CLOSE (live polling mirror: close price only, 0 stop-slip)
 *   2. A_1M_EXACT  (1m high/low SL-first, exact SL fill, 0.12% RT, funding)
 *   3. A_1M_REAL   (next-1m open entry, 1m SL-first gap-aware + 20bp stop-slip, 0.12% RT, funding)
 *   4. A_1M_TORT   (next-1m open entry, 1m SL-first gap-aware + 45bp stop-slip, 0.25% RT, funding)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins');
const ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched');
const BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const BAR15_MS = 15 * 60_000;
const MAX_HOLD_MIN = 480; // 8h
const ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}

const t0 = Date.now();
// Load BTC 1m close map for exact btcRelativeStrengthPct
const btcCloseByMin = new Map();
const btcFiles = (await fs.readdir(BTC_DIR)).filter((f) => f.endsWith('.json')).sort();
for (const f of btcFiles) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}
console.log(`Loaded BTCUSDT 1m bars: ${btcCloseByMin.size}`);

// Also track stock-perp leak test (crypto-only vs all 329!)
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const allEvents = []; // { sym, isExcluded, ts, code, dir, entryClose, sl, tp1, tp2, atr, fwd: 480 bars [o,h,l,c,fRate] }
let coinsProcessed = 0;

function cvdSlopeFromBars(bars, n = 10) {
  const sub = bars.slice(-n);
  if (sub.length < 3) return 0;
  let buy = 0, tot = 0;
  for (const b of sub) {
    const v = b.volume || 0, tb = b.takerBuy || 0;
    tot += v; buy += (2 * tb - v);
  }
  return tot > 0 ? Math.max(-100, Math.min(100, (buy / tot) * 100)) : 0;
}

// Process in small batches to keep RAM crisp (discard each coin's 43k 1m array after extracting signals + 480m forward!)
for (let i = 0; i < files.length; i += 12) {
  const batch = files.slice(i, i + 12);
  await Promise.all(batch.map(async (f) => {
    const sym = f.replace('.json', '');
    const [kRaw, enr] = await Promise.all([
      readJson(path.join(K1M_DIR, f)),
      readJson(path.join(ENR_DIR, f))
    ]);
    const p1m = kRaw?.perp1m;
    if (!Array.isArray(p1m) || p1m.length < 2000) return;
    coinsProcessed++;

    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spot15 = Array.isArray(enr?.spotCompact) ? enr.spotCompact : [];
    const spotByTs = new Map(spot15.map((r) => [Number(r[0]), r]));

    // Build causal 15m candles directly from perp1m
    const c15 = []; // { ts, idxEnd, open, high, low, close, volume, takerBuy, qv }
    let cur = null;
    for (let j = 0; j < p1m.length; j++) {
      const [ts, o, h, l, c, v, tb] = p1m[j];
      const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) {
        if (cur) c15.push(cur);
        cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn };
      } else {
        if (hn > cur.high) cur.high = hn;
        if (ln < cur.low) cur.low = ln;
        cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j;
      }
    }
    if (cur) c15.push(cur);
    if (c15.length < 150) return;

    const qvPref = new Float64Array(c15.length + 1);
    for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;

    let fIdx = 0, oIdx = 0;
    const isExcluded = isExcludedResMomSymbol(sym);

    for (let k = 96; k < c15.length - 1; k++) {
      const b = c15[k];
      const ref24 = c15[k - 96].close;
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
        const oiNow = oiArr[oIdx][1];
        const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]);
        if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiNow - oiPrev[1]) / oiPrev[1]) * 100));
      }

      const slice = c15.slice(k - 48, k + 1);
      const perpCvd = cvdSlopeFromBars(slice, 10);
      // Real spot CVD from enriched spotCompact when present (else perp proxy fallback matching scanner!)
      let spotCvd = perpCvd;
      let spTot = 0, spBuy = 0;
      for (let m = k - 9; m <= k; m++) {
        const sr = spotByTs.get(c15[m].ts);
        if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += (2 * stb - sv); }
      }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));

      const btcNow = btcCloseByMin.get(tsClose) || 0;
      const btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;

      const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
      const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
      const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
      const last6High = Math.max(...slice.slice(-6).map((c) => c.high));
      const prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));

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
      const endJ = Math.min(p1m.length, startJ + MAX_HOLD_MIN);
      if (endJ - startJ < 5) continue;
      // Precompute forward 480m outcome across ALL 4 modes immediately (saves massive RAM!)
      const fwdFund = new Float32Array(endJ - startJ);
      let ff = fIdx;
      for (let j = startJ; j < endJ; j++) {
        const mts = Number(p1m[j][0]);
        while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= mts) {
          ff++;
          if (fundArr[ff].time > tsClose) fwdFund[j - startJ] += Number(fundArr[ff].rate || 0);
        }
      }

      const evalMode = ({ nextOpen, wick, gapAware, feeRt, stopSlip, useFund }) => {
        const isShort = res.tradePlan.direction === 'SHORT';
        const entry = nextOpen ? Number(p1m[startJ][1]) : b.close;
        const sl = res.tradePlan.stopLoss, tp1 = res.tradePlan.tp1, tp2 = res.tradePlan.tp2;
        if (!(entry > 0) || (isShort && entry >= sl) || (!isShort && entry <= sl)) return null;
        let curSl = sl, tp1Filled = false, exitPx = entry, reason = 'TIME_EXIT', exitIdx = endJ - startJ - 1, cf = 0;
        for (let j = startJ; j < endJ; j++) {
          const [, o, h, l, c] = p1m[j];
          const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          cf += fwdFund[j - startJ];
          const hiChk = wick ? hn : cn;
          const loChk = wick ? ln : cn;
          const slHit = isShort ? hiChk >= curSl : loChk <= curSl;
          const tp1Hit = !tp1Filled && (isShort ? loChk <= tp1 : hiChk >= tp1);
          const tp2Hit = isShort ? loChk <= tp2 : hiChk >= tp2;
          if (slHit) {
            const base = gapAware ? (isShort ? Math.max(curSl, on) : Math.min(curSl, on)) : curSl;
            exitPx = isShort ? base * (1 + stopSlip / 100) : base * (1 - stopSlip / 100);
            reason = tp1Filled ? 'BE_STOP' : 'HARD_SL'; exitIdx = j - startJ; break;
          }
          if (tp2Hit) { exitPx = tp2; reason = 'TP2_HIT'; exitIdx = j - startJ; break; }
          if (tp1Hit) { tp1Filled = true; curSl = entry; }
          if (j === endJ - 1) { exitPx = cn; reason = 'TIME_EXIT'; exitIdx = j - startJ; }
        }
        const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
        const gross = tp1Filled ? leg(entry, tp1) * 0.5 + leg(entry, exitPx) * 0.5 : leg(entry, exitPx);
        const fundPct = useFund ? (isShort ? cf * 100 : -cf * 100) : 0;
        const netPct = gross + fundPct - feeRt;
        return { exitTs: Number(p1m[startJ + exitIdx][0]), netPct, reason };
      };

      allEvents.push({
        sym, isExcluded, ts: tsClose, code, dir: res.tradePlan.direction,
        mClose: evalMode({ nextOpen: false, wick: false, gapAware: false, feeRt: 0.12, stopSlip: 0, useFund: false }),
        mExact: evalMode({ nextOpen: false, wick: true, gapAware: false, feeRt: 0.12, stopSlip: 0, useFund: true }),
        mReal:  evalMode({ nextOpen: true,  wick: true, gapAware: true,  feeRt: 0.12, stopSlip: 0.20, useFund: true }),
        mTort:  evalMode({ nextOpen: true,  wick: true, gapAware: true,  feeRt: 0.25, stopSlip: 0.45, useFund: true })
      });
    }
  }));
}

allEvents.sort((a, b) => a.ts - b.ts);
console.log(`Processed ${coinsProcessed} coins | ${allEvents.length} raw Wallet A entry signals in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

function replayPortfolio(modeKey, { label, cryptoOnly = false, excludeStates = null, startEq = 1000, margin = 100, lev = 3 }) {
  let realized = 0, peak = startEq, maxDd = 0;
  const open = [], active = new Set(), closed = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; realized += o.pnlUsd;
        const eq = startEq + realized; peak = Math.max(peak, eq); maxDd = Math.max(maxDd, (peak - eq) / peak * 100);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of allEvents) {
    flush(ev.ts);
    if (cryptoOnly && ev.isExcluded) continue;
    if (excludeStates && excludeStates.has(ev.code)) continue;
    if (active.has(ev.sym)) continue;
    const out = ev[modeKey];
    if (!out) continue;
    const eqNow = startEq + realized;
    const used = open.length * margin;
    if (eqNow - used < margin) continue;
    const pnlUsd = Math.max(-margin, (out.netPct / 100) * margin * lev);
    active.add(ev.sym);
    open.push({ sym: ev.sym, ts: ev.ts, exitTs: out.exitTs, code: ev.code, netPct: out.netPct, pnlUsd, reason: out.reason });
  }
  flush(Infinity);
  const eq = startEq + realized;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0), gl = Math.abs(closed.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  const pf = gl > 0 ? gw / gl : 0;
  const bySt = {}, exits = {}, byWk = [0, 0, 0, 0, 0];
  const minTs = allEvents[0]?.ts || 0;
  for (const t of closed) {
    exits[t.reason] = (exits[t.reason] || 0) + 1;
    const b = (bySt[t.code] ||= { n: 0, w: 0, pnl: 0 });
    b.n++; if (t.pnlUsd > 0) b.w++; b.pnl += t.pnlUsd;
    const wk = Math.min(4, Math.floor((t.exitTs - minTs) / (7 * DAY_MS)));
    byWk[wk] += t.pnlUsd;
  }
  const byDay = new Map(); for (const t of closed) { const d = Math.floor(t.exitTs / DAY_MS); byDay.set(d, (byDay.get(d) || 0) + t.pnlUsd); }
  const dR = []; let deq = startEq; for (const d of [...byDay.keys()].sort((a, b) => a - b)) { const p = byDay.get(d); dR.push(deq > 0 ? p / deq : 0); deq += p; }
  const sr = std(dR) > 0 ? (mean(dR) / std(dR)) * Math.sqrt(365) : 0;
  console.log(`${label.padEnd(28)} | $${eq.toFixed(2).padStart(7)} (${((eq / startEq - 1) * 100 >= 0 ? '+' : '') + ((eq / startEq - 1) * 100).toFixed(1).padStart(5)}%) | DD ${maxDd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} | n=${String(closed.length).padStart(4)} WR=${(closed.length ? wins.length / closed.length * 100 : 0).toFixed(1).padStart(4)}% PF=${pf.toFixed(2)}`);
  return { closed, bySt, exits, byWk };
}

console.log('\n=== WALLET A (CONTROL) — 30D REAL `1m` BACKTEST (`2026-11-26 -> 2026-12-26`, 329 coins, $1,000 start, $100x3x) ===');
replayPortfolio('mClose', { label: 'A_60S_CLOSE (ideal poll)' });
replayPortfolio('mExact', { label: 'A_1M_EXACT  (SL wick 0bp)' });
const rReal = replayPortfolio('mReal', { label: 'A_1M_REAL   (+20bp+gap+f)' });
replayPortfolio('mTort',  { label: 'A_1M_TORT   (0.25+45bp)' });
replayPortfolio('mReal',  { label: 'A_1M_REAL crypto-only', cryptoOnly: true });
replayPortfolio('mReal',  { label: 'A_1M_REAL no STRONG_LONG', excludeStates: new Set(['STRONG_LONG']) });
replayPortfolio('mReal',  { label: 'A_1M_REAL no FLIP_SHORT', excludeStates: new Set(['FLIP_SHORT']) });

console.log('\n=== A_1M_REAL STATE BREAKDOWN ===');
for (const [k, v] of Object.entries(rReal.bySt)) {
  console.log(`  ${k.padEnd(18)} | n=${String(v.n).padStart(3)} | WR=${(v.w / v.n * 100).toFixed(1).padStart(4)}% | PnL $${v.pnl >= 0 ? '+' : ''}${v.pnl.toFixed(2)}`);
}
console.log('Exits:', JSON.stringify(rReal.exits));
console.log('Weekly PnL (W1..W4+):', rReal.byWk.map((x, i) => `W${i + 1}:${x >= 0 ? '+' : ''}$${x.toFixed(0)}`).join(' | '));
const byCoin = new Map(); for (const t of rReal.closed) byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.pnlUsd);
const sortedC = [...byCoin.entries()].sort((a, b) => b[1] - a[1]);
console.log('Top 5 coins:', sortedC.slice(0, 5).map(([s, v]) => `${s}:+$${v.toFixed(0)}`).join(', '));
console.log('Worst 5 coins:', sortedC.slice(-5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join(', '));
