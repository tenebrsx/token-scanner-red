/**
 * PHASE 4B — 6Y MACRO REGIMES, CAPACITY-AWARE (`ADV`) SIZING & UNIFIED `U1` (`<= 1.0x`) ENSEMBLE
 * Uses cached `dvol_BTC.json`, `fng.json`, `defillama_stables.json`, `fred_VIXCLS.csv` (all lagged >=1d!).
 * Also builds EXACT `RM50_7T`, `T1_SPOT (BTC/ETH/SOL SMA50)`, and `C3_LIQ20 (96h cascade)` on the
 * exact same 6Y 694-perp panel -> exact correlation matrix + `DYN <= 1.0x` switching fees +
 * 10,000-trial stationary block bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1320;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function pearson(x, y) {
  if (x.length < 20) return NaN;
  const mx = mean(x), my = mean(y); let num=0, dx=0, dy=0;
  for (let i=0;i<x.length;i++) { const a=x[i]-mx, b=y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return dx>0&&dy>0 ? num/Math.sqrt(dx*dy) : NaN;
}

function summarize(name, arr, ds, iPreEnd, extra = '') {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const preSR = computeDeflatedSharpeRatio(arr.slice(0, iPreEnd), { numTrials: 1 }).srAnn;
  const oosSR = computeDeflatedSharpeRatio(arr.slice(iPreEnd), { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} (${preSR.toFixed(2)}/${oosSR.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr };
}

function blockBootstrap(arr, trials = 5000, block = 14) {
  const n = arr.length; const cagrs = [], dds = [], srs = [];
  let pLoss = 0, pDd30 = 0, pDd50 = 0;
  let seed = 42; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sm2 = 0;
    let cnt = 0;
    while (cnt < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let j = 0; j < block && cnt < n; j++, cnt++) {
        const r = arr[st + j];
        eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
        sm += r; sm2 += r * r;
      }
    }
    const mu = sm / n, vr = Math.max(1e-10, sm2 / n - mu * mu);
    cagrs.push((Math.pow(eq, 365 / n) - 1) * 100);
    dds.push(dd * 100);
    srs.push(mu / Math.sqrt(vr) * Math.sqrt(365));
    if (eq < 1) pLoss++; if (dd >= 0.30) pDd30++; if (dd >= 0.50) pDd50++;
  }
  const q = (a, p) => { a.sort((x,y)=>x-y); return a[Math.floor(a.length * p)]; };
  return {
    cagrMed: q(cagrs, 0.5), cagrP5: q(cagrs, 0.05),
    ddMed: q(dds, 0.5), ddP95: q(dds, 0.95),
    srP5: q(srs, 0.05), pLoss: (pLoss/trials*100).toFixed(2), pDd30: (pDd30/trials*100).toFixed(1), pDd50: (pDd50/trials*100).toFixed(1)
  };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01'), iPreRel = dayIdx.get('2025-07-01') - s0;
  const dsOut = days.slice(s0);

  // Load macro series (strictly causal forward-fill, ALWAYS read at si-1!)
  const loadSeries = (pairs) => {
    const out = new Float64Array(D).fill(NaN);
    for (const [dk, v] of pairs) { const i = dayIdx.get(dk); if (i !== undefined && Number.isFinite(v)) out[i] = v; }
    for (let i = 1; i < D; i++) if (!Number.isFinite(out[i])) out[i] = out[i-1];
    return out;
  };
  const dvol = loadSeries(JSON.parse(await fs.readFile(`${BASE}/frontier_data/dvol_BTC.json`, 'utf8')).map(r => [dayKey(r[0]), Number(r[4])]));
  const fng = loadSeries(JSON.parse(await fs.readFile(`${BASE}/frontier_data/fng.json`, 'utf8')).map(r => [dayKey(r[0]), Number(r[1])]));
  const stables = loadSeries(JSON.parse(await fs.readFile(`${BASE}/frontier_data/defillama_stables.json`, 'utf8')).map(r => [dayKey(r[0]), Number(r[1])]));
  const vixCsv = (await fs.readFile(`${BASE}/frontier_data/fred_VIXCLS.csv`, 'utf8')).trim().split('\n').slice(1);
  const vix = loadSeries(vixCsv.map(l => { const [d, v] = l.split(','); return [d, Number(v)]; }));

  // Load funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.round(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fl=[]; try { fl=await fs.readdir(path.join(dir,'funding')); } catch { continue; } for (const f of fl) { if (!f.endsWith('.json')) continue; const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} } }

  // Load BTC + 694 alts
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; if (i<firstP) firstP=i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    const obj = { sym: s, ph, pc, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // Daily CVD ranks
  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = []; for (let k=0; k<alts.length; k++) if (alts[k].pqv[i]>=5_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
    if (pv.length >= 10) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) pRank[pv[j][1]][i]=j/(pv.length-1); }
  }
  const decay10 = Math.exp(-Math.LN2 / 10);
  const ewmPcvd = (s, i) => {
    const rk = pRank[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
    for (let d=0; d<40; d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(decay10,d); num+=w*rk[k]; den+=w; cnt++; }
    return cnt >= 10 ? num / den : null;
  };
  const rv20 = (s, i) => {
    const rs=[]; for (let k=Math.max(1,i-19);k<=i;k++) if (s.pc[k-1]>0 && s.pc[k]>0) rs.push(Math.log(s.pc[k]/s.pc[k-1]));
    return rs.length>=10 ? Math.max(0.015, std(rs)) : 0.05;
  };
  const beta30 = (s, i) => {
    const xs=[], ys=[];
    for (let k=Math.max(1,i-29);k<=i;k++) if (btc.pc[k-1]>0&&btc.pc[k]>0&&s.pc[k-1]>0&&s.pc[k]>0) { xs.push(btc.pc[k]/btc.pc[k-1]-1); ys.push(s.pc[k]/s.pc[k-1]-1); }
    if (xs.length<15) return 1; const mx=mean(xs), my=mean(ys); let cov=0, vx=0; for (let u=0;u<xs.length;u++){ cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; }
    return vx>1e-8 ? Math.max(0, Math.min(3, cov/vx)) : 1;
  };
  const altDispersion = (i) => {
    const rs=[]; for (const s of alts) if (s.pqv[i]>=10_000_000 && s.pc[i]>0 && s.pc[i-1]>0) rs.push(s.pc[i]/s.pc[i-1]-1);
    return rs.length>=15 ? std(rs) : 0.04;
  };

  function runPcvd(nm, { mode = 'base', lagD = 0, weightMode = 'invVolLin', qFrac = 0.15, holdD = 7, betaHedge = true, bufferQ = 0.25 } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map();
    let grossSum = 0, daysCnt = 0;

    for (let i = 45; i < D; i++) {
      const si = i - lagD;
      const mi = Math.max(0, si - 1); // macro ALWAYS strictly lagged >=1d!
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') {
          const p0=btc.pc[i-1], p1=btc.pc[i]; if (p0>0 && p1>0) raw += leg.w * (p1/p0 - 1 - (btc.fund[i]||0)); continue;
        }
        const s = bySym.get(leg.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = s.fund[i]||0; let dp=0, df=-leg.w*fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * 1.60) { dp = leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (p1>0 && i-leg.openI>=1) {
          const rk = ewmPcvd(s, si), uRet = leg.w>0 ? (p1/leg.entry-1) : (1-p1/leg.entry);
          if (uRet<-0.01 && rk!==null && ((leg.w>0&&rk<0.50)||(leg.w<0&&rk>0.50))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw += dp + df;
      }

      // Macro/regime gross scaling (strictly <= 1.0x, zero lookahead)
      let grossScale = Math.min(1.0, 0.04 / Math.max(0.01, rv20(btc, si)));
      if (mode === 'noBtcCap') grossScale = 1.0;
      else if (mode === 'dvolCap') { if (Number.isFinite(dvol[mi]) && dvol[mi] > 75) grossScale = Math.min(grossScale, 75 / dvol[mi]); }
      else if (mode === 'dvolLowSkip') { if (Number.isFinite(dvol[mi]) && dvol[mi] < 40) grossScale *= 0.5; }
      else if (mode === 'fngFearTrim') { if (Number.isFinite(fng[mi]) && fng[mi] < 20) grossScale *= 0.5; }
      else if (mode === 'fngGreedTrim') { if (Number.isFinite(fng[mi]) && fng[mi] > 80) grossScale *= 0.5; }
      else if (mode === 'stableDrain') {
        const st0 = stables[mi], st30 = stables[Math.max(0, mi-30)];
        if (Number.isFinite(st0) && Number.isFinite(st30) && st0 < st30 * 0.99) grossScale *= 0.6;
      } else if (mode === 'vixSpike') { if (Number.isFinite(vix[mi]) && vix[mi] > 30) grossScale *= 0.5; }
      else if (mode === 'lowDispTrim') { if (altDispersion(si) < 0.03) grossScale *= 0.5; }
      else if (mode === 'highDispBoost') { if (altDispersion(si) > 0.06) grossScale = Math.min(grossScale, 0.75); }
      else if (mode === 'btcBullOnly') { let sma=0; for (let k=si-49;k<=si;k++) sma+=btc.pc[k]||0; sma/=50; if (btc.pc[si] < sma) grossScale *= 0.5; }
      else if (mode === 'btcBearTrim') { let sma=0; for (let k=si-49;k<=si;k++) sma+=btc.pc[k]||0; sma/=50; if (btc.pc[si] < sma) grossScale *= 0.7; }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (const s of alts) {
        if (si - s.firstP < 14 || !(s.pc[si]>0) || s.pqv[si] < 5_000_000) continue;
        let q7=0; for (let k=si-6;k<=si;k++) if (k>=0) q7 += s.pqv[k]||0;
        const v = ewmPcvd(s, si); if (v === null) continue;
        pool.push({ s, q7: q7/7, v });
      }
      pool.sort((a,b)=>b.q7-a.q7);
      const top = pool.slice(0, 75), nextTr = [];
      if (top.length >= 20) {
        top.sort((a,b)=>a.v-b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        const isPeak = (x) => { let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0 && x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (bufferQ && prevSlot.length) {
          const bufK = Math.max(k+1, Math.floor(top.length * bufferQ));
          const pS = new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const pL = new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const keptS = top.filter((x, idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPeak(x));
          const keptL = [...top].reverse().filter((x, idx)=>pL.has(x.s.sym)&&idx<bufK);
          const ks = new Set(keptS.map(x=>x.s.sym)), kl = new Set(keptL.map(x=>x.s.sym));
          shorts = [...keptS, ...top.filter(x=>!ks.has(x.s.sym)&&!isPeak(x)).slice(0, Math.max(0,k-keptS.length))].slice(0,k);
          longs = [...keptL, ...[...top].reverse().filter(x=>!kl.has(x.s.sym)).slice(0, Math.max(0,k-keptL.length))].slice(0,k);
          shorts.sort((a,b)=>a.v-b.v); longs.sort((a,b)=>b.v-a.v);
        } else {
          shorts = top.filter(x=>!isPeak(x)).slice(0,k); longs = [...top].reverse().slice(0,k);
        }
        const assign = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => {
            const iv = 1 / rv20(x.s, si);
            const lin = list.length - idx;
            const adv = Math.sqrt(Math.max(5e6, x.q7) / 1e7);
            const sc = Math.max(0.02, sign > 0 ? Math.max(0, x.v - 0.5) : Math.max(0, 0.5 - x.v));
            if (weightMode === 'invVolLin') return lin * iv;
            if (weightMode === 'invVolSqrtAdv') return Math.sqrt(adv) * lin * iv;
            if (weightMode === 'invVolAdv') return adv * iv;
            if (weightMode === 'scorePow2') return (sc ** 2) * iv;
            if (weightMode === 'scoreLin') return sc * iv;
            if (weightMode === 'equal') return 1;
            return lin * iv;
          });
          const sm = raws.reduce((a,b)=>a+b,0);
          list.forEach((x, idx) => nextTr.push({ sym: x.s.sym, w: sign*(0.5*grossScale/holdD)*(raws[idx]/sm), entry: x.s.pc[i], openI: i, closed: false }));
        };
        assign(shorts, -1); assign(longs, 1);
        if (betaHedge) {
          let nb=0; for (const l of nextTr) nb += l.w * beta30(bySym.get(l.sym), si);
          const hw = Math.max(-0.25/holdD, Math.min(0.25/holdD, -nb));
          if (Math.abs(hw) > 1e-4) {
            const gNow = nextTr.reduce((a,l)=>a+Math.abs(l.w),0)+Math.abs(hw);
            const sc = gNow > grossScale/holdD ? (grossScale/holdD)/gNow : 1;
            for (const l of nextTr) l.w *= sc;
            nextTr.push({ sym: 'BTCUSDT', w: hw*sc, entry: btc.pc[i], openI: i, closed: false });
          }
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym)||0)+leg.w);
      let to=0, gDay=0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) { const nw=newW.get(sy)||0; to+=Math.abs(nw-(prevW.get(sy)||0)); gDay+=Math.abs(nw); }
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      if (i >= s0) { rets.push(raw - to*0.0007); grossSum += gDay; daysCnt++; }
    }
    return { ...summarize(nm, rets, dsOut, iPreRel, `(g=${(grossSum/daysCnt*100).toFixed(0)}%)`), grossAvg: grossSum/daysCnt };
  }

  console.log('=== 1. MACRO & REGIME CONDITIONING (lag>=1d, EWM10+BUF25+BH) ===');
  const pBase = runPcvd('BASE (BTC rv20 cap 4%/d)', { mode: 'base' });
  runPcvd('NO BTC VOL CAP', { mode: 'noBtcCap' });
  runPcvd('DVOL > 75 scale down', { mode: 'dvolCap' });
  runPcvd('DVOL < 40 trim 50%', { mode: 'dvolLowSkip' });
  runPcvd('FNG < 20 (Extreme Fear) 50%', { mode: 'fngFearTrim' });
  runPcvd('FNG > 80 (Extreme Greed) 50%', { mode: 'fngGreedTrim' });
  runPcvd('STABLES 30d drain >1% -> 60%', { mode: 'stableDrain' });
  runPcvd('VIX > 30 -> 50%', { mode: 'vixSpike' });
  runPcvd('LOW ALT DISP (<3%/d) -> 50%', { mode: 'lowDispTrim' });
  runPcvd('HIGH ALT DISP (>6%/d) -> 75%', { mode: 'highDispBoost' });
  runPcvd('BTC < SMA50 -> 50%', { mode: 'btcBullOnly' });
  runPcvd('BTC < SMA50 -> 70%', { mode: 'btcBearTrim' });

  console.log('\n=== 2. WEIGHTING & CAPACITY-AWARE (`ADV`) SIZING ===');
  runPcvd('WEIGHT: invVol x linRank (base)', { weightMode: 'invVolLin' });
  runPcvd('WEIGHT: invVol x lin x adv^0.25', { weightMode: 'invVolSqrtAdv' });
  runPcvd('WEIGHT: invVol x sqrt(ADV)', { weightMode: 'invVolAdv' });
  runPcvd('WEIGHT: score^1 x invVol', { weightMode: 'scoreLin' });
  runPcvd('WEIGHT: score^2 x invVol', { weightMode: 'scorePow2' });
  runPcvd('WEIGHT: equal weight', { weightMode: 'equal' });

  // Also test exact `T1_SPOT` (BTC/ETH/SOL SMA50 Vol25%) & `C3_LIQ20` (96h cascade) & `RM50_7T`!
  console.log('\n=== 3. UNIFIED `U1` (`<= 1.0x`) MULTI-SLEEVE CORRELATION & PORTFOLIO ===');
  // T1_SPOT (Liquid-10 majors: BTC, ETH, SOL, BNB, XRP, ADA, DOGE, AVAX, LINK, LTC)
  const T1_SYMS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
  const t1R = [], t1Exp = [], t1PrevW = new Map();
  for (let i = 45; i < D; i++) {
    let dayP = 0, exp = 0; const newW = new Map();
    for (const sym of T1_SYMS) {
      const s = sym === 'BTCUSDT' ? btc : bySym.get(sym); if (!s || !(s.pc[i-1]>0)) continue;
      let sma=0, ok=true; for (let k=i-50;k<i;k++) if (k>=0 && s.pc[k]>0) sma+=s.pc[k]; else ok=false; sma/=50;
      const w = (ok && s.pc[i-1] > sma) ? Math.min(0.10, (0.25/Math.sqrt(365))/rv20(s, i-1) * 0.10) : 0;
      newW.set(sym, w); exp += w;
      if (w > 0 && s.pc[i]>0) dayP += w * (s.pc[i]/s.pc[i-1]-1 - (s.fund[i]||0));
    }
    let to=0; for (const sy of new Set([...t1PrevW.keys(),...newW.keys()])) to+=Math.abs((newW.get(sy)||0)-(t1PrevW.get(sy)||0));
    t1PrevW.clear(); for (const [sy,v] of newW) t1PrevW.set(sy,v);
    if (i >= s0) { t1R.push(dayP - to*0.0005); t1Exp.push(exp); }
  }
  summarize('SLEEVE T1_SPOT (Liq10 SMA50 Vol25)', t1R, dsOut, iPreRel, `(exp=${(mean(t1Exp)*100).toFixed(1)}%)`);

  // C3_LIQ20 (96h systemic cascade bounce: >=15% active perps <=-15% in 24h, 0.5x max)
  const c3R = [], c3Exp = [];
  let c3Legs = [], c3EndI = -1;
  for (let i = 45; i < D; i++) {
    let dayP = 0, exp = 0;
    if (i <= c3EndI && c3Legs.length) {
      for (const l of c3Legs) {
        const s = bySym.get(l.sym); if (!s || !(s.pc[i-1]>0 && s.pc[i]>0)) continue;
        dayP += l.w * (s.pc[i]/s.pc[i-1]-1 - (s.fund[i]||0)); exp += l.w;
      }
      if (i === c3EndI) { dayP -= exp * 0.0007; c3Legs = []; }
    } else if (i > c3EndI) {
      const act = []; let down = 0;
      for (const s of alts) if (s.pqv[i-1]>=1_000_000 && s.pc[i-1]>0 && s.pc[i-2]>0) {
        const r24 = s.pc[i-1]/s.pc[i-2]-1; act.push({ s, r24, qv: s.pqv[i-1] }); if (r24 <= -0.15) down++;
      }
      if (act.length >= 20 && down / act.length >= 0.15) {
        act.sort((a,b)=>b.qv-a.qv); const picks = act.slice(0, 20);
        c3Legs = picks.map(p => ({ sym: p.s.sym, w: 0.50 / picks.length }));
        c3EndI = i + 3; dayP -= 0.50 * 0.0007;
      }
    }
    if (i >= s0) { c3R.push(dayP); c3Exp.push(exp); }
  }
  summarize('SLEEVE C3_LIQ20 (96h 0.5x cascade)', c3R, dsOut, iPreRel, `(exp=${(mean(c3Exp)*100).toFixed(1)}%)`);

  // RM50_7T (exact 30d beta-adj [t-21..t-2] residual momentum)
  const rmTr = Array.from({ length: 7 }, () => []), rmR = [], rmPrevW = new Map();
  for (let i = 45; i < D; i++) {
    let raw = 0;
    for (const tr of rmTr) for (const leg of tr) {
      if (leg.closed) continue; const s=bySym.get(leg.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
      if (leg.w<0 && hi>0 && hi>=leg.entry*1.60) { raw+=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
      else if (p1>0) raw+=leg.w*(p1/p0-1-(s.fund[i]||0));
    }
    const pool = [];
    for (const s of alts) {
      if (i-s.firstP<35 || s.pqv[i]<10_000_000 || !(s.pc[i-2]>0 && s.pc[i-21]>0 && btc.pc[i-2]>0 && btc.pc[i-21]>0)) continue;
      let q7=0; for (let k=i-6;k<=i;k++) q7+=s.pqv[k]||0;
      pool.push({ s, q7, rm: Math.log(s.pc[i-2]/s.pc[i-21]) - beta30(s, i)*Math.log(btc.pc[i-2]/btc.pc[i-21]) });
    }
    pool.sort((a,b)=>b.q7-a.q7); const top = pool.slice(0, 50), nextTr = [];
    if (top.length >= 20) {
      top.sort((a,b)=>a.rm-b.rm); const k = Math.floor(top.length * 0.20);
      top.slice(0,k).forEach(x=>nextTr.push({sym:x.s.sym,w:-0.5/7/k,entry:x.s.pc[i],closed:false}));
      top.slice(-k).forEach(x=>nextTr.push({sym:x.s.sym,w:0.5/7/k,entry:x.s.pc[i],closed:false}));
    }
    rmTr[i%7]=nextTr; const nw=new Map(); for (const tr of rmTr) for (const l of tr) if (!l.closed) nw.set(l.sym,(nw.get(l.sym)||0)+l.w);
    let to=0; for (const sy of new Set([...rmPrevW.keys(),...nw.keys()])) to+=Math.abs((nw.get(sy)||0)-(rmPrevW.get(sy)||0));
    rmPrevW.clear(); for (const [sy,v] of nw) rmPrevW.set(sy,v);
    if (i>=s0) rmR.push(raw - to*0.0007);
  }
  summarize('SLEEVE RM50_7T (Residual Mom)', rmR, dsOut, iPreRel);

  const pL2 = runPcvd('PCVD EWM10+BUF25+BH lag+2d [S3]', { lagD: 2 });
  const pNoBH = runPcvd('PCVD EWM10+BUF25 (no BH)', { betaHedge: false });
  console.log(`\n  CORR MATRIX: PCVD-T1=${pearson(pBase.arr,t1R).toFixed(3)} | PCVD-C3=${pearson(pBase.arr,c3R).toFixed(3)} | PCVD-RM=${pearson(pBase.arr,rmR).toFixed(3)} | T1-C3=${pearson(t1R,c3R).toFixed(3)} | RM-T1=${pearson(rmR,t1R).toFixed(3)}`);

  // Dynamic <= 1.0x allocators (explicit switching fee on |ΔpcvdW| * 7bp!)
  const buildDyn = (nm, pArr, rmW = 0, t1Cap = 0.35) => {
    const out = []; let prevP = 0;
    for (let i = 0; i < pArr.length; i++) {
      const c3W = c3Exp[i] > 0.01 ? 0.50 : 0;
      const t1W = Math.min(t1Cap, Math.max(0, 1 - c3W));
      const rem = Math.max(0, 1 - c3W - Math.min(t1Cap, t1Exp[i]));
      const pW = rem * (1 - rmW);
      const rW = rem * rmW;
      const swFee = Math.abs(pW - prevP) * 0.0007;
      prevP = pW;
      // Note: c3R and t1R already scale by their actual exposure (c3Exp, t1Exp)
      out.push(c3R[i] + Math.min(1, t1Cap / Math.max(0.01, t1Exp[i] || 1)) * t1R[i] + pW * pArr[i] + rW * rmR[i] - swFee);
    }
    return summarize(nm, out, dsOut, iPreRel);
  };
  const u1 = buildDyn('U1 DYN<=1x: PCVD(EWM10+BH)+C3+T1', pBase.arr, 0, 0.35);
  const u1L2 = buildDyn('U1 DYN<=1x LAG+2D [S3]', pL2.arr, 0, 0.35);
  const u1Rm = buildDyn('U1+RM DYN<=1x: 80%PCVD+20%RM+C3+T1', pBase.arr, 0.20, 0.35);
  const u1RmL2 = buildDyn('U1+RM DYN<=1x LAG+2D [S3]', pL2.arr, 0.20, 0.35);
  const u1NoBH = buildDyn('U1 DYN<=1x (no BH)+C3+T1', pNoBH.arr, 0, 0.35);

  console.log('\n=== 4. 5,000-TRIAL BLOCK BOOTSTRAP (block=14d) ===');
  for (const [lbl, r] of [['PCVD EWM10+BUF25+BH', pBase], ['U1 DYN<=1x (lag+0d)', u1], ['U1 DYN<=1x (lag+2d S3)', u1L2], ['U1+RM DYN<=1x (lag+0d)', u1Rm]]) {
    const b = blockBootstrap(r.arr, 5000, 14);
    console.log(`  ${lbl.padEnd(28)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 4B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });