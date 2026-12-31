/**
 * 01_inventory_and_tape_audit.mjs — Read-only data inventory, funding coverage/conflict audit,
 * exclusion check, and strict pre-cutoff (< 2026-12-29T12:28:00Z) live_tape venue completeness audit.
 *
 * Uses streaming gunzip (<100MB RAM), zero network calls, zero writes outside long_squeeze_lab_r1/results/.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  CUTOFF_UTC_MS, HOUR, DAY,
  isExcludedSqueezeSymbol, AMBIGUOUS_TICKERS,
  mergeFundingSources, r2,
} from './lib_squeeze_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_squeeze_lab_r1/results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HIRES = path.join(CACHE, 'hires_s3');
const FDIR_M7 = path.join(CACHE, 'mega_7y/funding');
const FDIR_HM = path.join(HIRES, '_funding_monthly');
const VAULT_FDIRS = [
  'token_scanner_2025_h2/funding',
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
];

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}

async function auditHiresFundingAndCoverage() {
  const syms = (await fs.readdir(HIRES)).filter((x) => !x.startsWith('_')).sort();
  const monthlyFiles = await fs.readdir(FDIR_HM);
  const rows = [];
  let totalConflicts = 0;

  for (const sym of syms) {
    const days = (await fs.readdir(path.join(HIRES, sym))).filter((f) => f.endsWith('.json')).sort();
    const firstDay = days[0]?.slice(0, 10) || null;
    const lastDay = days[days.length - 1]?.slice(0, 10) || null;
    const m1Days = days.length;

    // Sample 1 first, middle, last day for fast non-disruptive coverage check
    let sampleM5 = 0, sampleBook = 0, samplePrem = 0, sampleBars = 0;
    const sampleIdx = [...new Set([0, Math.floor(days.length / 2), days.length - 1])];
    for (const i of sampleIdx) {
      const d = await readJson(path.join(HIRES, sym, days[i]));
      if (!d) continue;
      sampleBars++;
      if ((d.metrics5m || []).length >= 200) sampleM5++;
      if ((d.book1m || []).length >= 1000) sampleBook++;
      if ((d.premium1m || []).length >= 1000) samplePrem++;
    }

    const srcs = [];
    const m7 = await readJson(path.join(FDIR_M7, `${sym}.json`));
    if (m7) srcs.push(m7);
    for (const mf of monthlyFiles.filter((f) => f.startsWith(`${sym}-`))) {
      const a = await readJson(path.join(FDIR_HM, mf));
      if (a?.length) srcs.push(a);
    }
    for (const vf of VAULT_FDIRS) {
      const a = await readJson(path.join(CACHE, vf, `${sym}.json`));
      if (a?.length) srcs.push(a);
    }
    const merged = mergeFundingSources(srcs);
    totalConflicts += merged.conflicts;

    // Check funding max date inside 2026-05-15..2026-12-25
    const fMin = merged.list.length ? new Date(merged.list[0].t).toISOString().slice(0, 10) : null;
    const fMax = merged.list.length ? new Date(merged.list[merged.list.length - 1].t).toISOString().slice(0, 10) : null;
    rows.push({
      sym,
      excluded: sym === 'BTCUSDT' ? 'BTC_REF' : isExcludedSqueezeSymbol(sym) ? 'EXCLUDED' : 'ALT_OK',
      days: m1Days,
      span: `${firstDay}..${lastDay}`,
      sampleFull3: `${sampleM5}/${sampleBook}/${samplePrem} of ${sampleBars}`,
      mergedFundCount: merged.list.length,
      fundSpan: `${fMin}..${fMax}`,
      fundConflicts: merged.conflicts,
      maxConflictDiff: merged.maxConflictDiff,
    });
  }
  return { coinCount: syms.length, totalConflicts, rows };
}

async function audit18mCatalog() {
  const symSet = new Set();
  for (const d of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'token_scanner_90d_oos/klines15m', 'token_scanner_90d/klines15m']) {
    const fs1 = await fs.readdir(path.join(CACHE, d));
    for (const f of fs1) if (f.endsWith('.json')) symSet.add(f.replace('.json', ''));
  }
  const all = [...symSet].sort();
  const excluded = [];
  const ambiguous = [];
  const kept = [];
  for (const s of all) {
    if (s === 'BTCUSDT') { excluded.push({ sym: s, reason: 'BTC_REF' }); continue; }
    if (AMBIGUOUS_TICKERS.has(s)) { ambiguous.push(s); excluded.push({ sym: s, reason: 'AMBIGUOUS_TICKER' }); continue; }
    if (isExcludedSqueezeSymbol(s)) { excluded.push({ sym: s, reason: 'NON_CRYPTO_OR_STABLE' }); continue; }
    kept.push(s);
  }
  return { total18mRaw: all.length, keptAlts: kept.length, ambiguous, excluded };
}

async function auditLiveTapePreCutoff() {
  const ltDir = path.join(CACHE, 'live_tape');
  const files = (await fs.readdir(ltDir)).filter((f) => f.endsWith('.jsonl.gz')).sort();
  let minTs = Infinity, maxTs = -Infinity;
  let totalCycles = 0, skippedPostCutoff = 0, totalSnaps = 0;
  const byVenue = {};
  const stockLeaks = new Set();
  const uniqueSymsByVenue = {};
  const obPersistTrack = new Map(); // `${venue}:${sym}` -> last 15 obi timestamps (check real non-MEXC OB persistence)
  let nonMexcValidOiPosTakerOb = 0;

  for (const fn of files) {
    const rl = readline.createInterface({
      input: createReadStream(path.join(ltDir, fn)).pipe(zlib.createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const ts = Number(o.ts || o.evaluatedAtMs || 0);
      if (!(ts > 0)) continue;
      if (ts >= CUTOFF_UTC_MS) { skippedPostCutoff++; continue; }
      totalCycles++;
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
      const entries = o.entries || [];
      for (const e of entries) {
        const s = e.snapshot;
        if (!s || !s.symbol) continue;
        totalSnaps++;
        const v = String(s.exchange || 'UNKNOWN').toUpperCase();
        const sym = String(s.symbol).toUpperCase();
        if (isExcludedSqueezeSymbol(sym)) stockLeaks.add(`${v}:${sym}`);
        if (!uniqueSymsByVenue[v]) uniqueSymsByVenue[v] = new Set();
        uniqueSymsByVenue[v].add(sym);
        let bv = byVenue[v];
        if (!bv) {
          bv = { snaps: 0, hasOB: 0, nonZeroObi: 0, hasOi: 0, topRatioNot1: 0, retailNotDefault: 0, hasSpotData: 0, hasNegFund: 0, hasRealBasis: 0 };
          byVenue[v] = bv;
        }
        bv.snaps++;
        const ob = s.orderBook;
        const hasOb = Boolean(s.hasOrderBook && ob?.bids?.length >= 3 && ob?.asks?.length >= 3);
        if (hasOb) bv.hasOB++;
        const obi = e.obSummary?.obiPct;
        const nzObi = obi != null && Number.isFinite(Number(obi)) && Math.abs(Number(obi)) > 0.001;
        if (nzObi) bv.nonZeroObi++;
        const hasOi = Boolean(s.hasOiData && Number(s.oiUsd) > 0);
        if (hasOi) bv.hasOi++;
        const topR = Number(s.topTraderLongShortRatio);
        const topReal = Number.isFinite(topR) && topR > 0 && Math.abs(topR - 1.0) > 1e-4;
        if (topReal) bv.topRatioNot1++;
        const ret = Number(s.retailLongRatioPct);
        const retReal = Number.isFinite(ret) && ret > 0 && ![35, 50, 52, 68].includes(ret);
        if (retReal) bv.retailNotDefault++;
        if (s.hasSpotData) bv.hasSpotData++;
        if (Number(s.fundingRate) < 0) bv.hasNegFund++;
        if (s.perpSpotBasisPct != null && Math.abs(Number(s.perpSpotBasisPct)) > 1e-6) bv.hasRealBasis++;
        if (v !== 'MEXC' && hasOb && nzObi && hasOi && topReal && s.hasSpotData) {
          nonMexcValidOiPosTakerOb++;
        }
      }
    }
  }

  const venueSummary = {};
  for (const [v, b] of Object.entries(byVenue)) {
    venueSummary[v] = {
      snaps: b.snaps,
      sharePct: r2((b.snaps / Math.max(1, totalSnaps)) * 100),
      uniqueSyms: uniqueSymsByVenue[v]?.size || 0,
      hasObPct: r2((b.hasOB / b.snaps) * 100),
      nonZeroObiPct: r2((b.nonZeroObi / b.snaps) * 100),
      hasOiPct: r2((b.hasOi / b.snaps) * 100),
      topRatioNot1Pct: r2((b.topRatioNot1 / b.snaps) * 100),
      retailNotDefaultPct: r2((b.retailNotDefault / b.snaps) * 100),
      hasSpotPct: r2((b.hasSpotData / b.snaps) * 100),
      negFundPct: r2((b.hasNegFund / b.snaps) * 100),
      hasBasisPct: r2((b.hasRealBasis / b.snaps) * 100),
    };
  }
  return {
    files,
    cutoffUtcIso: new Date(CUTOFF_UTC_MS).toISOString(),
    minIso: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
    maxIso: Number.isFinite(maxTs) ? new Date(maxTs).toISOString() : null,
    spanHours: Number.isFinite(minTs) ? r2((maxTs - minTs) / HOUR) : 0,
    totalCycles,
    skippedPostCutoff,
    totalSnaps,
    nonMexcValidOiPosTakerOb,
    stockLeaksCaught: [...stockLeaks].sort(),
    venueSummary,
    verdict: 'DATA_LIMITED_FOR_STATISTICAL_SQUEEZE_TEST (only ~56h, ~80% MEXC missing whale/size/real retail defaults; audited strictly for venue matching & schema completeness)',
  };
}

const hiresAudit = await auditHiresFundingAndCoverage();
const cat18m = await audit18mCatalog();
const liveAudit = await auditLiveTapePreCutoff();

const out = {
  generatedAtUtc: new Date().toISOString(),
  hiresAudit,
  cat18m,
  liveAudit,
};
await fs.writeFile(path.join(OUT, '01_inventory_and_tape_audit.json'), JSON.stringify(out, null, 2));
console.log('=== 01 INVENTORY SUMMARY ===');
console.log('hires_s3 coins:', hiresAudit.coinCount, 'funding conflicts:', hiresAudit.totalConflicts);
for (const r of hiresAudit.rows) {
  console.log(`  ${r.sym.padEnd(11)} ${r.excluded.padEnd(8)} d=${String(r.days).padStart(3)} ${r.span} sample(m5/bk/pr)=${r.sampleFull3} fund=${r.fundSpan}(n=${r.mergedFundCount},c=${r.fundConflicts})`);
}
console.log('\n18M catalog:', { raw: cat18m.total18mRaw, keptAlts: cat18m.keptAlts, excluded: cat18m.excluded });
console.log('\nPre-cutoff live_tape:', JSON.stringify(liveAudit, null, 2));
