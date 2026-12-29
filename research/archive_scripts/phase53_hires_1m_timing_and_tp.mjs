/**
 * PHASE 53 — REAL `1m` `hires_s3` AUDIT: `00:00Z` ROTATION TIMING + `V5 TP = 6×rv20`
 *
 * Uses `225` full days × `~20` coins of real Binance `1m` `klines1m`, `mark1m`, `index1m`,
 * and `book1m` depth (zero simulations, 100% real market microstructure!).
 *
 * Answers TWO critical execution-truth questions:
 *   1. Does rotating at `00:00Z` hit a volatility / depth-thinning / basis spike vs
 *      `00:05Z`, `00:10Z`, `00:15Z`, `00:30Z`, `01:00Z` (or `12:00Z` midday)?
 *   2. On real `1m` candles (SL-first every minute!), how does `V5`'s `TP = clamp(6×rv20, 15%, 55%)`
 *      compare to `HOLD 7d` AND how many real `1m` wick fills does a `60s` close poller miss?
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const HDIR = path.join(os.homedir(), 'token_scanner_cache', 'hires_s3');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

async function main() {
  const dirs = (await fs.readdir(HDIR)).filter((d) => !d.startsWith('_'));
  const coins = [];
  for (const sym of dirs) {
    const p = path.join(HDIR, sym);
    const st = await fs.stat(p);
    if (!st.isDirectory()) continue;
    const files = (await fs.readdir(p)).filter((f) => f.endsWith('.json')).sort();
    if (files.length >= 100) coins.push({ sym, dir: p, files });
  }
  console.log(`Scanning ${coins.length} full-history hires_s3 coins (real 1m klines + mark + index + book1m)...`);

  const OFFSETS = [0, 1, 2, 5, 10, 15, 30, 45, 60, 720, 1435, 1439]; // minutes from 00:00Z (720=12:00Z, 1435=23:55Z, 1439=23:59Z)
  const bucket = Object.fromEntries(OFFSETS.map((m) => [m, { rng: [], qvRatio: [], dRatio: [], basis: [], absObi: [] }]));
  const drift = { 0: [], 5: [], 15: [], 30: [], 60: [] };
  let dayCoinObs = 0;

  // Also collect continuous 1m series per coin for 7d V5 TP verification
  const tpStats = { n: 0, hold: [], tp1m: [], tpPoll60: [], missedByPoll: 0, hits1m: 0, hitsPoll: 0, sameMin: 0, sl1m: 0, bounce24h: [], tpDepthRatio: [] };

  for (const c of coins) {
    const dailyCloses = [], dayBars = [];
    for (const f of c.files) {
      const obj = JSON.parse(await fs.readFile(path.join(c.dir, f), 'utf8'));
      const kl = obj.klines1m || [], mk = obj.mark1m || [], ix = obj.index1m || [], bk = obj.book1m || [];
      if (kl.length < 1400) continue;
      dayCoinObs++;
      const avgQv = mean(kl.map((r) => Number(r[6] || 0))) || 1;
      const avgDep = bk.length > 100 ? mean(bk.map((r) => Number(r[1] || 0) + Number(r[2] || 0))) || 1 : null;
      const baseClose = kl[0][4];
      for (const m of OFFSETS) {
        const k = kl[m]; if (!k || !(k[4] > 0)) continue;
        bucket[m].rng.push(((k[2] - k[3]) / k[4]) * 10_000);
        bucket[m].qvRatio.push(Number(k[6] || 0) / avgQv);
        if (mk[m]?.[4] > 0 && ix[m]?.[4] > 0) bucket[m].basis.push(Math.abs(mk[m][4] / ix[m][4] - 1) * 10_000);
        if (avgDep && bk[m]) {
          const dSum = Number(bk[m][1] || 0) + Number(bk[m][2] || 0);
          if (dSum > 0) bucket[m].dRatio.push(dSum / avgDep);
          if (Number.isFinite(bk[m][7])) bucket[m].absObi.push(Math.abs(bk[m][7]));
        }
      }
      // Store compact 1m tuple [h, l, c, depRatio] + day close for 7d TP audit
      const depArr = bk.length >= kl.length ? bk.map((r) => avgDep ? (Number(r[1] || 0) + Number(r[2] || 0)) / avgDep : 1) : null;
      dailyCloses.push(kl[kl.length - 1][4]);
      dayBars.push({ kl, depArr, baseClose });
    }
    // Check 7d non-overlapping SHORT episodes (skipping z<-1.5σ waterfalls, testing TP=clamp(6*rv20,15%,55%))
    for (let di = 21; di < dayBars.length - 7; di += 7) {
      const cs = dailyCloses.slice(di - 20, di + 1);
      const rv3 = computeRv20Pct(cs, 3.0);
      const ret7 = dailyCloses[di] / dailyCloses[di - 7] - 1;
      if (ret7 / ((rv3 / 100) * Math.sqrt(7)) < -1.5) continue; // V5 waterfall skip!
      const entry = dailyCloses[di];
      if (!(entry > 0)) continue;
      const tpPct = Math.max(0.15, Math.min(0.55, (rv3 / 100) * 6));
      const tpPx = entry * (1 - tpPct), slPx = entry * 2.0;
      const endClose = dailyCloses[di + 7];
      tpStats.n++;
      // 1) HOLD 7d (w/ SL+100% checked at 1m)
      let holdExit = endClose, holdSl = false;
      // 2) True 1m wick TP (SL-first every minute!)
      let exit1m = endClose, hit1m = false, hitDayOff = -1, hitMinOff = -1, slHit = false, sameMin = false;
      // 3) 60s close poller TP (checks only close `k[4]`, simulates current `markP1Live`!)
      let exitPoll = endClose, hitPoll = false;
      for (let d = 1; d <= 7; d++) {
        const { kl, depArr } = dayBars[di + d];
        for (let m = 0; m < kl.length; m++) {
          const [, , h, l, cl] = kl[m];
          if (!holdSl && h >= slPx) { holdExit = slPx; holdSl = true; }
          if (!hit1m && !slHit) {
            const sH = h >= slPx, tH = l <= tpPx;
            if (sH && tH) sameMin = true;
            if (sH) { exit1m = slPx; slHit = true; }
            else if (tH) {
              exit1m = tpPx; hit1m = true; hitDayOff = d; hitMinOff = m;
              if (depArr?.[m] > 0) tpStats.tpDepthRatio.push(depArr[m]);
            }
          }
          if (!hitPoll) {
            if (cl >= slPx) { exitPoll = cl; hitPoll = true; }
            else if (cl <= tpPx) { exitPoll = tpPx; hitPoll = true; }
          }
        }
      }
      tpStats.hold.push(1 - holdExit / entry - 0.0014);
      tpStats.tp1m.push(1 - exit1m / entry - 0.0014);
      tpStats.tpPoll60.push(1 - exitPoll / entry - 0.0014);
      if (hit1m) {
        tpStats.hits1m++;
        // Check 24h post-fill bounce
        const bDay = Math.min(di + 7, di + hitDayOff + 1);
        const bPx = dayBars[bDay].kl[Math.min(dayBars[bDay].kl.length - 1, hitMinOff)][4];
        tpStats.bounce24h.push(bPx / tpPx - 1);
      }
      if (hitPoll && exitPoll <= tpPx * 1.001) tpStats.hitsPoll++;
      if (hit1m && !(hitPoll && exitPoll <= tpPx * 1.001)) tpStats.missedByPoll++;
      if (slHit) tpStats.sl1m++;
      if (sameMin) tpStats.sameMin++;
    }
    // Check 00:00Z vs 00:05/15/30/60 price spread
    for (let di = 1; di < dayBars.length; di++) {
      const kl = dayBars[di].kl;
      const p0 = kl[0]?.[4]; if (!(p0 > 0)) continue;
      for (const m of [0, 5, 15, 30, 60]) if (kl[m]?.[4] > 0) drift[m].push(Math.abs(kl[m][4] / p0 - 1) * 10_000);
    }
  }

  console.log(`\n=== 1. \`00:00Z\` ROTATION MICROSTRUCTURE (${dayCoinObs} coin-days, real Binance 1m S3!) ===`);
  console.log('Minute (UTC) | 1m Range | Vol vs Avg | Depth vs Avg | |Mark-Idx| | |OBI|   | |Δpx vs 00:00Z|');
  for (const m of OFFSETS) {
    const lbl = m < 60 ? `00:${String(m).padStart(2,'0')}Z` : (m === 720 ? '12:00Z' : `23:${m-1380}Z`);
    const b = bucket[m];
    const dStr = drift[m] ? `${mean(drift[m]).toFixed(1)}bp` : '—';
    console.log(`  ${lbl.padEnd(10)} | ${mean(b.rng).toFixed(1).padStart(5)} bp | ${mean(b.qvRatio).toFixed(2).padStart(8)}×  | ${mean(b.dRatio).toFixed(2).padStart(10)}×  | ${mean(b.basis).toFixed(2).padStart(7)} bp | ${mean(b.absObi).toFixed(3).padStart(6)} | ${dStr}`);
  }

  console.log(`\n=== 2. REAL \`1m\` VERIFICATION OF \`V5\` \`TP = clamp(6×rv20, 15%, 55%)\` (SL-first every minute!) ===`);
  console.log(`Episodes (non-WF, 7d, ${coins.length} coins): n=${tpStats.n}`);
  console.log(`  HOLD 7d (SL+100%)   : avg7d=${(mean(tpStats.hold)*100>=0?'+':'')}${(mean(tpStats.hold)*100).toFixed(2)}%`);
  console.log(`  V5 1m wick TP       : avg7d=${(mean(tpStats.tp1m)*100>=0?'+':'')}${(mean(tpStats.tp1m)*100).toFixed(2)}% | hits=${tpStats.hits1m} SL=${tpStats.sl1m} sameMin=${tpStats.sameMin}`);
  console.log(`  V5 60s close poller : avg7d=${(mean(tpStats.tpPoll60)*100>=0?'+':'')}${(mean(tpStats.tpPoll60)*100).toFixed(2)}% | hits=${tpStats.hitsPoll} missedWicks=${tpStats.missedByPoll}`);
  if (tpStats.bounce24h.length) console.log(`  Avg +24h bounce after 1m TP fill: ${(mean(tpStats.bounce24h)*100>=0?'+':'')}${(mean(tpStats.bounce24h)*100).toFixed(2)}%`);
  if (tpStats.tpDepthRatio.length) console.log(`  Book depth vs daily avg AT EXACT TP-fill minute: ${mean(tpStats.tpDepthRatio).toFixed(2)}×`);
  console.log('=== PHASE 53 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
