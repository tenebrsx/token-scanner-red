/**
 * PHASE 5A — TRUE BLIND ROLLING WALK-FORWARD + UNEXPLORED STRUCTURAL ALPHAS (6Y, 694 PERPS, M=1,440)
 *
 * Tests genuinely non-overlapping structural hypotheses:
 *   1. TRUE BLIND ROLLING WALK-FORWARD (2Y train -> 1Y blind OOS, 2023-2026) on CHAMP grid
 *      (proves whether EWM10 + adv^0.25 + REV_3D(0.15) is genuine or hindsight!)
 *   2. NEW STRUCTURAL ALPHA A: Post-Listing Decay Short (Day 3..Day 30/60 fresh Binance perp listings,
 *      hedged with BTC / equal-wt liquid alt basket, SL+60%, exact funding, 2021-2026!)
 *   3. NEW STRUCTURAL ALPHA B: Cross-Sectional Perp-Spot Basis / Premium Index Mean-Reversion (`t85_prem_1d`, 85 coins!)
 *   4. Stop-Loss Robustness Audit on `CHAMP-B` (`SL = 40%, 60%, 80%, 100%, NONE`)
 *   5. Correlation check of Post-Listing Short & Basis MR vs `CHAMP-B` + `U1` blend test!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const PREM_DIR = `${BASE}/frontier_data/t85_prem_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1440;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (x, y) => {
  if (x.length < 20) return NaN;
  const mx = mean(x), my = mean(y); let num=0, dx=0, dy=0;
  for (let i=0;i<x.length;i++) { const a=x[i]-mx, b=y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return dx>0&&dy>0 ? num/Math.sqrt(dx*dy) : NaN;
};

function summarize(name, arr, ds, iPreEnd = null, extra = '') {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const preSR = iPreEnd != null ? computeDeflatedSharpeRatio(arr.slice(0, iPreEnd), { numTrials: 1 }).srAnn : NaN;
  const oosSR = iPreEnd != null ? computeDeflatedSharpeRatio(arr.slice(iPreEnd), { numTrials: 1 }).srAnn : NaN;
  const split = iPreEnd != null ? ` (${preSR.toFixed(2)}/${oosSR.toFixed(2)})` : '';
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)}${split} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr };
}

async function main() {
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

  // Load premium index (`t85_prem_1d`)
  const premBySym = new Map();
  for (const f of (await fs.readdir(PREM_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json','');
    const arr = new Float64Array(D).fill(NaN);
    for (const [ts, v] of JSON.parse(await fs.readFile(path.join(PREM_DIR, f), 'utf8'))) {
      const i = dayIdx.get(dayKey(ts)); if (i !== undefined) arr[i] = Number(v);
    }
    premBySym.set(s, arr);
  }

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
    const obj = { sym: s, ph, pc, pqv, cvd, fund, firstP, prem: premBySym.get(s) || null };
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
  const mkEwm = (hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return (s, i) => {
      const rk = pRank[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
      for (let d=0; d<Math.min(50, hl*4); d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(dec,d); num+=w*rk[k]; den+=w; cnt++; }
      return cnt >= Math.min(10, hl) ? num/den : null;
    };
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

  function runChamp({ hl=10, advPow=0.25, revW=0.15, slPct=0.60, lagD=0, useFund=true } = {}) {
    const ewm = mkEwm(hl), holdD=7, qFrac=0.15, bufferQ=0.25;
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map();
    for (let i = 45; i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') { const p0=btc.pc[i-1], p1=btc.pc[i]; if (p0>0&&p1>0) raw+=leg.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=bySym.get(leg.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = useFund ? (s.fund[i]||0) : 0; let dp=0, df=-leg.w*fr;
        if (slPct != null && leg.w<0 && hi>0 && hi>=leg.entry*(1+slPct)) { dp=leg.w*(Math.max(leg.entry*(1+slPct+0.05),p0)/p0-1); leg.closed=true; }
        else if (p1>0 && i-leg.openI>=1) {
          const rk=ewm(s,si), uRet=leg.w>0?(p1/leg.entry-1):(1-p1/leg.entry);
          if (uRet<-0.01 && rk!==null && ((leg.w>0&&rk<0.50)||(leg.w<0&&rk>0.50))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw += dp + df;
      }
      const slot=i%holdD, prevSlot=tranches[slot], pool=[];
      for (const s of alts) {
        if (si-s.firstP<14 || !(s.pc[si]>0) || s.pqv[si]<5_000_000) continue;
        let q7=0; for (let k=si-6;k<=si;k++) if (k>=0) q7+=s.pqv[k]||0;
        const p=ewm(s,si); if (p===null) continue;
        const rev=(revW>0 && s.pc[si-3]>0) ? -(s.pc[si]/s.pc[si-3]-1) : 0;
        pool.push({ s, q7:q7/7, p, rev, v:p });
      }
      pool.sort((a,b)=>b.q7-a.q7); const top=pool.slice(0,75), nextTr=[];
      const gS = Math.min(1.0, 0.04/Math.max(0.01, rv20(btc,si)));
      if (top.length>=20) {
        if (revW>0) {
          const op=top.map((x,idx)=>[x.p,idx]).sort((a,b)=>a[0]-b[0]);
          const or=top.map((x,idx)=>[x.rev,idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x=>x.v=0);
          for (let j=0;j<op.length;j++) { top[op[j][1]].v+=(1-revW)*(j/(op.length-1)); top[or[j][1]].v+=revW*(j/(or.length-1)); }
        }
        top.sort((a,b)=>a.v-b.v); const k=Math.max(2,Math.floor(top.length*qFrac));
        const isPk=(x)=>{ let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (prevSlot.length) {
          const bufK=Math.max(k+1,Math.floor(top.length*bufferQ));
          const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
          const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
          const sSet=new Set(kS.map(x=>x.s.sym)), lSet=new Set(kL.map(x=>x.s.sym));
          shorts=[...kS,...top.filter(x=>!sSet.has(x.s.sym)&&!isPk(x)).slice(0,Math.max(0,k-kS.length))].slice(0,k);
          longs=[...kL,...[...top].reverse().filter(x=>!lSet.has(x.s.sym)).slice(0,Math.max(0,k-kL.length))].slice(0,k);
          shorts.sort((a,b)=>a.v-b.v); longs.sort((a,b)=>b.v-a.v);
        } else { shorts=top.filter(x=>!isPk(x)).slice(0,k); longs=[...top].reverse().slice(0,k); }
        const assign=(list,sign)=>{ if(!list.length)return; const raws=list.map((x,idx)=>(list.length-idx)*(1/rv20(x.s,si))*Math.pow(Math.max(5e6,x.q7)/1e7,advPow)); const sm=raws.reduce((a,b)=>a+b,0); list.forEach((x,idx)=>nextTr.push({sym:x.s.sym,w:sign*(0.5*gS/holdD)*(raws[idx]/sm),entry:x.s.pc[i],openI:i,closed:false})); };
        assign(shorts,-1); assign(longs,1);
        let nb=0; for (const l of nextTr) nb+=l.w*beta30(bySym.get(l.sym),si);
        const hw=Math.max(-0.25/holdD,Math.min(0.25/holdD,-nb));
        if (Math.abs(hw)>1e-4) { const gn=nextTr.reduce((a,l)=>a+Math.abs(l.w),0)+Math.abs(hw), sc=gn>gS/holdD?(gS/holdD)/gn:1; for (const l of nextTr) l.w*=sc; nextTr.push({sym:'BTCUSDT',w:hw*sc,entry:btc.pc[i],openI:i,closed:false}); }
      }
      tranches[slot]=nextTr; const nw=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) nw.set(l.sym,(nw.get(l.sym)||0)+l.w);
      let to=0; for (const sy of new Set([...prevW.keys(),...nw.keys()])) to+=Math.abs((nw.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy,v] of nw) prevW.set(sy,v);
      if (i>=s0) rets.push(raw - to*0.0007);
    }
    return rets;
  }

  console.log('=== 1. STOP-LOSS ROBUSTNESS AUDIT (`CHAMP-B`) ===');
  const champB = runChamp({ slPct: 0.60 });
  summarize('CHAMP-B SL=40%', runChamp({ slPct: 0.40 }), dsOut, iPreRel);
  summarize('CHAMP-B SL=60% (live)', champB, dsOut, iPreRel);
  summarize('CHAMP-B SL=80%', runChamp({ slPct: 0.80 }), dsOut, iPreRel);
  summarize('CHAMP-B SL=100%', runChamp({ slPct: 1.00 }), dsOut, iPreRel);
  summarize('CHAMP-B NO-SL (liq100)', runChamp({ slPct: null }), dsOut, iPreRel);

  console.log('\n=== 2. TRUE BLIND ROLLING WALK-FORWARD (`2Y` TRAIN -> `1Y` BLIND OOS, 2023-2026) ===');
  const grid = [];
  for (const hl of [7, 10, 14]) for (const advPow of [0, 0.25, 0.35]) for (const revW of [0, 0.10, 0.15, 0.20]) {
    grid.push({ hl, advPow, revW, rets: runChamp({ hl, advPow, revW }) });
  }
  const wfYears = ['2023','2024','2025','2026'];
  const wfRets = [], wfDs = [];
  for (const yr of wfYears) {
    const trS = dsOut.findIndex(d => d.startsWith(String(Number(yr)-2)));
    const teS = dsOut.findIndex(d => d.startsWith(yr));
    const teE = dsOut.findIndex(d => d.startsWith(String(Number(yr)+1)));
    const end = teE === -1 ? dsOut.length : teE;
    // STRICTLY pick best Sharpe on prior 2 years ONLY!
    let best = grid[0], bestSr = -99;
    for (const g of grid) {
      const sr = computeDeflatedSharpeRatio(g.rets.slice(trS, teS), { numTrials: 1 }).srAnn;
      if (sr > bestSr) { bestSr = sr; best = g; }
    }
    const oos = best.rets.slice(teS, end);
    const oosSr = computeDeflatedSharpeRatio(oos, { numTrials: 1 }).srAnn;
    let eq = 1; for (const r of oos) eq *= (1 + r);
    console.log(`  Blind ${yr}: picked (hl=${best.hl}, adv=${best.advPow}, rev=${best.revW}) trainSR=${bestSr.toFixed(2)} -> OOS ${((eq-1)*100>=0?'+':'')+((eq-1)*100).toFixed(1)}% (SR ${oosSr.toFixed(2)})`);
    for (let i = teS; i < end; i++) { wfRets.push(best.rets[i]); wfDs.push(dsOut[i]); }
  }
  const b23 = champB.slice(dsOut.findIndex(d => d.startsWith('2023')));
  const d23 = dsOut.slice(dsOut.findIndex(d => d.startsWith('2023')));
  summarize('BLIND ROLLING WF (2023-26)', wfRets, wfDs);
  summarize('FIXED CHAMP-B (2023-26 ref)', b23, d23);
  summarize('STATIC DEFAULT (hl=10,adv=0,rev=0)', grid.find(g=>g.hl===10&&g.advPow===0&&g.revW===0).rets.slice(dsOut.findIndex(d=>d.startsWith('2023'))), d23);

  console.log('\n=== 3. STRUCTURAL ALPHA A: POST-LISTING DECAY SHORT (2021-2026, ZERO LOOKAHEAD) ===');
  const runPostList = (nm, { startAge=3, endAge=30, hedge='btc', slPct=0.60, capPerCoin=0.10 } = {}) => {
    const rets = []; let activeDays = 0, totalEntries = 0;
    const seen = new Set();
    for (let i = s0; i < D; i++) {
      // Strictly exclude pre-2021-04 cohort so firstP means REAL Binance listing!
      const fresh = alts.filter(a => a.firstP >= dayIdx.get('2021-03-01') && (i - a.firstP) >= startAge && (i - a.firstP) <= endAge && a.pc[i-1] > 0 && a.pc[i] > 0 && a.pqv[i-1] >= 1_000_000);
      let dayP = 0;
      if (fresh.length) {
        activeDays++;
        const gross = Math.min(0.50, fresh.length * capPerCoin);
        const w = gross / fresh.length;
        for (const a of fresh) {
          if (i - a.firstP === startAge && !seen.has(a.sym)) { seen.add(a.sym); totalEntries++; dayP -= w * 0.0007; }
          if (i - a.firstP === endAge) dayP -= w * 0.0007;
          let r = a.pc[i]/a.pc[i-1] - 1;
          if (slPct != null && a.ph[i] >= a.pc[i-1]*(1+slPct)) r = slPct + 0.05;
          dayP += -w * r + w * (a.fund[i] || 0); // short coin earns positive funding
        }
        if (hedge === 'btc' && btc.pc[i-1]>0 && btc.pc[i]>0) {
          dayP += gross * (btc.pc[i]/btc.pc[i-1] - 1 - (btc.fund[i]||0));
        }
      }
      rets.push(dayP);
    }
    return summarize(nm, rets, dsOut, iPreRel, `(n=${totalEntries} act=${(activeDays/rets.length*100).toFixed(0)}% corr=${pearson(rets, champB).toFixed(2)})`);
  };
  runPostList('POST-LIST SHORT D3..30 + BTC HEDGE', { startAge: 3, endAge: 30, hedge: 'btc' });
  runPostList('POST-LIST SHORT D3..60 + BTC HEDGE', { startAge: 3, endAge: 60, hedge: 'btc' });
  runPostList('POST-LIST SHORT D7..45 + BTC HEDGE', { startAge: 7, endAge: 45, hedge: 'btc' });
  runPostList('POST-LIST SHORT D3..30 (unhedged)', { startAge: 3, endAge: 30, hedge: 'none' });

  console.log('\n=== 4. STRUCTURAL ALPHA B: PERP-SPOT PREMIUM / BASIS MEAN-REVERSION (`t85_prem_1d`, 2024-2026) ===');
  const pStart = dayIdx.get('2024-01-01');
  const pDs = days.slice(pStart);
  const premAlts = alts.filter(a => a.prem != null);
  console.log(`  Premium coins matched: ${premAlts.length}`);
  const runBasis = (nm, sign, win = 10) => {
    const tr = Array.from({ length: 7 }, () => []), rets = [], prevW = new Map();
    for (let i = Math.max(45, pStart - 20); i < D; i++) {
      let raw = 0;
      for (const t of tr) for (const l of t) {
        if (l.closed) continue; const s=bySym.get(l.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        if (l.w<0 && hi>0 && hi>=l.entry*1.60) { raw+=l.w*(Math.max(l.entry*1.65,p0)/p0-1); l.closed=true; }
        else if (p1>0) raw+=l.w*(p1/p0-1-(s.fund[i]||0));
      }
      const sc = [];
      for (const s of premAlts) {
        if (!(s.pc[i]>0)) continue;
        let sm=0, c=0; for (let k=i-win+1;k<=i;k++) if (k>=0 && Number.isFinite(s.prem[k])) { sm+=s.prem[k]; c++; }
        if (c >= Math.ceil(win*0.7)) sc.push({ s, v: sign * (sm/c) });
      }
      const nextTr = [];
      if (sc.length >= 20) {
        sc.sort((a,b)=>a.v-b.v); const k=Math.max(3, Math.floor(sc.length*0.15));
        sc.slice(0,k).forEach(x=>nextTr.push({sym:x.s.sym,w:-0.5/7/k,entry:x.s.pc[i],closed:false}));
        sc.slice(-k).forEach(x=>nextTr.push({sym:x.s.sym,w:0.5/7/k,entry:x.s.pc[i],closed:false}));
      }
      tr[i%7]=nextTr; const nw=new Map(); for (const t of tr) for (const l of t) if (!l.closed) nw.set(l.sym,(nw.get(l.sym)||0)+l.w);
      let to=0; for (const sy of new Set([...prevW.keys(),...nw.keys()])) to+=Math.abs((nw.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy,v] of nw) prevW.set(sy,v);
      if (i>=pStart) rets.push(raw - to*0.0007);
    }
    const refB = champB.slice(pStart - s0);
    return summarize(nm, rets, pDs, null, `(corr=${pearson(rets, refB).toFixed(2)})`);
  };
  runBasis('BASIS MR (-avgPrem 10d)', -1, 10);
  runBasis('BASIS MOM (+avgPrem 10d)', 1, 10);
  runBasis('BASIS MR (-avgPrem 21d)', -1, 21);
  runBasis('BASIS MOM (+avgPrem 21d)', 1, 21);
  console.log('=== PHASE 5A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });