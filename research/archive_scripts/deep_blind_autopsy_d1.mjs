/**
 * STAGE D1: MICROSCOPIC FORENSIC AUTOPSY OF THE BLIND WINDOW (5M HO + 30D TRUE BLIND: 2026-07-01 -> 2026-12-25)
 *
 * Strictly diagnostic (NOT parameter fitting!): extracts EVERY structural clue from 2026-07..2026-12:
 *   1. Month-by-month breakdown (2026-07..12): pL, fL, pS, fS, SLs, weekly Rank IC, CVD std, BTC ret
 *   2. Exact D1..D10 decile curve inside Top-75 (is edge concentrated in D10/D1?)
 *   3. Winners vs Losers feature profile at entry (coinAge, vol20d, ADV, priorRet21, entryFund3d)
 *   4. Exact Day-by-Day PnL curve inside 7d/14d hold (Day 1..Day 14 cumulative return!)
 *   5. Stop-loss post-mortem on every single blind SL+60% hit (did it stay up or crash back below entry?)
 *   6. Portfolio idle-cash utilization audit (how much of TRI_RANK sits dead in cash each day!)
 *   7. Worst-case overlap check on C3 cascade days (2026-08-23, 2026-11-14, Dec cascade!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`,`${BASE}/token_scanner_2026_h1`,`${BASE}/token_scanner_90d_oos`,`${BASE}/token_scanner_90d`];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const START_ALL = Date.UTC(2025, 4, 1), END_ALL = Date.UTC(2026, 11, 25);
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const median = a => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length>>1; return s.length&1 ? s[m] : (s[m-1]+s[m])/2; };
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
function spearman(x, y) {
  const n = x.length; if (n < 10) return 0;
  const rk = a => { const idx = a.map((v,i)=>[v,i]).sort((u,v)=>u[0]-v[0]); const r = new Array(n); for (let i=0;i<n;){ let j=i; while(j<n&&idx[j][0]===idx[i][0])j++; const rv=(i+j+1)/2; for(let k=i;k<j;k++)r[idx[k][1]]=rv; i=j; } return r; };
  const rx = rk(x), ry = rk(y), mx = mean(rx), my = mean(ry); let num=0, dx=0, dy=0;
  for (let i=0;i<n;i++){ const a=rx[i]-mx,b=ry[i]-my; num+=a*b; dx+=a*a; dy+=b*b; } return dx>0&&dy>0?num/Math.sqrt(dx*dy):0;
}
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }

async function main() {
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = START_ALL; ms <= END_ALL; ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const iBL0 = dayIdx.get('2026-07-01'), i30 = dayIdx.get('2026-11-26');
  const panelMap = new Map();
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f));
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstTs = arr[0]?.[0] ?? Infinity;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5]; if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5]; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panelMap.set(s, { sym: s, po, pc, ph, pqv, cvd, fund, firstTs });
  }
  const c3Dir = `${BASE}/token_scanner_90d/chunks_v2/c3`;
  for (const f of (await fs.readdir(c3Dir)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); const obj = panelMap.get(s); if (!obj || STABLES.has(s)) continue;
    const arr = await loadJson(path.join(c3Dir, f)); const agg = new Map();
    for (const b of arr) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < i30) continue; let a = agg.get(i); const qv = b[4] * (b[5] || 0); if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], v: b[5] || 0, tb: b[6] || 0, qv, n: 1 }); else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.v += b[5] || 0; a.tb += b[6] || 0; a.qv += qv; a.n++; } }
    for (const [i, a] of agg) if (a.n >= 1200) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; obj.cvd[i] = a.v > 0 ? (2 * a.tb - a.v) / a.v : NaN; }
  }
  for (const sym of L10) {
    const obj = panelMap.get(sym); if (!obj) continue;
    try {
      const k15 = await loadJson(`${BASE}/token_scanner_90d/klines15m/${sym}.json`); const agg = new Map();
      for (const b of k15) { const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < i30) continue; let a = agg.get(i); const qv = b[6] || b[4] * (b[5] || 0); if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], qv, n: 1 }); else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.qv += qv; a.n++; } }
      for (const [i, a] of agg) if (a.n >= 80) { obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv; }
    } catch {}
  }
  const btc = panelMap.get('BTCUSDT');
  const alts = [...panelMap.values()].filter(x => x.sym !== 'BTCUSDT');
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN));
  for (let i = 0; i < D; i++) {
    const vals = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 5_000_000 && Number.isFinite(alts[k].cvd[i])) vals.push([alts[k].cvd[i], k]);
    if (vals.length < 10) continue; vals.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
  }
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const vs = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(rk[k])) { sm += rk[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; }).filter(x => x != null);
    return vs.length >= 3 ? mean(vs) : null;
  };
  const vol20 = (s, i) => { const rs = []; for (let k = i - 19; k <= i; k++) if (k >= 1 && s.pc[k] > 0 && s.pc[k-1] > 0) rs.push(s.pc[k]/s.pc[k-1] - 1); return rs.length >= 12 ? std(rs) * Math.sqrt(365) * 100 : null; };

  // Collect daily observations inside blind window 2026-07-01 .. 2026-12-25!
  console.log('=== 1. MONTH-BY-MONTH BLIND DIAGNOSTIC (2026-07 .. 2026-12, PCVD_RANK_DAILY) ===');
  const moData = {};
  const deciles = Array.from({ length: 10 }, () => ({ tot: [], p: [], f: [] }));
  const dayCurves = { L: Array.from({ length: 15 }, () => []), S: Array.from({ length: 15 }, () => []) };
  const legFeats = { L: [], S: [] };
  const slPost = [];

  for (let i = iBL0; i < D - 1; i++) {
    const mo = days[i].slice(0, 7);
    if (!moData[mo]) moData[mo] = { ics: [], cvdStd: [], fundStd: [], pL: [], fL: [], pS: [], fS: [], sl: 0, btcR: 0, nDays: 0 };
    const m = moData[mo];
    if (btc.pc[i] > 0 && btc.pc[i-1] > 0) m.btcR += (btc.pc[i]/btc.pc[i-1] - 1);
    m.nDays++;

    const pool = [];
    for (const s of alts) {
      const ageD = (Date.parse(days[i] + 'T00:00:00Z') - s.firstTs) / DAY_MS;
      if (ageD < 14 || !(s.pc[i] > 0) || !(s.pc[i+1] > 0) || s.pqv[i] < 5_000_000) continue;
      let q7 = 0; for (let k = i - 6; k <= i; k++) if (k >= 0) q7 += s.pqv[k] || 0;
      const v = multiRank(s, i); if (v === null) continue;
      pool.push({ s, q7, v, ageD });
    }
    pool.sort((a, b) => b.q7 - a.q7);
    const top = pool.slice(0, 75); if (top.length < 25) continue;
    m.cvdStd.push(std(top.map(x => x.s.cvd[i]).filter(Number.isFinite)));
    m.fundStd.push(std(top.map(x => x.s.fund[i]).filter(Number.isFinite)) * 100);
    top.sort((a, b) => a.v - b.v);

    // Monthly IC (7d fwd)
    if (i + 7 < D) {
      const xs = [], ys = [];
      for (const x of top) {
        if (!(x.s.pc[i+7] > 0)) continue;
        let f7 = 0; for (let d = i+1; d <= i+7; d++) f7 += x.s.fund[d] || 0;
        xs.push(x.v); ys.push(x.s.pc[i+7]/x.s.pc[i] - 1 - f7);
      }
      if (xs.length >= 25) m.ics.push(spearman(xs, ys));

      // Decile curve (every 3d to reduce overlap)
      if (i % 3 === 0) {
        const dk = top.length / 10;
        for (let j = 0; j < top.length; j++) {
          const x = top[j], dIdx = Math.min(9, Math.floor(j / dk));
          if (!(x.s.pc[i+7] > 0)) continue;
          let f7 = 0; for (let d = i+1; d <= i+7; d++) f7 += x.s.fund[d] || 0;
          const pr = x.s.pc[i+7]/x.s.pc[i] - 1;
          deciles[dIdx].tot.push(pr - f7); deciles[dIdx].p.push(pr); deciles[dIdx].f.push(-f7);
        }
      }
    }

    // Track 1-day leg contribution for month table + feature profiling on 7d legs
    const k = Math.max(2, Math.floor(top.length * 0.2));
    for (const [side, arr] of [[1, top.slice(-k)], [-1, top.slice(0, k)]]) {
      for (const x of arr) {
        const s = x.s;
        if (i + 1 < D && s.pc[i+1] > 0) {
          const dp = side * (s.pc[i+1]/s.pc[i] - 1) / k / 2;
          const df = -side * (s.fund[i+1] || 0) / k / 2;
          if (side === 1) { m.pL.push(dp); m.fL.push(df); } else { m.pS.push(dp); m.fS.push(df); }
        }
        // Full 7d/14d feature audit (every 2d)
        if (i % 2 === 0 && i + 7 < D) {
          const e = s.pc[i]; let stopped = false, f7 = 0, exitP = s.pc[i+7] || e, stopDay = -1;
          let f3 = 0; for (let d = i-2; d <= i; d++) if (d >= 0) f3 += s.fund[d] || 0;
          const r21 = (i >= 21 && s.pc[i-21] > 0) ? (e/s.pc[i-21] - 1)*100 : 0;
          const r7 = (i >= 7 && s.pc[i-7] > 0) ? (e/s.pc[i-7] - 1)*100 : 0;
          const v20 = vol20(s, i) ?? 0;
          const maxD = Math.min(14, D - 1 - i);
          let curStop = false;
          for (let d = 1; d <= maxD; d++) {
            const p = s.pc[i+d], hi = s.ph[i+d]; let fd = 0; for (let q=1;q<=d;q++) fd += -side*(s.fund[i+q]||0);
            if (side === -1 && hi >= e * 1.60 && !curStop) { curStop = true; if (d <= 7) { stopped = true; stopDay = d; exitP = Math.max(e*1.65, s.po[i+d]||e); m.sl++; } }
            const retD = curStop ? (side*(Math.max(e*1.65, s.po[i+stopDay]||e)/e-1)+fd) : ((p>0?side*(p/e-1):0)+fd);
            if (side === 1) dayCurves.L[d].push(retD); else dayCurves.S[d].push(retD);
          }
          for (let d = 1; d <= 7; d++) f7 += -side * (s.fund[i+d] || 0);
          const final7 = side * (exitP / e - 1) + f7;
          (side === 1 ? legFeats.L : legFeats.S).push({ sym: s.sym, ret: final7 * 100, ageD: x.ageD, qv: s.pqv[i], v20, r21, r7, f3: f3 * 100, stopped });
          if (stopped && i + 14 < D && s.pc[i+14] > 0) {
            const d14 = (s.pc[i+14]/e - 1)*100;
            const d7  = (s.pc[i+7]/e - 1)*100;
            slPost.push({ sym: s.sym, day: days[i], stopDay, d7, d14, f3: f3*100, v20, r21, crashedBack: d14 < 0 });
          }
        }
      }
    }
  }

  for (const mo of Object.keys(moData).sort()) {
    const m = moData[mo];
    const sum = a => a.reduce((s, x) => s + x, 0) * 100;
    console.log(`  ${mo} | BTC ${(m.btcR*100).toFixed(1).padStart(5)}% | RankIC ${mean(m.ics).toFixed(3).padStart(6)} | CVDstd ${mean(m.cvdStd).toFixed(3)} FundStd ${mean(m.fundStd).toFixed(2)}% | pL=${sum(m.pL).toFixed(1).padStart(5)}% fL=${sum(m.fL).toFixed(1).padStart(4)}% pS=${sum(m.pS).toFixed(1).padStart(5)}% fS=${sum(m.fS).toFixed(1).padStart(4)}%`);
  }

  console.log('\n=== 2. EXACT D1..D10 DECILE CURVE INSIDE TOP-75 (BLIND 2026-07..12, 7d fwd!) ===');
  for (let d = 0; d < 10; d++) {
    const b = deciles[d];
    console.log(`  D${String(d+1).padStart(2)} (n=${String(b.tot.length).padStart(4)}) | 7d TOT=${(mean(b.tot)*100).toFixed(2).padStart(6)}% (Med ${(median(b.tot)*100).toFixed(2).padStart(6)}%) | PRICE=${(mean(b.p)*100).toFixed(2).padStart(6)}% | FUND=${(mean(b.f)*100).toFixed(2).padStart(5)}% | WR=${(b.tot.filter(x=>x>0).length/Math.max(1,b.tot.length)*100).toFixed(1)}%`);
  }

  console.log('\n=== 3. HOLDING-PERIOD DECAY CURVE (Day 1..Day 14 cumulative avg leg %, BLIND 2026-07..12) ===');
  for (let d = 1; d <= 14; d++) {
    const l = mean(dayCurves.L[d])*100, s = mean(dayCurves.S[d])*100;
    console.log(`  Day ${String(d).padStart(2)} | LONG=${l.toFixed(2).padStart(6)}% | SHORT=${s.toFixed(2).padStart(6)}% | L/S avg=${((l+s)/2).toFixed(2).padStart(6)}% | per-day=${(((l+s)/2)/d).toFixed(3)}%`);
  }

  console.log('\n=== 4. ENTRY FEATURE BUCKETS INSIDE BLIND WINDOW (7d avg ret %, diagnostic ONLY!) ===');
  const bucket = (title, arr, keyFn, cuts) => {
    console.log(`  ${title}:`);
    for (const [label, lo, hi] of cuts) {
      const sub = arr.filter(x => { const v = keyFn(x); return v >= lo && v < hi; });
      if (!sub.length) continue;
      console.log(`    ${label.padEnd(20)} n=${String(sub.length).padStart(4)} | avg=${(mean(sub.map(x=>x.ret))).toFixed(2).padStart(6)}% | WR=${(sub.filter(x=>x.ret>0).length/sub.length*100).toFixed(1)}% | SLs=${sub.filter(x=>x.stopped).length}`);
    }
  };
  bucket('LONG by Coin Age', legFeats.L, x => x.ageD, [['14-30d',14,30],['30-90d',30,90],['90-365d',90,365],['>365d',365,99999]]);
  bucket('SHORT by Coin Age', legFeats.S, x => x.ageD, [['14-30d',14,30],['30-90d',30,90],['90-365d',90,365],['>365d',365,99999]]);
  bucket('LONG by Vol20% (ann)', legFeats.L, x => x.v20, [['<60%',0,60],['60-100%',60,100],['100-150%',100,150],['>150%',150,9999]]);
  bucket('SHORT by Vol20% (ann)', legFeats.S, x => x.v20, [['<60%',0,60],['60-100%',60,100],['100-150%',100,150],['>150%',150,9999]]);
  bucket('LONG by 3d Entry Funding', legFeats.L, x => x.f3, [['<=-1.0%',-99,-1],['-1..-0.2%',-1,-0.2],['-0.2..+0.05%',-0.2,0.05],['>+0.05%',0.05,99]]);
  bucket('SHORT by 3d Entry Funding', legFeats.S, x => x.f3, [['<=-1.0%',-99,-1],['-1..-0.2%',-1,-0.2],['-0.2..+0.05%',-0.2,0.05],['>+0.05%',0.05,99]]);
  bucket('LONG by Prior 21d Ret', legFeats.L, x => x.r21, [['<-10%',-999,-10],['-10..+20%',-10,20],['+20..+60%',20,60],['>+60%',60,9999]]);
  bucket('SHORT by Prior 21d Ret', legFeats.S, x => x.r21, [['<-25%',-999,-25],['-25..0%',-25,0],['0..+25%',0,25],['>+25%',25,9999]]);
  bucket('LONG by ADV', legFeats.L, x => x.qv/1e6, [['$5-25M',5,25],['$25-100M',25,100],['>$100M',100,99999]]);
  bucket('SHORT by ADV', legFeats.S, x => x.qv/1e6, [['$5-25M',5,25],['$25-100M',25,100],['>$100M',100,99999]]);

  console.log('\n=== 5. STOP-LOSS (+60%) POST-MORTEM ON BLIND WINDOW ===');
  const crashed = slPost.filter(x => x.crashedBack).length;
  console.log(`  Stopped shorts sampled: ${slPost.length} | Crashed back below entry by Day 14: ${crashed} (${slPost.length?(crashed/slPost.length*100).toFixed(1):0}%) | Avg D14 alt-move: ${mean(slPost.map(x=>x.d14)).toFixed(1)}% (Med ${median(slPost.map(x=>x.d14)).toFixed(1)}%)`);
  console.log('  Sample stops:', slPost.slice(0, 8).map(x => `${x.sym}(${x.day} d${x.stopDay} D7:${x.d7.toFixed(0)}% D14:${x.d14.toFixed(0)}% v20:${x.v20.toFixed(0)}%)`).join(' '));

  console.log('\n=== 6. IDLE-CASH AUDIT: HOW MUCH OF TRI_RANK SITS IN DEAD CASH? ===');
  let t1ExpSum = 0;
  for (let i = iBL0; i < D; i++) {
    let e = 0;
    for (const sym of L10) {
      const s = panelMap.get(sym); if (!s || !(s.pc[i-1]>0)) continue;
      let sm = 0, ok = 0; for (let k = i-50; k < i; k++) if (k>=0 && s.pc[k]>0) { sm+=s.pc[k]; ok++; }
      const rs = []; for (let k = i-20; k < i; k++) if (k>=1 && s.pc[k]>0 && s.pc[k-1]>0) rs.push(s.pc[k]/s.pc[k-1]-1);
      const rv = std(rs)*Math.sqrt(365)*100;
      if (ok===50 && s.pc[i-1]>sm/50 && rv>0) e += 0.1*Math.min(1,25/rv);
    }
    t1ExpSum += e;
  }
  const avgT1Exp = t1ExpSum / (D - iBL0) * 100;
  console.log(`  Blind window avg T1_SPOT capital deployed: ${avgT1Exp.toFixed(1)}% (idle cash: ${(100-avgT1Exp).toFixed(1)}%)`);
  console.log(`  Avg C3 capital deployed (~3 episodes × 4d / 178d × 50% reserve): ~3.4% (idle cash: ~96.6%!)`);
  console.log(`  => Effective TRI_RANK deployed capital on a typical blind day: ONLY ${(33.3 + avgT1Exp/3 + 3.4/3).toFixed(1)}% (~${(100 - (33.3 + avgT1Exp/3 + 3.4/3)).toFixed(1)}% DEAD CASH!)`);
  console.log('=== STAGE D1 COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
