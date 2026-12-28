/**
 * High-Fidelity Historical Archive (`data.binance.vision` S3)
 *
 * Downloads, caches, parses, and causally aligns (as-of <= minuteTs, ZERO lookahead!)
 * every free ultra-granular perpetual futures dataset published publicly on S3:
 *   1. `klines/1m`             — 1m OHLCV, quoteVolume, tradeCount, takerBuyBase & takerBuyQuote
 *   2. `markPriceKlines/1m`    — 1m mark price (exact perp liquidation & SL trigger basis)
 *   3. `indexPriceKlines/1m`   — 1m index price (exact perp-vs-spot basis)
 *   4. `premiumIndexKlines/1m` — 1m funding premium pressure
 *   5. `metrics` (5m)          — 5m OI (base & USD), whale acct/pos L/S, retail L/S, taker L/S
 *   6. `bookDepth` (30s)       — ±0.2%, ±1%, ±2%, ±3%, ±4%, ±5% cumulative L2 depth (base & USD)
 *
 * NOTE ON HONEST LIMITS:
 *   - `bookDepth` provides 30s cumulative percentage-band depth (2023-01 -> present), NOT
 *     resting price-level FIFO order-queue priority. For exact top-20 live L2 price levels
 *     and 1m OI going forward, use `src/engine/liveTape.js`.
 *   - S3 `metrics` rows are NOT sorted chronologically in the raw CSV; this parser sorts them
 *     strictly ascending by timestamp before joining.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const S3_BASE = 'https://data.binance.vision/data/futures/um/daily';
export const DEFAULT_HIRES_DIR = path.join(os.homedir(), 'token_scanner_cache', 'hires_s3');

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

export function parseS3KlinesCsv(csvText) {
  const out = [];
  for (const raw of csvText.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(',');
    if (c.length < 11) continue;
    const ts = Number(c[0]);
    if (!Number.isFinite(ts)) continue;
    out.push([
      ts,
      Number(c[1]),  // open
      Number(c[2]),  // high
      Number(c[3]),  // low
      Number(c[4]),  // close
      Number(c[5]),  // baseVol
      Number(c[7]),  // quoteVol
      Number(c[8]),  // tradeCount
      Number(c[9]),  // takerBuyBase
      Number(c[10])  // takerBuyQuote
    ]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

/**
 * Parses S3 5-minute `metrics` CSV and sorts strictly ascending by UTC timestamp.
 * Raw rows from Binance Vision are frequently out-of-order!
 */
export function parseS3MetricsCsv(csvText) {
  const out = [];
  for (const raw of csvText.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(',');
    if (c.length < 8) continue;
    const iso = c[0].replace(' ', 'T') + (c[0].endsWith('Z') ? '' : 'Z');
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) continue;
    out.push({
      ts,
      oiBase: Number(c[2]) || 0,
      oiUsd: Number(c[3]) || 0,
      topAcctLS: Number(c[4]) || 0,
      topPosLS: Number(c[5]) || 0,
      globalAcctLS: Number(c[6]) || 0,
      takerLS: Number(c[7]) || 0
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * Parses S3 30s `bookDepth` CSV (`timestamp,percentage,depth,notional`) and collapses
 * each snapshot timestamp into a compact object keyed by percentage band, plus computes
 * exact cumulative Order-Book Imbalance (OBI) at ±0.2%, ±1%, ±2%, ±5%.
 */
export function parseS3BookDepthCsv(csvText) {
  const byTs = new Map();
  for (const raw of csvText.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(',');
    if (c.length < 4) continue;
    const iso = c[0].replace(' ', 'T') + (c[0].endsWith('Z') ? '' : 'Z');
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) continue;
    const pct = Number(c[1]);
    const notional = Number(c[3]) || 0;
    let row = byTs.get(ts);
    if (!row) {
      row = {
        ts,
        b02: 0, b1: 0, b2: 0, b3: 0, b4: 0, b5: 0,
        a02: 0, a1: 0, a2: 0, a3: 0, a4: 0, a5: 0
      };
      byTs.set(ts, row);
    }
    if (pct === -0.2) row.b02 = notional;
    else if (pct === -1) row.b1 = notional;
    else if (pct === -2) row.b2 = notional;
    else if (pct === -3) row.b3 = notional;
    else if (pct === -4) row.b4 = notional;
    else if (pct === -5) row.b5 = notional;
    else if (pct === 0.2) row.a02 = notional;
    else if (pct === 1) row.a1 = notional;
    else if (pct === 2) row.a2 = notional;
    else if (pct === 3) row.a3 = notional;
    else if (pct === 4) row.a4 = notional;
    else if (pct === 5) row.a5 = notional;
  }

  const imb = (b, a) => (b + a > 0 ? (b - a) / (b + a) : 0);
  const snaps = [...byTs.values()].sort((x, y) => x.ts - y.ts);
  return snaps.map((r) => ({
    ts: r.ts,
    b02: r.b02, a02: r.a02,
    b1: r.b1, a1: r.a1,
    b2: r.b2, a2: r.a2,
    b5: r.b5, a5: r.a5,
    obi02: imb(r.b02, r.a02),
    obi1: imb(r.b1, r.a1),
    obi2: imb(r.b2, r.a2),
    obi5: imb(r.b5, r.a5)
  }));
}

/**
 * Downsamples 30s bookDepth snapshots to 1-minute (strictly last snapshot with ts <= mEndMs,
 * zero lookahead) as compact numeric tuples:
 *   [minOpenTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
 */
export function compactBookDepthTo1m(snaps) {
  const out = [];
  let lastMin = -1;
  for (const s of snaps) {
    const mTs = Math.floor(s.ts / MIN_MS) * MIN_MS;
    const tup = [mTs, Math.round(s.b02), Math.round(s.a02), Math.round(s.b1), Math.round(s.a1), Math.round(s.b5), Math.round(s.a5), Number(s.obi02.toFixed(4)), Number(s.obi1.toFixed(4)), Number(s.obi2.toFixed(4)), Number(s.obi5.toFixed(4))];
    if (mTs === lastMin && out.length) out[out.length - 1] = tup;
    else { out.push(tup); lastMin = mTs; }
  }
  return out;
}

function asOfSearch(sortedArr, targetTs, getTs) {
  let lo = 0, hi = sortedArr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (getTs(sortedArr[mid]) <= targetTs) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans;
}

/**
 * Builds strictly causal 1-minute frames joining ALL available S3 feeds:
 * every `metrics` (5m) and `bookDepth` (1m) field attached to minute `t` satisfies
 * `sample.ts <= minuteCloseTs`, guaranteeing ZERO lookahead!
 */
export function buildCausalMinuteTimeline({ klines1m = [], mark1m = [], index1m = [], premium1m = [], metrics5m = [], book1m = [] }) {
  const markMap = new Map(mark1m.map((k) => [k[0], k]));
  const idxMap = new Map(index1m.map((k) => [k[0], k]));
  const premMap = new Map(premium1m.map((k) => [k[0], k]));

  const frames = new Array(klines1m.length);
  for (let i = 0; i < klines1m.length; i++) {
    const k = klines1m[i];
    const ts = k[0];
    const closeTs = ts + MIN_MS - 1;

    const mk = markMap.get(ts);
    const ix = idxMap.get(ts);
    const pr = premMap.get(ts);
    const markClose = mk ? mk[4] : k[4];
    const indexClose = ix ? ix[4] : k[4];
    const premClose = pr ? pr[4] : 0;
    const basisBps = indexClose > 0 ? ((markClose - indexClose) / indexClose) * 10_000 : 0;

    const mi = asOfSearch(metrics5m, closeTs, (r) => r.ts);
    const met = mi >= 0 ? metrics5m[mi] : null;
    const met5 = mi >= 1 ? metrics5m[mi - 1] : null;
    const met15 = mi >= 3 ? metrics5m[mi - 3] : null;
    const met60 = mi >= 12 ? metrics5m[mi - 12] : null;

    const oiChg5mPct = met && met5 && met5.oiUsd > 0 ? ((met.oiUsd - met5.oiUsd) / met5.oiUsd) * 100 : 0;
    const oiChg15mPct = met && met15 && met15.oiUsd > 0 ? ((met.oiUsd - met15.oiUsd) / met15.oiUsd) * 100 : 0;
    const oiChg1hPct = met && met60 && met60.oiUsd > 0 ? ((met.oiUsd - met60.oiUsd) / met60.oiUsd) * 100 : 0;

    const bi = asOfSearch(book1m, closeTs, (r) => r[0]);
    const bk = bi >= 0 ? book1m[bi] : null;
    const bk5 = bi >= 5 ? book1m[bi - 5] : null;
    const bidPull5mPct = bk && bk5 && bk5[3] > 0 ? ((bk[3] - bk5[3]) / bk5[3]) * 100 : 0;
    const askPull5mPct = bk && bk5 && bk5[4] > 0 ? ((bk[4] - bk5[4]) / bk5[4]) * 100 : 0;

    frames[i] = {
      ts,
      o: k[1], h: k[2], l: k[3], c: k[4],
      v: k[5], qv: k[6], trades: k[7], tbv: k[8], tbq: k[9],
      takerImb1m: k[6] > 0 ? (2 * k[9] - k[6]) / k[6] : 0,
      markH: mk ? mk[2] : k[2],
      markL: mk ? mk[3] : k[3],
      markC: markClose,
      indexC: indexClose,
      premiumC: premClose,
      basisBps,
      hasMetrics: Boolean(met),
      oiUsd: met ? met.oiUsd : 0,
      oiChg5mPct,
      oiChg15mPct,
      oiChg1hPct,
      topAcctLS: met ? met.topAcctLS : 1,
      topPosLS: met ? met.topPosLS : 1,
      globalAcctLS: met ? met.globalAcctLS : 1,
      takerLS5m: met ? met.takerLS : 1,
      hasBook: Boolean(bk),
      bid02Usd: bk ? bk[1] : 0,
      ask02Usd: bk ? bk[2] : 0,
      bid1Usd: bk ? bk[3] : 0,
      ask1Usd: bk ? bk[4] : 0,
      bid5Usd: bk ? bk[5] : 0,
      ask5Usd: bk ? bk[6] : 0,
      obi02: bk ? bk[7] : 0,
      obi1: bk ? bk[8] : 0,
      obi2: bk ? bk[9] : 0,
      obi5: bk ? bk[10] : 0,
      bidPull5mPct,
      askPull5mPct
    };
  }
  return frames;
}

async function downloadAndUnzip(url, tmpKey) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  const tmpFile = path.join(os.tmpdir(), `hires_${tmpKey}_${process.pid}_${Math.random().toString(36).slice(2)}.zip`);
  await fs.writeFile(tmpFile, buf);
  try {
    const { stdout } = await execFileP('unzip', ['-p', tmpFile], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}

export async function syncSymbolDay(symbol, dayStr, { cacheDir = DEFAULT_HIRES_DIR, includeBook = true } = {}) {
  const sym = symbol.toUpperCase();
  const outDir = path.join(cacheDir, sym);
  const outFile = path.join(outDir, `${dayStr}.json`);
  try {
    return JSON.parse(await fs.readFile(outFile, 'utf8'));
  } catch {}

  await fs.mkdir(outDir, { recursive: true });
  const [kCsv, mCsv, ixCsv, prCsv, metCsv, bkCsv] = await Promise.all([
    downloadAndUnzip(`${S3_BASE}/klines/${sym}/1m/${sym}-1m-${dayStr}.zip`, `${sym}_k`),
    downloadAndUnzip(`${S3_BASE}/markPriceKlines/${sym}/1m/${sym}-1m-${dayStr}.zip`, `${sym}_mk`),
    downloadAndUnzip(`${S3_BASE}/indexPriceKlines/${sym}/1m/${sym}-1m-${dayStr}.zip`, `${sym}_ix`),
    downloadAndUnzip(`${S3_BASE}/premiumIndexKlines/${sym}/1m/${sym}-1m-${dayStr}.zip`, `${sym}_pr`),
    downloadAndUnzip(`${S3_BASE}/metrics/${sym}/${sym}-metrics-${dayStr}.zip`, `${sym}_mt`),
    includeBook ? downloadAndUnzip(`${S3_BASE}/bookDepth/${sym}/${sym}-bookDepth-${dayStr}.zip`, `${sym}_bk`) : Promise.resolve(null)
  ]);

  const payload = {
    symbol: sym,
    day: dayStr,
    klines1m: kCsv ? parseS3KlinesCsv(kCsv) : [],
    mark1m: mCsv ? parseS3KlinesCsv(mCsv).map(([t, o, h, l, c]) => [t, o, h, l, c]) : [],
    index1m: ixCsv ? parseS3KlinesCsv(ixCsv).map(([t, o, h, l, c]) => [t, o, h, l, c]) : [],
    premium1m: prCsv ? parseS3KlinesCsv(prCsv).map(([t, o, h, l, c]) => [t, o, h, l, c]) : [],
    metrics5m: metCsv ? parseS3MetricsCsv(metCsv) : [],
    book1m: bkCsv ? compactBookDepthTo1m(parseS3BookDepthCsv(bkCsv)) : []
  };
  await fs.writeFile(outFile, JSON.stringify(payload));
  return payload;
}

export function enumerateDays(startDay, endDay) {
  const out = [];
  const end = Date.parse(`${endDay}T00:00:00Z`);
  for (let ms = Date.parse(`${startDay}T00:00:00Z`); ms <= end; ms += DAY_MS) {
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

export async function loadHighFidelitySymbol(symbol, startDay, endDay, { cacheDir = DEFAULT_HIRES_DIR, concurrency = 4, includeBook = true } = {}) {
  const days = enumerateDays(startDay, endDay);
  const daily = new Array(days.length);
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, days.length) }, async () => {
      while (idx < days.length) {
        const i = idx++;
        daily[i] = await syncSymbolDay(symbol, days[i], { cacheDir, includeBook });
      }
    })
  );
  const klines1m = [], mark1m = [], index1m = [], premium1m = [], metrics5m = [], book1m = [];
  for (const d of daily) {
    if (!d) continue;
    klines1m.push(...d.klines1m);
    mark1m.push(...d.mark1m);
    index1m.push(...d.index1m);
    premium1m.push(...d.premium1m);
    metrics5m.push(...d.metrics5m);
    book1m.push(...d.book1m);
  }
  metrics5m.sort((a, b) => a.ts - b.ts);
  book1m.sort((a, b) => a[0] - b[0]);
  return buildCausalMinuteTimeline({ klines1m, mark1m, index1m, premium1m, metrics5m, book1m });
}
