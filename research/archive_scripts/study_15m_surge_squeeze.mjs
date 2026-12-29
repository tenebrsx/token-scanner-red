/**
 * 15m >= +8% / +10% Alpha Perp Surge & Short-Squeeze Study
 *
 * Step 1: Collects EVERY >= +8% 15m candle (12h per-coin cooldown) across 2026 H1
 *         with zero-look-ahead features AT candle close + exact 1m forward fills:
 *           - Immediate entry (next 1m open)
 *           - Retest entry (-2%..-4.5% pullback + green 1m reclaim within 30m)
 *         Prints overall base rate, Winner vs Loser feature separation, and clean filter tests.
 * Step 2: Runs the exact same fixed filters BLIND on H2 2025 (6 unseen months).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_HOLD_1M = 480; // 8h
const SL_PCT = 5.0;
const TP1_PCT = 8.0;
const TP2_PCT = 18.0;
const TP1_SCALE = 0.50;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function applyFill(p, slipPct, isEntry) {
  const m = slipPct / 100;
  return isEntry ? p * (1 + m) : p * (1 - m);
}
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function med(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function getLatestFunding(arr, ts) {
  let latest = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) latest = arr[i];
    else break;
  }
  return latest ? latest.rate : 0;
}
function computeEma(vals, period) {
  const k = 2 / (period + 1);
  const out = new Float64Array(vals.length);
  for (let i = 0; i < vals.length; i++) out[i] = i === 0 ? vals[i] : vals[i] * k + out[i - 1] * (1 - k);
  return out;
}

function sim1mTrade(perp1m, startIdx, fMap, fr) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = applyFill(b0[1], fr.entrySlip, true);
  let sl = entry * (1 - SL_PCT / 100);
  const tp1 = entry * (1 + TP1_PCT / 100);
  const tp2 = entry * (1 + TP2_PCT / 100);
  let tp1Done = false;
  let fundPct = 0;
  let mfe = 0, mae = 0;
  let r1h = null, r4h = null;
  let exitPrice = null, reason = 'TIME_EXIT';
  const endIdx = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);

  for (let j = startIdx; j <= endIdx; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += -fRate * 100 * (tp1Done ? (1 - TP1_SCALE) : 1.0);
    const up = ((b[2] - entry) / entry) * 100;
    const dn = ((b[3] - entry) / entry) * 100;
    if (up > mfe) mfe = up;
    if (dn < mae) mae = dn;
    if (mins === 60) r1h = ((b[4] - entry) / entry) * 100;
    if (mins === 240) r4h = ((b[4] - entry) / entry) * 100;

    if (b[3] <= sl) {
      exitPrice = applyFill(Math.min(sl, b[1]), fr.stopSlip, false);
      reason = tp1Done ? 'BE_STOP' : 'HARD_SL';
      break;
    }
    if (b[2] >= tp2) {
      exitPrice = tp2;
      reason = 'TP2_HIT';
      break;
    }
    if (!tp1Done && b[2] >= tp1) {
      tp1Done = true;
      sl = entry;
    }
  }
  if (exitPrice === null) exitPrice = applyFill(perp1m[endIdx][4], fr.entrySlip, false);
  const gross = tp1Done
    ? ((tp1 - entry) / entry) * 100 * TP1_SCALE + ((exitPrice - entry) / entry) * 100 * (1 - TP1_SCALE)
    : ((exitPrice - entry) / entry) * 100;
  const net = gross + fundPct - fr.feeRt;
  return { net, gross, reason, tp1Done, mfe, mae, r1h: r1h ?? 0, r4h: r4h ?? 0 };
}

function findRetestFillIdx(perp1m, startIdx, refClose, ttl = 30) {
  const end = Math.min(perp1m.length - 2, startIdx + ttl);
  let dipped = false;
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const ddPct = ((b[3] - refClose) / refClose) * 100;
    if (ddPct <= -2.0 && ddPct >= -6.5) dipped = true;
    if (ddPct < -6.5) return -1; // collapsed instead of retesting
    if (dipped && b[4] > b[1] && j > startIdx && b[4] > perp1m[j - 1][2]) {
      return j + 1; // fill next 1m open
    }
  }
  return -1;
}

async function scanVault(label, vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const btc15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m/BTCUSDT.json'), 'utf8'));
  const btcIdx = new Map();
  const btcCloses = btc15.map((b, i) => { btcIdx.set(b[0], i); return b[4]; });
  const ema14d = computeEma(btcCloses, 14 * 96);

  const events = [];
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      staticCtx.set(sym, { k15, fund, fMap, metrics });
    } catch { continue; }
  }

  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;
    const lastFired = new Map();

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym);
      if (!sc) continue;
      let perp1m = null;
      let p1Idx = null;

      // Scan 15m candles in this month for >= +8% gain
      const k15 = sc.k15;
      for (let i = 288; i < k15.length; i++) {
        const b = k15[i];
        const ts = b[0];
        if (ts < mStart || ts > mEnd) continue;
        const ret15 = ((b[4] - b[1]) / b[1]) * 100;
        if (ret15 < 8.0) continue;

        const closeTs = ts + 900_000; // strictly after 15m candle closes
        if ((lastFired.get(sym) || 0) > closeTs) continue;

        // 24h quote volume filter (>= $10M)
        let qv24 = 0;
        for (let k = i - 95; k <= i; k++) qv24 += k15[k][6];
        if (qv24 < 10_000_000) continue;

        // Load 1m gzip only for coins that actually produce an >=8% candle
        if (!perp1m) {
          try {
            const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
            perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
            p1Idx = new Map();
            for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);
          } catch { break; }
        }

        const idx1 = p1Idx.get(closeTs);
        if (idx1 === undefined || idx1 + 60 >= perp1m.length) continue;
        lastFired.set(sym, closeTs + COOLDOWN_MS);

        // Compute strictly past features at 15m candle close
        const range = Math.max(1e-9, b[2] - b[3]);
        const upperWickPct = ((b[2] - Math.max(b[1], b[4])) / range) * 100;
        const closePosPct = ((b[4] - b[3]) / range) * 100;
        let avgVol20 = 0;
        for (let k = i - 20; k < i; k++) avgVol20 += k15[k][5];
        avgVol20 /= 20;
        const volRatio = avgVol20 > 0 ? b[5] / avgVol20 : 1;

        // 3-day prior range (before this candle)
        let lo3d = Infinity, hi3d = 0;
        for (let k = i - 288; k < i; k++) {
          if (k15[k][3] < lo3d) lo3d = k15[k][3];
          if (k15[k][2] > hi3d) hi3d = k15[k][2];
        }
        const range3dPct = lo3d > 0 ? ((hi3d - lo3d) / lo3d) * 100 : 99;
        const prior24hRet = ((k15[i - 1][4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        const prior4hRet = ((k15[i - 1][4] - k15[i - 16][4]) / k15[i - 16][4]) * 100;

        // 15m taker buy imbalance from the 15 x 1m bars of this exact candle
        let tNet = 0, tTot = 0;
        for (let z = Math.max(0, idx1 - 15); z < idx1; z++) {
          const mb = perp1m[z];
          if (mb[5] > 0) { tNet += mb[6] - Math.max(0, mb[5] - mb[6]); tTot += mb[5]; }
        }
        const takerBuyImbPct = tTot > 0 ? (tNet / tTot) * 100 : 0;

        // Positioning strictly from prev 1h completed bucket
        const prev1h = Math.floor(closeTs / HOUR_MS) * HOUR_MS - HOUR_MS;
        const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
        const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
        const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
        const oiChg1h = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
        const oiChg24h = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;
        const whale = sc.metrics.whale1h?.[prev1h] ?? 1.0;
        const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
        const fundingPct = getLatestFunding(sc.fund, closeTs) * 100;

        // BTC context
        const bi = btcIdx.get(ts);
        const btcP = bi !== undefined ? btc15[bi][4] : 0;
        const btc4h = bi !== undefined && bi >= 16 ? ((btcP - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
        const btc24h = bi !== undefined && bi >= 96 ? ((btcP - btc15[bi - 96][4]) / btc15[bi - 96][4]) * 100 : 0;
        const btcAboveEma14d = bi !== undefined && ema14d[bi] > 0 && btcP >= ema14d[bi];

        // Exact 1m outcomes: Immediate & Retest
        const immed = sim1mTrade(perp1m, idx1, sc.fMap, FR);
        const immedStress = sim1mTrade(perp1m, idx1, sc.fMap, FR_STRESS);
        const retestIdx = findRetestFillIdx(perp1m, idx1, b[4], 30);
        const retest = retestIdx >= 0 ? sim1mTrade(perp1m, retestIdx, sc.fMap, FR) : null;
        const retestStress = retestIdx >= 0 ? sim1mTrade(perp1m, retestIdx, sc.fMap, FR_STRESS) : null;

        events.push({
          sym, month: mk, ts: closeTs, qv24M: qv24 / 1e6,
          ret15, upperWickPct, closePosPct, volRatio, range3dPct, prior24hRet, prior4hRet,
          takerBuyImbPct, oiChg1h, oiChg24h, whale, retailPct, fundingPct,
          btc4h, btc24h, btcAboveEma14d,
          immed, immedStress, retest, retestStress
        });
      }
    }
  }
  return events;
}

function stats(evts, field = 'immed') {
  const trades = evts.map((e) => e[field]).filter(Boolean);
  if (!trades.length) return { n: 0, wr: 0, avg: 0, med: 0, pf: 0, sum: 0, mfe: 0, mae: 0 };
  const w = trades.filter((t) => t.net > 0);
  const l = trades.filter((t) => t.net <= 0);
  const gw = w.reduce((s, t) => s + t.net, 0);
  const gl = Math.abs(l.reduce((s, t) => s + t.net, 0));
  return {
    n: trades.length,
    wr: (w.length / trades.length) * 100,
    avg: avg(trades.map((t) => t.net)),
    med: med(trades.map((t) => t.net)),
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    sum: trades.reduce((s, t) => s + t.net, 0),
    mfe: avg(trades.map((t) => t.mfe)),
    mae: avg(trades.map((t) => t.mae))
  };
}

function fmtRow(name, evts, mode = 'immed', stressMode = 'immedStress') {
  const r = stats(evts, mode);
  const s = stats(evts, stressMode);
  console.log(
    `  ${name.padEnd(40)} | n=${String(r.n).padStart(4)} | WR ${r.wr.toFixed(1).padStart(5)}% | avg ${r.avg >= 0 ? '+' : ''}${r.avg.toFixed(2)}% | med ${r.med >= 0 ? '+' : ''}${r.med.toFixed(2)}% | PF ${r.pf.toFixed(2)} | sum ${r.sum >= 0 ? '+' : ''}${r.sum.toFixed(0)}% | STRESS PF ${s.pf.toFixed(2)} (${s.avg >= 0 ? '+' : ''}${s.avg.toFixed(2)}%)`
  );
}

const FILTERS = [
  ['ALL >= +8% (unfiltered)',              (e) => true],
  ['ALL >= +10% (unfiltered)',             (e) => e.ret15 >= 10],
  ['ALL >= +12%',                          (e) => e.ret15 >= 12],
  ['Close strong (uWick<=20%)',            (e) => e.upperWickPct <= 20],
  ['Rejection wick (uWick>=35%)',          (e) => e.upperWickPct >= 35],
  ['Dormant 3d (range<=25%)',              (e) => e.range3dPct <= 25],
  ['Dormant 3d (range<=35%) & p24h<=10%',  (e) => e.range3dPct <= 35 && e.prior24hRet <= 10],
  ['Already pumped (p24h >= +20%)',        (e) => e.prior24hRet >= 20],
  ['Huge vol spike (volRatio >= 5x)',      (e) => e.volRatio >= 5],
  ['Neg funding (< 0%)',                   (e) => e.fundingPct < 0],
  ['Deep neg funding (<= -0.05%)',         (e) => e.fundingPct <= -0.05],
  ['Extreme neg fund (<= -0.15%)',         (e) => e.fundingPct <= -0.15],
  ['Pos funding (> +0.01%)',               (e) => e.fundingPct > 0.01],
  ['Short crowded (retail <= 45%)',        (e) => e.retailPct <= 45],
  ['Retail longs crowded (>= 65%)',        (e) => e.retailPct >= 65],
  ['Whales long (whale >= 1.2)',           (e) => e.whale >= 1.2],
  ['OI expanding (oi1h >= +3%)',           (e) => e.oiChg1h >= 3],
  ['OI flat/falling (oi1h <= 0%)',         (e) => e.oiChg1h <= 0],
  ['BTC > EMA14d',                         (e) => e.btcAboveEma14d],
  ['BTC 4h >= -0.5%',                      (e) => e.btc4h >= -0.5],
  ['SQUEEZE: fund<0 & uWick<=25 & vol>=5', (e) => e.fundingPct < 0 && e.upperWickPct <= 25 && e.volRatio >= 5],
  ['SQUEEZE: fund<=-0.05 & retail<=50',    (e) => e.fundingPct <= -0.05 && e.retailPct <= 50],
  ['FRESH_SQZ: fund<0 & p24h<=15 & vol>=5',(e) => e.fundingPct < 0 && e.prior24hRet <= 15 && e.volRatio >= 5],
  ['FRESH_DORM: r3d<=30 & p24<=10 & uW<=25',(e) => e.range3dPct <= 30 && e.prior24hRet <= 10 && e.upperWickPct <= 25],
  ['TIGHT_IGN: r3d<=25 & vol>=8 & uW<=25', (e) => e.range3dPct <= 25 && e.volRatio >= 8 && e.upperWickPct <= 25]
];

async function main() {
  const t0 = Date.now();
  console.log('\nScanning 2026 H1 (6 months) for ALL 15m >= +8% candles...');
  const h1 = await scanVault('2026_H1', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  console.log(`Found ${h1.length} events in 2026 H1 (${((Date.now() - t0) / 1000).toFixed(1)}s).\n`);

  // Feature autopsy: Winners vs Losers (Immediate entry)
  const w = h1.filter((e) => e.immed.net > 0), l = h1.filter((e) => e.immed.net <= 0);
  console.log('=== 2026 H1 WINNER vs LOSER AUTOPSY (Immediate Entry, SL-5 / TP+8/+18, 8h) ===');
  const feats = ['ret15', 'upperWickPct', 'closePosPct', 'volRatio', 'range3dPct', 'prior24hRet', 'takerBuyImbPct', 'fundingPct', 'oiChg1h', 'retailPct', 'whale', 'qv24M'];
  for (const f of feats) {
    console.log(`  ${f.padEnd(16)} | WIN avg=${avg(w.map(e => e[f])).toFixed(2).padStart(7)} med=${med(w.map(e => e[f])).toFixed(2).padStart(7)} | LOSS avg=${avg(l.map(e => e[f])).toFixed(2).padStart(7)} med=${med(l.map(e => e[f])).toFixed(2).padStart(7)}`);
  }

  console.log('\n=== 2026 H1 FILTRATION TABLE — IMMEDIATE ENTRY (next 1m open) ===');
  for (const [name, fn] of FILTERS) fmtRow(name, h1.filter(fn), 'immed', 'immedStress');

  console.log('\n=== 2026 H1 FILTRATION TABLE — RETEST ENTRY (-2..-6.5% dip + green reclaim, 30m TTL) ===');
  for (const [name, fn] of FILTERS.filter((_, i) => [0,1,3,5,6,9,10,11,13,18,20,21,22,23,24].includes(i))) {
    fmtRow(name, h1.filter(fn), 'retest', 'retestStress');
  }

  console.log('\nScanning H2 2025 (6 BLIND months) for ALL 15m >= +8% candles...');
  const h2 = await scanVault('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  console.log(`Found ${h2.length} events in H2 2025.\n`);

  console.log('=== H2 2025 BLIND OOS — IMMEDIATE ENTRY ===');
  for (const [name, fn] of FILTERS) fmtRow(name, h2.filter(fn), 'immed', 'immedStress');

  console.log('\n=== H2 2025 BLIND OOS — RETEST ENTRY ===');
  for (const [name, fn] of FILTERS.filter((_, i) => [0,1,3,5,6,9,10,11,13,18,20,21,22,23,24].includes(i))) {
    fmtRow(name, h2.filter(fn), 'retest', 'retestStress');
  }

  console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
