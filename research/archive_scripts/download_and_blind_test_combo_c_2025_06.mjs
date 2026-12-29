/**
 * 100% TRUE UNSEEN BLIND TEST — Downloaded fresh from official `data.binance.vision` archive!
 *
 * Unseen window: JUNE 2025 (2025-06-05 -> 2025-06-12 = 7-day blind, PLUS 2025-06-05 -> 2025-06-29 = 24-day bonus blind!)
 *   - ZERO overlap with ANY previous vault (earliest prior vault starts 2025-07-01)!
 *   - Uses 2025-06-01 -> 2025-06-05 strictly as warmup for 1h Krutons / 24h peak / rolling 24h vol.
 *   - Builds dynamic rolling top-40 active symbols at every 15m bar using ONLY trailing 24h quote volume.
 *   - Compares side-by-side at 3x | 10% risk | 33% cap | Start $1,000:
 *       1) Wallet K BASE (`24h`, `-5%`, `12h CD`)
 *       2) COMBO B       (`24h`, `-4% | -5%`, `6h CD`)
 *       3) COMBO C       (`12h | 24h`, `-4% | -5%`, `6h CD`)
 *       4) ORIG Control  (`+15%, OB>=70, vol>=70, 12h CD`)
 *
 * Persists downloaded archive cache under `/Users/tenebrisx/token_scanner_cache/blind_2025_06/`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';
import { WALLET_K_CONFIG } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletK.js';

const execFileAsync = promisify(execFile);
const CACHE_DIR = '/Users/tenebrisx/token_scanner_cache/blind_2025_06';
const ZIP_DIR = path.join(CACHE_DIR, 'zips');
const MONTH = '2025-06';
const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

const BLIND7_START = Date.UTC(2025, 5, 5, 0, 0, 0);
const BLIND7_END   = Date.UTC(2025, 5, 12, 0, 0, 0);
const BLIND24_END  = Date.UTC(2025, 5, 29, 0, 0, 0);

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function listAllUsdtPerps() {
  const symbols = [];
  let marker = '';
  while (true) {
    const url = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix=data/futures/um/monthly/klines/${marker ? `&marker=${encodeURIComponent(marker)}` : ''}&max-keys=1000`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`S3 list failed: ${res.status}`);
    const xml = await res.text();
    const matches = [...xml.matchAll(/<Prefix>data\/futures\/um\/monthly\/klines\/([A-Z0-9]+USDT)\/<\/Prefix>/g)];
    for (const m of matches) symbols.push(m[1]);
    const trunc = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    if (!trunc) break;
    const next = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/)?.[1] || matches.at(-1)?.[0];
    const allPrefixes = [...xml.matchAll(/<Prefix>([^<]+)<\/Prefix>/g)].map((x) => x[1]);
    marker = next || allPrefixes.at(-1);
    if (!marker) break;
  }
  return [...new Set(symbols)];
}

async function downloadAndUnzipCsv(url, localZipPath) {
  try {
    await fs.access(localZipPath);
  } catch {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(localZipPath, buf);
  }
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', localZipPath], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch {
    return null;
  }
}

function parseKlineCsv(csv) {
  const out = [];
  const lines = csv.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('open_time')) continue;
    const p = line.split(',');
    const ts = Number(p[0]);
    if (!Number.isFinite(ts)) continue;
    out.push([ts, Number(p[1]), Number(p[2]), Number(p[3]), Number(p[4]), Number(p[5]), Number(p[6]), Number(p[7])]);
  }
  return out;
}

function parseFundingCsv(csv) {
  const out = [];
  const lines = csv.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('calc_time')) continue;
    const p = line.split(',');
    const time = Number(p[0]);
    const rate = Number(p[2]);
    if (Number.isFinite(time) && Number.isFinite(rate)) out.push({ time, rate });
  }
  out.sort((a, b) => a.time - b.time);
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

function peakOver(k15, idx, bars) {
  let pk = -Infinity;
  for (let j = Math.max(0, idx - bars + 1); j <= idx; j++) if (k15[j][2] > pk) pk = k15[j][2];
  return pk;
}

function applyCooldown(events, cdHours) {
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
}

function simWallet(trades, k, startEq = 1000) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0, liqs = 0, wins = 0, gw = 0, gl = 0;
  const open = [], log = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl; if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.33, (eq * 0.10) / (slFrac * 3));
    const isLiq = t.maePct >= 32.8;
    const netPct = t[k].net;
    const pnl = isLiq ? -margin : margin * 3 * (netPct / 100);
    if (isLiq) liqs++;
    if (netPct > 0) { wins++; gw += netPct; } else { gl += Math.abs(netPct); }
    open.push({ exitTs: t[k].exitTs, pnl });
    log.push({ ...t, margin, pnl, netPct, exitReason: t[k].exitReason });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, netUsd: eq - startEq, roi: ((eq - startEq) / startEq) * 100, dd, liqs, n: log.length, wr: log.length ? (wins / log.length) * 100 : 0, pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0), log };
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(ZIP_DIR, { recursive: true });

  console.log('1) Discovering Binance USDT-M perp universe for 2025-06...');
  const allSyms = await listAllUsdtPerps();
  console.log(`   Found ${allSyms.length} total USDT-M archive folders.`);

  console.log('2) Downloading 2025-06 monthly 15m klines (builds dynamic top-40 roster)...');
  const k15Map = new Map();
  await mapPool(allSyms, 16, async (sym) => {
    const csv = await downloadAndUnzipCsv(
      `https://data.binance.vision/data/futures/um/monthly/klines/${sym}/15m/${sym}-15m-${MONTH}.zip`,
      path.join(ZIP_DIR, `${sym}-15m-${MONTH}.zip`)
    );
    if (!csv) return;
    const k15 = parseKlineCsv(csv);
    if (k15.length >= 1000 && sym !== 'BTCUSDT' && sym !== 'ETHUSDT') {
      k15Map.set(sym, k15);
    }
  });
  console.log(`   Loaded ${k15Map.size} active June 2025 alt perps.`);

  // Build strict trailing-24h-quote-vol top-40 roster per 15m timestamp (NO lookahead!)
  const qvByTs = new Map();
  for (const [sym, k15] of k15Map.entries()) {
    let win = 0;
    for (let i = 0; i < k15.length; i++) {
      win += k15[i][7] || 0;
      if (i >= 96) win -= (k15[i - 96][7] || 0);
      const ts = k15[i][0];
      if (i >= 95 && ts >= BLIND7_START && ts <= BLIND24_END) {
        if (!qvByTs.has(ts)) qvByTs.set(ts, []);
        qvByTs.get(ts).push([sym, win]);
      }
    }
  }
  const rosterByTime = new Map();
  for (const [ts, arr] of qvByTs.entries()) {
    arr.sort((a, b) => b[1] - a[1]);
    rosterByTime.set(ts, new Set(arr.slice(0, 40).map((x) => x[0])));
  }

  // Detect candidate trigger bars across 2025-06-05 -> 2025-06-29
  const cands = new Map();
  for (const [sym, k15] of k15Map.entries()) {
    for (let i = 98; i < k15.length - 120; i++) {
      const b = k15[i], ts = b[0];
      if (ts < BLIND7_START || ts > BLIND24_END) continue;
      if (!rosterByTime.get(ts)?.has(sym)) continue;

      const c12 = ((b[4] - k15[i - 48][4]) / k15[i - 48][4]) * 100;
      const c24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
      if (c12 < 10 && c24 < 10) continue;

      const pk12 = peakOver(k15, i, 48);
      const pk24 = peakOver(k15, i, 96);
      const dd12 = ((pk12 - b[4]) / pk12) * 100, pdd12 = ((pk12 - k15[i - 1][4]) / pk12) * 100;
      const dd24 = ((pk24 - b[4]) / pk24) * 100, pdd24 = ((pk24 - k15[i - 1][4]) / pk24) * 100;

      const flags = {
        b12_5: c12 >= 10 && dd12 >= 5.0 && pdd12 < 5.0,
        b24_4: c24 >= 10 && dd24 >= 4.0 && pdd24 < 4.0,
        b24_5: c24 >= 10 && dd24 >= 5.0 && pdd24 < 5.0
      };
      if (!flags.b12_5 && !flags.b24_4 && !flags.b24_5) continue;

      if (!cands.has(sym)) cands.set(sym, []);
      cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, pk12, pk24, c12, c24, flags });
    }
  }
  const candSyms = [...cands.keys()];
  console.log(`3) Downloading 1m klines + funding for ${candSyms.length} candidate symbols...`);

  const pool = [];
  await mapPool(candSyms, 10, async (sym) => {
    const [k1Csv, fundCsv] = await Promise.all([
      downloadAndUnzipCsv(`https://data.binance.vision/data/futures/um/monthly/klines/${sym}/1m/${sym}-1m-${MONTH}.zip`, path.join(ZIP_DIR, `${sym}-1m-${MONTH}.zip`)),
      downloadAndUnzipCsv(`https://data.binance.vision/data/futures/um/monthly/fundingRate/${sym}/${sym}-fundingRate-${MONTH}.zip`, path.join(ZIP_DIR, `${sym}-fund-${MONTH}.zip`))
    ]);
    if (!k1Csv || !fundCsv) return;
    const perp1m = parseKlineCsv(k1Csv);
    const fund = parseFundingCsv(fundCsv);
    const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
    const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

    const k15 = k15Map.get(sym);
    const hBars = build1hBars(k15);
    const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);

    for (const c of cands.get(sym)) {
      const idx0 = p1Idx.get(c.closeTs);
      if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
      const p15 = perp1m[idx0 + 14]?.[4];
      if (!p15) continue;

      const fundRate = getLatestFunding(fund, c.ts);
      const fp = fundRate * 100;
      if (!(fp < 0 && fp > -0.05)) continue;

      const hi = hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
      if (hi === undefined || hi < 25) continue;
      const kr = computeKrutonsMetrics(hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
      if (!kr.ready || kr.volScore < 70 || kr.overboughtMR < 60) continue;

      const h12_5 = c.flags.b12_5 && ((c.pk12 - p15) / c.pk12) * 100 >= 5.0;
      const h24_4 = c.flags.b24_4 && ((c.pk24 - p15) / c.pk24) * 100 >= 4.0;
      const h24_5 = c.flags.b24_5 && ((c.pk24 - p15) / c.pk24) * 100 >= 5.0;
      if (!h12_5 && !h24_4 && !h24_5) continue;

      const entryIdx = idx0 + 15;
      const entryRef = perp1m[entryIdx][1];
      const usePeak = (h24_5 || h24_4) ? c.pk24 : c.pk12;
      const sl005 = usePeak * 1.005;
      const slDistPct = ((sl005 - entryRef) / entryRef) * 100;
      if (!(slDistPct > 0)) continue;

      const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const s = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const rO = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });
      const sO = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });

      let maePct = 0;
      for (let j = entryIdx; j < perp1m.length && perp1m[j][0] <= r.exitTs; j++) {
        const adv = ((perp1m[j][2] - entryRef) / entryRef) * 100;
        if (adv > maePct) maePct = adv;
      }

      pool.push({
        sym, entryTs: perp1m[entryIdx][0], slDistPct, maePct,
        c12: c.c12, c24: c.c24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore, fundPct: fp,
        h12_5, h24_4, h24_5,
        tag: h24_5 ? '24h_-5%' : h24_4 ? '24h_-4%' : '12h_-5%',
        r, s, rO, sO
      });
    }
  });

  const isV2Core = (x) => x.ob >= 60 && x.vol >= 80 && x.mom < 95;
  const runCfg = (lbl, pred, cdH, endCutoff, useOrig = false) => {
    const raw = pool.filter((x) => x.entryTs < endCutoff && pred(x)).map((x) => useOrig ? { ...x, r: x.rO, s: x.sO } : x);
    const trades = applyCooldown(raw, cdH);
    const wR = simWallet(trades, 'r'), wS = simWallet(trades, 's');
    console.log(
      `  ${lbl.padEnd(32)} | n=${String(wR.n).padStart(2)} | WR:${wR.wr.toFixed(1)}% PF:${wR.pf.toFixed(2)}(S:${wS.pf.toFixed(2)}) | $1000 -> $${wR.endEq.toFixed(0).padStart(5)} (${wR.netUsd>=0?'+$':'-$'}${Math.abs(wR.netUsd).toFixed(0)}, ${wR.roi>=0?'+':''}${wR.roi.toFixed(1)}%) | Stress:${wS.roi>=0?'+':''}${wS.roi.toFixed(1)}% | DD:${wR.dd.toFixed(1)}%`
    );
    return wR;
  };

  console.log(`\n=== 100% UNSEEN 7-DAY BLIND TEST (2025-06-05 -> 2025-06-12 UTC) | ${((Date.now()-t0)/1000).toFixed(1)}s ===`);
  runCfg('Wallet K BASE (24h,-5%,12h CD)', (x) => isV2Core(x) && x.h24_5, 12, BLIND7_END);
  runCfg('COMBO B (24h,-4%|-5%,6h CD)',     (x) => isV2Core(x) && (x.h24_4 || x.h24_5), 6, BLIND7_END);
  const w7C = runCfg('COMBO C (12|24h,-4|-5%,6h CD)', (x) => isV2Core(x) && (x.h12_5 || x.h24_4 || x.h24_5), 6, BLIND7_END);
  runCfg('ORIG Control (+15,OB70,v70)',     (x) => x.c24 >= 15 && x.ob >= 70 && x.vol >= 70 && x.h24_5, 12, BLIND7_END, true);

  console.log(`\n=== 100% UNSEEN 24-DAY FULL JUNE 2025 BLIND (2025-06-05 -> 2025-06-29 UTC) ===`);
  runCfg('Wallet K BASE (24h,-5%,12h CD)', (x) => isV2Core(x) && x.h24_5, 12, BLIND24_END);
  runCfg('COMBO B (24h,-4%|-5%,6h CD)',     (x) => isV2Core(x) && (x.h24_4 || x.h24_5), 6, BLIND24_END);
  const w24C = runCfg('COMBO C (12|24h,-4|-5%,6h CD)', (x) => isV2Core(x) && (x.h12_5 || x.h24_4 || x.h24_5), 6, BLIND24_END);
  runCfg('ORIG Control (+15,OB70,v70)',     (x) => x.c24 >= 15 && x.ob >= 70 && x.vol >= 70 && x.h24_5, 12, BLIND24_END, true);

  console.log(`\n=== COMBO C TRADE LOG — FULL JUNE 2025 UNSEEN (${w24C.n} trades) ===`);
  if (!w24C.log.length) console.log('  (0 trades)');
  for (const t of w24C.log) {
    console.log(`  ${new Date(t.entryTs).toISOString().slice(0,16)}Z | ${t.sym.padEnd(14)} | ${t.tag.padEnd(7)} | c24:${t.c24.toFixed(0)}% OB:${t.ob.toFixed(0)} V:${t.vol.toFixed(0)} M:${t.mom.toFixed(0)} f:${t.fundPct.toFixed(4)}% | ${t.netPct>=0?'+':''}${t.netPct.toFixed(2)}% | ${t.pnl>=0?'+$':'-$'}${Math.abs(t.pnl).toFixed(2)} | ${t.exitReason}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
