/**
 * PHASE 3C — PARANOID TORTURE TEST OF PHASE 3A WINNERS (`EWM`, `BUFFER`, `BTC BETA-HEDGE`, `PCVD+CARRY`)
 * Checks:
 *   1. EWM half-life plateau (hl = 3, 5, 7, 10, 14, 20, 28) on lag+0d, lag+2d [S3], and PRICE-ONLY
 *   2. Combined stack: EWM(10) + BUFFER(q25) + BTC_BETA_HEDGE (<=1.0x)
 *   3. PCVD + CARRY plateau (w = 0.00..0.35) on q10 3T AND q15 7T under lag+2d, PRICE-ONLY, and 50bp/100bp RT
 *   4. Concentration check: ex-Top-5 / ex-Top-10 for winners
 *   5. Clean sub-windows: PRE4Y (21-04..25-06), 12M (25-07..26-06), 5M HO (26-07..26-11)
 *   6. All-weather 50/50 ensemble (q15 7T + q10 3T) with winning stack
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1240;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function summarize(name, arr, ds, iPreEnd, avgTo = 0) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i]));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const preSR = computeDeflatedSharpeRatio(arr.slice(0, iPreEnd), { numTrials: 1 }).srAnn;
  const oosSR = computeDeflatedSharpeRatio(arr.slice(iPreEnd), { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} (${preSR.toFixed(2)}/${oosSR.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, avgTo };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01'), iPreRel = dayIdx.get('2025-07-01') - s0;
  const dsOut = days.slice(s0);

  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.round(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json',''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f),'utf8'))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fl=[]; try { fl=await fs.readdir(path.join(dir,'funding')); } catch { continue; } for (const f of fl) { if (!f.endsWith('.json')) continue; const s=f.replace('.json',''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir,'funding',f),'utf8'))) addF(s, x.time, Number(x.rate)); } catch {} } }

  let btc = null;
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; ph[i]=r[2]; pc[i]=r[4]; pqv[i]=r[5]; if (r[5]>0) cvd[i]=(2*r[7]-r[5])/r[5]; if (i<firstP) firstP=i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    const obj = { sym: s, pc, ph, pqv, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  const cvdRank = alts.map(() => new Float32Array(D).fill(NaN));
  const carryRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = [], cvals = [];
    for (let k = 0; k < alts.length; k++) {
      if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) {
        vals.push([alts[k].cvd[i], k]);
        cvals.push([-alts[k].fund[i], k]);
      }
    }
    if (vals.length >= 10) {
      vals.sort((a, b) => a[0] - b[0]); for (let j = 0; j < vals.length; j++) cvdRank[vals[j][1]][i] = j / (vals.length - 1);
      cvals.sort((a, b) => a[0] - b[0]); for (let j = 0; j < cvals.length; j++) carryRank[cvals[j][1]][i] = j / (cvals.length - 1);
    }
  }

  const sigEwm = (hl, carryW = 0) => {
    const decay = 1 - (1 - Math.exp(-Math.LN2 / hl));
    return (s, i) => {
      const rk = cvdRank[altIdx.get(s.sym)];
      const crk = carryRank[altIdx.get(s.sym)];
      let num = 0, den = 0, cnt = 0, cnum = 0, cden = 0;
      const maxD = Math.min(60, Math.ceil(hl * 4));
      for (let d = 0; d < maxD; d++) {
        const k = i - d; if (k < 0) break;
        const w = Math.pow(decay, d);
        if (Number.isFinite(rk[k])) { num += w * rk[k]; den += w; cnt++; }
        if (carryW > 0 && d < 10 && Number.isFinite(crk[k])) { cnum += crk[k]; cden++; }
      }
      if (cnt < Math.max(5, Math.min(14, hl))) return null;
      const p = num / den;
      if (carryW > 0 && cden >= 4) return (1 - carryW) * p + carryW * (cnum / cden);
      return p;
    };
  };
  const rv20 = (s, i) => {
    const rets = []; for (let k = Math.max(1, i - 19); k <= i; k++) if (s.pc[k-1] > 0 && s.pc[k] > 0) rets.push(Math.log(s.pc[k] / s.pc[k-1]));
    return rets.length >= 10 ? Math.max(0.015, std(rets)) : 0.05;
  };
  const beta30 = (s, i) => {
    if (!btc) return 1; const xs=[], ys=[];
    for (let k = Math.max(1, i - 29); k <= i; k++) if (btc.pc[k-1]>0 && btc.pc[k]>0 && s.pc[k-1]>0 && s.pc[k]>0) { xs.push(btc.pc[k]/btc.pc[k-1]-1); ys.push(s.pc[k]/s.pc[k-1]-1); }
    if (xs.length < 15) return 1; const mx=mean(xs), my=mean(ys); let cov=0, vx=0; for (let u=0;u<xs.length;u++) { cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; }
    return vx > 1e-8 ? Math.max(0, Math.min(3, cov / vx)) : 1;
  };

  function runSim(nm, { hl=10, carryW=0, qFrac=0.15, holdD=7, linWt=true, peakDef=true, bufferQ=null, betaHedge=false, lagD=0, feeBps=7, useFund=true, excludeSyms=null } = {}) {
    const sigFn = sigEwm(hl, carryW);
    const chopFn = sigEwm(hl, 0);
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map(), pnlBySym = new Map();
    let toSum = 0, toDays = 0;

    for (let i = 45; i < D; i++) {
      const si = i - lagD;
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') {
          const p0 = btc.pc[i-1], p1 = btc.pc[i];
          if (p0 > 0 && p1 > 0) raw += leg.w * (p1 / p0 - 1 - (useFund ? (btc.fund[i]||0) : 0));
          continue;
        }
        const s = bySym.get(leg.sym), p0 = s.pc[i-1], p1 = s.pc[i], hi = s.ph[i]; if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * 1.60) {
          dp = leg.w * (Math.max(leg.entry * 1.65, p0) / p0 - 1); leg.closed = true;
        } else if (p1 > 0 && i - leg.openI >= 1) {
          const rk = chopFn(s, si);
          const uRet = leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) { dp = leg.w * (p1 / p0 - 1); leg.closed = true; }
          else dp = leg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        pnlBySym.set(leg.sym, (pnlBySym.get(leg.sym)||0) + dp + df);
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (const s of alts) {
        if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 5_000_000) continue;
        let q7 = 0; for (let k = si-6; k <= si; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = sigFn(s, si); if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, 75), nextTr = [];
      const grossScale = btc ? Math.min(1.0, 0.04 / Math.max(0.01, rv20(btc, si))) : 1.0;

      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        const isPeak = (x) => { if (!peakDef) return false; let pk = x.s.pc[si]; for (let u=Math.max(0,si-20); u<=si; u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0 && x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (bufferQ != null && prevSlot.length) {
          const bufK = Math.max(k + 1, Math.floor(top.length * bufferQ));
          const prevS = new Set(prevSlot.filter(l => !l.closed && l.w < 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const prevL = new Set(prevSlot.filter(l => !l.closed && l.w > 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const keptS = top.filter((x, idx) => prevS.has(x.s.sym) && idx < bufK && !isPeak(x));
          const keptL = [...top].reverse().filter((x, idx) => prevL.has(x.s.sym) && idx < bufK);
          const kSSet = new Set(keptS.map(x => x.s.sym)), kLSet = new Set(keptL.map(x => x.s.sym));
          shorts = [...keptS, ...top.filter(x => !kSSet.has(x.s.sym) && !isPeak(x)).slice(0, Math.max(0, k - keptS.length))].slice(0, k);
          longs = [...keptL, ...[...top].reverse().filter(x => !kLSet.has(x.s.sym)).slice(0, Math.max(0, k - keptL.length))].slice(0, k);
          shorts.sort((a, b) => a.v - b.v); longs.sort((a, b) => b.v - a.v);
        } else {
          shorts = top.filter(x => !isPeak(x)).slice(0, k);
          longs = [...top].reverse().slice(0, k);
        }
        const assign = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => (linWt ? (list.length - idx) : 1) * (1 / rv20(x.s, si)));
          const sm = raws.reduce((a, b) => a + b, 0);
          list.forEach((x, idx) => nextTr.push({ sym: x.s.sym, w: sign * (0.5 * grossScale / holdD) * (raws[idx] / sm), entry: x.s.pc[i], openI: i, closed: false }));
        };
        assign(shorts, -1); assign(longs, 1);

        if (betaHedge && btc) {
          let netB = 0; for (const l of nextTr) netB += l.w * beta30(bySym.get(l.sym), si);
          const hedgeW = Math.max(-0.25 / holdD, Math.min(0.25 / holdD, -netB));
          if (Math.abs(hedgeW) > 1e-4) {
            const gNow = nextTr.reduce((a, l) => a + Math.abs(l.w), 0) + Math.abs(hedgeW);
            const sc = gNow > (grossScale / holdD) ? (grossScale / holdD) / gNow : 1;
            for (const l of nextTr) l.w *= sc;
            nextTr.push({ sym: 'BTCUSDT', w: hedgeW * sc, entry: btc.pc[i], openI: i, closed: false });
          }
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym)||0) + leg.w);
      let to = 0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      if (i >= s0) { rets.push(raw - to * (feeBps / 10_000)); toSum += to; toDays++; }
    }
    return { ...summarize(nm, rets, dsOut, iPreRel, toDays ? toSum / toDays : 0), pnlBySym };
  }

  console.log('=== 1. EWM HALF-LIFE PLATEAU (q15 7T, lag+0d vs lag+2d [S3] vs PRICE-ONLY) ===');
  for (const hl of [3, 5, 7, 10, 14, 20, 28]) runSim(`EWM(hl=${String(hl).padStart(2)}d) lag+0d`, { hl });
  console.log('  --- lag+2d [S3 live delay] ---');
  for (const hl of [5, 7, 10, 14, 20]) runSim(`EWM(hl=${String(hl).padStart(2)}d) lag+2d [S3]`, { hl, lagD: 2 });
  console.log('  --- PRICE-ONLY (0% funding) ---');
  for (const hl of [5, 7, 10, 14, 20]) runSim(`EWM(hl=${String(hl).padStart(2)}d) PRICE-ONLY`, { hl, useFund: false });

  console.log('\n=== 2. FULL SMART STACK: EWM(10) + BUFFER(q25) + BTC_BETA_HEDGE ===');
  const sBase = runSim('EWM10 solo (q15 7T)', { hl: 10 });
  const sBuf = runSim('EWM10 + BUF q25', { hl: 10, bufferQ: 0.25 });
  const sHdg = runSim('EWM10 + BETA_HEDGE', { hl: 10, betaHedge: true });
  const sAll = runSim('EWM10 + BUF q25 + BETA_HEDGE', { hl: 10, bufferQ: 0.25, betaHedge: true });
  runSim('EWM10 + BUF q25 lag+2d [S3]', { hl: 10, bufferQ: 0.25, lagD: 2 });
  runSim('EWM10 + BUF q25 + BH lag+2d [S3]', { hl: 10, bufferQ: 0.25, betaHedge: true, lagD: 2 });
  runSim('EWM10 + BUF q25 + BH PRICE-ONLY', { hl: 10, bufferQ: 0.25, betaHedge: true, useFund: false });
  runSim('EWM10 + BUF q25 + BH 50bp RT', { hl: 10, bufferQ: 0.25, betaHedge: true, feeBps: 25 });
  runSim('EWM10 + BUF q25 + BH 100bp RT', { hl: 10, bufferQ: 0.25, betaHedge: true, feeBps: 50 });

  console.log('\n=== 3. `PCVD+CARRY` PLATEAU TORTURE (`q10 3T` & `q15 7T`) ===');
  for (const cw of [0.00, 0.10, 0.15, 0.20, 0.25, 0.35]) {
    runSim(`q10 3T EWM10 CARRY w=${cw.toFixed(2)}`, { hl: 10, carryW: cw, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false });
  }
  runSim('q10 3T EWM10 CARRY0.20 lag+2d [S3]', { hl: 10, carryW: 0.20, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, lagD: 2 });
  runSim('q10 3T EWM10 CARRY0.20 PRICE-ONLY', { hl: 10, carryW: 0.20, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, useFund: false });
  runSim('q10 3T EWM10 CARRY0.00 lag+2d [S3]', { hl: 10, carryW: 0.00, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, lagD: 2 });
  runSim('q10 3T EWM10 CARRY0.00 PRICE-ONLY', { hl: 10, carryW: 0.00, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, useFund: false });
  runSim('q10 3T EWM10+BUF20+BH lag+0d', { hl: 10, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, bufferQ: 0.20, betaHedge: true });
  runSim('q10 3T EWM10+BUF20+BH lag+2d [S3]', { hl: 10, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, bufferQ: 0.20, betaHedge: true, lagD: 2 });

  console.log('\n=== 4. CONCENTRATION (`ex-Top-10`) & ALL-WEATHER ENSEMBLE ===');
  const top10 = [...sAll.pnlBySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]);
  console.log(`    Top-10 (EWM10+BUF25+BH): ${top10.join(', ')}`);
  runSim('EWM10+BUF25+BH EX-TOP-10', { hl: 10, bufferQ: 0.25, betaHedge: true, excludeSyms: new Set(top10) });
  runSim('EWM10 solo EX-TOP-10', { hl: 10, excludeSyms: new Set(top10) });
  const q10Stk = runSim('q10 3T EWM10+BUF20+BH (for ens)', { hl: 10, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, bufferQ: 0.20, betaHedge: true });
  summarize('ENS 50/50 q15+q10 (EWM10+BUF+BH)', sAll.arr.map((r,i)=>0.5*r+0.5*q10Stk.arr[i]), dsOut, iPreRel, 0.5*(sAll.avgTo+q10Stk.avgTo));
  const q15L2 = runSim('q15 EWM10+BUF25+BH L2 (ens)', { hl: 10, bufferQ: 0.25, betaHedge: true, lagD: 2 });
  const q10L2 = runSim('q10 EWM10+BUF20+BH L2 (ens)', { hl: 10, qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, bufferQ: 0.20, betaHedge: true, lagD: 2 });
  summarize('ENS 50/50 lag+2d [S3] (EWM10+B+BH)', q15L2.arr.map((r,i)=>0.5*r+0.5*q10L2.arr[i]), dsOut, iPreRel, 0.5*(q15L2.avgTo+q10L2.avgTo));
  console.log('=== PHASE 3C DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });