/**
 * PHASE 4A — 6Y ORTHOGONAL CROSS-SECTIONAL FACTORS & PERP-VS-SPOT FLOW (694 PERPS, M=1,320)
 * Tests first-principles factors solo AND blended with `EWM(hl=10d) PCVD`:
 *   1. PERP_CVD - SPOT_CVD (pure leveraged speculation divergence, ~466 matched spot pairs)
 *   2. PERP_CVD + SPOT_CVD (dual perp+spot confirmation)
 *   3. PERP_VOL / SPOT_VOL (leverage-share ratio: derivatives-led vs spot-led coins)
 *   4. Low-IVOL (idiosyncratic vol vs BTC — lottery avoidance)
 *   5. Low-MAX (max single-day return in 21d — Bali-Cakici-Whitelaw crypto lottery factor)
 *   6. Short-Term Reversal (-ret_3d) & Medium Momentum (ret_21d_skip2)
 *   7. Residual Momentum (RM: 30d beta-adj [t-21..t-2] vs BTC)
 *   8. Intraday Close/Open momentum (mean of ln(c/o) over 14d — institutional session drift)
 *   9. Amihud ILLIQ (ln(|r|/qv) — illiquidity premium / crowding)
 *  10. Range Efficiency (ER14: |c_t - c_{t-14}| / Σ|Δc| — clean trend vs chop)
 *  11. Vol Surge (qv_7d / qv_28d — attention / breakout flow)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const SPOT_DIRS = [`${BASE}/frontier_data/t85_spot_1d`, `${BASE}/frontier_data/all_spot_1d`];
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, M_TOTAL = 1320;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function pearson(x, y) {
  if (x.length < 20) return NaN;
  const mx = mean(x), my = mean(y); let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { const a = x[i]-mx, b = y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
}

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
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr, avgTo };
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

  // Load Spot CVD & Vol
  const spotBySym = new Map();
  for (const sdir of SPOT_DIRS) {
    let fl = []; try { fl = (await fs.readdir(sdir)).filter(x => x.endsWith('.json')); } catch { continue; }
    for (const f of fl) {
      const s = f.replace('.json','');
      if (spotBySym.has(s)) continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(sdir, f), 'utf8'));
        const sqv = new Float64Array(D), scvd = new Float64Array(D).fill(NaN);
        for (const r of arr) {
          const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
          const qv = r.length === 3 ? r[1] : r[5], tb = r.length === 3 ? r[2] : r[7];
          if (qv > 0) { sqv[i] = qv; scvd[i] = (2 * tb - qv) / qv; }
        }
        spotBySym.set(s, { sqv, scvd });
      } catch {}
    }
  }
  console.log(`Loaded spot data for ${spotBySym.size} pairs`);

  // Load BTC + 694 alts
  let btc = null;
  const alts = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json',''); if (STABLES.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const po = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (i < firstP) firstP = i;
    }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    const sp = spotBySym.get(s) || null;
    const obj = { sym: s, po, ph, pc, pqv, cvd, fund, sp, firstP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // Precompute daily cross-sectional ranks for perp CVD and spot CVD
  const pRank = alts.map(() => new Float32Array(D).fill(NaN));
  const sRank = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const pv = [], sv = [];
    for (let k = 0; k < alts.length; k++) {
      if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) pv.push([alts[k].cvd[i], k]);
      if (alts[k].sp && alts[k].sp.sqv[i] >= 500_000 && Number.isFinite(alts[k].sp.scvd[i])) sv.push([alts[k].sp.scvd[i], k]);
    }
    if (pv.length >= 10) { pv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<pv.length;j++) pRank[pv[j][1]][i]=j/(pv.length-1); }
    if (sv.length >= 10) { sv.sort((a,b)=>a[0]-b[0]); for (let j=0;j<sv.length;j++) sRank[sv[j][1]][i]=j/(sv.length-1); }
  }

  const decay10 = Math.exp(-Math.LN2 / 10);
  const ewmPcvd = (s, i) => {
    const rk = pRank[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
    for (let d=0; d<40; d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(decay10,d); num+=w*rk[k]; den+=w; cnt++; }
    return cnt >= 10 ? num / den : null;
  };
  const ewmScvd = (s, i) => {
    const rk = sRank[altIdx.get(s.sym)]; let num=0, den=0, cnt=0;
    for (let d=0; d<40; d++) { const k=i-d; if (k<0) break; if (!Number.isFinite(rk[k])) continue; const w=Math.pow(decay10,d); num+=w*rk[k]; den+=w; cnt++; }
    return cnt >= 7 ? num / den : null;
  };

  const beta30 = (s, i) => {
    const xs=[], ys=[];
    for (let k=Math.max(1,i-29); k<=i; k++) if (btc.pc[k-1]>0 && btc.pc[k]>0 && s.pc[k-1]>0 && s.pc[k]>0) { xs.push(btc.pc[k]/btc.pc[k-1]-1); ys.push(s.pc[k]/s.pc[k-1]-1); }
    if (xs.length < 15) return 1;
    const mx=mean(xs), my=mean(ys); let cov=0, vx=0; for (let u=0;u<xs.length;u++){ cov+=(xs[u]-mx)*(ys[u]-my); vx+=(xs[u]-mx)**2; }
    return vx > 1e-8 ? Math.max(0, Math.min(3, cov/vx)) : 1;
  };
  const rv20 = (s, i) => {
    const rs=[]; for (let k=Math.max(1,i-19);k<=i;k++) if (s.pc[k-1]>0 && s.pc[k]>0) rs.push(Math.log(s.pc[k]/s.pc[k-1]));
    return rs.length>=10 ? Math.max(0.015, std(rs)) : 0.05;
  };

  // Candidate orthogonal factor functions (higher = LONG, lower = SHORT)
  const F = {
    PCVD_EWM10: ewmPcvd,
    PERP_MINUS_SPOT: (s, i) => { const p = ewmPcvd(s, i), sp = ewmScvd(s, i); return (p != null && sp != null) ? p - sp : null; },
    PERP_PLUS_SPOT: (s, i) => { const p = ewmPcvd(s, i), sp = ewmScvd(s, i); return (p != null && sp != null) ? 0.5 * p + 0.5 * sp : null; },
    LEV_SHARE: (s, i) => { // Perp/Spot volume ratio (negative = prefer spot-backed coins, positive = prefer perp-led)
      if (!s.sp) return null; let pq=0, sq=0, c=0;
      for (let k=i-6; k<=i; k++) if (k>=0 && s.pqv[k]>0 && s.sp.sqv[k]>0) { pq+=s.pqv[k]; sq+=s.sp.sqv[k]; c++; }
      return c>=4 && sq>0 ? Math.log(pq/sq) : null;
    },
    NEG_LEV_SHARE: (s, i) => { const v = F.LEV_SHARE(s, i); return v != null ? -v : null; },
    LOW_IVOL: (s, i) => { // negative idiosyncratic vol vs BTC (prefer cleaner coins)
      const b = beta30(s, i), res = [];
      for (let k=Math.max(1,i-20); k<=i; k++) if (btc.pc[k-1]>0 && btc.pc[k]>0 && s.pc[k-1]>0 && s.pc[k]>0) res.push((s.pc[k]/s.pc[k-1]-1) - b*(btc.pc[k]/btc.pc[k-1]-1));
      return res.length >= 12 ? -std(res) : null;
    },
    LOW_MAX21: (s, i) => { // Bali-Cakici-Whitelaw: short high lottery spikes, long steady
      let mx = -1, c = 0; for (let k=Math.max(1,i-20); k<=i; k++) if (s.pc[k-1]>0 && s.pc[k]>0) { const r=s.pc[k]/s.pc[k-1]-1; if (r>mx) mx=r; c++; }
      return c>=12 ? -mx : null;
    },
    REV_3D: (s, i) => (s.pc[i]>0 && s.pc[i-3]>0) ? -(s.pc[i]/s.pc[i-3]-1) : null,
    MOM_21_S2: (s, i) => (s.pc[i-2]>0 && s.pc[i-21]>0) ? (s.pc[i-2]/s.pc[i-21]-1) : null,
    RES_MOM_21_S2: (s, i) => {
      if (!(s.pc[i-2]>0 && s.pc[i-21]>0 && btc.pc[i-2]>0 && btc.pc[i-21]>0)) return null;
      return Math.log(s.pc[i-2]/s.pc[i-21]) - beta30(s, i) * Math.log(btc.pc[i-2]/btc.pc[i-21]);
    },
    INTRADAY_CO: (s, i) => { // 14d mean ln(c/o)
      let sm=0, c=0; for (let k=i-13;k<=i;k++) if (k>=0 && s.po[k]>0 && s.pc[k]>0) { sm+=Math.log(s.pc[k]/s.po[k]); c++; }
      return c>=10 ? sm/c : null;
    },
    AMIHUD: (s, i) => { // positive = long less liquid / short ultra liquid? test both signs!
      let sm=0, c=0; for (let k=Math.max(1,i-20);k<=i;k++) if (s.pc[k-1]>0 && s.pc[k]>0 && s.pqv[k]>0) { sm+=Math.abs(s.pc[k]/s.pc[k-1]-1)/(s.pqv[k]/1e6); c++; }
      return c>=12 ? Math.log(Math.max(1e-9, sm/c)) : null;
    },
    ER_14: (s, i) => { // directional Kaufman efficiency ratio (signed!)
      if (!(s.pc[i]>0 && s.pc[i-14]>0)) return null;
      let pathLen=0; for (let k=i-13;k<=i;k++) if (s.pc[k-1]>0 && s.pc[k]>0) pathLen+=Math.abs(s.pc[k]-s.pc[k-1]);
      return pathLen > 0 ? (s.pc[i]-s.pc[i-14])/pathLen : null;
    },
    VOL_SURGE: (s, i) => {
      let q7=0, q28=0, c=0; for (let k=i-27;k<=i;k++) if (k>=0 && s.pqv[k]>0) { q28+=s.pqv[k]; if (k>i-7) q7+=s.pqv[k]; c++; }
      return c>=20 && q28>0 ? (q7/7)/(q28/c) : null;
    },
    NEG_VOL_SURGE: (s, i) => { const v = F.VOL_SURGE(s, i); return v != null ? -v : null; },
    // Composite perp-spot divergence when spot exists, else fallback to pure perp CVD rank
    PCVD_SUB_SPOT_SOFT: (s, i) => {
      const p = ewmPcvd(s, i); if (p == null) return null;
      const sp = ewmScvd(s, i);
      return sp == null ? p : p - 0.5 * sp;
    },
    PCVD_ADD_SPOT_SOFT: (s, i) => {
      const p = ewmPcvd(s, i); if (p == null) return null;
      const sp = ewmScvd(s, i);
      return sp == null ? p : p + 0.5 * sp;
    }
  };

  function runSim(nm, { fn = F.PCVD_EWM10, composite = null, lagD = 0, useFund = true, betaHedge = true, bufferQ = 0.25, holdD = 7, qFrac = 0.15, feeBps = 7, requireSpot = false } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], prevW = new Map();
    let toSum = 0, toDays = 0;

    for (let i = 45; i < D; i++) {
      const si = i - lagD;
      let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        if (leg.sym === 'BTCUSDT') {
          const p0=btc.pc[i-1], p1=btc.pc[i]; if (p0>0 && p1>0) raw += leg.w * (p1/p0 - 1 - (useFund?(btc.fund[i]||0):0)); continue;
        }
        const s = bySym.get(leg.sym), p0=s.pc[i-1], p1=s.pc[i], hi=s.ph[i]; if (!(p0>0)) continue;
        const fr = useFund ? (s.fund[i]||0) : 0;
        let dp=0, df=-leg.w*fr;
        if (leg.w < 0 && hi > 0 && hi >= leg.entry * 1.60) { dp = leg.w * (Math.max(leg.entry*1.65, p0)/p0 - 1); leg.closed = true; }
        else if (p1 > 0 && i - leg.openI >= 1) {
          const rk = ewmPcvd(s, si);
          const uRet = leg.w > 0 ? (p1/leg.entry - 1) : (1 - p1/leg.entry);
          if (uRet < -0.01 && rk !== null && ((leg.w > 0 && rk < 0.50) || (leg.w < 0 && rk > 0.50))) { dp = leg.w * (p1/p0 - 1); leg.closed = true; }
          else dp = leg.w * (p1/p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1/p0 - 1);
        raw += dp + df;
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (const s of alts) {
        if (si - s.firstP < 14 || !(s.pc[si]>0) || s.pqv[si] < 5_000_000) continue;
        if (requireSpot && (!s.sp || s.sp.sqv[si] < 500_000)) continue;
        let q7=0; for (let k=si-6; k<=si; k++) if (k>=0) q7 += s.pqv[k]||0;
        if (composite) {
          const vs = composite.map(([f]) => f(s, si));
          if (vs.some(v => v == null || !Number.isFinite(v))) continue;
          pool.push({ s, q7, vs, v: 0 });
        } else {
          const v = fn(s, si); if (v == null || !Number.isFinite(v)) continue;
          pool.push({ s, q7, v });
        }
      }
      pool.sort((a,b)=>b.q7-a.q7);
      const top = pool.slice(0, 75), nextTr = [];
      const grossScale = Math.min(1.0, 0.04 / Math.max(0.01, rv20(btc, si)));

      if (top.length >= 20) {
        if (composite) {
          for (let m=0; m<composite.length; m++) {
            const ord = top.map((x, idx)=>[x.vs[m], idx]).sort((a,b)=>a[0]-b[0]);
            for (let j=0; j<ord.length; j++) top[ord[j][1]].v += composite[m][1] * (j / (ord.length - 1));
          }
        }
        top.sort((a,b)=>a.v-b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        const isPeak = (x) => { let pk=x.s.pc[si]; for (let u=Math.max(0,si-20);u<=si;u++) if (x.s.ph[u]>pk) pk=x.s.ph[u]; return pk>0 && x.s.pc[si]>=pk*0.95; };
        let shorts, longs;
        if (bufferQ && prevSlot.length) {
          const bufK = Math.max(k+1, Math.floor(top.length * bufferQ));
          const pS = new Set(prevSlot.filter(l=>!l.closed&&l.w<0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const pL = new Set(prevSlot.filter(l=>!l.closed&&l.w>0&&l.sym!=='BTCUSDT').map(l=>l.sym));
          const keptS = top.filter((x, idx)=>pS.has(x.s.sym)&&idx<bufK&&!isPeak(x));
          const keptL = [...top].reverse().filter((x, idx)=>pL.has(x.s.sym)&&idx<bufK);
          const ks = new Set(keptS.map(x=>x.s.sym)), kl = new Set(keptL.map(x=>x.s.sym));
          shorts = [...keptS, ...top.filter(x=>!ks.has(x.s.sym)&&!isPeak(x)).slice(0, Math.max(0, k-keptS.length))].slice(0, k);
          longs = [...keptL, ...[...top].reverse().filter(x=>!kl.has(x.s.sym)).slice(0, Math.max(0, k-keptL.length))].slice(0, k);
          shorts.sort((a,b)=>a.v-b.v); longs.sort((a,b)=>b.v-a.v);
        } else {
          shorts = top.filter(x=>!isPeak(x)).slice(0, k);
          longs = [...top].reverse().slice(0, k);
        }
        const assign = (list, sign) => {
          if (!list.length) return;
          const raws = list.map((x, idx) => (list.length - idx) * (1 / rv20(x.s, si)));
          const sm = raws.reduce((a,b)=>a+b,0);
          list.forEach((x, idx) => nextTr.push({ sym: x.s.sym, w: sign * (0.5*grossScale/holdD) * (raws[idx]/sm), entry: x.s.pc[i], openI: i, closed: false }));
        };
        assign(shorts, -1); assign(longs, 1);
        if (betaHedge) {
          let nb=0; for (const l of nextTr) nb += l.w * beta30(bySym.get(l.sym), si);
          const hw = Math.max(-0.25/holdD, Math.min(0.25/holdD, -nb));
          if (Math.abs(hw) > 1e-4) {
            const gNow = nextTr.reduce((a,l)=>a+Math.abs(l.w),0)+Math.abs(hw);
            const sc = gNow > grossScale/holdD ? (grossScale/holdD)/gNow : 1;
            for (const l of nextTr) l.w *= sc;
            nextTr.push({ sym: 'BTCUSDT', w: hw*sc, entry: btc.pc[i], openI: i, closed: false });
          }
        }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym)||0)+leg.w);
      let to=0; for (const sy of new Set([...prevW.keys(), ...newW.keys()])) to += Math.abs((newW.get(sy)||0)-(prevW.get(sy)||0));
      prevW.clear(); for (const [sy, v] of newW) prevW.set(sy, v);
      if (i >= s0) { rets.push(raw - to*(feeBps/10_000)); toSum += to; toDays++; }
    }
    return summarize(nm, rets, dsOut, iPreRel, toDays ? toSum/toDays : 0);
  }

  console.log('=== 1. SOLO ORTHOGONAL FACTORS (6Y, 694 PERPS, EWM10+BUF25+BH RULES) ===');
  const base = runSim('BASE: PCVD EWM10+BUF25+BH', {});
  const solos = {
    PERP_MINUS_SPOT: runSim('SOLO: PERP_CVD - SPOT_CVD', { fn: F.PERP_MINUS_SPOT, requireSpot: true }),
    PERP_PLUS_SPOT: runSim('SOLO: PERP_CVD + SPOT_CVD', { fn: F.PERP_PLUS_SPOT, requireSpot: true }),
    LEV_SHARE: runSim('SOLO: LEV_SHARE (perp/spot vol)', { fn: F.LEV_SHARE, requireSpot: true }),
    NEG_LEV_SHARE: runSim('SOLO: -LEV_SHARE (spot-backed)', { fn: F.NEG_LEV_SHARE, requireSpot: true }),
    LOW_IVOL: runSim('SOLO: LOW_IVOL (vs BTC)', { fn: F.LOW_IVOL }),
    LOW_MAX21: runSim('SOLO: LOW_MAX21 (anti-lottery)', { fn: F.LOW_MAX21 }),
    REV_3D: runSim('SOLO: REV_3D (-ret3d)', { fn: F.REV_3D }),
    MOM_21_S2: runSim('SOLO: MOM_21_S2', { fn: F.MOM_21_S2 }),
    RES_MOM_21_S2: runSim('SOLO: RES_MOM_21_S2 (RM)', { fn: F.RES_MOM_21_S2 }),
    INTRADAY_CO: runSim('SOLO: INTRADAY_CO (14d)', { fn: F.INTRADAY_CO }),
    AMIHUD: runSim('SOLO: AMIHUD (illiquidity)', { fn: F.AMIHUD }),
    ER_14: runSim('SOLO: ER_14 (signed eff)', { fn: F.ER_14 }),
    VOL_SURGE: runSim('SOLO: VOL_SURGE (7d/28d)', { fn: F.VOL_SURGE }),
    NEG_VOL_SURGE: runSim('SOLO: -VOL_SURGE (quiet)', { fn: F.NEG_VOL_SURGE })
  };

  console.log('\n=== 2. CORRELATION vs `BASE PCVD EWM10` ===');
  console.log('  ' + Object.entries(solos).map(([k, v]) => `${k}:${pearson(base.arr, v.arr).toFixed(2)}`).join(' | '));

  console.log('\n=== 3. BLEND WITH `PCVD EWM10` (CROSS-SECTIONAL RANK COMPOSITE & 75/25 SLEEVES) ===');
  const blendList = [
    ['80% PCVD + 20% PERP-SPOT (soft)', { fn: F.PCVD_SUB_SPOT_SOFT }],
    ['80% PCVD + 20% PERP+SPOT (soft)', { fn: F.PCVD_ADD_SPOT_SOFT }],
    ['75% PCVD + 25% LOW_IVOL', { composite: [[F.PCVD_EWM10, 0.75], [F.LOW_IVOL, 0.25]] }],
    ['75% PCVD + 25% LOW_MAX21', { composite: [[F.PCVD_EWM10, 0.75], [F.LOW_MAX21, 0.25]] }],
    ['75% PCVD + 25% RES_MOM', { composite: [[F.PCVD_EWM10, 0.75], [F.RES_MOM_21_S2, 0.25]] }],
    ['75% PCVD + 25% INTRADAY_CO', { composite: [[F.PCVD_EWM10, 0.75], [F.INTRADAY_CO, 0.25]] }],
    ['75% PCVD + 25% REV_3D', { composite: [[F.PCVD_EWM10, 0.75], [F.REV_3D, 0.25]] }],
    ['75% PCVD + 25% NEG_VOL_SURGE', { composite: [[F.PCVD_EWM10, 0.75], [F.NEG_VOL_SURGE, 0.25]] }],
    ['75% PCVD + 25% AMIHUD', { composite: [[F.PCVD_EWM10, 0.75], [F.AMIHUD, 0.25]] }],
    ['75% PCVD + 25% ER_14', { composite: [[F.PCVD_EWM10, 0.75], [F.ER_14, 0.25]] }],
    ['75% PCVD + 25% MOM_21_S2', { composite: [[F.PCVD_EWM10, 0.75], [F.MOM_21_S2, 0.25]] }],
    ['60% PCVD + 20% RM + 20% LOW_MAX21', { composite: [[F.PCVD_EWM10, 0.60], [F.RES_MOM_21_S2, 0.20], [F.LOW_MAX21, 0.20]] }],
    ['60% PCVD + 20% RM + 20% LOW_IVOL', { composite: [[F.PCVD_EWM10, 0.60], [F.RES_MOM_21_S2, 0.20], [F.LOW_IVOL, 0.20]] }],
    ['50% PCVD + 50% PERP-SPOT (matched)', { fn: F.PERP_MINUS_SPOT, requireSpot: true }],
    ['80% PCVD + 20% NEG_LEV_SHARE', { composite: [[F.PCVD_EWM10, 0.80], [F.NEG_LEV_SHARE, 0.20]], requireSpot: true }],
    ['80% PCVD + 20% LEV_SHARE', { composite: [[F.PCVD_EWM10, 0.80], [F.LEV_SHARE, 0.20]], requireSpot: true }],
    ['75% PCVD + 25% RES_MOM (lag+2d)', { composite: [[F.PCVD_EWM10, 0.75], [F.RES_MOM_21_S2, 0.25]], lagD: 2 }],
    ['75% PCVD + 25% LOW_MAX21 (lag+2d)', { composite: [[F.PCVD_EWM10, 0.75], [F.LOW_MAX21, 0.25]], lagD: 2 }],
    ['75% PCVD + 25% LOW_IVOL (lag+2d)', { composite: [[F.PCVD_EWM10, 0.75], [F.LOW_IVOL, 0.25]], lagD: 2 }],
    ['75% PCVD + 25% MOM_21_S2 (lag+2d)', { composite: [[F.PCVD_EWM10, 0.75], [F.MOM_21_S2, 0.25]], lagD: 2 }],
    ['75% PCVD + 25% INTRADAY_CO (lag+2)', { composite: [[F.PCVD_EWM10, 0.75], [F.INTRADAY_CO, 0.25]], lagD: 2 }],
    ['BASE PCVD (lag+2d)', { lagD: 2 }]
  ];
  for (const [nm, opt] of blendList) runSim(nm, opt);
  console.log('=== PHASE 4A DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });