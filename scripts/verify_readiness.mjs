#!/usr/bin/env node
/**
 * Read-Only Live Operational Readiness & Parity Checker
 *
 * Run anytime (e.g. weekly during the 30-90D forward paper test):
 *   node scripts/verify_readiness.mjs [--url http://localhost:3040]
 *
 * Exits 0 on PASS/WARN, 1 on FAIL. Strictly zero mutations, zero exchange orders.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrl = args.includes('--url') && args[args.indexOf('--url') + 1]
  ? args[args.indexOf('--url') + 1].replace(/\/$/, '')
  : 'http://localhost:3040';

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return await r.json();
}

async function main() {
  const problems = [];
  const audit = await getJson(`${baseUrl}/api/paper/audit`);
  const rec = await getJson(`${baseUrl}/api/paper/reconcile`);
  const ml = await getJson(`${baseUrl}/api/ml/dataset`);

  console.log(audit.digest);
  console.log(`RECONCILE: ${rec.summary}`);
  console.log(`ML PROGRESS: exec ${ml.execRows}/500 (${ml.execUniqueStats?.uniqueCount ?? 0}u) | repeg ${ml.repegExecRows || 0} | sorRpg ${ml.sorRepegExecRows || 0} | p5 ${ml.passive5ExecRows || 0} | qSor ${ml.queueExecRows || 0} | qExM ${ml.queueExMexcExecRows || 0} | q10k ${ml.queue10kExecRows || 0} | trades ${ml.tradeRows}/500 | cands ${ml.candidateRows || 0} (${ml.pendingCandidates || 0} pending)`);

  if (audit.verdict === 'FAIL') problems.push('Daily audit verdict is FAIL');
  if (rec.status === 'BLOCKED') problems.push(`Pre-trade reconcile is BLOCKED: ${rec.summary}`);

  // S3 cache check
  const s3Dir = path.join(os.homedir(), 'token_scanner_cache', 'wallet_p1_s3');
  let s3Files = 0, s3MissClv = 0;
  if (fs.existsSync(s3Dir)) {
    for (const f of fs.readdirSync(s3Dir).filter((x) => x.endsWith('.json'))) {
      s3Files++;
      try {
        const o = JSON.parse(fs.readFileSync(path.join(s3Dir, f), 'utf8'));
        if (!Object.prototype.hasOwnProperty.call(o, 'clv') || !Object.prototype.hasOwnProperty.call(o, 'l')) s3MissClv++;
      } catch { s3MissClv++; }
    }
  }
  console.log(`S3 CACHE: ${s3Files} files, ${s3MissClv} missing clv/corrupt`);
  if (s3MissClv > 0) problems.push(`S3 cache has ${s3MissClv} stale/corrupt files missing clv`);

  // Paper store NaN scan
  const dataDir = path.resolve(process.cwd(), 'data');
  let storeCount = 0, nanStores = [];
  if (fs.existsSync(dataDir)) {
    for (const f of fs.readdirSync(dataDir).filter((x) => x.startsWith('paper_trades') && x.endsWith('.json'))) {
      storeCount++;
      const txt = fs.readFileSync(path.join(dataDir, f), 'utf8');
      if (/\bNaN\b|\bInfinity\b/.test(txt)) nanStores.push(f);
    }
  }
  console.log(`PAPER STORES: ${storeCount} checked, ${nanStores.length} NaN/Infinity`);
  if (nanStores.length) problems.push(`NaN/Infinity in stores: ${nanStores.join(', ')}`);

  // Isolated Wallet A-Lab read-only telemetry & 1.0x leverage-cap invariant check
  try {
    const aLab = await getJson(`${baseUrl}/api/paper/a_lab`);
    const bks = Object.values(aLab.books || {});
    const pro = aLab.books?.A_REBORN_PRO;
    const safe7 = aLab.books?.A_REBORN_SAFE_7Y;
    const bunker = aLab.books?.A_REBORN_SAFE_20S_C5;
    const leaks = bks.filter((b) => Number(b.grossExposureFrac || 0) > Number(b.leverage || 1) + 0.05).map((b) => b.id);
    if (leaks.length) problems.push(`Wallet A-Lab leverage cap leak: ${leaks.join(', ')}`);
    const sprtTxt = bunker?.sprt ? `${bunker.sprt.status}(${bunker.sprt.nDays}d,LLR:${bunker.sprt.llr},E:${bunker.eProcess?.value ?? 1}x)` : 'n/a';
    const fbTxt = pro?.capFallbackAvgDriftBps != null ? ` fb:${pro.capFallbackAvgDriftBps}bp(${pro.capFallbackCount})` : '';
    const f50 = aLab.books?.A_REBORN_SAFE_20S_F50;
    const apex = aLab.books?.A_REBORN_APEX_20S_F50D20;
    const apexV2 = aLab.books?.A_REBORN_APEX_V2;
    const apexV3 = aLab.books?.A_REBORN_APEX_V3;
    const mon10 = aLab.books?.A_REBORN_MON_V2_10S;
    const mon20 = aLab.books?.A_REBORN_MON_V2_20S;
    const hyb10 = aLab.books?.A_REBORN_HYB_V4_10S;
    const arm10 = aLab.books?.A_REBORN_ARMOR_V5_10S;
    const arm20 = aLab.books?.A_REBORN_ARMOR_V5_20S;
    const tr20 = aLab.books?.A_REBORN_ARMOR_V5_20S_TR50;
    const tr10 = aLab.books?.A_REBORN_ARMOR_V5_10S_TR50;
    const brTxt = `br:${aLab.lastBreadthPct ?? 'n/a'}%/fl:${aLab.lastFlushRatePct ?? 'n/a'}%/${aLab.lastBreadthSource || 'none'}(${aLab.lastBreadthUniverse || 0})`;
    const exModTxt = aLab.lastMonV2Schema ? ` mon:${aLab.lastMonV2Schema}` : (aLab.lastExitModelSchema ? ` exit:${aLab.lastExitModelSchema}` : '');
    console.log(`A-LAB (isolated): ${bks.length} books | PRO $${Number(pro?.equity ?? 1000).toFixed(2)} | V3 $${Number(apexV3?.equity ?? 1000).toFixed(2)} | ARM20 $${Number(arm20?.equity ?? 1000).toFixed(2)} | TR20 $${Number(tr20?.equity ?? 1000).toFixed(2)} (u:${((tr20?.openMarginFrac || 0) * 100).toFixed(0)}%) | TR10 $${Number(tr10?.equity ?? 1000).toFixed(2)} [${sprtTxt}] | ${brTxt} | oi4h ${aLab.oi4hReadyCount || 0}/${aLab.oiTrackedSymbols || 0} (bf:${aLab.totalOiBackfills || 0},wait:${aLab.lastCapWaitingOi4h || 0})${exModTxt}${fbTxt} | skipTradFi:${aLab.lastSkippedTradFi || 0} skipIlliq:${aLab.lastSkippedIlliquid || 0}`);
  } catch (err) {
    console.log(`A-LAB (isolated): unavailable (${err.message})`);
  }

  if (problems.length) {
    console.error(`READINESS: FAIL (${problems.join('; ')})`);
    process.exit(1);
  }
  console.log('READINESS: OK (strictly paper-only, zero mutations)');
}

main().catch((err) => { console.error(`READINESS: FAIL (${err.message})`); process.exit(1); });
