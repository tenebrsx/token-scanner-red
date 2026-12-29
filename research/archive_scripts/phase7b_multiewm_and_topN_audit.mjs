/**
 * PHASE 7B — MULTI-EWM (3/7/21) + topN (50/60/75) + REV vs NO_REV + U1 BAL v2 + BLIND WF AUDIT
 * Strictly compares against phase6/phase7 anchors on identical 7Y data (2020-02 -> 2026-12-26, BTC+693).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1660;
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
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(8)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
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
  const s0 = dayIdx.get('2020-02-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json','')));
  let btc = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5]; if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5]; if (i < firstP) firstP = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pc, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
    if (pv.length >= 8) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) pRank[pv[j][1]][i]=j/(pv.length-1); }
  }
  const makeEwmArr = (hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return alts.map((_, k) => {
      const rk = pRank[k], out = new Float32Array(D).fill(NaN);
      let num = 0, den = 0, cnt = 0;
      for (let i = 0; i < D; i++) { num *= dec; den *= dec; if (Number.isFinite(rk[i])) { num += rk[i]; den += 1; cnt++; } if (cnt >= Math.min(7, hl) && den > 0) out[i] = num / den; }
      return out;
    });
  };
  const ewm3 = makeEwmArr(3), ewm7 = makeEwmArr(7), ewm14 = makeEwmArr(14), ewm21 = makeEwmArr(21), ewm28 = makeEwmArr(28);
  // Bounded 28d EWM (matches live Wallet P1 s3Days window!)
  const makeEwmWin = (hl, win) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return alts.map((_, k) => {
      const rk = pRank[k], out = new Float32Array(D).fill(NaN);
      for (let i = 0; i < D; i++) {
        let num = 0, den = 0, cnt = 0;
        for (let d = 0; d < win; d++) { const u = i - d; if (u < 0) break; if (!Number.isFinite(rk[u])) continue; const w = Math.pow(dec, d); num += w * rk[u]; den += w; cnt++; }
        if (cnt >= Math.min(7, hl) && den > 0) out[i] = num / den;
      }
      return out;
    });
  };
  const ewm7W28 = makeEwmWin(7, 28);
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const betaCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => {
    if (rvCache[k][i] >= 0) return rvCache[k][i];
    const pc = alts[k].pc, rs = []; for (let u = Math.max(1, i-19); u <= i; u++) if (pc[u-1]>0 && pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1]));
    return (rvCache[k][i] = rs.length >= 10 ? Math.max(0.015, std(rs)) : 0.05);
  };
  const btcRv20 = (i) => {
    const rs = []; for (let u = Math.max(1, i-19); u <= i; u++) if (btc.pc[u-1]>0 && btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1]));
    return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03;
  };
  const beta30 = (k, i) => {
    if (betaCache[k][i] >= 0) return betaCache[k][i];
    const pc = alts[k].pc, xs = [], ys = [];
    for (let u = Math.max(1, i-29); u <= i; u++) if (btc.pc[u-1]>0&&btc.pc[u]>0&&pc[u-1]>0&&pc[u]>0) { xs.push(btc.pc[u]/btc.pc[u-1]-1); ys.push(pc[u]/pc[u-1]-1); }
    let v = 1; if (xs.length >= 15) { const mx=mean(xs),my=mean(ys); let cov=0,vx=0; for (let u=0;u<xs.length;u++){ cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; } if (vx>1e-8) v=Math.max(0,Math.min(3,cov/vx)); }
    return (betaCache[k][i] = v);
  };

  function run({ topN=75, holdD=7, qFrac=0.15, bufferQ=0.25, advPow=0.25, revW=0.15, sig='ewm7', lagD=0, useFund=true, oneWayBps=7, betaHedge=true, excludeSyms=null, startI=s0, endI=D } = {}) {
    const sigFn = (k, i) => {
      if (sig === 'ewm7') return Number.isFinite(ewm7[k][i]) ? ewm7[k][i] : null;
      if (sig === 'ewm7_w28') return Number.isFinite(ewm7W28[k][i]) ? ewm7W28[k][i] : null;
      if (sig === 'm3_7_21') return (Number.isFinite(ewm3[k][i]) && Number.isFinite(ewm7[k][i]) && Number.isFinite(ewm21[k][i])) ? (0.25*ewm3[k][i] + 0.50*ewm7[k][i] + 0.25*ewm21[k][i]) : null;
      if (sig === 'm7_14_28') return (Number.isFinite(ewm7[k][i]) && Number.isFinite(ewm14[k][i]) && Number.isFinite(ewm28[k][i])) ? (ewm7[k][i] + ewm14[k][i] + ewm28[k][i])/3 : null;
      if (sig === 'm3_7_14_21') return (Number.isFinite(ewm3[k][i]) && Number.isFinite(ewm7[k][i]) && Number.isFinite(ewm14[k][i]) && Number.isFinite(ewm21[k][i])) ? (ewm3[k][i]+ewm7[k][i]+ewm14[k][i]+ewm21[k][i])/4 : null;
      if (sig === 'm7_21') return (Number.isFinite(ewm7[k][i]) && Number.isFinite(ewm21[k][i])) ? 0.5*ewm7[k][i] + 0.5*ewm21[k][i] : null;
      if (sig === 'ewm14') return Number.isFinite(ewm14[k][i]) ? ewm14[k][i] : null;
      if (sig === 'ewm21') return Number.isFinite(ewm21[k][i]) ? ewm21[k][i] : null;
      return null;
    };
    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;
    for (let i = Math.max(45, startI - 15); i < endI; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') { const p0=btc.pc[i-1],p1=btc.pc[i]; if (p0>0&&p1>0) raw += leg.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=alts[leg.k], p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = useFund ? (s.fund[i]||0) : 0; let dp=0, df=-leg.w*fr;
        if (leg.w<0 && hi>0 && hi>=leg.entry*1.60) { dp=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (p1>0 && i-leg.openI>=1) {
          const rk=sigFn(leg.k,si), uRet=leg.w>0?(p1/leg.entry-1):(1-p1/leg.entry);
          if (uRet<-0.01 && rk!==null && ((leg.w>0&&rk<0.50)||(leg.w<0&&rk>0.50))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw += dp + df;
        if (i >= startI) pnlBySym.set(leg.sym, (pnlBySym.get(leg.sym)||0) + dp + df);
      }
      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3_000_000) continue;
        const p = sigFn(k, si); if (p === null) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        const rev = (revW > 0 && si >= 3 && s.pc[si-3] > 0) ? -(s.pc[si]/s.pc[si-3]-1) : 0;
        pool.push({ k, s, q7: q7/7, p, rev, v: p });
      }
      pool.sort((a,b)=>b.q7-a.q7); const top = pool.slice(0, topN);
      const gS = Math.min(1.0, 0.04 / btcRv20(si));
      if (top.length >= 20) {
        if (revW > 0) {
          const op=top.map((x,idx)=>[x.p,idx]).sort((a,b)=>a[0]-b[0]);
          const or=top.map((x,idx)=>[x.rev,idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x=>x.v=0);
          for (let j=0;j<op.length;j++){ top[op[j][1]].v+=(1-revW)*(j/(op.length-1)); top[or[j][1]].v+=revW*(j/(or.length-1)); }
        }
        top.sort((a,b)=>a.v-b.v); const kPick=Math.max(2,Math.floor(top.length*qFrac));
        const isPk=(x)=>{ let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0&&x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (bufferQ > qFrac && prevSlot.length) {
          const bufK=Math.max(kPick+1,Math.floor(top.length*bufferQ));
          const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
          const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
          const sSet=new Set(kS.map(x=>x.s.sym)), lSet=new Set(kL.map(x=>x.s.sym));
          shorts=[...kS]; for (const x of top){ if (shorts.length>=kPick) break; if (!sSet.has(x.s.sym)&&!isPk(x)){ shorts.push(x); sSet.add(x.s.sym); } }
          longs=[...kL]; for (const x of [...top].reverse()){ if (longs.length>=kPick) break; if (!lSet.has(x.s.sym)&&!sSet.has(x.s.sym)){ longs.push(x); lSet.add(x.s.sym); } }
          shorts=shorts.slice(0,kPick); longs=longs.slice(0,kPick);
        } else { shorts=top.filter(x=>!isPk(x)).slice(0,kPick); longs=top.slice(-kPick).reverse(); }
        const rw=(list)=>list.map((x,idx)=>(1/rv20(x.k,si))*(1+(list.length>1?(list.length-1-idx)/(list.length-1):0))*(advPow>0?Math.pow(Math.max(1,x.q7/1e6),advPow):1));
        const lR=rw(longs), sR=rw(shorts), lS=lR.reduce((a,b)=>a+b,0), sS=sR.reduce((a,b)=>a+b,0);
        const sl=1/holdD*gS, legs=[];
        longs.forEach((x,idx)=>{ const w=lS>0?0.5*sl*(lR[idx]/lS):0; if(w>0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        shorts.forEach((x,idx)=>{ const w=sS>0?-0.5*sl*(sR[idx]/sS):0; if(w<0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        if (betaHedge && legs.length) {
          const nb=legs.reduce((a,l)=>a+l.w*beta30(l.k,si),0), cap=sl*0.25, hw=Math.max(-cap,Math.min(cap,-nb));
          if (Math.abs(hw)>sl*0.01) { const sc=sl/(sl+Math.abs(hw)); legs.forEach(l=>l.w*=sc); legs.push({k:-1,sym:'BTCUSDT',w:hw*sc,entry:btc.pc[i],openI:i,closed:false}); }
        }
        tranches[slot]=legs;
      } else tranches[slot]=[];
      const curW=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym,(curW.get(l.sym)||0)+l.w);
      let to=0; for (const k of new Set([...prevW.keys(),...curW.keys()])) to+=Math.abs((curW.get(k)||0)-(prevW.get(k)||0));
      prevW.clear(); for (const [k,v] of curW) prevW.set(k,v);
      if (i >= startI) { rets.push(raw - to*(oneWayBps/10_000)); toSum+=to; toDays++; }
    }
    return { rets, avgTo: toDays ? toSum/toDays : 0, pnlBySym };
  }

  console.log('=== 1. MULTI-EWM PLATEAU & WINDOW CHECK (7Y, topN=75, q15 7T, adv25, BH) ===');
  const base = run({ sig: 'ewm7', revW: 0.15 });
  const ex10 = new Set([...base.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  for (const [lbl, cfg] of [
    ['ewm7 w28 (live P1 window) REV15', { sig:'ewm7_w28', revW:0.15 }],
    ['ewm7 (inf) REV15',                { sig:'ewm7', revW:0.15 }],
    ['ewm7 (inf) NO_REV',               { sig:'ewm7', revW:0 }],
    ['ewm14 REV15',                     { sig:'ewm14', revW:0.15 }],
    ['ewm21 REV15',                     { sig:'ewm21', revW:0.15 }],
    ['m3_7_21 REV15',                   { sig:'m3_7_21', revW:0.15 }],
    ['m3_7_21 REV10',                   { sig:'m3_7_21', revW:0.10 }],
    ['m3_7_21 NO_REV',                  { sig:'m3_7_21', revW:0 }],
    ['m7_21 NO_REV',                    { sig:'m7_21', revW:0 }],
    ['m7_14_28 NO_REV',                 { sig:'m7_14_28', revW:0 }],
    ['m3_7_14_21 NO_REV',               { sig:'m3_7_14_21', revW:0 }],
    ['m3_7_21 topN=50 NO_REV',          { sig:'m3_7_21', revW:0, topN:50 }],
    ['m3_7_21 topN=50 REV15',           { sig:'m3_7_21', revW:0.15, topN:50 }],
    ['m3_7_21 topN=60 REV15',           { sig:'m3_7_21', revW:0.15, topN:60 }],
    ['m3_7_21 topN=60 NO_REV',          { sig:'m3_7_21', revW:0, topN:60 }],
  ]) {
    const r0 = run(cfg); summarize(lbl, r0.rets, dsOut, r0.avgTo);
    const l2 = computeDeflatedSharpeRatio(run({ ...cfg, lagD:2 }).rets, { numTrials: M_TOTAL });
    const po = computeDeflatedSharpeRatio(run({ ...cfg, useFund:false }).rets, { numTrials: M_TOTAL });
    const ex = computeDeflatedSharpeRatio(run({ ...cfg, excludeSyms:ex10 }).rets, { numTrials: M_TOTAL });
    const c50 = computeDeflatedSharpeRatio(run({ ...cfg, oneWayBps:25 }).rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2:${l2.srAnn.toFixed(2)} (DSR ${(l2.dsr*100).toFixed(0)}%) | PO:${po.srAnn.toFixed(2)} | EX10:${ex.srAnn.toFixed(2)} | 50bp:${c50.srAnn.toFixed(2)}`);
  }

  console.log('\n=== 2. HIGH-GROWTH Q10 3T + MULTI-EWM (3/7/21) & U1 BAL v2 ===');
  const q15M = run({ sig:'m3_7_21', revW:0, qFrac:0.15, holdD:7, topN:75 });
  const q10M = run({ sig:'m3_7_21', revW:0, qFrac:0.10, holdD:3, topN:75 });
  const q15M_L2 = run({ sig:'m3_7_21', revW:0, qFrac:0.15, holdD:7, topN:75, lagD:2 });
  const q10M_L2 = run({ sig:'m3_7_21', revW:0, qFrac:0.10, holdD:3, topN:75, lagD:2 });
  summarize('q15 7T m3_7_21 noR', q15M.rets, dsOut, q15M.avgTo);
  summarize('q10 3T m3_7_21 noR', q10M.rets, dsOut, q10M.avgTo);
  const ensM = q15M.rets.map((x,i)=>0.5*x+0.5*q10M.rets[i]);
  const ensM_L2 = q15M_L2.rets.map((x,i)=>0.5*x+0.5*q10M_L2.rets[i]);
  summarize('ENS 50/50 q15+q10 m3_7_21 noR', ensM, dsOut, 0.5*(q15M.avgTo+q10M.avgTo));
  summarize('ENS 50/50 m3_7_21 lag+2d [S3]', ensM_L2, dsOut, 0.5*(q15M_L2.avgTo+q10M_L2.avgTo));

  const q15M_noBH = run({ sig:'m3_7_21', revW:0, qFrac:0.15, holdD:7, topN:75, betaHedge:false });
  const q10M_noBH = run({ sig:'m3_7_21', revW:0, qFrac:0.10, holdD:3, topN:75, betaHedge:false });
  const q15M_noBHL2 = run({ sig:'m3_7_21', revW:0, qFrac:0.15, holdD:7, topN:75, betaHedge:false, lagD:2 });
  const q10M_noBHL2 = run({ sig:'m3_7_21', revW:0, qFrac:0.10, holdD:3, topN:75, betaHedge:false, lagD:2 });
  const ensNoBH = q15M_noBH.rets.map((x,i)=>0.5*x+0.5*q10M_noBH.rets[i]);
  const ensNoBHL2 = q15M_noBHL2.rets.map((x,i)=>0.5*x+0.5*q10M_noBHL2.rets[i]);

  // C3 + T1 sleeve daily returns (exact same causal rules as phase6)
  const majors = ['BTCUSDT','ETHUSDT','SOLUSDT'].map(s => s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length);
  let pT1 = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    for (const m of majors) {
      if (i < 55 || !(m.pc[i-1]>0) || !(m.pc[i-50]>0)) continue;
      let sma = 0; for (let u=i-50;u<i;u++) sma+=m.pc[u]; sma/=50;
      const rs=[]; for (let u=i-20;u<i;u++) if (m.pc[u-1]>0&&m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
      const rv = rs.length>=10 ? Math.max(0.01, std(rs)*Math.sqrt(365)) : 0.6;
      const w = m.pc[i-1] > sma ? Math.min(1/majors.length, (0.25/rv)/majors.length) : 0;
      tot += w; r += w * ((m.pc[i]/m.pc[i-1]-1) - (m.fund[i]||0));
    }
    t1R[rel] = r - Math.abs(tot - pT1) * 0.0005; t1W[rel] = tot; pT1 = tot;
  }
  const c3R = new Float64Array(dsOut.length), c3Exp = new Float64Array(dsOut.length);
  let epRem = 0, epSyms = [];
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel;
    if (epRem > 0) {
      let er = 0; for (const s of epSyms) { const p0=s.pc[i-1],p1=s.pc[i]; if (p0>0&&p1>0) er += (1/epSyms.length)*(p1/p0-1-(s.fund[i]||0)); }
      c3R[rel] = 0.50 * er; c3Exp[rel] = 0.50; epRem--; if (epRem===0) c3R[rel] -= 0.50*0.0007;
    } else {
      let act = 0, flush = 0; const cand = [];
      for (const s of alts) if (s.pqv[i-1]>=3e6 && s.pc[i-1]>0 && s.pc[i-2]>0) { act++; const r24=s.pc[i-1]/s.pc[i-2]-1; if (r24<=-0.15) { flush++; cand.push({s,r24}); } }
      if (act >= 15 && flush/act >= 0.15) { cand.sort((a,b)=>a.r24-b.r24); epSyms = cand.slice(0, Math.min(6, cand.length)).map(x=>x.s); epRem = 4; c3R[rel] = -0.50*0.0007; c3Exp[rel] = 0.50; }
    }
  }
  const buildU1 = (p1R, c3Cap = 0.30, t1Cap = 0.25) => {
    const out = []; let prevP = 1;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const c3W = c3Exp[rel] > 0 ? c3Cap : 0;
      const t1Wnow = Math.min(t1Cap, t1W[rel]);
      const p1W = Math.max(0, 1 - c3W - t1Wnow);
      const c3Sc = c3Exp[rel] > 0 ? c3Cap / 0.50 : 0;
      const t1Sc = t1W[rel] > 0 ? t1Wnow / t1W[rel] : 0;
      out.push(c3Sc*c3R[rel] + t1Sc*t1R[rel] + p1W*p1R[rel] - Math.abs(p1W-prevP)*0.0007);
      prevP = p1W;
    }
    return out;
  };
  const u1M = buildU1(ensNoBH, 0.30, 0.25);
  const u1M_L2 = buildU1(ensNoBHL2, 0.30, 0.25);
  const u1BH = buildU1(ensM, 0.30, 0.25);
  const u1BH_L2 = buildU1(ensM_L2, 0.30, 0.25);
  summarize('U1 BAL v2 (m3_7_21 noR noBH)', u1M, dsOut, 0);
  summarize('U1 BAL v2 lag+2d [S3]', u1M_L2, dsOut, 0);
  summarize('U1 BAL v2 (m3_7_21 noR +BH)', u1BH, dsOut, 0);
  summarize('U1 BAL v2 (+BH) lag+2d [S3]', u1BH_L2, dsOut, 0);

  console.log('\n=== 3. 10K BOOTSTRAP ===');
  for (const [lbl, arr] of [
    ['q15 7T m3_7_21 noR (BH)', q15M.rets],
    ['ENS 50/50 m3_7_21 noR (BH)', ensM],
    ['U1 BAL v2 (m3_7_21 noBH)', u1M],
    ['U1 BAL v2 (m3_7_21 +BH)', u1BH],
    ['U1 BAL v2 lag+2d [S3]', u1M_L2],
  ]) {
    const b = blockBootstrap(arr);
    console.log(`  ${lbl.padEnd(28)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 7B DONE ===');
}

main().catch(e => { console.error(e); process.exit(1); });
