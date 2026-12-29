/**
 * FRONTIER F0: Download genuinely orthogonal NON-OHLCV historical archives (2021-01 -> 2026-11)
 * Saves permanently to /Users/tenebrisx/token_scanner_cache/frontier_data/
 *
 * Datasets:
 *   1. Deribit BTC & ETH DVOL (daily options implied volatility, 2021-03 -> 2026-12)
 *   2. DefiLlama global stablecoin supply (daily minted USD liquidity, 2017 -> 2026)
 *   3. Alternative.me Fear & Greed Index (daily, 2018 -> 2026)
 *   4. FRED Macro CSVs: DFF (Fed Funds), DGS10 (10Y), VIXCLS (VIX), DTWEXBGS (Broad USD)
 *   5. Binance S3 Liquid-10 (2021-01 -> 2026-11, monthly zips -> compact 1h JSON):
 *        - premiumIndexKlines (exact perp-vs-index basis)
 *        - um/klines (perp quoteVol, trades, takerBuyQuoteVol = exact perp CVD!)
 *        - spot/klines (spot close, quoteVol, trades, takerBuyQuoteVol = exact spot CVD!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache/frontier_data';
const LIQUID_10 = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

async function ensureDir(d) { await fs.mkdir(d, { recursive: true }); }
async function exists(p) { try { const st = await fs.stat(p); return st.size > 20; } catch { return false; } }

async function fetchJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise(res => setTimeout(res, 1000 * (i + 1)));
    }
  }
}

async function fetchText(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise(res => setTimeout(res, 1000 * (i + 1)));
    }
  }
}

async function downloadDvol(currency) {
  const out = path.join(BASE, `dvol_${currency}.json`);
  if (await exists(out)) { console.log(`[SKIP] dvol_${currency}`); return; }
  const rows = new Map();
  // Deribit DVOL launched ~2021-03-24. Page backwards/forwards in 250-day windows.
  let start = Date.UTC(2021, 2, 1);
  const endAll = Date.UTC(2026, 11, 28);
  const step = 250 * 86_400_000;
  while (start < endAll) {
    const end = Math.min(endAll, start + step);
    const url = `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${currency}&start_timestamp=${start}&end_timestamp=${end}&resolution=1D`;
    try {
      const j = await fetchJson(url);
      const data = j?.result?.data || [];
      for (const bar of data) rows.set(bar[0], bar);
    } catch (e) {
      console.log(`[WARN] DVOL ${currency} ${new Date(start).toISOString().slice(0,10)}: ${e.message}`);
    }
    start = end + 86_400_000;
  }
  const sorted = [...rows.values()].sort((a, b) => a[0] - b[0]);
  await fs.writeFile(out, JSON.stringify(sorted));
  console.log(`[OK] dvol_${currency}: ${sorted.length} days (${sorted.length ? new Date(sorted[0][0]).toISOString().slice(0,10) + '..' + new Date(sorted[sorted.length-1][0]).toISOString().slice(0,10) : 'empty'})`);
}

async function downloadMacro() {
  // Stablecoins
  const scPath = path.join(BASE, 'defillama_stables.json');
  if (!(await exists(scPath))) {
    const sc = await fetchJson('https://stablecoins.llama.fi/stablecoincharts/all');
    const compact = sc.map(x => [Number(x.date) * 1000, Number(x.totalCirculatingUSD?.peggedUSD || x.totalCirculating?.peggedUSD || 0)]);
    await fs.writeFile(scPath, JSON.stringify(compact));
    console.log(`[OK] defillama_stables: ${compact.length} days`);
  }
  // USDT & USDC separately (risk-on vs regulated onshore liquidity!)
  for (const [name, id] of [['usdt', 1], ['usdc', 2]]) {
    const p = path.join(BASE, `defillama_${name}.json`);
    if (await exists(p)) continue;
    try {
      const j = await fetchJson(`https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=${id}`);
      const compact = j.map(x => [Number(x.date) * 1000, Number(x.totalCirculatingUSD?.peggedUSD || x.totalCirculating?.peggedUSD || 0)]);
      await fs.writeFile(p, JSON.stringify(compact));
      console.log(`[OK] defillama_${name}: ${compact.length} days`);
    } catch (e) { console.log(`[WARN] defillama_${name}: ${e.message}`); }
  }
  // Fear & Greed
  const fngPath = path.join(BASE, 'fng.json');
  if (!(await exists(fngPath))) {
    const j = await fetchJson('https://api.alternative.me/fng/?limit=0&format=json');
    const compact = (j.data || []).map(x => [Number(x.timestamp) * 1000, Number(x.value)]).sort((a, b) => a[0] - b[0]);
    await fs.writeFile(fngPath, JSON.stringify(compact));
    console.log(`[OK] fng: ${compact.length} days`);
  }
  // FRED CSVs
  for (const id of ['DFF', 'DGS10', 'VIXCLS', 'DTWEXBGS']) {
    const p = path.join(BASE, `fred_${id}.csv`);
    if (await exists(p)) continue;
    try {
      const txt = await fetchText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`);
      await fs.writeFile(p, txt);
      const lines = txt.trim().split('\n');
      console.log(`[OK] fred_${id}: ${lines.length - 1} rows (last: ${lines[lines.length - 1]})`);
    } catch (e) { console.log(`[WARN] fred_${id}: ${e.message}`); }
  }
}

function months2021to2026() {
  const out = [];
  for (let y = 2021; y <= 2026; y++) {
    const maxM = y === 2026 ? 11 : 12;
    for (let m = 1; m <= maxM; m++) {
      out.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }
  return out;
}

async function unzipAndParseZipBuffer(buf, mode) {
  const tmpZip = path.join('/tmp', `bs3_${process.pid}_${Math.random().toString(36).slice(2)}.zip`);
  await fs.writeFile(tmpZip, buf);
  try {
    const { stdout } = await execFileP('unzip', ['-p', tmpZip], { maxBuffer: 20 * 1024 * 1024 });
    const rows = [];
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const p = line.split(',');
      let ts = Number(p[0]);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      // Spot 2025+ switched to microseconds!
      if (ts > 1e14) ts = Math.floor(ts / 1000);
      if (mode === 'prem') {
        // [ts, open, high, low, close]
        rows.push([ts, +p[1], +p[2], +p[3], +p[4]]);
      } else {
        // [ts, open, high, low, close, vol, qv, trades, tbBase, tbQuote]
        rows.push([ts, +p[1], +p[2], +p[3], +p[4], +p[5], +p[7], +p[8], +p[9], +p[10]]);
      }
    }
    return rows;
  } finally {
    await fs.unlink(tmpZip).catch(() => {});
  }
}

async function downloadLiquid10Kind(kind, urlFn, mode) {
  const dir = path.join(BASE, kind);
  await ensureDir(dir);
  const months = months2021to2026();
  const tasks = [];
  for (const sym of LIQUID_10) {
    tasks.push((async () => {
      const outPath = path.join(dir, `${sym}.json`);
      if (await exists(outPath)) { console.log(`[SKIP] ${kind}/${sym}`); return; }
      const map = new Map();
      let ok = 0, miss = 0;
      // Fetch 6 months concurrently per symbol
      for (let i = 0; i < months.length; i += 6) {
        const batch = months.slice(i, i + 6);
        await Promise.all(batch.map(async ym => {
          const url = urlFn(sym, ym);
          try {
            const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
            if (r.status === 404) { miss++; return; }
            if (!r.ok) { miss++; return; }
            const buf = Buffer.from(await r.arrayBuffer());
            const rows = await unzipAndParseZipBuffer(buf, mode);
            for (const row of rows) map.set(row[0], row);
            ok++;
          } catch { miss++; }
        }));
      }
      const sorted = [...map.values()].sort((a, b) => a[0] - b[0]);
      await fs.writeFile(outPath, JSON.stringify(sorted));
      console.log(`[OK] ${kind}/${sym}: ${sorted.length}h (${ok}m ok, ${miss}m miss)`);
    })());
  }
  await Promise.all(tasks);
}

async function main() {
  await ensureDir(BASE);
  console.log('=== FRONTIER F0: Downloading orthogonal non-OHLCV historical archives ===');
  await Promise.all([
    downloadDvol('BTC'),
    downloadDvol('ETH'),
    downloadMacro()
  ]);
  await downloadLiquid10Kind(
    'l10_premium_1h',
    (s, ym) => `https://data.binance.vision/data/futures/um/monthly/premiumIndexKlines/${s}/1h/${s}-1h-${ym}.zip`,
    'prem'
  );
  await downloadLiquid10Kind(
    'l10_perp_flow_1h',
    (s, ym) => `https://data.binance.vision/data/futures/um/monthly/klines/${s}/1h/${s}-1h-${ym}.zip`,
    'flow'
  );
  await downloadLiquid10Kind(
    'l10_spot_flow_1h',
    (s, ym) => `https://data.binance.vision/data/spot/monthly/klines/${s}/1h/${s}-1h-${ym}.zip`,
    'flow'
  );
  console.log('=== FRONTIER F0 COMPLETE ===');
}

main().catch(e => { console.error(e); process.exit(1); });
