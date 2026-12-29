/**
 * PHASE 54F — 7Y ZERO-SURVIVORSHIP `C1` UPGRADE CHECK (696 coins incl. LUNA/FTT/USTC!)
 * Tests whether the load-bearing lessons from the `CAPITULATION_FLIP` autopsy
 * (72h hold, Hard SL, lower-wick catch, avoiding <=-25% terminal rugs, CAP+60%)
 * actually upgrade live `C1 (DROP50, 48h, zero SL)` across FULL 7 YEARS (2020-2026)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const P1D = path.join(os.homedir(), 'token_scanner_cache/mega_7y/1d');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

const files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map();
for (const f of files) {
  const sym = f.replace('.json', '');
  const arr = JSON.parse(await fs.readFile(path.join(P1D, f), 'utf8'));
  for (const r of arr) {
    const t = Number(r[0]);
    if (!dayMap.has(t)) dayMap.set(t, new Map());
    dayMap.get(t).set(sym, { o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), qv: Number(r[5] || 0) });
  }
}
const allDays = [...dayMap.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 0, 1) && d <= Date.UTC(2026, 11, 25));

function runC1({ holdDays = 2, nPick = 50, mode = 'DROP', slPct = 0, tpPct = 0, minWick = 0, skipDropGt = 0, oneWayBps = 7, label }) {
  let eq = 10_000, pk = 10_000, dd = 0, ep = null, eps = 0, slHits = 0, tpHits = 0, delists = 0;
  const rets = [], byYr = {}, epRets = [];
  for (let di = 1; di < allDays.length; di++) {
    const d = allDays[di], dp = allDays[di - 1];
    const mNow = dayMap.get(d), mPrev = dayMap.get(dp);
    let tot = 0, dropped = 0; const cands = [];
    for (const [sym, b] of mNow) {
      const p = mPrev.get(sym); if (!p || !(p.c > 0) || !(b.c > 0) || b.qv < 3_000_000) continue;
      const r = b.c / p.c - 1;
      tot++;
      if (r <= -0.15) {
        dropped++;
        const wick = b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0;
        cands.push({ sym, r, qv: b.qv, c: b.c, wick });
      }
    }
    const br = tot ? dropped / tot : 0;
    let dayRet = 0;
    if (ep) {
      const age = di - ep.startDi;
      const kept = [];
      for (const l of ep.legs) {
        const b = mNow.get(l.sym), p = mPrev.get(l.sym);
        if (!b) { dayRet += l.w * (-0.90); delists++; continue; }
        const lastC = l.lastC || p?.c || b.o;
        if (slPct > 0 && b.l <= l.entry * (1 - slPct / 100)) {
          const fill = Math.min(b.o, l.entry * (1 - slPct / 100)) * 0.998; // -20bp stop slip
          dayRet += l.w * ((fill - lastC) / l.entry - oneWayBps / 10_000);
          slHits++; continue;
        }
        if (tpPct > 0 && b.h >= l.entry * (1 + tpPct / 100)) {
          const fill = l.entry * (1 + tpPct / 100);
          dayRet += l.w * ((fill - lastC) / l.entry - oneWayBps / 10_000);
          tpHits++; continue;
        }
        dayRet += l.w * ((b.c - lastC) / l.entry);
        l.lastC = b.c;
        if (age < holdDays) kept.push(l);
        else dayRet -= l.w * (oneWayBps / 10_000);
      }
      ep.epCum += dayRet;
      if (age >= holdDays || !kept.length) { epRets.push(ep.epCum); ep = null; }
      else ep.legs = kept;
    } else if (br >= 0.15 && tot >= 10 && cands.length >= 2) {
      let pool = cands.filter((x) => x.wick >= minWick && (skipDropGt <= 0 || x.r >= -skipDropGt / 100));
      if (pool.length < 2) pool = cands;
      if (mode === 'LIQ') pool.sort((a, b) => b.qv - a.qv);
      else if (mode === 'WICK') pool.sort((a, b) => b.wick - a.wick);
      else pool.sort((a, b) => a.r - b.r);
      const pick = pool.slice(0, nPick);
      const w = 1 / pick.length;
      ep = { startDi: di, epCum: -oneWayBps / 10_000, legs: pick.map((x) => ({ sym: x.sym, w, entry: x.c, lastC: x.c })) };
      dayRet -= oneWayBps / 10_000;
      eps++;
    }
    eq *= Math.max(0.01, 1 + dayRet); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    rets.push(dayRet);
    const yr = new Date(d).getUTCFullYear();
    byYr[yr] = (byYr[yr] ?? 1) * (1 + dayRet);
  }
  const sr = std(rets) > 0 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
  const h = Math.floor(rets.length / 2);
  const h1 = std(rets.slice(0, h)) > 0 ? (mean(rets.slice(0, h)) / std(rets.slice(0, h))) * Math.sqrt(365) : 0;
  const h2 = std(rets.slice(h)) > 0 ? (mean(rets.slice(h)) / std(rets.slice(h))) * Math.sqrt(365) : 0;
  const wr = epRets.length ? epRets.filter((x) => x > 0).length / epRets.length * 100 : 0;
  const worst = epRets.length ? Math.min(...epRets) * 100 : 0;
  const yrs = ['2020', '2021', '2022', '2023', '2024', '2025', '2026'].map((y) => `${y.slice(2)}:${byYr[y] >= 1 ? '+' : ''}${Math.round((byYr[y] - 1) * 100)}`).join(' ');
  console.log(`${label.padEnd(32)} | $${eq.toFixed(0).padStart(6)} | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} (${h1.toFixed(2)}/${h2.toFixed(2)}) | ep=${eps} W=${wr.toFixed(0)}% wst=${worst.toFixed(1)}% SL=${slHits} TP=${tpHits} | ${yrs}`);
}

console.log('=== 7Y ZERO-SURVIVORSHIP C1 UPGRADE AUDIT (696 coins, incl. LUNA/FTT/USTC, -90% delist penalty, -20bp SL slip) ===');
runC1({ label: 'LIVE C1: DROP50 48h (no SL)', holdDays: 2, nPick: 50, mode: 'DROP' });
runC1({ label: 'C1: DROP50 72h (no SL)', holdDays: 3, nPick: 50, mode: 'DROP' });
runC1({ label: 'C1: DROP50 48h + SL-25%', holdDays: 2, nPick: 50, mode: 'DROP', slPct: 25 });
runC1({ label: 'C1: DROP50 72h + SL-25%', holdDays: 3, nPick: 50, mode: 'DROP', slPct: 25 });
runC1({ label: 'C1: DROP50 72h + SL-25% + TP60%', holdDays: 3, nPick: 50, mode: 'DROP', slPct: 25, tpPct: 60 });
runC1({ label: 'C1: WICK50 48h + SL-25%', holdDays: 2, nPick: 50, mode: 'WICK', slPct: 25 });
runC1({ label: 'C1: WICK50 72h + SL-25%', holdDays: 3, nPick: 50, mode: 'WICK', slPct: 25 });
runC1({ label: 'C1: DROP50 48h + minWick>=0.35', holdDays: 2, nPick: 50, mode: 'DROP', minWick: 0.35 });
runC1({ label: 'C1: DROP50 72h + skip<-35%', holdDays: 3, nPick: 50, mode: 'DROP', skipDropGt: 35 });
runC1({ label: 'C1: DROP50 72h + SL25 + no<-35%', holdDays: 3, nPick: 50, mode: 'DROP', slPct: 25, skipDropGt: 35 });
runC1({ label: 'C1: DROP50 48h + SL25 + no<-35%', holdDays: 2, nPick: 50, mode: 'DROP', slPct: 25, skipDropGt: 35 });
runC1({ label: 'C1: LIQ50 48h (no SL)', holdDays: 2, nPick: 50, mode: 'LIQ' });
runC1({ label: 'C1: LIQ50 72h + SL-25%', holdDays: 3, nPick: 50, mode: 'LIQ', slPct: 25 });
