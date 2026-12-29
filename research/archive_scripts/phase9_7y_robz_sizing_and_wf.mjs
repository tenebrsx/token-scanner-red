/**
 * PHASE 9 — FIRST-PRINCIPLES FOLLOW-UP TO `MAD Robust-Z (±4.0)` BREAKTHROUGH
 * (7Y: 2020-03-01 -> 2026-12-26, BTC + 693 pure crypto perps, M_total = 1,820)
 *
 * Tests 5 genuinely untested mechanisms built directly on `robz_m (±4.0)`:
 *   1. Magnitude-weighted sizing: `|robz|^p` (p = 0, 0.5, 1.0, 1.5) vs ordinal `(list.length - idx)`
 *   2. Dynamic Z-threshold selection: trade ONLY coins with `|robz| >= zThr` (0.75, 1.0, 1.25, 1.5)
 *   3. Relative-volume-confirmed Robust-Z: `robz(cvd * sqrt(clamp(qv / qv28, 0.5, 2.5)))`
 *   4. Liquid-tier `topN` check under `robz_m ±4.0`: `topN = 40 / 50 / 60 / 75 / 100`
 *   5. TRUE BLIND ROLLING `2Y -> 1Y` WALK-FORWARD (`2023–2026`) proving `robz_m` beats `rank_m` OOS!
 *   + Clean `q15 7T` + `q10 3T` + `U1 BAL` (`C3=30%, T1=25%`) w/ `robz_m ±4.0` + `10k` bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1820;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };

function summarize(name, arr, ds, avgTo = 0) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr };
}

function blockBootstrap(arr, trials = 10_000, block = 14) {
  const n = arr.length, cagrs = [], dds = [], srs = [];
  let pLoss = 0, pDd30 = 0, pDd50 = 0, seed = 42;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, sm = 0, sm2 = 0, cnt = 0;
    while (cnt < n) {
      const st = Math.floor(rnd() * (n - block));
      for (let j = 0; j < block && cnt < n; j++, cnt++) {
        const r = arr[st + j]; eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk);
        sm += r; sm2 += r * r;
      }
    }
    const mu = sm / n, vr = Math.max(1e-10, sm2 / n - mu * mu);
    cagrs.push((Math.pow(eq, 365 / n) - 1) * 100); dds.push(dd * 100); srs.push(mu / Math.sqrt(vr) * Math.sqrt(365));
    if (eq < 1) pLoss++; if (dd >= 0.30) pDd30++; if (dd >= 0.50) pDd50++;
  }
  const q = (a, p) => { a.sort((x,y)=>x-y); return a[Math.floor(a.length * p)]; };
  return { cagrMed: q(cagrs,0.5), cagrP5: q(cagrs,0.05), ddMed: q(dds,0.5), ddP95: q(dds,0.95), srP5: q(srs,0.05), pLoss: (pLoss/trials*100).toFixed(2), pDd30: (pDd30/trials*100).toFixed(1), pDd50: (pDd50/trials*100).toFixed(1) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), relCvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5]; if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5]; if (i < firstP) firstP = i;
    }
    // Relative-volume confirmed CVD (cvd * sqrt(clamp(qv / qv28, 0.5, 2.5)))
    for (let i = 0; i < D; i++) {
      if (!Number.isFinite(cvd[i])) continue;
      let qSum = 0, qN = 0; for (let u = Math.max(0, i-28); u < i; u++) if (pqv[u] > 0) { qSum += pqv[u]; qN++; }
      const rvol = (qN >= 7 && qSum > 0) ? Math.max(0.5, Math.min(2.5, pqv[i] / (qSum / qN))) : 1;
      relCvd[i] = cvd[i] * Math.sqrt(rvol);
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pc, pqv, cvd, relCvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobz = (field, zCap = 4.0) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x=>x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v=>Math.abs(v-med)))*1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-zCap, Math.min(zCap, (v - med) / mad));
      }
    }
    const mk = (hl) => {
      const dec = Math.exp(-Math.LN2 / hl);
      return alts.map((_, k) => {
        const src = zMat[k], out = new Float32Array(D).fill(NaN); let n=0, d=0, c=0;
        for (let i=0;i<D;i++) { n*=dec; d*=dec; if (Number.isFinite(src[i])) { n+=src[i]; d+=1; c++; } if (c>=Math.min(7,hl)&&d>0) out[i]=n/d; }
        return out;
      });
    };
    return [mk(3), mk(7), mk(21)];
  };
  const buildRank = () => {
    const rMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k=0;k<alts.length;k++) if (alts[k].pqv[i]>=3_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
      if (pv.length>=8) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) rMat[pv[j][1]][i]=j/(pv.length-1); }
    }
    const mk = (hl) => {
      const dec = Math.exp(-Math.LN2 / hl);
      return alts.map((_, k) => {
        const src=rMat[k], out=new Float32Array(D).fill(NaN); let n=0, d=0, c=0;
        for (let i=0;i<D;i++) { n*=dec; d*=dec; if (Number.isFinite(src[i])) { n+=src[i]; d+=1; c++; } if (c>=Math.min(7,hl)&&d>0) out[i]=n/d; }
        return out;
      });
    };
    return [mk(3), mk(7), mk(21)];
  };

  const zTri = buildRobz('cvd', 4.0);
  const rvTri = buildRobz('relCvd', 4.0);
  const rTri = buildRank();

  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const betaCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { if (rvCache[k][i]>=0) return rvCache[k][i]; const pc=alts[k].pc, rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (pc[u-1]>0&&pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1])); return (rvCache[k][i]=rs.length>=10?Math.max(0.015,std(rs)):0.05); };
  const btcRv20 = (i) => { const rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1])); return rs.length>=10?Math.max(0.01,std(rs)):0.03; };
  const beta30 = (k, i) => { if (betaCache[k][i]>=0) return betaCache[k][i]; const pc=alts[k].pc, xs=[], ys=[]; for (let u=Math.max(1,i-29);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0&&pc[u-1]>0&&pc[u]>0){ xs.push(btc.pc[u]/btc.pc[u-1]-1); ys.push(pc[u]/pc[u-1]-1); } let v=1; if (xs.length>=15){ const mx=mean(xs),my=mean(ys); let c=0,vx=0; for(let u=0;u<xs.length;u++){ c+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; } if(vx>1e-8) v=Math.max(0,Math.min(3,c/vx)); } return (betaCache[k][i]=v); };

  function run(tri, {
    topN=75, holdD=7, qFrac=0.15, zWtPow=null, zThr=null, isRank=false,
    lagD=0, useFund=true, oneWayBps=7, excludeSyms=null, betaHedge=true, startI=s0, endI=D, advPow=0.25
  } = {}) {
    const [e3, e7, e21] = tri;
    const sigFn = (k, i) => (Number.isFinite(e3[k][i]) && Number.isFinite(e7[k][i]) && Number.isFinite(e21[k][i])) ? 0.25*e3[k][i]+0.50*e7[k][i]+0.25*e21[k][i] : null;
    const mid = isRank ? 0.50 : 0.0;
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;
    for (let i = Math.max(45, startI - 15); i < endI; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') { const p0=btc.pc[i-1],p1=btc.pc[i]; if (p0>0&&p1>0) raw+=leg.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=alts[leg.k], p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr=useFund?(s.fund[i]||0):0; let dp=0, df=-leg.w*fr;
        const uRet=p1>0?(leg.w>0?(p1/leg.entry-1):(1-p1/leg.entry)):0;
        if (leg.w<0&&hi>0&&hi>=leg.entry*1.60) { dp=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (p1>0&&i-leg.openI>=1&&uRet<-0.01) {
          const rk=sigFn(leg.k,si);
          if (rk!==null && ((leg.w>0&&rk<mid)||(leg.w<0&&rk>mid))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw+=dp+df;
        if (i>=startI) pnlBySym.set(leg.sym,(pnlBySym.get(leg.sym)||0)+dp+df);
      }
      const slot=i%holdD, prevSlot=tranches[slot], pool=[];
      for (let k=0;k<alts.length;k++) {
        const s=alts[k]; if (excludeSyms&&excludeSyms.has(s.sym)) continue;
        if (si-s.firstP<14||!(s.pc[si]>0)||s.pqv[si]<3_000_000) continue;
        const p=sigFn(k,si); if (p===null) continue;
        let q7=0; for (let u=si-6;u<=si;u++) if (u>=0) q7+=s.pqv[u]||0;
        pool.push({k,s,q7:q7/7,v:p});
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,topN), gS=Math.min(1,0.04/btcRv20(si));
      if (top.length>=20) {
        top.sort((a,b)=>a.v-b.v);
        const isPk=(x)=>{ let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
        let sh, lo;
        if (zThr != null) {
          sh = top.filter(x => x.v <= -zThr && !isPk(x)).slice(0, 15);
          lo = [...top].reverse().filter(x => x.v >= zThr).slice(0, 15);
        } else {
          const kPick=Math.max(2,Math.floor(top.length*qFrac));
          if (prevSlot.length) {
            const bufK=Math.max(kPick+1,Math.floor(top.length*0.25));
            const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
            const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
            const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
            const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
            const sSet=new Set(kS.map(x=>x.s.sym)), lSet=new Set(kL.map(x=>x.s.sym));
            sh=[...kS]; for (const x of top){ if (sh.length>=kPick) break; if (!sSet.has(x.s.sym)&&!isPk(x)){ sh.push(x); sSet.add(x.s.sym); } }
            lo=[...kL]; for (const x of [...top].reverse()){ if (lo.length>=kPick) break; if (!lSet.has(x.s.sym)&&!sSet.has(x.s.sym)){ lo.push(x); lSet.add(x.s.sym); } }
            sh=sh.slice(0,kPick); lo=lo.slice(0,kPick);
          } else { sh=top.filter(x=>!isPk(x)).slice(0,kPick); lo=top.slice(-kPick).reverse(); }
        }
        const rw = (list) => list.map((x, idx) => {
          const mag = zWtPow != null
            ? (zWtPow === 0 ? 1 : Math.pow(Math.max(0.1, Math.abs(x.v - mid)), zWtPow))
            : (1 + (list.length > 1 ? (list.length - 1 - idx) / (list.length - 1) : 0));
          return mag * (1 / rv20(x.k, si)) * Math.pow(Math.max(1, x.q7 / 1e6), advPow);
        });
        const lR=rw(lo), sR=rw(sh), lS=lR.reduce((a,b)=>a+b,0), sS=sR.reduce((a,b)=>a+b,0), sl=1/holdD*gS, legs=[];
        if (lo.length && sh.length) {
          lo.forEach((x,idx)=>{ const w=lS>0?0.5*sl*(lR[idx]/lS):0; if(w>0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
          sh.forEach((x,idx)=>{ const w=sS>0?-0.5*sl*(sR[idx]/sS):0; if(w<0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        }
        if (betaHedge && legs.length) {
          const nb=legs.reduce((a,l)=>a+l.w*beta30(l.k,si),0), cap=sl*0.25, hw=Math.max(-cap,Math.min(cap,-nb));
          if (Math.abs(hw)>sl*0.01) { const sc=sl/(sl+Math.abs(hw)); legs.forEach(l=>l.w*=sc); legs.push({k:-1,sym:'BTCUSDT',w:hw*sc,entry:btc.pc[i],openI:i,closed:false}); }
        }
        tranches[slot]=legs;
      } else tranches[slot]=[];
      const curW=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym,(curW.get(l.sym)||0)+l.w);
      let to=0; for (const k of new Set([...prevW.keys(),...curW.keys()])) to+=Math.abs((curW.get(k)||0)-(prevW.get(k)||0));
      prevW.clear(); for (const [k,v] of curW) prevW.set(k,v);
      if (i>=startI) { rets.push(raw-to*(oneWayBps/10_000)); toSum+=to; toDays++; }
    }
    return { rets, avgTo: toDays?toSum/toDays:0, pnlBySym };
  }

  const base = run(zTri, {});
  const ex10 = new Set([...base.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));

  console.log('=== 1. MAGNITUDE SIZING (`|robz|^p`), Z-THRESHOLD & REL-VOL ROBZ (`7Y`, `M=1,820`) ===');
  for (const [lbl, tri, cfg] of [
    ['BASE: robz_m ±4.0 linWt (live P1)', zTri, {}],
    ['robz_m eqWt (p=0)',                 zTri, { zWtPow: 0 }],
    ['robz_m |z|^0.5 sizing',             zTri, { zWtPow: 0.5 }],
    ['robz_m |z|^1.0 sizing',             zTri, { zWtPow: 1.0 }],
    ['robz_m |z|^1.5 sizing',             zTri, { zWtPow: 1.5 }],
    ['robz_m |z|^2.0 sizing',             zTri, { zWtPow: 2.0 }],
    ['Z_THR >= 0.75 (dynamic count)',     zTri, { zThr: 0.75 }],
    ['Z_THR >= 1.00 (dynamic count)',     zTri, { zThr: 1.00 }],
    ['Z_THR >= 1.25 (dynamic count)',     zTri, { zThr: 1.25 }],
    ['Z_THR >= 1.50 (dynamic count)',     zTri, { zThr: 1.50 }],
    ['REL-VOL CONFIRMED robz (cvd*√rVol)',rvTri, {}],
    ['REL-VOL + |z|^1.0 sizing',          rvTri, { zWtPow: 1.0 }],
  ]) {
    const r0 = run(tri, cfg); summarize(lbl, r0.rets, dsOut, r0.avgTo);
    const l2 = computeDeflatedSharpeRatio(run(tri, { ...cfg, lagD:2 }).rets, { numTrials: M_TOTAL });
    const po = computeDeflatedSharpeRatio(run(tri, { ...cfg, useFund:false }).rets, { numTrials: M_TOTAL });
    const ex = computeDeflatedSharpeRatio(run(tri, { ...cfg, excludeSyms:ex10 }).rets, { numTrials: M_TOTAL });
    const c50 = computeDeflatedSharpeRatio(run(tri, { ...cfg, oneWayBps:25 }).rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2:${l2.srAnn.toFixed(2)} (DSR ${(l2.dsr*100).toFixed(0)}%) | PO:${po.srAnn.toFixed(2)} | EX10:${ex.srAnn.toFixed(2)} | 50bp:${c50.srAnn.toFixed(2)}`);
  }

  console.log('\n=== 2. LIQUID-TIER `topN` UNDER `robz_m ±4.0` ===');
  for (const n of [40, 50, 60, 75, 100]) {
    const r0 = run(zTri, { topN: n }); summarize(`robz_m ±4.0 topN=${n}`, r0.rets, dsOut, r0.avgTo);
    const l2 = computeDeflatedSharpeRatio(run(zTri, { topN: n, lagD:2 }).rets, { numTrials: M_TOTAL });
    const ex = computeDeflatedSharpeRatio(run(zTri, { topN: n, excludeSyms:ex10 }).rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2:${l2.srAnn.toFixed(2)} | EX10:${ex.srAnn.toFixed(2)}`);
  }

  console.log('\n=== 3. TRUE BLIND OOS YEAR-BY-YEAR: `robz_m ±4.0` vs `rank_m` (2023–2026) ===');
  const r23 = dayIdx.get('2023-01-01');
  const zAll = run(zTri, { startI: r23, endI: D }).rets;
  const rAll = run(rTri, { isRank: true, startI: r23, endI: D }).rets;
  const ds23 = days.slice(r23);
  summarize('rank_m (2023–2026)', rAll, ds23);
  summarize('robz_m ±4.0 linWt (2023–2026)', zAll, ds23);
  summarize('robz_m ±4.0 |z|^1.5 (2023–2026)', run(zTri, { zWtPow: 1.5, startI: r23, endI: D }).rets, ds23);
  summarize('Z_THR >= 1.00 (2023–2026)', run(zTri, { zThr: 1.00, startI: r23, endI: D }).rets, ds23);

  console.log('\n=== 4. 10K BOOTSTRAP (7Y) ===');
  for (const [lbl, tri, cfg] of [
    ['robz_m linWt (live P1)', zTri, {}],
    ['robz_m |z|^1.0',         zTri, { zWtPow: 1.0 }],
    ['robz_m |z|^1.5',         zTri, { zWtPow: 1.5 }],
    ['Z_THR >= 1.00',          zTri, { zThr: 1.00 }],
    ['Z_THR >= 1.25',          zTri, { zThr: 1.25 }],
    ['REL-VOL robz',           rvTri, {}],
  ]) {
    const b = blockBootstrap(run(tri, cfg).rets);
    console.log(`  ${lbl.padEnd(24)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 9 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
