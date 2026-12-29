/**
 * PHASE 8 — 7Y META-INTELLIGENCE: MAGNITUDE vs RANK, CORR-DIVERSE WEIGHTING,
 * OVERSHOOT TP, `T1` MULTI-SMA(20/50/100), & CLEAN `U1` STRESS AUDIT
 * (2020-03-01 -> 2026-12-26, BTC + 693 pure crypto perps, M_total = 1,720)
 *
 * Tests 5 genuinely untested institutional mechanisms vs `Multi-EWM (3/7/21)`:
 *   A. `Rank(EWM(rawCVD))` & `Robust-Z(cvd)` magnitude-preserving signals vs `EWM(dailyRank)`
 *   B. Correlation-aware diversification weighting: `1 / (avg_same_side_corr)^p` (downweights clones!)
 *   C. Extreme overshoot profit-taking (`+30% / +40%` 3d winner trim vs hold)
 *   D. `ChopExit` threshold & asymmetric loser-cut check (`0.40 / 0.50 / 0.60 / NONE`)
 *   E. `T1` Macro Trend upgrade: single `SMA(50)` vs `SMA(20/50/100)` multi-scale trend ensemble!
 *   + Full stress audit: `lag+2d [S3]`, `PRICE-ONLY`, `EX-TOP-10`, `50 bp`, `10k` bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1720;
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

  // Precompute daily cross-sectional ordinal rank [0..1] AND MAD robust Z-score of raw CVD
  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  const pRobZ = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = [];
    for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
    if (pv.length >= 8) {
      pv.sort((a,b)=>a[0]-b[0]);
      const vals = pv.map(x=>x[0]);
      const med = median(vals);
      const mad = Math.max(1e-5, median(vals.map(v => Math.abs(v - med))) * 1.4826);
      for (let j = 0; j < pv.length; j++) {
        pRank[pv[j][1]][i] = j / (pv.length - 1);
        pRobZ[pv[j][1]][i] = Math.max(-3.5, Math.min(3.5, (pv[j][0] - med) / mad));
      }
    }
  }

  const makeEwm = (mat, hl) => {
    const dec = Math.exp(-Math.LN2 / hl);
    return alts.map((_, k) => {
      const src = mat[k], out = new Float32Array(D).fill(NaN);
      let num = 0, den = 0, cnt = 0;
      for (let i = 0; i < D; i++) {
        num *= dec; den *= dec;
        if (Number.isFinite(src[i])) { num += src[i]; den += 1; cnt++; }
        if (cnt >= Math.min(7, hl) && den > 0) out[i] = num / den;
      }
      return out;
    });
  };
  const rE3 = makeEwm(pRank, 3), rE7 = makeEwm(pRank, 7), rE21 = makeEwm(pRank, 21);
  const zE3 = makeEwm(pRobZ, 3), zE7 = makeEwm(pRobZ, 7), zE21 = makeEwm(pRobZ, 21);
  const rawMat = alts.map(a => a.cvd);
  const cE3 = makeEwm(rawMat, 3), cE7 = makeEwm(rawMat, 7), cE21 = makeEwm(rawMat, 21);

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

  // Fast 20d pairwise return correlation helper for same-side diversification weighting
  const corr20 = (k1, k2, i) => {
    const p1 = alts[k1].pc, p2 = alts[k2].pc;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
    for (let u = Math.max(1, i - 19); u <= i; u++) {
      if (p1[u-1]>0 && p1[u]>0 && p2[u-1]>0 && p2[u]>0) {
        const x = p1[u]/p1[u-1]-1, y = p2[u]/p2[u-1]-1;
        sx += x; sy += y; sxx += x*x; syy += y*y; sxy += x*y; n++;
      }
    }
    if (n < 10) return 0;
    const dx = sxx - sx*sx/n, dy = syy - sy*sy/n;
    return dx > 1e-10 && dy > 1e-10 ? Math.max(0, Math.min(1, (sxy - sx*sy/n) / Math.sqrt(dx*dy))) : 0;
  };

  function run({
    sigType = 'rank_m', // 'rank_m' | 'robz_m' | 'raw_m' | 'blend_rz'
    revW = 0.15,
    divPow = 0, // 0 = off; 1.0 = divide weight by (avg_same_side_corr + 0.2)^divPow
    tpPct = null, // e.g. 0.40 -> trim winner when uRet >= +40%
    chopThr = 0.50, // null = off
    topN = 75,
    holdD = 7,
    qFrac = 0.15,
    bufferQ = 0.25,
    advPow = 0.25,
    betaHedge = true,
    lagD = 0,
    useFund = true,
    oneWayBps = 7,
    excludeSyms = null
  } = {}) {
    const rawSig = (k, i) => {
      if (sigType === 'rank_m') return (Number.isFinite(rE3[k][i]) && Number.isFinite(rE7[k][i]) && Number.isFinite(rE21[k][i])) ? 0.25*rE3[k][i]+0.50*rE7[k][i]+0.25*rE21[k][i] : null;
      if (sigType === 'robz_m') return (Number.isFinite(zE3[k][i]) && Number.isFinite(zE7[k][i]) && Number.isFinite(zE21[k][i])) ? 0.25*zE3[k][i]+0.50*zE7[k][i]+0.25*zE21[k][i] : null;
      if (sigType === 'raw_m')  return (Number.isFinite(cE3[k][i]) && Number.isFinite(cE7[k][i]) && Number.isFinite(cE21[k][i])) ? 0.25*cE3[k][i]+0.50*cE7[k][i]+0.25*cE21[k][i] : null;
      if (sigType === 'blend_rz') {
        const a = (Number.isFinite(rE3[k][i]) && Number.isFinite(rE7[k][i]) && Number.isFinite(rE21[k][i])) ? 0.25*rE3[k][i]+0.50*rE7[k][i]+0.25*rE21[k][i] : null;
        const b = (Number.isFinite(zE3[k][i]) && Number.isFinite(zE7[k][i]) && Number.isFinite(zE21[k][i])) ? 0.25*zE3[k][i]+0.50*zE7[k][i]+0.25*zE21[k][i] : null;
        return (a != null && b != null) ? { a, b } : null;
      }
      return null;
    };
    const chopFn = (k, i) => (Number.isFinite(rE3[k][i]) && Number.isFinite(rE7[k][i]) && Number.isFinite(rE21[k][i])) ? 0.25*rE3[k][i]+0.50*rE7[k][i]+0.25*rE21[k][i] : null;

    const tranches = Array.from({ length: holdD }, () => []), rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0, tpHits = 0;

    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') { const p0=btc.pc[i-1],p1=btc.pc[i]; if (p0>0&&p1>0) raw += leg.w*(p1/p0-1-(useFund?(btc.fund[i]||0):0)); continue; }
        const s=alts[leg.k], p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = useFund ? (s.fund[i]||0) : 0; let dp=0, df=-leg.w*fr;
        const uRet = p1 > 0 ? (leg.w > 0 ? (p1/leg.entry - 1) : (1 - p1/leg.entry)) : 0;
        if (leg.w<0 && hi>0 && hi>=leg.entry*1.60) { dp=leg.w*(Math.max(leg.entry*1.65,p0)/p0-1); leg.closed=true; }
        else if (tpPct != null && p1>0 && uRet >= tpPct) { dp=leg.w*(p1/p0-1); leg.closed=true; tpHits++; }
        else if (chopThr != null && p1>0 && i-leg.openI>=1 && uRet<-0.01) {
          const rk = chopFn(leg.k, si);
          if (rk!==null && ((leg.w>0 && rk < chopThr) || (leg.w<0 && rk > 1 - chopThr))) { dp=leg.w*(p1/p0-1); leg.closed=true; }
          else dp=leg.w*(p1/p0-1);
        } else if (p1>0) dp=leg.w*(p1/p0-1);
        raw += dp + df;
        if (i >= s0) pnlBySym.set(leg.sym, (pnlBySym.get(leg.sym)||0) + dp + df);
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3_000_000) continue;
        const sv = rawSig(k, si); if (sv === null) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        const rev = (revW > 0 && si >= 3 && s.pc[si-3] > 0) ? -(s.pc[si]/s.pc[si-3]-1) : 0;
        pool.push({ k, s, q7: q7/7, p: sigType==='blend_rz'?sv.a:sv, pb: sigType==='blend_rz'?sv.b:0, rev, v: 0 });
      }
      pool.sort((a,b)=>b.q7-a.q7); const top = pool.slice(0, topN);
      const gS = Math.min(1.0, 0.04 / btcRv20(si));
      if (top.length >= 20) {
        if (sigType === 'blend_rz') {
          const oa=top.map((x,idx)=>[x.p,idx]).sort((a,b)=>a[0]-b[0]);
          const ob=top.map((x,idx)=>[x.pb,idx]).sort((a,b)=>a[0]-b[0]);
          top.forEach(x=>x.p=0);
          for (let j=0;j<oa.length;j++){ top[oa[j][1]].p+=0.5*(j/(oa.length-1)); top[ob[j][1]].p+=0.5*(j/(ob.length-1)); }
        }
        top.forEach(x=>x.v=x.p);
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

        const rw = (list) => list.map((x, idx) => {
          let base = (1/rv20(x.k,si)) * (1 + (list.length>1 ? (list.length-1-idx)/(list.length-1) : 0)) * (advPow>0 ? Math.pow(Math.max(1, x.q7/1e6), advPow) : 1);
          if (divPow > 0 && list.length >= 3) {
            let cs = 0; for (let j = 0; j < list.length; j++) if (j !== idx) cs += corr20(x.k, list[j].k, si);
            const avgC = cs / (list.length - 1);
            base /= Math.pow(0.25 + avgC, divPow);
          }
          return base;
        });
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
      if (i >= s0) { rets.push(raw - to*(oneWayBps/10_000)); toSum+=to; toDays++; }
    }
    return { rets, avgTo: toDays ? toSum/toDays : 0, pnlBySym, tpHits };
  }

  console.log('=== A. MAGNITUDE (ROBUST-Z / RAW EWM) vs ORDINAL RANK (`Multi-EWM 3/7/21`) ===');
  const base = run({ sigType: 'rank_m', revW: 0.15 });
  const ex10 = new Set([...base.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  for (const [lbl, cfg] of [
    ['BASE: rank_m + REV15 (live P1)', { sigType:'rank_m', revW:0.15 }],
    ['rank_m NO_REV',                  { sigType:'rank_m', revW:0 }],
    ['robz_m + REV15 (MAD Z-score!)',  { sigType:'robz_m', revW:0.15 }],
    ['robz_m NO_REV',                  { sigType:'robz_m', revW:0 }],
    ['raw_m + REV15 (EWM of raw CVD)', { sigType:'raw_m', revW:0.15 }],
    ['raw_m NO_REV',                   { sigType:'raw_m', revW:0 }],
    ['blend_rz 50/50 + REV15',         { sigType:'blend_rz', revW:0.15 }],
    ['blend_rz 50/50 NO_REV',          { sigType:'blend_rz', revW:0 }],
  ]) {
    const r0 = run(cfg); summarize(lbl, r0.rets, dsOut, r0.avgTo);
    const l2 = computeDeflatedSharpeRatio(run({ ...cfg, lagD:2 }).rets, { numTrials: M_TOTAL });
    const po = computeDeflatedSharpeRatio(run({ ...cfg, useFund:false }).rets, { numTrials: M_TOTAL });
    const ex = computeDeflatedSharpeRatio(run({ ...cfg, excludeSyms:ex10 }).rets, { numTrials: M_TOTAL });
    const c50 = computeDeflatedSharpeRatio(run({ ...cfg, oneWayBps:25 }).rets, { numTrials: M_TOTAL });
    console.log(`     └─ L2:${l2.srAnn.toFixed(2)} (DSR ${(l2.dsr*100).toFixed(0)}%) | PO:${po.srAnn.toFixed(2)} | EX10:${ex.srAnn.toFixed(2)} | 50bp:${c50.srAnn.toFixed(2)}`);
  }

  console.log('\n=== B. CORRELATION-DIVERSE WEIGHTING & C/D. EXITS ===');
  for (const [lbl, cfg] of [
    ['DIV_WT p=0.5 (rank_m REV15)',    { sigType:'rank_m', revW:0.15, divPow:0.5 }],
    ['DIV_WT p=1.0 (rank_m REV15)',    { sigType:'rank_m', revW:0.15, divPow:1.0 }],
    ['DIV_WT p=1.5 (rank_m REV15)',    { sigType:'rank_m', revW:0.15, divPow:1.5 }],
    ['TP +30% winner trim',            { sigType:'rank_m', revW:0.15, tpPct:0.30 }],
    ['TP +45% winner trim',            { sigType:'rank_m', revW:0.15, tpPct:0.45 }],
    ['CHOP_EXIT OFF',                  { sigType:'rank_m', revW:0.15, chopThr:null }],
    ['CHOP_EXIT 0.40 (tighter)',       { sigType:'rank_m', revW:0.15, chopThr:0.40 }],
    ['CHOP_EXIT 0.60 (looser)',        { sigType:'rank_m', revW:0.15, chopThr:0.60 }],
  ]) {
    const r = run(cfg);
    summarize(lbl, r.rets, dsOut, r.avgTo);
  }

  console.log('\n=== E. T1 MACRO TREND UPGRADE: SINGLE SMA(50) vs MULTI-SMA(20/50/100) ===');
  const majors = ['BTCUSDT','ETHUSDT','SOLUSDT'].map(s => s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
  const runT1 = (windows) => {
    const rets = []; let prevW = new Map();
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel; let r = 0, to = 0; const curW = new Map();
      for (const m of majors) {
        if (i < 105 || !(m.pc[i-1]>0) || !(m.pc[i]>0)) continue;
        let trendSig = 0, used = 0;
        for (const win of windows) {
          let sma = 0, ok = 0; for (let u = i - win; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; }
          if (ok >= win * 0.8) { trendSig += (m.pc[i-1] > sma / ok ? 1 : 0); used++; }
        }
        const frac = used > 0 ? trendSig / used : 0;
        const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u-1]>0 && m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
        const rv = rs.length >= 10 ? Math.max(0.01, std(rs)*Math.sqrt(365)) : 0.6;
        const w = frac * Math.min(1/majors.length, (0.25/rv)/majors.length);
        curW.set(m.sym, w);
        r += w * ((m.pc[i]/m.pc[i-1]-1) - (m.fund[i]||0));
      }
      for (const k of new Set([...prevW.keys(), ...curW.keys()])) to += Math.abs((curW.get(k)||0) - (prevW.get(k)||0));
      prevW = curW;
      rets.push(r - to * 0.0005);
    }
    return rets;
  };
  summarize('T1 single SMA(50)', runT1([50]), dsOut);
  summarize('T1 multi SMA(20/50/100)', runT1([20,50,100]), dsOut);
  summarize('T1 multi SMA(30/60/90)', runT1([30,60,90]), dsOut);
  summarize('T1 multi SMA(20/50)', runT1([20,50]), dsOut);

  console.log('\n=== F. 10K BOOTSTRAP (ROBZ vs RAW vs RANK) ===');
  for (const [lbl, cfg] of [
    ['rank_m + REV15 (live)', { sigType:'rank_m', revW:0.15 }],
    ['robz_m + REV15',        { sigType:'robz_m', revW:0.15 }],
    ['raw_m  + REV15',        { sigType:'raw_m', revW:0.15 }],
    ['robz_m NO_REV',         { sigType:'robz_m', revW:0 }],
    ['raw_m  NO_REV',         { sigType:'raw_m', revW:0 }],
    ['blend_rz 50/50 REV15',  { sigType:'blend_rz', revW:0.15 }],
  ]) {
    const b = blockBootstrap(run(cfg).rets);
    console.log(`  ${lbl.padEnd(24)} | CAGR Med:${b.cagrMed.toFixed(1)}% (P5:${b.cagrP5.toFixed(1)}%) | DD Med:${b.ddMed.toFixed(1)}% (P95:${b.ddP95.toFixed(1)}%) | SR P5:${b.srP5.toFixed(2)} | P(Loss):${b.pLoss}% P(DD>=30):${b.pDd30}% P(DD>=50):${b.pDd50}%`);
  }
  console.log('=== PHASE 8 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
