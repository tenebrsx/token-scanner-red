/**
 * phase214_02_fetch_6y_spot_perp_1h.mjs — Resumable, rate-limit-safe fetcher for 2021-2026 real spot+perp 1h bars!
 *
 * Fetches every window in r20_5y_event_plan.json from public read-only endpoints (zero keys!):
 *   - Spot 1h: https://data-api.binance.vision/api/v3/klines
 *   - Perp 1h: https://fapi.binance.com/fapi/v1/klines
 * Respects x-mbx-used-weight-1m and backs off politely on 429/418. Resumable: skips existing cached files!
 * Also saves a compact manifest of fetched/missing windows (e.g., spot listed AFTER perp in 2021-22!).
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
const CACHE = path.join(DIR, 'event_cache');
fs.mkdirSync(CACHE, { recursive: true });
const PLAN = JSON.parse(fs.readFileSync(path.join(DIR, 'r20_5y_event_plan.json'), 'utf8'));
const MANIFEST_PATH = path.join(DIR, 'r20_fetch_manifest.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3_600_000;
const DAY = 86_400_000;
const END_MS = Date.UTC(2026, 11, 1, 0, 0, 0);

// Combine NEG + POS windows, dedupe identical (sym, startMs, endMs)
const allRaw = [
  ...PLAN.negWindows.map((w) => ({ ...w, kind: 'NEG' })),
  ...PLAN.posWindows.map((w) => ({ ...w, kind: 'POS' })),
];
const seen = new Set();
const windows = [];
for (const w of allRaw) {
  const s = Math.floor(w.startMs / HOUR) * HOUR;
  const e = Math.min(END_MS, Math.ceil(w.endMs / HOUR) * HOUR);
  const id = `${w.sym}_${s}_${e}`;
  if (seen.has(id)) continue;
  seen.add(id);
  windows.push({ id, sym: w.sym, isMargin: w.isMargin, kind: w.kind, startMs: s, endMs: e });
}

let fapiUsed = 0, spotUsed = 0;
async function fetchKlines(url, isFapi) {
  for (let att = 0; att < 4; att++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
      const w = Number(r.headers.get('x-mbx-used-weight-1m') || 0);
      if (isFapi) fapiUsed = w; else spotUsed = w;
      if (r.status === 429 || r.status === 418) {
        const ra = Number(r.headers.get('retry-after') || 15);
        await sleep(Math.min(60, Math.max(5, ra)) * 1000);
        continue;
      }
      if (!r.ok) return { ok: false, status: r.status, rows: [] };
      const rows = await r.json();
      if (!Array.isArray(rows)) return { ok: false, status: 200, rows: [] };
      // Compact: [t, o, h, l, c, qv]
      return { ok: true, status: 200, rows: rows.map((x) => [Number(x[0]), Number(x[1]), Number(x[2]), Number(x[3]), Number(x[4]), Number(x[7])]) };
    } catch {
      await sleep(1000 * (att + 1));
    }
  }
  return { ok: false, status: -1, rows: [] };
}

// Keep fapi strictly below 1800/min (limit=2400) & spot below 4000/min (limit=6000)
const t0 = Date.now();
let fetched = 0, cached = 0, failed = 0, emptySpot = 0;
const manifest = [];

// Process in gentle batches of 3 with dynamic weight throttling
const CONC = 3;
let idx = 0;
async function worker() {
  while (idx < windows.length) {
    const i = idx++;
    const w = windows[i];
    const fp = path.join(CACHE, `${w.id}.json`);
    if (fs.existsSync(fp)) {
      cached++;
      manifest.push({ id: w.id, sym: w.sym, kind: w.kind, status: 'cached' });
      continue;
    }
    if (fapiUsed > 1650 || spotUsed > 3800) await sleep(8000);
    // Split > 950h window into chunks if ever needed (plan caps at 40d = 960h)
    const spanH = Math.ceil((w.endMs - w.startMs) / HOUR);
    const limit = Math.min(1000, Math.max(24, spanH + 2));
    const sUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${w.sym}&interval=1h&startTime=${w.startMs}&endTime=${w.endMs}&limit=${limit}`;
    const pUrl = `https://fapi.binance.com/fapi/v1/klines?symbol=${w.sym}&interval=1h&startTime=${w.startMs}&endTime=${w.endMs}&limit=${limit}`;
    const [sp, pp] = await Promise.all([fetchKlines(sUrl, false), fetchKlines(pUrl, true)]);
    if (sp.ok && pp.ok) {
      if (sp.rows.length === 0) emptySpot++;
      fs.writeFileSync(fp, JSON.stringify({ sym: w.sym, isMargin: w.isMargin, startMs: w.startMs, endMs: w.endMs, spot: sp.rows, perp: pp.rows }));
      fetched++;
      manifest.push({ id: w.id, sym: w.sym, kind: w.kind, status: 'ok', spN: sp.rows.length, ppN: pp.rows.length });
    } else {
      failed++;
      manifest.push({ id: w.id, sym: w.sym, kind: w.kind, status: 'fail', spS: sp.status, ppS: pp.status });
    }
    if ((fetched + cached + failed) % 100 === 0) {
      console.log(`progress ${fetched + cached + failed}/${windows.length} | fetched=${fetched} cached=${cached} emptySpot=${emptySpot} failed=${failed} | w1m fapi=${fapiUsed} spot=${spotUsed} | ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
    await sleep(320); // ~9 req/s total across 3 workers (max ~1500 fapi weight/min!)
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
fs.writeFileSync(MANIFEST_PATH, JSON.stringify({ fetched, cached, emptySpot, failed, total: windows.length, elapsedSec: +((Date.now() - t0) / 1000).toFixed(1), items: manifest }, null, 2) + '\n');
console.log(`DONE: total=${windows.length} fetched=${fetched} cached=${cached} emptySpot=${emptySpot} failed=${failed} elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s`);
