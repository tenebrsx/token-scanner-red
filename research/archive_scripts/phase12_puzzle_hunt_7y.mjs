/**
 * PHASE 12 — ORTHOGONAL PUZZLE-PIECE HUNT vs `SUPER-G` (`7Y`, `BTC + 693`, `M_total = 1,920`)
 *
 * Tests genuinely distinct microstructure/flow/risk pieces we already have on disk:
 *   1. `BOP`  : Body-over-Range `(c - o) / (h - l)` RobZ (intraday directional conviction)
 *   2. `STL`  : Stealth Flow (`CVD / (log(h/l) + 0.02)` -> accumulation per unit range!)
 *   3. `ABSP` : Residual Flow Absorption (`z(CVD) - lambda * z(ret_1d)` -> buying without chasing!)
 *   4. `VOLZ` : Signed Dollar-Imbalance Z (`(2*tbq - qv) / adv20`, normalized volume-scale shock)
 *   5. `MKTW` : Inverse-Amihud / Liquidity Quality (`qv / (|ret| + 0.005)`) tilt vs pure `adv^0.25`
 *   6. `ENS+` : Multi-horizon `P1` ensemble (`q15/7T + q10/3T` vs `q15/7T + q12/5T + q10/3T` vs `q10/5T`)
 *   7. `C3v2` : `C3 br>=20%` vs `br>=15%` (`h=2d` vs `h=4d`) inside `U1 (20/20)`
 *   8. `T1v2` : `Liquid-10 SMA50` vs `BTC/ETH/SOL SMA50` vs `T1 + BTC>SMA50 gate`
 *   9. `RISK` : Realized-Vol targeting (`15–30%` ann, `<=1.0x`) on `SUPER-G`, `advPow` plateau, `zPow` plateau
 *
 * STRICT ANTI-CHEAT GATES: beats `SUPER-G` on `7Y` + BOTH halves (`20-23` / `24-26`) + `L2 [S3]` + `PO` + `EX-10`!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 1920;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const pearson = (x, y) => {
  if (x.length < 30) return NaN; const mx=mean(x), my=mean(y); let n=0,dx=0,dy=0;
  for (let i=0;i<x.length;i++){ const a=x[i]-mx,b=y[i]-my; n+=a*b; dx+=a*a; dy+=b*b; }
  return dx>0&&dy>0 ? n/Math.sqrt(dx*dy) : NaN;
};

function srOf(arr) {
  if (arr.length < 20) return 0;
  const m = mean(arr), s = std(arr);
  return s > 0 ? (m / s) * Math.sqrt(365) : 0;
}
function summarize(name, arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  const h1 = [], h2 = [];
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
  return { arr, eq, cagr, dd, sr: d.srAnn, h1Sr: srOf(h1), h2Sr: srOf(h2), dsr: d.dsr };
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
    const po = new Float64Array(D), ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), bop = new Float64Array(D).fill(NaN);
    const stl = new Float64Array(D).fill(NaN), volz = new Float64Array(D).fill(NaN), ret1 = new Float64Array(D).fill(NaN);
    const fund = new Float64Array(D), cmfNum = new Float64Array(D), uWick = new Float64Array(D).fill(NaN);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      po[i]=r[1]; ph[i]=r[2]; pl[i]=r[3]; pc[i]=r[4]; pqv[i]=r[5];
      const rng = r[2] - r[3];
      if (r[5] > 0) {
        const cv = (2 * r[7] - r[5]) / r[5];
        cvd[i] = cv;
        stl[i] = cv / (Math.log(Math.max(1.0001, r[2] / Math.max(1e-12, r[3]))) + 0.02);
        cmfNum[i] = rng > 0 ? ((2 * r[4] - r[2] - r[3]) / rng) * r[5] : 0;
      }
      if (rng > 0) {
        clv[i] = (2 * r[4] - r[2] - r[3]) / rng;
        bop[i] = (r[4] - r[1]) / rng;
        // Net wick pressure: lower-wick buying absorption minus upper-wick selling rejection
        uWick[i] = ((Math.min(r[1], r[4]) - r[3]) - (r[2] - Math.max(r[1], r[4]))) / rng;
      }
      if (i < firstP) firstP = i;
    }
    for (let i = 1; i < D; i++) {
      if (pc[i-1] > 0 && pc[i] > 0) ret1[i] = Math.log(pc[i] / pc[i-1]);
      if (pqv[i] > 0 && Number.isFinite(cvd[i])) {
        let a = 0, c = 0; for (let u = Math.max(0, i - 20); u < i; u++) if (pqv[u] > 0) { a += pqv[u]; c++; }
        if (c >= 7 && a > 0) volz[i] = (cvd[i] * pqv[i]) / (a / c);
      }
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, po, ph, pl, pc, pqv, cvd, clv, bop, stl, volz, ret1, uWick, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobzMat = (field, zCap = 4.0) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x=>x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v=>Math.abs(v-med)))*1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-zCap, Math.min(zCap, (v - med) / mad));
      }
    }
    return zMat;
  };
  const ewmTriFromMat = (zMat) => {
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

  const mCvd = buildRobzMat('cvd', 4.0);
  const mClv = buildRobzMat('clv', 4.0);
  const mBop = buildRobzMat('bop', 4.0);
  const mStl = buildRobzMat('stl', 4.0);
  const mVolz = buildRobzMat('volz', 4.0);
  const mRet = buildRobzMat('ret1', 4.0);
  const mWick = buildRobzMat('uWick', 4.0);

  // Daily cross-sectional residualized CVD: z(CVD) - OLS_beta * z(ret1) -> pure non-chasing flow!
  const mAbsp = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const xs = [], ys = [], ks = [];
    for (let k = 0; k < alts.length; k++) if (Number.isFinite(mCvd[k][i]) && Number.isFinite(mRet[k][i])) { xs.push(mRet[k][i]); ys.push(mCvd[k][i]); ks.push(k); }
    if (xs.length >= 10) {
      const mx = mean(xs), my = mean(ys); let c = 0, v = 0;
      for (let u = 0; u < xs.length; u++) { c += (xs[u]-mx)*(ys[u]-my); v += (xs[u]-mx)**2; }
      const b = v > 1e-6 ? c / v : 0;
      for (let u = 0; u < ks.length; u++) mAbsp[ks[u]][i] = Math.max(-4, Math.min(4, ys[u] - b * xs[u]));
    }
  }

  // Raw range-scaled sign-free CVD-vs-price mismatch (`z(CVD) - z(CLV)`? no, `cvd` already positive w/ `clv`!)
  const zCvd = ewmTriFromMat(mCvd);
  const zClv = ewmTriFromMat(mClv);
  const zBop = ewmTriFromMat(mBop);
  const zStl = ewmTriFromMat(mStl);
  const zVolz = ewmTriFromMat(mVolz);
  const zAbsp = ewmTriFromMat(mAbsp);
  const zWick = ewmTriFromMat(mWick);
  const zRet = ewmTriFromMat(mRet);

  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => { if (rvCache[k][i]>=0) return rvCache[k][i]; const pc=alts[k].pc, rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (pc[u-1]>0&&pc[u]>0) rs.push(Math.log(pc[u]/pc[u-1])); return (rvCache[k][i]=rs.length>=10?Math.max(0.015,std(rs)):0.05); };
  const btcRv20 = (i) => { const rs=[]; for (let u=Math.max(1,i-19);u<=i;u++) if (btc.pc[u-1]>0&&btc.pc[u]>0) rs.push(Math.log(btc.pc[u]/btc.pc[u-1])); return rs.length>=10?Math.max(0.01,std(rs)):0.03; };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25*tri[0][k][i] + 0.50*tri[1][k][i] + 0.25*tri[2][k][i]) : null;

  function run({ blend = [[zCvd, 1.0]], qFrac = 0.15, holdD = 7, zWtPow = 0.5, advPow = 0.25, lagD = 0, useFund = true, oneWayBps = 7, excludeSyms = null } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rets = [], pnlBySym = new Map();
    const sigFn = (k, i) => {
      let s = 0, ws = 0;
      for (const [tri, wt] of blend) { const v = evalTri(tri, k, i); if (v != null) { s += wt * v; ws += wt; } }
      return ws > 0 ? s / ws : null;
    };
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
          const pS=new Set(prevSlot.filter(l=>!l.closed&&l.w<0).map(l=>l.sym));
          const pL=new Set(prevSlot.filter(l=>!l.closed&&l.w>0).map(l=>l.sym));
          const kS=top.filter((x,idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPk(x));
          const kL=[...top].reverse().filter((x,idx)=>pL.has(x.s.sym)&&idx<bufK);
          const sSet=new Set(kS.map(x=>x.s.sym)), lSet=new Set(kL.map(x=>x.s.sym));
          sh=[...kS]; for (const x of top){ if (sh.length>=kPick) break; if (!sSet.has(x.s.sym)&&!isPk(x)){ sh.push(x); sSet.add(x.s.sym); } }
          lo=[...kL]; for (const x of [...top].reverse()){ if (lo.length>=kPick) break; if (!lSet.has(x.s.sym)&&!sSet.has(x.s.sym)){ lo.push(x); lSet.add(x.s.sym); } }
          sh=sh.slice(0,kPick); lo=lo.slice(0,kPick);
        } else { sh=top.filter(x=>!isPk(x)).slice(0,kPick); lo=top.slice(-kPick).reverse(); }
        const rw=(list)=>list.map(x=>(zWtPow===0?1:Math.pow(Math.max(0.1,Math.abs(x.v)),zWtPow))*(1/rv20(x.k,si))*Math.pow(Math.max(1,x.q7/1e6),advPow));
        const lR=rw(lo), sR=rw(sh), lS=lR.reduce((a,b)=>a+b,0), sS=sR.reduce((a,b)=>a+b,0), sl=1/holdD*gS, legs=[];
        lo.forEach((x,idx)=>{ const w=lS>0?0.5*sl*(lR[idx]/lS):0; if(w>0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        sh.forEach((x,idx)=>{ const w=sS>0?-0.5*sl*(sR[idx]/sS):0; if(w<0) legs.push({k:x.k,sym:x.s.sym,w,entry:x.s.pc[i],openI:i,closed:false}); });
        tranches[slot]=legs;
      } else tranches[slot]=[];
      const curW=new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym,(curW.get(l.sym)||0)+l.w);
      let to=0; for (const k of new Set([...tranches[slot].map(x=>x.sym)])) void k;
      if (i>=s0) rets.push({ raw, curW });
    }
    // Exact turnover calculation
    const out = [], prevW = new Map();
    for (const row of rets) {
      let to = 0; for (const k of new Set([...prevW.keys(), ...row.curW.keys()])) to += Math.abs((row.curW.get(k)||0)-(prevW.get(k)||0));
      prevW.clear(); for (const [k,v] of row.curW) prevW.set(k,v);
      out.push(row.raw - to * (oneWayBps / 10_000));
    }
    return { rets: out, pnlBySym };
  }

  console.log('=== 1. SOLO CANDIDATE PUZZLE PIECES (q15 7T, noBH, 7Y, M=1,920) ===');
  const rCvd = run({ blend: [[zCvd, 1]] });
  const ex10 = new Set([...rCvd.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
  summarize('BASE: CVD (noBH)', rCvd.rets, dsOut);
  const solos = [
    ['SOLO: CLV (wick abs)', zClv],
    ['SOLO: BOP (c-o)/(h-l)', zBop],
    ['SOLO: STL (CVD/logRange)', zStl],
    ['SOLO: ABSP (CVD ⊥ ret1)', zAbsp],
    ['SOLO: VOLZ (CVD*qv/adv20)', zVolz],
    ['SOLO: WICK (low-up wick)', zWick],
    ['SOLO: RET1 mom (control)', zRet],
  ];
  for (const [nm, tri] of solos) {
    const r = run({ blend: [[tri, 1]] });
    const s = summarize(nm, r.rets, dsOut);
    console.log(`     └─ corr(CVD) = ${pearson(rCvd.rets, r.rets).toFixed(3)}`);
  }

  console.log('\n=== 2. BLEND TEST ON `q15 7T noBH` (BOTH HALVES + L2 + PO + EX-10) ===');
  const blends = [
    ['CVD 100% (base)', [[zCvd, 1]]],
    ['CVD 85 / CLV 15', [[zCvd, 0.85], [zClv, 0.15]]],
    ['CVD 85 / BOP 15', [[zCvd, 0.85], [zBop, 0.15]]],
    ['CVD 85 / STL 15', [[zCvd, 0.85], [zStl, 0.15]]],
    ['CVD 85 / ABSP 15', [[zCvd, 0.85], [zAbsp, 0.15]]],
    ['CVD 85 / VOLZ 15', [[zCvd, 0.85], [zVolz, 0.15]]],
    ['CVD 85 / WICK 15', [[zCvd, 0.85], [zWick, 0.15]]],
    ['CVD 70 / CLV 15 / STL 15', [[zCvd, 0.70], [zClv, 0.15], [zStl, 0.15]]],
    ['CVD 70 / CLV 15 / VOLZ 15', [[zCvd, 0.70], [zClv, 0.15], [zVolz, 0.15]]],
    ['CVD 70 / CLV 15 / ABSP 15', [[zCvd, 0.70], [zClv, 0.15], [zAbsp, 0.15]]],
    ['CVD 70 / STL 15 / ABSP 15', [[zCvd, 0.70], [zStl, 0.15], [zAbsp, 0.15]]],
    ['CVD 60 / CLV 15 / STL 15 / VOLZ 10', [[zCvd, 0.60], [zClv, 0.15], [zStl, 0.15], [zVolz, 0.10]]],
    ['CVD 75 / BOP 15 / (-WICK) 10', [[zCvd, 0.75], [zBop, 0.15], [zWick, -0.10]]],
    ['CVD 85 / (-WICK) 15', [[zCvd, 0.85], [zWick, -0.15]]],
  ];
  for (const [nm, bl] of blends) {
    const r0 = run({ blend: bl });
    summarize(nm, r0.rets, dsOut);
    const l2 = computeDeflatedSharpeRatio(run({ blend: bl, lagD: 2 }).rets, { numTrials: M_TOTAL }).srAnn;
    const po = computeDeflatedSharpeRatio(run({ blend: bl, useFund: false }).rets, { numTrials: M_TOTAL }).srAnn;
    const ex = computeDeflatedSharpeRatio(run({ blend: bl, excludeSyms: ex10 }).rets, { numTrials: M_TOTAL }).srAnn;
    console.log(`     └─ L2:${l2.toFixed(2)} | PO:${po.toFixed(2)} | EX10:${ex.toFixed(2)}`);
  }

  // Build C3 (15%/4d vs 20%/2d) and T1 (BTC/ETH/SOL vs Liquid-10)
  const buildC3 = (brThr = 0.15, hold = 4) => {
    const rArr = new Float64Array(dsOut.length), actArr = new Uint8Array(dsOut.length); let epRem = 0, epSyms = [];
    for (let rel=0;rel<dsOut.length;rel++) {
      const i=s0+rel;
      if (epRem>0) {
        let er=0; for (const s of epSyms) { const p0=s.pc[i-1],p1=s.pc[i]; if (Number.isFinite(p0)&&p0>0&&Number.isFinite(p1)&&p1>0) er+=(1/epSyms.length)*Math.max(-0.99,Math.min(3,(p1/p0-1)-(s.fund[i]||0))); }
        rArr[rel]=0.5*er; actArr[rel]=1; epRem--; if (epRem===0) rArr[rel]-=0.5*0.0007;
      } else {
        let act=0, flush=0; const cand=[];
        for (const s of alts) if (s.pqv[i-1]>=3e6&&s.pc[i-1]>0&&s.pc[i-2]>0) { act++; const r24=s.pc[i-1]/s.pc[i-2]-1; if (r24<=-0.15) { flush++; cand.push({s,r24}); } }
        if (act>=15&&flush/act>=brThr) { cand.sort((a,b)=>a.r24-b.r24); epSyms=cand.slice(0,Math.min(6,cand.length)).map(x=>x.s); epRem=hold; rArr[rel]=-0.5*0.0007; actArr[rel]=1; }
      }
    }
    return { rArr, actArr };
  };
  const buildT1 = (syms, btcGate = false) => {
    const ms = syms.map(s => s==='BTCUSDT'?btc:bySym.get(s)).filter(Boolean);
    const rArr = new Float64Array(dsOut.length), wArr = new Float64Array(dsOut.length); let pT = 0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const i=s0+rel; let r=0, tot=0;
      let btcOk = true;
      if (btcGate && i >= 55) {
        let bs = 0, bo = 0; for (let u=i-50;u<i;u++) if (btc.pc[u]>0) { bs+=btc.pc[u]; bo++; }
        if (bo >= 40) btcOk = btc.pc[i-1] > bs / bo;
      }
      for (const m of ms) {
        if (i<55||!(m.pc[i-1]>0)||!(m.pc[i]>0)) continue;
        let sma=0, ok=0; for (let u=i-50;u<i;u++) if (m.pc[u]>0) { sma+=m.pc[u]; ok++; } if (ok<40) continue; sma/=ok;
        const rs=[]; for (let u=i-20;u<i;u++) if (m.pc[u-1]>0&&m.pc[u]>0) rs.push(Math.log(m.pc[u]/m.pc[u-1]));
        const rv=rs.length>=10?Math.max(0.01,std(rs)*Math.sqrt(365)):0.6;
        const w=(btcOk && m.pc[i-1]>sma)?Math.min(1/ms.length,(0.25/rv)/ms.length):0;
        tot+=w; r+=w*((m.pc[i]/m.pc[i-1]-1)-(m.fund[i]||0));
      }
      rArr[rel]=Number.isFinite(r)?r-Math.abs(tot-pT)*0.0005:0; wArr[rel]=tot; pT=tot;
    }
    return { rArr, wArr };
  };
  const buildU1 = (p1R, c3, t1, c3Cap=0.20, t1Cap=0.20) => {
    const out=[]; let prevP=1, prevC3=0, prevT1=0, prevT1Exp=0;
    for (let rel=0;rel<dsOut.length;rel++) {
      const c3Sc=prevC3>0?prevC3/0.5:0, t1Sc=prevT1>0&&prevT1Exp>0?Math.min(1,prevT1/prevT1Exp):0;
      const portRet=c3Sc*c3.rArr[rel]+t1Sc*t1.rArr[rel]+prevP*p1R[rel];
      const nextC3=c3.actArr[rel]?c3Cap:0, nextT1=Math.min(t1Cap,t1.wArr[rel]), nextP=Math.max(0,1-nextC3-nextT1);
      out.push(portRet - Math.abs(nextP-prevP)*0.0007 - (nextC3!==prevC3?c3Cap*0.0007:0));
      prevP=nextP; prevC3=nextC3; prevT1=nextT1; prevT1Exp=t1.wArr[rel];
    }
    return out;
  };
  const c3_15_4 = buildC3(0.15, 4), c3_20_2 = buildC3(0.20, 2), c3_20_4 = buildC3(0.20, 4);
  const t1_3 = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT'], false);
  const t1_10 = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'], false);
  const t1_10g = buildT1(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'], true);

  console.log('\n=== 3. SLEEVE ARCHITECTURE PUZZLE (SUPER-G BASELINE vs C3v2 / T1v2 / MULTI-HORIZON / VOL-TARGET) ===');
  const blG = [[zCvd, 0.85], [zClv, 0.15]];
  const p15G = run({ blend: blG, qFrac: 0.15, holdD: 7 }).rets;
  const p10_3G = run({ blend: blG, qFrac: 0.10, holdD: 3 }).rets;
  const p10_5G = run({ blend: blG, qFrac: 0.10, holdD: 5 }).rets;
  const p12_7G = run({ blend: blG, qFrac: 0.12, holdD: 7 }).rets;
  const ens2G = p15G.map((x,i)=>0.5*x+0.5*p10_3G[i]);
  const ens3G = p15G.map((x,i)=>(x+p10_5G[i]+p10_3G[i])/3);
  const ens3bG = p12_7G.map((x,i)=>(x+p10_5G[i]+p10_3G[i])/3);
  const p15G_L2 = run({ blend: blG, qFrac: 0.15, holdD: 7, lagD: 2 }).rets;
  const p10_3G_L2 = run({ blend: blG, qFrac: 0.10, holdD: 3, lagD: 2 }).rets;
  const p10_5G_L2 = run({ blend: blG, qFrac: 0.10, holdD: 5, lagD: 2 }).rets;
  const ens2G_L2 = p15G_L2.map((x,i)=>0.5*x+0.5*p10_3G_L2[i]);
  const ens3G_L2 = p15G_L2.map((x,i)=>(x+p10_5G_L2[i]+p10_3G_L2[i])/3);

  const superG = buildU1(ens2G, c3_15_4, t1_3, 0.20, 0.20);
  summarize('SUPER-G (base 20/20, C3 15/4, T1-3)', superG, dsOut);
  summarize('SUPER-G L2 [S3]', buildU1(ens2G_L2, c3_15_4, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: C3 br20/2d + T1-3', buildU1(ens2G, c3_20_2, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: C3 br20/4d + T1-3', buildU1(ens2G, c3_20_4, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: C3 br15/4d + T1-10', buildU1(ens2G, c3_15_4, t1_10, 0.20, 0.20), dsOut);
  summarize('PUZZLE: C3 br15/4d + T1-10(BTC>50)', buildU1(ens2G, c3_15_4, t1_10g, 0.20, 0.20), dsOut);
  summarize('PUZZLE: 3-hor ENS(q15/7+q10/5+q10/3)', buildU1(ens3G, c3_15_4, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: 3-hor ENS L2 [S3]', buildU1(ens3G_L2, c3_15_4, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: 3-hor ENS(q12/7+q10/5+q10/3)', buildU1(ens3bG, c3_15_4, t1_3, 0.20, 0.20), dsOut);
  summarize('PUZZLE: PURE ENS2(q15/7+q10/3) noC3T1', ens2G, dsOut);
  summarize('PUZZLE: PURE ENS3(7/5/3) noC3T1', ens3G, dsOut);
  summarize('PUZZLE: PURE ENS2 + C3=15/T1=15', buildU1(ens2G, c3_15_4, t1_3, 0.15, 0.15), dsOut);

  // Realized-vol throttle (<=1.0x, strictly causal lag-1!) on SUPER-G
  for (const vt of [0.20, 0.25, 0.30]) {
    const throttled = [];
    for (let i = 0; i < superG.length; i++) {
      const win = superG.slice(Math.max(0, i - 30), i);
      const rv = win.length >= 15 ? Math.max(0.05, std(win) * Math.sqrt(365)) : vt;
      throttled.push(superG[i] * Math.min(1.0, vt / rv));
    }
    summarize(`PUZZLE: SUPER-G VolCap ${(vt*100).toFixed(0)}% (<=1x)`, throttled, dsOut);
  }
  console.log('=== PHASE 12 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
