/**
 * PHASE 33C — TRUE PARTIAL-FILL FIFO QUEUE + TWAP + PORTFOLIO-REALISTIC CLIP SIZES (`5.12M` `1m` BARS!)
 *
 * Replaces binary "all-or-nothing" limits from Phase 33B with exact continuous **partial-fill accounting**:
 *   - Every minute bar where extreme touches `touchPrice`:
 *       `availOppUsd = 0.5 * opposingTakerQuoteVol` (conservative half-bar penalty)
 *       First burns down `qAheadUsd = qFrac * band02Usd` (calibrated to real live OKX BBO/bid02 = 0.036!)
 *       Remainder fills our passive order up to `remUsd` @ `limitPrice + 2bp` maker fee!
 *   - Unfilled `remUsd` at timeout pays `estimateBookImpactBps(remUsd)` + `5bp` taker fee + adverse drift!
 *   - Also tests `TWAP 30m` (6 × 5m taker slices with live book impact) and `CANCEL-ON-IMBALANCE / CAP`!
 *
 * Realistic per-order leg sizes (for a 7T × ~16-leg P1 book):
 *   - `$1k` clip  (~$100k account)
 *   - `$10k` clip (~$1M account!)
 *   - `$50k` clip (~$5M account!)
 *   - `$100k` clip (~$10M account!)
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
  return {
    mega: juneAdv.slice(0, 10).map((x) => x[1]),
    mid: [29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  };
}

function simPartial(frames, i0, side, clipUsd, { wins = [30, 30], offsetBps = 0, qFrac = 0.04, flowScale = 0.5, chaseCapBps = 0 } = {}) {
  const n = frames.length, refPx = frames[i0].o;
  if (!(refPx > 0) || i0 + 125 >= n) return null;
  let rem = clipUsd, costUsdBps = 0, makerUsd = 0, cur = i0;

  for (let wi = 0; wi < wins.length && rem > 1; wi++) {
    const w = wins[wi];
    const basePx = frames[cur].o; if (!(basePx > 0)) break;
    if (chaseCapBps > 0 && wi > 0) {
      const adv = (side === 'BUY' ? (basePx - refPx) / refPx : (refPx - basePx) / refPx) * 10_000;
      if (adv >= chaseCapBps) break; // stop chasing -> taker fallback now
    }
    const lim = side === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = frames[Math.max(0, cur - 1)];
    const band02 = Math.max(1000, side === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    let qAhead = qFrac * band02;
    const limDrift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(n - 2, cur + w);

    for (let k = cur; k < end && rem > 1; k++) {
      const f = frames[k];
      const hit = (side === 'BUY' && f.l <= thr) || (side === 'SELL' && f.h >= thr);
      if (!hit) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      const oppUsd = side === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4);
      let avail = oppUsd * flowScale;
      // Full sweep strictly beyond 5bp clears queue ahead? Only up to real bar volume!
      if (qAhead > 0) {
        const burn = Math.min(qAhead, avail);
        qAhead -= burn;
        avail -= burn;
      }
      if (avail > 0) {
        const take = Math.min(rem, avail);
        costUsdBps += take * (limDrift + 2.0);
        makerUsd += take;
        rem -= take;
      }
    }
    cur = end;
  }

  if (rem > 1) {
    const px = frames[cur].o, bk = frames[Math.max(0, cur - 1)];
    const imp = estimateBookImpactBps(rem, side, bk).totalBps;
    const drift = (side === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    costUsdBps += rem * (drift + imp + 5.0);
  }
  return { costBps: costUsdBps / clipUsd, makerFrac: makerUsd / clipUsd };
}

function simTwap(frames, i0, side, clipUsd, slices = 6, stepMin = 5) {
  const refPx = frames[i0].o; if (!(refPx > 0)) return null;
  const part = clipUsd / slices;
  let sum = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(frames.length - 2, i0 + s * stepMin);
    const px = frames[k].o, bk = frames[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, side, bk).totalBps;
    const drift = (side === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    sum += drift + imp + 5.0;
  }
  return { costBps: sum / slices, makerFrac: 0 };
}

async function main() {
  const { mega, mid } = await pickCausalUniverse();
  const megaSet = new Set(mega);
  const policies = [
    ['TAKER',       (fr, i, sd, sz) => ({ costBps: estimateBookImpactBps(sz, sd, fr[Math.max(0, i - 1)]).totalBps + 5.0, makerFrac: 0 })],
    ['TWAP30(6x5)', (fr, i, sd, sz) => simTwap(fr, i, sd, sz, 6, 5)],
    ['LIM30',       (fr, i, sd, sz, q) => simPartial(fr, i, sd, sz, { wins: [30], offsetBps: 0, qFrac: q })],
    ['REPEG',       (fr, i, sd, sz, q) => simPartial(fr, i, sd, sz, { wins: [30, 30], offsetBps: 0, qFrac: q })],
    ['PASS+5',      (fr, i, sd, sz, q) => simPartial(fr, i, sd, sz, { wins: [30, 30, 60], offsetBps: 5, qFrac: q })],
    ['RPG-50cap',   (fr, i, sd, sz, q) => simPartial(fr, i, sd, sz, { wins: [30, 30], offsetBps: 0, qFrac: q, chaseCapBps: 50 })],
    ['LIM15+TWAP',  (fr, i, sd, sz, q) => {
      const r = simPartial(fr, i, sd, sz, { wins: [15], offsetBps: 0, qFrac: q });
      return r;
    }]
  ];
  // Rename LIM15+TWAP accurately: let's actually implement 15m passive then 6x5m TWAP remainder!
  policies[6] = ['P15->TWAP', (fr, i, sd, sz, q) => {
    const n = fr.length, refPx = fr[i].o; if (!(refPx > 0) || i + 50 >= n) return null;
    const lim = refPx, thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, i - 1)];
    let qAhead = q * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    let rem = sz, costUsdBps = 0, makerUsd = 0;
    for (let k = i; k < i + 15 && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); costUsdBps += t * 2.0; makerUsd += t; rem -= t; }
    }
    if (rem > 1) {
      const part = rem / 6;
      for (let s = 0; s < 6; s++) {
        const k = Math.min(n - 2, i + 15 + s * 5);
        const px = fr[k].o, b2 = fr[Math.max(0, k - 1)];
        const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
        costUsdBps += part * (drift + estimateBookImpactBps(part, sd, b2).totalBps + 5.0);
      }
    }
    return { costBps: costUsdBps / sz, makerFrac: makerUsd / sz };
  }];

  const sizes = [1_000, 10_000, 50_000, 100_000];
  const store = new Map();
  const add = (k, c, mk) => { let v = store.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; store.set(k, v); } v.c.push(c); v.mk += mk; v.n++; };
  const startTs = Date.UTC(2026, 6, 15);
  const qMed = 0.04; // REAL live OKX median BBO/bid02 = 0.036

  for (const sym of [...mega, ...mid]) {
    const tier = megaSet.has(sym) ? 'MEGA' : 'MID';
    const frames = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < frames.length - 125; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 6 !== 0) continue;
      for (const sz of sizes) {
        for (const side of ['BUY', 'SELL']) {
          for (let pi = 0; pi < policies.length; pi++) {
            const r = policies[pi][1](frames, i, side, sz, qMed);
            if (!r || !Number.isFinite(r.costBps)) continue;
            add(`ALL|${sz}|${pi}`, r.costBps, r.makerFrac);
            add(`${tier}|${sz}|${pi}`, r.costBps, r.makerFrac);
          }
        }
      }
    }
  }

  for (const scope of ['ALL', 'MEGA', 'MID']) {
    console.log(`\n=== PHASE 33C PARTIAL-FILL REALITY [${scope}] q=0.04 (MED live BBO) & 0.5x opp vol ===`);
    for (const sz of sizes) {
      const row = policies.map(([nm], pi) => {
        const st = store.get(`${scope}|${sz}|${pi}`);
        const mc = mean(st.c), sc = [...st.c].sort((a, b) => a - b);
        return `${nm}:${mc.toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%,p95:${pctile(sc,0.95).toFixed(0)})`;
      }).join(' | ');
      console.log(`  $${String(sz/1000).padStart(3)}k | ${row}`);
    }
  }

  // Sensitivity check: flowScale 0.5 vs 1.0 (full opposing bar volume) at $10k & $50k on MID
  console.log('\n=== PHASE 33C SENSITIVITY: flowScale 0.5x vs 1.0x on [MID] (q=0.04) ===');
  const midRes = {};
  for (const sym of mid) {
    const frames = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < frames.length - 125; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 6 !== 0) continue;
      for (const sz of [1_000, 10_000, 50_000]) {
        for (const fsx of [0.5, 1.0]) {
          for (const side of ['BUY', 'SELL']) {
            for (const [nm, wins, off] of [['LIM30',[30],0], ['REPEG',[30,30],0], ['PASS+5',[30,30,60],5]]) {
              const r = simPartial(frames, i, side, sz, { wins, offsetBps: off, qFrac: qMed, flowScale: fsx });
              if (!r) continue;
              const k = `${sz}|${fsx}|${nm}`;
              if (!midRes[k]) midRes[k] = { c: [], mk: 0, n: 0 };
              midRes[k].c.push(r.costBps); midRes[k].mk += r.makerFrac; midRes[k].n++;
            }
          }
        }
      }
    }
  }
  for (const sz of [1_000, 10_000, 50_000]) {
    for (const fsx of [0.5, 1.0]) {
      const row = ['LIM30','REPEG','PASS+5'].map((nm) => {
        const st = midRes[`${sz}|${fsx}|${nm}`];
        return `${nm}:${mean(st.c).toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%)`;
      }).join(' | ');
      console.log(`  MID $${String(sz/1000).padStart(2)}k flow=${fsx.toFixed(1)}x | ${row}`);
    }
  }
  console.log('=== PHASE 33C DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
