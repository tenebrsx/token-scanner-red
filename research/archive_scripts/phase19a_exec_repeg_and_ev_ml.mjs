/**
 * PHASE 19A — EXECUTION FRONTIER ON `5.12M` REAL `1m` `bookDepth` (STREAMING, LOW MEMORY)
 *
 * Streams 1 symbol at a time so heap stays < 150MB. Compares strictly OOS (`Oct 16 -> Dec 25`):
 *   - Timeout frontier: `LIM 15m / 30m / 60m / 120m / 240m`
 *   - Re-peg policies: `REPEG 30+30m`, `REPEG 30+30+60m`, `REPEG 60+60+120m`
 *   - Passive offsets: `+1bp / +3bp` better than touch
 *   - Two-stage **Expected-Value ML Router** (`E[savedBps] >= 0`) vs `ALWAYS LIMIT 30m`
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

function simOrder(frames, i, side, notUsd, { windowMin = 30, repegs = [], passiveBps = 0 } = {}) {
  const isBuy = side === 'BUY';
  const ref = frames[i].o;
  const impT = estimateBookImpactBps(notUsd, side, frames[i]);
  const takerCostBps = 5 + impT.totalBps;
  let curStart = i, curLim = ref * (isBuy ? (1 - passiveBps / 10_000) : (1 + passiveBps / 10_000));
  const segs = [windowMin, ...repegs];
  for (let s = 0; s < segs.length; s++) {
    const dur = segs[s];
    const thr = isBuy ? curLim * 0.9998 : curLim * 1.0002;
    const end = Math.min(frames.length - 1, curStart + dur);
    for (let k = curStart; k < end; k++) {
      if ((isBuy && frames[k].l <= thr) || (!isBuy && frames[k].h >= thr)) {
        const entryDrift = isBuy ? (curLim / ref - 1) * 10_000 : (1 - curLim / ref) * 10_000;
        return { filled: 1, costBps: 2 + entryDrift, takerCostBps, driftBps: entryDrift, waitMin: k - i };
      }
    }
    curStart = end;
    curLim = frames[curStart].o * (isBuy ? (1 - passiveBps / 10_000) : (1 + passiveBps / 10_000));
  }
  const fb = frames[curStart];
  const impFb = estimateBookImpactBps(notUsd, side, frames[Math.max(0, curStart - 1)]);
  const driftBps = isBuy ? (fb.o / ref - 1) * 10_000 : (1 - fb.o / ref) * 10_000;
  return { filled: 0, costBps: 5 + impFb.totalBps + driftBps, takerCostBps, driftBps, waitMin: curStart - i };
}

async function main() {
  const syms = await pickSyms();
  const splitMs = Date.UTC(2026, 9, 15), purgeMs = 86_400_000;
  const policies = [
    ['LIM 15m', { windowMin: 15 }],
    ['LIM 30m (LIVE)', { windowMin: 30 }],
    ['LIM 60m', { windowMin: 60 }],
    ['LIM 120m', { windowMin: 120 }],
    ['LIM 240m', { windowMin: 240 }],
    ['REPEG 30+30m', { windowMin: 30, repegs: [30] }],
    ['REPEG 30+30+60m', { windowMin: 30, repegs: [30, 60] }],
    ['REPEG 60+60+120m', { windowMin: 60, repegs: [60, 120] }],
    ['PASSIVE +1bp LIM60', { windowMin: 60, passiveBps: 1 }],
    ['PASSIVE +3bp LIM60', { windowMin: 60, passiveBps: 3 }],
    ['PASSIVE +3bp REPEG 30+30+60', { windowMin: 30, repegs: [30, 60], passiveBps: 3 }]
  ];
  const sizes = [10_000, 100_000];
  const acc = sizes.map(() => policies.map(() => ({ n: 0, fill: 0, cost: 0, taker: 0, wait: 0, unf: 0, unfDrift: 0 })));
  const ds = [];

  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, '2026-07-15', '2026-12-25', { includeBook: true });
    for (let i = 60; i < frames.length - 260; i += 240) {
      const f = frames[i]; if (!f.hasBook || !(f.o > 0)) continue;
      let v5 = 0, v30 = 0;
      for (let k = i - 5; k < i; k++) if (frames[k].o > 0) v5 += ((frames[k].c / frames[k].o) - 1) ** 2;
      for (let k = i - 30; k < i; k++) if (frames[k].o > 0) v30 += ((frames[k].c / frames[k].o) - 1) ** 2;
      const rv5 = Math.sqrt(v5 / 5) * 10_000, rv30 = Math.sqrt(v30 / 30) * 10_000;
      const mom15 = frames[i - 15].c > 0 ? (f.o / frames[i - 15].c - 1) * 10_000 : 0;
      const d1 = (f.bid1Usd || 0) + (f.ask1Usd || 0), obi1 = d1 > 0 ? ((f.bid1Usd || 0) - (f.ask1Usd || 0)) / d1 : 0;
      const isOos = f.ts >= splitMs + purgeMs;

      for (const side of ['BUY', 'SELL']) {
        const sgn = side === 'BUY' ? 1 : -1;
        const r10 = simOrder(frames, i, side, 10_000, { windowMin: 30 });
        ds.push({
          ts: f.ts, y: r10.filled, ev: r10.takerCostBps - r10.costBps, cost: r10.costBps, taker: r10.takerCostBps,
          x: [Math.log1p(Math.max(0, rv5)), Math.log1p(Math.max(0, rv30)), rv5 / Math.max(1, rv30), Math.max(-500, Math.min(500, sgn * mom15)) / 100, sgn * obi1, Math.log10(Math.max(1000, d1)), Math.log1p(Math.max(0, r10.takerCostBps - 5))]
        });
        if (!isOos) continue;
        for (let si = 0; si < sizes.length; si++) {
          for (let pi = 0; pi < policies.length; pi++) {
            const r = (si === 0 && pi === 1) ? r10 : simOrder(frames, i, side, sizes[si], policies[pi][1]);
            const st = acc[si][pi];
            st.n++; st.fill += r.filled; st.cost += r.costBps; st.taker += r.takerCostBps; st.wait += r.waitMin;
            if (!r.filled) { st.unf++; st.unfDrift += r.driftBps; }
          }
        }
      }
    }
  }

  console.log('=== PHASE 19A: EXECUTION FRONTIER ON `5.12M` REAL `1m` `bookDepth` (OOS `Oct 16 -> Dec 25`) ===');
  for (let si = 0; si < sizes.length; si++) {
    console.log(`\n  --- ORDER SIZE: $${sizes[si].toLocaleString()} (OOS n=${acc[si][0].n}) ---`);
    const l30Avg = acc[si][1].cost / acc[si][1].n;
    for (let pi = 0; pi < policies.length; pi++) {
      const st = acc[si][pi];
      const takerAvg = st.taker / st.n, avgCost = st.cost / st.n;
      const saved = takerAvg - avgCost, vsL30 = l30Avg - avgCost;
      console.log(`  ${policies[pi][0].padEnd(28)} | fill:${(st.fill / st.n * 100).toFixed(1).padStart(5)}% | cost:${avgCost.toFixed(2).padStart(5)}bp (taker ${takerAvg.toFixed(2)}) | save:${saved >= 0 ? '+' : ''}${saved.toFixed(2)}bp | vsL30:${vsL30 >= 0 ? '+' : ''}${vsL30.toFixed(2)}bp | wait:${(st.wait / st.n).toFixed(1)}m | unfDrift:${st.unf ? (st.unfDrift / st.unf).toFixed(1) : '0.0'}bp`);
    }
  }

  console.log('\n  --- TWO-STAGE EV ML ROUTER vs `LIM 30m` ($10k, STRICT OOS) ---');
  const tr = ds.filter(r => r.ts < splitMs), te = ds.filter(r => r.ts >= splitMs + purgeMs);
  const D = tr[0].x.length;
  const mu = Array.from({ length: D }, (_, j) => mean(tr.map(r => r.x[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map(r => r.x[j]))));
  const nm = (x) => x.map((v, j) => (v - mu[j]) / sd[j]);
  const w = new Float64Array(D); let b = mean(tr.map(r => r.ev));
  const xTr = tr.map(r => nm(r.x));
  for (let ep = 0; ep < 250; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < tr.length; i++) {
      let pred = b; for (let j = 0; j < D; j++) pred += w[j] * xTr[i][j];
      const err = pred - tr[i].ev; gb += err; for (let j = 0; j < D; j++) gw[j] += err * xTr[i][j];
    }
    b -= 0.05 * (gb / tr.length);
    for (let j = 0; j < D; j++) w[j] -= 0.05 * ((gw[j] + 50 * w[j]) / tr.length);
  }
  const l30 = mean(te.map(r => r.cost)), tk = mean(te.map(r => r.taker));
  const evCost = mean(te.map(r => { const xn = nm(r.x); let p = b; for (let j = 0; j < D; j++) p += w[j] * xn[j]; return p >= 0 ? r.cost : r.taker; }));
  const pctLim = mean(te.map(r => { const xn = nm(r.x); let p = b; for (let j = 0; j < D; j++) p += w[j] * xn[j]; return p >= 0 ? 1 : 0; })) * 100;
  console.log(`  EV-ML (use LIM30 iff E[saved]>=0): Lim ${pctLim.toFixed(1)}% | cost ${evCost.toFixed(2)} bp | vs LIM30: ${(l30 - evCost >= 0 ? '+' : '')}${(l30 - evCost).toFixed(3)} bp | vs TAKER: +${(tk - evCost).toFixed(2)} bp`);
  console.log('=== PHASE 19A DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
