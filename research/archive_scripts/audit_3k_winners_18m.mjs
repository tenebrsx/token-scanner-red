/**
 * Deep-dive audit on the 2 winners from the 3k+ trade benchmark:
 *   A) Cross-Sectional Market-Neutral Mean Reversion (XS: Short top K / Long bot K)
 *      - Horizon curve: 12h / 24h / 48h / 72h
 *      - Factor lookback: 24h / 48h / 72h
 *      - Leg decomposition: SHORT leg vs LONG leg
 *      - Outlier check: median, p5/p95, winsorized PnL & t-stat (did 1 coin carry it?)
 *      - Dollar-neutral daily/monthly curve + Max DD + exact per-quarter split [H2'25 | H1'26 | Q3'26 | Q4'26]
 *      - Optional per-leg SL cap (+25% / +35%) to slash tail risk & boost t-stat!
 *   B) Broadened Breakdown-After-Pump SHORT with Breakdown Volume Filter (`vol >= 2x / 3x / 4x`)
 *      - + AltBreadth <= 65% + Smart TP/SL check (fixed $100/trade, NO compounding)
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
const START_2026 = Date.UTC(2026, 0, 1);
const START_Q3_26 = Date.UTC(2026, 6, 1);
const START_Q4_26 = Date.UTC(2026, 9, 1);
const END_18M = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBars(k15) {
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

function bsearch1h(hBars, ts) {
  let lo = 0, hi = hBars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = hBars[mid].time;
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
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

function getLatestFund(fund, ts) {
  let lo = 0, hi = fund.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans >= 0 ? fund[ans].rate : 0;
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
  const breadthMap = new Map();
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
    const fundMap = new Map();
    for (const x of fund) fundMap.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);
    symbols.push({ sym, k15, hBars, fund, fundMap });
    for (let i = 24; i < hBars.length; i++) {
      const b = hBars[i];
      if (b.time >= START_18M && b.time < END_18M) {
        let r = breadthMap.get(b.time);
        if (!r) { r = { g: 0, t: 0 }; breadthMap.set(b.time, r); }
        r.t++; if (b.close > hBars[i - 24].close) r.g++;
      }
    }
  }
  const altBreadthPct = new Map();
  for (const [ts, r] of breadthMap.entries()) altBreadthPct.set(ts, r.t ? (r.g / r.t) * 100 : 50);
  return { symbols, altBreadthPct };
}

function stats(arr, keyFn = (x) => x) {
  const vals = arr.map(keyFn);
  if (!vals.length) return { n: 0, sum: 0, pf: 0, wr: 0, t: 0, med: 0, mean: 0 };
  const sum = vals.reduce((a, v) => a + v, 0);
  const mean = sum / vals.length;
  const gw = vals.filter((v) => v > 0).reduce((a, v) => a + v, 0);
  const gl = Math.abs(vals.filter((v) => v <= 0).reduce((a, v) => a + v, 0));
  const wr = (vals.filter((v) => v > 0).length / vals.length) * 100;
  const var_ = vals.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, vals.length - 1);
  const t = var_ > 0 ? mean / Math.sqrt(var_ / vals.length) : 0;
  const s = [...vals].sort((a, b) => a - b);
  return { n: vals.length, sum, pf: gl > 0 ? gw / gl : 99, wr, t, med: s[Math.floor(s.length / 2)], mean, p5: s[Math.floor(s.length * 0.05)], p95: s[Math.floor(s.length * 0.95)] };
}

function runXS(env, { lbH = 24, holdH = 24, topK = 5, minTopGain = 8, slCapPct = null }) {
  const trades = [];
  const baskets = [];
  const stepMs = holdH * HOUR_MS;
  for (let ts = START_18M; ts < END_18M - stepMs; ts += stepMs) {
    const cands = [];
    for (const s of env.symbols) {
      const i = bsearch1h(s.hBars, ts);
      if (i < lbH || i + holdH >= s.hBars.length) continue;
      const ret = ((s.hBars[i].close - s.hBars[i - lbH].close) / s.hBars[i - lbH].close) * 100;
      cands.push({ s, i, ret });
    }
    if (cands.length < topK * 4) continue;
    cands.sort((a, b) => b.ret - a.ret);
    const shorts = cands.slice(0, topK).filter((c) => c.ret >= minTopGain);
    if (!shorts.length) continue;
    const longs = cands.slice(-shorts.length);

    let basketPnl = 0;
    const runLeg = (c, side) => {
      const isLong = side === 'LONG';
      const entry = c.s.hBars[c.i + 1].open;
      if (!(entry > 0)) return 0;
      let exit = c.s.hBars[c.i + holdH].close;
      let stopHit = false, liq = false;
      const effSl = slCapPct ? Math.min(slCapPct, LIQ_PCT) : LIQ_PCT;
      for (let k = c.i + 1; k <= c.i + holdH; k++) {
        const bk = c.s.hBars[k];
        if (isLong ? bk.low <= entry * (1 - effSl / 100) : bk.high >= entry * (1 + effSl / 100)) {
          exit = isLong ? Math.min(entry * (1 - effSl / 100), bk.open) : Math.max(entry * (1 + effSl / 100), bk.open);
          stopHit = true; liq = !slCapPct || effSl >= LIQ_PCT;
          break;
        }
      }
      const grossPct = isLong ? ((exit - entry) / entry) * 100 : ((entry - exit) / entry) * 100;
      const fSum = sumFund(c.s.fund, ts + HOUR_MS, ts + stepMs) * 100;
      const fundPct = isLong ? -fSum : fSum;
      const feeSlip = 0.10 + 0.05 + (stopHit ? 0.15 : 0.05); // taker
      const feeSlipM = 0.04 + 0.00 + (stopHit ? 0.15 : 0.02); // maker
      const pnlT = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - feeSlip) / 100);
      const pnlM = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - feeSlipM) / 100);
      trades.push({ sym: c.s.sym, side, entryTs: ts + HOUR_MS, pnlT, pnlM, grossPct, fundPct, liq, stopHit });
      basketPnl += pnlT;
    };
    for (const sh of shorts) runLeg(sh, 'SHORT');
    for (const lg of longs) runLeg(lg, 'LONG');
    baskets.push({ ts, pnl: basketPnl });
  }
  return { trades, baskets };
}

function fU(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function reportXS(label, res) {
  const sAll = stats(res.trades, (t) => t.pnlT);
  const sM = stats(res.trades, (t) => t.pnlM);
  const sB = stats(res.baskets, (b) => b.pnl);
  const sShort = stats(res.trades.filter((t) => t.side === 'SHORT'), (t) => t.pnlT);
  const sLong = stats(res.trades.filter((t) => t.side === 'LONG'), (t) => t.pnlT);
  const liqs = res.trades.filter((t) => t.liq).length;
  // Winsorize at p2/p98 to check outlier dependence
  const sorted = [...res.trades.map((t) => t.pnlT)].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  const wSum = sorted.reduce((a, v) => a + Math.max(lo, Math.min(hi, v)), 0);
  // Per-quarter taker net
  const q = (s, e) => res.trades.filter((t) => t.entryTs >= s && t.entryTs < e).reduce((a, t) => a + t.pnlT, 0);
  console.log(
    `${label.padEnd(28)} | n=${String(sAll.n).padStart(4)} | WR:${sAll.wr.toFixed(1)}% PF:${sAll.pf.toFixed(2)} ${fU(sAll.sum).padStart(7)} (t=${sAll.t >= 0 ? '+' : ''}${sAll.t.toFixed(1)}, med:${fU(sAll.med)}) | M:${sM.pf.toFixed(2)} ${fU(sM.sum).padStart(7)} | Bskt t=${sB.t >= 0 ? '+' : ''}${sB.t.toFixed(1)} | Winz:${fU(wSum).padStart(7)} | S:${fU(sShort.sum).padStart(7)} L:${fU(sLong.sum).padStart(7)} | Liq:${liqs} | [${fU(q(START_18M, START_2026))} ${fU(q(START_2026, START_Q3_26))} ${fU(q(START_Q3_26, START_Q4_26))} ${fU(q(START_Q4_26, END_18M))}]`
  );
}

function runBreakdownVol(env, { minChg24 = 10, dropPct = 4.0, maxSlPct = 10, tp1Pct = 7, tp2Pct = 16, maxHoldH = 24, cdH = 6, maxBreadth = 100, minVolMult = 2.0, minFundPct = -99 }) {
  const trades = [];
  const cdMs = cdH * HOUR_MS;
  for (const s of env.symbols) {
    const { k15, fund, fundMap } = s;
    let armedPeak = 0, armedAtIdx = -1, lockUntil = -1;
    for (let i = 96; i < k15.length - 2; i++) {
      const b = k15[i];
      if (b[0] < START_18M || b[0] >= END_18M) continue;
      if (b[0] < lockUntil) continue;
      let hi24 = -Infinity;
      for (let k = i - 95; k <= i; k++) if (k15[k][2] > hi24) hi24 = k15[k][2];
      const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
      if (armedAtIdx < 0) {
        if (chg24 >= minChg24 && ((hi24 - b[4]) / hi24) * 100 >= dropPct) { armedPeak = hi24; armedAtIdx = i; }
        continue;
      }
      if (b[2] > armedPeak) { armedPeak = b[2]; armedAtIdx = i; continue; }
      if (i > armedAtIdx + 3) { armedAtIdx = -1; continue; }
      if (i >= armedAtIdx + 1 && ((armedPeak - b[4]) / armedPeak) * 100 >= dropPct) {
        const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
        const br = env.altBreadthPct.get(hh) ?? 50;
        const fPct = getLatestFund(fund, b[0]) * 100;
        let vSum = 0; for (let k = i - 96; k < i; k++) vSum += k15[k][5] || 0;
        const volMult = vSum > 0 ? (b[5] || 0) / (vSum / 96) : 0;
        if (br <= maxBreadth && fPct >= minFundPct && volMult >= minVolMult) {
          const entry = k15[i + 1][1];
          const slPrice = Math.min(armedPeak * 1.005, entry * (1 + maxSlPct / 100));
          const tp1 = entry * (1 - tp1Pct / 100), tp2 = entry * (1 - tp2Pct / 100);
          const end = Math.min(k15.length - 1, i + 1 + maxHoldH * 4);
          let rem = 1.0, tp1Done = false, curSl = slPrice, gross = 0, fundP = 0, stopFrac = 0, liq = false, exitTs = k15[end][0];
          for (let j = i + 1; j <= end; j++) {
            const bj = k15[j];
            const f = fundMap.get(bj[0]); if (f && rem > 0) fundP += f * 100 * rem;
            if (bj[2] >= entry * (1 + LIQ_PCT / 100)) { liq = true; exitTs = bj[0]; break; }
            if (bj[2] >= curSl) { gross += ((entry - Math.max(curSl, bj[1])) / entry) * 100 * rem; stopFrac += rem; rem = 0; exitTs = bj[0]; break; }
            if (bj[3] <= tp2) { gross += ((entry - tp2) / entry) * 100 * rem; rem = 0; exitTs = bj[0]; break; }
            if (!tp1Done && bj[3] <= tp1) { gross += ((entry - tp1) / entry) * 100 * 0.5; rem -= 0.5; tp1Done = true; curSl = entry; }
          }
          if (!liq && rem > 0) gross += ((entry - k15[end][4]) / entry) * 100 * rem;
          const pnlT = liq ? -MARGIN : NOTIONAL * ((gross + fundP - 0.10 - 0.05 - stopFrac * 0.15 - (1 - stopFrac) * 0.05) / 100);
          const pnlM = liq ? -MARGIN : NOTIONAL * ((gross + fundP - 0.04 - 0.00 - stopFrac * 0.15 - (1 - stopFrac) * 0.02) / 100);
          trades.push({ entryTs: k15[i + 1][0], pnlT, pnlM, gross, fundP, liq });
          lockUntil = exitTs + cdMs;
        }
        armedAtIdx = -1;
      }
    }
  }
  return trades;
}

async function main() {
  const t0 = Date.now();
  const env = await loadUniverse();
  console.log(`Loaded ${env.symbols.length} symbols in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  console.log('=== A. CROSS-SECTIONAL MARKET-NEUTRAL AUDIT (Fixed $100/leg, 3x isolated, NO compounding) ===');
  console.log('Quarters: [H2\'25 | H1\'26 | Q3\'26 | Q4\'26]\n');
  for (const [lbH, holdH, topK, minG, sl] of [
    [24, 12, 5, 8, null],
    [24, 24, 5, 8, null],
    [24, 24, 5, 8, 25],
    [24, 24, 5, 8, 15],
    [24, 24, 10, 5, null],
    [24, 48, 5, 8, null],
    [24, 48, 5, 8, 25],
    [48, 24, 5, 10, null],
    [48, 48, 5, 10, null],
    [72, 48, 5, 12, null],
    [72, 72, 5, 12, null],
  ]) {
    reportXS(`XS lb${lbH}h h${holdH}h K${topK} g${minG}${sl ? ` SL${sl}` : ''}`, runXS(env, { lbH, holdH, topK, minTopGain: minG, slCapPct: sl }));
  }

  console.log('\n=== B. BREAKDOWN-AFTER-PUMP + VOLUME MULTIPLIER SWEEP (Fixed $100/trade, 3x isolated) ===');
  for (const [label, opts] of [
    ['BrkDn +10/-4  v>=2.0x',          { minChg24: 10, dropPct: 4.0, minVolMult: 2.0 }],
    ['BrkDn +10/-4  v>=2.5x',          { minChg24: 10, dropPct: 4.0, minVolMult: 2.5 }],
    ['BrkDn +10/-4  v>=3.0x',          { minChg24: 10, dropPct: 4.0, minVolMult: 3.0 }],
    ['BrkDn +10/-4  v>=4.0x',          { minChg24: 10, dropPct: 4.0, minVolMult: 4.0 }],
    ['BrkDn +10/-4  v>=2.5x Br<=65%',  { minChg24: 10, dropPct: 4.0, minVolMult: 2.5, maxBreadth: 65 }],
    ['BrkDn +10/-4  v>=3.0x Br<=65%',  { minChg24: 10, dropPct: 4.0, minVolMult: 3.0, maxBreadth: 65 }],
    ['BrkDn +8/-3.5 v>=2.5x',          { minChg24: 8,  dropPct: 3.5, minVolMult: 2.5 }],
    ['BrkDn +8/-3.5 v>=3.0x',          { minChg24: 8,  dropPct: 3.5, minVolMult: 3.0 }],
    ['BrkDn +8/-3.5 v>=3.0x Br<=65%',  { minChg24: 8,  dropPct: 3.5, minVolMult: 3.0, maxBreadth: 65 }],
    ['BrkDn +10/-4  v>=2.5x f>=-0.05', { minChg24: 10, dropPct: 4.0, minVolMult: 2.5, minFundPct: -0.05 }],
    ['BrkDn +10/-4  v>=3.0x f>=-0.05', { minChg24: 10, dropPct: 4.0, minVolMult: 3.0, minFundPct: -0.05 }],
  ]) {
    const tr = runBreakdownVol(env, opts);
    const sT = stats(tr, (t) => t.pnlT);
    const sM = stats(tr, (t) => t.pnlM);
    const q = (s, e) => tr.filter((t) => t.entryTs >= s && t.entryTs < e).reduce((a, t) => a + t.pnlT, 0);
    const gAvg = tr.length ? tr.reduce((a, t) => a + t.gross + t.fundP, 0) / tr.length : 0;
    const liqs = tr.filter((t) => t.liq).length;
    console.log(
      `${label.padEnd(32)} | n=${String(sT.n).padStart(4)} | WR:${sT.wr.toFixed(1)}% G:${gAvg >= 0 ? '+' : ''}${gAvg.toFixed(2)}% | T:${sT.pf.toFixed(2)} ${fU(sT.sum).padStart(6)} (t=${sT.t >= 0 ? '+' : ''}${sT.t.toFixed(1)}) | M:${sM.pf.toFixed(2)} ${fU(sM.sum).padStart(6)} | Liq:${liqs} | [${fU(q(START_18M, START_2026))} ${fU(q(START_2026, START_Q3_26))} ${fU(q(START_Q3_26, START_Q4_26))} ${fU(q(START_Q4_26, END_18M))}]`
    );
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
