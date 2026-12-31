/**
 * 01_hires_1m_crack_audit.mjs — Exact 1-Minute Crack Audit of ALL 4,649 hires_s3 Coin-Day Files
 *
 * Streams strictly 1 coin-day JSON at a time (<80MB RSS). Checks:
 *   - klines1m gaps, duplicates, zero-vol dead minutes, bad OHLC, >=2x 1m fat-finger wicks
 *   - mark1m / index1m / premium1m missing minutes & bad prices
 *   - book1m missing minutes, empty/zero ±0.2% depth, crossed/negative depth, real b02/a02 USD percentiles
 *   - metrics5m gaps, oiBase<=0, invalid LS ratios
 *   - BTCUSDT exact day coverage
 *   - Exact funding coverage per coin across pre-cutoff local vaults (May 15 .. Dec 25 2026)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, CUTOFF_MS, r2 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r16_exact_1m/hires_1m_crack_audit.json';
const VAULTS = [
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
  'mega_7y/funding',
  'unseen_2025_2026_listings/funding',
  'token_scanner_30d_enriched',
];

function loadMergedFunding(sym) {
  const mp = new Map();
  let conflicts = 0, dupes = 0;
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`);
    if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = v === 'token_scanner_30d_enriched' ? (raw.fundingArr || []) : (Array.isArray(raw) ? raw : []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr))) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) {
        dupes++;
        if (Math.abs(mp.get(bk) - rr) > 1e-8) conflicts++;
      } else mp.set(bk, rr);
    }
  }
  const ts = [...mp.keys()].sort((a, b) => a - b);
  return { count: ts.length, dupes, conflicts, minIso: ts.length ? new Date(ts[0]).toISOString().slice(0, 10) : null, maxIso: ts.length ? new Date(ts[ts.length - 1]).toISOString().slice(0, 10) : null, ts };
}

const syms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT')).sort();
const agg = {
  totalFiles: 0, totalKlRows: 0, postCut: 0, badOhlc: 0, zeroVol1m: 0, wick2x1m: 0,
  dupKl: 0, gapKl: 0, missingMark: 0, missingIdx: 0, missingPrem: 0,
  missingBook: 0, zeroDepth02: 0, negDepth: 0, badBookRatio: 0,
  m5Rows: 0, m5BadOi: 0, m5BadLs: 0, m5Gaps: 0,
};
const perSym = {};
const b02Sample = [];

for (const sym of syms) {
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const sStat = { files: files.length, from: files[0]?.replace('.json', ''), to: files[files.length - 1]?.replace('.json', ''), zeroVol1m: 0, wick2x1m: 0, gapKl: 0, missingBook: 0, zeroDepth02: 0, missingMark: 0, m5Gaps: 0 };
  let prevKlTs = null, prevM5Ts = null;

  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const obj = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    agg.totalFiles++;
    const kl = obj.klines1m || [];
    const mk = new Set((obj.mark1m || []).filter((r) => r[1] > 0 && r[4] > 0).map((r) => r[0]));
    const ix = new Set((obj.index1m || []).filter((r) => r[1] > 0 && r[4] > 0).map((r) => r[0]));
    const pr = new Set((obj.premium1m || []).filter((r) => Number.isFinite(r[4])).map((r) => r[0]));
    const bkMap = new Map();
    for (const b of (obj.book1m || [])) bkMap.set(b[0], b);

    for (let i = 0; i < kl.length; i++) {
      const [t, o, h, l, c, , qv, , , tbq] = kl[i];
      agg.totalKlRows++;
      if (t >= CUTOFF_MS) agg.postCut++;
      if (!(o > 0 && h >= Math.max(o, c) && l <= Math.min(o, c) && l > 0 && c > 0)) agg.badOhlc++;
      if (!(qv > 0)) { agg.zeroVol1m++; sStat.zeroVol1m++; }
      if (l > 0 && h / l >= 2.0) { agg.wick2x1m++; sStat.wick2x1m++; }
      if (prevKlTs !== null) {
        if (t <= prevKlTs) agg.dupKl++;
        else if (t - prevKlTs > M1) { agg.gapKl++; sStat.gapKl++; }
      }
      prevKlTs = t;
      if (!mk.has(t)) { agg.missingMark++; sStat.missingMark++; }
      if (!ix.has(t)) agg.missingIdx++;
      if (!pr.has(t)) agg.missingPrem++;
      const bk = bkMap.get(t);
      if (!bk) { agg.missingBook++; sStat.missingBook++; }
      else {
        const [, b02, a02, b1, a1, b5, a5] = bk;
        if (b02 < 0 || a02 < 0 || b1 < 0 || a1 < 0 || b5 < 0 || a5 < 0) agg.negDepth++;
        if (b02 <= 0 || a02 <= 0) { agg.zeroDepth02++; sStat.zeroDepth02++; }
        if (b1 + 1 < b02 || b5 + 1 < b1 || a1 + 1 < a02 || a5 + 1 < a1) agg.badBookRatio++;
        if (i % 120 === 0 && b02 > 0 && sym !== 'BTCUSDT') b02Sample.push(b02);
      }
    }
    for (const m5 of (obj.metrics5m || [])) {
      agg.m5Rows++;
      if (!(m5.oiBase > 0)) agg.m5BadOi++;
      if (!(m5.topPosLS > 0 && m5.globalAcctLS > 0)) agg.m5BadLs++;
      if (prevM5Ts !== null && m5.ts - prevM5Ts > 5 * M1) { agg.m5Gaps++; sStat.m5Gaps++; }
      prevM5Ts = m5.ts;
    }
  }
  const fCov = sym === 'BTCUSDT' ? null : loadMergedFunding(sym);
  sStat.funding = fCov ? { count: fCov.count, conflicts: fCov.conflicts, dupes: fCov.dupes, from: fCov.minIso, to: fCov.maxIso, coversFullWindow: !!(fCov.minIso <= sStat.from && fCov.maxIso >= sStat.to) } : 'BENCHMARK';
  perSym[sym] = sStat;
}

b02Sample.sort((a, b) => a - b);
const q = (p) => Math.round(b02Sample[Math.min(b02Sample.length - 1, Math.floor(b02Sample.length * p))] || 0);
const out = {
  agg,
  altB02UsdPercentiles: { nSamples: b02Sample.length, p05: q(0.05), p25: q(0.25), p50: q(0.50), p75: q(0.75), p95: q(0.95) },
  perSym,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== HIRES_S3 EXACT 1-MINUTE CRACK AUDIT ===');
console.log('AGG:', JSON.stringify(agg));
console.log('ALT_B02_DEPTH_USD:', JSON.stringify(out.altB02UsdPercentiles));
const fundShort = Object.entries(perSym).filter(([s, v]) => s !== 'BTCUSDT' && (!v.funding.coversFullWindow || v.funding.conflicts > 0)).map(([s, v]) => [s, v.from, v.to, v.funding]);
console.log('FUNDING_GAPS_OR_CONFLICTS:', JSON.stringify(fundShort));
console.log('BTC_COVERAGE:', JSON.stringify(perSym.BTCUSDT));
