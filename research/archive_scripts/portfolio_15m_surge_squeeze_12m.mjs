/**
 * 12-Month Portfolio Simulation — 15m >= +8% / +10% Alpha Perp Squeeze Surge
 * Compares clean, non-curve-fitted filtration models across:
 *   - H2 2025 (6 months, Jul-Dec 2025, BTC -18%)
 *   - H1 2026 (6 months, Jan-Jun 2026, BTC -31%)
 *
 * Realistic $1,000 compounding account: 3x lev, max 4 pos, 5% risk cap,
 * SL -5% / TP1 +8% (50% -> BE) / TP2 +18% / 8h max hold, 12h per-coin cooldown.
 * Also reports Top-5 coin concentration to verify broad edge (not 1 lucky coin).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;
const COOLDOWN_MS = 12 * HOUR_MS;
const SL_PCT = 5.0;
const TP1_PCT = 8.0;
const TP2_PCT = 18.0;
const TP1_SCALE = 0.50;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = {
  leverage: 3, maxPos: 4, compPct: 0.22, minMargin: 25, maxMargin: 1000,
  riskCapPct: 0.05, lossCdMs: 4 * HOUR_MS
};

// Clean, simple filtration score (0..100) using ONLY the consistent squeeze tells:
//   +25 Strong close (uWick <= 20%)
//   +25 Shorts crowded (retail <= 45%, +12 if <= 52%)
//   +25 Negative funding (< 0%, +12 if <= 0.01%)
//   +15 Whales long (whale >= 1.2)
//   +10 Strong impulse (ret15 >= 10%)
function squeezeFilterScore(e) {
  let s = 0;
  if (e.upperWickPct <= 20) s += 25;
  else if (e.upperWickPct <= 28) s += 10;
  if (e.retailPct <= 45) s += 25;
  else if (e.retailPct <= 52) s += 12;
  if (e.fundingPct < 0) s += 25;
  else if (e.fundingPct <= 0.01) s += 12;
  if (e.whale >= 1.2) s += 15;
  if (e.ret15 >= 10) s += 10;
  return s;
}

const MODELS = [
  { id: 'RAW_8',         label: '1. RAW >= +8% (unfiltered)',                fn: (e) => e.ret15 >= 8 },
  { id: 'RAW_10',        label: '2. RAW >= +10% (unfiltered)',               fn: (e) => e.ret15 >= 10 },
  { id: 'RAW_12',        label: '3. RAW >= +12% (unfiltered)',               fn: (e) => e.ret15 >= 12 },
  { id: 'UW20_10',       label: '4. >= +10% & uWick<=20%',                   fn: (e) => e.ret15 >= 10 && e.upperWickPct <= 20 },
  { id: 'SQZ_RET45',     label: '5. >= +8% & retail<=45%',                   fn: (e) => e.ret15 >= 8 && e.retailPct <= 45 },
  { id: 'SQZ_FUND_UW',   label: '6. >= +8% & fund<0% & uWick<=20%',          fn: (e) => e.ret15 >= 8 && e.fundingPct < 0 && e.upperWickPct <= 20 },
  { id: 'QSCORE_60',     label: '7. >= +8% & SqueezeScore >= 60',            fn: (e) => e.ret15 >= 8 && e.score >= 60 },
  { id: 'QSCORE_70',     label: '8. >= +8% & SqueezeScore >= 70',            fn: (e) => e.ret15 >= 8 && e.score >= 70 },
  { id: 'QSCORE_75',     label: '9. >= +8% & SqueezeScore >= 75',            fn: (e) => e.ret15 >= 8 && e.score >= 75 },
  { id: 'QSCORE_60_10',  label: '10. >= +10% & SqueezeScore >= 60',          fn: (e) => e.ret15 >= 10 && e.score >= 60 }
];

function applyFill(p, slipPct, isEntry) {
  const m = slipPct / 100;
  return isEntry ? p * (1 + m) : p * (1 - m);
}
function getLatestFunding(arr, ts) {
  let latest = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) latest = arr[i];
    else break;
  }
  return latest ? latest.rate : 0;
}
function sim1mExit(perp1m, startIdx, fMap, fr) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = applyFill(b0[1], fr.entrySlip, true);
  let sl = entry * (1 - SL_PCT / 100);
  const tp1 = entry * (1 + TP1_PCT / 100);
  const tp2 = entry * (1 + TP2_PCT / 100);
  const liq = entry * (1 - (1 / W_CFG.leverage - LIQ_MMR));
  let tp1Done = false, fundPct = 0, exitPrice = null, reason = 'TIME_EXIT';
  const endIdx = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);
  for (let j = startIdx; j <= endIdx; j++) {
    const b = perp1m[j];
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += -fRate * 100 * (tp1Done ? (1 - TP1_SCALE) : 1.0);
    if (!tp1Done && b[3] <= liq) { exitPrice = liq; reason = 'LIQUIDATED'; return { entryTime: b0[0], exitTime: b[0], net: -100 / W_CFG.leverage, reason }; }
    if (b[3] <= sl) { exitPrice = applyFill(Math.min(sl, b[1]), fr.stopSlip, false); reason = tp1Done ? 'BE_STOP' : 'HARD_SL'; return { entryTime: b0[0], exitTime: b[0], net: ((tp1Done ? ((tp1 - entry) / entry) * 100 * TP1_SCALE + ((exitPrice - entry) / entry) * 100 * (1 - TP1_SCALE) : ((exitPrice - entry) / entry) * 100) + fundPct - fr.feeRt), reason }; }
    if (b[2] >= tp2) { exitPrice = tp2; reason = 'TP2_HIT'; return { entryTime: b0[0], exitTime: b[0], net: (((tp1 - entry) / entry) * 100 * TP1_SCALE + ((tp2 - entry) / entry) * 100 * (1 - TP1_SCALE) + fundPct - fr.feeRt), reason }; }
    if (!tp1Done && b[2] >= tp1) { tp1Done = true; sl = entry; }
  }
  exitPrice = applyFill(perp1m[endIdx][4], fr.entrySlip, false);
  const gross = tp1Done ? ((tp1 - entry) / entry) * 100 * TP1_SCALE + ((exitPrice - entry) / entry) * 100 * (1 - TP1_SCALE) : ((exitPrice - entry) / entry) * 100;
  return { entryTime: b0[0], exitTime: perp1m[endIdx][0], net: gross + fundPct - fr.feeRt, reason };
}

async function collectEvents(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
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
      const sc = staticCtx.get(sym); if (!sc) continue;
      let perp1m = null, p1Idx = null;
      const k15 = sc.k15;
      for (let i = 96; i < k15.length; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd) continue;
        const ret15 = ((b[4] - b[1]) / b[1]) * 100;
        if (ret15 < 8.0) continue;
        const closeTs = ts + 900_000;
        if ((lastFired.get(sym) || 0) > closeTs) continue;
        let qv24 = 0; for (let k = i - 95; k <= i; k++) qv24 += k15[k][6];
        if (qv24 < 10_000_000) continue;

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

        const range = Math.max(1e-9, b[2] - b[3]);
        const upperWickPct = ((b[2] - Math.max(b[1], b[4])) / range) * 100;
        const prev1h = Math.floor(closeTs / HOUR_MS) * HOUR_MS - HOUR_MS;
        const whale = sc.metrics.whale1h?.[prev1h] ?? 1.0;
        const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
        const fundingPct = getLatestFunding(sc.fund, closeTs) * 100;
        const real = sim1mExit(perp1m, idx1, sc.fMap, FRICTIONS.REAL);
        const stress = sim1mExit(perp1m, idx1, sc.fMap, FRICTIONS.STRESS);
        if (!real || !stress) continue;

        const ev = { sym, month: mk, ts: closeTs, ret15, upperWickPct, whale, retailPct, fundingPct, real, stress };
        ev.score = squeezeFilterScore(ev);
        events.push(ev);
      }
    }
  }
  events.sort((a, b) => a.ts - b.ts);
  return events;
}

function replayPortfolio(events, filterFn, mode = 'real', months) {
  let equity = START_BALANCE;
  let peak = START_BALANCE;
  let maxDd = 0;
  let liqs = 0;
  const open = []; // { sym, exitTime, margin, usd }
  const lossCd = new Map();
  const closed = [];
  const byMonth = {};
  for (const m of months) byMonth[m] = 0;
  const byCoin = new Map();

  const settleUpTo = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTime <= ts) {
        const t = open[i];
        open.splice(i, 1);
        equity += t.usd;
        if (equity > peak) peak = equity;
        const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
        if (dd > maxDd) maxDd = dd;
        if (t.usd < 0) lossCd.set(t.sym, t.exitTime + W_CFG.lossCdMs);
        byMonth[t.month] = (byMonth[t.month] || 0) + t.usd;
        byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.usd);
        closed.push(t);
      }
    }
  };

  for (const e of events) {
    if (!filterFn(e)) continue;
    settleUpTo(e.ts);
    if (open.some((x) => x.sym === e.sym)) continue;
    if ((lossCd.get(e.sym) || 0) > e.ts) continue;
    if (open.length >= W_CFG.maxPos) continue;

    const usedMargin = open.reduce((s, x) => s + x.margin, 0);
    let margin = Math.max(W_CFG.minMargin, Math.min(W_CFG.maxMargin, equity * W_CFG.compPct));
    const riskMargin = (equity * W_CFG.riskCapPct) / (W_CFG.leverage * (SL_PCT / 100));
    margin = Math.max(W_CFG.minMargin, Math.min(margin, riskMargin));
    if (equity - usedMargin < margin || equity < W_CFG.minMargin) continue;

    const res = e[mode];
    const notional = margin * W_CFG.leverage;
    const usd = res.reason === 'LIQUIDATED' ? -margin : Math.max(-margin, (res.net / 100) * notional);
    if (res.reason === 'LIQUIDATED') liqs++;
    open.push({ sym: e.sym, month: e.month, exitTime: res.exitTime, margin, usd, reason: res.reason });
  }
  settleUpTo(Infinity);

  const w = closed.filter((t) => t.usd > 0), l = closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((s, t) => s + t.usd, 0), gl = Math.abs(l.reduce((s, t) => s + t.usd, 0));
  const roi = ((equity - START_BALANCE) / START_BALANCE) * 100;
  const topCoins = [...byCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const posMonths = Object.values(byMonth).filter((v) => v > 0).length;
  return {
    eq: equity, roi, trades: closed.length, wr: closed.length ? (w.length / closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0), maxDd, liqs, byMonth, posMonths, topCoins
  };
}

async function main() {
  const t0 = Date.now();
  const h2Months = ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'];
  const h1Months = ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'];

  console.log('\nCollecting all 15m >= +8% events (H2 2025 + H1 2026)...');
  const h2 = await collectEvents('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', h2Months);
  const h1 = await collectEvents('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', h1Months);
  console.log(`Loaded H2 2025: ${h2.length} events | H1 2026: ${h1.length} events (${((Date.now() - t0) / 1000).toFixed(1)}s).\n`);

  const printBlock = (title, evts, months) => {
    console.log(`=== ${title} ($1,000 Start | 3x Lev | Max 4 Pos | 5% Risk Cap | SL-5/TP+8/+18) ===`);
    for (const m of MODELS) {
      const r = replayPortfolio(evts, m.fn, 'real', months);
      const s = replayPortfolio(evts, m.fn, 'stress', months);
      const mo = months.map((k) => `${k.slice(5)}:${r.byMonth[k] >= 0 ? '+' : ''}$${Math.round(r.byMonth[k])}`).join(' ');
      console.log(`  ${m.label}`);
      console.log(`    REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t | WR ${r.wr.toFixed(1)}% | PF ${r.pf.toFixed(2)} | DD ${r.maxDd.toFixed(1)}% | +Mo ${r.posMonths}/6 | Liqs ${r.liqs}`);
      console.log(`    STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t | WR ${s.wr.toFixed(1)}% | PF ${s.pf.toFixed(2)} | DD ${s.maxDd.toFixed(1)}% | +Mo ${s.posMonths}/6`);
      console.log(`    Months: ${mo}`);
      if (['QSCORE_70', 'SQZ_RET45', 'RAW_10'].includes(m.id)) {
        console.log(`    Top5  : ${r.topCoins.map(([c, v]) => `${c}:${v >= 0 ? '+' : ''}$${v.toFixed(0)}`).join(', ')}`);
      }
    }
    console.log('');
  };

  printBlock('H1 2026 (BTC -31%)', h1, h1Months);
  printBlock('H2 2025 BLIND (BTC -18%)', h2, h2Months);
  printBlock('COMBINED FULL 12 MONTHS (BTC -44%)', [...h2, ...h1], [...h2Months, ...h1Months]);
}

main().catch((e) => { console.error(e); process.exit(1); });
