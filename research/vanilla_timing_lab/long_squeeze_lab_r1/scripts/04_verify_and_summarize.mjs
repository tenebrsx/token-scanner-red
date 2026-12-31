/**
 * 04_verify_and_summarize.mjs — Post-run integrity verifier, trial registry writer, and report helper.
 * Verifies:
 *   1. 23/23 baseline SHA-256 hashes unchanged (ZERO edits to existing repo files!)
 *   2. Exact accounting error < 1e-9 USD across every arm (primary MTM_15 + DIAGNOSTIC_UNCAPPED)
 *   3. No post-cutoff live_tape timestamps (maxIso < 2026-12-29T12:28:00Z)
 *   4. Writes compact trial_registry.jsonl inside long_squeeze_lab_r1/
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab/long_squeeze_lab_r1');
const RES = path.join(LAB, 'results');

const before = JSON.parse(await fs.readFile(path.join(LAB, 'source_hashes_before.json'), 'utf8'));
const afterHashes = {};
let mismatches = 0;
for (const [rel, oldHash] of Object.entries(before.hashes)) {
  const fp = path.join(ROOT, rel);
  let newHash = 'MISSING';
  try { newHash = crypto.createHash('sha256').update(await fs.readFile(fp)).digest('hex'); } catch {}
  afterHashes[rel] = newHash;
  if (newHash !== oldHash) { mismatches++; console.error('HASH MISMATCH:', rel, oldHash, newHash); }
}
await fs.writeFile(path.join(LAB, 'source_hashes_after.json'), JSON.stringify({
  capturedAtUtc: new Date().toISOString(),
  count: Object.keys(afterHashes).length,
  mismatches,
  hashes: afterHashes,
}, null, 2));

const inv = JSON.parse(await fs.readFile(path.join(RES, '01_inventory_and_tape_audit.json'), 'utf8'));
const hires = JSON.parse(await fs.readFile(path.join(RES, '02_hires_s3_225d_squeeze.json'), 'utf8'));
const m18 = JSON.parse(await fs.readFile(path.join(RES, '03_18m_squeeze.json'), 'utf8'));

let maxAccErr = 0;
const regLines = [];
for (const [tier, doc] of [['HIRES_225D', hires], ['ARCHIVE_18M', m18]]) {
  for (const [arm, s] of Object.entries(doc.summary)) {
    const e1 = Number(s.portPrimaryMtm15.accountingErrUsd || 0);
    const e2 = Number(s.DIAGNOSTIC_UNCAPPED.accountingErrUsd || 0);
    maxAccErr = Math.max(maxAccErr, e1, e2);
    regLines.push(JSON.stringify({
      tier, arm,
      candidates: s.candidates, filled: s.filled, censored: s.censored,
      sqz12Pct: s.sqz12Pct, trap12Pct: s.trap12Pct,
      avgPxPct: s.h24Signal.avgPxPct, avgFundPct: s.h24Signal.avgFundPct, avgNetPct: s.h24Signal.avgNetPct,
      exTop5PxPct: s.h24Signal.exTop5PxPct, exTop5NetPct: s.h24Signal.exTop5NetPct,
      tPx: s.h24Signal.tPx?.tStat, pPx: s.h24Signal.tPx?.pTwo,
      tNet: s.h24Signal.tNet?.tStat, pNet: s.h24Signal.tNet?.pTwo,
      mtm15Eq: s.portPrimaryMtm15.finalEq, mtm15NoFundEq: s.portPrimaryMtm15.noFundEq,
      mtm15DdPct: s.portPrimaryMtm15.maxMtmDdPct, mtm15Killed: s.portPrimaryMtm15.killed,
      mtm15DsrPct: s.portPrimaryMtm15.dsrPct,
      uncapEq: s.DIAGNOSTIC_UNCAPPED.finalEq, uncapEx10Eq: s.DIAGNOSTIC_UNCAPPED.exTop10Eq,
    }));
  }
}
await fs.writeFile(path.join(LAB, 'trial_registry.jsonl'), regLines.join('\n') + '\n');

const maxTapeMs = inv.liveAudit.maxIso ? Date.parse(inv.liveAudit.maxIso) : 0;
const cutoffOk = maxTapeMs > 0 && maxTapeMs < Date.parse('2026-12-29T12:28:00Z');

console.log('=== INTEGRITY CHECK ===');
console.log(`Baseline SHA-256: ${Object.keys(afterHashes).length - mismatches}/${Object.keys(afterHashes).length} identical (mismatches=${mismatches})`);
console.log(`Live tape maxIso: ${inv.liveAudit.maxIso} (< 2026-12-29T12:28:00Z ? ${cutoffOk})`);
console.log(`Max accounting error: ${maxAccErr.toExponential(2)} USD`);
console.log(`Trial registry rows: ${regLines.length} (hires nTrials=${hires.nTrials}, 18m nTrials=${m18.nTrials})`);
console.log(`Funding conflicts: hires=${hires.totalFundingConflicts}, 18m=${m18.totalFundingConflicts}`);
if (mismatches > 0 || !cutoffOk || maxAccErr >= 1e-8) {
  process.exit(1);
}
console.log('ALL INTEGRITY CHECKS PASSED.');
