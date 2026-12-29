/**
 * PHASE 33B — EMPIRICALLY CALIBRATED QUEUE-THROUGH EXECUTION REALISM (`5.12M` `1m` `bookDepth` BARS!)
 *
 * Calibrates `queueAhead` from REAL live OKX top-50 L2 snapshots (`BBO / bid02Usd`: P25=0.018, Med=0.036, P75=0.160!):
 *   - `q=0.00`: naive binary 2bp touch proxy (upper bound)
 *   - `q=0.02`: P25 live BBO queue (`2%` of ±0.2% band)
 *   - `q=0.04`: **Median live BBO queue** (`4%` of ±0.2% band)
 *   - `q=0.16`: P75 live BBO queue (`16%` of ±0.2% band)
 *   - `q=0.35`: extreme torture (9× median BBO queue!)
 *   - `SWEEP5`: bar trades >= 5 bp strictly past limit (guaranteed BBO clear, zero vol assumption)
 *
 * ALSO splits `MEGA TOP-10` vs `MID/THIN #30-#150`, measures exact adverse-selection fill-rate
 * crossover, and tests `CLIP` sizes `$10k / $100k / $500k` across `TAKER / LIM30 / REPEG / PASS+5bp`.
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
  const mega = juneAdv.slice(0, 10).map((x) => x[1]);
  const mid = [29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1]);
  return { mega, mid };
}

function simOrder(frames, i0, side, clipUsd, { wins = [30, 30], offsetBps = 0, qFrac = 0, sweep5 = false } = {}) {
  const n = frames.length, refPx = frames[i0].o;
  if (!(refPx > 0) || i0 + 125 >= n) return null;
  let cur = i0;
  for (const w of wins) {
    const basePx = frames[cur].o; if (!(basePx > 0)) break;
    const lim = side === 'BUY' ? basePx * (1 - offsetBps / 10_000) : basePx * (1 + offsetBps / 10_000);
    const thr = sweep5
      ? (side === 'BUY' ? lim * 0.9995 : lim * 1.0005)
      : (side === 'BUY' ? lim * 0.9998 : lim * 1.0002);
    const bk = frames[Math.max(0, cur - 1)];
    const band02 = Math.max(1000, side === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const needVolUsd = (qFrac === 0 || sweep5) ? 0 : (qFrac * band02 + clipUsd);
    let cumThrough = 0;
    const end = Math.min(n - 2, cur + w);
    for (let k = cur; k < end; k++) {
      const f = frames[k];
      const hit = (side === 'BUY' && f.l <= thr) || (side === 'SELL' && f.h >= thr);
      if (hit) {
        if (qFrac === 0 || sweep5) {
          const drift = (side === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
          return { costBps: drift + 2.0, maker: true };
        }
        const qv = f.qv || 0, tbq = f.tbq || 0;
        const oppUsd = side === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4);
        cumThrough += oppUsd * 0.5;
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
  const { mega, mid } = await pickCausalUniverse();
  const megaSet = new Set(mega);
  const policies = [
    ['TAKER',   { taker: true }],
    ['LIM30',   { wins: [30], offsetBps: 0 }],
    ['REPEG',   { wins: [30, 30], offsetBps: 0 }],
    ['PASS+5',  { wins: [30, 30, 60], offsetBps: 5 }]
  ];
  const regimes = [
    ['q=0.00(touch)', { qFrac: 0 }],
    ['q=0.02(P25)  ', { qFrac: 0.02 }],
    ['q=0.04(MED)  ', { qFrac: 0.04 }],
    ['q=0.16(P75)  ', { qFrac: 0.16 }],
    ['q=0.35(9xMED)', { qFrac: 0.35 }],
    ['SWEEP>=5bp   ', { sweep5: true }]
  ];
  const sizes = [10_000, 100_000, 500_000];
  const store = new Map();
  const add = (k, c, mk) => { let v = store.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; store.set(k, v); } v.c.push(c); v.n++; if (mk) v.mk++; };
  const startTs = Date.UTC(2026, 6, 15);

  for (const sym of [...mega, ...mid]) {
    const tier = megaSet.has(sym) ? 'MEGA' : 'MID';
    const frames = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 0; i < frames.length - 125; i++) {
      const f = frames[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts);
      if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 6 !== 0) continue;
      for (const sz of sizes) {
        for (const side of ['BUY', 'SELL']) {
          for (let ri = 0; ri < regimes.length; ri++) {
            const reg = regimes[ri][1];
            for (let pi = 0; pi < policies.length; pi++) {
              const o = policies[pi][1];
              let r;
              if (o.taker) {
                const bk = frames[Math.max(0, i - 1)];
                r = { costBps: estimateBookImpactBps(sz, side, bk).totalBps + 5.0, maker: false };
              } else r = simOrder(frames, i, side, sz, { ...o, ...reg });
              if (!r || !Number.isFinite(r.costBps)) continue;
              add(`ALL|${sz}|${ri}|${pi}`, r.costBps, r.maker);
              add(`${tier}|${sz}|${ri}|${pi}`, r.costBps, r.maker);
            }
          }
        }
      }
    }
  }

  for (const scope of ['ALL', 'MEGA', 'MID']) {
    for (const sz of (scope === 'ALL' ? sizes : [10_000, 100_000])) {
      console.log(`\n=== [${scope}] $${sz / 1000}k clip (mean cost bp, fill%, P95) ===`);
      for (let ri = 0; ri < regimes.length; ri++) {
        const row = policies.map(([nm], pi) => {
          const st = store.get(`${scope}|${sz}|${ri}|${pi}`);
          if (!st?.n) return `${nm}:—`;
          const mc = mean(st.c), sc = [...st.c].sort((a, b) => a - b);
          return `${nm}:${mc.toFixed(1)}b(${(st.mk/st.n*100).toFixed(0)}%,p95:${pctile(sc,0.95).toFixed(0)})`;
        }).join(' | ');
        console.log(`  ${regimes[ri][0]} | ${row}`);
      }
    }
  }
  console.log('=== PHASE 33B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
