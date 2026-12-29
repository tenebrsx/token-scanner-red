/**
 * FRONTIER F5A: ZERO-SURVIVORSHIP DOWNLOAD OF `futures/um/monthly/klines/{sym}/1d`
 *               (includes exact `takerBuyQuoteVolume`, `trades`, `open/high/low/close/qv`!)
 *               FOR ALL 697+ BINANCE USDT-M CRYPTO PERPS (2021-01 -> 2026-11)!
 *
 * Uses binance_all_um_symbols_2026.json (935 S3 prefixes) minus non-crypto/stables,
 * or exact symbol set from our existing 697-symbol archive + exact active months!
 * Saves compact `[ts, o, h, l, c, qv, trades, tbQuote]` JSONs to frontier_data/all697_perp_1d/.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const OUT_DIR = '/Users/tenebrisx/token_scanner_cache/frontier_data/all697_perp_1d';
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const NON_CRYPTO_RE = /(STOCK|ETF|XAU|XAG|WTI|BRENT|EUR|GBP|JPY|AUD|CAD|CHF|NZD|CNH|KRW|TRY|BRL|MXN|ZAR|INR|SPY|QQQ|AAPL|NVDA|TSLA|MSFT|AMZN|META|GOOG|AMD|INTC|NFLX|PLTR|COIN|MSTR|HOOD|BABA|JD|NIO|TSM|MU|AVGO|ARM|SMCI|ASML|DIS|JPM|BA|KO|WMT|COST|LLY|UNH|XOM|CVX|GLD|SLV|OIL|GAS|NG|CORN|WHEAT|SOY|GOLD|SILVER|COPPER|PLAT|PALL|SPX|NDX|DJI|NKY|HSI|DAX|FTSE|VIX|TLT|IWM|ARKK|SQQQ|TQQQ|SOXL|SOXS|SKHYNIX|ANTHROPIC|OPENAI|SPACEX|STRIPE)/i;

// Gather ALL crypto symbols we know from local 697-symbol archive!
const SOURCES = [
  '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h',
  '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/klines15m',
];
const H1_ZIPS = [
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips',
];

async function gatherSyms() {
  const set = new Set();
  for (const d of SOURCES) {
    try { for (const f of await fs.readdir(d)) if (f.endsWith('.json')) set.add(f.replace('.json', '')); } catch {}
  }
  for (const d of H1_ZIPS) {
    try { for (const f of await fs.readdir(d)) if (f.includes('-15m-') && f.endsWith('.zip')) set.add(f.split('-15m-')[0]); } catch {}
  }
  // Also merge binance_all_um_symbols_2026.json to make sure ZERO delisted/obscure crypto perps are missed!
  try {
    const allUm = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/binance_all_um_symbols_2026.json', 'utf8'));
    for (const s of (Array.isArray(allUm) ? allUm : (allUm.symbols || []))) {
      const sym = typeof s === 'string' ? s : s.symbol;
      if (sym && sym.endsWith('USDT') && !NON_CRYPTO_RE.test(sym)) set.add(sym);
    }
  } catch {}
  return [...set].filter(s => s.endsWith('USDT') && !STABLES.has(s) && !/[^\x00-\x7F]/.test(s)).sort();
}

function allMonths() {
  const out = [];
  for (let y = 2021; y <= 2026; y++) for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
}

async function unzipCsv(buf) {
  const tmp = path.join('/tmp', `f5_${process.pid}_${Math.random().toString(36).slice(2)}.zip`);
  await fs.writeFile(tmp, buf);
  try {
    const { stdout } = await execFileP('unzip', ['-p', tmp], { maxBuffer: 2 * 1024 * 1024 });
    const rows = [];
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const p = line.split(',');
      let ts = Number(p[0]); if (!Number.isFinite(ts) || ts <= 0) continue;
      if (ts > 1e14) ts = Math.floor(ts / 1000);
      rows.push([ts, +p[1], +p[2], +p[3], +p[4], +p[7], +p[8], +p[10]]);
    }
    return rows;
  } finally { await fs.unlink(tmp).catch(() => {}); }
}

// Fast copy from t85_perp_1d if already downloaded!
async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const t85Dir = '/Users/tenebrisx/token_scanner_cache/frontier_data/t85_perp_1d';
  const syms = await gatherSyms();
  console.log(`=== F5A: Downloading zero-survivorship 1d taker-flow for ${syms.length} USDT-M crypto perps ===`);
  const months = allMonths();
  let done = 0, saved = 0, copied = 0;
  const idxRef = { i: 0 };

  await Promise.all(Array.from({ length: 16 }, async () => {
    while (idxRef.i < syms.length) {
      const s = syms[idxRef.i++];
      const outP = path.join(OUT_DIR, `${s}.json`);
      try { if ((await fs.stat(outP)).size > 20) { done++; saved++; continue; } } catch {}
      // Copy from t85 if available
      try {
        const src = path.join(t85Dir, `${s}.json`);
        if ((await fs.stat(src)).size > 20) {
          await fs.copyFile(src, outP);
          done++; saved++; copied++; continue;
        }
      } catch {}
      const map = new Map();
      // Check monthly zips in batches of 18 (tiny ~500B each, S3 handles high concurrency effortlessly!)
      for (let k = 0; k < months.length; k += 18) {
        const batch = months.slice(k, k + 18);
        await Promise.all(batch.map(async ym => {
          const url = `https://data.binance.vision/data/futures/um/monthly/klines/${s}/1d/${s}-1d-${ym}.zip`;
          try {
            const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
            if (!r.ok) return;
            const buf = Buffer.from(await r.arrayBuffer());
            for (const row of await unzipCsv(buf)) map.set(row[0], row);
          } catch {}
        }));
      }
      if (map.size > 0) {
        await fs.writeFile(outP, JSON.stringify([...map.values()].sort((a, b) => a[0] - b[0])));
        saved++;
      }
      done++;
      if (done % 50 === 0 || done === syms.length) console.log(`[F5A] ${done}/${syms.length} (saved=${saved}, copied=${copied}, last=${s}:${map.size}d)`);
    }
  }));
  console.log(`=== F5A COMPLETE: ${saved}/${syms.length} symbols saved ===`);
}
main().catch(e => { console.error(e); process.exit(1); });
