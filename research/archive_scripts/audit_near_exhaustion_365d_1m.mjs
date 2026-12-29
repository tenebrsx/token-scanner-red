/**
 * Full 365-Day (H2 2025 + H1 2026) 1-MINUTE Execution Test of LIVE `NEAR_EXHAUSTION`
 *
 * Splits events by whether the coin was ACTIVELY PUMPING at trigger time
 * (green bar / ripping +3%+ / red cooling bar) and checks exact 1m forward pain,
 * exact funding settlements crossed, and REAL + STRESS short PnL.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_HOLD_1M = 1440; // 24h
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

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
function candleCvdProxy(candles, lookback = 12) {
  const sl = candles.slice(-lookback);
  let buy = 0, sell = 0;
  for (const c of sl) {
    const r = Math.max(c.high - c.low, 1e-9);
    const share = Math.min(1, Math.max(0, (c.close - c.low) / r));
    buy += c.volume * share; sell += c.volume * (1 - share);
  }
  const tot = buy + sell;
  return tot > 0 ? Number((((buy - sell) / tot) * 100).toFixed(1)) : 0;
}

function sim1mShort(perp1m, startIdx, fMap, slPct, tp1Pct, tp2Pct, fr) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = entry * (1 + slPct / 100);
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, fundPct = 0, exitP = null;
  let maxUp1h = 0, maxUp24h = 0, maxDrop24h = 0;
  let r1h = null, r4h = null, r24h = null;
  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);

  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += fRate * 100 * (tp1Done ? 0.5 : 1.0);

    const up = ((b[2] - entry) / entry) * 100;
    const dn = ((b[3] - entry) / entry) * 100;
    if (up > maxUp24h) maxUp24h = up;
    if (dn < maxDrop24h) maxDrop24h = dn;
    if (mins <= 60 && up > maxUp1h) maxUp1h = up;
    if (mins === 60) r1h = ((b[4] - entry) / entry) * 100;
    if (mins === 240) r4h = ((b[4] - entry) / entry) * 100;
    if (j === end) r24h = ((b[4] - entry) / entry) * 100;

    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); }
      else if (b[3] <= tp2) { exitP = tp2; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  return {
    net: gross + fundPct - fr.feeRt,
    fundPct,
    maxUp1h, maxUp24h, maxDrop24h,
    r1h: r1h ?? r24h ?? 0,
    r4h: r4h ?? r24h ?? 0,
    r24h: r24h ?? 0
  };
}

async function scanVault(label, vaultDir, rosterFile, metricsDir, months) {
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
      staticCtx.set(sym, { k15, fund, fMap, metrics, cObjs: k15.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] })) });
    } catch { continue; }
  }

  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;

    // Collect candidate timestamps on 15m first, then load 1m gzip only for triggered coins
    const candsBySym = new Map();
    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, cObjs, fund, metrics } = sc;
      let nextOk = 0;

      for (let i = 96; i < k15.length - 97; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd || ts < nextOk) continue;
        const top18 = roster.rosterByTime[ts];
        if (!top18 || !top18.includes(sym)) continue;

        const price = b[4];
        const chg24 = ((price - k15[i - 95][4]) / k15[i - 95][4]) * 100;
        if (chg24 < 5) continue;

        const candles = cObjs.slice(i - 59, i + 1);
        const p1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const oi = metrics.oi1h?.[p1h] || 0;
        const oi1 = metrics.oi1h?.[p1h - HOUR_MS] || oi;
        const oi4 = metrics.oi1h?.[p1h - 4 * HOUR_MS] || oi;
        const oiChg = oi > 0 && oi1 > 0 ? ((oi - oi1) / oi1) * 100 : 0;
        const oiDiv = oi > 0 && oi4 > 0 && price > k15[i - 16][2] && oi < oi4 * 0.98;
        const ret = metrics.retail1h?.[p1h] ?? 50;
        const wh = metrics.whale1h?.[p1h] ?? 1.0;
        const fr = getLatestFunding(fund, ts);
        const pCvd = candleCvdProxy(candles, 12);
        const sCvd = Number((pCvd * 0.72).toFixed(1));

        const ev = evaluateToken({
          symbol: sym, exchange: 'VAULT', price, change24hPct: chg24, quoteVolume24h: 50_000_000,
          candles, fundingRate: fr, oiUsd: oi, oiChangePct: oiChg, oiDivergenceBearish: oiDiv,
          topTraderLongShortRatio: wh, retailLongRatioPct: ret,
          spotCvdSlope: sCvd, perpCvdSlope: pCvd, hasOnChainData: false,
          btcRelativeStrengthPct: chg24 - (roster.btcChange24hByTime[ts] ?? 0),
          pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1
        });

        if (ev.state.code === 'NEAR_EXHAUSTION') {
          nextOk = ts + COOLDOWN_MS;
          const ret15 = ((b[4] - b[1]) / b[1]) * 100;
          const ret1h = ((b[4] - k15[i - 4][4]) / k15[i - 4][4]) * 100;
          if (!candsBySym.has(sym)) candsBySym.set(sym, []);
          candsBySym.get(sym).push({
            vault: label, sym, month: mk, closeTs: ts + 900_000,
            ret15, ret1h, chg24, zScore: ev.metrics.zScore,
            wickAbs: ev.metrics.structure.upperWickAbsorption,
            oiDiv, shortCover: ev.quadrant.code === 'SHORT_COVERING',
            score: ev.convictionScore, fundPct: fr * 100
          });
        }
      }
    }

    // Load 1m gzip (plus next month if near month-end so 24h window completes)
    for (const [sym, cands] of candsBySym.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m = [];
      try {
        const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
        perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
      } catch { continue; }
      const p1Idx = new Map();
      for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of cands) {
        const idx1 = p1Idx.get(c.closeTs);
        if (idx1 === undefined || idx1 + 60 >= perp1m.length) continue;
        const s5 = sim1mShort(perp1m, idx1, sc.fMap, 5, 8, 18, FR_REAL);
        const s8 = sim1mShort(perp1m, idx1, sc.fMap, 8, 8, 18, FR_REAL);
        const s8S = sim1mShort(perp1m, idx1, sc.fMap, 8, 8, 18, FR_STRESS);
        if (!s5 || !s8 || !s8S) continue;
        events.push({ ...c, s5, s8, s8S });
      }
    }
  }
  return events;
}

function row(lbl, arr, key = 's8', stressKey = 's8S') {
  if (!arr.length) return console.log(`  ${lbl.padEnd(36)} | n=   0`);
  const t = arr.map((e) => e[key]);
  const wr = (t.filter((x) => x.net > 0).length / t.length) * 100;
  const gw = t.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
  const gl = Math.abs(t.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const av = avg(t.map((x) => x.net));
  const rip1h5 = (t.filter((x) => x.maxUp1h >= 5).length / t.length) * 100;
  const rip24_10 = (t.filter((x) => x.maxUp24h >= 10).length / t.length) * 100;
  const rip24_20 = (t.filter((x) => x.maxUp24h >= 20).length / t.length) * 100;
  const low1h = (t.filter((x) => x.r1h < 0).length / t.length) * 100;
  let spf = '';
  if (stressKey) {
    const st = arr.map((e) => e[stressKey]);
    const sgw = st.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
    const sgl = Math.abs(st.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
    spf = ` | S-PF:${(sgl > 0 ? sgw / sgl : 99).toFixed(2)}`;
  }
  console.log(`  ${lbl.padEnd(36)} | n=${String(t.length).padStart(4)} | <0%@1h:${low1h.toFixed(1)}% | +5%@1h:${rip1h5.toFixed(1)}% | +10%@24h:${rip24_10.toFixed(1)}% | +20%@24h:${rip24_20.toFixed(1)}% | WR:${wr.toFixed(1)}% | PF:${pf.toFixed(2)} (${av>=0?'+':''}${av.toFixed(2)}%)${spf}`);
}

async function main() {
  const t0 = Date.now();
  const h2 = await scanVault('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanVault('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const all = [...h2, ...h1];

  console.log(`\n=== 365-DAY 1-MINUTE AUDIT OF LIVE NEAR_EXHAUSTION (${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log(`Total 1m-executed events: ${all.length} (H2 2025: ${h2.length} | H1 2026: ${h1.length})\n`);

  console.log('--- OVERALL (EXACT 1m EXECUTION, 24h max hold) ---');
  row('ALL (SL+5 / TP-8/-18)', all, 's5', null);
  row('ALL (SL+8 / TP-8/-18)', all, 's8', 's8S');
  row('  H2 2025 (SL+8)', h2, 's8', 's8S');
  row('  H1 2026 (SL+8)', h1, 's8', 's8S');

  console.log('\n--- ACTIVELY PUMPING vs COOLING AT TRIGGER TIME (1m SL+8) ---');
  row('GREEN 15m candle (ret15 > 0%)', all.filter((e) => e.ret15 > 0));
  row('RIPPING 15m candle (ret15 >= +3%)', all.filter((e) => e.ret15 >= 3));
  row('RIPPING 1h (+5% or more)', all.filter((e) => e.ret1h >= 5));
  row('RED 15m candle (ret15 < 0%)', all.filter((e) => e.ret15 < 0));
  row('COOLING 1h (ret1h < 0%)', all.filter((e) => e.ret1h < 0));

  console.log('\n--- BY TRIGGER REASON (1m SL+8) ---');
  row('Upper-wick absorption (last 3 bars)', all.filter((e) => e.wickAbs));
  row('OI divergence (hollow top)', all.filter((e) => e.oiDiv));
  row('SHORT_COVERING (price up + OI dn)', all.filter((e) => e.shortCover));
  row('24h >= +35% pump', all.filter((e) => e.chg24 >= 35));
  row('Z-Score >= 2.3 (only)', all.filter((e) => e.zScore >= 2.3 && e.chg24 < 35));
  row('Active neg funding (< 0%)', all.filter((e) => e.fundPct < 0));
}

main().catch((e) => { console.error(e); process.exit(1); });
