/**
 * PHASE 33D — CHILD-SLICED PASSIVE (`6×5m`) + PERMANENT IMPACT STRESS TEST (`5.12M` `1m` BARS!)
 *
 * Stress-tests `TWAP30` against **permanent market impact** (`permFrac ∈ {0.0, 0.35, 0.70}` of each
 * taker slice permanently pushes ALL remaining slices adversely!), and pits:
 *   - `TAKER`
 *   - `TWAP30` (`6 × 5m` taker)
 *   - `REPEG -> TWAP` (`30+30m` partial passive, then `6 × 5m` TWAP remainder)
 *   - `PASS+5 -> TWAP` (`30+30+60m` @ `+5bp` partial passive, then `6 × 5m` TWAP remainder)
 *   - `SLICED-P0` (`6 × 5m` staggered child limits @ `0bp`, each `clip/6`, falling back individually to `clip/6` taker!)
 *   - `SLICED-P5` (`6 × 5m` staggered child limits @ `+5bp`, each `clip/6`, falling back individually!)
 *   - **`ADAPTIVE-SZ`** (if `clip <= 0.10 * band02`: `PASS+5 -> TWAP`; else `SLICED-P5`!)
 * Under real live OKX median queue `q=0.04` & `0.5x` opposing trade-through volume!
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

function twapRemainder(fr, refPx, cur, rem, sd, permFrac, slices = 6, stepMin = 5, cumPermBps = 0) {
  const part = rem / slices;
  let cost = 0, perm = cumPermBps;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk).totalBps;
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * (drift + perm + imp + 5.0);
    perm += permFrac * imp;
  }
  return { cost, perm };
}

function simParentToTwap(fr, i0, sd, sz, { wins = [30, 30], offsetBps = 0, qFrac = 0.04, permFrac = 0.35 } = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0) || i0 + 160 >= fr.length) return null;
  let rem = sz, cost = 0, maker = 0, cur = i0;
  for (const w of wins) {
    if (rem <= 1) break;
    const basePx = fr[cur].o; if (!(basePx > 0)) break;
    const lim = sd === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, cur - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const limDrift = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(fr.length - 35, cur + w);
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (limDrift + 2.0); maker += t; rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapRemainder(fr, refPx, cur, rem, sd, permFrac, 6, 5, 0).cost;
  return { costBps: cost / sz, makerFrac: maker / sz };
}

function simChildSlicedPassive(fr, i0, sd, sz, { slices = 6, stepMin = 5, waitMin = 15, offsetBps = 5, qFrac = 0.04, permFrac = 0.35 } = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0) || i0 + slices * stepMin + waitMin + 5 >= fr.length) return null;
  const part = sz / slices;
  let cost = 0, maker = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = i0 + s * stepMin;
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const lim = sd === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, start - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const limDrift = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part;
    const end = start + waitMin;
    for (let k = start; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (limDrift + cumPerm + 2.0); maker += t; rem -= t; }
    }
    if (rem > 1) {
      const px = fr[end].o, b2 = fr[Math.max(0, end - 1)];
      const imp = estimateBookImpactBps(rem, sd, b2).totalBps;
      const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
      cost += rem * (drift + cumPerm + imp + 5.0);
      cumPerm += permFrac * imp;
    }
  }
  return { costBps: cost / sz, makerFrac: maker / sz };
}

async function main() {
  const { mega, mid } = await pickCausalUniverse();
  const megaSet = new Set(mega);
  const sizes = [1_000, 10_000, 50_000, 100_000];
  const permFracs = [0.0, 0.35, 0.70];
  const qMed = 0.04;
  const startTs = Date.UTC(2026, 6, 15);
  const polNames = ['TAKER', 'TWAP30', 'RPG->TW', 'P5->TW', 'SL-P0', 'SL-P5', 'ADAPT'];
  const store = new Map();
  const add = (k, c, mk) => { let v = store.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; store.set(k, v); } v.c.push(c); v.mk += mk; v.n++; };

  for (const sym of [...mega, ...mid]) {
    const tier = megaSet.has(sym) ? 'MEGA' : 'MID';
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < fr.length - 165; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 6 !== 0) continue;
      const bk0 = fr[Math.max(0, i - 1)];
      for (const sz of sizes) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (bk0.bid02Usd || 10_000) : (bk0.ask02Usd || 10_000));
          for (const pf of permFracs) {
            const res = [
              { costBps: estimateBookImpactBps(sz, sd, bk0).totalBps + 5.0, makerFrac: 0 },
              { costBps: twapRemainder(fr, f.o, i, sz, sd, pf, 6, 5, 0).cost / sz, makerFrac: 0 },
              simParentToTwap(fr, i, sd, sz, { wins: [30, 30], offsetBps: 0, qFrac: qMed, permFrac: pf }),
              simParentToTwap(fr, i, sd, sz, { wins: [30, 30, 60], offsetBps: 5, qFrac: qMed, permFrac: pf }),
              simChildSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 0, qFrac: qMed, permFrac: pf }),
              simChildSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf })
            ];
            res.push(sz <= 0.10 * b02 ? res[3] : res[5]);
            for (let pi = 0; pi < polNames.length; pi++) {
              const r = res[pi]; if (!r || !Number.isFinite(r.costBps)) continue;
              add(`ALL|${pf}|${sz}|${pi}`, r.costBps, r.makerFrac);
              if (pf === 0.35) add(`${tier}|${pf}|${sz}|${pi}`, r.costBps, r.makerFrac);
            }
          }
        }
      }
    }
  }

  for (const pf of permFracs) {
    console.log(`\n=== PHASE 33D [ALL] permImpact=${pf.toFixed(2)}x (q=0.04, 0.5x opp vol) ===`);
    for (const sz of sizes) {
      const row = polNames.map((nm, pi) => {
        const st = store.get(`ALL|${pf}|${sz}|${pi}`);
        const mc = mean(st.c), sc = [...st.c].sort((a, b) => a - b);
        return `${nm}:${mc.toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%,p95:${pctile(sc,0.95).toFixed(0)})`;
      }).join(' | ');
      console.log(`  $${String(sz/1000).padStart(3)}k | ${row}`);
    }
  }
  for (const tier of ['MEGA', 'MID']) {
    console.log(`\n=== PHASE 33D [${tier}] permImpact=0.35x ===`);
    for (const sz of sizes) {
      const row = polNames.map((nm, pi) => {
        const st = store.get(`${tier}|0.35|${sz}|${pi}`);
        const mc = mean(st.c), sc = [...st.c].sort((a, b) => a - b);
        return `${nm}:${mc.toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%,p95:${pctile(sc,0.95).toFixed(0)})`;
      }).join(' | ');
      console.log(`  $${String(sz/1000).padStart(3)}k | ${row}`);
    }
  }
  console.log('=== PHASE 33D DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
