/**
 * PHASE 75 — QUICK CHECK: `CAP br 30..55%` ACROSS `2021-2024`, `UNSEEN 223`, `18M`
 * Decide cleanly which 2 isolated `<=1.0x` books to add to `Wallet A-Lab` (`9 -> 11`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const ev18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8')).events;
console.log('=== 1. `18M` `CAP` BREADTH BUCKETS (SL8/50) ===');
const cap18 = ev18.filter((e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0).map((e) => {
  const px = e.nextOpen, d = Math.min(px * 0.50, Math.max(px * 0.02, (e.atr || px * 0.015) * 8)), sl = px - d, tp = px * 2;
  let xp = px, cf = 0; const lim = Math.min(192, e.fwd.length);
  for (let f = 0; f < lim; f++) { const [o, h, l, c, bf] = e.fwd[f]; cf += bf; if (l <= sl) { xp = Math.min(sl, o) * 0.998; break; } if (h >= tp) { xp = tp; break; } if (f === lim - 1) xp = c; }
  return { br: e.breadth, r: ((xp - px) / px) * 100 - cf * 100 - 0.12 };
});
for (const [lo, hi] of [[0, 30], [30, 55], [55, 101]]) {
  const s = cap18.filter((x) => x.br >= lo && x.br < hi);
  console.log(`  br [${lo}, ${hi}) : n=${String(s.length).padStart(4)} | avg ${mean(s.map(x=>x.r)).toFixed(2)}% | WR ${(s.filter(x=>x.r>0).length/Math.max(1,s.length)*100).toFixed(0)}%`);
}

async function check1h(lbl, kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0]; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (+kl[k][4] > +kl[k - 24][4]) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const caps = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (chg > -8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: false, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: 1 });
      if (res.state?.code !== 'CAPITULATION_FLIP') continue;
      const ePx = +kl[k + 1][1], atr = calcAtr(slc, 14) || ePx * 0.03, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = ePx - d, tp = ePx * 2;
      let xp = ePx, cf = 0, ei = 48;
      for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (+br[3] <= sl) { xp = Math.min(sl, +br[1]) * 0.998; ei = f; break; } if (+br[2] >= tp) { xp = tp; ei = f; break; } if (f === 48) xp = +br[4]; }
      const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
      caps.push({ br: (tCnt.get(ts) || 0) ? ((gCnt.get(ts) || 0) / tCnt.get(ts)) * 100 : 50, r: ((xp - ePx) / ePx) * 100 - cf * 100 - 0.12 });
    }
  }
  console.log(`\n=== ${lbl} \`CAP\` BREADTH BUCKETS (SL8/50) ===`);
  for (const [lo, hi] of [[0, 30], [30, 55], [55, 101]]) {
    const s = caps.filter((x) => x.br >= lo && x.br < hi);
    console.log(`  br [${lo}, ${hi}) : n=${String(s.length).padStart(4)} | avg ${mean(s.map(x=>x.r)).toFixed(2)}% | WR ${(s.filter(x=>x.r>0).length/Math.max(1,s.length)*100).toFixed(0)}%`);
  }
}
await check1h('2021-2024 (387 coins)', path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding'));
await check1h('UNSEEN 223', path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'));
