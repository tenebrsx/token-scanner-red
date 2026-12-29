/**
 * Discover ALL USDT-M perp symbols on data.binance.vision S3 and identify every symbol
 * listed in 2025-01 -> 2026-11 missing from our local `token_scanner_2026_h1` cache!
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_LIST = '/Users/tenebrisx/token_scanner_cache/binance_all_um_symbols_2026.json';
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/klines15m',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/klines15m'
];

async function listAllPrefixes() {
  const syms = [];
  let marker = '';
  for (let page = 0; page < 20; page++) {
    const url = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/?prefix=data/futures/um/monthly/klines/&delimiter=/&max-keys=1000${marker ? `&marker=${encodeURIComponent(marker)}` : ''}`;
    const xml = await (await fetch(url)).text();
    const matches = [...xml.matchAll(/<Prefix>data\/futures\/um\/monthly\/klines\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]);
    syms.push(...matches);
    const trunc = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const nm = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/)?.[1];
    if (!trunc || !nm) break;
    marker = nm;
  }
  return syms.filter((s) => s.endsWith('USDT'));
}

async function main() {
  const allUsdt = await listAllPrefixes();
  const haveOld = new Set((await fs.readdir(ARCH_K1H)).map((f) => f.replace('.json', '')));
  const have26 = new Set();
  for (const d of VAULTS) {
    try { for (const f of await fs.readdir(d)) if (f.endsWith('.json')) have26.add(f.replace('.json', '')); } catch {}
  }
  const missingFromBoth = allUsdt.filter((s) => !haveOld.has(s) && !have26.has(s));
  console.log(`S3 total USDT-M perp symbols: ${allUsdt.length}`);
  console.log(`In 2021-24 archive: ${haveOld.size} | In 2025-26 vaults: ${have26.size}`);
  console.log(`MISSING brand-new symbols (never in our 2021-26 cache!): ${missingFromBoth.length}`);
  console.log('Sample missing:', missingFromBoth.slice(0, 30).join(', '));
  await fs.writeFile(OUT_LIST, JSON.stringify({ allUsdt, missingFromBoth }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
