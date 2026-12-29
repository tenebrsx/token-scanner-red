/**
 * MEGA 7-YEAR ZERO-SURVIVORSHIP S3 SYNC (`2020-01-01 -> 2026-12-26`)
 *
 * 1. Filters all 935 S3 USDT-M perps through `isExcludedResMomSymbol` (no stocks/ETFs/gold/oil/stables).
 * 2. Lists available S3 months in 1 XML request per symbol (zero wasted 404 storms!).
 * 3. Merges existing `all697_perp_1d` (`2021-01..2026-11`) with:
 *      - ALL UNSEEN `2020-01..2020-12` monthly 1d klines + fundingRate
 *      - ALL UNSEEN `2026-12-01..2026-12-26` daily 1d klines (and `2026-11` monthly where needed)
 *      - ALL MISSING delisted / newly-launched crypto perps across 2020-2026!
 * 4. Saves compact JSON under `~/token_scanner_cache/mega_7y/` (<100 MB total).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_OLD = `${BASE}/frontier_data/all697_perp_1d`;
const OUT_DIR = `${BASE}/mega_7y`;
const OUT_1D = `${OUT_DIR}/1d`;
const OUT_FUND = `${OUT_DIR}/funding`;
const SYMS_FILE = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/s3_all_usdt_syms.json';

const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000;

async function unzipUrl(url, tag) {
  for (let a = 0; a < 2; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (r.status === 404) return null;
      if (!r.ok) continue;
      const tmp = path.join(os.tmpdir(), `m7_${tag}_${process.pid}_${Math.random().toString(36).slice(2,7)}.zip`);
      await fs.writeFile(tmp, Buffer.from(await r.arrayBuffer()));
      const { stdout } = await execFileP('unzip', ['-p', tmp], { maxBuffer: 8 * 1024 * 1024 });
      await fs.unlink(tmp).catch(() => {});
      return stdout;
    } catch {}
  }
  return null;
}

async function listS3Files(prefix) {
  const keys = [];
  let token = '';
  for (let pg = 0; pg < 5; pg++) {
    const u = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?list-type=2&prefix=${encodeURIComponent(prefix)}&max-keys=1000${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    try {
      const xml = await (await fetch(u, { signal: AbortSignal.timeout(10_000) })).text();
      for (const m of xml.matchAll(/<Key>([^<]+\.zip)<\/Key>/g)) keys.push(m[1]);
      const nt = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
      if (xml.includes('<IsTruncated>true</IsTruncated>') && nt) token = nt[1]; else break;
    } catch { break; }
  }
  return keys;
}

function parseKlineRows(csv) {
  const out = [];
  for (const ln of csv.split('\n')) {
    if (!ln || ln[0] < '0' || ln[0] > '9') continue;
    const c = ln.split(',');
    if (c.length < 11) continue;
    out.push([Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[7]), Number(c[8]), Number(c[10])]);
  }
  return out;
}

function parseFundingRows(csv) {
  const out = [];
  for (const ln of csv.split('\n')) {
    if (!ln || ln[0] < '0' || ln[0] > '9') continue;
    const c = ln.split(',');
    if (c.length >= 3) {
      const ts = Number(c[0]), rt = Number(c[2]);
      if (Number.isFinite(ts) && Number.isFinite(rt)) out.push([Math.round(ts / HOUR_MS) * HOUR_MS, rt]);
    }
  }
  return out;
}

async function mapConc(items, conc, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(OUT_1D, { recursive: true });
  await fs.mkdir(OUT_FUND, { recursive: true });

  const allS3 = JSON.parse(await fs.readFile(SYMS_FILE, 'utf8'));
  const cryptoSyms = [...new Set(['BTCUSDT', ...allS3.filter((s) => !isExcludedResMomSymbol(s))])];
  const oldSet = new Set((await fs.readdir(P1D_OLD)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  const brandNew = cryptoSyms.filter(s => !oldSet.has(s));
  console.log(`S3 total: ${allS3.length} | Filtered crypto: ${cryptoSyms.length} | Already cached 2021-26: ${oldSet.size} | New/delisted crypto: ${brandNew.length}`);
  if (brandNew.length) console.log(`  New/delisted sample: ${brandNew.slice(0, 30).join(', ')}`);

  // Seed existing funding maps quickly
  const existingFund = new Map();
  const addF = (s, ts, r) => {
    if (!Number.isFinite(ts) || !Number.isFinite(r)) return;
    let m = existingFund.get(s); if (!m) { m = new Map(); existingFund.set(s, m); }
    m.set(Math.round(ts / HOUR_MS) * HOUR_MS, r);
  };
  for (const dir of [ARCH_FUND, UNSEEN_F]) {
    let fl = []; try { fl = (await fs.readdir(dir)).filter(x => x.endsWith('.json')); } catch { continue; }
    for (const f of fl) { const s=f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(dir,f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  }
  for (const dir of H2_VAULTS) {
    let fl = []; try { fl = (await fs.readdir(path.join(dir,'funding'))).filter(x => x.endsWith('.json')); } catch { continue; }
    for (const f of fl) { const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} }
  }

  // Enumerate dec 2026 days
  const decDays = [];
  for (let d = 1; d <= 26; d++) decDays.push(`2026-12-${String(d).padStart(2, '0')}`);

  let done = 0, added2020 = 0, addedBrandNew = 0, addedDec26 = 0;
  await mapConc(cryptoSyms, 10, async (sym) => {
    const outK = path.join(OUT_1D, `${sym}.json`);
    const outF = path.join(OUT_FUND, `${sym}.json`);
    let alreadyDone = false;
    try { await fs.access(outK); await fs.access(outF); alreadyDone = true; } catch {}
    if (alreadyDone) { done++; return; }

    const kMap = new Map();
    const fMap = existingFund.get(sym) || new Map();
    let isOld = oldSet.has(sym);
    let lastTs = 0;

    if (isOld) {
      try {
        const arr = JSON.parse(await fs.readFile(path.join(P1D_OLD, `${sym}.json`), 'utf8'));
        for (const r of arr) { kMap.set(r[0], r); if (r[0] > lastTs) lastTs = r[0]; }
      } catch { isOld = false; }
    }

    // List available monthly klines & funding only once per coin
    const kKeys = await listS3Files(`data/futures/um/monthly/klines/${sym}/1d/`);
    const fKeys = await listS3Files(`data/futures/um/monthly/fundingRate/${sym}/`);

    const wantKKeys = kKeys.filter((k) => {
      const m = k.match(/(\d{4}-\d{2})\.zip$/); if (!m) return false;
      const ym = m[1];
      if (!isOld) return ym >= '2020-01' && ym <= '2026-11';
      return ym < '2021-01' || ym === '2026-11';
    });
    const wantFKeys = fKeys.filter((k) => {
      const m = k.match(/(\d{4}-\d{2})\.zip$/); if (!m) return false;
      const ym = m[1];
      if (!isOld) return ym >= '2020-01' && ym <= '2026-11';
      return ym < '2021-01' || ym >= '2026-10';
    });

    const has2020 = wantKKeys.some((k) => k.includes('2020-'));
    if (has2020) added2020++;
    if (!isOld && wantKKeys.length) addedBrandNew++;

    for (const k of wantKKeys) {
      const csv = await unzipUrl(`https://data.binance.vision/${k}`, `k_${sym}`);
      if (csv) for (const r of parseKlineRows(csv)) { kMap.set(r[0], r); if (r[0] > lastTs) lastTs = r[0]; }
    }
    for (const k of wantFKeys) {
      const csv = await unzipUrl(`https://data.binance.vision/${k}`, `f_${sym}`);
      if (csv) for (const [ts, rt] of parseFundingRows(csv)) fMap.set(ts, rt);
    }

    // Fetch Dec 2026 daily 1d klines ONLY for coins still trading in late 2026!
    if (lastTs >= Date.UTC(2026, 9, 1)) {
      let gotDec = false;
      await mapConc(decDays, 4, async (ds) => {
        const csv = await unzipUrl(`https://data.binance.vision/data/futures/um/daily/klines/${sym}/1d/${sym}-1d-${ds}.zip`, `d_${sym}_${ds}`);
        if (csv) for (const r of parseKlineRows(csv)) { kMap.set(r[0], r); gotDec = true; }
      });
      if (gotDec) addedDec26++;
    }

    const sortedK = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const sortedF = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    await fs.writeFile(outK, JSON.stringify(sortedK));
    await fs.writeFile(outF, JSON.stringify(sortedF));
    done++;
    if (done % 100 === 0 || done === cryptoSyms.length) {
      console.log(`  [${done}/${cryptoSyms.length}] elapsed ${((Date.now() - t0)/1000).toFixed(0)}s | 2020:${added2020} new:${addedBrandNew} dec26:${addedDec26}`);
    }
  });

  console.log(`=== MEGA 7Y SYNC COMPLETE in ${((Date.now() - t0)/1000).toFixed(1)}s | total=${done} 2020=${added2020} new=${addedBrandNew} dec26=${addedDec26} ===`);
}
main().catch((e) => { console.error(e); process.exit(1); });