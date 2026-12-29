/**
 * PHASE 18B — HONEST EXECUTION ML TEST: DOES ML BEAT `ALWAYS LIMIT 30m` ON `5.12M` REAL `1m` `bookDepth`?
 *
 * Generates thousands of strictly causal simulated post-only `LIMIT 30m` orders across
 * `20` real alts x `164d` (`2026-07-15..2026-12-25`, sampled every 4h on real `bookDepth` frames),
 * trains a zero-dependency L2-regularized Logistic Regression in strict chronological walk-forward
 * (`TRAIN: Jul 15 -> Oct 15` | `PURGE: 24h` | `TEST OOS: Oct 16 -> Dec 25`),
 * predicting `P(MAKER_FILL within 30m)` and `E[savedBps]` vs immediate TAKER (`5bp + bookImpact`),
 * and compares:
 *   1. Naive `ALWAYS TAKER` (`+1m` open)
 *   2. Naive `ALWAYS LIMIT 30m` (fallback `+30m` open + adverse drift)
 *   3. `EXEC ML` (use `LIMIT 30m` only when `P(fill) >= thr`, else immediate `TAKER`)
 *   4. Calibration (`Brier score`, `AUC`, `Base rate`) + honest verdict!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function computeAuc(rows) {
  const pos = rows.filter(r => r.y === 1).map(r => r.p).sort((a, b) => a - b);
  const neg = rows.filter(r => r.y === 0).map(r => r.p).sort((a, b) => a - b);
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0, ties = 0, j = 0;
  for (const p of pos) {
    while (j < neg.length && neg[j] < p) j++;
    let k = j; while (k < neg.length && neg[k] === p) k++;
    wins += j; ties += (k - j);
  }
  return (wins + 0.5 * ties) / (pos.length * neg.length);
}

async function pickSyms() {
  const adv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let q = 0, n = 0;
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { q += r[5]; n++; } }
    if (n >= 20 && q / n >= 5e6) adv.push([q / n, s]);
  }
  adv.sort((a, b) => b[0] - a[0]);
  return [...adv.slice(0, 10).map(x => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter(i => i < adv.length).map(i => adv[i][1])];
}

async function main() {
  const syms = await pickSyms();
  const splitMs = Date.UTC(2026, 9, 15);
  const purgeMs = 86_400_000;
  const rows = [];

  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, '2026-07-15', '2026-12-25', { includeBook: true });
    for (let i = 60; i < frames.length - 35; i += 240) {
      const f = frames[i];
      if (!f.hasBook || !(f.o > 0)) continue;
      // Compute strictly causal 5m & 30m realized vol, 15m momentum, book imbalance, depth
      let v5 = 0, v30 = 0;
      for (let k = i - 5; k < i; k++) if (frames[k].o > 0) v5 += ((frames[k].c / frames[k].o) - 1) ** 2;
      for (let k = i - 30; k < i; k++) if (frames[k].o > 0) v30 += ((frames[k].c / frames[k].o) - 1) ** 2;
      const rv5Bps = Math.sqrt(v5 / 5) * 10_000;
      const rv30Bps = Math.sqrt(v30 / 30) * 10_000;
      const mom15Bps = frames[i - 15].c > 0 ? (f.o / frames[i - 15].c - 1) * 10_000 : 0;
      const d1 = (f.bid1Usd || 0) + (f.ask1Usd || 0);
      const obi1 = d1 > 0 ? ((f.bid1Usd || 0) - (f.ask1Usd || 0)) / d1 : 0;
      const hr = new Date(f.ts).getUTCHours();

      for (const side of ['BUY', 'SELL']) {
        const isBuy = side === 'BUY';
        const notUsd = 10_000;
        const impT = estimateBookImpactBps(notUsd, side, f);
        const takerCostBps = 5 + impT.totalBps;
        const lim = f.o, thr = isBuy ? lim * 0.9998 : lim * 1.0002;
        let filled = 0;
        for (let k = i; k < i + 30; k++) {
          if ((isBuy && frames[k].l <= thr) || (!isBuy && frames[k].h >= thr)) { filled = 1; break; }
        }
        let limCostBps = 2; // maker fill: 2bp fee, 0bp slip
        let driftBps = 0;
        if (!filled) {
          const fb = frames[i + 30];
          const impFb = estimateBookImpactBps(notUsd, side, frames[i + 29]);
          driftBps = isBuy ? (fb.o / lim - 1) * 10_000 : (1 - fb.o / lim) * 10_000;
          limCostBps = 5 + impFb.totalBps + driftBps;
        }
        const savedBps = takerCostBps - limCostBps;
        const signedMom = isBuy ? mom15Bps : -mom15Bps; // chasing move if > 0
        const signedObi = isBuy ? obi1 : -obi1;         // crowding my side if > 0
        rows.push({
          ts: f.ts,
          y: filled,
          savedBps,
          takerCostBps,
          limCostBps,
          driftBps,
          feats: [
            Math.log1p(Math.max(0, rv5Bps)),
            Math.log1p(Math.max(0, rv30Bps)),
            rv5Bps / Math.max(1, rv30Bps),
            Math.max(-500, Math.min(500, signedMom)) / 100,
            signedObi,
            Math.log10(Math.max(1000, d1)),
            Math.log1p(Math.max(0, impT.totalBps)),
            Math.sin(2 * Math.PI * hr / 24),
            Math.cos(2 * Math.PI * hr / 24)
          ]
        });
      }
    }
  }

  const featNames = ['log_rv5', 'log_rv30', 'rv5/rv30', 'signedMom15', 'signedObi1', 'logDepth1', 'logImpTaker', 'sinHr', 'cosHr'];
  const train = rows.filter(r => r.ts < splitMs);
  const test = rows.filter(r => r.ts >= splitMs + purgeMs);
  const D = featNames.length;
  const mu = Array.from({ length: D }, (_, j) => mean(train.map(r => r.feats[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(train.map(r => r.feats[j]))));
  const norm = (x) => x.map((v, j) => (v - mu[j]) / sd[j]);

  // Fit L2-regularized Logistic Regression (batch gradient descent, lambda=10)
  const w = new Float64Array(D);
  let b = Math.log(mean(train.map(r => r.y)) / Math.max(1e-5, 1 - mean(train.map(r => r.y))));
  const lr = 0.08, lam = 10;
  const xTr = train.map(r => norm(r.feats));
  for (let ep = 0; ep < 300; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < train.length; i++) {
      const xi = xTr[i]; let z = b; for (let j = 0; j < D; j++) z += w[j] * xi[j];
      const err = sigmoid(z) - train[i].y;
      gb += err; for (let j = 0; j < D; j++) gw[j] += err * xi[j];
    }
    b -= lr * (gb / train.length);
    for (let j = 0; j < D; j++) w[j] -= lr * ((gw[j] + lam * w[j]) / train.length);
  }

  // Evaluate strictly OOS (`Oct 16 -> Dec 25`)
  const evalRows = test.map(r => {
    const xn = norm(r.feats); let z = b; for (let j = 0; j < D; j++) z += w[j] * xn[j];
    return { ...r, p: sigmoid(z) };
  });
  const baseFill = mean(evalRows.map(r => r.y)) * 100;
  const brier = mean(evalRows.map(r => (r.p - r.y) ** 2));
  const brierBase = mean(evalRows.map(r => (mean(train.map(t => t.y)) - r.y) ** 2));
  const auc = computeAuc(evalRows);
  const avgTaker = mean(evalRows.map(r => r.takerCostBps));
  const avgLim = mean(evalRows.map(r => r.limCostBps));
  const avgSaved = mean(evalRows.map(r => r.savedBps));
  const fallbacks = evalRows.filter(r => r.y === 0);

  console.log(`=== PHASE 18B: EXECUTION ML vs NAIVE LIMIT 30m (REAL 5.12M 1m bookDepth, $10k orders) ===`);
  console.log(`  Train: ${train.length} orders (Jul 15->Oct 15, fill ${(mean(train.map(r => r.y)) * 100).toFixed(2)}%) | Test OOS: ${test.length} orders (Oct 16->Dec 25, fill ${baseFill.toFixed(2)}%)`);
  console.log(`  OOS Model Quality: AUC=${auc.toFixed(3)} | Brier=${brier.toFixed(5)} vs naive const=${brierBase.toFixed(5)} (${brier < brierBase ? 'IMPROVED' : 'NO GAIN'})`);
  console.log(`  Weights:`, featNames.map((n, j) => `${n}:${w[j].toFixed(3)}`).join(' | '));
  console.log(`  Avg Fallback Drift (${fallbacks.length} unfilled): +${mean(fallbacks.map(r => r.driftBps)).toFixed(2)} bp (P90 +${fallbacks.map(r => r.driftBps).sort((a,b)=>a-b)[Math.floor(fallbacks.length*0.9)].toFixed(1)} bp)`);
  console.log(`  NAIVE ALWAYS TAKER   : avg cost ${avgTaker.toFixed(2)} bp`);
  console.log(`  NAIVE ALWAYS LIMIT30 : avg cost ${avgLim.toFixed(2)} bp (saves +${avgSaved.toFixed(2)} bp/order vs taker)`);

  for (const thr of [0.50, 0.70, 0.80, 0.85, 0.90, 0.93, 0.95]) {
    const cost = mean(evalRows.map(r => r.p >= thr ? r.limCostBps : r.takerCostBps));
    const limPct = mean(evalRows.map(r => r.p >= thr ? 1 : 0)) * 100;
    const saved = avgTaker - cost;
    const delta = avgLim - cost;
    console.log(`  EXEC ML P(fill)>=${thr.toFixed(2)} | Lim:${limPct.toFixed(1).padStart(5)}% | avg cost ${cost.toFixed(2)} bp | saves +${saved.toFixed(2)} bp vs taker | vs ALWAYS-LIM: ${delta >= 0 ? '+' : ''}${delta.toFixed(3)} bp`);
  }
  console.log('=== PHASE 18B DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
