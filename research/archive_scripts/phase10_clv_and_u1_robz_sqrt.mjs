/**
 * PHASE 10 — `CLV` WICK-ABSORPTION ROBZ, `ROBZ(-FUND)` TIEBREAKER,
 * & CLEAN `7Y` `U1 BAL` (`ENS q15 7T + q10 3T` w/ `MAD RobZ ±4.0 + √|z|`, `M_total = 1,860`)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1860;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const pearson = (x, y) => {
  if (x.length < 20) return NaN; const mx=mean(x), my=mean(y); let n=0,dx=0,dy=0;
  for (let i=0;i<x.length;i++){ const a=x[i]-mx,b=y[i]-my; n+=a*b; dx+=a*a; dy+=b*b; }
  return dx>0&&dy>0 ? n/Math.sqrt(dx*dy) : NaN;
};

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
    const ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D), negFund = new Float64Array(D).fill(NaN);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i]=r[2]; pl[i]=r[3]; pc[i]=r[4]; pqv[i]=r[5];
      if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5];
      if (r[2]>r[3]) clv[i]=(2*r[4]-r[2]-r[3])/(r[2]-r[3]);
      if (i<firstP) firstP=i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    for (let i = 0; i < D; i++) if (Number.isFinite(pc[i]) && pqv[i] >= 3_000_000) negFund[i] = -fund[i];
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, negFund, firstP };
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

  const zCvd = buildRobz('cvd', 4.0);
  const zClv = buildRobz('clv', 4.0);
  const zFund = buildRobz('negFund', 4.0);
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const betaCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { if (rvCache[k][i]>=0) return rvCache[k][i]; const pc=alts[k].pc, rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (pc[u-1]>0&&pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1])); return (rvCache[k][i]=rs.length>=10?Math.max(0.015,std(rs)):0.05); };
  const btcRv20 = (i) => { const rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1])); return rs.length>=10?Math.max(0.01,std(rs)):0.03; };
  const beta30 = (k, i) => { if (betaCache[k][i]>=0) return betaCache[k][i]; const pc=alts[k].pc, xs=[], ys=[]; for (let u=Math.max(1,i-29);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0&&pc[u-1]>0&&pc[u]>0){ xs.push(btc.pc[u]/btc.pc[u-1]-1); ys.push(pc[u]/pc[u-1]-1); } let v=1; if (xs.length>=15){ const mx=mean(xs),my=mean(ys); let c=0,vx=0; for(let u=0;u<xs.length;u++){ c+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; } if(vx>1e-8) v=Math.max(0,Math.min(3,c/vx)); } return (betaCache[k][i]=v); };

  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25*tri[0][k][i] + 0.50*tri[1][k][i] + 0.25*tri[2][k][i]) : null;

  function run({ triA=zCvd, triB=null, wB=0, qFrac=0.15, holdD=7, zWtPow=0.5, lagD=0, useFund=true, oneWayBps=7, excludeSyms=null, betaHedge=true } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;
    const sigFn = (k, i) => {
      const a = evalTri(triA, k, i); if (a == null) return null;
      if (!triB || !wB) return a;
      const b = evalTri(triB, k, i); return b == null ? a : (1 - wB) * a + wB * b;
    };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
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
          if (rk!==null && ((leg.w>0&&rk<0)||(leg.w<0&&rk>0))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw+=dp+df;
        if (i>=s0) pnlBySym.set(leg.sym,(pnlBySym.get(leg.sym)||0)+dp+df);
      }
      const slot=i%holdD, prevSlot=tranches[slot], pool=[];
      for (let k=0;k<alts.length;k++) {
        const s=alts[k]; if (excludeSyms&&excludeSyms.has(s.sym)) continue;
        if (si-s.firstP<14||!(s.pc[si]>0)||s.pqv[si]<3_000_000) continue;
        const p=sigFn(k,si); if (p===null) continue;
        let q7=0; for (let u=si-6;u<=si;u++) if (u>=0) q7+=s.pqv[u]||0;
        pool.push({k,s,q7:q7/7,v:p});
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,75), gS=Math.min(1,0.04/btcRv20(si));
      if (top.length>=20) {
        top.sort((a,b)=>a.v-b.v); const kPick=Math.max(2,Math.floor(top.length*qFrac));
        const isPk=(x)=>{ let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
        let sh, lo;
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
        const rw=(list)=>list.map(x=>(zWtPow===0?1:Math.pow(Math.max(0.1,Math.abs(x.v)),zWtPow))*(1/rv20(x.k,si))*Math.pow(Math.max(1,x.q7/1e6),0.25));
        const lR=rw(lo), sR=rw(sh), lS=lR.reduce((a,b)=>a+b,0), sS=sR.reduce((a,b)=>a+b,0), sl=1/holdD*gS, legs=[];
        lo.forEach((x,idx)=>{ const w=lS>0?0.5*sl*(lR[idx]/lS):0; if(w>0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        sh.forEach((x,idx)=>{ const w=sS>0?-0.5*sl*(sR[idx]/sS):0; if(w<0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        if (betaHedge&&legs.length) {
          const nb=legs.reduce((a,l)=>a+l.w*beta30(l.k,si),0), cap=sl*0.25, hw=Math.max(-cap,Math.min(cap,-nb));
          if (Math.abs(hw)>sl*0.01) { const sc=sl/(sl+Math.abs(hw)); legs.forEach(l=>l.w*=sc); legs.push({k:-1,sym:'BTCUSDT',w:hw*sc,entry:btc.pc[i],openI:i,closed:false}); }
        }
        tranches[slot]=legs;
      } else tranches[slot]=[];
      const curW=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym,(curW.get(l.sym)||0)+l.w);
      let to=0; for (const k of new Set([...prevW.keys(),...curW.keys()])) to+=Math.abs((curW.get(k)||0)-(prevW.get(k)||0));
      prevW.clear(); for (const [k,v] of curW) prevW.set(k,v);
      if (i>=s0) { rets.push(raw-to*(oneWayBps/10_000)); toSum+=to; toDays++; }
    }
    return { rets, avgTo: toDays?toSum/toDays:0, pnlBySym };
  }

  console.log('=== 1. ORTHOGONAL `CLV` WICK-ABSORPTION & `ROBZ(-FUND)` (`7Y`, `M=1,860`) ===');
  const base = run({});
  const ex10 = new Set([...base.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  const rClv = run({ triA: zClv });
  const rFund = run({ triA: zFund });
  summarize('BASE: P1 v6 (robz ±4.0 √|z|)', base.rets, dsOut, base.avgTo);
  summarize('SOLO: CLV wick-absorption RobZ', rClv.rets, dsOut, rClv.avgTo);
  summarize('SOLO: ROBZ(-funding) carry', rFund.rets, dsOut, rFund.avgTo);
  console.log(`  corr(P1v6, CLV) = ${pearson(base.rets, rClv.rets).toFixed(3)} | corr(P1v6, -FUND) = ${pearson(base.rets, rFund.rets).toFixed(3)}`);
  for (const [lbl, cfg] of [
    ['BLEND 85/15 CVD + CLV', { triB: zClv, wB: 0.15 }],
    ['BLEND 75/25 CVD + CLV', { triB: zClv, wB: 0.25 }],
    ['BLEND 90/10 CVD + (-FUND)', { triB: zFund, wB: 0.10 }],
    ['BLEND 80/20 CVD + (-FUND)', { triB: zFund, wB: 0.20 }],
  ]) {
    const r0 = run(cfg); summarize(lbl, r0.rets, dsOut, r0.avgTo);
    const l2 = computeDeflatedSharpeRatio(run({ ...cfg, lagD:2 }).rets, { numTrials: M_TOTAL });
    const po = computeDeflatedSharpeRatio(run({ ...cfg, useFund:false }).rets, { numTrials: M_TOTAL });
    const ex = computeDeflatedSharpeRatio(run({ ...cfg, excludeSyms:ex10 }).rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2:${l2.srAnn.toFixed(2)} | PO:${po.srAnn.toFixed(2)} | EX10:${ex.srAnn.toFixed(2)}`);
  }

  console.log('\n=== 2. CLEAN `U1 BAL` WITH `P1 v6 (robz ±4.0 √|z|)` (`q15 7T` vs `q10 5T/3T` `ENS`) ===');
  const q10_5T = run({ qFrac: 0.10, holdD: 5 });
  const q10_3T = run({ qFrac: 0.10, holdD: 3 });
  const q10_3T_noBH = run({ qFrac: 0.10, holdD: 3, betaHedge: false });
  const q15_noBH = run({ betaHedge: false });
  const ensBH = base.rets.map((x,i)=>0.5*x+0.5*q10_3T.rets[i]);
  const ensNoBH = q15_noBH.rets.map((x,i)=>0.5*x+0.5*q10_3T_noBH.rets[i]);
  const q15L2 = run({ lagD: 2 }).rets;
  const q10L2 = run({ qFrac: 0.10, holdD: 3, lagD: 2 }).rets;
  const ensL2 = q15L2.map((x, i) => 0.5 * x + 0.5 * q10L2[i]);
  summarize('q15 7T √|z| (live P1 v6)', base.rets, dsOut, base.avgTo);
  summarize('q10 5T √|z| (BH)', q10_5T.rets, dsOut, q10_5T.avgTo);
  summarize('q10 3T √|z| (BH)', q10_3T.rets, dsOut, q10_3T.avgTo);
  summarize('ENS 50/50 q15+q10 √|z| (BH)', ensBH, dsOut, 0.5*(base.avgTo+q10_3T.avgTo));
  summarize('ENS 50/50 √|z| (BH) lag+2d [S3]', ensL2, dsOut, 0);

  const majors = ['BTCUSDT','ETHUSDT','SOLUSDT'].map(s => s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT1 = 0;
  for (let rel=0;rel<dsOut.length;rel++) {
    const i=s0+rel; let r=0, tot=0;
    for (const m of majors) {
      if (i<55||!(m.pc[i-1]>0)||!(m.pc[i]>0)) continue;
      let sma=0, ok=0; for (let u=i-50;u<i;u++) if (m.pc[u]>0) { sma+=m.pc[u]; ok++; } if (ok<40) continue; sma/=ok;
      const rs=[]; for (let u=i-20;u<i;u++) if (m.pc[u-1]>0&&m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
      const rv=rs.length>=10?Math.max(0.01,std(rs)*Math.sqrt(365)):0.6;
      const w=m.pc[i-1]>sma?Math.min(1/majors.length,(0.25/rv)/majors.length):0;
      tot+=w; r+=w*((m.pc[i]/m.pc[i-1]-1)-(m.fund[i]||0));
    }
    t1R[rel]=Number.isFinite(r)?r-Math.abs(tot-pT1)*0.0005:0; t1W[rel]=tot; pT1=tot;
  }
  const c3R = new Float64Array(dsOut.length), c3Active = new Uint8Array(dsOut.length); let epRem=0, epSyms=[];
  for (let rel=0;rel<dsOut.length;rel++) {
    const i=s0+rel;
    if (epRem>0) {
      let er=0; for (const s of epSyms) { const p0=s.pc[i-1],p1=s.pc[i]; if (Number.isFinite(p0)&&p0>0&&Number.isFinite(p1)&&p1>0) er+=(1/epSyms.length)*Math.max(-0.99,Math.min(3,(p1/p0-1)-(s.fund[i]||0))); }
      c3R[rel]=0.5*er; c3Active[rel]=1; epRem--; if (epRem===0) c3R[rel]-=0.5*0.0007;
    } else {
      let act=0, flush=0; const cand=[];
      for (const s of alts) if (s.pqv[i-1]>=3e6&&s.pc[i-1]>0&&s.pc[i-2]>0) { act++; const r24=s.pc[i-1]/s.pc[i-2]-1; if (r24<=-0.15) { flush++; cand.push({s,r24}); } }
      if (act>=15&&flush/act>=0.15) { cand.sort((a,b)=>a.r24-b.r24); epSyms=cand.slice(0,Math.min(6,cand.length)).map(x=>x.s); epRem=4; c3R[rel]=-0.5*0.0007; c3Active[rel]=1; }
    }
  }
  const buildU1 = (p1R, c3Cap=0.30, t1Cap=0.25) => {
    const out=[]; let prevP=1, prevC3=0, prevT1=0, prevT1Exp=0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const c3Sc=prevC3>0?prevC3/0.5:0, t1Sc=prevT1>0&&prevT1Exp>0?Math.min(1,prevT1/prevT1Exp):0;
      const portRet=c3Sc*c3R[rel]+t1Sc*t1R[rel]+prevP*p1R[rel];
      const nextC3=c3Active[rel]?c3Cap:0, nextT1=Math.min(t1Cap,t1W[rel]), nextP=Math.max(0,1-nextC3-nextT1);
      out.push(portRet - Math.abs(nextP-prevP)*0.0007 - (nextC3!==prevC3?c3Cap*0.0007:0));
      prevP=nextP; prevC3=nextC3; prevT1=nextT1; prevT1Exp=t1W[rel];
    }
    return out;
  };
  const u1Live = buildU1(base.rets);
  const u1EnsBH = buildU1(ensBH);
  const u1EnsNoBH = buildU1(ensNoBH);
  const u1EnsL2 = buildU1(ensL2);
  summarize('U1 BAL + P1 v6 (live single)', u1Live, dsOut);
  summarize('U1 BAL + ENS √|z| (BH)', u1EnsBH, dsOut);
  summarize('U1 BAL + ENS √|z| (BH) L2 [S3]', u1EnsL2, dsOut);
  summarize('U1 BAL + ENS √|z| (noBH)', u1EnsNoBH, dsOut);

  console.log('\n=== 3. 10K BOOTSTRAP (7Y, block=14d) ===');
  for (const [lbl, arr] of [
    ['P1 v6 (q15 7T √|z| BH)', base.rets],
    ['ENS 50/50 q15+q10 √|z| BH', ensBH],
    ['U1 BAL + P1 v6 (live)', u1Live],
    ['U1 BAL + ENS √|z| (BH)', u1EnsBH],
    ['U1 BAL + ENS √|z| (noBH)', u1EnsNoBH],
  ]) {
    const b = blockBootstrap(arr);
    console.log(`  ${lbl.padEnd(28)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 10 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
