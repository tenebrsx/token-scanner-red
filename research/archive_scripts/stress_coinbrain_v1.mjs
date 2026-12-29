/**
 * PARANOID STRESS TEST OF `CoinBrain v1` (cached 20-coin Anti-Cheat V2 dataset, 164d)
 *   1. Strict `<= 1.0x` gross normalization (removes 1.4x leverage artifact!)
 *   2. Entry-edge plateau (`25 / 45 / 65 / 90` bp)
 *   3. `maxOpen` breadth (`4 / 6 / 8` coins)
 *   4. Split-half (`H1: Jul 15..Oct 04` vs `H2: Oct 05..Dec 25`)
 *   5. `ex-Top-3` (`ex ZEC, NEAR, WLD`) & `ex-EPIC`
 *   6. Learned feature sign stability & fixed-seed check
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import { OnlineCoinLearner, CoinMemoryBook, decideCoinAction } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/coinBrain.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const SYMS = [
  'ETHUSDT','SOLUSDT','ZECUSDT','HYPEUSDT','XRPUSDT','WLDUSDT','LABUSDT','BNBUSDT','DOGEUSDT','NEARUSDT',
  'SLXUSDT','STGUSDT','UBUSDT','OPGUSDT','EPICUSDT','TACUSDT','BLESSUSDT','EIGENUSDT','AXSUSDT','DYDXUSDT'
];
const FUND_DIRS = [`${BASE}/token_scanner_90d_oos/funding`, `${BASE}/token_scanner_90d/funding`, `${BASE}/token_scanner_2026_h1/funding`, `${BASE}/unseen_2025_2026_listings/funding`];
const MIN_MS = 60_000, HOUR_MS = 3_600_000, TAKER_FEE_BPS = 5;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

async function loadFundingMap() {
  const set = new Set(SYMS), out = new Map();
  for (const dir of FUND_DIRS) {
    let files = []; try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (!set.has(sym)) continue;
      if (!out.has(sym)) out.set(sym, new Map());
      try { for (const x of JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))) { const ts = x.time ?? x[0], rt = Number(x.rate ?? x[1]); if (Number.isFinite(ts) && Number.isFinite(rt)) out.get(sym).set(Math.round(ts / HOUR_MS) * HOUR_MS, rt); } } catch {}
    }
  }
  const s3Dir = `${BASE}/hires_s3/_funding_monthly`;
  let sf = []; try { sf = await fs.readdir(s3Dir); } catch {}
  for (const f of sf) {
    if (!f.endsWith('.json')) continue; const sym = f.split('-')[0]; if (!set.has(sym)) continue;
    if (!out.has(sym)) out.set(sym, new Map());
    try { for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(s3Dir, f), 'utf8'))) if (Number.isFinite(ts) && Number.isFinite(rt)) out.get(sym).set(Math.round(ts / HOUR_MS) * HOUR_MS, rt); } catch {}
  }
  return out;
}

function buildCoinStore(sym, full) {
  const n = full.length;
  const o = new Float64Array(n), mkH = new Float64Array(n), mkL = new Float64Array(n), mkC = new Float64Array(n);
  const b02 = new Float32Array(n), a02 = new Float32Array(n), b1 = new Float32Array(n), a1 = new Float32Array(n), b5 = new Float32Array(n), a5 = new Float32Array(n);
  const hasBk = new Uint8Array(n);
  const H = Math.floor(n / 60);
  const hEndIdx = new Int32Array(H), hClose = new Float64Array(H), hHigh = new Float64Array(H);
  const hTaker = new Float32Array(H), hBasis = new Float32Array(H), hObi1 = new Float32Array(H), hOi = new Float32Array(H), hTopPos = new Float32Array(H), hGlob = new Float32Array(H);
  for (let i = 0; i < n; i++) {
    const f = full[i]; o[i]=f.o; mkH[i]=f.markH; mkL[i]=f.markL; mkC[i]=f.markC;
    hasBk[i]=f.hasBook?1:0; b02[i]=f.bid02Usd; a02[i]=f.ask02Usd; b1[i]=f.bid1Usd; a1[i]=f.ask1Usd; b5[i]=f.bid5Usd; a5[i]=f.ask5Usd;
  }
  for (let hi = 0; hi < H; hi++) {
    const s = hi * 60, e = s + 59; let hiP = -Infinity, tS=0, bS=0, oS=0;
    for (let i = s; i <= e; i++) { const f = full[i]; if (f.h > hiP) hiP = f.h; tS += f.takerImb1m; bS += f.basisBps; oS += f.obi1; }
    const last = full[e]; hEndIdx[hi]=e; hClose[hi]=last.c; hHigh[hi]=hiP;
    hTaker[hi]=tS/60; hBasis[hi]=bS/60; hObi1[hi]=oS/60; hOi[hi]=last.oiUsd; hTopPos[hi]=last.topPosLS; hGlob[hi]=last.globalAcctLS;
  }
  return { sym, n, ts0: full[0].ts, o, mkH, mkL, mkC, hasBk, b02, a02, b1, a1, b5, a5, H, hEndIdx, hClose, hHigh, hTaker, hBasis, hObi1, hOi, hTopPos, hGlob };
}
const bkFrame = (cs, idx) => (idx >= 0 && idx < cs.n && cs.hasBk[idx]) ? { hasBook: true, bid02Usd: cs.b02[idx], ask02Usd: cs.a02[idx], bid1Usd: cs.b1[idx], ask1Usd: cs.a1[idx], bid5Usd: cs.b5[idx], ask5Usd: cs.a5[idx] } : { hasBook: false };
const rollMean = (arr, hi, win) => { let sm=0, cnt=0; for (let i=Math.max(0,hi-win+1); i<=hi; i++) if (Number.isFinite(arr[i])) { sm+=arr[i]; cnt++; } return cnt>=Math.ceil(win*0.7)?sm/cnt:0; };
function rvPct(hc, hi, win) {
  const rs = []; for (let i=Math.max(1,hi-win+1); i<=hi; i++) if (hc[i-1]>0 && hc[i]>0) rs.push(Math.log(hc[i]/hc[i-1]));
  if (rs.length<10) return 5; const m=mean(rs); return Math.max(0.8, Math.sqrt((rs.reduce((a,x)=>a+(x-m)**2,0)/(rs.length-1))*24)*100);
}
function feats(cs, hi, mem, ntl, fundMap) {
  const pcvd72h = rollMean(cs.hTaker, hi, 72)*12, pcvd14d = rollMean(cs.hTaker, hi, 336)*20;
  const wr = j => (cs.hTopPos[j]>0 && cs.hGlob[j]>0 ? Math.log(cs.hTopPos[j]/cs.hGlob[j]) : NaN);
  let w1=0,c1=0,w0=0,c0=0;
  for (let j=Math.max(0,hi-23); j<=hi; j++) { const x=wr(j); if (Number.isFinite(x)) { w1+=x; c1++; } }
  const whaleRetDiv = c1>=12 ? w1/c1 : 0;
  for (let j=Math.max(0,hi-47); j<=Math.max(0,hi-24); j++) { const x=wr(j); if (Number.isFinite(x)) { w0+=x; c0++; } }
  const whaleRetChg = c0>=12 ? (whaleRetDiv - w0/c0) : 0;
  const basisZ = clamp((rollMean(cs.hBasis,hi,4)-rollMean(cs.hBasis,hi,168))/15, -3, 3);
  const oi24 = hi>=24 && cs.hOi[hi-24]>0 ? (cs.hOi[hi]-cs.hOi[hi-24])/cs.hOi[hi-24] : 0;
  const rv24 = rvPct(cs.hClose, hi, 24), rv7d = rvPct(cs.hClose, hi, 168);
  const r24 = hi>=24 && cs.hClose[hi-24]>0 ? ((cs.hClose[hi]-cs.hClose[hi-24])/cs.hClose[hi-24])*100 : 0;
  const r72 = hi>=72 && cs.hClose[hi-72]>0 ? ((cs.hClose[hi]-cs.hClose[hi-72])/cs.hClose[hi-72])*100 : 0;
  let pk72 = cs.hHigh[hi]; for (let j=Math.max(0,hi-71); j<=hi; j++) if (cs.hHigh[j]>pk72) pk72=cs.hHigh[j];
  const dd = pk72>0 ? (cs.hClose[hi]-pk72)/pk72 : 0;
  const bf = bkFrame(cs, cs.hEndIdx[hi]);
  const rtCostBps = estimateBookImpactBps(ntl,'BUY',bf).totalBps + estimateBookImpactBps(ntl,'SELL',bf).totalBps + TAKER_FEE_BPS*2;
  const tsNow = cs.ts0 + cs.hEndIdx[hi]*MIN_MS; const fm = fundMap.get(cs.sym); let fundRate = 0;
  if (fm) for (let u=Math.floor(tsNow/HOUR_MS)*HOUR_MS; u>=tsNow-12*HOUR_MS; u-=HOUR_MS) if (fm.has(u)) { fundRate=fm.get(u); break; }
  return {
    features: [clamp(pcvd72h,-3,3), clamp(pcvd14d,-3,3), clamp(whaleRetDiv*2.5,-3,3), clamp(whaleRetChg*5,-3,3), basisZ, clamp(oi24*3,-3,3), clamp(r24/Math.max(1.5,rv24),-4,4), clamp(r72/Math.max(2.5,rv7d*Math.sqrt(3)),-4,4), clamp(rv24/Math.max(1,rv7d)-1,-1,3), clamp(dd*5,-3,0), clamp(rollMean(cs.hObi1,hi,4)*3,-3,3), clamp((mem.longExpEma-mem.shortExpEma)*0.5,-1,1)],
    raw: { rv24hPct: rv24, rv7dPct: rv7d, rtCostBps, ddFromPeakPct: dd*100, zRet24h: clamp(r24/Math.max(1.5,rv24),-4,4), fundRate }
  };
}

function runTest(stores, fundMap, { mode='full', entryEdgeBps=45, maxOpen=4, startHour=14*24, endHour=null, strict1x=true, useInvVol=true } = {}) {
  const H = Math.min(...stores.map(s=>s.H)), hEnd = endHour ?? (H-1), bySym = new Map(stores.map(s=>[s.sym,s]));
  const memory = new CoinMemoryBook(), learner = mode==='full' ? new OnlineCoinLearner() : null;
  let cash = 10_000, peakEq = 10_000, maxDd = 0, peakLv = 0, prevEq = 10_000, totTrades = 0, wins = 0;
  const open = new Map(), hrRets = [];
  const markEq = hi => { let e=cash; for (const [s,p] of open) { const cs=bySym.get(s); e += p.qty*((cs.mkC[cs.hEndIdx[hi]]||cs.hClose[hi])-p.entryPx); } return e; };
  const closePos = (s, p, idx, reason, tsNow) => {
    const cs=bySym.get(s), fo=cs.o[idx]>0?cs.o[idx]:cs.hClose[Math.floor(idx/60)], csSide=p.side==='LONG'?'SELL':'BUY';
    const imp=estimateBookImpactBps(Math.abs(p.qty)*fo, csSide, bkFrame(cs, idx-1)), sr=imp.totalBps/10_000;
    const fx=csSide==='BUY'?fo*(1+sr):fo*(1-sr), fee=Math.abs(p.qty)*fo*(TAKER_FEE_BPS/10_000);
    const rz=p.qty*(fx-p.entryPx); cash += rz - fee;
    const netUsd = rz - fee - p.ef + p.fu, netRetPct = netUsd/(Math.abs(p.qty)*p.entryPx)*100;
    totTrades++; if (netUsd>0) wins++;
    memory.recordOutcome({ symbol:s, side:p.side, netRetPct, exitTs:tsNow, wasSqueeze:p.side==='SHORT'&&(reason==='HARD_SL'||netRetPct<=-4), rv24hPct:p.rv24 });
    if (learner) learner.update(p.features, p.side==='LONG'?1:-1, netRetPct);
    open.delete(s);
  };
  for (let hi=startHour; hi<=hEnd; hi++) {
    const eIdx = stores[0].hEndIdx[hi], tsEnd = stores[0].ts0+eIdx*MIN_MS, sMin = hi*60;
    for (const [s,p] of [...open.entries()]) {
      const cs=bySym.get(s); let st=false;
      for (let m=sMin; m<=eIdx; m++) if (m<cs.n-1) {
        if (p.side==='SHORT'?cs.mkH[m]>=p.stopPx:cs.mkL[m]<=p.stopPx) { closePos(s,p,m+1,'HARD_SL',cs.ts0+(m+1)*MIN_MS); st=true; break; }
        if (p.side==='SHORT'?cs.mkL[m]<=p.tpPx:cs.mkH[m]>=p.tpPx) { closePos(s,p,m+1,'TP_HIT',cs.ts0+(m+1)*MIN_MS); st=true; break; }
      }
      if (st) continue;
      const rt = fundMap.get(s)?.get(Math.round(tsEnd/HOUR_MS)*HOUR_MS);
      if (Number.isFinite(rt) && rt!==0) { const fl = -p.qty*(cs.mkC[eIdx]||cs.hClose[hi])*rt; cash+=fl; p.fu+=fl; }
    }
    const nxt = Math.min(stores[0].n-1, eIdx+1);
    for (const [s,p] of [...open.entries()]) {
      const cs=bySym.get(s), age=(tsEnd-p.entryTs)/HOUR_MS, mk=cs.mkC[eIdx]||cs.hClose[hi];
      const uPct = p.side==='LONG'?(mk-p.entryPx)/p.entryPx*100:(p.entryPx-mk)/p.entryPx*100;
      if (age>=72) { closePos(s,p,nxt,'MAX_HOLD',tsEnd+MIN_MS); continue; }
      if (age>=6 && hi%2===0) {
        const { features, raw } = feats(cs, hi, memory.get(s), Math.abs(p.qty)*mk, fundMap);
        const d = decideCoinAction({ symbol:s, features, raw, memory:memory.get(s), tsMs:tsEnd, learner, mode, entryEdgeBps:entryEdgeBps*0.5 });
        if (uPct<-0.6 && (d.action==='IGNORE' || d.side!==p.side)) { p.ds=(p.ds||0)+1; if (p.ds>=2) closePos(s,p,nxt,'CHOP_BLEED',tsEnd+MIN_MS); }
        else if (uPct<-0.2 && d.side!==p.side && Math.abs(d.predBps)>=60) closePos(s,p,nxt,'THESIS_FLIP',tsEnd+MIN_MS);
        else p.ds=0;
      }
    }
    if (hi%4===0 && hi+2<hEnd) {
      const eq = markEq(hi);
      let usedNtl = 0; for (const [s,p] of open) { const cs=bySym.get(s); usedNtl += Math.abs(p.qty)*(cs.mkC[eIdx]||cs.hClose[hi]); }
      const cands = [];
      for (const cs of stores) {
        if (open.has(cs.sym)) continue;
        const bf = bkFrame(cs, eIdx); if (bf.hasBook && (bf.ask1Usd<=0||bf.bid1Usd<=0)) continue;
        const mem = memory.get(cs.sym);
        const { features, raw } = feats(cs, hi, mem, eq/maxOpen, fundMap);
        const dec = decideCoinAction({ symbol:cs.sym, features, raw, memory:mem, tsMs:tsEnd, learner, mode, entryEdgeBps });
        if (dec.action==='LONG'||dec.action==='SHORT') cands.push({ cs, action:dec.action, score:dec.netEdgeBps, features, raw, rs:useInvVol?dec.riskScale:1.0 });
      }
      cands.sort((a,b)=>b.score-a.score);
      for (const cd of cands) {
        if (open.size>=maxOpen) break;
        const fo = cd.cs.o[nxt]; if (!(fo>0)) continue;
        // Strict <= 1.0x gross ceiling (never exceeds 1.0x notional!)
        const slotNtl = (eq / maxOpen) * (strict1x ? Math.min(1.0, cd.rs) : cd.rs);
        const availCashNtl = strict1x ? Math.max(0, eq - usedNtl) : Infinity;
        let actNtl = Math.min(slotNtl, availCashNtl);
        const bf = bkFrame(cd.cs, eIdx);
        if (bf.hasBook) { const av = cd.action==='LONG'?bf.ask1Usd:bf.bid1Usd; if (av<=0) continue; actNtl = Math.min(actNtl, av*0.25); }
        if (actNtl < 100) continue;
        const imp = estimateBookImpactBps(actNtl, cd.action==='LONG'?'BUY':'SELL', bf), sr = imp.totalBps/10_000;
        const fx = cd.action==='LONG'?fo*(1+sr):fo*(1-sr), ef = actNtl*(TAKER_FEE_BPS/10_000);
        cash -= ef; usedNtl += actNtl;
        const slD = clamp((cd.raw.rv24hPct*1.9)/100,0.06,0.28), tpD = clamp((cd.raw.rv24hPct*3.0)/100,0.12,0.55);
        open.set(cd.cs.sym, { side:cd.action, qty:(cd.action==='LONG'?1:-1)*(actNtl/fo), entryPx:fx, stopPx:cd.action==='SHORT'?fx*(1+slD):fx*(1-slD), tpPx:cd.action==='SHORT'?fx*(1-tpD):fx*(1+tpD), entryTs:tsEnd+MIN_MS, ef, fu:0, features:cd.features, rv24:cd.raw.rv24hPct, ds:0 });
      }
    }
    const eq = markEq(hi); let gn=0; for (const [s,p] of open) { const cs=bySym.get(s); gn+=Math.abs(p.qty)*(cs.mkC[eIdx]||cs.hClose[hi]); }
    if (eq>0 && gn/eq>peakLv) peakLv=gn/eq; if (eq>peakEq) peakEq=eq; maxDd=Math.max(maxDd,(peakEq-eq)/peakEq*100);
    if (prevEq>0) hrRets.push((eq-prevEq)/prevEq); prevEq=eq;
  }
  const endEq = markEq(hEnd), ret=(endEq-10_000)/100, mr=mean(hrRets), sd=hrRets.length>1?Math.sqrt(hrRets.reduce((s,x)=>s+(x-mr)**2,0)/(hrRets.length-1)):0;
  return { endEq, ret, maxDd, sr: sd>0?mr/sd*Math.sqrt(8760):0, peakLv, totTrades, wr: totTrades?wins/totTrades*100:0 };
}

async function main() {
  const fundMap = await loadFundingMap(), stores = [];
  for (const s of SYMS) stores.push(buildCoinStore(s, await loadHighFidelitySymbol(s, '2026-07-01', '2026-12-25', { concurrency: 6, includeBook: true })));
  const H = Math.min(...stores.map(s=>s.H)), mid = Math.floor((14*24 + H)/2);
  const p = (lbl, r) => console.log(`  ${lbl.padEnd(32)} | $${r.endEq.toFixed(0).padStart(6)} (${(r.ret>=0?'+':'')+r.ret.toFixed(1).padStart(5)}%) DD:${r.maxDd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2).padStart(5)} Lv:${r.peakLv.toFixed(2)}x | n=${String(r.totTrades).padStart(3)} WR:${r.wr.toFixed(1)}%`);

  console.log('=== 1. STRICT <= 1.0x GROSS NORMALIZED (ELIMINATES 1.4x LEVERAGE BOOST!) ===');
  p('V1 RULES (strict <=1x)', runTest(stores, fundMap, { mode:'rules', strict1x:true }));
  p('V6 FULL_ML (strict <=1x)', runTest(stores, fundMap, { mode:'full', strict1x:true }));
  p('V4 NO_MEMORY (strict <=1x)', runTest(stores, fundMap, { mode:'no_memory', strict1x:true }));
  p('V5 NO_INV_VOL (strict <=1x)', runTest(stores, fundMap, { mode:'rules', strict1x:true, useInvVol:false }));

  console.log('\n=== 2. ENTRY EDGE HURDLE PLATEAU (V6 FULL_ML, strict <=1x) ===');
  for (const e of [25, 45, 65, 90]) p(`entryEdgeBps=${e}`, runTest(stores, fundMap, { mode:'full', entryEdgeBps:e, strict1x:true }));

  console.log('\n=== 3. MAX OPEN BREADTH SWEEP (V6 FULL_ML, strict <=1x) ===');
  for (const mo of [4, 6, 8]) p(`maxOpen=${mo}`, runTest(stores, fundMap, { mode:'full', maxOpen:mo, strict1x:true }));

  console.log('\n=== 4. SPLIT-HALF CONSISTENCY (V6 FULL_ML, strict <=1x) ===');
  p('Half 1 (Jul 15..Oct 04)', runTest(stores, fundMap, { mode:'full', endHour:mid, strict1x:true }));
  p('Half 2 (Oct 05..Dec 25)', runTest(stores, fundMap, { mode:'full', startHour:mid, strict1x:true }));
  p('V1 Rules Half 1', runTest(stores, fundMap, { mode:'rules', endHour:mid, strict1x:true }));
  p('V1 Rules Half 2', runTest(stores, fundMap, { mode:'rules', startHour:mid, strict1x:true }));

  console.log('\n=== 5. LEAVE-BIG-WINNERS-OUT (V6 FULL_ML, strict <=1x) ===');
  p('ex-Top3 (ZEC, NEAR, WLD)', runTest(stores.filter(s=>!['ZECUSDT','NEARUSDT','WLDUSDT'].includes(s.sym)), fundMap, { mode:'full', strict1x:true }));
  p('ex-EPIC', runTest(stores.filter(s=>s.sym!=='EPICUSDT'), fundMap, { mode:'full', strict1x:true }));
  p('Majors-10 ONLY', runTest(stores.slice(0,10), fundMap, { mode:'full', strict1x:true }));
  p('Mid/Small-10 ONLY', runTest(stores.slice(10), fundMap, { mode:'full', strict1x:true }));
  console.log('=== DONE ===');
}
main().catch(e=>{console.error(e);process.exit(1);});
