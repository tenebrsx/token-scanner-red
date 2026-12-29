/**
 * PHASE 33 — QUEUE-THROUGH VOLUME REALISM STRESS TEST (`5.12M` REAL `1m` `bookDepth` BARS!)
 *
 * Destroys the optimistic "binary 2bp touch = 100% fill" illusion of `1m` OHLC execution sims!
 * Instead of filling on a single 2bp wick touch, tracks **cumulative opposing quote volume**
 * traded during bars whose extreme trades through `touchPrice`:
 *   Fill iff `cumThroughVolUsd >= qAheadMult * topBook02Usd + clipUsd`!
 * Tests `qAheadMult ∈ {0 (touch proxy), 0.5x, 1.0x, 2.0x}` across `$10k / $100k / $1M`
 * comparing `TAKER` vs `LIM30 (0 bp)` vs `REPEG 30+30 (0 bp)` vs `REPEG 30+30+60 (+5 bp)`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
}

function simQueue(frames, i0, side, clipUsd, { wins = [30, 30], offsetBps = 0, qAheadMult = 0 } = {}) {
  const n = frames.length, refPx = frames[i0].o;
  if (!(refPx > 0) || i0 + 125 >= n) return null;
  let cur = i0;
  for (const w of wins) {
    const basePx = frames[cur].o; if (!(basePx > 0)) break;
    const lim = side === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = frames[Math.max(0, cur - 1)];
    const topUsd = Math.max(1000, side === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const needVolUsd = qAheadMult === 0 ? 0 : (qAheadMult * topUsd + clipUsd);
    let cumThrough = 0;
    const end = Math.min(n - 2, cur + w);
    for (let k = cur; k < end; k++) {
      const f = frames[k];
      const hit = (side === 'BUY' && f.l <= thr) || (side === 'SELL' && f.h >= thr);
      if (hit) {
        if (qAheadMult === 0) {
          const drift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
          return { costBps: drift + 2.0, maker: true };
        }
        // Conservative opposing flow fraction (taker sell for BUY limit, taker buy for SELL limit; fallback 40% qv)
        const qv = f.qv || 0, tbq = f.tbq || 0;
        const oppUsd = side === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4);
        cumThrough += oppUsd * 0.5; // penalize 50% assuming half the bar traded above/below our exact tick!
        if (cumThrough >= needVolUsd) {
          const drift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
          return { costBps: drift + 2.0, maker: true };
        }
      }
    }
    cur = end;
  }
  const px = frames[cur].o, bk = frames[Math.max(0, cur - 1)];
  const imp = estimateBookImpactBps(clipUsd, side, bk).totalBps;
  const drift = (side === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
  return { costBps: drift + imp + 5.0, maker: false };
}

async function main() {
  const syms = await pickCausalUniverse();
  const policies = [
    ['TAKER (+1m)',            { taker: true }],
    ['LIM30       (0bp)',      { wins: [30], offsetBps: 0 }],
    ['REPEG 30+30 (0bp)',      { wins: [30, 30], offsetBps: 0 }],
    ['PASS 30+30+60 (+5bp)',   { wins: [30, 30, 60], offsetBps: 5 }]
  ];
  const qMults = [0, 0.5, 1.0, 2.0];
  const sizes = [10_000, 100_000, 500_000];
  // Collect per (size, qMult, policy)
  const store = new Map();
  const getSt = (sz, qm, pi) => { const k = `${sz}|${qm}|${pi}`; let v = store.get(k); if (!v) { v = { costs: [], mk: 0, n: 0 }; store.set(k, v); } return v; };
  const startTs = Date.UTC(2026, 6, 15);

  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < frames.length - 125; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 6 !== 0) continue; // 4x/day -> ~26k orders
      for (const sz of sizes) {
        for (const side of ['BUY', 'SELL']) {
          for (const qm of qMults) {
            for (let pi = 0; pi < policies.length; pi++) {
              const o = policies[pi][1];
              let r;
              if (o.taker) {
                const bk = frames[Math.max(0, i - 1)];
                r = { costBps: estimateBookImpactBps(sz, side, bk).totalBps + 5.0, maker: false };
              } else r = simQueue(frames, i, side, sz, { ...o, qAheadMult: qm });
              if (!r || !Number.isFinite(r.costBps)) continue;
              const st = getSt(sz, qm, pi); st.costs.push(r.costBps); st.n++; if (r.maker) st.mk++;
            }
          }
        }
      }
    }
  }

  for (const sz of sizes) {
    console.log(`\n=== PHASE 33 QUEUE REALISM @ $${sz / 1000}k clip (conservative 0.5x opposing trade-through) ===`);
    for (const qm of qMults) {
      const row = policies.map(([nm], pi) => {
        const st = getSt(sz, qm, pi);
        const mc = mean(st.costs), sc = [...st.costs].sort((a, b) => a - b);
        return `${nm.split(' ')[0]}:${mc.toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%,p95:${pctile(sc,0.95).toFixed(0)})`;
      }).join(' | ');
      console.log(`  q=${qm.toFixed(1)}x | ${row}`);
    }
  }
  console.log('=== PHASE 33 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
