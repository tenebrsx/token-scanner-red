/**
 * FULL-YEAR BACKTEST: Pure Krutons Mean Reversion Short (`overboughtMR >= 80` -> `overboughtMR < 25`)
 *
 * Exact user spec:
 *   - Entry SHORT : closed 1h bar crosses `overboughtMR >= 80` (1 open position per symbol at a time)
 *   - Exit SHORT  : closed 1h bar drops `overboughtMR < 25`
 *   - NO TP, NO SL (uncapped) — pure Krutons mean reversion points
 *   - Sizing      : $100 fixed margin per trade on a $10,000 starter wallet
 *   - Leverage    : 3x ($300 notional/trade) AND 5x ($500 notional/trade)
 *   - Full year   : 2026-01-01 -> 2026-12-26 (seamlessly stitched across H1'26 + Q3'26 + Q4'26!)
 *                   + bonus H2 2025 (2025-07-01 -> 2025-12-31) consistency check!
 *
 * Models BOTH:
 *   - Real isolated margin liquidation (0.5% maint margin: +32.83% @ 3x, +19.50% @ 5x)
 *   - Pure uncapped paper (no liquidation) so we see exact liq impact
 *   - Exact historical 8h funding credit/debit (SHORT receives +, pays -)
 *   - REAL friction: 0.10% RT fee + 0.05% entry / 0.05% exit slip
 *   - Plus dynamic top-20 active movers universe filter check vs full-universe!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const START_EQUITY = 10_000;
const MARGIN_PER_TRADE = 100;
const FEE_RT_PCT = 0.10;
const SLIP_PCT = 0.05;
const MAINT_PCT = 0.5;

const YEAR_2026_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const H2_2025_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2'
];

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; qv += b[6] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
  return out;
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

function sumFundingBetween(arr, startTs, endTs) {
  // Returns cumulative funding rate fraction for a SHORT (positive rate = credit, negative = debit)
  let sum = 0;
  let lo = 0, hi = arr.length - 1, first = arr.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time >= startTs) { first = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  for (let i = first; i < arr.length && arr[i].time <= endTs; i++) {
    sum += arr[i].rate;
  }
  return sum;
}

async function loadStitchedUniverse(vaultDirs) {
  const symK15 = new Map();
  const symFund = new Map();
  const symRosterTs = new Map();

  for (const dir of vaultDirs) {
    let kFiles = [];
    try { kFiles = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of kFiles) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      if (sym === 'BTCUSDT') continue;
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

    // Load rosterByTime if present (for scanner-universe parity mode)
    const files = await fs.readdir(dir);
    const rf = files.find((x) => x.startsWith('roster') && x.endsWith('.json'));
    if (rf) {
      try {
        const r = JSON.parse(await fs.readFile(path.join(dir, rf), 'utf8'));
        for (const [tsStr, list] of Object.entries(r.rosterByTime || {})) {
          const hh = Math.floor(Number(tsStr) / HOUR_MS) * HOUR_MS;
          if (!symRosterTs.has(hh)) symRosterTs.set(hh, new Set());
          const s = symRosterTs.get(hh);
          for (const sy of list) s.add(sy);
        }
      } catch {}
    }
  }

  const out = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 60) continue;
    const fund = symFund.has(sym)
      ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time)
      : [];
    out.push({ sym, hBars, fund });
  }
  return { symbols: out, rosterByHour: symRosterTs };
}

function generateTrades(universe, { startMs, endMs, entryThr = 80, exitThr = 25, leverage = 3, useLiq = true, rosterOnly = false }) {
  const trades = [];
  const liqMovePct = (100 / leverage) - MAINT_PCT; // +32.83% @ 3x, +19.50% @ 5x
  const notional = MARGIN_PER_TRADE * leverage;

  for (const { sym, hBars, fund } of universe.symbols) {
    // Precompute Krutons metrics on each closed 1h bar (needs >= 25 bars; feed trailing 210h)
    const len = hBars.length;
    const obArr = new Float64Array(len);
    const volArr = new Float64Array(len);
    const momArr = new Float64Array(len);
    const rsiArr = new Float64Array(len);
    const zArr = new Float64Array(len);
    const readyArr = new Uint8Array(len);

    for (let i = 26; i < len; i++) {
      const start = Math.max(0, i - 210);
      const kr = computeKrutonsMetrics(hBars.slice(start, i + 1), { isHourly: true });
      if (!kr.ready) continue;
      readyArr[i] = 1;
      obArr[i] = kr.overboughtMR;
      volArr[i] = kr.volScore;
      momArr[i] = kr.momScore;
      rsiArr[i] = kr.rsi1h;
      zArr[i] = kr.zScore1h;
    }

    let inPos = false;
    let pos = null;

    for (let i = 27; i < len - 1; i++) {
      const b = hBars[i];
      const nextB = hBars[i + 1];

      if (inPos) {
        // Track MAE / MFE on bar i+1 (the live bar after previous closed decision)
        // First check if bar `b` liquidated the position!
        const advHighPct = ((b.high - pos.entryPrice) / pos.entryPrice) * 100;
        const favLowPct = ((pos.entryPrice - b.low) / pos.entryPrice) * 100;
        if (advHighPct > pos.maePct) pos.maePct = advHighPct;
        if (favLowPct > pos.mfePct) pos.mfePct = favLowPct;

        if (useLiq && advHighPct >= liqMovePct) {
          const fundFrac = sumFundingBetween(fund, pos.entryTs, b.time + HOUR_MS);
          const fundUsd = notional * fundFrac;
          const feeUsd = notional * (FEE_RT_PCT / 2 / 100); // entry fee only; liq loses remaining margin
          trades.push({
            sym, entryTs: pos.entryTs, exitTs: b.time,
            holdH: (b.time - pos.entryTs) / HOUR_MS,
            entryPrice: pos.entryPrice, exitPrice: pos.entryPrice * (1 + liqMovePct / 100),
            exitReason: 'LIQ',
            entryOb: pos.entryOb, exitOb: obArr[i],
            entryVol: pos.entryVol, entryMom: pos.entryMom, entryFundPct: pos.entryFundPct,
            entryChg24: pos.entryChg24,
            maePct: pos.maePct, mfePct: pos.mfePct,
            priceUsd: -MARGIN_PER_TRADE,
            fundUsd,
            feeUsd,
            pnlUsd: -MARGIN_PER_TRADE, // isolated liquidation caps loss at $100 margin (conservative)
            netPct: -100 / leverage,
            stillOpen: false
          });
          inPos = false; pos = null;
          continue;
        }

        // Check pure Krutons exit on closed bar `i`: overboughtMR < exitThr
        if (readyArr[i] && obArr[i] < exitThr) {
          const exitPrice = nextB.open * (1 + SLIP_PCT / 100);
          const grossPricePct = ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;
          const priceUsd = notional * (grossPricePct / 100);
          const fundFrac = sumFundingBetween(fund, pos.entryTs, nextB.time);
          const fundUsd = notional * fundFrac;
          const feeUsd = notional * (FEE_RT_PCT / 100);
          const pnlUsd = priceUsd + fundUsd - feeUsd;
          trades.push({
            sym, entryTs: pos.entryTs, exitTs: nextB.time,
            holdH: (nextB.time - pos.entryTs) / HOUR_MS,
            entryPrice: pos.entryPrice, exitPrice,
            exitReason: `MR<${exitThr}`,
            entryOb: pos.entryOb, exitOb: obArr[i],
            entryVol: pos.entryVol, entryMom: pos.entryMom, entryFundPct: pos.entryFundPct,
            entryChg24: pos.entryChg24,
            maePct: pos.maePct, mfePct: pos.mfePct,
            priceUsd, fundUsd, feeUsd, pnlUsd,
            netPct: (pnlUsd / notional) * 100,
            stillOpen: false
          });
          inPos = false; pos = null;
        }
        continue;
      }

      // Entry check: closed bar `i` inside [startMs, endMs], crosses >= entryThr
      if (b.time < startMs || b.time >= endMs) continue;
      if (!readyArr[i] || !readyArr[i - 1]) continue;
      if (rosterOnly && !universe.rosterByHour.get(b.time)?.has(sym)) continue;
      if (obArr[i] >= entryThr && obArr[i - 1] < entryThr) {
        const entryPrice = nextB.open * (1 - SLIP_PCT / 100);
        const ref24 = i >= 24 ? hBars[i - 24].close : hBars[0].close;
        const entryChg24 = ref24 > 0 ? ((b.close - ref24) / ref24) * 100 : 0;
        const entryFundPct = getLatestFunding(fund, b.time) * 100;
        inPos = true;
        pos = {
          entryTs: nextB.time,
          entryPrice,
          entryOb: obArr[i],
          entryVol: volArr[i],
          entryMom: momArr[i],
          entryFundPct,
          entryChg24,
          maePct: 0,
          mfePct: 0
        };
      }
    }

    // Close any trade still open at end of period at mark-to-market (clearly tagged OPEN_EOP)
    if (inPos && pos) {
      const lastB = hBars.at(-1);
      const exitPrice = lastB.close * (1 + SLIP_PCT / 100);
      const grossPricePct = ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;
      const priceUsd = notional * (grossPricePct / 100);
      const fundFrac = sumFundingBetween(fund, pos.entryTs, lastB.time);
      const fundUsd = notional * fundFrac;
      const feeUsd = notional * (FEE_RT_PCT / 100);
      const pnlUsd = priceUsd + fundUsd - feeUsd;
      trades.push({
        sym, entryTs: pos.entryTs, exitTs: lastB.time,
        holdH: (lastB.time - pos.entryTs) / HOUR_MS,
        entryPrice: pos.entryPrice, exitPrice,
        exitReason: 'OPEN_EOP',
        entryOb: pos.entryOb, exitOb: obArr[len - 1],
        entryVol: pos.entryVol, entryMom: pos.entryMom, entryFundPct: pos.entryFundPct,
        entryChg24: pos.entryChg24,
        maePct: pos.maePct, mfePct: pos.mfePct,
        priceUsd, fundUsd, feeUsd, pnlUsd,
        netPct: (pnlUsd / notional) * 100,
        stillOpen: true
      });
    }
  }
  return trades;
}

function simulatePortfolio(trades) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = START_EQUITY, peak = START_EQUITY, maxDdPct = 0, maxDdUsd = 0;
  let skippedNoFunds = 0, peakOpen = 0;
  const open = [], taken = [];

  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnlUsd;
        if (eq > peak) peak = eq;
        const ddU = peak - eq;
        if (ddU > maxDdUsd) maxDdUsd = ddU;
        if (peak > 0 && (ddU / peak) * 100 > maxDdPct) maxDdPct = (ddU / peak) * 100;
        open.splice(i, 1);
      }
    }
    const lockedMargin = open.length * MARGIN_PER_TRADE;
    const avail = eq - lockedMargin;
    if (avail < MARGIN_PER_TRADE) { skippedNoFunds++; continue; }
    open.push(t);
    taken.push(t);
    if (open.length > peakOpen) peakOpen = open.length;
  }
  for (const o of open) {
    eq += o.pnlUsd;
    if (eq > peak) peak = eq;
    const ddU = peak - eq;
    if (ddU > maxDdUsd) maxDdUsd = ddU;
    if (peak > 0 && (ddU / peak) * 100 > maxDdPct) maxDdPct = (ddU / peak) * 100;
  }

  const wins = taken.filter((t) => t.pnlUsd > 0);
  const losses = taken.filter((t) => t.pnlUsd <= 0);
  const liqs = taken.filter((t) => t.exitReason === 'LIQ');
  const openEop = taken.filter((t) => t.exitReason === 'OPEN_EOP');
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const totalPrice = taken.reduce((s, t) => s + t.priceUsd, 0);
  const totalFund = taken.reduce((s, t) => s + t.fundUsd, 0);
  const totalFee = taken.reduce((s, t) => s + t.feeUsd, 0);
  const holds = taken.map((t) => t.holdH).sort((a, b) => a - b);
  const pct = (p) => holds.length ? holds[Math.min(holds.length - 1, Math.floor(p * holds.length))] : 0;

  return {
    startEq: START_EQUITY, endEq: eq, netUsd: eq - START_EQUITY,
    roiPct: ((eq - START_EQUITY) / START_EQUITY) * 100,
    maxDdPct, maxDdUsd, peakOpen, skippedNoFunds,
    n: taken.length, wins: wins.length, losses: losses.length,
    liqs: liqs.length, liqUsd: liqs.reduce((s, t) => s + t.pnlUsd, 0),
    openEop: openEop.length,
    wr: taken.length ? (wins.length / taken.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    avgWin: wins.length ? gw / wins.length : 0,
    avgLoss: losses.length ? -gl / losses.length : 0,
    totalPrice, totalFund, totalFee,
    medHoldH: pct(0.5), p90HoldH: pct(0.9), maxHoldH: holds.at(-1) || 0,
    taken
  };
}

function fmtUsd(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(2)}`; }

function printReport(title, r) {
  console.log(`\n=== ${title} ===`);
  console.log(`  Start Equity   : $${r.startEq.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  console.log(`  End Equity     : $${r.endEq.toFixed(2)} (${fmtUsd(r.netUsd)}, ${r.roiPct >= 0 ? '+' : ''}${r.roiPct.toFixed(2)}%)`);
  console.log(`  Max Drawdown   : ${r.maxDdPct.toFixed(1)}% ($${r.maxDdUsd.toFixed(2)}) | Peak Open: ${r.peakOpen} ($${r.peakOpen * 100} margin) | Skipped (no funds): ${r.skippedNoFunds}`);
  console.log(`  Trades         : ${r.n} (${r.wins}W / ${r.losses}L) | WR: ${r.wr.toFixed(1)}% | PF: ${r.pf.toFixed(2)} | Open@EOP: ${r.openEop}`);
  console.log(`  Liquidations   : ${r.liqs} (${fmtUsd(r.liqUsd)})`);
  console.log(`  Avg Win / Loss : ${fmtUsd(r.avgWin)} / ${fmtUsd(r.avgLoss)}`);
  console.log(`  Hold Time      : median ${r.medHoldH.toFixed(0)}h (${(r.medHoldH/24).toFixed(1)}d) | p90 ${r.p90HoldH.toFixed(0)}h (${(r.p90HoldH/24).toFixed(1)}d) | max ${r.maxHoldH.toFixed(0)}h (${(r.maxHoldH/24).toFixed(1)}d)`);
  console.log(`  PnL Breakdown  : Price ${fmtUsd(r.totalPrice)} | Funding ${fmtUsd(r.totalFund)} | Fees -$${r.totalFee.toFixed(2)} | (note: LIQ losses capped at -$100 isolated margin)`);
}

function sliceTable(title, trades, fn) {
  const buckets = new Map();
  for (const t of trades) {
    const k = fn(t);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(t);
  }
  console.log(`\n  --- ${title} ---`);
  for (const [k, arr] of buckets.entries()) {
    const net = arr.reduce((s, t) => s + t.pnlUsd, 0);
    const wins = arr.filter((t) => t.pnlUsd > 0).length;
    const liqs = arr.filter((t) => t.exitReason === 'LIQ').length;
    const gw = arr.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
    const gl = Math.abs(arr.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
    const pf = gl > 0 ? (gw / gl).toFixed(2) : (gw > 0 ? '∞' : '0.00');
    console.log(`    ${k.padEnd(18)} | n=${String(arr.length).padStart(4)} | WR:${((wins/arr.length)*100).toFixed(1).padStart(5)}% | PF:${String(pf).padStart(5)} | Liq:${String(liqs).padStart(3)} | Net:${fmtUsd(net).padStart(10)} | Avg:${fmtUsd(net/arr.length).padStart(8)}`);
  }
}

async function main() {
  const t0 = Date.now();
  console.log('Loading full-year 2026 stitched 1h + exact 8h funding universe...');
  const u26 = await loadStitchedUniverse(YEAR_2026_VAULTS);
  const start26 = Date.UTC(2026, 0, 1);
  const end26 = Date.UTC(2026, 11, 26, 18, 0, 0);
  console.log(`Loaded ${u26.symbols.length} symbols for 2026 (${((Date.now()-t0)/1000).toFixed(1)}s).`);

  // 1) Core Full-Year 2026 runs: 3x vs 5x (with isolated liq AND pure uncapped no-liq paper)
  const t3_liq   = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 3, useLiq: true });
  const t5_liq   = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 5, useLiq: true });
  const t3_noliq = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 3, useLiq: false });
  const t5_noliq = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 5, useLiq: false });

  const r3  = simulatePortfolio(t3_liq);
  const r5  = simulatePortfolio(t5_liq);
  const r3n = simulatePortfolio(t3_noliq);
  const r5n = simulatePortfolio(t5_noliq);

  printReport('FULL YEAR 2026 — 3x ISOLATED ($100/trade, $10k start, NO TP/SL)', r3);
  printReport('FULL YEAR 2026 — 5x ISOLATED ($100/trade, $10k start, NO TP/SL)', r5);
  printReport('FULL YEAR 2026 — 3x NO-LIQ PAPER (pure uncapped reference)', r3n);
  printReport('FULL YEAR 2026 — 5x NO-LIQ PAPER (pure uncapped reference)', r5n);

  // Also test Scanner Top-Movers Roster Only (same universe the live scanner actually sees!)
  const t3_ros = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 3, useLiq: true, rosterOnly: true });
  const t5_ros = generateTrades(u26, { startMs: start26, endMs: end26, leverage: 5, useLiq: true, rosterOnly: true });
  printReport('FULL YEAR 2026 — 3x ISOLATED (SCANNER ACTIVE-MOVERS ROSTER ONLY)', simulatePortfolio(t3_ros));
  printReport('FULL YEAR 2026 — 5x ISOLATED (SCANNER ACTIVE-MOVERS ROSTER ONLY)', simulatePortfolio(t5_ros));

  // Monthly breakdown (3x & 5x isolated side-by-side)
  console.log('\n=== MONTHLY BREAKDOWN — FULL YEAR 2026 (by Entry Month, Isolated) ===');
  const months = [...new Set(r3.taken.map((t) => new Date(t.entryTs).toISOString().slice(0, 7)))].sort();
  for (const m of months) {
    const a = r3.taken.filter((t) => new Date(t.entryTs).toISOString().slice(0, 7) === m);
    const b = r5.taken.filter((t) => new Date(t.entryTs).toISOString().slice(0, 7) === m);
    const sa = a.reduce((s, t) => s + t.pnlUsd, 0), la = a.filter((t) => t.exitReason === 'LIQ').length;
    const sb = b.reduce((s, t) => s + t.pnlUsd, 0), lb = b.filter((t) => t.exitReason === 'LIQ').length;
    console.log(`  ${m} | 3x: ${String(a.length).padStart(3)}tr ${String(la).padStart(2)}liq ${fmtUsd(sa).padStart(10)} | 5x: ${String(b.length).padStart(3)}tr ${String(lb).padStart(2)}liq ${fmtUsd(sb).padStart(10)}`);
  }

  // What worked vs what didn't (on 3x isolated — the cleaner core run!)
  console.log('\n=== WHAT WORKED VS WHAT DID NOT (Full Year 2026 · 3x Isolated) ===');
  sliceTable('By Entry Funding Rate', r3.taken, (t) =>
    t.entryFundPct > 0 ? '> 0% (pos)' : t.entryFundPct > -0.05 ? '-0.05%..0%' : t.entryFundPct > -0.15 ? '-0.15%..-0.05%' : '<= -0.15% (crowded)'
  );
  sliceTable('By Entry volScore', r3.taken, (t) =>
    t.entryVol < 50 ? '< 50' : t.entryVol < 70 ? '50..70' : t.entryVol < 85 ? '70..85' : '>= 85'
  );
  sliceTable('By Entry momScore', r3.taken, (t) =>
    t.entryMom < 70 ? '< 70' : t.entryMom < 85 ? '70..85' : t.entryMom < 95 ? '85..95' : '>= 95'
  );
  sliceTable('By Entry 24h Gain', r3.taken, (t) =>
    t.entryChg24 < 5 ? '< +5%' : t.entryChg24 < 12 ? '+5%..+12%' : t.entryChg24 < 25 ? '+12%..+25%' : '>= +25%'
  );
  sliceTable('By Hold Duration', r3.taken, (t) =>
    t.holdH < 12 ? '< 12h' : t.holdH < 24 ? '12h..24h' : t.holdH < 72 ? '1d..3d' : t.holdH < 168 ? '3d..7d' : '>= 7d'
  );
  sliceTable('By Entry MR Score', r3.taken, (t) =>
    t.entryOb < 85 ? '80..85' : t.entryOb < 95 ? '85..95' : '95..100'
  );

  // Top 5 best & worst trades (3x)
  const byPnl = [...r3.taken].sort((a, b) => b.pnlUsd - a.pnlUsd);
  console.log('\n  --- Top 5 Best Trades (3x) ---');
  for (const t of byPnl.slice(0, 5)) {
    console.log(`    ${t.sym.padEnd(14)} ${new Date(t.entryTs).toISOString().slice(0,10)} (${t.holdH.toFixed(0)}h) | OB:${t.entryOb.toFixed(0)} f:${t.entryFundPct.toFixed(3)}% | Price:${fmtUsd(t.priceUsd)} Fund:${fmtUsd(t.fundUsd)} | Net:${fmtUsd(t.pnlUsd)} (${t.exitReason})`);
  }
  console.log('\n  --- Top 5 Worst Non-Liq / Liq Trades (3x) ---');
  for (const t of byPnl.slice(-5).reverse()) {
    console.log(`    ${t.sym.padEnd(14)} ${new Date(t.entryTs).toISOString().slice(0,10)} (${t.holdH.toFixed(0)}h) | OB:${t.entryOb.toFixed(0)} f:${t.entryFundPct.toFixed(3)}% | MAE:+${t.maePct.toFixed(1)}% | Fund:${fmtUsd(t.fundUsd)} | Net:${fmtUsd(t.pnlUsd)} (${t.exitReason})`);
  }

  // Exit threshold sensitivity (3x isolated)
  console.log('\n=== EXIT THRESHOLD SENSITIVITY (Full Year 2026 · 3x Isolated, $100/trade) ===');
  for (const ex of [20, 25, 35, 45, 55]) {
    const tr = generateTrades(u26, { startMs: start26, endMs: end26, entryThr: 80, exitThr: ex, leverage: 3, useLiq: true });
    const rr = simulatePortfolio(tr);
    console.log(`  MR >= 80 -> < ${ex} | n=${String(rr.n).padStart(4)} | WR:${rr.wr.toFixed(1)}% PF:${rr.pf.toFixed(2)} | Liq:${String(rr.liqs).padStart(3)} | End:$${rr.endEq.toFixed(0).padStart(6)} (${fmtUsd(rr.netUsd).padStart(10)}, ${rr.roiPct>=0?'+':''}${rr.roiPct.toFixed(1)}%) | DD:${rr.maxDdPct.toFixed(1)}% | MedHold:${rr.medHoldH.toFixed(0)}h | Fund:${fmtUsd(rr.totalFund)}`);
  }

  // Bonus H2 2025 consistency check
  console.log('\n=== BONUS CHECK: H2 2025 (Jul–Dec 2025) ===');
  const u25 = await loadStitchedUniverse(H2_2025_VAULTS);
  const start25 = Date.UTC(2025, 6, 1), end25 = Date.UTC(2025, 11, 31, 18, 0, 0);
  const r25_3 = simulatePortfolio(generateTrades(u25, { startMs: start25, endMs: end25, leverage: 3, useLiq: true }));
  const r25_5 = simulatePortfolio(generateTrades(u25, { startMs: start25, endMs: end25, leverage: 5, useLiq: true }));
  console.log(`  H2 2025 3x | n=${r25_3.n} | WR:${r25_3.wr.toFixed(1)}% PF:${r25_3.pf.toFixed(2)} | Liq:${r25_3.liqs} | End:$${r25_3.endEq.toFixed(0)} (${fmtUsd(r25_3.netUsd)}, ${r25_3.roiPct>=0?'+':''}${r25_3.roiPct.toFixed(1)}%) | DD:${r25_3.maxDdPct.toFixed(1)}%`);
  console.log(`  H2 2025 5x | n=${r25_5.n} | WR:${r25_5.wr.toFixed(1)}% PF:${r25_5.pf.toFixed(2)} | Liq:${r25_5.liqs} | End:$${r25_5.endEq.toFixed(0)} (${fmtUsd(r25_5.netUsd)}, ${r25_5.roiPct>=0?'+':''}${r25_5.roiPct.toFixed(1)}%) | DD:${r25_5.maxDdPct.toFixed(1)}%`);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
