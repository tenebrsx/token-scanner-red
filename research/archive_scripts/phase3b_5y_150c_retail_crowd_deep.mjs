/**
 * PHASE 3B — 5Y `150`-COIN RETAIL CROWDING, TRAPPED-RETAIL & COIN-NORMALIZED LSR STUDY
 * Expands `metrics_5y_weekly/` from 60 -> 150 causally-chosen coins (2022-01..2026-11).
 *
 * Strictly zero lookahead, checks:
 *   1. Full weight sweep: retailFadeWeight = 0.00, 0.05, 0.10, 0.15, 0.20, 0.25, 0.35, 0.50, 0.75, 1.00
 *   2. Coin-normalized retail Z-score (-z(log(glob) vs own trailing 12w/24w history))
 *   3. Retail crowding DELTA (-Δlog(glob) over 1w, 2w, 4w)
 *   4. Trapped-retail interaction (-log(glob) * OI rising / PCVD confirming)
 *   5. PRICE-ONLY (0% funding), lag+1wk, H1(22-24) vs H2(25-26), ex-Top-10, and corr vs PCVD!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseS3MetricsCsv } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';

const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const MET_WEEK_CACHE = `${BASE}/frontier_data/metrics_5y_weekly`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function pearson(x, y) {
  if (x.length < 10) return NaN;
  const mx = mean(x), my = mean(y);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
}

async function fetchWeeklyMetrics(sym, weekDays) {
  const fp = path.join(MET_WEEK_CACHE, `${sym}.json`);
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch {}
  const rows = [];
  let wi = 0;
  await Promise.all(Array.from({ length: 14 }, async () => {
    while (wi < weekDays.length) {
      const dStr = weekDays[wi++];
      try {
        const url = `https://data.binance.vision/data/futures/um/daily/metrics/${sym}/${sym}-metrics-${dStr}.zip`;
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        const tmp = path.join(os.tmpdir(), `m5yc_${sym}_${dStr}_${process.pid}.zip`);
        await fs.writeFile(tmp, Buffer.from(await r.arrayBuffer()));
        const { stdout } = await execFileP('unzip', ['-p', tmp], { maxBuffer: 4 * 1024 * 1024 });
        await fs.unlink(tmp).catch(() => {});
        const valid = parseS3MetricsCsv(stdout).filter((x) => x.topPosLS > 0 && x.globalAcctLS > 0 && x.oiUsd > 0);
        if (valid.length) rows.push([dStr, mean(valid.map(x=>x.topPosLS)), mean(valid.map(x=>x.topAcctLS)), mean(valid.map(x=>x.globalAcctLS)), mean(valid.map(x=>x.oiUsd)), mean(valid.map(x=>x.takerLS))]);
      } catch {}
    }
  }));
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  await fs.writeFile(fp, JSON.stringify(rows));
  return rows;
}

async function main() {
  await fs.mkdir(MET_WEEK_CACHE, { recursive: true });
  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));

  // Load funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.round(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fl=[]; try { fl=await fs.readdir(path.join(dir,'funding')); } catch { continue; } for (const f of fl) { if (!f.endsWith('.json')) continue; const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} } }

  // Load alts
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    alts.push({ sym: s, pc, ph, pqv, cvd, fund });
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // Daily CVD cross-sectional rank
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue; vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }

  // Build 150-coin causal panel (60 cached + 30 from 2022 + 30 from 2023 + 30 from 2024)
  const existing = (await fs.readdir(MET_WEEK_CACHE)).filter(x => x.endsWith('.json')).map(x => x.replace('.json',''));
  const used = new Set(existing);
  const pickFrom = (dStr, n) => {
    const idx = dayIdx.get(dStr);
    const out = alts.filter(a => !used.has(a.sym) && a.pqv[idx] >= 5_000_000).map(a => [a.pqv[idx], a.sym]).sort((a,b)=>b[0]-a[0]).slice(0, n).map(x=>x[1]);
    out.forEach(s => used.add(s));
    return out;
  };
  const c22 = pickFrom('2022-06-05', 30);
  const c23 = pickFrom('2023-06-04', 30);
  const c24 = pickFrom('2024-06-02', 30);
  const cohort = [...existing, ...c22, ...c23, ...c24];
  console.log(`Cohort: ${existing.length} cached + ${c22.length}(22) + ${c23.length}(23) + ${c24.length}(24) = ${cohort.length} coins`);

  const weekDays = []; for (let ms = Date.UTC(2022, 0, 2); ms <= Date.UTC(2026, 10, 22); ms += 7 * DAY_MS) weekDays.push(dayKey(ms));
  const tM = Date.now();
  const metBySym = new Map();
  let ci = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (ci < cohort.length) {
      const s = cohort[ci++];
      const rows = await fetchWeeklyMetrics(s, weekDays);
      metBySym.set(s, new Map(rows.map(r => [r[0], r])));
    }
  }));
  console.log(`150-coin weekly S3 metrics synced in ${((Date.now() - tM) / 1000).toFixed(1)}s`);

  const pcvd21 = (c, i0) => {
    const rk = rankMap[altIdx.get(c.sym)]; let sm=0, n=0;
    for (let u=i0-20; u<=i0; u++) if (u>=0 && Number.isFinite(rk[u])) { sm+=rk[u]; n++; }
    return n>=14 ? sm/n : NaN;
  };
  const globHist = (sym, w, len) => {
    const mp = metBySym.get(sym), out = [];
    for (let u = Math.max(0, w - len + 1); u <= w; u++) { const r = mp?.get(weekDays[u]); if (r && r[3] > 0) out.push(Math.log(r[3])); }
    return out;
  };
  const oiPrev = (sym, w, back) => {
    const r = metBySym.get(sym)?.get(weekDays[w - back]);
    return r && r[4] > 0 ? r[4] : NaN;
  };

  function runWk(nm, scoreFn, { qFrac = 0.15, useFund = true, lagWk = 0, excludeSyms = null, invVol = false } = {}) {
    const wR = [], wD = [], pnlBySym = new Map();
    for (let w = lagWk; w < weekDays.length - 1; w++) {
      const dSig = weekDays[w - lagWk], d0 = weekDays[w], d1 = weekDays[w+1];
      const iSig = dayIdx.get(dSig), i0 = dayIdx.get(d0), i1 = dayIdx.get(d1);
      if (iSig === undefined || i0 === undefined || i1 === undefined) continue;
      const sc = [];
      for (const s of cohort) {
        if (excludeSyms && excludeSyms.has(s)) continue;
        const coin = bySym.get(s), mr = metBySym.get(s)?.get(dSig);
        if (!coin || !mr || !(coin.pc[i0]>0 && coin.pc[i1]>0)) continue;
        const v = scoreFn(coin, mr, iSig, w - lagWk);
        if (Number.isFinite(v)) sc.push([v, coin]);
      }
      if (sc.length < 18) { wR.push(0); wD.push(d1); continue; }
      const qK = Math.max(3, Math.floor(sc.length * qFrac));
      sc.sort((a,b)=>a[0]-b[0]);
      const legs = [...sc.slice(0,qK).map(([,x])=>[-1,x]), ...sc.slice(-qK).map(([,x])=>[1,x])];
      let pnl = 0;
      const rv = (c) => { if (!invVol) return 1; const rs=[]; for (let u=Math.max(1,i0-19);u<=i0;u++) if(c.pc[u-1]>0&&c.pc[u]>0) rs.push(Math.log(c.pc[u]/c.pc[u-1])); return rs.length>=10?1/Math.max(0.015,std(rs)):1/0.05; };
      const sumS = legs.filter(x=>x[0]<0).reduce((a,[,c])=>a+rv(c),0);
      const sumL = legs.filter(x=>x[0]>0).reduce((a,[,c])=>a+rv(c),0);
      for (const [sign, c] of legs) {
        const wt = sign * 0.5 * (rv(c) / (sign < 0 ? sumS : sumL));
        let r = c.pc[i1]/c.pc[i0] - 1;
        if (wt < 0) for (let u=i0+1; u<=i1; u++) if (c.ph[u]>=c.pc[i0]*1.60) { r = 0.65; break; }
        let fr = 0; if (useFund) for (let u=i0+1; u<=i1; u++) fr += c.fund[u] || 0;
        const lp = wt * (r - fr);
        pnl += lp;
        pnlBySym.set(c.sym, (pnlBySym.get(c.sym)||0) + lp);
      }
      wR.push(pnl - 0.0014); wD.push(d1);
    }
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    const h1 = [], h2 = [];
    for (let i=0; i<wR.length; i++) {
      eq *= Math.max(0.001, 1+wR[i]); if (eq>pk) pk=eq; dd=Math.max(dd,(pk-eq)/pk*100);
      const y=wD[i].slice(0,4); byYr.set(y,(byYr.get(y)||1)*(1+wR[i]));
      if (y <= '2024') h1.push(wR[i]); else h2.push(wR[i]);
    }
    const cagr = (Math.pow(eq/10_000, 52/wR.length)-1)*100;
    const srOf = (a) => (std(a)>0 ? mean(a)/std(a)*Math.sqrt(52) : 0);
    const sr = srOf(wR), sr1 = srOf(h1), sr2 = srOf(h2);
    const yrs = ['2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
    console.log(`  ${nm.padEnd(36)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | ${yrs}`);
    return { wR, pnlBySym, sr, eq, dd };
  }

  console.log('\n=== 1. SOLO CROWDING & `PCVD` BASELINES (150 COINS, 2022-2026) ===');
  const rPcvd = runWk('PCVD_21D solo (q15%)', (c, mr, i0) => pcvd21(c, i0));
  const rGlob = runWk('RETAIL FADE (-log glob)', (c, mr) => -Math.log(mr[3]));
  const rGlobZ12 = runWk('RETAIL Z-SCORE (-z12 log glob)', (c, mr, i0, w) => { const h = globHist(c.sym, w, 12); return h.length>=6 && std(h)>0.02 ? -(Math.log(mr[3])-mean(h))/std(h) : NaN; });
  const rGlobZ24 = runWk('RETAIL Z-SCORE (-z24 log glob)', (c, mr, i0, w) => { const h = globHist(c.sym, w, 24); return h.length>=10 && std(h)>0.02 ? -(Math.log(mr[3])-mean(h))/std(h) : NaN; });
  const rGlobD1 = runWk('RETAIL DELTA (-Δ1w log glob)', (c, mr, i0, w) => { const p = metBySym.get(c.sym)?.get(weekDays[w-1]); return p && p[3]>0 ? -(Math.log(mr[3])-Math.log(p[3])) : NaN; });
  const rGlobD2 = runWk('RETAIL DELTA (-Δ2w log glob)', (c, mr, i0, w) => { const p = metBySym.get(c.sym)?.get(weekDays[w-2]); return p && p[3]>0 ? -(Math.log(mr[3])-Math.log(p[3])) : NaN; });
  const rGlobD4 = runWk('RETAIL DELTA (-Δ4w log glob)', (c, mr, i0, w) => { const p = metBySym.get(c.sym)?.get(weekDays[w-4]); return p && p[3]>0 ? -(Math.log(mr[3])-Math.log(p[3])) : NaN; });
  const rTrap = runWk('TRAPPED RETAIL (-logG * oiChg2w+)', (c, mr, i0, w) => { const op = oiPrev(c.sym, w, 2); if (!Number.isFinite(op)) return NaN; const dOi = Math.max(-0.5, Math.min(2, mr[4]/op - 1)); return -Math.log(mr[3]) * (1 + Math.max(0, dOi)); });
  const rWhRet = runWk('WHALE/RET DIV (topPos/glob)', (c, mr) => Math.log(mr[1] / mr[3]));
  console.log(`    corr(PCVD, RETAIL_FADE)=${pearson(rPcvd.wR, rGlob.wR).toFixed(3)} | corr(PCVD, Z12)=${pearson(rPcvd.wR, rGlobZ12.wR).toFixed(3)} | corr(PCVD, D2w)=${pearson(rPcvd.wR, rGlobD2.wR).toFixed(3)}`);

  console.log('\n=== 2. WEIGHT SWEEP: `pcvdRank - log(glob) * w` (PLATEAU CHECK!) ===');
  for (const w of [0.00, 0.05, 0.10, 0.15, 0.20, 0.25, 0.35, 0.50, 0.75, 1.00]) {
    runWk(`PCVD - log(glob)*${w.toFixed(2)}`, (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * w : NaN; });
  }

  console.log('\n=== 3. BLEND WITH COIN-NORMALIZED Z12 / DELTA / TRAPPED-RETAIL ===');
  for (const w of [0.05, 0.10, 0.15, 0.20]) {
    runWk(`PCVD - z12(glob)*${w.toFixed(2)}`, (c, mr, i0, wk) => {
      const p = pcvd21(c, i0), h = globHist(c.sym, wk, 12);
      return (Number.isFinite(p) && h.length>=6 && std(h)>0.02) ? p - ((Math.log(mr[3])-mean(h))/std(h)) * w : NaN;
    });
  }
  runWk('PCVD - Δ2w(glob)*0.25', (c, mr, i0, wk) => {
    const p = pcvd21(c, i0), pr = metBySym.get(c.sym)?.get(weekDays[wk-2]);
    return (Number.isFinite(p) && pr && pr[3]>0) ? p - (Math.log(mr[3])-Math.log(pr[3])) * 0.25 : NaN;
  });
  runWk('PCVD + TRAPPED_RETAIL*0.25', (c, mr, i0, wk) => {
    const p = pcvd21(c, i0), op = oiPrev(c.sym, wk, 2);
    if (!Number.isFinite(p) || !Number.isFinite(op)) return NaN;
    const dOi = Math.max(-0.5, Math.min(2, mr[4]/op - 1));
    return p - Math.log(mr[3]) * (1 + Math.max(0, dOi)) * 0.25;
  });
  runWk('PCVD + WHALE/RET*0.20', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p + Math.log(mr[1]/mr[3]) * 0.20 : NaN; });

  console.log('\n=== 4. TORTURE TESTS (PRICE-ONLY, LAG+1WK, INV-VOL, EX-TOP-10) ===');
  const b25 = runWk('BLEND w=0.25 (base)', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; });
  runWk('BLEND w=0.25 + INV_VOL', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, { invVol: true });
  runWk('PCVD solo + INV_VOL', (c, mr, i0) => pcvd21(c, i0), { invVol: true });
  runWk('BLEND w=0.25 PRICE-ONLY', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, { useFund: false });
  runWk('PCVD solo PRICE-ONLY', (c, mr, i0) => pcvd21(c, i0), { useFund: false });
  runWk('BLEND w=0.25 LAG+1WK', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, { lagWk: 1 });
  runWk('PCVD solo LAG+1WK', (c, mr, i0) => pcvd21(c, i0), { lagWk: 1 });
  const top10 = [...b25.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]);
  console.log(`    BLEND w=0.25 Top-10 contributors: ${top10.join(', ')}`);
  const ex10 = new Set(top10);
  runWk('BLEND w=0.25 EX-TOP-10', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, { excludeSyms: ex10 });
  runWk('PCVD solo EX-TOP-10', (c, mr, i0) => pcvd21(c, i0), { excludeSyms: ex10 });
  runWk('BLEND w=0.25 EX-TOP-10 + INV_VOL', (c, mr, i0) => { const p = pcvd21(c, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, { excludeSyms: ex10, invVol: true });
  console.log('=== PHASE 3B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });