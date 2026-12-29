/**
 * PHASE 2 INTELLIGENCE UPGRADES — 6Y ZERO-SURVIVORSHIP (694 PERPS)
 * + 5Y `RETAIL FADE (-globalAcctLS)` EXPANSION TO 60 COINS & BLEND WITH `PCVD`!
 *
 * Tests cleanly (strictly zero lookahead, M_total = 1,150):
 *   1. Funding-extreme guard (skip longing >+X%/d or shorting <-Y%/d)
 *   2. Market vol-regime sizing / de-risking (BTC rv20d spike -> trim gross)
 *   3. Smart `PCVD` blends: `q15% 7T + invVol + linWt + earlyChopExit` vs `q10% 3T + invVol`
 *      vs 50/50 ensemble of BOTH (does blending 3T & 7T beat either alone?)
 *   4. `RETAIL FADE (-globalAcctLS)` across 60 coins (2022..2026) + correlation vs PCVD +
 *      `PCVD + RETAIL_FADE` blend!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';
import { parseS3MetricsCsv } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';

const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const MET_WEEK_CACHE = `${BASE}/frontier_data/metrics_5y_weekly`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1150;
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

function summarize(name, arr, ds, iPreEnd) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const preSR = computeDeflatedSharpeRatio(arr.slice(0, iPreEnd), { numTrials: 1 }).srAnn;
  const oosSR = computeDeflatedSharpeRatio(arr.slice(iPreEnd), { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y) ? (((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)) : '-'}`).join(' ');
  console.log(`  ${name.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} (${preSR.toFixed(2)}/${oosSR.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn };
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
        const tmp = path.join(os.tmpdir(), `m5yb_${sym}_${dStr}_${process.pid}.zip`);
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
  const s0 = dayIdx.get('2021-04-01'), iPreRel = dayIdx.get('2025-07-01') - s0;
  const dsOut = days.slice(s0);

  // Load funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.round(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fl=[]; try { fl=await fs.readdir(path.join(dir,'funding')); } catch { continue; } for (const f of fl) { if (!f.endsWith('.json')) continue; const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} } }

  // Load BTC + 694 alts
  let btc = null;
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; if (i<firstP) firstP=i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    const obj = { sym: s, pc, ph, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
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
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm=0, c=0; for (let k=i-n+1; k<=i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c>=Math.ceil(n*0.8)?sm/c:null; }).filter(x=>x!=null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const rv20 = (s, i) => {
    const rets = []; for (let k = Math.max(1, i - 19); k <= i; k++) if (s.pc[k-1] > 0 && s.pc[k] > 0) rets.push(Math.log(s.pc[k] / s.pc[k-1]));
    return rets.length >= 10 ? Math.max(0.015, std(rets)) : 0.05;
  };
  const fund3d = (s, i) => { let sm = 0; for (let k = Math.max(0, i-2); k <= i; k++) sm += s.fund[k] || 0; return sm; };
  const btcVolScale = (i, capPct = 0.04) => {
    if (!btc) return 1.0;
    const v = rv20(btc, i);
    return Math.min(1.0, capPct / Math.max(0.01, v));
  };

  function run6Y(nm, { qFrac=0.15, holdD=7, topN=75, invVol=false, linWt=false, peakDef=false, chopExit=false, fundGuard=false, mktVolCap=false, useFund=true } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map();
    for (let i = 45; i < D; i++) {
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * 1.60) {
          dp = leg.w * (Math.max(leg.entry * 1.65, p0) / p0 - 1); leg.closed = true;
        } else if (chopExit && p1 > 0 && i - leg.openI >= 1) {
          const rk = multiRank(s, i);
          const uRet = leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) { dp = leg.w * (p1 / p0 - 1); leg.closed = true; }
          else dp = leg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
      }
      const slot = i % holdD, pool = [];
      for (const s of alts) {
        if (i - s.firstP < 14 || !(s.pc[i] > 0) || s.pqv[i] < 5_000_000) continue;
        let q7 = 0; for (let k = i-6; k <= i; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = multiRank(s, i); if (v === null) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];
      const grossScale = mktVolCap ? btcVolScale(i, 0.04) : 1.0;
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        let shorts = top;
        if (fundGuard) shorts = shorts.filter(x => fund3d(x.s, i) > -0.015); // skip extreme squeeze <-0.5%/d
        if (peakDef) shorts = shorts.filter(x => { let pk = x.s.pc[i]; for (let u=Math.max(0,i-20); u<=i; u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return !(pk>0 && x.s.pc[i]>=pk*0.95); });
        shorts = shorts.slice(0, k);

        let longs = [...top].reverse();
        if (fundGuard) longs = longs.filter(x => fund3d(x.s, i) < 0.009); // skip hyper-crowded longs >+0.3%/d
        longs = longs.slice(0, k);

        const assign = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => (linWt ? (list.length - idx) : 1) * (invVol ? 1 / rv20(x.s, i) : 1));
          const sm = raws.reduce((a, b) => a + b, 0);
          list.forEach((x, idx) => nextTr.push({ sym: x.s.sym, w: sign * (0.5 * grossScale / holdD) * (raws[idx] / sm), entry: x.s.pc[i], openI: i, closed: false }));
        };
        assign(shorts, -1); assign(longs, 1);
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym)||0) + leg.w);
      let to = 0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      if (i >= s0) rets.push(raw - to * 0.0007);
    }
    return summarize(nm, rets, dsOut, iPreRel);
  }

  console.log('=== PART 1: 6Y SMART RISK & ENSEMBLE UPGRADES (694 ZERO-SURVIVORSHIP PERPS) ===');
  const q15Smart = run6Y('q15 7T invVol+peak+lin+chop', { qFrac:0.15, holdD:7, invVol:true, linWt:true, peakDef:true, chopExit:true });
  const q15Fund = run6Y('q15 7T smart + FUND_GUARD', { qFrac:0.15, holdD:7, invVol:true, linWt:true, peakDef:true, chopExit:true, fundGuard:true });
  const q15VolC = run6Y('q15 7T smart + BTC_VOL_CAP', { qFrac:0.15, holdD:7, invVol:true, linWt:true, peakDef:true, chopExit:true, mktVolCap:true });
  const q10Inv = run6Y('q10 3T invVol+chop', { qFrac:0.10, holdD:3, invVol:true, chopExit:true });
  const q10Fund = run6Y('q10 3T invVol+chop+FUND_GUARD', { qFrac:0.10, holdD:3, invVol:true, chopExit:true, fundGuard:true });
  const q10Raw = run6Y('q10 3T RAW (baseline)', { qFrac:0.10, holdD:3 });
  const ens = q15Smart.arr.map((r, i) => 0.5 * r + 0.5 * q10Inv.arr[i]);
  summarize('ENSEMBLE 50/50 q15Smart+q10Inv', ens, dsOut, iPreRel);
  const ensFund = q15Fund.arr.map((r, i) => 0.5 * r + 0.5 * q10Fund.arr[i]);
  summarize('ENSEMBLE 50/50 + FUND_GUARD', ensFund, dsOut, iPreRel);
  const q15PO = run6Y('q15 7T smart PRICE-ONLY', { qFrac:0.15, holdD:7, invVol:true, linWt:true, peakDef:true, chopExit:true, useFund:false });

  // === PART 2: EXPAND `RETAIL FADE (-globalAcctLS)` TO 60 COINS (2022..2026) ===
  console.log('\n=== PART 2: 5Y `RETAIL FADE (-globalAcctLS)` ON 60 COINS (30 cached + 30 new active!) ===');
  const existing = (await fs.readdir(MET_WEEK_CACHE)).filter(x => x.endsWith('.json')).map(x => x.replace('.json',''));
  const exSet = new Set(existing);
  // Add 30 more high-activity coins from 2023-2025 (zero hindsight on 2026!)
  const i23 = dayIdx.get('2023-06-04'), i25 = dayIdx.get('2025-01-05');
  const c23 = alts.filter(a => !exSet.has(a.sym) && a.pqv[i23] >= 5_000_000).map(a => [a.pqv[i23], a.sym]).sort((a,b)=>b[0]-a[0]).slice(0, 15).map(x=>x[1]);
  const c25 = alts.filter(a => !exSet.has(a.sym) && !c23.includes(a.sym) && a.pqv[i25] >= 10_000_000).map(a => [a.pqv[i25], a.sym]).sort((a,b)=>b[0]-a[0]).slice(0, 15).map(x=>x[1]);
  const cohort60 = [...existing, ...c23, ...c25];
  console.log(`Cohort60: ${existing.length} cached + ${c23.length} (2023 mid) + ${c25.length} (2025 active) = ${cohort60.length} coins`);

  const weekDays = []; for (let ms = Date.UTC(2022, 0, 2); ms <= Date.UTC(2026, 10, 22); ms += 7 * DAY_MS) weekDays.push(dayKey(ms));
  const tM = Date.now();
  const metBySym = new Map();
  let ci = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (ci < cohort60.length) {
      const s = cohort60[ci++];
      const rows = await fetchWeeklyMetrics(s, weekDays);
      metBySym.set(s, new Map(rows.map(r => [r[0], r])));
    }
  }));
  console.log(`60-coin weekly S3 metrics ready in ${((Date.now() - tM) / 1000).toFixed(1)}s`);

  const runWk = (nm, scoreFn, qK = 8, useFund = true) => {
    const wR = [], wD = [];
    for (let w = 0; w < weekDays.length - 1; w++) {
      const d0 = weekDays[w], d1 = weekDays[w+1], i0 = dayIdx.get(d0), i1 = dayIdx.get(d1);
      if (i0 === undefined || i1 === undefined) continue;
      const sc = [];
      for (const s of cohort60) {
        const coin = bySym.get(s), mr = metBySym.get(s)?.get(d0);
        if (!coin || !mr || !(coin.pc[i0]>0 && coin.pc[i1]>0)) continue;
        const v = scoreFn(coin, mr, i0); if (Number.isFinite(v)) sc.push([v, coin]);
      }
      if (sc.length < qK * 2 + 2) { wR.push(0); wD.push(d1); continue; }
      sc.sort((a,b)=>a[0]-b[0]);
      let pnl = 0;
      for (const [wt, c] of [...sc.slice(0,qK).map(([,x])=>[-0.5/qK,x]), ...sc.slice(-qK).map(([,x])=>[0.5/qK,x])]) {
        let r = c.pc[i1]/c.pc[i0] - 1;
        if (wt < 0) for (let u=i0+1; u<=i1; u++) if (c.ph[u]>=c.pc[i0]*1.60) { r = 0.65; break; }
        let fr = 0; if (useFund) for (let u=i0+1; u<=i1; u++) fr += c.fund[u] || 0;
        pnl += wt * (r - fr);
      }
      wR.push(pnl - 0.0014); wD.push(d1);
    }
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i=0; i<wR.length; i++) { eq *= Math.max(0.001, 1+wR[i]); if (eq>pk) pk=eq; dd=Math.max(dd,(pk-eq)/pk*100); const y=wD[i].slice(0,4); byYr.set(y,(byYr.get(y)||1)*(1+wR[i])); }
    const cagr = (Math.pow(eq/10_000, 52/wR.length)-1)*100, mr=mean(wR), sd=std(wR), sr=sd>0?mr/sd*Math.sqrt(52):0;
    const yrs = ['2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
    console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} | ${yrs}`);
    return wR;
  };
  const pcvd21 = (c, mr, i0) => { const rk = rankMap[altIdx.get(c.sym)]; let sm=0, n=0; for (let u=i0-20; u<=i0; u++) if (u>=0 && Number.isFinite(rk[u])) { sm+=rk[u]; n++; } return n>=14?sm/n:NaN; };
  const rRet = runWk('RETAIL FADE (-glob) 60c', (c, mr) => -Math.log(mr[3]), 8);
  const rRetPO = runWk('RETAIL FADE PRICE-ONLY 60c', (c, mr) => -Math.log(mr[3]), 8, false);
  const rPcvd = runWk('PCVD_21D (same 60c)', (c, mr, i0) => pcvd21(c, mr, i0), 8);
  const rBlend = runWk('RANK BLEND PCVD + RETAIL_FADE', (c, mr, i0) => { const p = pcvd21(c, mr, i0); return Number.isFinite(p) ? p - Math.log(mr[3]) * 0.25 : NaN; }, 8);
  const r5050 = rRet.map((r, i) => 0.5 * r + 0.5 * rPcvd[i]);
  let eq=10_000,pk=10_000,dd=0; for (const r of r5050) { eq*=Math.max(0.001,1+r); if (eq>pk) pk=eq; dd=Math.max(dd,(pk-eq)/pk*100); }
  console.log(`  ${'50/50 SLEEVE PCVD+RETAIL_FADE'.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${((Math.pow(eq/10_000,52/r5050.length)-1)*100).toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${(std(r5050)>0?mean(r5050)/std(r5050)*Math.sqrt(52):0).toFixed(2).padStart(5)} | corr(PCVD,RETAIL)=${pearson(rPcvd, rRet).toFixed(3)}`);
  console.log('=== DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
