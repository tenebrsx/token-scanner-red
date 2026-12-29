/**
 * PHASE 12B — PARANOID TORTURE TEST OF TOP PHASE-12 PUZZLE COMBOS (`7Y`, `M_total = 1,940`)
 *
 * Tests the logical combined puzzle pieces (`T1-10` [actual live T1!], `± BTC>SMA50`, `C3 15/4 vs 20/2`,
 * `CVD` vs `CLV15` vs `CLV15+ABSP15`, `VolCap 30%`, `15/15` vs `20/20` caps) across:
 *   - 7Y `14 bp` RT + H1 (`20-23`) / H2 (`24-26`)
 *   - `lag+2d [S3]` + `PRICE-ONLY` + `50 bp` RT + `EX-TOP-10`
 *   - `10,000`-trial circular block bootstrap (`block=14d`)
 *   - Exact `C3` episode counts (guarding against tiny-sample luck!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1940;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };

function summarize(name, arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map(), h1 = [], h2 = [];
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + r));
    if (y <= '2023') h1.push(r); else h2.push(r);
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = ['2020','2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)}(${srOf(h1).toFixed(2)}/${srOf(h2).toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn };
}

function blockBootstrap(arr, trials = 10_000, block = 14) {
  const n = arr.length, cagrs = [], dds = [], srs = []; let pLoss = 0, pDd30 = 0, pDd50 = 0, seed = 42;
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
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), ret1 = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i]=r[2]; pl[i]=r[3]; pc[i]=r[4]; pqv[i]=r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < firstP) firstP = i;
    }
    for (let i = 1; i < D; i++) if (pc[i-1] > 0 && pc[i] > 0) ret1[i] = Math.log(pc[i] / pc[i-1]);
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, ret1, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobzMat = (field) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x=>x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v=>Math.abs(v-med)))*1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-4, Math.min(4, (v - med) / mad));
      }
    }
    return zMat;
  };
  const ewmTri = (zMat) => {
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
  const mCvd = buildRobzMat('cvd'), mClv = buildRobzMat('clv'), mRet = buildRobzMat('ret1');
  const mAbsp = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const xs=[], ys=[], ks=[]; for (let k=0;k<alts.length;k++) if (Number.isFinite(mCvd[k][i])&&Number.isFinite(mRet[k][i])) { xs.push(mRet[k][i]); ys.push(mCvd[k][i]); ks.push(k); }
    if (xs.length >= 10) {
      const mx=mean(xs), my=mean(ys); let c=0,v=0; for (let u=0;u<xs.length;u++){ c+=(xs[u]-mx)*(ys[u]-my); v+=(xs[u]-mx)**2; }
      const b = v>1e-6?c/v:0; for (let u=0;u<ks.length;u++) mAbsp[ks[u]][i]=Math.max(-4,Math.min(4,ys[u]-b*xs[u]));
    }
  }
  const zCvd = ewmTri(mCvd), zClv = ewmTri(mClv), zAbsp = ewmTri(mAbsp);
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { if (rvCache[k][i]>=0) return rvCache[k][i]; const pc=alts[k].pc, rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (pc[u-1]>0&&pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1])); return (rvCache[k][i]=rs.length>=10?Math.max(0.015,std(rs)):0.05); };
  const btcRv20 = (i) => { const rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1])); return rs.length>=10?Math.max(0.01,std(rs)):0.03; };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25*tri[0][k][i] + 0.50*tri[1][k][i] + 0.25*tri[2][k][i]) : null;

  function run({ blend, qFrac=0.15, holdD=7, lagD=0, useFund=true, oneWayBps=7, excludeSyms=null } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rows = [], pnlBySym = new Map();
    const sigFn = (k, i) => { let s=0,ws=0; for (const [t,w] of blend) { const v=evalTri(t,k,i); if (v!=null){ s+=w*v; ws+=w; } } return ws>0?s/ws:null; };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s=alts[leg.k], p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr=useFund?(s.fund[i]||0):0; let dp=0, df=-leg.w*fr;
        const uRet=p1>0?(leg.w>0?(p1/leg.entry-1):(1-p1/leg.entry)):0;
        if (leg.w<0&&hi>0&&hi>=leg.entry*1.60) { dp=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (p1>0&&i-leg.openI>=1&&uRet<-0.01) {
          const rk=sigFn(leg.k,si);
          if (rk!==null && ((leg.w>0&&rk<0)||(leg.w<0&&rk>0))) { dp=leg.w*(p1/p0-1); leg.closed=true; } else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw+=dp+df; if (i>=s0) pnlBySym.set(leg.sym,(pnlBySym.get(leg.sym)||0)+dp+df);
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
          const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0).map(l=>l.sym));
          const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0).map(l=>l.sym));
          const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
          const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
          const sSet=new Set(kS.map(x=>x.s.sym)), lSet=new Set(kL.map(x=>x.s.sym));
          sh=[...kS]; for (const x of top){ if (sh.length>=kPick) break; if (!sSet.has(x.s.sym)&&!isPk(x)){ sh.push(x); sSet.add(x.s.sym); } }
          lo=[...kL]; for (const x of [...top].reverse()){ if (lo.length>=kPick) break; if (!lSet.has(x.s.sym)&&!sSet.has(x.s.sym)){ lo.push(x); lSet.add(x.s.sym); } }
          sh=sh.slice(0,kPick); lo=lo.slice(0,kPick);
        } else { sh=top.filter(x=>!isPk(x)).slice(0,kPick); lo=top.slice(-kPick).reverse(); }
        const rw=(list)=>list.map(x=>Math.pow(Math.max(0.1,Math.abs(x.v)),0.5)*(1/rv20(x.k,si))*Math.pow(Math.max(1,x.q7/1e6),0.25));
        const lR=rw(lo), sR=rw(sh), lS=lR.reduce((a,b)=>a+b,0), sS=sR.reduce((a,b)=>a+b,0), sl=1/holdD*gS, legs=[];
        lo.forEach((x,idx)=>{ const w=lS>0?0.5*sl*(lR[idx]/lS):0; if(w>0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        sh.forEach((x,idx)=>{ const w=sS>0?-0.5*sl*(sR[idx]/sS):0; if(w<0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        tranches[slot]=legs;
      } else tranches[slot]=[];
      const curW=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym,(curW.get(l.sym)||0)+l.w);
      if (i>=s0) rows.push({ raw, curW });
    }
    const out=[], prevW=new Map();
    for (const row of rows) {
      let to=0; for (const k of new Set([...prevW.keys(),...row.curW.keys()])) to+=Math.abs((row.curW.get(k)||0)-(prevW.get(k)||0));
      prevW.clear(); for (const [k,v] of row.curW) prevW.set(k,v);
      out.push(row.raw - to*(oneWayBps/10_000));
    }
    return { rets: out, pnlBySym };
  }

  const buildC3 = (brThr=0.15, hold=4) => {
    const rArr=new Float64Array(dsOut.length), actArr=new Uint8Array(dsOut.length); let epRem=0, epSyms=[], eps=0, wins=0, epEq=1;
    for (let rel=0;rel<dsOut.length;rel++) {
      const i=s0+rel;
      if (epRem>0) {
        let er=0; for (const s of epSyms) { const p0=s.pc[i-1],p1=s.pc[i]; if (Number.isFinite(p0)&&p0>0&&Number.isFinite(p1)&&p1>0) er+=(1/epSyms.length)*Math.max(-0.99,Math.min(3,(p1/p0-1)-(s.fund[i]||0))); }
        rArr[rel]=0.5*er; actArr[rel]=1; epEq*=(1+0.5*er); epRem--; if (epRem===0) { rArr[rel]-=0.5*0.0007; epEq*=(1-0.00035); if (epEq>1) wins++; }
      } else {
        let act=0, flush=0; const cand=[];
        for (const s of alts) if (s.pqv[i-1]>=3e6&&s.pc[i-1]>0&&s.pc[i-2]>0) { act++; const r24=s.pc[i-1]/s.pc[i-2]-1; if (r24<=-0.15) { flush++; cand.push({s,r24}); } }
        if (act>=15&&flush/act>=brThr) { cand.sort((a,b)=>a.r24-b.r24); epSyms=cand.slice(0,Math.min(6,cand.length)).map(x=>x.s); epRem=hold; rArr[rel]=-0.5*0.0007; actArr[rel]=1; eps++; epEq=1-0.00035; }
      }
    }
    return { rArr, actArr, eps, wins };
  };
  const buildT1 = (syms, btcGate=false) => {
    const ms=syms.map(s=>s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
    const rArr=new Float64Array(dsOut.length), wArr=new Float64Array(dsOut.length); let pT=0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const i=s0+rel; let r=0, tot=0, btcOk=true;
      if (btcGate&&i>=55) { let bs=0,bo=0; for (let u=i-50;u<i;u++) if (btc.pc[u]>0){ bs+=btc.pc[u]; bo++; } if (bo>=40) btcOk=btc.pc[i-1]>bs/bo; }
      for (const m of ms) {
        if (i<55||!(m.pc[i-1]>0)||!(m.pc[i]>0)) continue;
        let sma=0, ok=0; for (let u=i-50;u<i;u++) if (m.pc[u]>0) { sma+=m.pc[u]; ok++; } if (ok<40) continue; sma/=ok;
        const rs=[]; for (let u=i-20;u<i;u++) if (m.pc[u-1]>0&&m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
        const rv=rs.length>=10?Math.max(0.01,std(rs)*Math.sqrt(365)):0.6;
        const w=(btcOk&&m.pc[i-1]>sma)?Math.min(1/ms.length,(0.25/rv)/ms.length):0;
        tot+=w; r+=w*((m.pc[i]/m.pc[i-1]-1)-(m.fund[i]||0));
      }
      rArr[rel]=Number.isFinite(r)?r-Math.abs(tot-pT)*0.0005:0; wArr[rel]=tot; pT=tot;
    }
    return { rArr, wArr };
  };
  const buildU1 = (p1R, c3, t1, c3Cap=0.20, t1Cap=0.20, vt=0) => {
    const out=[]; let prevP=1, prevC3=0, prevT1=0, prevT1Exp=0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const c3Sc=prevC3>0?prevC3/0.5:0, t1Sc=prevT1>0&&prevT1Exp>0?Math.min(1,prevT1/prevT1Exp):0;
      const portRet=c3Sc*c3.rArr[rel]+t1Sc*t1.rArr[rel]+prevP*p1R[rel];
      const nextC3=c3.actArr[rel]?c3Cap:0, nextT1=Math.min(t1Cap,t1.wArr[rel]), nextP=Math.max(0,1-nextC3-nextT1);
      out.push(portRet - Math.abs(nextP-prevP)*0.0007 - (nextC3!==prevC3?c3Cap*0.0007:0));
      prevP=nextP; prevC3=nextC3; prevT1=nextT1; prevT1Exp=t1.wArr[rel];
    }
    if (!vt) return out;
    return out.map((r, i) => {
      const win = out.slice(Math.max(0, i-30), i);
      const rv = win.length >= 15 ? Math.max(0.05, std(win)*Math.sqrt(365)) : vt;
      return r * Math.min(1.0, vt / rv);
    });
  };
  const blendEns = (bl, opts={}) => {
    const a = run({ blend: bl, qFrac: 0.15, holdD: 7, ...opts });
    const b = run({ blend: bl, qFrac: 0.10, holdD: 3, ...opts });
    return { rets: a.rets.map((x,i)=>0.5*x+0.5*b.rets[i]), pnlBySym: a.pnlBySym };
  };

  const c3_15_4 = buildC3(0.15, 4), c3_20_2 = buildC3(0.20, 2);
  console.log(`=== C3 EPISODE COUNTS ===\n  br15/4d: ${c3_15_4.eps} eps (${c3_15_4.wins}W) | br20/2d: ${c3_20_2.eps} eps (${c3_20_2.wins}W)`);
  const t1_3 = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT'], false);
  const t1_10 = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'], false);
  const t1_10g = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'], true);
  console.log('=== T1 STANDALONE ===');
  summarize('T1-3 (BTC/ETH/SOL)', [...t1_3.rArr], dsOut);
  summarize('T1-10 (LIVE Liquid-10 SMA50)', [...t1_10.rArr], dsOut);
  summarize('T1-10 + BTC>SMA50 gate', [...t1_10g.rArr], dsOut);

  const blD = [[zCvd, 1]];
  const blG = [[zCvd, 0.85], [zClv, 0.15]];
  const blH = [[zCvd, 0.70], [zClv, 0.15], [zAbsp, 0.15]];

  const ensD = blendEns(blD), ensG = blendEns(blG), ensH = blendEns(blH);
  const ex10 = new Set([...ensD.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));

  console.log('\n=== FULL COMBINED PUZZLE (`7Y` BASE) ===');
  const combos = [
    ['LIVE SUPER-D (C3 15/4, T1-3)', buildU1(ensD.rets, c3_15_4, t1_3, 0.20, 0.20), blD, c3_15_4, t1_3, 0],
    ['LIVE SUPER-G (C3 15/4, T1-3)', buildU1(ensG.rets, c3_15_4, t1_3, 0.20, 0.20), blG, c3_15_4, t1_3, 0],
    ['G + LIVE T1-10 (no gate)', buildU1(ensG.rets, c3_15_4, t1_10, 0.20, 0.20), blG, c3_15_4, t1_10, 0],
    ['G + T1-10(BTC>50)', buildU1(ensG.rets, c3_15_4, t1_10g, 0.20, 0.20), blG, c3_15_4, t1_10g, 0],
    ['H(+ABSP15) + T1-10(BTC>50)', buildU1(ensH.rets, c3_15_4, t1_10g, 0.20, 0.20), blH, c3_15_4, t1_10g, 0],
    ['G + C3(20/2) + T1-10(BTC>50)', buildU1(ensG.rets, c3_20_2, t1_10g, 0.20, 0.20), blG, c3_20_2, t1_10g, 0],
    ['H + C3(20/2) + T1-10(BTC>50)', buildU1(ensH.rets, c3_20_2, t1_10g, 0.20, 0.20), blH, c3_20_2, t1_10g, 0],
    ['H + C3(20/2) + T1-10g + VC30%', buildU1(ensH.rets, c3_20_2, t1_10g, 0.20, 0.20, 0.30), blH, c3_20_2, t1_10g, 0.30],
    ['G + C3(20/2) + T1-10(noGate)', buildU1(ensG.rets, c3_20_2, t1_10, 0.20, 0.20), blG, c3_20_2, t1_10, 0],
    ['D + C3(20/2) + T1-10(noGate)', buildU1(ensD.rets, c3_20_2, t1_10, 0.20, 0.20), blD, c3_20_2, t1_10, 0],
    ['H + C3(15/4) + T1-10(noGate)', buildU1(ensH.rets, c3_15_4, t1_10, 0.20, 0.20), blH, c3_15_4, t1_10, 0],
    ['H + C3(15/4) + T1-10g + VC25%', buildU1(ensH.rets, c3_15_4, t1_10g, 0.20, 0.20, 0.25), blH, c3_15_4, t1_10g, 0.25],
  ];
  for (const [nm, arr] of combos) summarize(nm, arr, dsOut);

  console.log('\n=== STRESS (`L2 [S3]` / `PRICE-ONLY` / `50bp RT` / `EX-TOP-10`) & 10K BOOTSTRAP ===');
  for (const [nm, arr, bl, c3, t1, vt] of [combos[0], combos[1], combos[2], combos[3], combos[4], combos[5], combos[6], combos[8]]) {
    const l2 = srOf(buildU1(blendEns(bl, { lagD: 2 }).rets, c3, t1, 0.20, 0.20, vt));
    const po = srOf(buildU1(blendEns(bl, { useFund: false }).rets, c3, t1, 0.20, 0.20, vt));
    const f50 = srOf(buildU1(blendEns(bl, { oneWayBps: 25 }).rets, c3, t1, 0.20, 0.20, vt));
    const ex = srOf(buildU1(blendEns(bl, { excludeSyms: ex10 }).rets, c3, t1, 0.20, 0.20, vt));
    const b = blockBootstrap(arr);
    console.log(`  ${nm.padEnd(30)} | L2:${l2.toFixed(2)} PO:${po.toFixed(2)} 50bp:${f50.toFixed(2)} EX10:${ex.toFixed(2)} | Boot CAGR:${b.cagrMed.toFixed(1)}% [P5:${b.cagrP5.toFixed(1)}%] DD:${b.ddMed.toFixed(1)}% [P95:${b.ddP95.toFixed(1)}%] SR_P5:${b.srP5.toFixed(2)} P(30):${b.pDd30}% P(50):${b.pDd50}%`);
  }
  console.log('=== PHASE 12B DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
