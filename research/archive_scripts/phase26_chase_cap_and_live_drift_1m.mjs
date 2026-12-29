/**
 * PHASE 26 — `CHASE-CAP` (ADVERSE-SELECTION STOP ON PASSIVE `LIMIT 30m`)
 *
 * Triggered directly by today's REAL live `BTWUSDT` `OKX` order (`+495.66 bp` runaway drift in 30m
 * while chasing a `3 bp` maker discount!).
 *
 * Tests on `5.12M` real `1m` `bookDepth` bars (`20` causal alts, `164d`, `2` samples/day = `~13,000`
 * real orders) strictly comparing:
 *   1. `IMMEDIATE TAKER (+1m)`
 *   2. `LIM 30m` (no chase-cap — current live baseline)
 *   3. `LIM 30m + CHASE-CAP` (`25 / 50 / 75 / 100 / 150 / 200 / 300 bp` — if `close` runs >= X bp
 *      against us before 30m, cancel & cross at next `1m` open + real `bookDepth` impact + 5bp fee!)
 *   4. `REPEG 30+30m` (no chase-cap) vs `REPEG 30+30m + CHASE-CAP (100 / 150 / 200 bp)`!
 *   5. `P95` and `P99` **worst-order adverse drift** (tail risk!) — does `CHASE-CAP` chop the
 *      `BTWUSDT`-style `-496 bp` tail WITHOUT hurting mean net execution cost?!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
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

function simOrder(frames, i0, side, notionalUsd, { maxWin = 30, repegMax = 0, chaseCapBps = Infinity } = {}) {
  const n = frames.length, refPx = frames[i0].o;
  if (!(refPx > 0) || i0 + 65 >= n) return null;
  const takerCost = (k) => {
    const px = frames[k].o; if (!(px > 0)) return null;
    const bk = frames[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(notionalUsd, side, bk).totalBps;
    const drift = (side === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    return { costBps: drift + imp + 5.0, maker: false, chased: false };
  };
  let curStart = i0, lim = refPx, repegs = 0;
  while (true) {
    const thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const endK = Math.min(n - 2, curStart + maxWin);
    for (let k = curStart; k < endK; k++) {
      if ((side === 'BUY' && frames[k].l <= thr) || (side === 'SELL' && frames[k].h >= thr)) {
        const drift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
        return { costBps: drift + 2.0, maker: true, chased: false };
      }
      if (chaseCapBps < Infinity) {
        const adv = (side === 'BUY' ? (frames[k].c - refPx) / refPx : (refPx - frames[k].c) / refPx) * 10_000;
        if (adv >= chaseCapBps) {
          const tc = takerCost(k + 1);
          return tc ? { ...tc, chased: true } : null;
        }
      }
    }
    if (repegs < repegMax) {
      repegs++; curStart = endK; lim = frames[endK].o;
      if (!(lim > 0)) return takerCost(endK);
    } else return takerCost(endK);
  }
}

async function main() {
  const syms = await pickCausalUniverse();
  const policies = [
    ['IMMEDIATE TAKER', { imm: true }],
    ['LIM30 (NO CAP)', { maxWin: 30, repegMax: 0, chaseCapBps: Infinity }],
    ['LIM30 CAP  25bp', { maxWin: 30, repegMax: 0, chaseCapBps: 25 }],
    ['LIM30 CAP  50bp', { maxWin: 30, repegMax: 0, chaseCapBps: 50 }],
    ['LIM30 CAP  75bp', { maxWin: 30, repegMax: 0, chaseCapBps: 75 }],
    ['LIM30 CAP 100bp', { maxWin: 30, repegMax: 0, chaseCapBps: 100 }],
    ['LIM30 CAP 150bp', { maxWin: 30, repegMax: 0, chaseCapBps: 150 }],
    ['LIM30 CAP 200bp', { maxWin: 30, repegMax: 0, chaseCapBps: 200 }],
    ['REPEG 30+30 (NO CAP)', { maxWin: 30, repegMax: 1, chaseCapBps: Infinity }],
    ['REPEG CAP 100bp', { maxWin: 30, repegMax: 1, chaseCapBps: 100 }],
    ['REPEG CAP 150bp', { maxWin: 30, repegMax: 1, chaseCapBps: 150 }],
    ['REPEG CAP 200bp', { maxWin: 30, repegMax: 1, chaseCapBps: 200 }]
  ];
  const res = Object.fromEntries([10_000, 100_000].map((sz) => [sz, policies.map(() => ({ costs: [], mk: 0, ch: 0, n: 0 }))]));
  const startTs = Date.UTC(2026, 6, 15);

  for (const sym of syms) {
    const frames = await loadHighFidelitySymbol(sym, START_DAY, END_DAY, { includeBook: true });
    for (let i = 0; i < frames.length - 65; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue; // every 4h, 6x/day
      for (const sz of [10_000, 100_000]) {
        for (const side of ['BUY', 'SELL']) {
          for (let pi = 0; pi < policies.length; pi++) {
            const [, o] = policies[pi];
            let r;
            if (o.imm) {
              const bk = frames[Math.max(0, i - 1)];
              r = { costBps: estimateBookImpactBps(sz, side, bk).totalBps + 5.0, maker: false, chased: false };
            } else r = simOrder(frames, i, side, sz, o);
            if (!r || !Number.isFinite(r.costBps)) continue;
            const st = res[sz][pi]; st.costs.push(r.costBps); st.n++; if (r.maker) st.mk++; if (r.chased) st.ch++;
          }
        }
      }
    }
  }

  for (const sz of [10_000, 100_000]) {
    console.log(`\n=== PHASE 26: CHASE-CAP ON REAL 1m bookDepth ($${(sz/1000)}k, n=${res[sz][0].n} orders) ===`);
    console.log('  POLICY                | meanCost | P95cost  P99cost  maxCost | maker%  chase% | vsLIM30');
    const limBase = mean(res[sz][1].costs);
    for (let pi = 0; pi < policies.length; pi++) {
      const st = res[sz][pi];
      const sc = [...st.costs].sort((a, b) => a - b);
      const mc = mean(st.costs), d = mc - limBase;
      console.log(`  ${policies[pi][0].padEnd(21)} | ${mc.toFixed(2).padStart(7)}b | ${pctile(sc,0.95).toFixed(1).padStart(6)}b ${pctile(sc,0.99).toFixed(1).padStart(7)}b ${sc[sc.length-1].toFixed(0).padStart(7)}b | ${(st.mk/st.n*100).toFixed(1).padStart(5)}% ${(st.ch/st.n*100).toFixed(1).padStart(6)}% | ${d >= 0 ? '+' : ''}${d.toFixed(2)}b`);
    }
  }
  console.log('=== PHASE 26 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
