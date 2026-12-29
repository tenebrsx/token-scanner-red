/**
 * 12-Month Validation of Mean Reversion v2 (Funding-Exhaustion + Active-Squeeze Guard + Hysteresis)
 * Compares buckets, win6 (-6% before +6% in 12h), short PF, and Watch->Calm flicker rate!
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function getLatestFunding(arr, ts) {
  let latest = null, prev = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) { prev = latest; latest = arr[i]; }
    else break;
  }
  return { rate: latest ? latest.rate : 0, vel: latest && prev ? latest.rate - prev.rate : 0 };
}
function med(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }

function scoreV2(f) {
  // Active squeeze guard (latest 15m candle >= +6% or +4% w/ strong close & neg fund)
  const squeezeActive = f.ret15 >= 6.0 || (f.fundPct < -0.02 && f.ret15 >= 3.5 && f.closePos >= 75);

  // 1. Funding-exhaustion regime (0–45)
  let fund = 0;
  const unwinding = f.fundVelPct > 0;
  if (f.fundPct <= -0.15) fund = unwinding ? 45 : 35;
  else if (f.fundPct <= -0.05) fund = unwinding ? 32 : 25;
  else if (f.fundPct < -0.01) fund = unwinding ? 20 : 15;

  // 2. Stall / extension context (0–30)
  let stall = 0;
  if (f.peakAboveVwapPct >= 10 || f.chg24 >= 20) stall += 15;
  else if (f.peakAboveVwapPct >= 6 || f.chg24 >= 12) stall += 10;
  if (f.ddFromHigh >= 2 && f.ddFromHigh <= 22 && f.hrsSinceHigh >= 1) stall += 15;
  else if (f.ddFromHigh >= 1 && f.hrsSinceHigh >= 0.5) stall += 8;
  stall = Math.min(30, stall);

  // 3. Flow / structure confirmation (0–25)
  let conf = 0;
  if (f.wickAbs || f.spotCvd < -5) conf += 10;
  if (f.belowVwap || f.lowerHigh) conf += 15;
  conf = Math.min(25, conf);

  const raw = Math.min(100, fund + stall + conf);
  const score = squeezeActive ? Math.min(raw, 35) : raw;
  const stage = squeezeActive ? 'SQUEEZE_ACTIVE'
    : score >= 75 ? 'TRIGGER_READY'
    : score >= 60 ? 'NEAR_SHORT'
    : score >= 40 ? 'WATCH'
    : 'CALM';
  return { score, raw, stage, squeezeActive };
}

function measureShort(k15, idx, fArr, fr) {
  const p = k15[idx][4];
  const entry = (k15[idx + 1]?.[1] || p) * (1 - fr.entrySlip / 100);
  const sl = entry * 1.06;
  const tp = entry * 0.94;
  const end = Math.min(k15.length - 1, idx + 48); // 12h
  let exitP = null, win6 = 0;
  for (let j = idx + 1; j <= end; j++) {
    const b = k15[j];
    if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); win6 = 0; break; }
    if (b[3] <= tp) { exitP = tp; win6 = 1; break; }
  }
  if (exitP === null) { exitP = k15[end][4] * (1 + fr.entrySlip / 100); win6 = exitP < entry ? 1 : 0; }
  const gross = ((entry - exitP) / entry) * 100;
  const fundPct = getLatestFunding(fArr, k15[idx][0]).rate * 100 * 1.0;
  const ret12h = ((k15[end][4] - p) / p) * 100;
  return { net: gross + fundPct - fr.feeRt, win6, ret12h };
}

async function scan(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const events = [];
  let watchCount = 0, watchNextCalmRaw = 0, watchNextCalmHyst = 0;
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    let k15, fund;
    try {
      k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
    } catch { continue; }
    if (k15.length < 150) continue;

    const lastByBucket = new Map();
    let prevRawStage = 'CALM';
    let hystStage = 'CALM';
    let streak40 = 0;

    for (let i = 96; i < k15.length - 50; i++) {
      const b = k15[i], ts = b[0];
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) { prevRawStage = 'CALM'; hystStage = 'CALM'; streak40 = 0; continue; }

      const p = b[4];
      const chg24 = ((p - k15[i - 95][4]) / k15[i - 95][4]) * 100;
      let pv = 0, vv = 0, hi24 = 0, hiIdx = i;
      for (let k = i - 47; k <= i; k++) {
        const tp = (k15[k][2] + k15[k][3] + k15[k][4]) / 3;
        pv += tp * k15[k][5]; vv += k15[k][5];
        if (k15[k][2] > hi24) { hi24 = k15[k][2]; hiIdx = k; }
      }
      const vwap = vv > 0 ? pv / vv : p;
      const peakAboveVwapPct = vwap > 0 ? ((hi24 - vwap) / vwap) * 100 : 0;
      const ddFromHigh = hi24 > 0 ? ((hi24 - p) / hi24) * 100 : 0;
      const hrsSinceHigh = (i - hiIdx) * 0.25;
      const ret15 = ((b[4] - b[1]) / b[1]) * 100;
      const rng = Math.max(1e-9, b[2] - b[3]);
      const closePos = ((b[4] - b[3]) / rng) * 100;
      const wickAbs = ((b[2] - Math.max(b[1], b[4])) / rng) >= 0.48;
      const lowerHigh = b[2] < k15[i - 2][2] && k15[i - 2][2] < hi24;
      const f = getLatestFunding(fund, ts);
      const r = scoreV2({
        ret15, closePos, fundPct: f.rate * 100, fundVelPct: f.vel * 100,
        peakAboveVwapPct, chg24, ddFromHigh, hrsSinceHigh,
        wickAbs, spotCvd: 0, belowVwap: p < vwap, lowerHigh
      });

      // Track next-bar flicker from WATCH -> CALM (raw vs hysteresis)
      if (prevRawStage === 'WATCH' && r.stage === 'CALM') watchNextCalmRaw++;
      if (r.score >= 40 && !r.squeezeActive) streak40++; else streak40 = 0;

      const prevHyst = hystStage;
      if (r.squeezeActive) hystStage = 'SQUEEZE_ACTIVE';
      else if (hystStage === 'TRIGGER_READY') { if (r.score < 65) hystStage = r.score >= 50 ? 'NEAR_SHORT' : r.score >= 30 ? 'WATCH' : 'CALM'; }
      else if (hystStage === 'NEAR_SHORT') { if (r.score >= 75) hystStage = 'TRIGGER_READY'; else if (r.score < 50) hystStage = r.score >= 30 ? 'WATCH' : 'CALM'; }
      else if (hystStage === 'WATCH') { if (r.score >= 60) hystStage = 'NEAR_SHORT'; else if (r.score < 30) hystStage = 'CALM'; }
      else { if (r.score >= 60 && streak40 >= 2) hystStage = 'NEAR_SHORT'; else if (streak40 >= 2) hystStage = 'WATCH'; else hystStage = 'CALM'; }

      if (prevHyst === 'WATCH') {
        watchCount++;
        if (hystStage === 'CALM') watchNextCalmHyst++;
      }
      prevRawStage = r.stage;

      const bucket = r.stage;
      if (ts >= (lastByBucket.get(bucket) || 0)) {
        lastByBucket.set(bucket, ts + COOLDOWN_MS);
        events.push({
          bucket, score: r.score, raw: r.raw,
          real: measureShort(k15, i, fund, FR),
          stress: measureShort(k15, i, fund, FR_STRESS)
        });
      }
    }
  }
  return { events, watchCount, watchNextCalmRaw, watchNextCalmHyst };
}

function row(lbl, arr) {
  if (!arr.length) return console.log(`  ${lbl.padEnd(28)} | n=    0`);
  const w6 = (arr.filter((e) => e.real.win6).length / arr.length) * 100;
  const low12 = (arr.filter((e) => e.real.ret12h < 0).length / arr.length) * 100;
  const gw = arr.filter((e) => e.real.net > 0).reduce((s, e) => s + e.real.net, 0);
  const gl = Math.abs(arr.filter((e) => e.real.net <= 0).reduce((s, e) => s + e.real.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const sgw = arr.filter((e) => e.stress.net > 0).reduce((s, e) => s + e.stress.net, 0);
  const sgl = Math.abs(arr.filter((e) => e.stress.net <= 0).reduce((s, e) => s + e.stress.net, 0));
  const spf = sgl > 0 ? sgw / sgl : 99;
  const av = avg(arr.map((e) => e.real.net));
  console.log(`  ${lbl.padEnd(28)} | n=${String(arr.length).padStart(5)} | <0%@12h:${low12.toFixed(1).padStart(5)}% | med12:${med(arr.map(e=>e.real.ret12h))>=0?'+':''}${med(arr.map(e=>e.real.ret12h)).toFixed(2)}% | win6:${w6.toFixed(1).padStart(5)}% | PF:${pf.toFixed(2)} (${av>=0?'+':''}${av.toFixed(2)}%) | STRESS PF:${spf.toFixed(2)}`);
}

async function main() {
  const t0 = Date.now();
  const h1 = await scan('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const h2 = await scan('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const all = [...h1.events, ...h2.events];

  console.log(`\n=== MEAN REVERSION v2 VALIDATION (12 Months, ${((Date.now()-t0)/1000).toFixed(1)}s) ===\n`);
  console.log('--- ALL 12 MONTHS (SL+6% / TP-6%, 12h max hold) ---');
  for (const b of ['CALM', 'WATCH', 'NEAR_SHORT', 'TRIGGER_READY', 'SQUEEZE_ACTIVE']) {
    row(b, all.filter((e) => e.bucket === b));
  }
  console.log('\n--- H1 2026 (DISCOVERY) ---');
  for (const b of ['CALM', 'WATCH', 'NEAR_SHORT', 'TRIGGER_READY', 'SQUEEZE_ACTIVE']) {
    row(b, h1.events.filter((e) => e.bucket === b));
  }
  console.log('\n--- H2 2025 (BLIND CHECK) ---');
  for (const b of ['CALM', 'WATCH', 'NEAR_SHORT', 'TRIGGER_READY', 'SQUEEZE_ACTIVE']) {
    row(b, h2.events.filter((e) => e.bucket === b));
  }
  const totW = h1.watchCount + h2.watchCount;
  const totCalmH = h1.watchNextCalmHyst + h2.watchNextCalmHyst;
  const totCalmR = h1.watchNextCalmRaw + h2.watchNextCalmRaw;
  console.log(`\n--- FLICKER CHECK (WATCH -> CALM on very next 15m bar) ---`);
  console.log(`  Raw (no hysteresis)   : ${totCalmR} drops`);
  console.log(`  With hysteresis (10pt): ${totCalmH} / ${totW} bars (${((totCalmH / (totW || 1)) * 100).toFixed(1)}% per-bar exit rate!)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
