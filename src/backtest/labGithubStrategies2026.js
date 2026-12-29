/**
 * FULL-YEAR 2026 GITHUB STRATEGIES BACKTEST LAB (365 Days, 1m Causal Intrabar Execution)
 * Streaming low-RAM version (~150MB RAM, <30s runtime across all 12 months of 2026).
 *
 * Tests top-conviction strategies extracted from our 2026 GitHub deep dive across:
 *   H1_2026 (-31% BTC) | Q3_BULL (+40% BTC) | Q4_BEAR (-41% BTC)
 * Keeps H2 2025 100% SEALED. Does NOT modify live src/engine/stateMachine.js.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_EQ = 1000;
const MAX_MARGIN_CAP = 2500;
const LIQ_MMR = 0.005;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

function avg(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
function fmtPct(v, d = 1) { return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`; }

function findBarIdx(bars, ts) {
  let lo = 0, hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = bars[mid][0];
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function applyAdverseFill(dir, px, slipPct, isEntry) {
  const m = slipPct / 100;
  const up = (dir === 'LONG' && isEntry) || (dir === 'SHORT' && !isEntry);
  return up ? px * (1 + m) : px * (1 - m);
}

function getLiqPrice(dir, entry, lev) {
  const dist = Math.max(0.01, (1 / lev) - LIQ_MMR);
  return dir === 'SHORT' ? entry * (1 + dist) : entry * (1 - dist);
}

function compute1mTakerWindowPct(bars1m, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars1m[i];
    if (!b || b[5] <= 0) continue;
    const buy = b[6] !== undefined ? b[6] : b[5] * 0.5;
    net += buy - Math.max(0, b[5] - buy);
    tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}

function compute1mCvd(bars1m, endIdx) {
  const w5 = compute1mTakerWindowPct(bars1m, endIdx, 5);
  const w30 = compute1mTakerWindowPct(bars1m, endIdx, 30);
  return Math.max(-100, Math.min(100, (w5 * 0.65 + w30 * 0.35) * 3.5));
}

function getFundingCrossedPct(fundingArr, entryTs, exitTs, dir) {
  if (!fundingArr || !fundingArr.length) return 0;
  let total = 0;
  for (let i = 0; i < fundingArr.length; i++) {
    const f = fundingArr[i];
    if (f.time > entryTs && f.time <= exitTs) {
      total += dir === 'SHORT' ? (f.rate * 100) : (-f.rate * 100);
    }
  }
  return total;
}

function getLatestFunding(fundingArr, ts) {
  let latest = 0;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= ts) latest = fundingArr[i].rate;
    else break;
  }
  return latest;
}

function buildTimeframeBars(bars15, periodMs) {
  const out = [];
  let cur = null;
  const need = periodMs / 900_000;
  for (let i = 0; i < bars15.length; i++) {
    const b = bars15[i];
    const bucket = Math.floor(b[0] / periodMs) * periodMs;
    if (!cur || cur.t !== bucket) {
      if (cur && cur.cnt === need) out.push(cur);
      cur = { t: bucket, o: b[1], h: b[2], l: b[3], c: b[4], v: b[5], qv: b[6] || 0, cnt: 1 };
    } else {
      if (b[2] > cur.h) cur.h = b[2];
      if (b[3] < cur.l) cur.l = b[3];
      cur.c = b[4];
      cur.v += b[5];
      cur.qv += (b[6] || 0);
      cur.cnt++;
    }
  }
  if (cur && cur.cnt === need) out.push(cur);
  const idx = new Map();
  for (let i = 0; i < out.length; i++) idx.set(out[i].t, i);
  return { bars: out, idx };
}

function simFixedHold1m(perp1m, entryIdx1, dir, holdMins, slPct, lev, fundingArr, friction) {
  const entry = applyAdverseFill(dir, perp1m[entryIdx1][1], friction.entrySlip, true);
  const entryTs = perp1m[entryIdx1][0];
  const liqPrice = getLiqPrice(dir, entry, lev);
  const slPrice = dir === 'SHORT' ? entry * (1 + slPct / 100) : entry * (1 - slPct / 100);
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + holdMins - 1);

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const hitLiq = dir === 'SHORT' ? b[2] >= liqPrice : b[3] <= liqPrice;
    if (hitLiq) return { grossPct: -100 / lev, fundingPct: 0, liq: true, exitTs: b[0], reason: 'LIQ' };

    const hitSl = dir === 'SHORT' ? b[2] >= slPrice : b[3] <= slPrice;
    if (hitSl) {
      const rawStop = dir === 'SHORT' ? Math.max(slPrice, b[1]) : Math.min(slPrice, b[1]);
      const fill = applyAdverseFill(dir, rawStop, friction.stopSlip, false);
      const grossPct = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100;
      const fundingPct = getFundingCrossedPct(fundingArr, entryTs, b[0], dir);
      return { grossPct, fundingPct, liq: false, exitTs: b[0], reason: 'SL' };
    }
  }
  const lastB = perp1m[endIdx];
  const fill = applyAdverseFill(dir, lastB[4], friction.entrySlip, false);
  const grossPct = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100;
  const fundingPct = getFundingCrossedPct(fundingArr, entryTs, lastB[0], dir);
  return { grossPct, fundingPct, liq: false, exitTs: lastB[0], reason: 'TIME' };
}

function simAtrTrail1m(perp1m, entryIdx1, dir, atrPct, opts, lev, fundingArr, friction) {
  const entry = applyAdverseFill(dir, perp1m[entryIdx1][1], friction.entrySlip, true);
  const entryTs = perp1m[entryIdx1][0];
  const liqPrice = getLiqPrice(dir, entry, lev);
  const slDistPct = Math.max(opts.slMinPct, Math.min(opts.slMaxPct, atrPct * opts.slAtrMult));
  let slPrice = dir === 'SHORT' ? entry * (1 + slDistPct / 100) : entry * (1 - slDistPct / 100);

  const tp1DistPct = opts.tp1AtrMult ? atrPct * opts.tp1AtrMult : null;
  const tp2DistPct = opts.tp2AtrMult ? atrPct * opts.tp2AtrMult : null;
  const tp1Price = tp1DistPct ? (dir === 'SHORT' ? entry * (1 - tp1DistPct / 100) : entry * (1 + tp1DistPct / 100)) : null;
  const tp2Price = tp2DistPct ? (dir === 'SHORT' ? entry * (1 - tp2DistPct / 100) : entry * (1 + tp2DistPct / 100)) : null;

  let rem = 1.0, realizedGross = 0, tp1Hit = false, mfePct = 0;
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + opts.maxHoldMins - 1);

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const hitLiq = !tp1Hit && (dir === 'SHORT' ? b[2] >= liqPrice : b[3] <= liqPrice);
    if (hitLiq) return { grossPct: -100 / lev, fundingPct: 0, liq: true, exitTs: b[0], reason: 'LIQ' };

    const hitSl = dir === 'SHORT' ? b[2] >= slPrice : b[3] <= slPrice;
    if (hitSl) {
      const rawStop = dir === 'SHORT' ? Math.max(slPrice, b[1]) : Math.min(slPrice, b[1]);
      const fill = applyAdverseFill(dir, rawStop, friction.stopSlip, false);
      const remGross = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100 * rem;
      const fundingPct = getFundingCrossedPct(fundingArr, entryTs, b[0], dir);
      return { grossPct: realizedGross + remGross, fundingPct, liq: false, exitTs: b[0], reason: tp1Hit ? 'TRAIL' : 'SL' };
    }

    const favPct = dir === 'SHORT' ? Math.max(0, ((entry - b[3]) / entry) * 100) : Math.max(0, ((b[2] - entry) / entry) * 100);
    if (favPct > mfePct) mfePct = favPct;

    if (tp1Price && !tp1Hit && (dir === 'SHORT' ? b[3] <= tp1Price : b[2] >= tp1Price)) {
      realizedGross += tp1DistPct * opts.tp1Scale;
      rem = 1.0 - opts.tp1Scale;
      tp1Hit = true;
      slPrice = entry;
    }
    if (tp2Price && tp1Hit && (dir === 'SHORT' ? b[3] <= tp2Price : b[2] >= tp2Price)) {
      const fundingPct = getFundingCrossedPct(fundingArr, entryTs, b[0], dir);
      return { grossPct: realizedGross + tp2DistPct * rem, fundingPct, liq: false, exitTs: b[0], reason: 'TP2' };
    }
    if (opts.trailStartAtr && mfePct >= atrPct * opts.trailStartAtr) {
      const lockPct = mfePct - atrPct * opts.trailDistAtr;
      const cand = dir === 'SHORT' ? entry * (1 - lockPct / 100) : entry * (1 + lockPct / 100);
      if ((dir === 'SHORT' && cand < slPrice) || (dir === 'LONG' && cand > slPrice)) slPrice = cand;
    } else if (opts.beStartAtr && mfePct >= atrPct * opts.beStartAtr) {
      if ((dir === 'SHORT' && entry < slPrice) || (dir === 'LONG' && entry > slPrice)) slPrice = entry;
    }
  }
  const lastB = perp1m[endIdx];
  const fill = applyAdverseFill(dir, lastB[4], friction.entrySlip, false);
  const remGross = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100 * rem;
  const fundingPct = getFundingCrossedPct(fundingArr, entryTs, lastB[0], dir);
  return { grossPct: realizedGross + remGross, fundingPct, liq: false, exitTs: lastB[0], reason: 'TIME' };
}

function runPortfolio(trades, cfg, frictionKey) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let equity = START_EQ, peakEq = START_EQ, maxDd = 0;
  let open = [];
  const closed = [];
  const segPnl = { H1_2026: 0, Q3_BULL: 0, Q4_BEAR: 0 };
  const dailyRet = new Map();
  let liqs = 0;

  const flush = (ts) => {
    const still = [], closing = [];
    for (const p of open) (p.exitTs <= ts ? closing : still).push(p);
    closing.sort((a, b) => a.exitTs - b.exitTs);
    for (const p of closing) {
      const eqBefore = Math.max(1, equity);
      equity += p.pnlDollar;
      segPnl[p.seg] = (segPnl[p.seg] || 0) + p.pnlDollar;
      const dayKey = Math.floor(p.exitTs / DAY_MS);
      dailyRet.set(dayKey, (dailyRet.get(dayKey) || 0) + p.pnlDollar / eqBefore);
      closed.push(p);
      if (equity > peakEq) peakEq = equity;
      const dd = ((peakEq - equity) / peakEq) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    open = still;
  };

  for (const t of sorted) {
    flush(t.entryTs);
    if (equity <= 50) break;
    if (open.length >= cfg.maxSlots) continue;
    if (open.some((p) => p.sym === t.sym)) continue;

    const margin = Math.min(MAX_MARGIN_CAP, Math.max(50, equity * cfg.marginFrac));
    const used = open.reduce((s, p) => s + p.margin, 0);
    if (equity - used < margin) continue;

    const res = t[frictionKey];
    const notional = margin * cfg.lev;
    const netPct = res.grossPct + res.fundingPct - FRICTIONS[frictionKey].feeRt;
    const pnlDollar = res.liq ? -margin : notional * (netPct / 100);
    if (res.liq) liqs++;

    open.push({ sym: t.sym, seg: t.seg, margin, exitTs: res.exitTs, pnlDollar, netPct });
  }
  flush(Infinity);

  const wins = closed.filter((x) => x.pnlDollar > 0);
  const losses = closed.filter((x) => x.pnlDollar <= 0);
  const gp = wins.reduce((a, b) => a + b.pnlDollar, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b.pnlDollar, 0));
  const dVals = [...dailyRet.values()];
  const dMean = avg(dVals);
  const dStd = dVals.length > 1 ? Math.sqrt(avg(dVals.map((x) => (x - dMean) ** 2))) : 0;
  const sharpe = dStd > 0 ? (dMean / dStd) * Math.sqrt(365) : 0;
  const retPct = ((equity - START_EQ) / START_EQ) * 100;
  const moComp = equity > 0 ? (Math.pow(equity / START_EQ, 1 / 12) - 1) * 100 : -100;

  return {
    trades: closed.length,
    wr: closed.length ? (wins.length / closed.length) * 100 : 0,
    pf: gl > 0 ? gp / gl : (gp > 0 ? 9.99 : 0),
    equity, retPct, moComp, sharpe, maxDd, liqs, segPnl
  };
}

async function load1m(dir, sym, gzipped) {
  try {
    const p = gzipped ? path.join(dir, `${sym}.json.gz`) : path.join(dir, `${sym}.json`);
    const raw = await fs.readFile(p);
    const arr = gzipped ? JSON.parse(zlib.gunzipSync(raw).toString('utf8')) : JSON.parse(raw.toString('utf8'));
    return Array.isArray(arr) && arr.length >= 300 ? arr : null;
  } catch { return null; }
}

async function main() {
  const t0 = Date.now();
  const base = '/Users/tenebrisx/token_scanner_cache/token_scanner_';
  const h1Roster = JSON.parse(await fs.readFile(`${base}2026_h1/roster_h1.json`, 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile(`${base}90d_oos/roster_oos.json`, 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile(`${base}90d/roster_90d.json`, 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      k15Dir: `${base}2026_h1/klines15m`,
      fundDir: `${base}2026_h1/funding`,
      metDir: `${base}2026_h1/metrics_h1`,
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((m, i) => ({
        label: m, start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `${base}2026_h1/chunks_1m/${m}`, syms: h1Roster.monthSymbols[m]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      k15Dir: `${base}90d_oos/klines15m`,
      fundDir: `${base}90d_oos/funding`,
      metDir: `${base}90d_oos/metrics90d`,
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `${base}90d_oos/chunks_1m/c${i + 1}`, syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      k15Dir: `${base}90d/klines15m`,
      fundDir: `${base}90d/funding`,
      metDir: `${base}90d/metrics90d`,
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `${base}90d/chunks_v2/c${i + 1}`, syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const STRATS = {
    S1_ROLLOUT24_5PCT_30M:   { label: '24h Roll-Out >=5% (30m, 3x)',       lev: 3, marginFrac: 0.15, maxSlots: 6, list: [] },
    S2_ROLLOUT24_10PCT_30M:  { label: '24h Roll-Out >=10% (30m, 3x)',      lev: 3, marginFrac: 0.15, maxSlots: 6, list: [] },
    S3_ROLLOUT24_15PCT_30M:  { label: '24h Roll-Out >=15% (30m, 3x)',      lev: 3, marginFrac: 0.15, maxSlots: 6, list: [] },
    S4_ROLLOUT24_10PCT_CVD:  { label: '24h Roll-Out >=10% + CVD<0 (30m)',  lev: 3, marginFrac: 0.15, maxSlots: 6, list: [] },
    S5_ROLLOUT24_10PCT_60M:  { label: '24h Roll-Out >=10% (60m, 3x)',      lev: 3, marginFrac: 0.15, maxSlots: 6, list: [] },
    S6_LEADLAG_BTC5M_FILTER: { label: 'BTC 5m Shock -> Top4 Laggards 3x',  lev: 3, marginFrac: 0.12, maxSlots: 6, list: [] },
    S7_KELTRADER_SQUEEZE_4H: { label: '4h BB-in-KC Squeeze + BTC20d (3x)', lev: 3, marginFrac: 0.12, maxSlots: 6, list: [] },
    S8_PARABOLIC_RETRACE:    { label: 'Parabolic +30% + Retrace + CVD 3x', lev: 3, marginFrac: 0.12, maxSlots: 6, list: [] }
  };

  for (const seg of segments) {
    const allSyms = [...new Set([...seg.chunks.flatMap((c) => c.syms), 'BTCUSDT'])];
    const staticCtx = new Map();

    for (const sym of allSyms) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        let fundingArr = [];
        try { fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8')); } catch { /* opt */ }
        let metrics = {};
        try { metrics = JSON.parse(await fs.readFile(path.join(seg.metDir, `${sym}.json`), 'utf8')); } catch { /* opt */ }
        const h1 = buildTimeframeBars(bars15, HOUR_MS);
        const h4 = buildTimeframeBars(bars15, 4 * HOUR_MS);
        staticCtx.set(sym, { h1, h4, fundingArr, metrics });
      } catch { /* skip */ }
    }

    const btcStatic = staticCtx.get('BTCUSDT');
    // Precompute BTC 4h bull/bear map (close > 120-bar 4h SMA = 20d)
    const btcBullAt4h = new Map();
    if (btcStatic) {
      for (let i = 120; i < btcStatic.h4.bars.length; i++) {
        let sum = 0;
        for (let k = i - 119; k <= i; k++) sum += btcStatic.h4.bars[k].c;
        btcBullAt4h.set(btcStatic.h4.bars[i].t, btcStatic.h4.bars[i].c > sum / 120);
      }
    }

    for (const ch of seg.chunks) {
      // Precompute BTC 5m shocks once for this chunk
      const btcShocks = [];
      const btc1m = await load1m(ch.dir, 'BTCUSDT', seg.gzipped);
      if (btc1m && btcStatic) {
        let lastTs = 0;
        for (let i = 5; i < btc1m.length - 35; i += 5) {
          const ts = btc1m[i][0];
          if (ts < ch.start || ts > ch.end - 35 * 60_000) continue;
          if (ts - lastTs < 30 * 60_000) continue;
          const utcHr = new Date(ts).getUTCHours();
          if (utcHr >= 7 && utcHr < 11) continue;
          const btcRet5m = btc1m[i - 5][1] > 0 ? ((btc1m[i - 1][4] - btc1m[i - 5][1]) / btc1m[i - 5][1]) * 100 : 0;
          if (btcRet5m > -0.5 || btcRet5m < -2.0) continue;

          const hBucket = Math.floor((ts - HOUR_MS) / HOUR_MS) * HOUR_MS;
          const bHIdx = btcStatic.h1.idx.get(hBucket);
          if (bHIdx === undefined || bHIdx < 168) continue;
          const bNow = btcStatic.h1.bars[bHIdx].c;
          const b7d = ((bNow - btcStatic.h1.bars[bHIdx - 168].c) / btcStatic.h1.bars[bHIdx - 168].c) * 100;
          const b3d = ((bNow - btcStatic.h1.bars[bHIdx - 72].c) / btcStatic.h1.bars[bHIdx - 72].c) * 100;

          let dir = null;
          if (b7d < -5.0 && btcRet5m <= -1.0 && btcRet5m >= -2.0) dir = 'SHORT';
          else if (b7d >= 0 && b3d >= 0 && btcRet5m <= -0.5 && btcRet5m >= -2.0) dir = 'LONG';
          if (dir) {
            btcShocks.push({ ts, dir, btcRet5m, cands: [] });
            lastTs = ts;
          }
        }
      }

      const startH = Math.ceil(ch.start / HOUR_MS) * HOUR_MS;
      const start4h = Math.ceil(ch.start / (4 * HOUR_MS)) * (4 * HOUR_MS);

      // Stream ONE altcoin at a time!
      for (const sym of ch.syms) {
        if (sym === 'BTCUSDT') continue;
        const sc = staticCtx.get(sym);
        if (!sc) continue;
        const perp1m = await load1m(ch.dir, sym, seg.gzipped);
        if (!perp1m) continue;

        // A. 24-Hour Roll-Out Effect + Parabolic Retrace (1h loop)
        let paraCdTs = 0;
        for (let tH = startH; tH <= ch.end - 60 * 60_000; tH += HOUR_MS) {
          const prevH = tH - HOUR_MS;
          const hIdx = sc.h1.idx.get(prevH);
          if (hIdx === undefined || hIdx < 24) continue;

          // 24h quote volume & high
          let qv24 = 0, hi24 = sc.h1.bars[hIdx].c;
          for (let k = hIdx - 23; k <= hIdx; k++) {
            qv24 += sc.h1.bars[k].qv;
            if (sc.h1.bars[k].h > hi24) hi24 = sc.h1.bars[k].h;
          }
          if (qv24 < 10_000_000) continue;

          // Check Roll-Out candidate (fast check before binary searching 1m!)
          const targetBar = sc.h1.bars[hIdx - 23];
          const targetRet = targetBar.o > 0 ? ((targetBar.c - targetBar.o) / targetBar.o) * 100 : 0;
          if (targetRet >= 5.0) {
            let isMax = true;
            for (let k = hIdx - 22; k <= hIdx; k++) {
              const b = sc.h1.bars[k];
              const r = b.o > 0 ? ((b.c - b.o) / b.o) * 100 : 0;
              if (r >= targetRet) { isMax = false; break; }
            }
            if (isMax) {
              const entryIdx1 = findBarIdx(perp1m, tH);
              if (entryIdx1 >= 30) {
                const r30Real = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 30, 15.0, 3, sc.fundingArr, FRICTIONS.REAL);
                const r30Stress = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 30, 15.0, 3, sc.fundingArr, FRICTIONS.STRESS);
                STRATS.S1_ROLLOUT24_5PCT_30M.list.push({ seg: seg.name, sym, entryTs: tH, REAL: r30Real, STRESS: r30Stress });

                if (targetRet >= 10.0) {
                  STRATS.S2_ROLLOUT24_10PCT_30M.list.push({ seg: seg.name, sym, entryTs: tH, REAL: r30Real, STRESS: r30Stress });
                  if (targetRet >= 15.0) {
                    STRATS.S3_ROLLOUT24_15PCT_30M.list.push({ seg: seg.name, sym, entryTs: tH, REAL: r30Real, STRESS: r30Stress });
                  }
                  const cvd = compute1mCvd(perp1m, entryIdx1 - 1);
                  if (cvd < 0) {
                    const rCvdReal = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 30, 12.0, 3, sc.fundingArr, FRICTIONS.REAL);
                    const rCvdStress = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 30, 12.0, 3, sc.fundingArr, FRICTIONS.STRESS);
                    STRATS.S4_ROLLOUT24_10PCT_CVD.list.push({ seg: seg.name, sym, entryTs: tH, REAL: rCvdReal, STRESS: rCvdStress });
                  }
                  const r60Real = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 60, 15.0, 3, sc.fundingArr, FRICTIONS.REAL);
                  const r60Stress = simFixedHold1m(perp1m, entryIdx1, 'SHORT', 60, 15.0, 3, sc.fundingArr, FRICTIONS.STRESS);
                  STRATS.S5_ROLLOUT24_10PCT_60M.list.push({ seg: seg.name, sym, entryTs: tH, REAL: r60Real, STRESS: r60Stress });
                }
              }
            }
          }

          // Check Parabolic +30% + Retrace -2%..-8% + Red 1h + CVD/Funding
          if (tH >= paraCdTs && qv24 >= 15_000_000 && tH <= ch.end - 8 * HOUR_MS) {
            const closeNow = sc.h1.bars[hIdx].c;
            const close24 = sc.h1.bars[hIdx - 23].o;
            const chg24 = close24 > 0 ? ((closeNow - close24) / close24) * 100 : 0;
            const ddFromHi = hi24 > 0 ? ((closeNow - hi24) / hi24) * 100 : 0;
            if (chg24 >= 30.0 && ddFromHi <= -2.0 && ddFromHi >= -8.0 && closeNow < sc.h1.bars[hIdx].o) {
              const fund = getLatestFunding(sc.fundingArr, tH) * 100;
              const retail = sc.metrics.retail1h?.[prevH] ?? 50;
              if (fund > -0.15 && (fund >= 0.01 || retail >= 60)) {
                const entryIdx1 = findBarIdx(perp1m, tH);
                if (entryIdx1 >= 30 && compute1mCvd(perp1m, entryIdx1 - 1) <= -10) {
                  paraCdTs = tH + 12 * HOUR_MS;
                  let trSum = 0;
                  for (let k = hIdx - 13; k <= hIdx; k++) trSum += (sc.h1.bars[k].h - sc.h1.bars[k].l);
                  const atrPct = Math.max(1.5, ((trSum / 14) / closeNow) * 100);
                  const opts = { slAtrMult: 2.0, slMinPct: 4.0, slMaxPct: 10.0, tp1AtrMult: 1.5, tp1Scale: 0.50, tp2AtrMult: 3.5, maxHoldMins: 480 };
                  const rReal = simAtrTrail1m(perp1m, entryIdx1, 'SHORT', atrPct, opts, 3, sc.fundingArr, FRICTIONS.REAL);
                  const rStress = simAtrTrail1m(perp1m, entryIdx1, 'SHORT', atrPct, opts, 3, sc.fundingArr, FRICTIONS.STRESS);
                  STRATS.S8_PARABOLIC_RETRACE.list.push({ seg: seg.name, sym, entryTs: tH, REAL: rReal, STRESS: rStress });
                }
              }
            }
          }
        }

        // B. 4h BB-in-KC Volatility Squeeze
        for (let t4 = start4h; t4 <= ch.end - 4 * HOUR_MS; t4 += 4 * HOUR_MS) {
          const prev4 = t4 - 4 * HOUR_MS;
          const i4 = sc.h4.idx.get(prev4);
          if (i4 === undefined || i4 < 25) continue;
          const bar = sc.h4.bars[i4];
          if (bar.qv < 2_500_000) continue;

          const calcStats = (endI) => {
            let sumC = 0, sumTr = 0, sumVol = 0;
            for (let k = endI - 19; k <= endI; k++) {
              const b = sc.h4.bars[k], p = sc.h4.bars[k - 1];
              sumC += b.c; sumVol += b.qv;
              sumTr += Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
            }
            const sma = sumC / 20, atr = sumTr / 20, avgQv = sumVol / 20;
            let varSum = 0;
            for (let k = endI - 19; k <= endI; k++) varSum += (sc.h4.bars[k].c - sma) ** 2;
            const std = Math.sqrt(varSum / 20);
            return { atr, avgQv, bbU: sma + 2 * std, bbL: sma - 2 * std, kcU: sma + 1.5 * atr, kcL: sma - 1.5 * atr };
          };

          const stNow = calcStats(i4);
          if (stNow.avgQv < 1_500_000 || bar.qv < stNow.avgQv * 1.8) continue;
          const btcBull = btcBullAt4h.get(prev4) ?? true;
          let dir = null;
          if (btcBull && bar.c > stNow.bbU && bar.c > bar.o) dir = 'LONG';
          else if (!btcBull && bar.c < stNow.bbL && bar.c < bar.o) dir = 'SHORT';
          if (!dir) continue;

          const stP1 = calcStats(i4 - 1);
          const stP2 = calcStats(i4 - 2);
          if (!(stP1.bbU < stP1.kcU && stP1.bbL > stP1.kcL && stP2.bbU < stP2.kcU && stP2.bbL > stP2.kcL)) continue;

          const entryIdx1 = findBarIdx(perp1m, t4);
          if (entryIdx1 < 0) continue;
          const atrPct = (stNow.atr / bar.c) * 100;
          const opts = { slAtrMult: 2.0, slMinPct: 3.0, slMaxPct: 12.0, beStartAtr: 1.5, trailStartAtr: 2.5, trailDistAtr: 1.8, maxHoldMins: 7 * 1440 };
          const rReal = simAtrTrail1m(perp1m, entryIdx1, dir, atrPct, opts, 3, sc.fundingArr, FRICTIONS.REAL);
          const rStress = simAtrTrail1m(perp1m, entryIdx1, dir, atrPct, opts, 3, sc.fundingArr, FRICTIONS.STRESS);
          STRATS.S7_KELTRADER_SQUEEZE_4H.list.push({ seg: seg.name, sym, entryTs: t4, REAL: rReal, STRESS: rStress });
        }

        // C. Evaluate this altcoin on chunk's BTC 5m shocks
        for (const sh of btcShocks) {
          const idx1 = findBarIdx(perp1m, sh.ts);
          if (idx1 < 30) continue;
          const aRet5m = perp1m[idx1 - 5][1] > 0 ? ((perp1m[idx1 - 1][4] - perp1m[idx1 - 5][1]) / perp1m[idx1 - 5][1]) * 100 : 0;
          const lag = aRet5m - sh.btcRet5m;
          if (sh.dir === 'SHORT' && lag < 0.3) continue;
          if (sh.dir === 'LONG' && aRet5m > -0.3) continue;
          const cvd = compute1mCvd(perp1m, idx1 - 1);
          if (sh.dir === 'SHORT' && cvd > 10) continue;
          const score = sh.dir === 'SHORT' ? lag - cvd * 0.02 : -aRet5m + cvd * 0.02;
          const rReal = simFixedHold1m(perp1m, idx1, sh.dir, 30, 5.0, 3, sc.fundingArr, FRICTIONS.REAL);
          const rStress = simFixedHold1m(perp1m, idx1, sh.dir, 30, 5.0, 3, sc.fundingArr, FRICTIONS.STRESS);
          sh.cands.push({ seg: seg.name, sym, entryTs: sh.ts, score, REAL: rReal, STRESS: rStress });
        }
      }

      // Pick top 4 laggards per BTC shock
      for (const sh of btcShocks) {
        sh.cands.sort((a, b) => b.score - a.score);
        for (const c of sh.cands.slice(0, 4)) {
          STRATS.S6_LEADLAG_BTC5M_FILTER.list.push(c);
        }
      }
    }
  }

  console.log(`===========================================================================================================================================`);
  console.log(`  FULL-YEAR 2026 GITHUB STRATEGIES LAB (365d, 1m Causal Intrabar Stops, $1,000 Start, $2,500 Max Margin/Slot Cap)`);
  console.log(`===========================================================================================================================================`);
  console.log(`  Strategy                           | Cost   | Trades |  WR%  |  PF  | Sharpe | End Equity |  Return%  | Mo.Comp | MaxDD | Liqs | H1 / Q3 / Q4`);

  for (const [k, s] of Object.entries(STRATS)) {
    console.log(`  -----------------------------------------------------------------------------------------------------------------------------------------`);
    for (const fKey of ['REAL', 'STRESS']) {
      const r = runPortfolio(s.list, s, fKey);
      const h1 = (r.segPnl.H1_2026 >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.H1_2026).toFixed(0);
      const q3 = (r.segPnl.Q3_BULL >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.Q3_BULL).toFixed(0);
      const q4 = (r.segPnl.Q4_BEAR >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.Q4_BEAR).toFixed(0);
      console.log(
        `  ${s.label.padEnd(34)} | ${fKey.padEnd(6)} | ${String(r.trades).padStart(6)} | ${r.wr.toFixed(1).padStart(5)}% | ${r.pf.toFixed(2).padStart(4)} | ${r.sharpe.toFixed(2).padStart(6)} | $${r.equity.toFixed(0).padStart(9)} | ${fmtPct(r.retPct, 1).padStart(9)} | ${fmtPct(r.moComp, 1).padStart(7)} | ${r.maxDd.toFixed(1).padStart(4)}% | ${String(r.liqs).padStart(4)} | ${h1} / ${q3} / ${q4}`
      );
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
