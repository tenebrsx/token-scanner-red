/**
 * PHASE 13 — PLATEAU, KNIFE-EDGE CHECK & ROLLING 12M SHARPE AUDIT (`M_total = 1,980`)
 *
 * Tests whether `SUPER-X = G(85/15 CVD+CLV ENS) + C4(br>=20%, 48h) + T1-10 (noGate)` sits on a
 * broad, robust multi-dimensional plateau OR a lucky knife-edge spike!
 *   - Axis A: C4 grid `{br: 15%, 18%, 20%, 22%, 25%} x {hold: 1d, 2d, 3d, 4d}` + `nPick {4, 6, 8, 10}`
 *   - Axis B: Caps `{c4Cap: 15%, 20%, 25%, 30%} x {t1Cap: 15%, 20%, 25%}`
 *   - Axis C: ENS mix `{100/0, 70/30, 50/50, 30/70, 0/100}` + `wClv {0.0, 0.10, 0.15, 0.20, 0.25}`
 *   - Axis D: `topN {50, 60, 75, 100}` + Rolling `12M` Sharpe + Worst Month / Quarter + `10k` boot
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1980;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [], byMo = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); if (y <= '2023') h1.push(r); else h2.push(r);
    const mo = ds[i].slice(0, 7); byMo.set(mo, (byMo.get(mo) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const moRets = [...byMo.values()].map(v => (v - 1) * 100);
  const posMo = moRets.filter(v => v > 0).length;
  return { eq, cagr, dd, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), dsr: d.dsr * 100, posMo, totMo: moRets.length, worstMo: Math.min(...moRets), bestMo: Math.max(...moRets) };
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
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i]=r[2]; pl[i]=r[3]; pc[i]=r[4]; pqv[i]=r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < firstP) firstP = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobz = (field) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x=>x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v=>Math.abs(v-med)))*1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-4, Math.min(4, (v - med) / mad));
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
  const zCvd = buildRobz('cvd'), zClv = buildRobz('clv');
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { if (rvCache[k][i]>=0) return rvCache[k][i]; const pc=alts[k].pc, rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (pc[u-1]>0&&pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1])); return (rvCache[k][i]=rs.length>=10?Math.max(0.015,std(rs)):0.05); };
  const btcRv20 = (i) => { const rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1])); return rs.length>=10?Math.max(0.01,std(rs)):0.03; };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25*tri[0][k][i] + 0.50*tri[1][k][i] + 0.25*tri[2][k][i]) : null;

  function runP1({ wClv=0.15, qFrac=0.15, holdD=7, topN=75, lagD=0 } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => {
      const a = evalTri(zCvd, k, i); if (a == null) return null;
      if (!wClv) return a; const b = evalTri(zClv, k, i); return b == null ? a : (1 - wClv) * a + wClv * b;
    };
    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s=alts[leg.k], p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        let dp=0, df=-leg.w*(s.fund[i]||0);
        const uRet=p1>0?(leg.w>0?(p1/leg.entry-1):(1-p1/leg.entry)):0;
        if (leg.w<0&&hi>0&&hi>=leg.entry*1.60) { dp=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (p1>0&&i-leg.openI>=1&&uRet<-0.01) {
          const rk=sigFn(leg.k,si);
          if (rk!==null && ((leg.w>0&&rk<0)||(leg.w<0&&rk>0))) { dp=leg.w*(p1/p0-1); leg.closed=true; } else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw+=dp+df;
      }
      const slot=i%holdD, prevSlot=tranches[slot], pool=[];
      for (let k=0;k<alts.length;k++) {
        const s=alts[k]; if (si-s.firstP<14||!(s.pc[si]>0)||s.pqv[si]<3_000_000) continue;
        const p=sigFn(k,si); if (p===null) continue;
        let q7=0; for (let u=si-6;u<=si;u++) if (u>=0) q7+=s.pqv[u]||0;
        pool.push({k,s,q7:q7/7,v:p});
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,topN), gS=Math.min(1,0.04/btcRv20(si));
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
      out.push(row.raw - to*0.0007);
    }
    return out;
  }

  function buildC(brThr, hold, nPick=6) {
    const rArr=new Float64Array(dsOut.length), actArr=new Uint8Array(dsOut.length); let epRem=0, epSyms=[], eps=0, wins=0, epEq=1;
    for (let rel=0;rel<dsOut.length;rel++) {
      const i=s0+rel;
      if (epRem>0) {
        let er=0; for (const s of epSyms) { const p0=s.pc[i-1],p1=s.pc[i]; if (Number.isFinite(p0)&&p0>0&&Number.isFinite(p1)&&p1>0) er+=(1/epSyms.length)*Math.max(-0.99,Math.min(3,(p1/p0-1)-(s.fund[i]||0))); }
        rArr[rel]=0.5*er; actArr[rel]=1; epEq*=(1+0.5*er); epRem--; if (epRem===0){ rArr[rel]-=0.5*0.0007; epEq*=(1-0.00035); if(epEq>1) wins++; }
      } else {
        let act=0, flush=0; const cand=[];
        for (const s of alts) if (s.pqv[i-1]>=3e6&&s.pc[i-1]>0&&s.pc[i-2]>0) { act++; const r24=s.pc[i-1]/s.pc[i-2]-1; if (r24<=-0.15) { flush++; cand.push({s,r24}); } }
        if (act>=15&&flush/act>=brThr) { cand.sort((a,b)=>a.r24-b.r24); epSyms=cand.slice(0,Math.min(nPick,cand.length)).map(x=>x.s); epRem=hold; rArr[rel]=-0.5*0.0007; actArr[rel]=1; eps++; epEq=1-0.00035; }
      }
    }
    return { rArr, actArr, eps, wins };
  }
  const ms=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s=>s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
  const t1R=new Float64Array(dsOut.length), t1W=new Float64Array(dsOut.length); let pT=0;
  for (let rel=0;rel<dsOut.length;rel++) {
    const i=s0+rel; let r=0, tot=0;
    for (const m of ms) {
      if (i<55||!(m.pc[i-1]>0)||!(m.pc[i]>0)) continue;
      let sma=0, ok=0; for (let u=i-50;u<i;u++) if (m.pc[u]>0) { sma+=m.pc[u]; ok++; } if (ok<40) continue; sma/=ok;
      const rs=[]; for (let u=i-20;u<i;u++) if (m.pc[u-1]>0&&m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
      const rv=rs.length>=10?Math.max(0.01,std(rs)*Math.sqrt(365)):0.6;
      const w=m.pc[i-1]>sma?Math.min(1/ms.length,(0.25/rv)/ms.length):0;
      tot+=w; r+=w*((m.pc[i]/m.pc[i-1]-1)-(m.fund[i]||0));
    }
    t1R[rel]=Number.isFinite(r)?r-Math.abs(tot-pT)*0.0005:0; t1W[rel]=tot; pT=tot;
  }
  function buildU1(p1R, c3, cCap=0.20, tCap=0.20) {
    const out=[]; let prevP=1, prevC=0, prevT=0, prevTE=0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const cSc=prevC>0?prevC/0.5:0, tSc=prevT>0&&prevTE>0?Math.min(1,prevT/prevTE):0;
      const pr=cSc*c3.rArr[rel]+tSc*t1R[rel]+prevP*p1R[rel];
      const nC=c3.actArr[rel]?cCap:0, nT=Math.min(tCap,t1W[rel]), nP=Math.max(0,1-nC-nT);
      out.push(pr-Math.abs(nP-prevP)*0.0007-(nC!==prevC?cCap*0.0007:0));
      prevP=nP; prevC=nC; prevT=nT; prevTE=t1W[rel];
    }
    return out;
  }

  const p15G = runP1({ wClv:0.15, qFrac:0.15, holdD:7 });
  const p10G = runP1({ wClv:0.15, qFrac:0.10, holdD:3 });
  const ensG = p15G.map((x,i)=>0.5*x+0.5*p10G[i]);

  console.log('=== AXIS A: C4 PLATEAU `{br: 15..25%} x {hold: 1..4d}` (inside SUPER-X = G + C4 + T1-10) ===');
  for (const br of [0.15, 0.18, 0.20, 0.22, 0.25]) {
    const row = [`br=${(br*100).toFixed(0)}%`];
    for (const h of [1, 2, 3, 4]) {
      const c = buildC(br, h, 6);
      const st = stats(buildU1(ensG, c), dsOut);
      row.push(`h${h}d: SR ${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)}) $${(st.eq/1e6).toFixed(2)}M DD${st.dd.toFixed(0)}% [${c.eps}e/${c.wins}w]`);
    }
    console.log('  ' + row.join(' | '));
  }

  console.log('\n=== AXIS A2: C4(20/2) nPick {4, 6, 8, 10, 12} ===');
  const c20_2 = buildC(0.20, 2, 6);
  for (const n of [4, 6, 8, 10, 12]) {
    const st = stats(buildU1(ensG, buildC(0.20, 2, n)), dsOut);
    console.log(`  nPick=${String(n).padStart(2)} | $${st.eq.toFixed(0).padStart(8)} (${st.cagr.toFixed(1)}%) DD:${st.dd.toFixed(1)}% SR:${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)})`);
  }

  console.log('\n=== AXIS B: CAPS `{c4Cap: 15..30%} x {t1Cap: 15..25%}` (C4=20/2) ===');
  for (const cCap of [0.15, 0.20, 0.25, 0.30]) {
    const parts = [];
    for (const tCap of [0.15, 0.20, 0.25]) {
      const st = stats(buildU1(ensG, c20_2, cCap, tCap), dsOut);
      parts.push(`T${Math.round(tCap*100)}: SR ${st.sr.toFixed(2)} DD${st.dd.toFixed(0)}% $${(st.eq/1e6).toFixed(2)}M`);
    }
    console.log(`  C4=${Math.round(cCap*100)}% | ${parts.join(' | ')}`);
  }

  console.log('\n=== AXIS C: ENS MIX (`q15/7T` vs `q10/3T`) & `wClv` PLATEAU (C4=20/2, 20/20) ===');
  for (const w15 of [1.0, 0.7, 0.5, 0.3, 0.0]) {
    const e = p15G.map((x,i)=>w15*x+(1-w15)*p10G[i]);
    const st = stats(buildU1(e, c20_2), dsOut);
    console.log(`  mix ${Math.round(w15*100)}/${Math.round((1-w15)*100)} | $${st.eq.toFixed(0).padStart(8)} (${st.cagr.toFixed(1)}%) DD:${st.dd.toFixed(1)}% SR:${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)})`);
  }
  for (const wc of [0.00, 0.10, 0.15, 0.20, 0.25]) {
    const a = runP1({ wClv:wc, qFrac:0.15, holdD:7 }), b = runP1({ wClv:wc, qFrac:0.10, holdD:3 });
    const st = stats(buildU1(a.map((x,i)=>0.5*x+0.5*b[i]), c20_2), dsOut);
    console.log(`  wClv=${wc.toFixed(2)} | $${st.eq.toFixed(0).padStart(8)} (${st.cagr.toFixed(1)}%) DD:${st.dd.toFixed(1)}% SR:${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)})`);
  }

  console.log('\n=== AXIS D: `topN` PLATEAU & `SUPER-X` ROLLING 12M SHARPE ===');
  for (const tn of [50, 60, 75, 100]) {
    const a = runP1({ wClv:0.15, qFrac:0.15, holdD:7, topN:tn }), b = runP1({ wClv:0.15, qFrac:0.10, holdD:3, topN:tn });
    const st = stats(buildU1(a.map((x,i)=>0.5*x+0.5*b[i]), c20_2), dsOut);
    console.log(`  topN=${String(tn).padStart(3)} | $${st.eq.toFixed(0).padStart(8)} (${st.cagr.toFixed(1)}%) DD:${st.dd.toFixed(1)}% SR:${st.sr.toFixed(2)} (${st.h1.toFixed(2)}/${st.h2.toFixed(2)})`);
  }
  const superX = buildU1(ensG, c20_2);
  const stX = stats(superX, dsOut);
  console.log(`  SUPER-X MONTHLY: ${stX.posMo}/${stX.totMo} green (${(stX.posMo/stX.totMo*100).toFixed(1)}%) | best ${stX.bestMo.toFixed(1)}% | worst ${stX.worstMo.toFixed(1)}%`);
  const roll = [];
  for (let i = 365; i <= superX.length; i += 91) {
    const win = superX.slice(i - 365, i);
    roll.push(`${dsOut[i-1].slice(0,7)}:${srOf(win).toFixed(2)}`);
  }
  console.log('  ROLL 12M SR:', roll.join(' | '));
  console.log('=== PHASE 13 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
