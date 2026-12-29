/**
 * PHASE 5C — EXACT 5.12M 1m ABLATION: WHY `EWM10 +24.9% (SL:2)` vs `CHAMP-B -13.0% (SL:6)`!
 * Also tests `LIMIT 30m` passive execution on `EWM10` (`$10k`, `$100k`, `$1M`)!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const S3_FUND = `${BASE}/hires_s3/_funding_monthly`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, MIN_MS = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0;
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5_000_000) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [...juneAdv.slice(0, 10).map(x=>x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter(i=>i<juneAdv.length).map(i=>juneAdv[i][1])];
}

async function loadFunding(syms) {
  const out = new Map();
  for (const sym of syms) {
    const m = new Map();
    for (const mo of ['2026-07','2026-08','2026-09','2026-10','2026-11']) {
      try { for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(S3_FUND, `${sym}-${mo}.json`), 'utf8'))) if (Number.isFinite(ts) && Number.isFinite(rt)) m.set(Math.round(ts/HOUR_MS)*HOUR_MS, rt); } catch {}
    }
    out.set(sym, m);
  }
  return out;
}

function pack(frames) {
  const n = frames.length;
  const ts=new Float64Array(n), o=new Float32Array(n), h=new Float32Array(n), l=new Float32Array(n), c=new Float32Array(n);
  const mkC=new Float32Array(n), mkH=new Float32Array(n), qv=new Float32Array(n), tbq=new Float32Array(n);
  const bid02=new Float32Array(n), ask02=new Float32Array(n), bid1=new Float32Array(n), ask1=new Float32Array(n), bid5=new Float32Array(n), ask5=new Float32Array(n), hasBook=new Uint8Array(n);
  const idx = new Map();
  for (let i=0;i<n;i++) {
    const f=frames[i]; ts[i]=f.ts; o[i]=f.o; h[i]=f.h; l[i]=f.l; c[i]=f.c; mkC[i]=f.markC||f.c; mkH[i]=f.markH||f.h; qv[i]=f.qv||0; tbq[i]=f.tbq||0;
    if (f.hasBook) { hasBook[i]=1; bid02[i]=f.bid02Usd||0; ask02[i]=f.ask02Usd||0; bid1[i]=f.bid1Usd||0; ask1[i]=f.ask1Usd||0; bid5[i]=f.bid5Usd||0; ask5[i]=f.ask5Usd||0; }
    idx.set(f.ts, i);
  }
  const pfQv=new Float64Array(n+1), pfTbq=new Float64Array(n+1);
  for (let i=0;i<n;i++) { pfQv[i+1]=pfQv[i]+qv[i]; pfTbq[i+1]=pfTbq[i]+tbq[i]; }
  return { n, ts, o, h, l, c, mkC, mkH, qv, tbq, pfQv, pfTbq, bid02, ask02, bid1, ask1, bid5, ask5, hasBook, idx };
}

function run(label, data, syms, fundMap, startTs, endTs, {
  initialEquity = 10_000, mode = 'market', invVol = false, linWt = false, advPow = 0, revW = 0, peakDef = false, buf = false
} = {}) {
  let cash = initialEquity; const pos = new Map();
  let totalFees=0, totalSlip=0, totalFund=0, grossUsd=0, stops=0, peakEq=initialEquity, maxDd=0, prevDayEq=initialEquity, mF=0, tF=0;
  const dayRets=[], dailyCvd=new Map(syms.map(s=>[s,[]])), dailyC=new Map(syms.map(s=>[s,[]])), dailyH=new Map(syms.map(s=>[s,[]])), dailyQv=new Map(syms.map(s=>[s,[]]));
  const prevS=new Set(), prevL=new Set(), stopSyms=[];
  const markEq = (t) => { let eq=cash; for (const [s,p] of pos) { const tl=data.get(s), i=tl.idx.get(t); eq+=p.qty*((i!==undefined?tl.mkC[i]:p.entry)-p.entry); } return eq; };
  const exec = (sym, dQ, tExec) => {
    const tl=data.get(sym), i0=tl.idx.get(tExec); if (i0===undefined||Math.abs(dQ)<1e-10) return;
    const side=dQ>0?'BUY':'SELL';
    const apply = (px, bps, feeBps, isM) => {
      const not=Math.abs(dQ)*px, spx=dQ>0?px*(1+bps/10_000):px*(1-bps/10_000);
      cash-=not*(feeBps/10_000); totalFees+=not*(feeBps/10_000); totalSlip+=not*(bps/10_000); grossUsd+=not; if(isM)mF++;else tF++;
      const cur=pos.get(sym)||{qty:0,entry:spx,stop:0}, nq=cur.qty+dQ;
      if (cur.qty!==0&&Math.sign(cur.qty)!==Math.sign(dQ)) cash+=Math.min(Math.abs(cur.qty),Math.abs(dQ))*Math.sign(cur.qty)*(spx-cur.entry);
      if (Math.abs(nq)<1e-10) pos.delete(sym);
      else { const e=(cur.qty===0||Math.sign(cur.qty)!==Math.sign(nq))?spx:(Math.abs(nq)>Math.abs(cur.qty)?(cur.entry*Math.abs(cur.qty)+spx*Math.abs(dQ))/Math.abs(nq):cur.entry); pos.set(sym,{qty:nq,entry:e,stop:nq<0?e*1.60:0}); }
    };
    const mkt = (k) => { const px=tl.o[k]; if(!(px>0))return; const bk=Math.max(0,k-1); const imp=estimateBookImpactBps(Math.abs(dQ)*px,side,{hasBook:Boolean(tl.hasBook[bk]),bid02Usd:tl.bid02[bk],ask02Usd:tl.ask02[bk],bid1Usd:tl.bid1[bk],ask1Usd:tl.ask1[bk],bid5Usd:tl.bid5[bk],ask5Usd:tl.ask5[bk]}); apply(px,imp.totalBps,5,false); };
    if (mode==='limit30') {
      const lim=tl.o[i0], thr=side==='BUY'?lim*0.9998:lim*1.0002;
      for (let k=i0;k<Math.min(tl.n,i0+30);k++) if ((side==='BUY'&&tl.l[k]<=thr)||(side==='SELL'&&tl.h[k]>=thr)) { apply(lim,0,2,true); return; }
      mkt(Math.min(tl.n-1,i0+30));
    } else mkt(i0);
  };
  for (let dayT=Date.UTC(2026,6,1); dayT<=endTs; dayT+=DAY_MS) {
    for (const s of syms) {
      const tl=data.get(s), iA=tl.idx.get(dayT-DAY_MS), iB=tl.idx.get(dayT-MIN_MS);
      if (iA!==undefined&&iB!==undefined&&iB>iA) {
        const qv=tl.pfQv[iB+1]-tl.pfQv[iA], tb=tl.pfTbq[iB+1]-tl.pfTbq[iA];
        let hi=0; for (let k=iA;k<=iB;k++) if (tl.h[k]>hi) hi=tl.h[k];
        dailyCvd.get(s).push(qv>0?(2*tb-qv)/qv:NaN); dailyC.get(s).push(tl.c[iB]); dailyH.get(s).push(hi); dailyQv.get(s).push(qv);
      } else { dailyCvd.get(s).push(NaN); dailyC.get(s).push(NaN); dailyH.get(s).push(0); dailyQv.get(s).push(0); }
    }
    if (dayT<startTs) continue;
    for (let hT=dayT-DAY_MS; hT<dayT; hT+=HOUR_MS) for (const [s,p] of pos) { const rt=fundMap.get(s)?.get(hT); if (rt!==undefined) { const tl=data.get(s), ix=tl.idx.get(hT); const f=-p.qty*(ix!==undefined?tl.mkC[ix]:p.entry)*rt; cash+=f; totalFund+=f; } }
    for (const [s,p] of [...pos.entries()]) {
      if (p.qty>=0||!(p.stop>0)) continue; const tl=data.get(s), iA=tl.idx.get(dayT-DAY_MS), iB=tl.idx.get(dayT-MIN_MS); if (iA===undefined||iB===undefined) continue;
      for (let k=iA;k<=iB;k++) if (tl.mkH[k]>=p.stop) { stops++; stopSyms.push(s.replace('USDT','')); exec(s,-p.qty,tl.ts[Math.min(tl.n-1,k+1)]); break; }
    }
    if (Math.round((dayT-startTs)/DAY_MS)%3===0) {
      const dec10=Math.exp(-Math.LN2/10), pool=[];
      for (const s of syms) {
        const cv=dailyCvd.get(s), cl=dailyC.get(s), hi=dailyH.get(s), qv=dailyQv.get(s), L=cv.length;
        if (L<10||!(cl[L-1]>0)) continue;
        const rs=[]; for (let u=Math.max(1,L-14);u<L;u++) if (cl[u-1]>0&&cl[u]>0) rs.push(Math.log(cl[u]/cl[u-1]));
        const rv=rs.length>=6?Math.max(0.015,std(rs)):0.05;
        const pk21=Math.max(...hi.slice(-21));
        pool.push({s,cv,cNow:cl[L-1],q7:mean(qv.slice(-7)),rv,rev3:L>=4&&cl[L-4]>0?-(cl[L-1]/cl[L-4]-1):0,huggingPeak:pk21>0&&cl[L-1]>=pk21*0.95});
      }
      const L=pool[0].cv.length, ewm=new Map(pool.map(x=>[x.s,{n:0,d:0}]));
      for (let d=0;d<Math.min(28,L);d++) {
        const vs=[]; for (const x of pool) { const v=x.cv[L-1-d]; if (Number.isFinite(v)) vs.push([v,x.s]); }
        if (vs.length<6) continue; vs.sort((a,b)=>a[0]-b[0]); const w=Math.pow(dec10,d);
        for (let j=0;j<vs.length;j++) { const st=ewm.get(vs[j][1]); st.n+=w*(j/(vs.length-1)); st.d+=w; }
      }
      const sc=pool.map(x=>{ const st=ewm.get(x.s); const pr=st.d>0?st.n/st.d:0.5; return {...x,pr,score:pr}; });
      if (revW>0) {
        const op=sc.map((x,i)=>[x.pr,i]).sort((a,b)=>a[0]-b[0]), or=sc.map((x,i)=>[x.rev3,i]).sort((a,b)=>a[0]-b[0]);
        for (let j=0;j<op.length;j++) sc[op[j][1]].score=(1-revW)*(j/(op.length-1));
        for (let j=0;j<or.length;j++) sc[or[j][1]].score+=revW*(j/(or.length-1));
      }
      sc.sort((a,b)=>a.score-b.score);
      const topK=3, sPool=peakDef?sc.filter(x=>!x.huggingPeak):sc;
      let sh, lo;
      if (buf&&(prevS.size||prevL.size)) {
        const kS=sPool.filter((x,i)=>prevS.has(x.s)&&i<5), kL=[...sc].reverse().filter((x,i)=>prevL.has(x.s)&&i<5);
        const ss=new Set(kS.map(x=>x.s)), ls=new Set(kL.map(x=>x.s));
        sh=[...kS,...sPool.filter(x=>!ss.has(x.s)).slice(0,Math.max(0,topK-kS.length))].slice(0,topK);
        lo=[...kL,...[...sc].reverse().filter(x=>!ls.has(x.s)).slice(0,Math.max(0,topK-kL.length))].slice(0,topK);
      } else { sh=sPool.slice(0,topK); lo=[...sc].reverse().slice(0,topK); }
      prevS.clear(); sh.forEach(x=>prevS.add(x.s)); prevL.clear(); lo.forEach(x=>prevL.add(x.s));
      const eq=markEq(dayT-MIN_MS), tgt=new Map();
      const assign=(list,sign)=>{ const raws=list.map((x,i)=>(linWt?(list.length-i):1)*(invVol?1/x.rv:1)*Math.pow(Math.max(5e6,x.q7)/1e7,advPow)); const sm=raws.reduce((a,b)=>a+b,0); list.forEach((x,i)=>tgt.set(x.s,sign*0.5*eq*(raws[i]/sm))); };
      assign(sh,-1); assign(lo,1);
      const ords=[]; for (const s of new Set([...pos.keys(),...tgt.keys()])) { const tl=data.get(s), ix=tl.idx.get(dayT-MIN_MS), px=ix!==undefined?tl.c[ix]:0; if (!(px>0)) continue; const dq=(tgt.get(s)||0)/px-(pos.get(s)?.qty||0); if (Math.abs(dq*px)>=10) ords.push([s,dq,Math.abs((tgt.get(s)||0)/px)<Math.abs(pos.get(s)?.qty||0)]); }
      ords.sort((a,b)=>(b[2]?1:0)-(a[2]?1:0)); for (const [s,dq] of ords) exec(s,dq,dayT+MIN_MS);
    }
    const eod=markEq(dayT); if (eod>peakEq) peakEq=eod; maxDd=Math.max(maxDd,(peakEq-eod)/peakEq*100); dayRets.push(eod/prevDayEq-1); prevDayEq=eod;
  }
  const mu=mean(dayRets), sd=std(dayRets), sr=sd>0?mu/sd*Math.sqrt(365):0;
  console.log(`  ${label.padEnd(32)} | $${prevDayEq.toFixed(0).padStart(9)} (${((prevDayEq/initialEquity-1)*100>=0?'+':'')+((prevDayEq/initialEquity-1)*100).toFixed(1).padStart(6)}%) DD:${maxDd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} slip:${(grossUsd?totalSlip/grossUsd*1e4:0).toFixed(1).padStart(4)}bp fee:${(grossUsd?totalFees/grossUsd*1e4:0).toFixed(1)}bp SL:${stops}[${stopSyms.join(',')}] M/T:${mF}/${tF}`);
}

async function main() {
  const syms = await pickCausalUniverse();
  const data = new Map();
  for (const s of syms) data.set(s, pack(await loadHighFidelitySymbol(s, START_DAY, END_DAY, { includeBook: true })));
  const fundMap = await loadFunding(syms);
  const startTs = Date.UTC(2026,6,15), endTs = Date.UTC(2026,11,25);
  console.log('=== PHASE 5C: ISOLATING EACH COMPONENT ON 5.12M REAL 1m BARS (20 COINS, 164d) ===');
  run('EWM10 base (eqWt, no rev/pk)', data, syms, fundMap, startTs, endTs, {});
  run('EWM10 + peakDef(-5%)', data, syms, fundMap, startTs, endTs, { peakDef: true });
  run('EWM10 + invVol', data, syms, fundMap, startTs, endTs, { invVol: true });
  run('EWM10 + linWt', data, syms, fundMap, startTs, endTs, { linWt: true });
  run('EWM10 + adv^0.25', data, syms, fundMap, startTs, endTs, { advPow: 0.25 });
  run('EWM10 + REV_3D(0.15) (no pk)', data, syms, fundMap, startTs, endTs, { revW: 0.15 });
  run('EWM10 + REV_3D(0.15) + peakDef', data, syms, fundMap, startTs, endTs, { revW: 0.15, peakDef: true });
  run('EWM10 + buf(q25)', data, syms, fundMap, startTs, endTs, { buf: true });
  run('EWM10 + inv+lin+adv25+pk+buf', data, syms, fundMap, startTs, endTs, { invVol:true, linWt:true, advPow:0.25, peakDef:true, buf:true });
  run('FULL CHAMP-B + peakDef (market)', data, syms, fundMap, startTs, endTs, { invVol:true, linWt:true, advPow:0.25, revW:0.15, peakDef:true, buf:true });
  console.log('--- PASSIVE LIMIT 30m ON `EWM10` ($10k / $100k / $1M) ---');
  for (const eq of [10_000, 100_000, 1_000_000]) {
    run(`EWM10+pk+inv+lin+adv MARKET $${eq/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity:eq, invVol:true, linWt:true, advPow:0.25, peakDef:true, buf:true, mode:'market' });
    run(`EWM10+pk+inv+lin+adv LIMIT30 $${eq/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity:eq, invVol:true, linWt:true, advPow:0.25, peakDef:true, buf:true, mode:'limit30' });
  }
}
main().catch((e)=>{console.error(e);process.exit(1);});