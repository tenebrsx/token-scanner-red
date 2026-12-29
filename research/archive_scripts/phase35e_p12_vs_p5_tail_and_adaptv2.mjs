/**
 * PHASE 35E — HEAD-TO-HEAD: `ADAPT v1 (P5/SL5)` vs `ADAPT v2 (P12/SL5)` vs `ADAPT v2 + KNIFE_DODGE`
 * Checks mean, H1, blind H2, P95, P99, and maker% across $1k / $10k / $50k / $100k!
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

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35) {
  const part = rem / 6; let cost = 0, perm = 0;
  for (let s = 0; s < 6; s++) {
    const k = Math.min(fr.length - 2, cur + s * 5);
    const imp = estimateBookImpactBps(part, sd, fr[Math.max(0, k - 1)]);
    cost += part * ((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000 + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function run(fr, i0, sd, sz, parentOff, sliceOff, dodge = false) {
  const refPx = fr[i0].o; if (!(refPx > 0) || i0 + 175 >= fr.length) return null;
  const fp = fr[Math.max(0, i0 - 1)];
  const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
  const dSign = sd === 'BUY' ? 1 : -1;
  const execWin = (cur, end, rem, off, cumPerm, isParent) => {
    let lim = sd === 'BUY' ? fr[cur].o * (1 - off / 10_000) : fr[cur].o * (1 + off / 10_000);
    let thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fr[cur - 1].bid02Usd || 10_000) : (fr[cur - 1].ask02Usd || 10_000));
    let cost = 0, mk = 0, dodged = false;
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k];
      if ((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr)) {
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * 0.5;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); cost += t * (((sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000) + cumPerm + 2.0); mk += t; rem -= t; }
      }
      if (dodge && !dodged && rem > 1 && k + 1 < end) {
        const dt = dSign * (f.takerImb1m || 0), sp = sd === 'BUY' ? (f.bidPull5mPct || 0) : (f.askPull5mPct || 0);
        if (dt <= -0.55 && sp <= -15 && fr[k + 1].o > 0) {
          lim = sd === 'BUY' ? fr[k + 1].o * (1 - Math.max(off, 15) / 10_000) : fr[k + 1].o * (1 + Math.max(off, 15) / 10_000);
          thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
          qA = 0.04 * Math.max(1000, sd === 'BUY' ? (f.bid02Usd || 10_000) : (f.ask02Usd || 10_000));
          dodged = true;
        }
      }
    }
    return { rem, cost, mk };
  };
  if (sz <= 0.05 * b02) {
    let rem = sz, cost = 0, mk = 0, cur = i0;
    for (const w of [30, 30, 60]) { if (rem <= 1) break; const r = execWin(cur, cur + w, rem, parentOff, 0, true); rem = r.rem; cost += r.cost; mk += r.mk; cur += w; }
    if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, 0.35);
    return { costBps: cost / sz, mk: mk / sz };
  }
  const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl; let cost = 0, mk = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    const st = Math.min(fr.length - 30, i0 + s * 5), en = st + 25;
    const r = execWin(st, en, part, sliceOff, cp, false);
    cost += r.cost; mk += r.mk;
    if (r.rem > 1) {
      const imp = estimateBookImpactBps(r.rem, sd, fr[en - 1]);
      cost += r.rem * (((sd === 'BUY' ? (fr[en].o - refPx) / refPx : (refPx - fr[en].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
      cp += 0.35 * imp.impactBps;
    }
  }
  return { costBps: cost / sz, mk: mk / sz };
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15), splitTs = Date.UTC(2026, 9, 5);
  const cfgs = [
    ['ADAPT v1 (5/5)',   5,  5, false],
    ['ADAPT v2 (12/5)', 12,  5, false],
    ['ADAPT v2 (10/5)', 10,  5, false],
    ['ADAPT v2+DODGE',  12,  5, true],
    ['ADAPT v1+DODGE',   5,  5, true]
  ];
  const sizes = [1_000, 10_000, 50_000, 100_000];
  const st = new Map();
  const add = (k, c, mk) => { let v = st.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; st.set(k, v); } v.c.push(c); v.mk += mk; v.n++; };
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 5; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const h = f.ts < splitTs ? 'H1' : 'H2';
      for (const sz of sizes) for (const sd of ['BUY', 'SELL']) for (let ci = 0; ci < cfgs.length; ci++) {
        const r = run(fr, i, sd, sz, cfgs[ci][1], cfgs[ci][2], cfgs[ci][3]);
        if (!r || !Number.isFinite(r.costBps)) continue;
        add(`A|${sz}|${ci}`, r.costBps, r.mk); add(`${h}|${sz}|${ci}`, r.costBps, r.mk);
      }
    }
  }
  console.log('=== PHASE 35E: ADAPT v1 (P5/SL5) vs ADAPT v2 (P12/SL5) vs KNIFE_DODGE ===');
  for (const sz of sizes) {
    console.log(`\n-- $${sz/1000}k clip --`);
    for (let ci = 0; ci < cfgs.length; ci++) {
      const a = st.get(`A|${sz}|${ci}`), h1 = st.get(`H1|${sz}|${ci}`), h2 = st.get(`H2|${sz}|${ci}`);
      const sc = [...a.c].sort((x, y) => x - y);
      console.log(`  ${cfgs[ci][0].padEnd(16)} | mean ${mean(a.c).toFixed(2)}bp (H1:${mean(h1.c).toFixed(2)} H2:${mean(h2.c).toFixed(2)}) | P95:${pctile(sc,0.95).toFixed(0)} P99:${pctile(sc,0.99).toFixed(0)} | mk:${(a.mk/a.n*100).toFixed(1)}%`);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
