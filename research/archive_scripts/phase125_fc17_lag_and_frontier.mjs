/**
 * PHASE 125 — FINAL `FC1_7` TORTURE: `t-2` STALE-FUNDING LAG, `EX-TOP-10` IN `3-SLEEVE`, & `90/10` FRONTIER!
 *
 * Also checks whether **putting `FC1_7` (`100%` of *idle* `ARMOR` cash? No — strictly capped `u_fc + u_armor <= 1 - wV`!)**
 * beats `80/20 (V5/FC1_7) + HB10`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), symSet = new Set(), fundBySym = {};
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  symSet.add(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const seenFundTs = new Map();
for (const root of [path.join(CACHE, 'token_scanner_2025_h2'), path.join(CACHE, 'token_scanner_2026_h1'), path.join(CACHE, 'token_scanner_90d_oos'), path.join(CACHE, 'token_scanner_90d')]) {
  const kDir = path.join(root, 'klines15m'), fDir = path.join(root, 'funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  for (let i = 0; i < kFiles.length; i += 30) {
    await Promise.all(kFiles.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const [ka, fa] = await Promise.all([readJson(path.join(kDir, f)), readJson(path.join(fDir, f))]);
      if (Array.isArray(ka)) {
        symSet.add(sym);
        for (const r of ka) { const ts = +r[0], dk = Math.floor(ts / DAY) * DAY; if (dk < Date.UTC(2025, 5, 1)) continue; if (!dayData.has(dk)) dayData.set(dk, new Map()); const ex = dayData.get(dk).get(sym); const o = +r[1], h = +r[2], l = +r[3], c = +r[4], qv = +r[7] || (+r[5] * c) || 0; if (!(c > 0)) continue; if (!ex) dayData.get(dk).set(sym, { o, h, l, c, qv }); else { if (h > ex.h) ex.h = h; if (l < ex.l) ex.l = l; ex.c = c; ex.qv += qv; } }
      }
      if (Array.isArray(fa)) {
        if (!fundBySym[sym]) fundBySym[sym] = new Map();
        if (!seenFundTs.has(sym)) seenFundTs.set(sym, new Set());
        const sf = seenFundTs.get(sym);
        for (const x of fa) { const t = +(x.time ?? x[0]), r = +(x.rate ?? x[1]); if (!(t > 0) || !Number.isFinite(r) || t < Date.UTC(2025, 6, 1) || sf.has(t)) continue; sf.add(t); const dk = Math.floor(t / DAY) * DAY; fundBySym[sym].set(dk, (fundBySym[sym].get(dk) || 0) + r); }
      }
    }));
  }
}
const allSyms = [...symSet];
const days45 = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const days18 = v5Raw18.map((x) => x.d).sort();
const days6Y = [...days45, ...days18];

function runFC(dayList, { lag = 1, tr = 7, q = 0.15, fee = 0.0007, maxAbsFund = 1.0, topN = 75 } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [];
  for (let di = 0; di < dayList.length; di++) {
    const d = dayList[di], pool = [];
    for (const sym of allSyms) {
      const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
      let qv7 = 0, qn = 0; const cs = [];
      for (let k = 21; k >= 1; k--) { const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c); if (k <= 7) { qv7 += b.qv; qn++; } }
      const fAvg = fundBySym[sym]?.get(d - lag * DAY);
      if (cs.length < 15 || fAvg === undefined || Math.abs(fAvg) > maxAbsFund) continue;
      const rets = []; for (let i = Math.max(1, cs.length - 20); i < cs.length; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      pool.push({ sym, qv7: qv7 / qn, rv20: Math.max(0.02, std(rets)), fAvg });
    }
    pool.sort((a, b) => b.qv7 - a.qv7);
    const univ = pool.slice(0, topN), slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      univ.sort((a, b) => a.fAvg - b.fAvg);
      const k = Math.max(3, Math.floor(univ.length * q));
      const longs = univ.slice(0, k), shorts = univ.slice(-k);
      const lS = longs.reduce((s, x) => s + 1 / x.rv20, 0), sS = shorts.reduce((s, x) => s + 1 / x.rv20, 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * ((1 / x.rv20) / lS) });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * ((1 / x.rv20) / sS) });
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    slots[slot] = nxt; let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      dr += p.w * (p.side * clamp((b.c - b.o) / b.o, -0.5, 1.5) - p.side * (fundBySym[p.sym]?.get(d) || 0));
    }
    rs.push(dr);
  }
  return rs;
}
function pr(lbl, rs, dL) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < dL.length; i++) if (new Date(dL[i]).getUTCFullYear() === y) x *= 1 + rs[i]; return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(32)} | $${e.toFixed(0).padStart(6)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | ${yr}`);
}

console.log('=== `FC1_7` STALE-FUNDING LAG (`t-1` vs `t-2` vs `t-3`!) & UNIVERSE PLATEAU (`6.0Y = 2,184d`) ===');
pr('FC lag=1d (t-1, standard)', runFC(days6Y, { lag: 1 }), days6Y);
pr('FC lag=2d (t-2, 24h STALE!)', runFC(days6Y, { lag: 2 }), days6Y);
pr('FC lag=3d (t-3, 48h STALE!)', runFC(days6Y, { lag: 3 }), days6Y);
pr('FC lag=1d topN=50 (blue-chips!)', runFC(days6Y, { lag: 1, topN: 50 }), days6Y);
pr('FC lag=1d topN=100 (broader!)', runFC(days6Y, { lag: 1, topN: 100 }), days6Y);
pr('FC lag=1d q=0.20 (wider!)', runFC(days6Y, { lag: 1, q: 0.20 }), days6Y);
pr('FC lag=1d q=0.10 (tighter!)', runFC(days6Y, { lag: 1, q: 0.10 }), days6Y);
pr('FC lag=1d tr=5 (faster)', runFC(days6Y, { lag: 1, tr: 5 }), days6Y);
pr('FC lag=1d tr=10 (slower)', runFC(days6Y, { lag: 1, tr: 10 }), days6Y);
