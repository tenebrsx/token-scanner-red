/**
 * Downloads complete point-in-time Binance USDT-M perp 1h archive (`2021-01` -> `2024-12`)
 * — zero survivorship bias (includes delisted/collapsed coins: LUNAUSDT, FTTUSDT, SRMUSDT, etc.!).
 *
 * Uses S3 prefix listing per symbol so we only download zips that actually exist (zero 404 storm!),
 * extracts compact OHLCV+quoteVol arrays directly to:
 *   `/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h/{SYMBOL}.json`
 * (~25-40 MB total on disk, loads in ~3 seconds for ALL future 6-year backtests!).
 * Resumable: skips symbols whose `.json` already exists.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const OUT_ROOT = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h';
const OUT_K1H = path.join(OUT_ROOT, 'klines1h');
const TMP_ZIPS = path.join(OUT_ROOT, 'tmp_zips');
const MIN_MONTH = '2021-01';
const MAX_MONTH = '2024-12';

async function fetchTextRetry(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.text();
      if (res.status === 404) return '';
    } catch {}
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return '';
}

async function fetchBufRetry(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 404) return null;
    } catch {}
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return null;
}

async function mapPool(items, concurrency, fn) {
  let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const i = idx++;
      await fn(items[i], i);
    }
  }));
}

async function listAllUsdtPerps() {
  const symbols = [];
  let marker = '';
  while (true) {
    const url = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix=data/futures/um/monthly/klines/${marker ? `&marker=${encodeURIComponent(marker)}` : ''}&max-keys=1000`;
    const xml = await fetchTextRetry(url);
    if (!xml) throw new Error('S3 root listing failed');
    const matches = [...xml.matchAll(/<Prefix>data\/futures\/um\/monthly\/klines\/([A-Z0-9]+USDT)\/<\/Prefix>/g)];
    for (const m of matches) symbols.push(m[1]);
    if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
    const next = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/)?.[1];
    const allPrefixes = [...xml.matchAll(/<Prefix>([^<]+)<\/Prefix>/g)].map((x) => x[1]);
    marker = next || allPrefixes.at(-1);
    if (!marker) break;
  }
  // Exclude obvious stablecoin-only / index junk? Keep real perps (filter stables in analysis!)
  return [...new Set(symbols)].sort();
}

async function listSymbolMonths(sym) {
  const url = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?prefix=data/futures/um/monthly/klines/${sym}/1h/&max-keys=1000`;
  const xml = await fetchTextRetry(url, 3);
  if (!xml) return [];
  const keys = [...xml.matchAll(/<Key>(data\/futures\/um\/monthly\/klines\/[^<]+\.zip)<\/Key>/g)].map((m) => m[1]);
  const out = [];
  for (const k of keys) {
    const mm = k.match(/-1h-(\d{4}-\d{2})\.zip$/);
    if (!mm) continue;
    if (mm[1] >= MIN_MONTH && mm[1] <= MAX_MONTH) out.push({ month: mm[1], key: k });
  }
  return out.sort((a, b) => a.month.localeCompare(b.month));
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(OUT_K1H, { recursive: true });
  await fs.mkdir(TMP_ZIPS, { recursive: true });

  console.log('1) Listing all Binance USDT-M perp symbols (incl. delisted 2021-2024 coins)...');
  const allSyms = await listAllUsdtPerps();
  console.log(`   Found ${allSyms.length} total USDT symbols (${((Date.now() - t0) / 1000).toFixed(1)}s).`);

  console.log('2) Probing S3 for existing 2021-01 -> 2024-12 1h zips...');
  const targets = [];
  let probed = 0;
  await mapPool(allSyms, 14, async (sym) => {
    const outFile = path.join(OUT_K1H, `${sym}.json`);
    try { await fs.access(outFile); probed++; return; } catch {}
    const months = await listSymbolMonths(sym);
    if (months.length > 0) targets.push({ sym, months });
    probed++;
    if (probed % 150 === 0) process.stdout.write(`   probed ${probed}/${allSyms.length} (matched ${targets.length})...\n`);
  });

  const totalZips = targets.reduce((s, t) => s + t.months.length, 0);
  console.log(`   Matched ${targets.length} symbols with ${totalZips} monthly 1h zips (${((Date.now() - t0) / 1000).toFixed(1)}s).`);
  const hasLuna = targets.some((t) => t.sym === 'LUNAUSDT' || t.sym === 'LUNA2USDT');
  const hasFtt = targets.some((t) => t.sym === 'FTTUSDT');
  console.log(`   Delisted check: LUNA/LUNA2=${hasLuna}, FTT=${hasFtt}`);

  console.log('3) Downloading & parsing 1h zips into compact JSON...');
  let doneSyms = 0, doneZips = 0, failedZips = 0;
  await mapPool(targets, 10, async ({ sym, months }) => {
    const barMap = new Map();
    for (const { month, key } of months) {
      const buf = await fetchBufRetry(`https://data.binance.vision/${key}`, 4);
      if (!buf) { failedZips++; continue; }
      const zp = path.join(TMP_ZIPS, `${sym}-${month}.zip`);
      try {
        await fs.writeFile(zp, buf);
        const { stdout } = await execFileP('unzip', ['-p', zp], { maxBuffer: 8 * 1024 * 1024 });
        const lines = stdout.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line || line[0] < '0' || line[0] > '9') continue;
          const c = line.split(',');
          if (c.length < 8) continue;
          const ts = Number(c[0]);
          if (!Number.isFinite(ts)) continue;
          // [ts, open, high, low, close, volume, quoteVol]
          barMap.set(ts, [ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
        }
        doneZips++;
      } catch {
        failedZips++;
      } finally {
        try { await fs.unlink(zp); } catch {}
      }
    }
    const arr = [...barMap.values()].sort((a, b) => a[0] - b[0]);
    if (arr.length > 0) {
      await fs.writeFile(path.join(OUT_K1H, `${sym}.json`), JSON.stringify(arr));
    }
    doneSyms++;
    if (doneSyms % 40 === 0 || doneSyms === targets.length) {
      console.log(`   [${doneSyms}/${targets.length}] zips=${doneZips}/${totalZips} failed=${failedZips} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    }
  });

  try { await fs.rmdir(TMP_ZIPS); } catch {}
  console.log(`\nDONE! Saved ${doneSyms} symbols to ${OUT_K1H} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
