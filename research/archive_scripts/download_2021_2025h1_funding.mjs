/**
 * Downloads exact Binance USDT-M monthly `fundingRate` archives (`2021-01` -> `2025-06`)
 * for all 395 symbols in `archive_2021_2024_1h/klines1h` (~1 KB zips -> ~11 MB total!).
 * Saves compact `[[tsMs, rate], ...]` JSON to:
 *   `/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding/{SYMBOL}.json`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const K1H_DIR = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const OUT_DIR = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const TMP_DIR = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding/_tmp';
const MIN_MONTH = '2021-01';
const MAX_MONTH = '2025-06';

async function fetchTextRetry(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.text();
      if (res.status === 404) return '';
    } catch {}
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  return '';
}

async function fetchBufRetry(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 404) return null;
    } catch {}
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  return null;
}

async function mapPool(items, concurrency, fn) {
  let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; await fn(items[i], i); }
  }));
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(TMP_DIR, { recursive: true });

  const syms = (await fs.readdir(K1H_DIR))
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace('.json', ''))
    .sort();
  console.log(`Downloading 2021-01 -> 2025-06 fundingRate for ${syms.length} symbols...`);

  let done = 0, zipsOk = 0, zipsFail = 0;
  await mapPool(syms, 14, async (sym) => {
    const outFile = path.join(OUT_DIR, `${sym}.json`);
    try { await fs.access(outFile); done++; return; } catch {}

    const listUrl = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?prefix=data/futures/um/monthly/fundingRate/${sym}/&max-keys=1000`;
    const xml = await fetchTextRetry(listUrl, 3);
    const keys = [...xml.matchAll(/<Key>(data\/futures\/um\/monthly\/fundingRate\/[^<]+\.zip)<\/Key>/g)]
      .map((m) => m[1])
      .filter((k) => {
        const mm = k.match(/-fundingRate-(\d{4}-\d{2})\.zip$/);
        return mm && mm[1] >= MIN_MONTH && mm[1] <= MAX_MONTH;
      })
      .sort();

    const map = new Map();
    for (const k of keys) {
      const buf = await fetchBufRetry(`https://data.binance.vision/${k}`, 3);
      if (!buf) { zipsFail++; continue; }
      const zp = path.join(TMP_DIR, `${path.basename(k)}`);
      try {
        await fs.writeFile(zp, buf);
        const { stdout } = await execFileP('unzip', ['-p', zp], { maxBuffer: 2 * 1024 * 1024 });
        for (const line of stdout.split('\n')) {
          if (!line || line[0] < '0' || line[0] > '9') continue;
          const c = line.split(',');
          if (c.length < 3) continue;
          const ts = Number(c[0]);
          const rate = Number(c[2]);
          if (Number.isFinite(ts) && Number.isFinite(rate)) {
            map.set(Math.round(ts / 60_000) * 60_000, rate);
          }
        }
        zipsOk++;
      } catch {
        zipsFail++;
      } finally {
        try { await fs.unlink(zp); } catch {}
      }
    }
    const arr = [...map.entries()].sort((a, b) => a[0] - b[0]);
    await fs.writeFile(outFile, JSON.stringify(arr));
    done++;
    if (done % 50 === 0 || done === syms.length) {
      console.log(`  [${done}/${syms.length}] zipsOk=${zipsOk} fail=${zipsFail} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    }
  });
  try { await fs.rmdir(TMP_DIR); } catch {}
  console.log(`DONE! Saved ${done} symbol funding files in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
