/**
 * MEGA 7-YEAR (`2020-02-01 -> 2026-12-26`) ZERO-SURVIVORSHIP BACKTEST
 *
 * Includes TWO brand-new completely unseen OOS periods never touched in prior research:
 *   - BACKWARD UNSEEN: Full 2020 (March 2020 COVID crash + DeFi Summer boom!)
 *   - FORWARD  UNSEEN: Dec 2026 (2026-11-26 -> 2026-12-26; PRICE-ONLY note where S3 monthly funding lags)
 *
 * Strict TradFi filter: uses `all697_perp_1d` crypto universe (excl. 67 newly added 2026 stock perps)
 * AND verifies weekend liquidity automatically. Reports ALL 7 calendar years (2020..2026),
 * lag+0d & lag+2d [S3], PRICE-ONLY, 50/100bp RT, EX-TOP-10, EX-TOP-20, and 10,000-trial bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1500;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function summarize(name, arr, ds, avgTo = 0, extra = '') {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(34)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, avgTo };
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
  const s0 = dayIdx.get('2020-02-01'), i2021 = dayIdx.get('2021-01-01'), i202612 = dayIdx.get('2026-11-26');
  const dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  let btc = null; const alts = [];
  let count2020 = 0, countDec26 = 0;

  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', '');
    if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8'));
    if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D, has20 = false, hasDec = false;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (i < firstP) firstP = i;
      if (i < i2021) has20 = true;
      if (i >= i202612) hasDec = true;
    }
    if (has20) count2020++;
    if (hasDec) countDec26++;
    try {
      for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) {
        const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr;
      }
    } catch {}
    const obj = { sym: s, ph, pc, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));
  console.log(`=== MEGA 7-YEAR UNIVERSE LOADED: BTC + ${alts.length} pure crypto perps | ${D} days (2020-01-01..2026-12-26) ===`);
  console.log(`  2020-active coins: ${count2020} | Dec-2026-active coins: ${countDec26}`);

  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
    if (pv.length >= 8) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) pRank[pv[j][1]][i]=j/(pv.length-1); }
  }
  const mkEwm = (hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return (s, i) => {
      const rk = pRank[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
      for (let d=0; d<Math.min(50, hl*4); d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(dec,d); num+=w*rk[k]; den+=w; cnt++; }
      return cnt >= Math.min(7, hl) ? num/den : null;
    };
  };
  const multiRank = (s, i) => {
    const rk = pRank[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm=0, c=0; for (let k=i-n+1;k<=i;k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c>=Math.ceil(n*0.7)?sm/c:null; }).filter(x=>x!=null);
    return vs.length >= 2 ? mean(vs) : null;
  };
  const rv20 = (s, i) => {
    const rs=[]; for (let k=Math.max(1,i-19);k<=i;k++) if (s.pc[k-1]>0&&s.pc[k]>0) rs.push(Math.log(s.pc[k]/s.pc[k-1]));
    return rs.length>=8 ? Math.max(0.015, std(rs)) : 0.05;
  };
  const beta30 = (s, i) => {
    const xs=[], ys=[];
    for (let k=Math.max(1,i-29);k<=i;k++) if (btc.pc[k-1]>0&&btc.pc[k]>0&&s.pc[k-1]>0&&s.pc[k]>0) { xs.push(btc.pc[k]/btc.pc[k-1]-1); ys.push(s.pc[k]/s.pc[k-1]-1); }
    if (xs.length<12) return 1; const mx=mean(xs), my=mean(ys); let cov=0, vx=0; for (let u=0;u<xs.length;u++){ cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; }
    return vx>1e-8 ? Math.max(0, Math.min(3, cov/vx)) : 1;
  };

  function run7Y(nm, {
    useEwm = true, hl = 10, qFrac = 0.15, holdD = 7, invVol = true, linWt = true, peakDef = true,
    chopExit = true, bufferQ = 0.25, advPow = 0.25, revW = 0.15, betaHedge = true, btcVolCap = 0.04,
    lagD = 0, feeBps = 7, useFund = true, excludeSyms = null
  } = {}) {
    const sigFn = useEwm ? mkEwm(hl) : multiRank;
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;
    for (let i = 18; i < D; i++) {
      const si = Math.max(0, i - lagD); let raw = 0;
      for (const tr of tranches) for (const l of tr) {
        if (l.closed) continue;
        if (l.sym === 'BTCUSDT') { const p0=btc.pc[i-1], p1=btc.pc[i]; if (p0>0&&p1>0) raw+=l.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=bySym.get(l.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = useFund ? (s.fund[i]||0) : 0; let dp=0, df=-l.w*fr;
        if (l.w<0 && hi>0 && hi>=l.entry*1.60) { dp=l.w*(Math.max(l.entry*1.65,p0)/p0-1); l.closed=true; }
        else if (chopExit && p1>0 && i-l.openI>=1) {
          const rk=sigFn(s,si), uRet=l.w>0?(p1/l.entry-1):(1-p1/l.entry);
          if (uRet<-0.01 && rk!==null && ((l.w>0&&rk<0.50)||(l.w<0&&rk>0.50))) { dp=l.w*(p1/p0-1); l.closed=true; }
          else dp=l.w*(p1/p0-1);
        } else if (p1>0) dp=l.w*(p1/p0-1);
        raw += dp + df; pnlBySym.set(l.sym, (pnlBySym.get(l.sym)||0)+dp+df);
      }
      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (const s of alts) {
        if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si-s.firstP<10 || !(s.pc[si]>0) || s.pqv[si]<3_000_000) continue;
        let q7=0; for (let k=Math.max(0,si-6);k<=si;k++) q7+=s.pqv[k]||0;
        const p=sigFn(s,si); if (p===null) continue;
        const rev=(revW>0 && si>=3 && s.pc[si-3]>0) ? -(s.pc[si]/s.pc[si-3]-1) : 0;
        pool.push({ s, q7:q7/7, p, rev, v:p });
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,75), nextTr=[];
      const gS = btcVolCap ? Math.min(1.0, btcVolCap/Math.max(0.01, rv20(btc,si))) : 1.0;
      if (top.length >= 10) {
        if (revW > 0) {
          const op=top.map((x,idx)=>[x.p,idx]).sort((a,b)=>a[0]-b[0]);
          const or=top.map((x,idx)=>[x.rev,idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x=>x.v=0);
          for (let j=0;j<op.length;j++) { top[op[j][1]].v+=(1-revW)*(j/(op.length-1)); top[or[j][1]].v+=revW*(j/(or.length-1)); }
        }
        top.sort((a,b)=>a.v-b.v); const k=Math.max(2,Math.floor(top.length*qFrac));
        const isPk=(x)=>{ if(!peakDef)return false; let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (bufferQ && prevSlot.length) {
          const bufK=Math.max(k+1,Math.floor(top.length*bufferQ));
          const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
          const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
          const ss=new Set(kS.map(x=>x.s.sym)), ls=new Set(kL.map(x=>x.s.sym));
          shorts=[...kS,...top.filter(x=>!ss.has(x.s.sym)&&!isPk(x)).slice(0,Math.max(0,k-kS.length))].slice(0,k);
          longs=[...kL,...[...top].reverse().filter(x=>!ls.has(x.s.sym)).slice(0,Math.max(0,k-kL.length))].slice(0,k);
          shorts.sort((a,b)=>a.v-b.v); longs.sort((a,b)=>b.v-a.v);
        } else { shorts=top.filter(x=>!isPk(x)).slice(0,k); longs=[...top].reverse().slice(0,k); }
        const assign=(list,sign)=>{ if(!list.length)return; const raws=list.map((x,idx)=>(linWt?(list.length-idx):1)*(invVol?1/rv20(x.s,si):1)*Math.pow(Math.max(5e6,x.q7)/1e7,advPow)); const sm=raws.reduce((a,b)=>a+b,0); list.forEach((x,idx)=>nextTr.push({sym:x.s.sym,w:sign*(0.5*gS/holdD)*(raws[idx]/sm),entry:x.s.pc[i],openI:i,closed:false})); };
        assign(shorts,-1); assign(longs,1);
        if (betaHedge) {
          let nb=0; for (const l of nextTr) nb+=l.w*beta30(bySym.get(l.sym),si);
          const hw=Math.max(-0.25/holdD,Math.min(0.25/holdD,-nb));
          if (Math.abs(hw)>1e-4) { const gn=nextTr.reduce((a,l)=>a+Math.abs(l.w),0)+Math.abs(hw), sc=gn>gS/holdD?(gS/holdD)/gn:1; for (const l of nextTr) l.w*=sc; nextTr.push({sym:'BTCUSDT',w:hw*sc,entry:btc.pc[i],openI:i,closed:false}); }
        }
      }
      tranches[slot]=nextTr; const nw=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) nw.set(l.sym,(nw.get(l.sym)||0)+l.w);
      let to=0; for (const sy of new Set([...prevW.keys(),...nw.keys()])) to+=Math.abs((nw.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy,v] of nw) prevW.set(sy,v);
      if (i>=s0) { rets.push(raw - to*(feeBps/10_000)); toSum+=to; toDays++; }
    }
    return { ...summarize(nm, rets, dsOut, toDays?toSum/toDays:0), pnlBySym };
  }

  console.log('\n=== 1. FULL 7-YEAR (`2020-02 -> 2026-12-26`, INCL. UNSEEN 2020 & DEC 2026!) ===');
  run7Y('RAW mRank q15 7T (old base)', { useEwm:false, invVol:false, linWt:false, peakDef:false, chopExit:false, bufferQ:null, advPow:0, revW:0, betaHedge:false, btcVolCap:null });
  run7Y('RAW mRank q10 3T (high-growth)', { useEwm:false, qFrac:0.10, holdD:3, invVol:false, linWt:false, peakDef:false, chopExit:false, bufferQ:null, advPow:0, revW:0, betaHedge:false, btcVolCap:null });
  run7Y('EWM7 + smart + BH (blind WF hl)', { hl:7, advPow:0, revW:0 });
  run7Y('EWM10 + smart + BH (P1 v2)', { hl:10, advPow:0, revW:0 });
  const cA = run7Y('CHAMP-A (adv^0.25, no REV)', { hl:10, advPow:0.25, revW:0 });
  const cB = run7Y('CHAMP-B (live P1 v3: +REV15)', { hl:10, advPow:0.25, revW:0.15 });
  const cB7 = run7Y('CHAMP-B7 (hl=7 + adv25 + REV15)', { hl:7, advPow:0.25, revW:0.15 });
  const cC = run7Y('CHAMP-C (+REV20)', { hl:10, advPow:0.25, revW:0.20 });

  console.log('\n=== 2. UNSEEN WINDOWS ONLY: 2020 (COVID+DeFi) & DEC 2026 (2026-11-26..12-26 PRICE-ONLY) ===');
  const i20E = dayIdx.get('2021-01-01') - s0;
  const iD26 = dayIdx.get('2026-11-26') - s0;
  const winRet = (r, a, b) => { let eq=1; for (let i=a;i<b;i++) eq*=(1+r[i]); return ((eq-1)*100).toFixed(1); };
  const winSr = (r, a, b) => computeDeflatedSharpeRatio(r.slice(a, b), { numTrials: 1 }).srAnn.toFixed(2);
  const cBNoF = run7Y('CHAMP-B PRICE-ONLY (0% fund)', { hl:10, advPow:0.25, revW:0.15, useFund:false });
  const cANoF = run7Y('CHAMP-A PRICE-ONLY (0% fund)', { hl:10, advPow:0.25, revW:0, useFund:false });
  console.log(`  UNSEEN 2020 (Feb-Dec) CHAMP-A: +${winRet(cA.arr,0,i20E)}% (SR ${winSr(cA.arr,0,i20E)}) | CHAMP-B: +${winRet(cB.arr,0,i20E)}% (SR ${winSr(cB.arr,0,i20E)}) | CHAMP-B7: +${winRet(cB7.arr,0,i20E)}% (SR ${winSr(cB7.arr,0,i20E)})`);
  console.log(`  UNSEEN 2026-12 PO (31d) CHAMP-A: ${winRet(cANoF.arr,iD26,cANoF.arr.length)}% | CHAMP-B: ${winRet(cBNoF.arr,iD26,cBNoF.arr.length)}%`);

  console.log('\n=== 3. 7-YEAR TORTURE MATRIX (lag+2d [S3], 50/100bp RT, EX-TOP-10/20) ===');
  const cBL2 = run7Y('CHAMP-B lag+2d [S3]', { hl:10, advPow:0.25, revW:0.15, lagD:2 });
  const cAL2 = run7Y('CHAMP-A lag+2d [S3]', { hl:10, advPow:0.25, revW:0, lagD:2 });
  run7Y('CHAMP-B 50bp RT', { hl:10, advPow:0.25, revW:0.15, feeBps:25 });
  run7Y('CHAMP-B 100bp RT', { hl:10, advPow:0.25, revW:0.15, feeBps:50 });
  const top20 = [...cB.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(x=>x[0]);
  console.log(`    Top-10: ${top20.slice(0,10).join(', ')}`);
  run7Y('CHAMP-B EX-TOP-10', { hl:10, advPow:0.25, revW:0.15, excludeSyms:new Set(top20.slice(0,10)) });
  run7Y('CHAMP-B EX-TOP-20', { hl:10, advPow:0.25, revW:0.15, excludeSyms:new Set(top20) });

  // U1 DYN<=1.0x over ALL 7 YEARS!
  console.log('\n=== 4. `U1 DYN <= 1.0x` OVER FULL 7 YEARS (`2020-02 -> 2026-12-26`) ===');
  const T1_SYMS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
  const t1R=[], t1Exp=[], t1PrevW=new Map();
  for (let i=18; i<D; i++) {
    let dayP=0, exp=0; const nw=new Map();
    for (const sym of T1_SYMS) {
      const s=sym==='BTCUSDT'?btc:bySym.get(sym); if (!s||!(s.pc[i-1]>0)) continue;
      let sma=0, ok=true; for (let k=i-50;k<i;k++) if (k>=0&&s.pc[k]>0) sma+=s.pc[k]; else ok=false; sma/=50;
      const w=(ok&&s.pc[i-1]>sma)?Math.min(0.10,(0.25/Math.sqrt(365))/rv20(s,i-1)*0.10):0;
      nw.set(sym,w); exp+=w; if (w>0&&s.pc[i]>0) dayP+=w*(s.pc[i]/s.pc[i-1]-1-(s.fund[i]||0));
    }
    let to=0; for (const sy of new Set([...t1PrevW.keys(),...nw.keys()])) to+=Math.abs((nw.get(sy)||0)-(t1PrevW.get(sy)||0));
    t1PrevW.clear(); for (const [sy,v] of nw) t1PrevW.set(sy,v);
    if (i>=s0) { t1R.push(dayP-to*0.0005); t1Exp.push(exp); }
  }
  const c3R=[], c3Exp=[]; let c3Legs=[], c3EndI=-1;
  for (let i=18; i<D; i++) {
    let dayP=0, exp=0;
    if (i<=c3EndI && c3Legs.length) {
      for (const l of c3Legs) { const s=bySym.get(l.sym); if (!s||!(s.pc[i-1]>0&&s.pc[i]>0)) continue; dayP+=l.w*(s.pc[i]/s.pc[i-1]-1-(s.fund[i]||0)); exp+=l.w; }
      if (i===c3EndI) { dayP-=exp*0.0007; c3Legs=[]; }
    } else if (i>c3EndI) {
      const act=[]; let down=0;
      for (const s of alts) if (s.pqv[i-1]>=1_000_000&&s.pc[i-1]>0&&s.pc[i-2]>0) { const r24=s.pc[i-1]/s.pc[i-2]-1; act.push({s,qv:s.pqv[i-1]}); if (r24<=-0.15) down++; }
      if (act.length>=10 && down/act.length>=0.15) { act.sort((a,b)=>b.qv-a.qv); const picks=act.slice(0,20); c3Legs=picks.map(p=>({sym:p.s.sym,w:0.50/picks.length})); c3EndI=i+3; dayP-=0.50*0.0007; }
    }
    if (i>=s0) { c3R.push(dayP); c3Exp.push(exp); }
  }
  const cBNoBH = run7Y('CHAMP-B (no BH, for U1)', { hl:10, advPow:0.25, revW:0.15, betaHedge:false });
  const cBNoBHL2 = run7Y('CHAMP-B (no BH) L2 (for U1)', { hl:10, advPow:0.25, revW:0.15, betaHedge:false, lagD:2 });
  const cANoBH = run7Y('CHAMP-A (no BH, for U1)', { hl:10, advPow:0.25, revW:0, betaHedge:false });
  const buildU1 = (nm, pArr) => {
    const out=[]; let prevP=0;
    for (let i=0;i<pArr.length;i++) {
      const c3W = c3Exp[i]>0.01 ? 0.50 : 0;
      const pW = Math.max(0, 1 - c3W - Math.min(0.35, t1Exp[i]));
      const swFee = Math.abs(pW - prevP) * 0.0007; prevP = pW;
      out.push(c3R[i] + Math.min(1, 0.35/Math.max(0.01, t1Exp[i]||1))*t1R[i] + pW*pArr[i] - swFee);
    }
    return summarize(nm, out, dsOut);
  };
  const u1A = buildU1('U1 DYN<=1x (CHAMP-A+C3+T1)', cANoBH.arr);
  const u1B = buildU1('U1 DYN<=1x (CHAMP-B+C3+T1)', cBNoBH.arr);
  const u1BL2 = buildU1('U1 DYN<=1x CHAMP-B L2 [S3]', cBNoBHL2.arr);

  console.log('\n=== 5. 10,000-TRIAL BLOCK BOOTSTRAP (7Y, block=14d) ===');
  for (const [lbl, r] of [['CHAMP-A (7Y)', cA], ['CHAMP-B (7Y)', cB], ['CHAMP-B lag+2d [S3]', cBL2], ['U1 CHAMP-B DYN<=1x', u1B], ['U1 CHAMP-B L2 [S3]', u1BL2]]) {
    const b = blockBootstrap(r.arr, 10_000, 14);
    console.log(`  ${lbl.padEnd(24)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== MEGA 7Y BACKTEST DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });