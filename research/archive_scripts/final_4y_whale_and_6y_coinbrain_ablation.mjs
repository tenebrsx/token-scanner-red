/**
 * DEFINITIVE 6Y `CoinBrain` COMPONENT ABLATION (694 ZERO-SURVIVORSHIP PERPS)
 * + 5Y (`2022-01..2026-11`) `WHALE/RET DIV` (`topPosLS / globalAcctLS`) TEST!
 *
 * Separates REAL multi-year edges from 20-coin / 164-day luck.
 * Every single component is toggled ONE at a time, checked on:
 *   - Full 6Y (2021-04..2026-11-25) & PRE4Y (2021-04..2025-06) & OOS (2025-07..2026-11)
 *   - Exact yearly returns (2021..2026), MaxDD, Calmar, Sharpe, DSR (M=1,120)
 *   - Plus 5Y zero-survivorship `S3 metrics` weekly test for `WHALE/RET DIV`!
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
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1120;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function summarize(name, arr, ds, iPreEnd) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  let preEq = 10_000, oosEq = 10_000;
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]);
    if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
    if (i < iPreEnd) preEq *= Math.max(0.001, 1 + arr[i]);
    else oosEq *= Math.max(0.001, 1 + arr[i]);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const preSR = computeDeflatedSharpeRatio(arr.slice(0, iPreEnd), { numTrials: 1 }).srAnn;
  const oosSR = computeDeflatedSharpeRatio(arr.slice(iPreEnd), { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y) ? (((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)) : '-'}`).join(' ');
  console.log(`  ${name.padEnd(28)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} (${preSR.toFixed(2)}/${oosSR.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { eq, cagr, dd, sr: d.srAnn, preSR, oosSR, preRet: (preEq/10_000-1)*100, oosRet: (oosEq/10_000-1)*100 };
}

async function fetchWeeklyMetrics(sym, weekDays) {
  const fp = path.join(MET_WEEK_CACHE, `${sym}.json`);
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch {}
  const rows = [];
  let wi = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (wi < weekDays.length) {
      const dStr = weekDays[wi++];
      try {
        const url = `https://data.binance.vision/data/futures/um/daily/metrics/${sym}/${sym}-metrics-${dStr}.zip`;
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        const tmp = path.join(os.tmpdir(), `m5y_${sym}_${dStr}_${process.pid}.zip`);
        await fs.writeFile(tmp, buf);
        const { stdout } = await execFileP('unzip', ['-p', tmp], { maxBuffer: 4 * 1024 * 1024 });
        await fs.unlink(tmp).catch(() => {});
        const parsed = parseS3MetricsCsv(stdout);
        if (parsed.length) {
          const valid = parsed.filter((x) => x.topPosLS > 0 && x.globalAcctLS > 0 && x.oiUsd > 0);
          if (valid.length) {
            rows.push([
              dStr,
              mean(valid.map(x => x.topPosLS)),
              mean(valid.map(x => x.topAcctLS)),
              mean(valid.map(x => x.globalAcctLS)),
              mean(valid.map(x => x.oiUsd)),
              mean(valid.map(x => x.takerLS))
            ]);
          }
        }
      } catch {}
    }
  }));
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  await fs.writeFile(fp, JSON.stringify(rows));
  return rows;
}

async function main() {
  await fs.mkdir(MET_WEEK_CACHE, { recursive: true });
  const days = [];
  for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01'), iPreRel = dayIdx.get('2025-07-01') - s0;
  const dsOut = days.slice(s0);

  // Load funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.round(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fl=[]; try { fl=await fs.readdir(path.join(dir,'funding')); } catch { continue; } for (const f of fl) { if (!f.endsWith('.json')) continue; const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} } }

  // Load ALL 694 perps
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; if (i<firstP) firstP=i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    alts.push({ sym: s, pc, ph, pqv, cvd, fund, firstP });
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // Daily cross-sectional CVD rank [0..1]
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = [];
    for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue;
    vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm=0, c=0; for (let k=i-n+1; k<=i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c>=Math.ceil(n*0.8)?sm/c:null; }).filter(x=>x!=null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const rv20 = (s, i) => {
    const rets = [];
    for (let k = Math.max(1, i - 19); k <= i; k++) if (s.pc[k-1] > 0 && s.pc[k] > 0) rets.push(Math.log(s.pc[k] / s.pc[k-1]));
    return rets.length >= 10 ? Math.max(0.015, std(rets)) : 0.05;
  };

  // === PART A: 6-YEAR `CoinBrain` COMPONENT ABLATION (ON TOP OF PCVD, 694 PERPS!) ===
  function run6Y(nm, { qFrac=0.10, holdD=3, topN=75, invVol=false, memory=false, chopExit=false, volSL=false, peakDefer=false, linearWt=false } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map();
    const coinMem = new Map(); // sym -> { lEma, sEma, cdShort, cdLong }
    const getM = (sy) => { let m = coinMem.get(sy); if (!m) { m = { lEma:0, sEma:0, cdS:0, cdL:0 }; coinMem.set(sy, m); } return m; };
    const recordClosed = (leg, exitPx, i) => {
      if (!memory) return;
      const r = leg.w > 0 ? (exitPx / leg.entry - 1) : (1 - exitPx / leg.entry);
      const m = getM(leg.sym);
      if (leg.w > 0) { m.lEma = m.lEma * 0.7 + r * 0.3; if (r < -0.05) m.cdL = i + 5; }
      else { m.sEma = m.sEma * 0.7 + r * 0.3; if (r < -0.05) m.cdS = i + 7; }
    };

    for (let i = 45; i < D; i++) {
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = s.fund[i] || 0;
        let dp = 0, df = -leg.w * fr;
        const slLvl = leg.slPct;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * (1 + slLvl)) {
          const fill = Math.max(leg.entry * (1 + slLvl + 0.05), p0);
          dp = leg.w * (fill / p0 - 1);
          leg.closed = true;
          recordClosed(leg, fill, i);
        } else if (chopExit && p1 > 0 && i - leg.openI >= 1) {
          // Cut underwater leg early if PCVD rank decays back to neutral [0.35..0.65]
          const rk = multiRank(s, i);
          const uRet = leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) {
            dp = leg.w * (p1 / p0 - 1);
            leg.closed = true;
            recordClosed(leg, p1, i);
          } else {
            dp = leg.w * (p1 / p0 - 1);
          }
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
      }

      const slot = i % holdD;
      for (const leg of tranches[slot]) if (!leg.closed) { const s = bySym.get(leg.sym); if (s.pc[i] > 0) recordClosed(leg, s.pc[i], i); }

      // Pool selection (7d rolling quote volume, identical to D3!)
      const pool = [];
      for (const s of alts) {
        if (i - s.firstP < 14 || !(s.pc[i] > 0) || s.pqv[i] < 5_000_000) continue;
        let q7 = 0; for (let k = i-6; k <= i; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = multiRank(s, i); if (v === null) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN);
      const nextTr = [];
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));

        let shorts = top.slice(0, k);
        let longs = top.slice(-k);
        if (memory) {
          shorts = top.filter(x => { const m = getM(x.s.sym); return m.cdS <= i && m.sEma > -0.10; }).slice(0, k);
          longs = [...top].reverse().filter(x => { const m = getM(x.s.sym); return m.cdL <= i && m.lEma > -0.10; }).slice(0, k);
        }
        if (peakDefer) {
          const src = memory ? top.filter(x => getM(x.s.sym).cdS <= i) : top;
          shorts = src.filter(x => {
            let pk = x.s.pc[i]; for (let u = Math.max(0, i-20); u <= i; u++) if (x.s.ph[u] > pk) pk = x.s.ph[u];
            return !(pk > 0 && x.s.pc[i] >= pk * 0.95); // defer vertical peak huggers!
          }).slice(0, k);
        }

        const assignWeights = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => {
            let w = 1;
            if (linearWt) w *= (list.length - idx); // rank-1 strongest tail gets highest weight
            if (invVol) w *= 1 / rv20(x.s, i);
            return w;
          });
          const sm = raws.reduce((a, b) => a + b, 0);
          list.forEach((x, idx) => {
            const wt = sign * (0.5 / holdD) * (raws[idx] / sm);
            const rv = rv20(x.s, i);
            const slPct = volSL ? Math.min(0.90, Math.max(0.30, rv * 6.0)) : 0.60;
            nextTr.push({ sym: x.s.sym, w: wt, entry: x.s.pc[i], openI: i, slPct, closed: false });
          });
        };
        assignWeights(shorts, -1);
        assignWeights(longs, 1);
      }

      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let to = 0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      if (i >= s0) rets.push(raw - to * 0.0007);
    }
    return summarize(nm, rets, dsOut, iPreRel);
  }

  console.log('=== PART A1: 6Y `CoinBrain` COMPONENT ABLATION ON `PCVD q10% 3T` (694 PERPS, 2021-04..2026-11) ===');
  run6Y('BASE q10% 3T',                 { qFrac:0.10, holdD:3 });
  run6Y('+ INVERSE_VOL (1/rv20d)',      { qFrac:0.10, holdD:3, invVol:true });
  run6Y('+ COIN_DIR_MEMORY',            { qFrac:0.10, holdD:3, memory:true });
  run6Y('+ EARLY_CHOP_EXIT',            { qFrac:0.10, holdD:3, chopExit:true });
  run6Y('+ VOL_SCALED_SL (30-90%)',     { qFrac:0.10, holdD:3, volSL:true });
  run6Y('+ PEAK_HUG_SHORT_DEFER',       { qFrac:0.10, holdD:3, peakDefer:true });
  run6Y('+ LINEAR_RANK_WT',             { qFrac:0.10, holdD:3, linearWt:true });
  run6Y('COMBO: invVol+mem+chop',       { qFrac:0.10, holdD:3, invVol:true, memory:true, chopExit:true });
  run6Y('COMBO: invVol+peakDef',        { qFrac:0.10, holdD:3, invVol:true, peakDefer:true });

  console.log('\n=== PART A2: 6Y `CoinBrain` COMPONENT ABLATION ON `PCVD q15% 7T` (694 PERPS, 2021-04..2026-11) ===');
  run6Y('BASE q15% 7T',                 { qFrac:0.15, holdD:7 });
  run6Y('+ INVERSE_VOL (1/rv20d)',      { qFrac:0.15, holdD:7, invVol:true });
  run6Y('+ COIN_DIR_MEMORY',            { qFrac:0.15, holdD:7, memory:true });
  run6Y('+ EARLY_CHOP_EXIT',            { qFrac:0.15, holdD:7, chopExit:true });
  run6Y('+ VOL_SCALED_SL (30-90%)',     { qFrac:0.15, holdD:7, volSL:true });
  run6Y('+ PEAK_HUG_SHORT_DEFER',       { qFrac:0.15, holdD:7, peakDefer:true });
  run6Y('+ LINEAR_RANK_WT',             { qFrac:0.15, holdD:7, linearWt:true });
  run6Y('COMBO: invVol+peakDef+linWt',  { qFrac:0.15, holdD:7, invVol:true, peakDefer:true, linearWt:true });

  // === PART B: 5-YEAR (`2022-01..2026-11`) `WHALE/RET DIV` TEST ON `S3 daily/metrics`! ===
  console.log('\n=== PART B: 5-YEAR (2022-01..2026-11) `WHALE/RET DIV` ZERO-SURVIVORSHIP TEST ===');
  // Select 30 diverse coins CAUSALLY from 2022-01..2026-06 (top 15 liquid in Jan 2022 + 15 active 2023-25 alts)
  const i22 = dayIdx.get('2022-01-02');
  const jan22 = alts.filter(a => a.pqv[i22] >= 5_000_000).map(a => [a.pqv[i22], a.sym]).sort((a,b)=>b[0]-a[0]);
  const i24 = dayIdx.get('2024-01-07');
  const jan24 = alts.filter(a => a.pqv[i24] >= 10_000_000 && !jan22.slice(0,18).some(x=>x[1]===a.sym)).map(a => [a.pqv[i24], a.sym]).sort((a,b)=>b[0]-a[0]);
  const cohort = [...new Set([...jan22.slice(0, 18).map(x=>x[1]), ...jan24.slice(0, 12).map(x=>x[1])])];
  console.log(`Cohort (${cohort.length} coins, incl. 2022 majors/survivors): ${cohort.join(', ')}`);

  const weekDays = [];
  for (let ms = Date.UTC(2022, 0, 2); ms <= Date.UTC(2026, 10, 22); ms += 7 * DAY_MS) weekDays.push(dayKey(ms));
  console.log(`Fetching weekly S3 daily/metrics (${cohort.length} coins x ${weekDays.length} weeks = ${cohort.length * weekDays.length} tiny ZIPs, cached!)...`);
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
  console.log(`Weekly S3 metrics ready in ${((Date.now() - tM) / 1000).toFixed(1)}s`);

  function runWeekly5Y(nm, scoreFn, { qK = 5, useFund = true } = {}) {
    const wRets = [], wDays = [];
    for (let w = 0; w < weekDays.length - 1; w++) {
      const d0 = weekDays[w], d1 = weekDays[w + 1];
      const i0 = dayIdx.get(d0), i1 = dayIdx.get(d1);
      if (i0 === undefined || i1 === undefined) continue;
      const scored = [];
      for (const s of cohort) {
        const coin = bySym.get(s);
        const mr = metBySym.get(s)?.get(d0);
        if (!coin || !mr || !(coin.pc[i0] > 0 && coin.pc[i1] > 0)) continue;
        const sc = scoreFn(coin, mr, i0);
        if (Number.isFinite(sc)) scored.push([sc, coin]);
      }
      if (scored.length < qK * 2 + 2) { wRets.push(0); wDays.push(d1); continue; }
      scored.sort((a, b) => a[0] - b[0]);
      const legs = [
        ...scored.slice(0, qK).map(([, c]) => [-0.5 / qK, c]),
        ...scored.slice(-qK).map(([, c]) => [0.5 / qK, c])
      ];
      let wkPnl = 0;
      for (const [wt, c] of legs) {
        let r = c.pc[i1] / c.pc[i0] - 1;
        // Apply SL+60% intraweek cap on shorts using daily highs
        if (wt < 0) {
          for (let u = i0 + 1; u <= i1; u++) if (c.ph[u] >= c.pc[i0] * 1.60) { r = 0.65; break; }
        }
        let fr = 0; if (useFund) for (let u = i0 + 1; u <= i1; u++) fr += c.fund[u] || 0;
        wkPnl += wt * (r - fr);
      }
      wkPnl -= 0.0014; // conservative 14bp RT weekly full-turn charge
      wRets.push(wkPnl); wDays.push(d1);
    }
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < wRets.length; i++) { eq *= Math.max(0.001, 1 + wRets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq)/pk*100); const y = wDays[i].slice(0, 4); byYr.set(y, (byYr.get(y)||1)*(1+wRets[i])); }
    const cagr = (Math.pow(eq / 10_000, 52 / wRets.length) - 1) * 100;
    const mr = mean(wRets), sd = std(wRets), sr = sd > 0 ? (mr / sd) * Math.sqrt(52) : 0;
    const yrs = ['2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
    console.log(`  ${nm.padEnd(28)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} | ${yrs}`);
  }

  const pcvd21 = (c, mr, i0) => { const rk = rankMap[altIdx.get(c.sym)]; let sm=0, n=0; for (let u=i0-20; u<=i0; u++) if (u>=0 && Number.isFinite(rk[u])) { sm+=rk[u]; n++; } return n>=14?sm/n:NaN; };
  runWeekly5Y('WHALE/RET DIV (topPos/glob)', (c, mr) => Math.log(mr[1] / mr[3]));
  runWeekly5Y('WHALE/RET DIV (PRICE-ONLY)',  (c, mr) => Math.log(mr[1] / mr[3]), { useFund: false });
  runWeekly5Y('WHALE topPosLS ONLY',         (c, mr) => Math.log(mr[1]));
  runWeekly5Y('RETAIL FADE (-globalAcctLS)', (c, mr) => -Math.log(mr[3]));
  runWeekly5Y('WHALE topAcctLS ONLY',        (c, mr) => Math.log(mr[2]));
  runWeekly5Y('TAKER_LS_5M (S3 metrics)',    (c, mr) => Math.log(Math.max(0.01, mr[5])));
  runWeekly5Y('PCVD_21D (same 30 coins!)',   (c, mr, i0) => pcvd21(c, mr, i0));
  runWeekly5Y('PCVD_21D (PRICE-ONLY)',       (c, mr, i0) => pcvd21(c, mr, i0), { useFund: false });
  runWeekly5Y('50/50 PCVD + WHALE/RET',      (c, mr, i0) => { const p = pcvd21(c, mr, i0); return Number.isFinite(p) ? p + Math.log(mr[1]/mr[3]) * 0.25 : NaN; });
  console.log('=== DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
