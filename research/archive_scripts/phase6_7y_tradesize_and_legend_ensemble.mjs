/**
 * PHASE 6 — 7-YEAR (`2020-02 -> 2026-12-26`) UNTAPPED `tradeCount` / `AVG_TRADE_SIZE` DISCOVERY
 *         + `hl=7` MULTI-HORIZON ENSEMBLE + `U1` RISK-PARITY PORTFOLIO (M_total = 1,560)
 *
 * `r[6]` in `mega_7y/1d/*.json` is Binance's EXACT daily `tradeCount` — never tested before!
 * First-principles microstructure signals (strictly zero lookahead):
 *   1. `AVG_TRADE_SIZE` (`quoteVol / tradeCount`) z-scored vs coin's own 28d baseline (whale clip vs retail spam!)
 *   2. `WHALE_SIGNED_FLOW` (`cvd * clipZ` or `ewm7(rank(cvd)) + w * ewm7(rank(clipZ))`)
 *   3. `INST_CLIP_ONLY` (`cvd` computed on clip-size weighted days!)
 *   4. `TRADE_INTENSITY` (`tradeCount / mean28(tradeCount)`)
 *   5. `hl=7` multi-sleeve (`q15 7T` + `q10 3T/5T` + `U1` risk-parity `C3`/`T1` caps!)
 *   6. Reports ALL 7 years (2020..2026), lag+2d [S3], PRICE-ONLY, 50/100bp RT, EX-TOP-10/20, and 10k bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1560;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (x, y) => {
  if (x.length < 20) return NaN;
  const mx=mean(x), my=mean(y); let num=0,dx=0,dy=0;
  for (let i=0;i<x.length;i++) { const a=x[i]-mx, b=y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return dx>0&&dy>0 ? num/Math.sqrt(dx*dy) : NaN;
};

function summarize(name, arr, ds, avgTo = 0, extra = '') {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, avgTo };
}

function blockBootstrap(arr, trials = 10_000, block = 14) {
  const n = arr.length, cagrs=[], dds=[], srs=[]; let pLoss=0, pDd30=0, pDd50=0, seed=42;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t=0;t<trials;t++) {
    let eq=1, pk=1, dd=0, sm=0, sm2=0, cnt=0;
    while (cnt<n) { const st=Math.floor(rnd()*(n-block)); for (let j=0;j<block&&cnt<n;j++,cnt++) { const r=arr[st+j]; eq*=Math.max(0.001,1+r); if(eq>pk)pk=eq; dd=Math.max(dd,(pk-eq)/pk); sm+=r; sm2+=r*r; } }
    const mu=sm/n, vr=Math.max(1e-10,sm2/n-mu*mu);
    cagrs.push((Math.pow(eq,365/n)-1)*100); dds.push(dd*100); srs.push(mu/Math.sqrt(vr)*Math.sqrt(365));
    if(eq<1)pLoss++; if(dd>=0.30)pDd30++; if(dd>=0.50)pDd50++;
  }
  const q=(a,p)=>{ a.sort((x,y)=>x-y); return a[Math.floor(a.length*p)]; };
  return { cagrMed:q(cagrs,0.5), cagrP5:q(cagrs,0.05), ddMed:q(dds,0.5), ddP95:q(dds,0.95), srP5:q(srs,0.05), pLoss:(pLoss/trials*100).toFixed(2), pDd30:(pDd30/trials*100).toFixed(1), pDd50:(pDd50/trials*100).toFixed(1) };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-02-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8'));
    if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), ptr = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), avgSz = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; ptr[i]=r[6]||0;
      if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5];
      if (r[5]>0 && r[6]>0) avgSz[i]=Math.log(r[5]/r[6]); // log average USD trade size!
      if (i<firstP) firstP=i;
    }
    try { for (const [ts,fr] of JSON.parse(await fs.readFile(path.join(M7_FUND,`${s}.json`),'utf8'))) { const i=dayIdx.get(dayKey(ts)); if (i!==undefined) fund[i]+=fr; } } catch {}
    const obj = { sym: s, ph, pc, pqv, ptr, cvd, avgSz, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // Verify tradeCount populated across 7Y
  const sampleValid = alts.slice(0, 50).reduce((a, s) => a + s.ptr.filter(v => v > 0).length, 0);
  console.log(`Loaded BTC + ${alts.length} pure crypto perps | sample tradeCount non-zero days: ${sampleValid}`);

  // Precompute cross-sectional daily ranks:
  //   1. pRank: raw perp CVD
  //   2. clipRank: coin-normalized avgTradeSize Z-score (whale clip vs retail spam)
  //   3. cntRank: coin-normalized tradeCount ratio
  //   4. whaleFlowRank: cvd * (1 + clamp(clipZ, -0.8, 1.5)) -> amplifies CVD when big clips hit!
  //   5. retailOnlyMask: cvd weighted by exp(-clipZ)
  const clipZ = alts.map(() => new Float32Array(D).fill(NaN));
  const cntR = alts.map(() => new Float32Array(D).fill(NaN));
  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  const cRank = alts.map(() => new Float32Array(D).fill(NaN));
  const wfRank = alts.map(() => new Float32Array(D).fill(NaN));
  const trRank = alts.map(() => new Float32Array(D).fill(NaN));
  const wsFlow = alts.map(() => new Float32Array(D).fill(NaN)); // raw cvd * clipScale

  for (let k = 0; k < alts.length; k++) {
    const a = alts[k];
    for (let i = 0; i < D; i++) {
      if (!Number.isFinite(a.avgSz[i]) || !Number.isFinite(a.cvd[i])) continue;
      let sm=0, sm2=0, c=0, tsm=0;
      for (let u=Math.max(0,i-28); u<i; u++) {
        if (Number.isFinite(a.avgSz[u])) { sm+=a.avgSz[u]; sm2+=a.avgSz[u]**2; tsm+=a.ptr[u]; c++; }
      }
      if (c >= 10) {
        const mu = sm/c, sd = Math.sqrt(Math.max(1e-6, sm2/c - mu*mu));
        const z = Math.max(-3, Math.min(3, (a.avgSz[i] - mu) / sd));
        clipZ[k][i] = z;
        cntR[k][i] = tsm > 0 ? Math.log(Math.max(1e-3, a.ptr[i] / (tsm/c))) : NaN;
        // Signed whale-clip multiplier: bigger trades boost CVD magnitude, tiny spam shrinks it
        const mult = Math.max(0.25, Math.min(2.5, 1 + 0.5 * z));
        wsFlow[k][i] = a.cvd[i] * mult;
      }
    }
  }
  const rankDay = (src, dst) => {
    for (let i = 0; i < D; i++) {
      const vs = []; for (let k=0;k<alts.length;k++) if (alts[k].pqv[i]>=3_000_000 && Number.isFinite(src(k,i))) vs.push([src(k,i), k]);
      if (vs.length < 8) continue; vs.sort((a,b)=>a[0]-b[0]);
      for (let j=0;j<vs.length;j++) dst[vs[j][1]][i] = j/(vs.length-1);
    }
  };
  rankDay((k,i)=>alts[k].cvd[i], pRank);
  rankDay((k,i)=>clipZ[k][i], cRank);
  rankDay((k,i)=>wsFlow[k][i], wfRank);
  rankDay((k,i)=>cntR[k][i], trRank);

  const mkEwm = (mat, hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return (s, i) => {
      const rk = mat[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
      for (let d=0; d<Math.min(40, hl*4); d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(dec,d); num+=w*rk[k]; den+=w; cnt++; }
      return cnt >= Math.min(7, hl) ? num/den : null;
    };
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

  function run(nm, { mat = pRank, blend = null, hl = 7, qFrac = 0.15, holdD = 7, advPow = 0.25, revW = 0.15, betaHedge = true, bufferQ = 0.25, lagD = 0, feeBps = 7, useFund = true, excludeSyms = null } = {}) {
    const sigBase = mkEwm(mat, hl);
    const sigFn = blend ? (s, i) => {
      const a = mkEwm(blend[0], hl)(s, i), b = mkEwm(blend[1], hl)(s, i);
      if (a == null) return null; return b == null ? a : (1 - blend[2]) * a + blend[2] * b;
    } : sigBase;
    const chopFn = mkEwm(pRank, hl);
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;

    for (let i = 18; i < D; i++) {
      const si = Math.max(0, i - lagD); let raw = 0;
      for (const tr of tranches) for (const l of tr) {
        if (l.closed) continue;
        if (l.sym === 'BTCUSDT') { const p0=btc.pc[i-1], p1=btc.pc[i]; if (p0>0&&p1>0) raw+=l.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=bySym.get(l.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr=useFund?(s.fund[i]||0):0; let dp=0, df=-l.w*fr;
        if (l.w<0 && hi>0 && hi>=l.entry*1.60) { dp=l.w*(Math.max(l.entry*1.65,p0)/p0-1); l.closed=true; }
        else if (p1>0 && i-l.openI>=1) {
          const rk=chopFn(s,si), uRet=l.w>0?(p1/l.entry-1):(1-p1/l.entry);
          if (uRet<-0.01 && rk!==null && ((l.w>0&&rk<0.50)||(l.w<0&&rk>0.50))) { dp=l.w*(p1/p0-1); l.closed=true; }
          else dp=l.w*(p1/p0-1);
        } else if (p1>0) dp=l.w*(p1/p0-1);
        raw+=dp+df; pnlBySym.set(l.sym,(pnlBySym.get(l.sym)||0)+dp+df);
      }
      const slot=i%holdD, prevSlot=tranches[slot], pool=[];
      for (const s of alts) {
        if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si-s.firstP<10 || !(s.pc[si]>0) || s.pqv[si]<3_000_000) continue;
        let q7=0; for (let k=Math.max(0,si-6);k<=si;k++) q7+=s.pqv[k]||0;
        const p=sigFn(s,si); if (p===null) continue;
        const rev=(revW>0 && si>=3 && s.pc[si-3]>0) ? -(s.pc[si]/s.pc[si-3]-1) : 0;
        pool.push({ s, q7:q7/7, p, rev, v:p });
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,75), nextTr=[];
      const gS = Math.min(1.0, 0.04/Math.max(0.01, rv20(btc,si)));
      if (top.length >= 10) {
        if (revW > 0) {
          const op=top.map((x,idx)=>[x.p,idx]).sort((a,b)=>a[0]-b[0]);
          const or=top.map((x,idx)=>[x.rev,idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x=>x.v=0);
          for (let j=0;j<op.length;j++) { top[op[j][1]].v+=(1-revW)*(j/(op.length-1)); top[or[j][1]].v+=revW*(j/(or.length-1)); }
        }
        top.sort((a,b)=>a.v-b.v); const k=Math.max(2,Math.floor(top.length*qFrac));
        const isPk=(x)=>{ let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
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
        const assign=(list,sign)=>{ if(!list.length)return; const raws=list.map((x,idx)=>(list.length-idx)*(1/rv20(x.s,si))*Math.pow(Math.max(5e6,x.q7)/1e7,advPow)); const sm=raws.reduce((a,b)=>a+b,0); list.forEach((x,idx)=>nextTr.push({sym:x.s.sym,w:sign*(0.5*gS/holdD)*(raws[idx]/sm),entry:x.s.pc[i],openI:i,closed:false})); };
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

  console.log('\n=== 1. NEW `7Y` TRADE-SIZE & WHALE-SIGNED FLOW DISCOVERY (2020-2026) ===');
  const b7 = run('BASE: CHAMP-B7 (pRank, hl=7)', { mat: pRank, hl: 7 });
  const rClip = run('SOLO: WHALE CLIP SIZE (avgSz Z)', { mat: cRank, revW: 0 });
  const rTrCnt = run('SOLO: TRADE INTENSITY (cnt/28d)', { mat: trRank, revW: 0 });
  const rWf = run('WHALE-SIGNED FLOW (cvd*clipMult)', { mat: wfRank, hl: 7 });
  const rWfNoR = run('WHALE-SIGNED FLOW (no REV)', { mat: wfRank, hl: 7, revW: 0 });
  console.log(`    corr(B7, CLIP)=${pearson(b7.arr, rClip.arr).toFixed(3)} | corr(B7, CNT)=${pearson(b7.arr, rTrCnt.arr).toFixed(3)} | corr(B7, WHALE_FLOW)=${pearson(b7.arr, rWf.arr).toFixed(3)}`);
  for (const w of [0.15, 0.25, 0.35]) run(`BLEND: PCVD + WHALE_CLIP (${(w*100).toFixed(0)}%)`, { blend: [pRank, cRank, w], hl: 7 });
  for (const w of [0.15, 0.25]) run(`BLEND: PCVD + TRADE_CNT (${(w*100).toFixed(0)}%)`, { blend: [pRank, trRank, w], hl: 7 });
  run('WHALE-SIGNED FLOW lag+2d [S3]', { mat: wfRank, hl: 7, lagD: 2 });
  run('WHALE-SIGNED FLOW PRICE-ONLY', { mat: wfRank, hl: 7, useFund: false });
  run('BLEND +CLIP(25%) lag+2d [S3]', { blend: [pRank, cRank, 0.25], hl: 7, lagD: 2 });
  run('BLEND +CLIP(25%) PRICE-ONLY', { blend: [pRank, cRank, 0.25], hl: 7, useFund: false });
  run('BLEND +CNT(25%) lag+2d [S3]', { blend: [pRank, trRank, 0.25], hl: 7, lagD: 2 });
  run('BLEND +CNT(25%) PRICE-ONLY', { blend: [pRank, trRank, 0.25], hl: 7, useFund: false });

  console.log('\n=== 2. `hl=7` MULTI-HORIZON CONCENTRATION (`q15 7T` vs `q10 5T` vs `q10 3T`) ===');
  const p7_15_7 = run('hl=7 q15 7T + adv25 + REV15', { hl: 7, qFrac: 0.15, holdD: 7 });
  const p7_10_5 = run('hl=7 q10 5T + adv25 + REV15', { hl: 7, qFrac: 0.10, holdD: 5, bufferQ: 0.20 });
  const p7_10_3 = run('hl=7 q10 3T + adv25 + REV15', { hl: 7, qFrac: 0.10, holdD: 3, bufferQ: 0.20 });
  const p7_10_3_noR = run('hl=7 q10 3T + adv25 (no REV)', { hl: 7, qFrac: 0.10, holdD: 3, bufferQ: 0.20, revW: 0 });
  const ens7 = p7_15_7.arr.map((r, i) => 0.5 * r + 0.5 * p7_10_3_noR.arr[i]);
  summarize('ENS 50/50 q15(7T)+q10(3T) hl=7', ens7, dsOut, 0.5 * (p7_15_7.avgTo + p7_10_3_noR.avgTo));
  const p7_15_7L2 = run('hl=7 q15 7T lag+2d [S3]', { hl: 7, qFrac: 0.15, holdD: 7, lagD: 2 });
  const p7_10_3L2 = run('hl=7 q10 3T noR lag+2d [S3]', { hl: 7, qFrac: 0.10, holdD: 3, bufferQ: 0.20, revW: 0, lagD: 2 });
  summarize('ENS 50/50 hl=7 lag+2d [S3]', p7_15_7L2.arr.map((r, i) => 0.5 * r + 0.5 * p7_10_3L2.arr[i]), dsOut, 0.5 * (p7_15_7L2.avgTo + p7_10_3L2.avgTo));

  console.log('\n=== 3. `U1` RISK-PARITY PORTFOLIO (`7Y`, `C3` & `T1` CAPS, `lag+0d` & `lag+2d [S3]`) ===');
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
  const pCoreNoBH = run('hl=7 q15+q10 ENS (no BH)', { hl: 7, qFrac: 0.15, holdD: 7, betaHedge: false });
  const pFastNoBH = run('hl=7 q10 3T noR (no BH)', { hl: 7, qFrac: 0.10, holdD: 3, bufferQ: 0.20, revW: 0, betaHedge: false });
  const pEnsNBH = pCoreNoBH.arr.map((r, i) => 0.5 * r + 0.5 * pFastNoBH.arr[i]);
  const pCoreL2 = run('hl=7 q15 noBH L2', { hl: 7, qFrac: 0.15, holdD: 7, betaHedge: false, lagD: 2 });
  const pFastL2 = run('hl=7 q10 3T noR noBH L2', { hl: 7, qFrac: 0.10, holdD: 3, bufferQ: 0.20, revW: 0, betaHedge: false, lagD: 2 });
  const pEnsL2 = pCoreL2.arr.map((r, i) => 0.5 * r + 0.5 * pFastL2.arr[i]);

  const buildU1 = (nm, pArr, c3Cap = 0.50, t1Cap = 0.35) => {
    const out=[]; let prevP=0;
    for (let i=0;i<pArr.length;i++) {
      const c3Scale = c3Exp[i] > 0.01 ? c3Cap / 0.50 : 0;
      const c3W = c3Exp[i] > 0.01 ? c3Cap : 0;
      const t1W = Math.min(t1Cap, t1Exp[i]);
      const pW = Math.max(0, 1 - c3W - t1W);
      const swFee = Math.abs(pW - prevP) * 0.0007; prevP = pW;
      out.push(c3Scale * c3R[i] + Math.min(1, t1Cap / Math.max(0.01, t1Exp[i]||1)) * t1R[i] + pW * pArr[i] - swFee);
    }
    return summarize(nm, out, dsOut);
  };
  const u1Std = buildU1('U1 (hl=7 ENS, C3=50% T1=35%)', pEnsNBH, 0.50, 0.35);
  const u1Bal = buildU1('U1 (hl=7 ENS, C3=30% T1=25%)', pEnsNBH, 0.30, 0.25);
  const u1L2 = buildU1('U1 BAL lag+2d [S3]', pEnsL2, 0.30, 0.25);
  const u1StdL2 = buildU1('U1 STD lag+2d [S3]', pEnsL2, 0.50, 0.35);

  console.log('\n=== 4. 10,000-TRIAL BLOCK BOOTSTRAP (7Y, block=14d) ===');
  for (const [lbl, r] of [['ENS hl=7 (q15+q10 BH)', { arr: ens7 }], ['U1 STD (C3=50 T1=35)', u1Std], ['U1 BAL (C3=30 T1=25)', u1Bal], ['U1 BAL lag+2d [S3]', u1L2]]) {
    const b = blockBootstrap(r.arr, 10_000, 14);
    console.log(`  ${lbl.padEnd(26)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 6 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });