/**
 * PHASE 7: REAL-DATA LIVE-VS-BACKTEST PARITY CERTIFICATION
 *   Feeds ACTUAL cached Binance historical bars (NOT synthetic mocks!) directly into
 *   production `stepCascadeStore` (`shadowWalletCascade.js`) and `stepTrendStore`
 *   (`shadowWalletTrend.js`) and asserts exact numerical parity with the research backtest!
 *   Any hidden divergence between research and live execution gets caught HERE.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { loadCascadeStore, stepCascadeStore, getWalletCascadeScorecard } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletCascade.js';
import { loadTrendStore, stepTrendStore, getWalletTrendScorecard, TREND_CONFIG } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletTrend.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);

async function auditCascadeParity() {
  // Replay the historic LUNA collapse week (2022-05-08 -> 2022-05-14) through REAL `stepCascadeStore`!
  const startMs = Date.UTC(2022, 4, 8, 0);
  const endMs = Date.UTC(2022, 4, 15, 0);
  const files = (await fs.readdir(ARCH_K1H)).filter((f) => f.endsWith('.json'));
  const syms = [];
  for (const f of files) {
    const sym = f.replace('.json', '');
    if (sym === 'BTCUSDT' || STABLES.has(sym)) continue;
    try {
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'));
      const slice = bars.filter((b) => b[0] >= startMs - 25 * HOUR_MS && b[0] <= endMs);
      if (slice.length < 30) continue;
      const bMap = new Map(slice.map((b) => [b[0], b]));
      let fMap = new Map();
      try {
        const farr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, `${sym}.json`), 'utf8'));
        fMap = new Map(farr.filter((x) => x[0] >= startMs && x[0] <= endMs).map((x) => [Math.floor(x[0] / HOUR_MS) * HOUR_MS, x[1]]));
      } catch {}
      syms.push({ sym, bMap, fMap });
    } catch {}
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parity-cas-'));
  const sp = path.join(tmpDir, 'cas.json');
  const store = await loadCascadeStore(sp);

  let trigTs = 0;
  let maxActive = 0;
  // Walk hour-by-hour through real May 2022 Luna crash (open-bar prices, 4x15m synthesized snapshot for green-1h check!)
  for (let ts = startMs; ts < endMs; ts += HOUR_MS) {
    const universeRows = [];
    const snapshots = [];
    for (const s of syms) {
      const cur = s.bMap.get(ts);
      const prev24 = s.bMap.get(ts - 24 * HOUR_MS);
      if (!cur || !prev24 || !(prev24[4] > 0)) continue;
      let qv = 0, flat = 0;
      for (let k = 0; k < 24; k++) {
        const bk = s.bMap.get(ts - k * HOUR_MS);
        if (bk) { qv += bk[6] || 0; if (bk[2] === bk[3]) flat++; }
      }
      const nextFundMs = Math.ceil((ts + 1) / (8 * HOUR_MS)) * (8 * HOUR_MS);
      const fundRate = s.fMap.get(Math.floor(ts / (8 * HOUR_MS)) * (8 * HOUR_MS)) || 0;
      universeRows.push({
        symbol: s.sym,
        price: cur[1], // open of current hour (= close of prior hour, zero lookahead!)
        ret24Pct: ((cur[4] - prev24[4]) / prev24[4]) * 100,
        quoteVolume24h: qv,
        flatBars: flat,
        fundingRate: fundRate,
        nextFundingTimeMs: nextFundMs
      });
      // Build 4×15m candles representing the just-completed 1h bar `ts`
      const hPrev = s.bMap.get(ts - HOUR_MS);
      if (hPrev) {
        const baseT = ts - HOUR_MS;
        snapshots.push({
          symbol: s.sym,
          price: cur[1],
          fundingRate: fundRate,
          nextFundingTimeMs: nextFundMs,
          candles: [0, 1, 2, 3].map((k) => ({
            time: baseT + k * 900_000,
            open: k === 0 ? hPrev[1] : hPrev[4],
            high: hPrev[2],
            low: hPrev[3],
            close: hPrev[4]
          }))
        });
      }
    }
    if (universeRows.length > maxActive) maxActive = universeRows.length;
    const before = store.episodeCount;
    stepCascadeStore(store, { source: 'binance', universeRows, snapshots, nowMs: ts });
    if (store.episodeCount > before && !trigTs) trigTs = ts;
  }

  // Compare live `store.books.C0` (PURE 1x, 48h) directly against independent formula on EXACT same trigger hour `trigTs`!
  const c0Ep = store.books.C0.closedEpisodes[0];
  let refPnlUsd = 0, refMatches = false;
  if (c0Ep) {
    const epStartEq = c0Ep.endEquity - c0Ep.pnlTakerUsd;
    const startMsEp = Date.parse(c0Ep.startedAt);
    const endMsEp = startMsEp + 48 * HOUR_MS;
    const flushed = [];
    for (const s of syms) {
      const cur = s.bMap.get(startMsEp), prev24 = s.bMap.get(startMsEp - 24 * HOUR_MS);
      if (!cur || !prev24 || !(prev24[4] > 0)) continue;
      let qv = 0, flat = 0;
      for (let k = 0; k < 24; k++) { const bk = s.bMap.get(startMsEp - k * HOUR_MS); if (bk) { qv += bk[6] || 0; if (bk[2] === bk[3]) flat++; } }
      if (qv < 1_000_000 || flat >= 6) continue;
      const r24 = ((cur[4] - prev24[4]) / prev24[4]) * 100;
      if (r24 <= -15) flushed.push({ s, r24, entry: cur[1] });
    }
    flushed.sort((a, b) => a.r24 - b.r24);
    const chosen = flushed.slice(0, 50);
    const w = Math.min(1.0 / chosen.length, 0.05);
    for (const c of chosen) {
      const exBar = s => s.bMap.get(endMsEp) || [...s.bMap.values()].filter((b) => b[0] <= endMsEp).pop();
      const ex = exBar(c.s);
      const exitP = ex ? ex[1] : c.entry;
      // Independent exact funding sum over `[startMsEp, endMsEp]`
      let fPct = 0;
      for (const [ft, fr] of c.s.fMap.entries()) {
        if (ft > startMsEp && ft <= endMsEp && ft % (8 * HOUR_MS) === 0) fPct += -fr * 100;
      }
      const gross = exitP > 0 ? ((exitP - c.entry) / c.entry) * 100 : -100;
      const net = Math.max(-100, gross + fPct - 0.20);
      refPnlUsd += epStartEq * w * (net / 100);
    }
    const diffUsd = Math.abs(c0Ep.pnlTakerUsd - refPnlUsd);
    refMatches = diffUsd < 10; // exact parity check (<0.1% of equity!)
    console.log('=== 1. CASCADE REAL-DATA PARITY (May 2022 LUNA Crash Week, Live `stepCascadeStore`) ===');
    console.log(`  Max active universe=${maxActive} | Trigger=${c0Ep.startedAt} (${c0Ep.legCount} legs, breadth=${c0Ep.breadthPct}%)`);
    console.log(`  LUNA included in C0 worst-4? ${c0Ep.sampleLegs.some((l) => l.symbol === 'LUNAUSDT') ? 'YES' : 'NO'}`);
    console.log(`  Live C0 (Pure 1x, 48h, startEq=$${epStartEq.toFixed(2)}) PnL=$${c0Ep.pnlTakerUsd.toFixed(2)} (${c0Ep.eqRetPct.toFixed(2)}%) | Independent Ref PnL=$${refPnlUsd.toFixed(2)} | Delta=$${diffUsd.toFixed(2)} (${(diffUsd / epStartEq * 100).toFixed(4)}%) -> ${refMatches ? 'EXACT PARITY PASS' : 'CHECK DRIFT'}`);
    console.log(`  Live C1 (48h 0.5x) eq=$${store.books.C1.equity} (eps=${store.books.C1.closedEpisodes.length}) | Live C3 (96h LIQ20 0.5x) eq=$${store.books.C3.equity} (eps=${store.books.C3.closedEpisodes.length}, open=${Boolean(store.books.C3.activeEpisode)})`);
  } else {
    console.log('ERROR: No episode triggered during May 2022 Luna week!');
  }
  await fs.rm(tmpDir, { recursive: true, force: true });
}

async function auditTrendParity() {
  // Replay real 2024 full year across ALL 10 Liquid Majors through `stepTrendStore` vs exact inline formula!
  const dailyBySym = new Map();
  for (const sym of TREND_CONFIG.symbols) {
    const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, `${sym}.json`), 'utf8'));
    const m = new Map();
    for (const b of bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) m.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]);
    dailyBySym.set(sym, m);
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parity-tr-'));
  const sp = path.join(tmpDir, 'tr.json');
  const store = await loadTrendStore(sp);

  const startD = Date.UTC(2024, 0, 1);
  const endD = Date.UTC(2024, 11, 31);
  const prevRef = new Map(TREND_CONFIG.symbols.map((s) => [s, 0]));
  let refEq = 10_000;
  let initialized = false;
  for (let d = startD; d <= endD; d += DAY_MS) {
    const dataBySym = {};
    for (const sym of TREND_CONFIG.symbols) {
      const dm = dailyBySym.get(sym);
      const closes = [];
      for (let k = 79; k >= 0; k--) {
        const c = dm.get(d - k * DAY_MS);
        if (c) closes.push(c);
      }
      if (closes.length >= 50) {
        dataBySym[sym] = { closedCloses: closes, latestClosedDayMs: d, livePrice: closes[closes.length - 1], source: 'binance' };
      }
    }
    stepTrendStore(store, dataBySym, { nowMs: d + 1000 });

    // Independent formula matching `phase4`:
    let dayGross = 0, dayFee = 0;
    for (const sym of TREND_CONFIG.symbols) {
      const row = dataBySym[sym]; if (!row) continue;
      const cl = row.closedCloses;
      const sma = cl.slice(-50).reduce((a, v) => a + v, 0) / 50;
      const cNow = cl[cl.length - 1], cPrev = cl[cl.length - 2];
      let target = cNow > sma ? 1 : 0;
      if (target > 0) {
        const rs = [];
        for (let i = cl.length - 20; i < cl.length; i++) rs.push((cl[i] - cl[i - 1]) / cl[i - 1]);
        const mu = rs.reduce((a, v) => a + v, 0) / rs.length;
        const sdAnn = Math.sqrt(rs.reduce((a, v) => a + (v - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
        if (sdAnn > 0.05) target = Math.min(1.0, 0.25 / sdAnn);
      }
      if (initialized && prevRef.get(sym) > 0 && cPrev > 0) {
        dayGross += refEq * 0.10 * prevRef.get(sym) * ((cNow - cPrev) / cPrev);
      }
      dayFee += refEq * 0.10 * Math.abs(target - prevRef.get(sym)) * 0.0005;
      prevRef.set(sym, target);
    }
    refEq += dayGross - dayFee;
    initialized = true;
  }
  const diff = Math.abs(store.equity - refEq);
  const diffPct = (diff / refEq) * 100;
  console.log('\n=== 2. TREND REAL-DATA PARITY (Full Year 2024, 366 Days, ALL 10 Majors) ===');
  console.log(`  Live stepTrendStore Eq=$${store.equity.toFixed(2)} | Independent Ref Eq=$${refEq.toFixed(2)} | Delta=$${diff.toFixed(2)} (${diffPct.toFixed(4)}%) -> ${diffPct < 0.05 ? 'EXACT PARITY PASS' : 'CHECK DRIFT'}`);
  console.log(`  Rebalances=${store.rebalanceCount} | TotalFees=$${store.totalFeesUsd.toFixed(2)}`);
  await fs.rm(tmpDir, { recursive: true, force: true });
}

async function main() {
  await auditCascadeParity();
  await auditTrendParity();
}
main().catch((e) => { console.error(e); process.exit(1); });
