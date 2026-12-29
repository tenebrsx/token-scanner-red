/**
 * PHASE 27B — POST-ONLY LIMIT PRICE OFFSET (`-2 / -1 / 0 / +1 / +2 / +5 bp`)
 * & `REPEG 30+30+60m` ON `39,360` REAL `1m` `bookDepth` ORDERS
 *
 * Tests whether placing the limit price *slightly more passive* (+1/+2/+5 bp behind bid/ask
 * to capture extra spread on volatile coins!) or *slightly more aggressive* (-1/-2 bp)
 * beats exact `0 bp` (`bestBid` / `bestAsk`) on BOTH `$10k` and `$100k` real `bookDepth` orders!
 * Strict touch-through: `BUY` fills iff `low <= lim * 0.9998`, `SELL` iff `high >= lim * 1.0002`.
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

function simOffset(frames, i0, side, notionalUsd, { offsetBps = 0, wins = [30, 30] } = {}) {
  const n = frames.length, refPx = frames[i0].o;
  if (!(refPx > 0) || i0 + 125 >= n) return null;
  let curStart = i0;
  for (let wi = 0; wi < wins.length; wi++) {
    const basePx = frames[curStart].o;
    if (!(basePx > 0)) break;
    // +offsetBps = more passive (BUY lower, SELL higher); -offsetBps = more aggressive
    const lim = side === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const endK = Math.min(n - 2, curStart + wins[wi]);
    for (let k = curStart; k < endK; k++) {
      if ((side === 'BUY' && frames[k].l <= thr) || (side === 'SELL' && frames[k].h >= thr)) {
        const drift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
        return { costBps: drift + 2.0, maker: true };
      }
    }
    curStart = endK;
  }
  const px = frames[curStart].o;
  const bk = frames[Math.max(0, curStart - 1)];
  const imp = estimateBookImpactBps(notionalUsd, side, bk).totalBps;
  const drift = (side === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
  return { costBps: drift + imp + 5.0, maker: false };
}

async function main() {
  const syms = await pickCausalUniverse();
  const policies = [
    ['REPEG 30+30 off=-2bp', { offsetBps: -2, wins: [30, 30] }],
    ['REPEG 30+30 off= 0bp', { offsetBps: 0, wins: [30, 30] }],
    ['REPEG 30+30 off=+2bp', { offsetBps: 2, wins: [30, 30] }],
    ['REPEG 30+30 off=+5bp', { offsetBps: 5, wins: [30, 30] }],
    ['REPEG 30+30 off=+10bp', { offsetBps: 10, wins: [30, 30] }],
    ['REPEG 30+30 off=+20bp', { offsetBps: 20, wins: [30, 30] }],
    ['REPEG 30+30+60 off=0', { offsetBps: 0, wins: [30, 30, 60] }],
    ['REPEG 30+30+60 +5bp',  { offsetBps: 5, wins: [30, 30, 60] }],
    ['REPEG 30+30+60 +10bp', { offsetBps: 10, wins: [30, 30, 60] }],
    ['LIM 60m single off=0', { offsetBps: 0, wins: [60] }]
  ];
  const res = Object.fromEntries([10_000, 100_000].map((sz) => [sz, policies.map(() => ({ costs: [], mk: 0, n: 0 }))]));
  const startTs = Date.UTC(2026, 6, 15);

  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < frames.length - 125; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      for (const sz of [10_000, 100_000]) {
        for (const side of ['BUY', 'SELL']) {
          for (let pi = 0; pi < policies.length; pi++) {
            const r = simOffset(frames, i, side, sz, policies[pi][1]);
            if (!r || !Number.isFinite(r.costBps)) continue;
            const st = res[sz][pi]; st.costs.push(r.costBps); st.n++; if (r.maker) st.mk++;
          }
        }
      }
    }
  }
  for (const sz of [10_000, 100_000]) {
    console.log(`\n=== PHASE 27B: POST-ONLY OFFSET ($${sz/1000}k, n=${res[sz][0].n} orders) ===`);
    console.log('  POLICY                | meanCost | P95cost | maker% | vsOff0');
    const base = mean(res[sz][1].costs);
    for (let pi = 0; pi < policies.length; pi++) {
      const st = res[sz][pi], sc = [...st.costs].sort((a, b) => a - b);
      const mc = mean(st.costs), d = mc - base;
      console.log(`  ${policies[pi][0].padEnd(21)} | ${mc.toFixed(2).padStart(7)}b | ${pctile(sc,0.95).toFixed(1).padStart(6)}b | ${(st.mk/st.n*100).toFixed(1).padStart(5)}% | ${d>=0?'+':''}${d.toFixed(2)}b`);
    }
  }
  console.log('=== PHASE 27B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
