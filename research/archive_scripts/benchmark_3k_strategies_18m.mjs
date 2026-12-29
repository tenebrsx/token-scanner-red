/**
 * HIGH-FREQUENCY 3K+ TRADE BENCHMARK (18 Months: 2025-07-01 -> 2026-12-26)
 *
 * Tests 4 simple, structural, zero-curve-fit strategy families side-by-side
 * on FIXED $100 margin / trade (NO compounding!), 3x isolated, exact 8h funding:
 *   1. Broadened Breakdown-After-Pump SHORT (scales our #1 proven edge to 3k+ trades)
 *   2. 24h High/Low Sweep-and-Reclaim / SFP (1h Failed Auction — SHORT, LONG, BOTH)
 *   3. Post-Funding-Settlement Reset Fade SHORT (mechanical 8h catalyst, post-settlement!)
 *   4. Cross-Sectional Dispersion / Market-Neutral (Short top movers vs Long basket)
 *
 * Reports Taker Standard, Maker Entry, AND 2x-Slippage Stress + t-stat + H2'25 vs 2026!
 * Strictly NO lookahead: signal on closed bar `i`, enter at open of bar `i+1`, SL before TP.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const MARGIN = 100;
const LEV = 3;
const NOTIONAL = MARGIN * LEV;
const MAINT_PCT = 0.5;
const LIQ_PCT = (100 / LEV) - MAINT_PCT; // 32.83%

const ALL_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];

const START_18M = Date.UTC(2025, 6, 1);
const START_2026 = Date.UTC(2026, 0, 1);
const START_Q3_26 = Date.UTC(2026, 6, 1);
const START_Q4_26 = Date.UTC(2026, 9, 1);
const END_18M = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i];
    const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; endIdx15 = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; endIdx15 = i;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
  return out;
}

function bsearch15(k15, ts) {
  let lo = 0, hi = k15.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = k15[mid][0];
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function bsearch1h(hBars, ts) {
  let lo = 0, hi = hBars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = hBars[mid].time;
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

async function loadUniverse() {
  const symK15 = new Map();
  const symFund = new Map();
  for (const dir of ALL_VAULTS) {
    let kFiles = [];
    try { kFiles = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of kFiles) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym);
        for (const b of arr) m.set(b[0], b);
      } catch {}
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!symFund.has(sym)) symFund.set(sym, new Map());
        const m = symFund.get(sym);
        for (const x of arr) m.set(Math.round(x.time / 60_000) * 60_000, { time: x.time, rate: x.rate });
      } catch {}
    }
  }

  const symbols = [];
  const breadthMap = new Map(); // hourTs -> { green, total }
  let btcSym = null;

  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym)
      ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time)
      : [];
    const fundMap = new Map();
    for (const x of fund) fundMap.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);

    const obj = { sym, k15, hBars, fund, fundMap };
    if (sym === 'BTCUSDT') { btcSym = obj; continue; }
    symbols.push(obj);

    for (let i = 0; i < hBars.length; i++) {
      const b = hBars[i];
      if (i >= 24 && b.time >= START_18M && b.time < END_18M) {
        let rec = breadthMap.get(b.time);
        if (!rec) { rec = { green: 0, total: 0 }; breadthMap.set(b.time, rec); }
        rec.total++;
        if (b.close > hBars[i - 24].close) rec.green++;
      }
    }
  }

  // Compute alt breadth % green at each 1h bar
  const altBreadthPct = new Map();
  for (const [ts, rec] of breadthMap.entries()) {
    altBreadthPct.set(ts, rec.total > 0 ? (rec.green / rec.total) * 100 : 50);
  }

  return { symbols, btcSym, altBreadthPct };
}

/**
 * Simulates a single trade on 15m bars with exact 8h funding, SL-before-TP,
 * and returns RAW grossPct / fundPct / hitStop flag so we can score Taker, Maker, AND 2x Stress identically!
 */
function simTradeRaw(symObj, entryIdx, side, slPrice, tp1Price, tp2Price, maxBars15) {
  const { k15, fundMap } = symObj;
  const b0 = k15[entryIdx];
  if (!b0) return null;
  const isLong = side === 'LONG';
  const entry = b0[1];
  const end = Math.min(k15.length - 1, entryIdx + maxBars15);
  const liqPrice = isLong ? entry * (1 - LIQ_PCT / 100) : entry * (1 + LIQ_PCT / 100);

  let rem = 1.0, tp1Done = false, curSl = slPrice;
  let grossRawPct = 0, fundPct = 0, stopFrac = 0, liq = false, exitReason = 'TIME';

  const gain = (p) => isLong ? ((p - entry) / entry) * 100 : ((entry - p) / entry) * 100;

  for (let j = entryIdx; j <= end; j++) {
    const b = k15[j];
    const f = fundMap.get(b[0]);
    if (f && rem > 0) fundPct += (isLong ? -f : f) * 100 * rem;

    if ((isLong ? b[3] <= liqPrice : b[2] >= liqPrice) && rem > 0) {
      return { entryTs: b0[0], grossRawPct: -100 / LEV, fundPct: 0, stopFrac: 0, liq: true, exitReason: 'LIQ', exitTs: b[0] };
    }

    // SL check first (conservative)
    if (isLong ? b[3] <= curSl : b[2] >= curSl) {
      const fill = isLong ? Math.min(curSl, b[1]) : Math.max(curSl, b[1]);
      grossRawPct += gain(fill) * rem;
      stopFrac += rem;
      exitReason = tp1Done ? 'BE' : 'SL';
      rem = 0;
      return { entryTs: b0[0], grossRawPct, fundPct, stopFrac, liq: false, exitReason, exitTs: b[0] };
    }

    // TP2
    if (tp2Price && (isLong ? b[2] >= tp2Price : b[3] <= tp2Price)) {
      grossRawPct += gain(tp2Price) * rem;
      rem = 0;
      exitReason = 'TP2';
      return { entryTs: b0[0], grossRawPct, fundPct, stopFrac, liq: false, exitReason, exitTs: b[0] };
    }

    // TP1 (50% scale + move SL -> BE)
    if (!tp1Done && tp1Price && (isLong ? b[2] >= tp1Price : b[3] <= tp1Price)) {
      const slice = tp2Price ? 0.5 : 1.0;
      grossRawPct += gain(tp1Price) * slice;
      rem -= slice;
      tp1Done = true;
      curSl = entry;
      exitReason = 'TP1';
      if (rem <= 1e-9) return { entryTs: b0[0], grossRawPct, fundPct, stopFrac, liq: false, exitReason, exitTs: b[0] };
    }
  }

  const last = k15[end];
  if (rem > 0) grossRawPct += gain(last[4]) * rem;
  return { entryTs: b0[0], grossRawPct, fundPct, stopFrac, liq: false, exitReason: 'TIME', exitTs: last[0] };
}

function applyCost(t, feeRt, entrySlip, stopSlip, exitSlip) {
  if (t.liq) return -MARGIN;
  const slipPct = entrySlip + t.stopFrac * stopSlip + (1 - t.stopFrac) * exitSlip;
  const netPct = t.grossRawPct + t.fundPct - feeRt - slipPct;
  return NOTIONAL * (netPct / 100);
}

function evalSet(label, trades) {
  if (!trades.length) {
    console.log(`${label.padEnd(36)} | n=0`);
    return;
  }
  const pnlsT = trades.map((t) => applyCost(t, 0.10, 0.05, 0.15, 0.05));
  const pnlsM = trades.map((t) => applyCost(t, 0.04, 0.00, 0.15, 0.02)); // Maker limit entry
  const pnlsS = trades.map((t) => applyCost(t, 0.10, 0.10, 0.30, 0.10)); // 2x slippage stress

  const stats = (arr, filterFn) => {
    let gw = 0, gl = 0, w = 0, n = 0, sum = 0;
    for (let i = 0; i < trades.length; i++) {
      if (filterFn && !filterFn(trades[i])) continue;
      const p = arr[i];
      n++; sum += p;
      if (p > 0) { gw += p; w++; } else gl += Math.abs(p);
    }
    return { n, w, wr: n ? (w / n) * 100 : 0, pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0), sum };
  };

  const sT = stats(pnlsT);
  const sM = stats(pnlsM);
  const sS = stats(pnlsS);
  const s25 = stats(pnlsT, (t) => t.entryTs < START_2026);
  const s26 = stats(pnlsT, (t) => t.entryTs >= START_2026);
  const m26 = stats(pnlsM, (t) => t.entryTs >= START_2026);
  const m25 = stats(pnlsM, (t) => t.entryTs < START_2026);

  // t-stat on Taker net PnL
  const mean = sT.sum / sT.n;
  const variance = pnlsT.reduce((acc, p) => acc + (p - mean) ** 2, 0) / Math.max(1, sT.n - 1);
  const tStat = variance > 0 ? mean / Math.sqrt(variance / sT.n) : 0;

  // Gross (zero fee/slip) mean % on notional — shows if ANY raw edge exists!
  const grossAvgPct = trades.reduce((acc, t) => acc + t.grossRawPct + t.fundPct, 0) / trades.length;
  const fundTot = trades.reduce((acc, t) => acc + NOTIONAL * (t.fundPct / 100), 0);
  const liqs = trades.filter((t) => t.liq).length;

  const f = (v) => `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`;
  console.log(
    `${label.padEnd(36)} | ${String(sT.n).padStart(5)} | ${sT.wr.toFixed(1).padStart(4)}% | ${grossAvgPct >= 0 ? '+' : ''}${grossAvgPct.toFixed(2).padStart(5)}% | PF ${sT.pf.toFixed(2)} ${f(sT.sum).padStart(7)} (t=${tStat >= 0 ? '+' : ''}${tStat.toFixed(1)}) | M:${sM.pf.toFixed(2)} ${f(sM.sum).padStart(6)} | S:${sS.pf.toFixed(2)} | 25:${f(s25.sum).padStart(6)}(${s25.pf.toFixed(2)}) 26:${f(s26.sum).padStart(6)}(${s26.pf.toFixed(2)}) | L:${liqs}`
  );
}

// ---------------------------------------------------------------------------
// 1) Broadened Breakdown-After-Pump SHORT
// ---------------------------------------------------------------------------
function runBreakdown(env, { minChg24 = 8, dropPct = 3.5, maxSlPct = 10, tp1Pct = 6, tp2Pct = 15, maxHoldH = 24, cdH = 6, maxBreadth = 100, minFundPct = -99, minVolMult = 0 }) {
  const trades = [];
  const cdMs = cdH * HOUR_MS;
  for (const s of env.symbols) {
    const { k15, fund } = s;
    let armedPeak = 0, armedAtIdx = -1, lockUntil = -1;
    // Fast trailing 96-bar (24h) close/high/vol
    for (let i = 96; i < k15.length - 2; i++) {
      const b = k15[i];
      if (b[0] < START_18M || b[0] >= END_18M) continue;
      if (b[0] < lockUntil) continue;

      let hi24 = -Infinity;
      for (let k = i - 95; k <= i; k++) if (k15[k][2] > hi24) hi24 = k15[k][2];
      const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;

      if (armedAtIdx < 0) {
        if (chg24 >= minChg24 && ((hi24 - b[4]) / hi24) * 100 >= dropPct) {
          armedPeak = hi24;
          armedAtIdx = i;
        }
        continue;
      }

      // Update peak / expire after 3 bars (45m)
      if (b[2] > armedPeak) { armedPeak = b[2]; armedAtIdx = i; continue; }
      if (i > armedAtIdx + 3) { armedAtIdx = -1; continue; }

      // Confirm held >= 15m (1 closed 15m bar later) still >= dropPct below peak
      if (i >= armedAtIdx + 1 && ((armedPeak - b[4]) / armedPeak) * 100 >= dropPct) {
        const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
        const br = env.altBreadthPct.get(hh) ?? 50;
        const fPct = getLatestFunding(fund, b[0]) * 100;
        let volOk = true;
        if (minVolMult > 0) {
          let vSum = 0;
          for (let k = i - 96; k < i; k++) vSum += k15[k][5] || 0;
          const avgV = vSum / 96;
          volOk = avgV > 0 && (b[5] || 0) >= avgV * minVolMult;
        }
        if (br <= maxBreadth && fPct >= minFundPct && volOk) {
          const entry = k15[i + 1][1];
          const rawSl = armedPeak * 1.005;
          const slPrice = Math.min(rawSl, entry * (1 + maxSlPct / 100));
          const tp1 = entry * (1 - tp1Pct / 100);
          const tp2 = tp2Pct ? entry * (1 - tp2Pct / 100) : null;
          const tr = simTradeRaw(s, i + 1, 'SHORT', slPrice, tp1, tp2, maxHoldH * 4);
          if (tr) { trades.push(tr); lockUntil = tr.exitTs + cdMs; }
        }
        armedAtIdx = -1;
      }
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// 2) 24h High/Low Sweep-and-Reclaim (SFP / Failed Auction on 1h bars)
// ---------------------------------------------------------------------------
function runSfp1h(env, { side = 'BOTH', minWickFrac = 0.30, rr = 2.0, minSlPct = 0.8, maxSlPct = 8.0, maxHoldH = 24, cdH = 6, minVolMult = 0 }) {
  const trades = [];
  const cdMs = cdH * HOUR_MS;
  for (const s of env.symbols) {
    const { hBars, k15 } = s;
    let lockUntil = -1;
    for (let i = 25; i < hBars.length - 1; i++) {
      const b = hBars[i];
      if (b.time < START_18M || b.time >= END_18M) continue;
      if (b.time < lockUntil) continue;
      const startIdx = b.endIdx15 + 1;
      if (startIdx >= k15.length) continue;

      let hi24 = -Infinity, lo24 = Infinity, vSum = 0;
      for (let k = i - 24; k < i; k++) {
        if (hBars[k].high > hi24) hi24 = hBars[k].high;
        if (hBars[k].low < lo24) lo24 = hBars[k].low;
        vSum += hBars[k].volume || 0;
      }
      const range = b.high - b.low;
      if (!(range > 0)) continue;
      if (minVolMult > 0 && (vSum / 24) > 0 && (b.volume || 0) < (vSum / 24) * minVolMult) continue;

      let dir = null, slPrice = 0, tp1Price = 0;
      const upperWick = (b.high - Math.max(b.open, b.close)) / range;
      const lowerWick = (Math.min(b.open, b.close) - b.low) / range;
      const entry = k15[startIdx][1];

      if ((side === 'SHORT' || side === 'BOTH') && b.high > hi24 && b.close < hi24 && upperWick >= minWickFrac) {
        slPrice = b.high * 1.003;
        const slPct = ((slPrice - entry) / entry) * 100;
        if (slPct >= minSlPct && slPct <= maxSlPct) {
          dir = 'SHORT';
          tp1Price = entry * (1 - (slPct * rr) / 100);
        }
      } else if ((side === 'LONG' || side === 'BOTH') && b.low < lo24 && b.close > lo24 && lowerWick >= minWickFrac) {
        slPrice = b.low * 0.997;
        const slPct = ((entry - slPrice) / entry) * 100;
        if (slPct >= minSlPct && slPct <= maxSlPct) {
          dir = 'LONG';
          tp1Price = entry * (1 + (slPct * rr) / 100);
        }
      }

      if (!dir) continue;
      const tr = simTradeRaw(s, startIdx, dir, slPrice, tp1Price, null, maxHoldH * 4);
      if (tr) { trades.push(tr); lockUntil = tr.exitTs + cdMs; }
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// 3) Post-Funding-Settlement Reset Fade SHORT (15m AFTER settlement!)
// ---------------------------------------------------------------------------
function runPostFundingFade(env, { maxFundPct = -0.05, requireRed = true, tpPct = 5.0, maxSlPct = 6.0, maxHoldBars15 = 30 }) {
  const trades = [];
  for (const s of env.symbols) {
    const { k15, fund } = s;
    let lockUntil = -1;
    for (const fx of fund) {
      if (fx.time < START_18M || fx.time >= END_18M) continue;
      if (fx.rate * 100 > maxFundPct) continue;
      const setTs = Math.round(fx.time / BAR15_MS) * BAR15_MS;
      const idx = bsearch15(k15, setTs);
      if (idx < 4 || idx + 2 >= k15.length) continue;
      if (setTs < lockUntil) continue;

      // Wait 1 closed 15m bar AFTER settlement (so we NEVER pay the big negative funding!)
      const bPost = k15[idx];
      let preHi = -Infinity;
      for (let k = idx - 4; k < idx; k++) if (k15[k][2] > preHi) preHi = k15[k][2];
      if (requireRed && !(bPost[4] < bPost[1] && bPost[2] <= preHi * 1.005)) continue;

      const entryIdx = idx + 1;
      const entry = k15[entryIdx][1];
      const slPrice = Math.min(Math.max(preHi, bPost[2]) * 1.005, entry * (1 + maxSlPct / 100));
      const tp1Price = entry * (1 - tpPct / 100);
      const tr = simTradeRaw(s, entryIdx, 'SHORT', slPrice, tp1Price, null, maxHoldBars15);
      if (tr) { trades.push(tr); lockUntil = tr.exitTs; }
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// 4) Cross-Sectional Dispersion (Every 12h: Short top K gainers, Long bottom K or BTC)
// ---------------------------------------------------------------------------
function runCrossSectional(env, { topK = 5, holdH = 12, mode = 'TOP_VS_BOT', minTopGain = 5 }) {
  const trades = [];
  const stepMs = holdH * HOUR_MS;
  for (let ts = START_18M; ts < END_18M - stepMs; ts += stepMs) {
    const cands = [];
    for (const s of env.symbols) {
      const i = bsearch1h(s.hBars, ts);
      if (i < 24 || i + holdH >= s.hBars.length) continue;
      const ret24 = ((s.hBars[i].close - s.hBars[i - 24].close) / s.hBars[i - 24].close) * 100;
      const entry = s.hBars[i + 1].open;
      const exit = s.hBars[Math.min(s.hBars.length - 1, i + holdH)].close;
      if (!(entry > 0 && exit > 0)) continue;
      // Sum funding over hold
      let fSum = 0;
      for (const fx of s.fund) {
        if (fx.time >= ts + HOUR_MS && fx.time <= ts + stepMs) fSum += fx.rate;
      }
      cands.push({ sym: s.sym, ret24, entry, exit, fSum });
    }
    if (cands.length < topK * 4) continue;
    cands.sort((a, b) => b.ret24 - a.ret24);
    const shorts = cands.slice(0, topK).filter((c) => c.ret24 >= minTopGain);
    if (!shorts.length) continue;

    for (const sh of shorts) {
      trades.push({
        entryTs: ts + HOUR_MS, exitTs: ts + stepMs,
        grossRawPct: ((sh.entry - sh.exit) / sh.entry) * 100,
        fundPct: sh.fSum * 100,
        stopFrac: 0, liq: false
      });
    }

    if (mode === 'TOP_VS_BOT') {
      const longs = cands.slice(-shorts.length);
      for (const lg of longs) {
        trades.push({
          entryTs: ts + HOUR_MS, exitTs: ts + stepMs,
          grossRawPct: ((lg.exit - lg.entry) / lg.entry) * 100,
          fundPct: -lg.fSum * 100,
          stopFrac: 0, liq: false
        });
      }
    } else if (mode === 'TOP_VS_BTC' && env.btcSym) {
      const bMap = env.ts1hLookup.get('BTCUSDT'); // not populated above; compute inline via search
    }
  }
  return trades;
}

async function main() {
  const t0 = Date.now();
  console.log('Loading 18-month stitched 15m + exact 8h funding universe...');
  const env = await loadUniverse();
  console.log(`Loaded ${env.symbols.length} alt perps (+BTC:${!!env.btcSym}) in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const hdr = `${'Strategy'.padEnd(36)} | ${'n'.padStart(5)} | ${'WR%'.padStart(5)} | ${'Gross%'.padStart(6)} | ${'Taker PF / Net (t-stat)'.padEnd(24)} | ${'Maker PF/Net'.padEnd(14)} | ${'StrPF'.padStart(5)} | ${'2025 vs 2026 (Taker)'.padEnd(28)} | Liq`;
  console.log(hdr);
  console.log('-'.repeat(hdr.length));

  // Family 1: Broadened Breakdown-After-Pump SHORT
  evalSet('1A. BrkDn +8%/-3.5% SL10 TP-6/-15', runBreakdown(env, { minChg24: 8, dropPct: 3.5, maxSlPct: 10, tp1Pct: 6, tp2Pct: 15, maxHoldH: 24, cdH: 6 }));
  evalSet('1B. BrkDn +10%/-4% SL10 TP-7/-16',  runBreakdown(env, { minChg24: 10, dropPct: 4.0, maxSlPct: 10, tp1Pct: 7, tp2Pct: 16, maxHoldH: 24, cdH: 6 }));
  evalSet('1C. 1B + AltBreadth<=65%',          runBreakdown(env, { minChg24: 10, dropPct: 4.0, maxSlPct: 10, tp1Pct: 7, tp2Pct: 16, maxHoldH: 24, cdH: 6, maxBreadth: 65 }));
  evalSet('1D. 1B + fund>=-0.05%',             runBreakdown(env, { minChg24: 10, dropPct: 4.0, maxSlPct: 10, tp1Pct: 7, tp2Pct: 16, maxHoldH: 24, cdH: 6, minFundPct: -0.05 }));
  evalSet('1E. 1B + vol>=2x avg15m',           runBreakdown(env, { minChg24: 10, dropPct: 4.0, maxSlPct: 10, tp1Pct: 7, tp2Pct: 16, maxHoldH: 24, cdH: 6, minVolMult: 2.0 }));
  evalSet('1F. 1B + Br<=65 + fund>=-0.05%',    runBreakdown(env, { minChg24: 10, dropPct: 4.0, maxSlPct: 10, tp1Pct: 7, tp2Pct: 16, maxHoldH: 24, cdH: 6, maxBreadth: 65, minFundPct: -0.05 }));
  evalSet('1G. 1A + Br<=65 + fund>=-0.05%',    runBreakdown(env, { minChg24: 8, dropPct: 3.5, maxSlPct: 10, tp1Pct: 6, tp2Pct: 15, maxHoldH: 24, cdH: 6, maxBreadth: 65, minFundPct: -0.05 }));
  console.log('-'.repeat(hdr.length));

  // Family 2: 24h High/Low Sweep-and-Reclaim (SFP on 1h bars)
  evalSet('2A. SFP 1h SHORT (w>=30%, 2R)',     runSfp1h(env, { side: 'SHORT', minWickFrac: 0.30, rr: 2.0 }));
  evalSet('2B. SFP 1h LONG  (w>=30%, 2R)',     runSfp1h(env, { side: 'LONG',  minWickFrac: 0.30, rr: 2.0 }));
  evalSet('2C. SFP 1h BOTH  (w>=30%, 2R)',     runSfp1h(env, { side: 'BOTH',  minWickFrac: 0.30, rr: 2.0 }));
  evalSet('2D. SFP 1h BOTH  (w>=45%, 2R)',     runSfp1h(env, { side: 'BOTH',  minWickFrac: 0.45, rr: 2.0 }));
  evalSet('2E. SFP 1h BOTH  (w>=35%, v1.5x)',  runSfp1h(env, { side: 'BOTH',  minWickFrac: 0.35, rr: 2.0, minVolMult: 1.5 }));
  evalSet('2F. SFP 1h SHORT (w>=40%, 1.5R)',   runSfp1h(env, { side: 'SHORT', minWickFrac: 0.40, rr: 1.5 }));
  console.log('-'.repeat(hdr.length));

  // Family 3: Post-Funding-Settlement Reset Fade SHORT
  evalSet('3A. PostFund<=-0.03% red TP-5%',    runPostFundingFade(env, { maxFundPct: -0.03, requireRed: true, tpPct: 5.0, maxSlPct: 6.0 }));
  evalSet('3B. PostFund<=-0.05% red TP-5%',    runPostFundingFade(env, { maxFundPct: -0.05, requireRed: true, tpPct: 5.0, maxSlPct: 6.0 }));
  evalSet('3C. PostFund<=-0.10% red TP-6%',    runPostFundingFade(env, { maxFundPct: -0.10, requireRed: true, tpPct: 6.0, maxSlPct: 8.0 }));
  evalSet('3D. PostFund<=-0.05% ANY TP-5%',    runPostFundingFade(env, { maxFundPct: -0.05, requireRed: false, tpPct: 5.0, maxSlPct: 6.0 }));
  console.log('-'.repeat(hdr.length));

  // Family 4: Cross-Sectional Dispersion (Long/Short Basket)
  evalSet('4A. XS 12h Top5S/Bot5L (g>=5%)',    runCrossSectional(env, { topK: 5, holdH: 12, mode: 'TOP_VS_BOT', minTopGain: 5 }));
  evalSet('4B. XS 12h Top10S/Bot10L (g>=5%)',  runCrossSectional(env, { topK: 10, holdH: 12, mode: 'TOP_VS_BOT', minTopGain: 5 }));
  evalSet('4C. XS 24h Top5S/Bot5L (g>=8%)',    runCrossSectional(env, { topK: 5, holdH: 24, mode: 'TOP_VS_BOT', minTopGain: 8 }));
  evalSet('4D. XS 12h Top5S ONLY (g>=8%)',     runCrossSectional(env, { topK: 5, holdH: 12, mode: 'TOP_ONLY', minTopGain: 8 }));

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
