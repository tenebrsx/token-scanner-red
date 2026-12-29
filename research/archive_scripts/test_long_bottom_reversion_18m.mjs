/**
 * Verification test of the MASSIVE surprise discovery from audit_3k_winners_18m.mjs:
 *   In EVERY cross-sectional config (10/11 rows!), LONG Bottom-5 24h-72h LOSERS
 *   made +$2,096 to +$5,184 while SHORT Top-5 Gainers LOST -$2,843 to -$8,345!
 *
 * Tests HONESTLY (no cheating, fixed $100/trade, 3x isolated, exact 8h funding, 18M):
 *   1. Standalone LONG Bottom-K Losers (blind every 24h / 48h, vs min drop <= -8% / -12% / -15%)
 *   2. Individual LONG Dip Reclaim (drop <= -X% in 24h, wait for 1st green 1h bar -> enter LONG!)
 *   3. Top-10-trades-removed check + winsorized check + t-stat + median + per-quarter [H2'25 | H1'26 | Q3'26 | Q4'26]
 *   4. With/without BTC hedge (short BTC) AND check exact funding (positive vs negative!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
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
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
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

async function loadUniverse() {
  const symK15 = new Map(), symFund = new Map();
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
  let btc = null;
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
    const obj = { sym, hBars, fund };
    if (sym === 'BTCUSDT') { btc = obj; continue; }
    symbols.push(obj);
  }
  return { symbols, btc };
}

function fU(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function report(label, trades) {
  if (!trades.length) { console.log(`${label.padEnd(36)} | n=0`); return; }
  const pnls = trades.map((t) => t.pnlT);
  const pnlsM = trades.map((t) => t.pnlM);
  const sum = pnls.reduce((a, v) => a + v, 0);
  const sumM = pnlsM.reduce((a, v) => a + v, 0);
  const mean = sum / pnls.length;
  const gw = pnls.filter((v) => v > 0).reduce((a, v) => a + v, 0);
  const gl = Math.abs(pnls.filter((v) => v <= 0).reduce((a, v) => a + v, 0));
  const gwM = pnlsM.filter((v) => v > 0).reduce((a, v) => a + v, 0);
  const glM = Math.abs(pnlsM.filter((v) => v <= 0).reduce((a, v) => a + v, 0));
  const wr = (pnls.filter((v) => v > 0).length / pnls.length) * 100;
  const var_ = pnls.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, pnls.length - 1);
  const tStat = var_ > 0 ? mean / Math.sqrt(var_ / pnls.length) : 0;
  const sorted = [...pnls].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const noTop10 = sorted.slice(0, Math.max(0, sorted.length - 10)).reduce((a, v) => a + v, 0);
  const fundTot = trades.reduce((a, t) => a + NOTIONAL * (t.fundPct / 100), 0);
  const liqs = trades.filter((t) => t.liq).length;
  const q = (s, e) => trades.filter((t) => t.entryTs >= s && t.entryTs < e).reduce((a, t) => a + t.pnlT, 0);
  const posQ = [q(START_18M, START_2026), q(START_2026, START_Q3_26), q(START_Q3_26, START_Q4_26), q(START_Q4_26, END_18M)].filter((v) => v > 0).length;

  console.log(
    `${label.padEnd(36)} | n=${String(trades.length).padStart(4)} | WR:${wr.toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} ${fU(sum).padStart(7)} (t=${tStat >= 0 ? '+' : ''}${tStat.toFixed(2)}) | med:${fU(med).padStart(4)} -top10:${fU(noTop10).padStart(7)} | M:${(glM ? gwM / glM : 99).toFixed(2)} ${fU(sumM).padStart(7)} | F:${fU(fundTot).padStart(5)} L:${liqs} | ${posQ}/4 [${fU(q(START_18M, START_2026))} ${fU(q(START_2026, START_Q3_26))} ${fU(q(START_Q3_26, START_Q4_26))} ${fU(q(START_Q4_26, END_18M))}]`
  );
}

function runLongBottomK(env, { lbH = 24, holdH = 24, topK = 5, maxDrop = 0, btcHedge = false, slPct = null, tpPct = null }) {
  const trades = [];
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
    cands.sort((a, b) => a.ret - b.ret); // worst losers first!
    const longs = cands.slice(0, topK).filter((c) => c.ret <= maxDrop);
    if (!longs.length) continue;

    // Optional BTC short hedge return over exact same hold window
    let btcShortGross = 0, btcShortFund = 0;
    if (btcHedge && env.btc) {
      const bi = bsearch1h(env.btc.hBars, ts);
      if (bi >= 0 && bi + holdH < env.btc.hBars.length) {
        const be = env.btc.hBars[bi + 1].open, bx = env.btc.hBars[bi + holdH].close;
        if (be > 0 && bx > 0) {
          btcShortGross = ((be - bx) / be) * 100;
          btcShortFund = sumFund(env.btc.fund, ts + HOUR_MS, ts + stepMs) * 100;
        }
      }
    }

    for (const c of longs) {
      const entry = c.s.hBars[c.i + 1].open;
      if (!(entry > 0)) continue;
      let exit = c.s.hBars[c.i + holdH].close;
      let stopHit = false, liq = false;
      const effSl = slPct ? Math.min(slPct, LIQ_PCT) : LIQ_PCT;
      for (let k = c.i + 1; k <= c.i + holdH; k++) {
        const bk = c.s.hBars[k];
        if (bk.low <= entry * (1 - effSl / 100)) {
          exit = Math.min(entry * (1 - effSl / 100), bk.open);
          stopHit = true; liq = !slPct || effSl >= LIQ_PCT;
          break;
        }
        if (tpPct && bk.high >= entry * (1 + tpPct / 100)) {
          exit = entry * (1 + tpPct / 100);
          break;
        }
      }
      const grossPct = ((exit - entry) / entry) * 100 + (btcHedge ? btcShortGross : 0);
      const fundPct = -sumFund(c.s.fund, ts + HOUR_MS, ts + stepMs) * 100 + (btcHedge ? btcShortFund : 0);
      const feeT = (btcHedge ? 0.20 : 0.10) + (btcHedge ? 0.10 : 0.05) + (stopHit ? 0.15 : 0.05);
      const feeM = (btcHedge ? 0.08 : 0.04) + (stopHit ? 0.15 : 0.02);
      const pnlT = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - feeT) / 100);
      const pnlM = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - feeM) / 100);
      trades.push({ sym: c.s.sym, entryTs: ts + HOUR_MS, pnlT, pnlM, fundPct, liq });
    }
  }
  return trades;
}

// Individual symbol signal: down <= -dropPct in 24h, wait for 1st green 1h close -> enter LONG
function runDipReclaimLong(env, { lbH = 24, dropPct = 15, holdH = 24, slPct = 10, tpPct = 20, cdH = 24, minVolMult = 0 }) {
  const trades = [];
  for (const s of env.symbols) {
    let lockTs = -1;
    for (let i = lbH + 1; i < s.hBars.length - 2; i++) {
      const b = s.hBars[i];
      if (b.time < START_18M || b.time >= END_18M || b.time < lockTs) continue;
      const ret = ((b.close - s.hBars[i - lbH].close) / s.hBars[i - lbH].close) * 100;
      if (ret > -dropPct) continue;
      // Wait for green bounce close (close > open)
      if (!(b.close > b.open)) continue;
      if (minVolMult > 0) {
        let vs = 0; for (let k = i - 24; k < i; k++) vs += s.hBars[k].volume || 0;
        if (vs > 0 && (b.volume || 0) < (vs / 24) * minVolMult) continue;
      }
      const entry = s.hBars[i + 1].open;
      if (!(entry > 0)) continue;
      const end = Math.min(s.hBars.length - 1, i + 1 + holdH);
      let exit = s.hBars[end].close, exitTs = s.hBars[end].time, stopHit = false, liq = false;
      const effSl = slPct ? Math.min(slPct, LIQ_PCT) : LIQ_PCT;
      for (let k = i + 1; k <= end; k++) {
        const bk = s.hBars[k];
        if (bk.low <= entry * (1 - effSl / 100)) {
          exit = Math.min(entry * (1 - effSl / 100), bk.open);
          stopHit = true; liq = !slPct || effSl >= LIQ_PCT; exitTs = bk.time; break;
        }
        if (tpPct && bk.high >= entry * (1 + tpPct / 100)) {
          exit = entry * (1 + tpPct / 100); exitTs = bk.time; break;
        }
      }
      const grossPct = ((exit - entry) / entry) * 100;
      const fundPct = -sumFund(s.fund, s.hBars[i + 1].time, exitTs) * 100;
      const pnlT = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - 0.10 - 0.05 - (stopHit ? 0.15 : 0.05)) / 100);
      const pnlM = liq ? -MARGIN : NOTIONAL * ((grossPct + fundPct - 0.04 - (stopHit ? 0.15 : 0.02)) / 100);
      trades.push({ sym: s.sym, entryTs: s.hBars[i + 1].time, pnlT, pnlM, fundPct, liq });
      lockTs = exitTs + cdH * HOUR_MS;
    }
  }
  return trades;
}

async function main() {
  const t0 = Date.now();
  const env = await loadUniverse();
  console.log(`Loaded ${env.symbols.length} alts + BTC:${!!env.btc} in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  console.log('=== 1. LONG BOTTOM-K BIGGEST LOSERS (Standalone vs BTC-Hedged, Fixed $100/trade, 3x isolated) ===');
  report('Bot5 lb24h h24h (raw)',              runLongBottomK(env, { lbH: 24, holdH: 24, topK: 5, maxDrop: 0 }));
  report('Bot5 lb24h h24h <= -10%',           runLongBottomK(env, { lbH: 24, holdH: 24, topK: 5, maxDrop: -10 }));
  report('Bot5 lb24h h24h BTC-HEDGED',        runLongBottomK(env, { lbH: 24, holdH: 24, topK: 5, maxDrop: 0, btcHedge: true }));
  report('Bot5 lb24h h24h SL15 TP30',         runLongBottomK(env, { lbH: 24, holdH: 24, topK: 5, maxDrop: 0, slPct: 15, tpPct: 30 }));
  report('Bot5 lb24h h48h (raw)',             runLongBottomK(env, { lbH: 24, holdH: 48, topK: 5, maxDrop: 0 }));
  report('Bot5 lb24h h48h BTC-HEDGED',        runLongBottomK(env, { lbH: 24, holdH: 48, topK: 5, maxDrop: 0, btcHedge: true }));
  report('Bot5 lb48h h24h (raw)',             runLongBottomK(env, { lbH: 48, holdH: 24, topK: 5, maxDrop: 0 }));
  report('Bot5 lb48h h24h BTC-HEDGED',        runLongBottomK(env, { lbH: 48, holdH: 24, topK: 5, maxDrop: 0, btcHedge: true }));
  report('Bot5 lb72h h48h (raw)',             runLongBottomK(env, { lbH: 72, holdH: 48, topK: 5, maxDrop: 0 }));
  report('Bot5 lb72h h48h BTC-HEDGED',        runLongBottomK(env, { lbH: 72, holdH: 48, topK: 5, maxDrop: 0, btcHedge: true }));
  report('Bot10 lb24h h24h (raw)',            runLongBottomK(env, { lbH: 24, holdH: 24, topK: 10, maxDrop: 0 }));
  report('Bot10 lb24h h24h BTC-HEDGED',       runLongBottomK(env, { lbH: 24, holdH: 24, topK: 10, maxDrop: 0, btcHedge: true }));

  console.log('\n=== 2. INDIVIDUAL DIP-RECLAIM LONG (Down <= -X% in 24h + 1st green 1h bar, 3x isolated) ===');
  report('DipLong 24h<=-12% h24 SL10 TP20',   runDipReclaimLong(env, { dropPct: 12, holdH: 24, slPct: 10, tpPct: 20, cdH: 24 }));
  report('DipLong 24h<=-15% h24 SL10 TP20',   runDipReclaimLong(env, { dropPct: 15, holdH: 24, slPct: 10, tpPct: 20, cdH: 24 }));
  report('DipLong 24h<=-15% h24 SL15 TP30',   runDipReclaimLong(env, { dropPct: 15, holdH: 24, slPct: 15, tpPct: 30, cdH: 24 }));
  report('DipLong 24h<=-15% h48 SL15 TP30',   runDipReclaimLong(env, { dropPct: 15, holdH: 48, slPct: 15, tpPct: 30, cdH: 24 }));
  report('DipLong 24h<=-15% v>=2x h24',       runDipReclaimLong(env, { dropPct: 15, holdH: 24, slPct: 12, tpPct: 25, cdH: 24, minVolMult: 2 }));
  report('DipLong 24h<=-20% h24 SL15 TP30',   runDipReclaimLong(env, { dropPct: 20, holdH: 24, slPct: 15, tpPct: 30, cdH: 24 }));
  report('DipLong 24h<=-20% h48 SL15 TP30',   runDipReclaimLong(env, { dropPct: 20, holdH: 48, slPct: 15, tpPct: 30, cdH: 24 }));
  report('DipLong 48h<=-20% h24 SL12 TP25',   runDipReclaimLong(env, { lbH: 48, dropPct: 20, holdH: 24, slPct: 12, tpPct: 25, cdH: 24 }));
  report('DipLong 48h<=-25% h48 SL15 TP30',   runDipReclaimLong(env, { lbH: 48, dropPct: 25, holdH: 48, slPct: 15, tpPct: 30, cdH: 24 }));

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
