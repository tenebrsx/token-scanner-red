/**
 * PHASE 34 — STRICT H1/H2 BLIND SWEEP OF `ADAPT` EXECUTION PARAMETERS (`5.12M` `1m` BARS!)
 *
 * Fixes Phase 33D's spread-double-count bug: permanent impact multiplies ONLY `imp.impactBps`
 * (true book-walking consumption), NEVER `imp.halfSpreadBps`!
 * Splits chronologically into:
 *   - H1 (`2026-07-15 → 2026-10-04`, ~82d) — calibration
 *   - H2 (`2026-10-05 → 2026-12-25`, ~81d) — BLIND out-of-sample check!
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
  return [
    ...juneAdv.slice(0, 10).map((x) => x[1]),
    ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  ];
}

function twapRem(fr, refPx, cur, rem, sd, permFrac, slices = 6, stepMin = 5, cumPerm = 0) {
  const part = rem / slices;
  let cost = 0, perm = cumPerm;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * (drift + perm + imp.totalBps + 5.0);
    perm += permFrac * imp.impactBps; // WALK SLIP ONLY — never half-spread!
  }
  return cost;
}

function simP5ToTwap(fr, i0, sd, sz, { offsetBps = 5, qFrac = 0.04, permFrac = 0.35 } = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0) || i0 + 165 >= fr.length) return null;
  let rem = sz, cost = 0, maker = 0, cur = i0;
  for (const w of [30, 30, 60]) {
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
  if (rem > 1) cost += twapRem(fr, refPx, cur, rem, sd, permFrac, 6, 5, 0);
  return { costBps: cost / sz, makerFrac: maker / sz };
}

function simSlicedPassive(fr, i0, sd, sz, { slices = 6, stepMin = 5, waitMin = 15, offsetBps = 5, qFrac = 0.04, permFrac = 0.35 } = {}) {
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
      const imp = estimateBookImpactBps(rem, sd, b2);
      const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
      cost += rem * (drift + cumPerm + imp.totalBps + 5.0);
      cumPerm += permFrac * imp.impactBps; // WALK SLIP ONLY!
    }
  }
  return { costBps: cost / sz, makerFrac: maker / sz };
}

async function main() {
  const syms = await pickCausalUniverse();
  const sizes = [1_000, 10_000, 50_000, 100_000];
  const startTs = Date.UTC(2026, 6, 15);
  const splitTs = Date.UTC(2026, 9, 5); // H1 < Oct 5, H2 >= Oct 5 (BLIND!)
  const qMed = 0.04;
  const pf = 0.35;

  // 1) Sweep single-factor knobs on SL-P5 at $10k/$50k/$100k (H1 vs H2)
  const cfgs = [
    ['TAKER',          (fr, i, sd, sz) => ({ costBps: estimateBookImpactBps(sz, sd, fr[Math.max(0, i - 1)]).totalBps + 5.0, makerFrac: 0 })],
    ['TWAP30(6x5)',    (fr, i, sd, sz) => ({ costBps: twapRem(fr, fr[i].o, i, sz, sd, pf, 6, 5, 0) / sz, makerFrac: 0 })],
    ['P5->TW',         (fr, i, sd, sz) => simP5ToTwap(fr, i, sd, sz, { offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 4x5 w15 +5',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 4, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w15 +5',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 8x5 w15 +5',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 8, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 12x5 w15 +5', (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 12, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w15 +0',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 0, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w15 +2',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 2, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w15 +8',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 15, offsetBps: 8, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w10 +5',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 10, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL 6x5 w25 +5',  (fr, i, sd, sz) => simSlicedPassive(fr, i, sd, sz, { slices: 6, stepMin: 5, waitMin: 25, offsetBps: 5, qFrac: qMed, permFrac: pf })],
    ['SL DYN w15 +5',  (fr, i, sd, sz) => {
      const bk = fr[Math.max(0, i - 1)];
      const b02 = Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
      const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
      return simSlicedPassive(fr, i, sd, sz, { slices: nSl, stepMin: 5, waitMin: 15, offsetBps: 5, qFrac: qMed, permFrac: pf });
    }]
  ];

  const store = new Map();
  const add = (k, c, mk) => { let v = store.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; store.set(k, v); } v.c.push(c); v.mk += mk; v.n++; };

  // Also test ratioThr plateau for ADAPT (P5->TW vs SL DYN w15 +5)
  const ratios = [0.02, 0.05, 0.10, 0.20, 0.40];
  const rStore = new Map();
  const addR = (k, c) => { let v = rStore.get(k); if (!v) { v = []; rStore.set(k, v); } v.push(c); };

  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < fr.length - 170; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 8 !== 0) continue; // 3x/day
      const h = f.ts < splitTs ? 'H1' : 'H2';
      const bk0 = fr[Math.max(0, i - 1)];
      for (const sz of sizes) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (bk0.bid02Usd || 10_000) : (bk0.ask02Usd || 10_000));
          const outs = cfgs.map(([, fn]) => fn(fr, i, sd, sz));
          for (let ci = 0; ci < cfgs.length; ci++) {
            const r = outs[ci]; if (!r || !Number.isFinite(r.costBps)) continue;
            add(`${h}|${sz}|${ci}`, r.costBps, r.makerFrac);
            add(`ALL|${sz}|${ci}`, r.costBps, r.makerFrac);
          }
          const p5 = outs[2], slDyn = outs[12];
          if (p5 && slDyn) {
            for (const rt of ratios) {
              const pick = sz <= rt * b02 ? p5.costBps : slDyn.costBps;
              addR(`${h}|${sz}|${rt}`, pick);
              addR(`ALL|${sz}|${rt}`, pick);
            }
          }
        }
      }
    }
  }

  console.log('=== PHASE 34 (WALK-SLIP-ONLY perm=0.35x, q=0.04) — H1 vs BLIND H2 ===');
  console.log('Policy          | $1k ALL (H1/H2)      | $10k ALL (H1/H2)     | $50k ALL (H1/H2)     | $100k ALL (H1/H2)    | $100k P95 / mk%');
  for (let ci = 0; ci < cfgs.length; ci++) {
    const nm = cfgs[ci][0].padEnd(15);
    const cols = sizes.map((sz) => {
      const a = mean(store.get(`ALL|${sz}|${ci}`).c).toFixed(1);
      const h1 = mean(store.get(`H1|${sz}|${ci}`).c).toFixed(1);
      const h2 = mean(store.get(`H2|${sz}|${ci}`).c).toFixed(1);
      return `${a.padStart(5)}(${h1}/${h2})`.padEnd(20);
    });
    const s100 = store.get(`ALL|100000|${ci}`);
    const p95 = pctile([...s100.c].sort((a, b) => a - b), 0.95).toFixed(0);
    const mk = ((s100.mk / s100.n) * 100).toFixed(0);
    console.log(`${nm} | ${cols.join(' | ')} | p95:${p95} ${mk}%`);
  }

  console.log('\n=== PHASE 34 ADAPT RATIO PLATEAU (P5->TW if clip <= r*b02 else SL DYN w15 +5) ===');
  for (const rt of ratios) {
    const row = sizes.map((sz) => {
      const a = mean(rStore.get(`ALL|${sz}|${rt}`)).toFixed(1);
      const h1 = mean(rStore.get(`H1|${sz}|${rt}`)).toFixed(1);
      const h2 = mean(rStore.get(`H2|${sz}|${rt}`)).toFixed(1);
      return `$${sz/1000}k:${a}(${h1}/${h2})`;
    }).join(' | ');
    console.log(`  r=${rt.toFixed(2)} | ${row}`);
  }
  console.log('=== PHASE 34 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
