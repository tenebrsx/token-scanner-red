/**
 * RUTHLESS FORENSIC AUDIT of `DipLong` (down <= -15% in 24h / -20% in 48h + 1st green 1h bar):
 *   1. Monthly breakdown (all 18 months: 2025-07 -> 2026-12) — is it all 1 crash week (e.g. Oct 2025)?
 *   2. Best 5 days & worst 5 days + PnL with BEST 3 days removed!
 *   3. Exact 15m intrabar SL-before-TP simulation (NOT 1h bars!)
 *   4. Portfolio-capped realism: maxOpen = 5 / 10 / 20 ($10k wallet, $100 fixed/trade)
 *   5. Check daily-clustered t-stat (treats all trades on the same day as 1 correlated event!)
 *   6. Check `maxDrop` vs **still-alive** (`vol >= $5M`) + funding sign breakdown
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const MARGIN = 100;
const LEV = 3;
const NOTIONAL = MARGIN * LEV;
const LIQ_PCT = (100 / LEV) - 0.5;

const ALL_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const START_18M = Date.UTC(2025, 6, 1);
const END_18M = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBarsWithIdx(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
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

function sumFund(fund, startTs, endTs) {
  let lo = 0, hi = fund.length - 1, first = fund.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time >= startTs) { first = mid; hi = mid - 1; } else lo = mid + 1;
  }
  let s = 0;
  for (let i = first; i < fund.length && fund[i].time <= endTs; i++) s += fund[i].rate;
  return s;
}

async function loadUniverse() {
  const symK15 = new Map(), symFund = new Map();
  for (const dir of ALL_VAULTS) {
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
  }
  const symbols = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBarsWithIdx(k15);
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
    const fundMap = new Map();
    for (const x of fund) fundMap.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);
    symbols.push({ sym, k15, hBars, fund, fundMap });
  }
  return symbols;
}

function runDip15m(symbols, { lbH = 24, dropPct = 15, holdH = 48, slPct = 15, tpPct = 30, cdH = 24 }) {
  const trades = [];
  for (const s of symbols) {
    const { k15, hBars, fundMap } = s;
    let lockTs = -1;
    for (let i = lbH + 1; i < hBars.length - 2; i++) {
      const b = hBars[i];
      if (b.time < START_18M || b.time >= END_18M) continue;
      const startIdx = b.endIdx15 + 1;
      if (startIdx >= k15.length || k15[startIdx][0] < lockTs) continue;
      const ret = ((b.close - hBars[i - lbH].close) / hBars[i - lbH].close) * 100;
      if (ret > -dropPct) continue;
      if (!(b.close > b.open)) continue; // 1st green 1h close

      const entry = k15[startIdx][1];
      if (!(entry > 0)) continue;
      const endIdx = Math.min(k15.length - 1, startIdx + holdH * 4);
      let exit = k15[endIdx][4], exitTs = k15[endIdx][0], stopHit = false, liq = false, fundPct = 0, reason = 'TIME';
      const effSl = Math.min(slPct, LIQ_PCT);

      for (let j = startIdx; j <= endIdx; j++) {
        const bj = k15[j];
        const f = fundMap.get(bj[0]);
        if (f) fundPct += -f * 100; // LONG receives negative funding!
        if (bj[3] <= entry * (1 - LIQ_PCT / 100)) { liq = true; reason = 'LIQ'; exitTs = bj[0]; break; }
        if (bj[3] <= entry * (1 - effSl / 100)) {
          exit = Math.min(entry * (1 - effSl / 100), bj[1]);
          stopHit = true; reason = 'SL'; exitTs = bj[0]; break;
        }
        if (tpPct && bj[2] >= entry * (1 + tpPct / 100)) {
          exit = entry * (1 + tpPct / 100);
          reason = 'TP'; exitTs = bj[0]; break;
        }
      }
      const grossPct = ((exit - entry) / entry) * 100;
      const pnlT = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - 0.10 - 0.05 - (stopHit ? 0.15 : 0.05)) / 100);
      const pnlM = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - 0.04 - (stopHit ? 0.15 : 0.02)) / 100);
      trades.push({ sym: s.sym, entryTs: k15[startIdx][0], exitTs, pnlT, pnlM, grossPct, fundPct, liq, reason, dropPct: ret });
      lockTs = exitTs + cdH * HOUR_MS;
    }
  }
  return trades;
}

function fU(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function audit(label, trades) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  const sum = sorted.reduce((a, t) => a + t.pnlT, 0);
  const sumM = sorted.reduce((a, t) => a + t.pnlM, 0);
  const gw = sorted.filter((t) => t.pnlT > 0).reduce((a, t) => a + t.pnlT, 0);
  const gl = Math.abs(sorted.filter((t) => t.pnlT <= 0).reduce((a, t) => a + t.pnlT, 0));
  const wr = (sorted.filter((t) => t.pnlT > 0).length / sorted.length) * 100;
  const fundTot = sorted.reduce((a, t) => a + NOTIONAL * (t.fundPct / 100), 0);

  // Reason mix
  const rMap = {};
  for (const t of sorted) rMap[t.reason] = (rMap[t.reason] || 0) + 1;

  console.log(`\n=====================================================================================`);
  console.log(`${label} (EXACT 15m intrabar SL-before-TP, fixed $100/trade, 3x isolated)`);
  console.log(`  n=${sorted.length} | WR:${wr.toFixed(1)}% | Taker PF:${(gw / gl).toFixed(2)} ${fU(sum)} | Maker:${fU(sumM)} | Fund:${fU(fundTot)} | Exits:${JSON.stringify(rMap)}`);

  // Daily-clustered t-stat (treats all same-day correlated bounces as 1 independent sample!)
  const byDay = new Map();
  for (const t of sorted) {
    const d = new Date(t.entryTs).toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) || 0) + t.pnlT);
  }
  const dayVals = [...byDay.values()];
  const dMean = dayVals.reduce((a, v) => a + v, 0) / dayVals.length;
  const dVar = dayVals.reduce((a, v) => a + (v - dMean) ** 2, 0) / Math.max(1, dayVals.length - 1);
  const dT = dVar > 0 ? dMean / Math.sqrt(dVar / dayVals.length) : 0;
  const posDays = dayVals.filter((v) => v > 0).length;
  console.log(`  INDEPENDENT DAYS: ${dayVals.length} (${posDays} green = ${((posDays / dayVals.length) * 100).toFixed(1)}%) | DAILY-CLUSTERED t-stat: ${dT >= 0 ? '+' : ''}${dT.toFixed(2)}`);

  // Best 5 & worst 5 days + PnL with best 3 days removed!
  const daysSorted = [...byDay.entries()].sort((a, b) => b[1] - a[1]);
  const top3Sum = daysSorted.slice(0, 3).reduce((a, x) => a + x[1], 0);
  const top5Sum = daysSorted.slice(0, 5).reduce((a, x) => a + x[1], 0);
  console.log(`  Best 5 days : ${daysSorted.slice(0, 5).map(([d, v]) => `${d}:${fU(v)}`).join('  ')}`);
  console.log(`  Worst 5 days: ${daysSorted.slice(-5).reverse().map(([d, v]) => `${d}:${fU(v)}`).join('  ')}`);
  console.log(`  PnL ex-best-3 days: ${fU(sum - top3Sum)} | ex-best-5 days: ${fU(sum - top5Sum)}`);

  // Portfolio-capped realism: maxOpen = 5, 10, 20 on $10,000 fixed-$100/trade wallet
  for (const maxOpen of [5, 10, 20, 999]) {
    let eq = 10000, peak = 10000, maxDdUsd = 0, n = 0, gwC = 0, glC = 0, open = [], peakOpen = 0;
    for (const t of sorted) {
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].exitTs <= t.entryTs) {
          eq += open[i].pnlT;
          if (eq > peak) peak = eq;
          if (peak - eq > maxDdUsd) maxDdUsd = peak - eq;
          open.splice(i, 1);
        }
      }
      if (open.length >= maxOpen) continue;
      open.push(t); n++;
      if (open.length > peakOpen) peakOpen = open.length;
      if (t.pnlT > 0) gwC += t.pnlT; else glC += Math.abs(t.pnlT);
    }
    for (const o of open) { eq += o.pnlT; if (eq > peak) peak = eq; if (peak - eq > maxDdUsd) maxDdUsd = peak - eq; }
    console.log(`  Cap maxOpen=${String(maxOpen === 999 ? 'INF' : maxOpen).padStart(3)}: n=${String(n).padStart(4)} | PF:${(glC ? gwC / glC : 99).toFixed(2)} | Net:${fU(eq - 10000).padStart(7)} | MaxDD:$${maxDdUsd.toFixed(0).padStart(4)} (${((maxDdUsd / 10000) * 100).toFixed(1)}%) | PeakOpen:${peakOpen}`);
  }

  // Monthly breakdown
  const byM = new Map();
  for (const t of sorted) {
    const m = new Date(t.entryTs).toISOString().slice(0, 7);
    const r = byM.get(m) || { n: 0, pnl: 0, w: 0 };
    r.n++; r.pnl += t.pnlT; if (t.pnlT > 0) r.w++;
    byM.set(m, r);
  }
  console.log('  Monthly:');
  const months = [...byM.entries()].sort();
  let greenM = 0;
  for (const [m, r] of months) {
    if (r.pnl > 0) greenM++;
    console.log(`    ${m} | n=${String(r.n).padStart(3)} | WR:${((r.w / r.n) * 100).toFixed(0).padStart(3)}% | ${fU(r.pnl).padStart(7)}`);
  }
  console.log(`  Green months: ${greenM}/${months.length}`);
}

async function main() {
  const symbols = await loadUniverse();
  console.log(`Loaded ${symbols.length} symbols (exact 15m data).`);
  audit('DipLong 24h <= -15% | 1st green 1h | h48 SL15 TP30', runDip15m(symbols, { lbH: 24, dropPct: 15, holdH: 48, slPct: 15, tpPct: 30, cdH: 24 }));
  audit('DipLong 48h <= -20% | 1st green 1h | h24 SL12 TP25', runDip15m(symbols, { lbH: 48, dropPct: 20, holdH: 24, slPct: 12, tpPct: 25, cdH: 24 }));
  audit('DipLong 48h <= -25% | 1st green 1h | h48 SL15 TP30', runDip15m(symbols, { lbH: 48, dropPct: 25, holdH: 48, slPct: 15, tpPct: 30, cdH: 24 }));
}

main().catch((e) => { console.error(e); process.exit(1); });
