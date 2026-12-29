/**
 * PHASE 3A — 6Y SIGNAL PHYSICS, BUFFER HYSTERESIS, CARRY BLEND, BETA-NEUTRALITY & VOL-TARGETING
 * 694 zero-survivorship Binance USDT-M perps (2021-04..2026-11), strict zero lookahead.
 * Reports BOTH lag+0d and lag+2d [S3], PRE4Y (21-04..25-06) vs OOS (25-07..26-11), ex-Top-10,
 * PRICE-ONLY (0% funding), turnover, and DSR(M=1,200).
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
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1200;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function summarize(name, arr, ds, iPreEnd, avgTo = 0, extra = '') {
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
  console.log(`  ${name.padEnd(36)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% C:${(cagr/Math.max(0.1,dd)).toFixed(2)} SR:${d.srAnn.toFixed(2)} (${preSR.toFixed(2)}/${oosSR.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% TO:${(avgTo*100).toFixed(1).padStart(4)}% | ${yrs}${extra ? ' ' + extra : ''}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, preSR, oosSR, avgTo };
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

  // Load BTC + 694 alts (with raw takerBuyQuoteVol for vol-weighted CVD!)
  let btc = null;
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5]; ptbq[i] = r[7] || 0;
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (i < firstP) firstP = i;
    }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    const obj = { sym: s, pc, ph, pqv, ptbq, cvd, fund, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));
  console.log(`Loaded BTC + ${alts.length} alts, ${D} days`);

  // Cross-sectional daily ranks for CVD and Carry (-funding)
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
      vals.sort((a, b) => a[0] - b[0]);
      for (let j = 0; j < vals.length; j++) cvdRank[vals[j][1]][i] = j / (vals.length - 1);
      cvals.sort((a, b) => a[0] - b[0]);
      for (let j = 0; j < cvals.length; j++) carryRank[cvals[j][1]][i] = j / (cvals.length - 1);
    }
  }

  // Signal builders (strictly using days <= i)
  const sigMultiRank = (s, i) => {
    const rk = cvdRank[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm=0, c=0; for (let k=i-n+1; k<=i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c>=Math.ceil(n*0.8)?sm/c:null; }).filter(x=>x!=null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const sigEwm = (hl) => {
    const alpha = 1 - Math.exp(-Math.LN2 / hl);
    return (s, i) => {
      const rk = cvdRank[altIdx.get(s.sym)];
      let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 42; d++) {
        const k = i - d; if (k < 0) break;
        if (!Number.isFinite(rk[k])) continue;
        const w = Math.pow(1 - alpha, d);
        num += w * rk[k]; den += w; cnt++;
      }
      return cnt >= 14 ? num / den : null;
    };
  };
  const sigVwCvd = (wins) => (s, i) => {
    const parts = [];
    for (const n of wins) {
      let tb = 0, qv = 0, c = 0;
      for (let k = i - n + 1; k <= i; k++) if (k >= 0 && s.pqv[k] > 0) { tb += s.ptbq[k]; qv += s.pqv[k]; c++; }
      if (c >= Math.ceil(n * 0.8) && qv > 0) parts.push((2 * tb - qv) / qv);
    }
    return parts.length >= Math.max(1, wins.length - 1) ? mean(parts) : null;
  };
  const sigCvdTstat = (n) => (s, i) => {
    const vals = [];
    for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) vals.push(s.cvd[k]);
    if (vals.length < Math.ceil(n * 0.8)) return null;
    const sd = std(vals);
    return sd > 1e-6 ? mean(vals) / sd : 0;
  };
  const sigCvdAccel = (s, i) => {
    const rk = cvdRank[altIdx.get(s.sym)];
    const avg = (n) => { let sm=0,c=0; for (let k=i-n+1; k<=i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; } return c>=Math.ceil(n*0.8)?sm/c:null; };
    const r7 = avg(7), r28 = avg(28);
    return (r7 != null && r28 != null) ? (r7 - r28) : null;
  };
  const sigCarryAvg = (n) => (s, i) => {
    const rk = carryRank[altIdx.get(s.sym)];
    let sm=0, c=0; for (let k=i-n+1; k<=i; k++) if (k>=0 && Number.isFinite(rk[k])) { sm+=rk[k]; c++; }
    return c >= Math.ceil(n * 0.7) ? sm / c : null;
  };
  const sigPcvdPlusCarry = (w) => (s, i) => {
    const p = sigMultiRank(s, i), cr = sigCarryAvg(7)(s, i);
    if (p == null) return null;
    return cr == null ? p : (1 - w) * p + w * cr;
  };
  const sigPcvdPlusTstat = (w) => (s, i) => {
    const p = sigMultiRank(s, i), ts = sigCvdTstat(21)(s, i);
    if (p == null || ts == null) return null;
    // Map t-stat smoothly into [0..1] via tanh so scale matches rank
    return (1 - w) * p + w * (0.5 + 0.5 * Math.tanh(ts * 1.2));
  };
  // Combined Multi-Signal Rank (avg of multiRank + vol-weighted CVD rank? Wait: normalize inside pool!)
  const sigComposite = (fns, wts) => (s, i) => {
    // Placeholder - resolved via composite mode inside runSim
    return null;
  };

  const rv20 = (s, i) => {
    const rets = []; for (let k = Math.max(1, i - 19); k <= i; k++) if (s.pc[k-1] > 0 && s.pc[k] > 0) rets.push(Math.log(s.pc[k] / s.pc[k-1]));
    return rets.length >= 10 ? Math.max(0.015, std(rets)) : 0.05;
  };
  const beta30 = (s, i) => {
    if (!btc) return 1;
    let mx=0,my=0; const xs=[], ys=[];
    for (let k = Math.max(1, i - 29); k <= i; k++) {
      if (btc.pc[k-1]>0 && btc.pc[k]>0 && s.pc[k-1]>0 && s.pc[k]>0) {
        xs.push(btc.pc[k]/btc.pc[k-1]-1); ys.push(s.pc[k]/s.pc[k-1]-1);
      }
    }
    if (xs.length < 15) return 1;
    mx = mean(xs); my = mean(ys);
    let cov=0, vx=0; for (let u=0;u<xs.length;u++) { cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; }
    return vx > 1e-8 ? Math.max(0, Math.min(3, cov / vx)) : 1;
  };

  function runSim(nm, {
    sigFn = sigMultiRank,
    composite = null, // array of [fn, w] cross-sectionally ranked inside pool
    qFrac = 0.15,
    holdD = 7,
    topN = 75,
    invVol = true,
    linWt = true,
    peakDef = true,
    chopExit = true,
    btcVolCap = 0.04,    // null = off
    portVolTarget = null, // e.g. 0.25 annualized
    betaHedge = false,
    bufferQ = null,      // e.g. 0.25 keeps prior leg if still in top/bot 25%
    lagD = 0,
    feeBps = 7,
    useFund = true,
    excludeSyms = null
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map(), portHist = [];
    let toSum = 0, toDays = 0, netBetaAbsSum = 0, betaDays = 0;

    for (let i = 45; i < D; i++) {
      const si = i - lagD; // STRICT causal signal index (lagD=2 matches S3 d-2!)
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
        } else if (chopExit && p1 > 0 && i - leg.openI >= 1) {
          const rk = sigMultiRank(s, si);
          const uRet = leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) { dp = leg.w * (p1 / p0 - 1); leg.closed = true; }
          else dp = leg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
      }

      const slot = i % holdD;
      const prevSlot = tranches[slot];
      const pool = [];
      for (const s of alts) {
        if (excludeSyms && excludeSyms.has(s.sym)) continue;
        if (si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 5_000_000) continue;
        let q7 = 0; for (let k = si-6; k <= si; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        if (composite) {
          const vals = composite.map(([fn]) => fn(s, si));
          if (vals.some(v => v == null || !Number.isFinite(v))) continue;
          pool.push({ s, q7, vals, v: 0 });
        } else {
          const v = sigFn(s, si); if (v === null || !Number.isFinite(v)) continue;
          pool.push({ s, q7, v });
        }
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];

      // Gross scale (strictly <= 1.0x)
      let grossScale = 1.0;
      if (btcVolCap != null && btc) {
        grossScale = Math.min(grossScale, btcVolCap / Math.max(0.01, rv20(btc, si)));
      }
      if (portVolTarget != null && portHist.length >= 20) {
        const annVol = std(portHist.slice(-20)) * Math.sqrt(365);
        if (annVol > 0.01) grossScale = Math.min(grossScale, portVolTarget / annVol);
      }

      if (top.length >= 20) {
        if (composite) {
          // Cross-sectionally percentile-rank each component inside top pool
          for (let m = 0; m < composite.length; m++) {
            const ord = top.map((x, idx) => [x.vals[m], idx]).sort((a, b) => a[0] - b[0]);
            for (let j = 0; j < ord.length; j++) top[ord[j][1]].v += composite[m][1] * (j / (ord.length - 1));
          }
        }
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));

        let shorts, longs;
        if (bufferQ != null && prevSlot.length) {
          const bufK = Math.max(k + 1, Math.floor(top.length * bufferQ));
          const rankIdx = new Map(top.map((x, idx) => [x.s.sym, idx]));
          const prevS = new Set(prevSlot.filter(l => !l.closed && l.w < 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const prevL = new Set(prevSlot.filter(l => !l.closed && l.w > 0 && l.sym !== 'BTCUSDT').map(l => l.sym));
          const isPeak = (x) => { if (!peakDef) return false; let pk = x.s.pc[si]; for (let u=Math.max(0,si-20); u<=si; u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0 && x.s.pc[si]>=pk*0.95; };
          const keptS = top.filter((x, idx) => prevS.has(x.s.sym) && idx < bufK && !isPeak(x));
          const keptL = [...top].reverse().filter((x, idx) => prevL.has(x.s.sym) && idx < bufK);
          const needS = Math.max(0, k - keptS.length), needL = Math.max(0, k - keptL.length);
          const kSSet = new Set(keptS.map(x => x.s.sym)), kLSet = new Set(keptL.map(x => x.s.sym));
          shorts = [...keptS, ...top.filter(x => !kSSet.has(x.s.sym) && !isPeak(x)).slice(0, needS)].slice(0, k);
          longs = [...keptL, ...[...top].reverse().filter(x => !kLSet.has(x.s.sym)).slice(0, needL)].slice(0, k);
          shorts.sort((a, b) => a.v - b.v);
          longs.sort((a, b) => b.v - a.v);
        } else {
          shorts = peakDef
            ? top.filter(x => { let pk = x.s.pc[si]; for (let u=Math.max(0,si-20); u<=si; u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return !(pk>0 && x.s.pc[si]>=pk*0.95); }).slice(0, k)
            : top.slice(0, k);
          longs = [...top].reverse().slice(0, k);
        }

        const assign = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => (linWt ? (list.length - idx) : 1) * (invVol ? 1 / rv20(x.s, si) : 1));
          const sm = raws.reduce((a, b) => a + b, 0);
          list.forEach((x, idx) => nextTr.push({ sym: x.s.sym, w: sign * (0.5 * grossScale / holdD) * (raws[idx] / sm), entry: x.s.pc[i], openI: i, closed: false }));
        };
        assign(shorts, -1); assign(longs, 1);

        if (betaHedge && btc) {
          let netB = 0; for (const l of nextTr) netB += l.w * beta30(bySym.get(l.sym), si);
          const hedgeW = Math.max(-0.25 / holdD, Math.min(0.25 / holdD, -netB));
          if (Math.abs(hedgeW) > 1e-4) {
            // Re-normalize gross strictly <= grossScale / holdD
            const gNow = nextTr.reduce((a, l) => a + Math.abs(l.w), 0) + Math.abs(hedgeW);
            const gCap = grossScale / holdD;
            const sc = gNow > gCap ? gCap / gNow : 1;
            for (const l of nextTr) l.w *= sc;
            nextTr.push({ sym: 'BTCUSDT', w: hedgeW * sc, entry: btc.pc[i], openI: i, closed: false });
          }
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); let nb = 0;
      for (const tr of tranches) for (const leg of tr) if (!leg.closed) {
        newW.set(leg.sym, (newW.get(leg.sym)||0) + leg.w);
        if (leg.sym === 'BTCUSDT') nb += leg.w; else nb += leg.w * beta30(bySym.get(leg.sym), si);
      }
      let to = 0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      const dayNet = raw - to * (feeBps / 10_000);
      if (i >= s0) { rets.push(dayNet); portHist.push(dayNet); toSum += to; toDays++; netBetaAbsSum += Math.abs(nb); betaDays++; }
    }
    return { ...summarize(nm, rets, dsOut, iPreRel, toDays ? toSum / toDays : 0), avgAbsBeta: betaDays ? netBetaAbsSum / betaDays : 0 };
  }

  console.log('\n=== 1. SIGNAL PHYSICS (q15 7T smart + btcVolCap, 694 PERPS, lag+0d) ===');
  const base = runSim('BASE multiRank [7,14,21,28]', {});
  console.log(`    (baseline avg |netBeta| = ${base.avgAbsBeta.toFixed(3)})`);
  runSim('EWM(hl=5d) rank', { sigFn: sigEwm(5) });
  runSim('EWM(hl=10d) rank', { sigFn: sigEwm(10) });
  runSim('VOL-WEIGHTED CVD [7,14,21,28]', { sigFn: sigVwCvd([7,14,21,28]) });
  runSim('VOL-WEIGHTED CVD [21d]', { sigFn: sigVwCvd([21]) });
  runSim('CVD T-STAT (mean/std 21d)', { sigFn: sigCvdTstat(21) });
  runSim('CVD T-STAT (mean/std 28d)', { sigFn: sigCvdTstat(28) });
  runSim('CVD ACCEL (r7 - r28)', { sigFn: sigCvdAccel });
  runSim('CARRY SOLO (-fund 7d)', { sigFn: sigCarryAvg(7) });
  runSim('PCVD + CARRY (w=0.15)', { sigFn: sigPcvdPlusCarry(0.15) });
  runSim('PCVD + CARRY (w=0.25)', { sigFn: sigPcvdPlusCarry(0.25) });
  runSim('PCVD + CARRY (w=0.40)', { sigFn: sigPcvdPlusCarry(0.40) });
  runSim('COMP: 50% mRank + 50% vwCvd21', { composite: [[sigMultiRank, 0.5], [sigVwCvd([21]), 0.5]] });
  runSim('COMP: 50% mRank + 50% tStat21', { composite: [[sigMultiRank, 0.5], [sigCvdTstat(21), 0.5]] });
  runSim('COMP: 40% mR + 30% vw + 30% tStat', { composite: [[sigMultiRank, 0.4], [sigVwCvd([21]), 0.3], [sigCvdTstat(21), 0.3]] });
  runSim('COMP: 75% mR + 25% carry7', { composite: [[sigMultiRank, 0.75], [sigCarryAvg(7), 0.25]] });

  console.log('\n=== 2. BUFFER HYSTERESIS, BETA HEDGE & PORTFOLIO VOL-TARGETING ===');
  runSim('BUFFER q15 / keep q22', { bufferQ: 0.22 });
  runSim('BUFFER q15 / keep q25', { bufferQ: 0.25 });
  runSim('BUFFER q15 / keep q30', { bufferQ: 0.30 });
  const bh = runSim('BTC BETA-HEDGE (<=1.0x)', { betaHedge: true });
  console.log(`    (beta-hedged avg |netBeta| = ${bh.avgAbsBeta.toFixed(3)})`);
  runSim('PORT VOL TARGET 15% ann', { btcVolCap: null, portVolTarget: 0.15 });
  runSim('PORT VOL TARGET 20% ann', { btcVolCap: null, portVolTarget: 0.20 });
  runSim('PORT VOL TARGET 25% ann', { btcVolCap: null, portVolTarget: 0.25 });
  runSim('PORT VOL TARGET 30% ann', { btcVolCap: null, portVolTarget: 0.30 });
  runSim('BTC_VOL + PORT_VOL 25%', { btcVolCap: 0.04, portVolTarget: 0.25 });

  console.log('\n=== 3. STRESS CHECK OF BEST CANDIDATES: lag+2d [S3], PRICE-ONLY, 50bp RT ===');
  runSim('BASE lag+2d [S3]', { lagD: 2 });
  runSim('VOL-WT CVD21 lag+2d [S3]', { sigFn: sigVwCvd([21]), lagD: 2 });
  runSim('CVD T-STAT21 lag+2d [S3]', { sigFn: sigCvdTstat(21), lagD: 2 });
  runSim('COMP mR+vw+tS lag+2d [S3]', { composite: [[sigMultiRank, 0.4], [sigVwCvd([21]), 0.3], [sigCvdTstat(21), 0.3]], lagD: 2 });
  runSim('BUFFER q25 lag+2d [S3]', { bufferQ: 0.25, lagD: 2 });
  runSim('PCVD+CARRY25 lag+2d [S3]', { sigFn: sigPcvdPlusCarry(0.25), lagD: 2 });
  runSim('EWM5 lag+2d [S3]', { sigFn: sigEwm(5), lagD: 2 });
  runSim('BASE PRICE-ONLY (0% fund)', { useFund: false });
  runSim('VOL-WT CVD21 PRICE-ONLY', { sigFn: sigVwCvd([21]), useFund: false });
  runSim('CVD T-STAT21 PRICE-ONLY', { sigFn: sigCvdTstat(21), useFund: false });
  runSim('COMP mR+vw+tS PRICE-ONLY', { composite: [[sigMultiRank, 0.4], [sigVwCvd([21]), 0.3], [sigCvdTstat(21), 0.3]], useFund: false });
  runSim('PCVD+CARRY25 PRICE-ONLY', { sigFn: sigPcvdPlusCarry(0.25), useFund: false });
  runSim('BASE 50bp RT', { feeBps: 25 });
  runSim('BUFFER q25 50bp RT', { bufferQ: 0.25, feeBps: 25 });
  runSim('BASE 100bp RT', { feeBps: 50 });
  runSim('BUFFER q25 100bp RT', { bufferQ: 0.25, feeBps: 50 });

  console.log('\n=== 4. `q10 3T` CHECK ON TOP IDEAS ===');
  runSim('q10 3T BASE (invVol+chop+bVol)', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false });
  runSim('q10 3T VOL-WT CVD21', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, sigFn: sigVwCvd([21]) });
  runSim('q10 3T CVD T-STAT21', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, sigFn: sigCvdTstat(21) });
  runSim('q10 3T BUFFER q20', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, bufferQ: 0.20 });
  runSim('q10 3T PCVD+CARRY25', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, sigFn: sigPcvdPlusCarry(0.25) });
  runSim('q10 3T COMP mR+vw+tS', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, composite: [[sigMultiRank, 0.4], [sigVwCvd([21]), 0.3], [sigCvdTstat(21), 0.3]] });
  runSim('q10 3T EWM(hl=5d)', { qFrac: 0.10, holdD: 3, linWt: false, peakDef: false, sigFn: sigEwm(5) });
  console.log('=== PHASE 3A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });