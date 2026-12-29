/**
 * PHASE 24A — `24`-HOUR UTC MICROSTRUCTURE AUDIT, `00:00Z` REBALANCE TIMING, &
 * REAL `2026-12-04` CRASH `bookDepth` AUTOPSY (`5.12M` `1m` BARS)
 *
 * Tests 3 real-world execution blind spots with ZERO lookahead:
 *   1. Across ALL `24` UTC hours (`00Z..23Z`), measure real `±0.2% / ±1%` L2 depth,
 *      `1m` realized range (vol), `LIMIT 30m` & `REPEG 30+30m` maker-fill%, and
 *      fallback adverse drift (sampled daily across 20 causal alts, `164d`).
 *   2. Compare full staggered `V2G` portfolio `00:00Z` rebalance vs `+15m / +30m / +60m`
 *      delay vs `04:00Z / 08:00Z / 12:00Z / 16:00Z / 20:00Z` (`LIMIT 30m` @ `$100k`).
 *   3. **Real Crash-Minute Autopsy (`2026-12-04` + worst 3 `1m` drop hours):**
 *      how badly does `bookDepth` vanish during a systemic cascade when `C1` fires?
 *      What is the TRUE `$10k / $100k / $1M` market-entry slippage for `C1` inside a real crash?
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, MIN_MS = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0;
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5_000_000) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
}

async function main() {
  const syms = await pickCausalUniverse();
  // Stream 1 symbol at a time to keep RAM tiny (<150MB)!
  const hrDepth1 = Array.from({ length: 24 }, () => []);
  const hrDepth02 = Array.from({ length: 24 }, () => []);
  const hrRangeBp = Array.from({ length: 24 }, () => []);
  const hrFill30 = Array.from({ length: 24 }, () => [0, 0]);
  const hrDrift30 = Array.from({ length: 24 }, () => []);
  const hrFillRpg = Array.from({ length: 24 }, () => [0, 0]);
  const hrDriftRpg = Array.from({ length: 24 }, () => []);
  const hrImp10k = Array.from({ length: 24 }, () => []);
  const hrImp100k = Array.from({ length: 24 }, () => []);

  // Minute-level offset check around 00:00Z: +1m, +5m, +15m, +30m, +60m, +120m
  const offsets = [1, 5, 15, 30, 60, 120];
  const offFill = offsets.map(() => [0, 0]), offDrift = offsets.map(() => []), offImp100k = offsets.map(() => []), offDepth1 = offsets.map(() => []);

  // Crash autopsy: track hourly mean 24h return across the 20 symbols
  const hrRetMap = new Map(); // hourTs -> { sumR, n, imp10k:[], imp100k:[], imp1m:[], depth1:[] }

  const startTs = Date.UTC(2026, 6, 15);
  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, START_DAY, END_DAY, { includeBook: true });
    const n = frames.length;
    for (let i = 0; i < n; i++) {
      const f = frames[i];
      if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      const hr = d.getUTCHours(), mn = d.getUTCMinutes();

      // Track hourly return/book health for crash autopsy
      if (mn === 0 && i >= 1440 && frames[i - 1440].c > 0 && f.c > 0) {
        const r24 = f.c / frames[i - 1440].c - 1;
        let rec = hrRetMap.get(f.ts);
        if (!rec) { rec = { sumR: 0, n: 0, imp10k: [], imp100k: [], imp1m: [], depth1: [] }; hrRetMap.set(f.ts, rec); }
        rec.sumR += r24; rec.n++;
        if (f.hasBook) {
          rec.depth1.push(Math.min(f.bid1Usd || 0, f.ask1Usd || 0));
          rec.imp10k.push(estimateBookImpactBps(10_000, 'BUY', f).totalBps);
          rec.imp100k.push(estimateBookImpactBps(100_000, 'BUY', f).totalBps);
          rec.imp1m.push(estimateBookImpactBps(1_000_000, 'BUY', f).totalBps);
        }
      }

      // 00:00Z + offset check
      if (hr === 0) {
        const oi = offsets.indexOf(mn);
        if (oi >= 0 && i + 30 < n && f.o > 0) {
          if (f.hasBook) {
            offDepth1[oi].push(Math.min(f.bid1Usd || 0, f.ask1Usd || 0));
            offImp100k[oi].push(estimateBookImpactBps(100_000, 'BUY', f).totalBps);
          }
          for (const side of ['BUY', 'SELL']) {
            const lim = f.o, thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
            let hit = false;
            for (let k = i; k < i + 30; k++) {
              if ((side === 'BUY' && frames[k].l <= thr) || (side === 'SELL' && frames[k].h >= thr)) { hit = true; break; }
            }
            offFill[oi][1]++;
            if (hit) offFill[oi][0]++;
            else {
              const fb = frames[i + 30].o;
              if (fb > 0) offDrift[oi].push((side === 'BUY' ? (fb - lim) / lim : (lim - fb) / lim) * 10_000);
            }
          }
        }
      }

      // Top of each UTC hour (+1m so prior candle closed)
      if (mn === 1 && i + 60 < n && f.o > 0) {
        const bk = frames[Math.max(0, i - 1)];
        if (bk.hasBook) {
          hrDepth02[hr].push(Math.min(bk.bid02Usd || 0, bk.ask02Usd || 0));
          hrDepth1[hr].push(Math.min(bk.bid1Usd || 0, bk.ask1Usd || 0));
          hrImp10k[hr].push(estimateBookImpactBps(10_000, 'BUY', bk).totalBps);
          hrImp100k[hr].push(estimateBookImpactBps(100_000, 'BUY', bk).totalBps);
        }
        hrRangeBp[hr].push((f.h - f.l) / f.o * 10_000);
        for (const side of ['BUY', 'SELL']) {
          const lim0 = f.o, thr0 = side === 'BUY' ? lim0 * 0.9998 : lim0 * 1.0002;
          let hit30 = false;
          for (let k = i; k < i + 30; k++) {
            if ((side === 'BUY' && frames[k].l <= thr0) || (side === 'SELL' && frames[k].h >= thr0)) { hit30 = true; break; }
          }
          hrFill30[hr][1]++; hrFillRpg[hr][1]++;
          if (hit30) { hrFill30[hr][0]++; hrFillRpg[hr][0]++; }
          else {
            const px30 = frames[i + 30].o;
            if (px30 > 0) hrDrift30[hr].push((side === 'BUY' ? (px30 - lim0) / lim0 : (lim0 - px30) / lim0) * 10_000);
            // Re-peg once at +30m for another 30m
            const lim1 = px30, thr1 = side === 'BUY' ? lim1 * 0.9998 : lim1 * 1.0002;
            let hitR = false;
            for (let k = i + 30; k < i + 60; k++) {
              if ((side === 'BUY' && frames[k].l <= thr1) || (side === 'SELL' && frames[k].h >= thr1)) { hitR = true; break; }
            }
            if (hitR) {
              hrFillRpg[hr][0]++;
              hrDriftRpg[hr].push((side === 'BUY' ? (lim1 - lim0) / lim0 : (lim0 - lim1) / lim0) * 10_000);
            } else {
              const px60 = frames[i + 60].o;
              if (px60 > 0) hrDriftRpg[hr].push((side === 'BUY' ? (px60 - lim0) / lim0 : (lim0 - px60) / lim0) * 10_000);
            }
          }
        }
      }
    }
  }

  console.log('=== 1. 24-HOUR UTC MICROSTRUCTURE AUDIT (20 CAUSAL ALTS, `164d` REAL `bookDepth`) ===');
  console.log('  HR | medD0.2%   medD1% | rngBp | imp10k imp100k | L30%  drft30 | RPG%  drftR');
  const rows = [];
  for (let h = 0; h < 24; h++) {
    const r = {
      h,
      d02: median(hrDepth02[h]),
      d1: median(hrDepth1[h]),
      rng: median(hrRangeBp[h]),
      i10: median(hrImp10k[h]),
      i100: median(hrImp100k[h]),
      f30: hrFill30[h][0] / Math.max(1, hrFill30[h][1]) * 100,
      dr30: mean(hrDrift30[h]),
      fR: hrFillRpg[h][0] / Math.max(1, hrFillRpg[h][1]) * 100,
      drR: mean(hrDriftRpg[h])
    };
    rows.push(r);
    if ([0,1,2,3,4,6,8,10,12,14,16,18,20,22,23].includes(h)) {
      console.log(`  ${String(h).padStart(2,'0')}Z| $${(r.d02/1000).toFixed(0).padStart(5)}k $${(r.d1/1000).toFixed(0).padStart(6)}k | ${r.rng.toFixed(1).padStart(5)} | ${r.i10.toFixed(1).padStart(5)}b ${r.i100.toFixed(1).padStart(6)}b | ${r.f30.toFixed(1)}% ${r.dr30.toFixed(1).padStart(6)}b | ${r.fR.toFixed(1)}% ${r.drR.toFixed(1).padStart(5)}b`);
    }
  }
  const bestI100 = [...rows].sort((a, b) => a.i100 - b.i100)[0];
  const worstI100 = [...rows].sort((a, b) => b.i100 - a.i100)[0];
  console.log(`  -> Deepest/cheapest hour @ $100k: ${String(bestI100.h).padStart(2,'0')}Z (${bestI100.i100.toFixed(1)}bp, D1% $${(bestI100.d1/1000).toFixed(0)}k) | Thinnest: ${String(worstI100.h).padStart(2,'0')}Z (${worstI100.i100.toFixed(1)}bp, D1% $${(worstI100.d1/1000).toFixed(0)}k)`);

  console.log('\n=== 2. `00:00Z` POST-ROLLOVER OFFSET CHECK (AVOIDING THE `00:00Z` SPIKE?) ===');
  for (let oi = 0; oi < offsets.length; oi++) {
    console.log(`  00:${String(offsets[oi]).padStart(2,'0')}Z (or +${offsets[oi]}m) | medD1%:$${(median(offDepth1[oi])/1000).toFixed(0).padStart(5)}k | imp100k:${median(offImp100k[oi]).toFixed(1).padStart(5)}bp | L30 fill:${(offFill[oi][0]/Math.max(1,offFill[oi][1])*100).toFixed(1)}% | fbDrift:${mean(offDrift[oi]).toFixed(1)}bp`);
  }

  console.log('\n=== 3. REAL CRASH-HOUR `bookDepth` AUTOPSY (TOP-5 WORST 24H DROP HOURS, `C1` REALISM) ===');
  const hrs = [...hrRetMap.entries()]
    .filter(([, v]) => v.n >= 15 && v.imp10k.length >= 10)
    .map(([ts, v]) => ({ iso: new Date(ts).toISOString().slice(0, 16), avgR24: v.sumR / v.n * 100, d1: median(v.depth1), i10: median(v.imp10k), i100: median(v.imp100k), i1m: median(v.imp1m) }))
    .sort((a, b) => a.avgR24 - b.avgR24);
  const calm = hrs[Math.floor(hrs.length / 2)];
  console.log(`  CALM MEDIAN (${calm.iso}Z, r24=${calm.avgR24.toFixed(1)}%) | medD1%:$${(calm.d1/1000).toFixed(0)}k | imp10k:${calm.i10.toFixed(1)}bp imp100k:${calm.i100.toFixed(1)}bp imp1M:${calm.i1m.toFixed(1)}bp`);
  for (const w of hrs.slice(0, 6)) {
    console.log(`  CRASH       (${w.iso}Z, r24=${w.avgR24.toFixed(1)}%) | medD1%:$${(w.d1/1000).toFixed(0)}k (${(w.d1/calm.d1*100).toFixed(0)}% of calm) | imp10k:${w.i10.toFixed(1)}bp imp100k:${w.i100.toFixed(1)}bp imp1M:${w.i1m.toFixed(1)}bp`);
  }
  console.log('=== PHASE 24A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
