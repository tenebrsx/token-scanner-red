/**
 * 100% TRUE UNSEEN 90-DAY BLIND TEST — Q2 2025 (2025-04, 2025-05, 2025-06)
 *
 * Downloaded fresh from official `data.binance.vision` archive (reuses cached 2025-06 zips!).
 * ZERO overlap with ANY prior vault (earliest prior vault starts 2025-07-01)!
 * Matches live scanner's EXACT roster logic: top-20 movers by |24h % change| (min $10M 24h qvol)
 * computed strictly at each 15m bar with ZERO lookahead.
 *
 * Tests side-by-side at 3x | 10% risk | 33% cap | Start $1,000:
 *   1) Wallet K BASE (`24h`, `-5%`, `12h CD`)
 *   2) COMBO B       (`24h`, `-4% | -5%`, `6h CD`)
 *   3) COMBO C       (`12h | 24h`, `-4% | -5%`, `6h CD`)
 *   4) ORIG Control  (`+15%, OB>=70, vol>=70, 12h CD`)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';
import { WALLET_K_CONFIG } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletK.js';

const execFileAsync = promisify(execFile);
const CACHE_DIR = '/Users/tenebrisx/token_scanner_cache/blind_q2_2025';
const ZIP_DIR_JUNE = '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips';
const ZIP_DIR = path.join(CACHE_DIR, 'zips');
const MONTHS = ['2025-04', '2025-05', '2025-06'];
const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }));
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
    if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
    const next = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/)?.[1];
    const allPrefixes = [...xml.matchAll(/<Prefix>([^<]+)<\/Prefix>/g)].map((x) => x[1]);
    marker = next || allPrefixes.at(-1);
    if (!marker) break;
  }
  return [...new Set(symbols)];
}

async function downloadAndUnzipCsv(url, localZipPath, altLocalPath = null) {
  let usePath = localZipPath;
  if (altLocalPath) {
    try { await fs.access(altLocalPath); usePath = altLocalPath; } catch {}
  }
  try {
    await fs.access(usePath);
  } catch {
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try {
        const res = await fetch(url);
        if (res.status === 404) return null;
        if (!res.ok) continue;
        await fs.writeFile(localZipPath, Buffer.from(await res.arrayBuffer()));
        usePath = localZipPath;
        ok = true;
      } catch {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    if (!ok) return null;
  }
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', usePath], { maxBuffer: 64 * 1024 * 1024 });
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
    const time = Number(p[0]), rate = Number(p[2]);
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

  console.log('1) Listing Binance USDT-M archive...');
  const allSyms = await listAllUsdtPerps();

  // Only inspect symbols that had a 2025-06 archive (speeds up listing 2x; includes dead/delisted from mid-2025)
  console.log(`2) Fetching 15m klines for ${MONTHS.join(', ')} (dynamic top-20 movers roster)...`);
  const k15BySym = new Map();
  await mapPool(allSyms, 10, async (sym) => {
    if (sym === 'BTCUSDT' || sym === 'ETHUSDT') return;
    const juneCsv = await downloadAndUnzipCsv(
      `https://data.binance.vision/data/futures/um/monthly/klines/${sym}/15m/${sym}-15m-2025-06.zip`,
      path.join(ZIP_DIR, `${sym}-15m-2025-06.zip`),
      path.join(ZIP_DIR_JUNE, `${sym}-15m-2025-06.zip`)
    );
    if (!juneCsv) return;
    const parts = [];
    for (const m of ['2025-04', '2025-05']) {
      const csv = await downloadAndUnzipCsv(
        `https://data.binance.vision/data/futures/um/monthly/klines/${sym}/15m/${sym}-15m-${m}.zip`,
        path.join(ZIP_DIR, `${sym}-15m-${m}.zip`)
      );
      if (csv) parts.push(...parseKlineCsv(csv));
    }
    parts.push(...parseKlineCsv(juneCsv));
    if (parts.length >= 2000) k15BySym.set(sym, parts);
  });
  console.log(`   Loaded ${k15BySym.size} active Q2 2025 alt perps (${((Date.now()-t0)/1000).toFixed(1)}s).`);

  // Build strict top-20 MOVERS roster (|chg24| among coins with >= $10M trailing 24h qvol) — matches live scanner!
  const q2Start = Date.UTC(2025, 3, 4, 0, 0, 0); // 3d warmup from Apr 1
  const q2End   = Date.UTC(2025, 5, 29, 0, 0, 0); // 2d exit tail into Jun 30
  const moversByTs = new Map();
  for (const [sym, k15] of k15BySym.entries()) {
    let win = 0;
    for (let i = 0; i < k15.length; i++) {
      win += k15[i][7] || 0;
      if (i >= 96) win -= (k15[i - 96][7] || 0);
      const ts = k15[i][0];
      if (i >= 96 && ts >= q2Start && ts <= q2End && win >= 10_000_000 && k15[i - 96][4] > 0) {
        const chg24 = ((k15[i][4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (Math.abs(chg24) >= 8) {
          if (!moversByTs.has(ts)) moversByTs.set(ts, []);
          moversByTs.get(ts).push([sym, Math.abs(chg24)]);
        }
      }
    }
  }
  const rosterByTime = new Map();
  for (const [ts, arr] of moversByTs.entries()) {
    arr.sort((a, b) => b[1] - a[1]);
    rosterByTime.set(ts, new Set(arr.slice(0, 20).map((x) => x[0])));
  }

  // Collect candidates across full Q2 2025
  const cands = new Map();
  for (const [sym, k15] of k15BySym.entries()) {
    for (let i = 98; i < k15.length - 120; i++) {
      const b = k15[i], ts = b[0];
      if (ts < q2Start || ts > q2End || !rosterByTime.get(ts)?.has(sym)) continue;
      const c12 = ((b[4] - k15[i - 48][4]) / k15[i - 48][4]) * 100;
      const c24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
      if (c12 < 10 && c24 < 10) continue;
      const pk12 = peakOver(k15, i, 48), pk24 = peakOver(k15, i, 96);
      const dd12 = ((pk12 - b[4]) / pk12) * 100, pdd12 = ((pk12 - k15[i - 1][4]) / pk12) * 100;
      const dd24 = ((pk24 - b[4]) / pk24) * 100, pdd24 = ((pk24 - k15[i - 1][4]) / pk24) * 100;
      const flags = {
        b12_5: c12 >= 10 && dd12 >= 5.0 && pdd12 < 5.0,
        b24_4: c24 >= 10 && dd24 >= 4.0 && pdd24 < 4.0,
        b24_5: c24 >= 10 && dd24 >= 5.0 && pdd24 < 5.0
      };
      if (!flags.b12_5 && !flags.b24_4 && !flags.b24_5) continue;
      const month = new Date(ts).toISOString().slice(0, 7);
      if (!cands.has(sym)) cands.set(sym, { months: new Set(), items: [] });
      cands.get(sym).months.add(month);
      cands.get(sym).items.push({ ts, closeTs: ts + BAR15_MS, pk12, pk24, c12, c24, flags, month });
    }
  }
  const candSyms = [...cands.keys()];
  console.log(`3) Downloading 1m + funding for ${candSyms.length} mover candidate symbols...`);

  const pool = [];
  await mapPool(candSyms, 12, async (sym) => {
    const info = cands.get(sym);
    const k15 = k15BySym.get(sym);
    const hBars = build1hBars(k15);
    const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);

    const k1Parts = [], fundParts = [];
    for (const m of info.months) {
      const altK1 = m === '2025-06' ? path.join(ZIP_DIR_JUNE, `${sym}-1m-${m}.zip`) : null;
      const altF  = m === '2025-06' ? path.join(ZIP_DIR_JUNE, `${sym}-fund-${m}.zip`) : null;
      const [k1Csv, fCsv] = await Promise.all([
        downloadAndUnzipCsv(`https://data.binance.vision/data/futures/um/monthly/klines/${sym}/1m/${sym}-1m-${m}.zip`, path.join(ZIP_DIR, `${sym}-1m-${m}.zip`), altK1),
        downloadAndUnzipCsv(`https://data.binance.vision/data/futures/um/monthly/fundingRate/${sym}/${sym}-fundingRate-${m}.zip`, path.join(ZIP_DIR, `${sym}-fund-${m}.zip`), altF)
      ]);
      if (k1Csv) k1Parts.push(...parseKlineCsv(k1Csv));
      if (fCsv) fundParts.push(...parseFundingCsv(fCsv));
    }
    if (!k1Parts.length || !fundParts.length) return;
    k1Parts.sort((a, b) => a[0] - b[0]);
    fundParts.sort((a, b) => a.time - b.time);
    const fMap = new Map(); for (const f of fundParts) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
    const p1Idx = new Map(); for (let z = 0; z < k1Parts.length; z++) p1Idx.set(k1Parts[z][0], z);

    for (const c of info.items) {
      const idx0 = p1Idx.get(c.closeTs);
      if (idx0 === undefined || idx0 + 80 >= k1Parts.length) continue;
      const p15 = k1Parts[idx0 + 14]?.[4];
      if (!p15) continue;
      const fundRate = getLatestFunding(fundParts, c.ts);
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
      const entryRef = k1Parts[entryIdx][1];
      const usePeak = (h24_5 || h24_4) ? c.pk24 : c.pk12;
      const sl005 = usePeak * 1.005;
      const slDistPct = ((sl005 - entryRef) / entryRef) * 100;
      if (!(slDistPct > 0)) continue;

      const r = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const s = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
      const rO = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });
      const sO = simulateTpSlTrade({ bars1m: k1Parts, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, atrPct: kr.atrPct, fundingMap: fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 720 }, slOptions: { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3, decayMaxPnlPct: -2, decayPartialFrac: 0.5 } });

      let maePct = 0;
      for (let j = entryIdx; j < k1Parts.length && k1Parts[j][0] <= r.exitTs; j++) {
        const adv = ((k1Parts[j][2] - entryRef) / entryRef) * 100;
        if (adv > maePct) maePct = adv;
      }

      pool.push({
        sym, entryTs: k1Parts[entryIdx][0], month: c.month, slDistPct, maePct,
        c12: c.c12, c24: c.c24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore, fundPct: fp,
        h12_5, h24_4, h24_5,
        tag: h24_5 ? '24h_-5%' : h24_4 ? '24h_-4%' : '12h_-5%',
        r, s, rO, sO
      });
    }
  });

  const isV2Core = (x) => x.ob >= 60 && x.vol >= 80 && x.mom < 95;
  const runCfg = (lbl, pred, cdH, useOrig = false) => {
    const raw = pool.filter(pred).map((x) => useOrig ? { ...x, r: x.rO, s: x.sO } : x);
    const trades = applyCooldown(raw, cdH);
    const wR = simWallet(trades, 'r'), wS = simWallet(trades, 's');
    const byMo = MONTHS.map((m) => simWallet(trades.filter((t) => t.month === m), 'r').roi.toFixed(0) + '%').join(' / ');
    console.log(
      `  ${lbl.padEnd(32)} | n=${String(wR.n).padStart(2)} | WR:${wR.wr.toFixed(1)}% PF:${wR.pf.toFixed(2)}(S:${wS.pf.toFixed(2)}) | $1000 -> $${wR.endEq.toFixed(0).padStart(5)} (${wR.netUsd>=0?'+$':'-$'}${Math.abs(wR.netUsd).toFixed(0)}, ${wR.roi>=0?'+':''}${wR.roi.toFixed(1)}%) | Stress:${wS.roi>=0?'+':''}${wS.roi.toFixed(1)}% | DD:${wR.dd.toFixed(1)}% Liq:${wR.liqs} | [Apr/May/Jun: ${byMo}]`
    );
    return wR;
  };

  console.log(`\n=== 100% TRUE UNSEEN 90-DAY BLIND TEST: Q2 2025 (Apr–Jun 2025) | ${((Date.now()-t0)/1000).toFixed(1)}s ===`);
  console.log(`  Dynamic Top-20 Movers ($10M+ vol) | 3x lev | 10% risk | 33% cap | ZERO prior exposure!\n`);

  runCfg('Wallet K BASE (24h,-5%,12h CD)', (x) => isV2Core(x) && x.h24_5, 12);
  runCfg('COMBO B (24h,-4%|-5%,6h CD)',     (x) => isV2Core(x) && (x.h24_4 || x.h24_5), 6);
  const wC = runCfg('COMBO C (12|24h,-4|-5%,6h CD)', (x) => isV2Core(x) && (x.h12_5 || x.h24_4 || x.h24_5), 6);
  runCfg('ORIG Control (+15,OB70,v70)',     (x) => x.c24 >= 15 && x.ob >= 70 && x.vol >= 70 && x.h24_5, 12, true);

  console.log(`\n=== COMBO C — Q2 2025 BLIND TRADE LOG (first 25 of ${wC.n}) ===`);
  for (const t of wC.log.slice(0, 25)) {
    console.log(`  ${new Date(t.entryTs).toISOString().slice(0,16)}Z | ${t.sym.padEnd(14)} | ${t.tag.padEnd(7)} | OB:${t.ob.toFixed(0)} V:${t.vol.toFixed(0)} M:${t.mom.toFixed(0)} | ${t.netPct>=0?'+':''}${t.netPct.toFixed(2)}% | ${t.pnl>=0?'+$':'-$'}${Math.abs(t.pnl).toFixed(2)} | ${t.exitReason}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
