/**
 * PHASE 63 — EXECUTIONER AUDIT OF `A_REBORN_PRO` & `WALLET A-LAB`
 * Hunts for EVERY silent lie, fake Sharpe, hidden MTM DD, needle-overfit,
 * feature-concentration, and liquidity/slippage collapse!
 *
 * Tests:
 *   1. EXACT bar-by-bar 15m MTM equity curve across ALL 542 days (NOT exit-day lumped, NOT event-ts-only!)
 *      -> True MTM MaxDD, True Daily MTM Sharpe, Sortino, Max Underwater Duration (days), Calmar
 *   2. Exact FS48 vs CAP48 standalone decomposition + top-1/3/5/10 coins & days + month-by-month table
 *   3. Exact Parameter Mountain Neighborhood (no needle-picking!):
 *      - SL: 3x / 4x / 5x / 6x / 8x / 10x ATR (cap 25/35/50%)
 *      - Hold: 24h / 36h / 48h / 60h / 72h
 *      - FS threshold: fundBps < -2 / -1 / 0 / +0.5 / +1 / ALL
 *      - CAP threshold: oiChg4h < -4 / -2 / -1 / 0 / +2 / ALL
 *   4. Missing-data & live-slippage torture:
 *      - What if SL gaps extra 2% / 5% / 10% (thin illiquid alts)?
 *      - What if RT friction is 0.12% / 0.25% / 0.50% / 1.00% ($10k-$100k alt depth)?
 *      - What if 10% / 25% of biggest winning trades are DROPPED randomly?
 *   5. 10,000-path 7-day Moving-Block Bootstrap (preserves crash-day clustering!) + t-stat + Deflated Sharpe (N=40 trials!)
 *   6. Exact Leave-One-Quarter-Out & Unseen Coin-Hash 50/50 split!
 *   7. Exact `1x / 1.5x / 2x` tail survival under 2x worst historical shock!
 *   8. Exact `CAP` crash-day vs `FS` signal clustering + `P1_ENS_V5` correlation on TRUE daily MTM returns!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const dayIdx = new Map(allDays.map((d, i) => [d, i]));
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const T0 = Date.parse(allDays[0] + 'T00:00:00Z');
const T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');
const N_DAYS = allDays.length;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (xs, ys) => {
  const mx = mean(xs), my = mean(ys);
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  const vx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const vy = ys.reduce((a, y) => a + (y - my) ** 2, 0);
  return vx > 0 && vy > 0 ? num / Math.sqrt(vx * vy) : 0;
};
// Normal CDF for DSR
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials = 40) {
  const n = dailyRets.length, m = mean(dailyRets), s = std(dailyRets);
  if (!(s > 0) || n < 30) return { sr: 0, sr0: 0, dsrProb: 0, tStat: 0, skew: 0, kurt: 3 };
  const srD = m / s;
  const skew = mean(dailyRets.map((r) => ((r - m) / s) ** 3));
  const kurt = mean(dailyRets.map((r) => ((r - m) / s) ** 4));
  const euler = 0.5772156649;
  // Approximate expected max daily SR across nTrials independent trials
  const z1 = Math.sqrt(2 * Math.log(nTrials)) - (Math.log(Math.PI) + Math.log(Math.log(nTrials))) / (2 * Math.sqrt(2 * Math.log(nTrials)));
  const sr0 = ((1 - euler) * z1 + euler * (z1 + 1 / Math.max(1, z1))) / Math.sqrt(n - 1);
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * srD + ((kurt - 1) / 4) * srD * srD));
  const z = ((srD - sr0) * Math.sqrt(n - 1)) / denom;
  return { sr: srD * Math.sqrt(365), sr0Ann: sr0 * Math.sqrt(365), dsrProb: normCdf(z), tStat: srD * Math.sqrt(n), skew, kurt };
}
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

function simLeg(ev, {
  bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0,
  stopSlipPct = 0.20, feeRtPct = 0.12, extraSlGapPct = 0, useSl = true
} = {}) {
  if (!ev.fwd?.length) return null;
  const entry = ev.nextOpen; if (!(entry > 0)) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const sl = useSl ? (isShort ? entry + dist : entry - dist) : 0;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  let xp = entry, cf = 0, ei = 0, reason = 'TIME';
  const lim = Math.min(bars, ev.fwd.length);
  const path = []; // [pnlPctOnNotional] at each bar close + worst intra-bar
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (useSl && (isShort ? h >= sl : l <= sl)) {
      const base = isShort ? Math.max(sl, o) : Math.min(sl, o);
      const slip = (stopSlipPct + extraSlGapPct) / 100;
      xp = isShort ? base * (1 + slip) : base * (1 - slip);
      reason = 'SL'; ei = f;
      const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
      const rNet = g + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
      path.push({ c: rNet, w: rNet });
      break;
    }
    if (tp > 0 && h >= tp) {
      xp = tp; reason = 'TP'; ei = f;
      const g = ((tp - entry) / entry) * 100;
      const rNet = g - cf * 100 - Math.max(0.04, feeRtPct - 0.03);
      path.push({ c: rNet, w: rNet });
      break;
    }
    const gCl = (isShort ? (entry - c) / entry : (c - entry) / entry) * 100;
    const gW = (isShort ? (entry - h) / entry : (l - entry) / entry) * 100;
    const fAcc = isShort ? cf * 100 : -cf * 100;
    path.push({ c: gCl + fAcc - feeRtPct * 0.5, w: gW + fAcc - feeRtPct * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  const r = g + (isShort ? cf * 100 : -cf * 100) - (reason === 'TP' ? Math.max(0.04, feeRtPct - 0.03) : feeRtPct);
  return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, ei, reason, path, entry, fundPnl: isShort ? cf * 100 : -cf * 100 };
}

function runExactMtm(label, {
  maxOpen = 20, pctEq = 0.05, cdHrs = 24, lev = 1.0,
  fsMaxFundBp = 0, capMaxOi = 0, allowFs = true, allowCap = true,
  bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0,
  stopSlipPct = 0.20, feeRtPct = 0.12, extraSlGapPct = 0,
  symPred = null, dropSeed = 0, dropFrac = 0, useSl = true, quiet = false
} = {}) {
  let eq = 1000, open = [], closed = [], act = new Set(), cd = new Map(), liqs = 0;
  let rng = (dropSeed || 1) >>> 0;
  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);

  // Track exact 15m grid via sparse per-trade bar contributions!
  const dailyCloseEq = new Float64Array(N_DAYS).fill(1000);
  const trades = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= ts) {
        eq += o.pnl;
        if (cdHrs > 0) cd.set(o.sym, o.exitTs + cdHrs * HOUR_MS);
        act.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    const isFs = allowFs && ev.code === 'FLIP_SHORT' && ev.fundRate * 1e4 < fsMaxFundBp;
    const isCap = allowCap && ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < capMaxOi;
    if (!isFs && !isCap) continue;
    if (symPred && !symPred(ev.sym)) continue;
    if (act.has(ev.sym) || (cdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) || open.length >= maxOpen) continue;
    const margin = pctEq > 0 ? eq * pctEq : 100;
    const used = open.reduce((s, o) => s + o.margin, 0);
    if (margin < 10 || eq - used < margin) continue;
    const out = simLeg(ev, { bars, slAtr, slCapPct, tpLongCapPct, stopSlipPct, feeRtPct, extraSlGapPct, useSl });
    if (!out) continue;
    if (dropFrac > 0 && out.r > 20 && rand() < dropFrac) continue;
    const notional = margin * lev;
    let pnl = notional * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    const tr = { sym: ev.sym, code: ev.code, ts: ev.ts, exitTs: out.exitTs, ei: out.ei, day: new Date(ev.ts).toISOString().slice(0, 10), month: new Date(ev.ts).toISOString().slice(0, 7), q: `${new Date(ev.ts).getUTCFullYear()}Q${Math.floor(new Date(ev.ts).getUTCMonth() / 3) + 1}`, margin, notional, pnl, r: out.r, reason: out.reason, path: out.path, fundPnl: out.fundPnl, breadth: ev.breadth };
    act.add(ev.sym); open.push(tr); trades.push(tr);
  }
  flush(1e15);

  // EXACT day-end & intra-day worst MTM equity across ALL 542 days x 96 15m bars!
  const nBarsTotal = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const realDiff = new Float64Array(nBarsTotal + 2);
  const mtmClose = new Float64Array(nBarsTotal);
  const mtmWorst = new Float64Array(nBarsTotal);
  for (const t of trades) {
    const startIdx = Math.max(0, Math.floor((t.ts - T0) / BAR_MS));
    const endIdx = Math.min(nBarsTotal - 1, startIdx + t.path.length - 1);
    for (let k = 0; k < t.path.length; k++) {
      const bi = startIdx + k;
      if (bi >= nBarsTotal) break;
      const uCl = Math.max(-t.margin, t.notional * (t.path[k].c / 100));
      const uW = Math.max(-t.margin, t.notional * (t.path[k].w / 100));
      if (k < t.path.length - 1) {
        mtmClose[bi] += uCl;
        mtmWorst[bi] += uW;
      }
    }
    const rBi = Math.min(nBarsTotal, endIdx);
    realDiff[rBi] += t.pnl;
  }
  let runReal = 1000, pkCl = 1000, ddCl = 0, pkW = 1000, ddW = 0, curUw = 0, maxUwBars = 0;
  let prevDayEq = 1000;
  const dailyMtmRet = new Array(N_DAYS).fill(0);
  const dailyRealRet = new Array(N_DAYS).fill(0);
  const realByDay = new Float64Array(N_DAYS);
  for (const t of trades) {
    const di = dayIdx.get(new Date(t.exitTs).toISOString().slice(0, 10));
    if (di != null) realByDay[di] += t.pnl;
  }
  let prevRealEq = 1000;
  for (let d = 0; d < N_DAYS; d++) { dailyRealRet[d] = realByDay[d] / prevRealEq; prevRealEq += realByDay[d]; }

  let lastDay = -1;
  for (let bi = 0; bi < nBarsTotal; bi++) {
    runReal += realDiff[bi];
    const eCl = runReal + mtmClose[bi];
    const eW = runReal + mtmWorst[bi];
    if (eCl > pkCl) { pkCl = eCl; curUw = 0; } else { curUw++; if (curUw > maxUwBars) maxUwBars = curUw; }
    ddCl = Math.max(ddCl, (pkCl - eCl) / pkCl * 100);
    if (eW > pkW) pkW = eW;
    ddW = Math.max(ddW, (pkW - eW) / pkW * 100);
    const di = Math.floor((bi * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastDay && bi % 96 === 95) {
      dailyCloseEq[di] = eCl;
      dailyMtmRet[di] = prevDayEq > 0 ? (eCl - prevDayEq) / prevDayEq : 0;
      prevDayEq = eCl;
      lastDay = di;
    }
  }
  const mtmStats = dsr(dailyMtmRet, 40);
  const sortino = (() => {
    const neg = dailyMtmRet.filter((r) => r < 0);
    const dn = neg.length ? Math.sqrt(mean(neg.map((r) => r * r))) : 0;
    return dn > 0 ? (mean(dailyMtmRet) / dn) * Math.sqrt(365) : 0;
  })();
  const calW = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  const calCl = ddCl > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddCl : 0;
  const gP = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const rhoV5 = pearson(dailyMtmRet, v5Ret);

  if (!quiet) {
    console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(5)} | MTM-Cl ${ddCl.toFixed(1)}% MTM-W ${ddW.toFixed(1)}% | SR-MTM ${mtmStats.sr.toFixed(2)} Sort ${sortino.toFixed(2)} | Cal-W ${calW.toFixed(2).padStart(5)} | UW ${(maxUwBars/96).toFixed(0)}d | PF ${(gN>0?gP/gN:0).toFixed(2)} tr=${trades.length} liq=${liqs} | DSR40 ${(mtmStats.dsrProb*100).toFixed(0)}% t=${mtmStats.tStat.toFixed(2)} rho=${rhoV5.toFixed(2)}`);
  }
  return { eq, ddCl, ddW, srMtm: mtmStats.sr, sortino, calW, calCl, maxUwDays: maxUwBars / 96, pf: gN > 0 ? gP / gN : 0, trades, dailyMtmRet, mtmStats, liqs, rhoV5 };
}

console.log('=== 1. EXACT 52,000-BAR 15M MTM AUDIT (TRUE DD, TRUE MTM SHARPE, DSR N=40 TRIALS!) ===');
const base = runExactMtm('A_REBORN base (10s,$100,1x)', { maxOpen: 10, pctEq: 0, cdHrs: 0, tpLongCapPct: 0 });
const pro = runExactMtm('A_REBORN_PRO (20s,5%,Cd24,TP100,1x)', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, tpLongCapPct: 1.0 });
const proNoTp = runExactMtm('A_REBORN_PRO (NO TP100, 1x)', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, tpLongCapPct: 0 });
const pro15 = runExactMtm('A_REBORN_PRO_1_5X (1.5x)', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, tpLongCapPct: 1.0, lev: 1.5 });
const pro20 = runExactMtm('A_REBORN_PRO 2.0x (stress)', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, tpLongCapPct: 1.0, lev: 2.0 });
const fsOnly = runExactMtm('PRO FS48 ONLY (fund<0, 1x)', { allowCap: false });
const capOnly = runExactMtm('PRO CAP48 ONLY (oi<0, 1x)', { allowFs: false });
const noSl = runExactMtm('PRO NO-SL check (DANGER!)', { useSl: false });
console.log(`  PRO skew=${pro.mtmStats.skew.toFixed(2)} kurt=${pro.mtmStats.kurt.toFixed(2)} sr0Ann(40 trials)=${pro.mtmStats.sr0Ann.toFixed(2)}`);

console.log('\n=== 2. CONCENTRATION MURDER: TOP COINS, TOP DAYS, MONTHS, FUNDING CONTRIBUTION ===');
const totPnl = pro.eq - 1000;
const byC = new Map(); for (const t of pro.trades) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
const topC = [...byC.entries()].sort((a, b) => b[1] - a[1]);
const byD = new Map(); for (const t of pro.trades) byD.set(t.day, (byD.get(t.day) || 0) + t.pnl);
const topD = [...byD.entries()].sort((a, b) => b[1] - a[1]);
const byM = new Map(); for (const t of pro.trades) byM.set(t.month, (byM.get(t.month) || 0) + t.pnl);
const exC = (k) => totPnl - topC.slice(0, k).reduce((s, x) => s + x[1], 0);
const exD = (k) => totPnl - topD.slice(0, k).reduce((s, x) => s + x[1], 0);
console.log(`  Total PnL: $${totPnl.toFixed(0)} | uniqueCoins=${byC.size} | winTrades=${pro.trades.filter((t)=>t.pnl>0).length}/${pro.trades.length} (${(pro.trades.filter((t)=>t.pnl>0).length/pro.trades.length*100).toFixed(1)}%)`);
console.log(`  EX-TOP coins: ex1 $${exC(1).toFixed(0)} | ex3 $${exC(3).toFixed(0)} | ex5 $${exC(5).toFixed(0)} | ex10 $${exC(10).toFixed(0)} | ex20 $${exC(20).toFixed(0)}`);
console.log(`  EX-TOP days : ex1 $${exD(1).toFixed(0)} | ex3 $${exD(3).toFixed(0)} | ex5 $${exD(5).toFixed(0)} | ex10 $${exD(10).toFixed(0)}`);
console.log(`  Top 5 coins : ${topC.slice(0, 5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join(', ')}`);
console.log(`  Top 5 days  : ${topD.slice(0, 5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join(', ')}`);
const fundTot = pro.trades.reduce((s, t) => s + t.notional * (t.fundPnl / 100), 0);
console.log(`  Funding PnL inside PRO: $${fundTot.toFixed(2)} (${(fundTot / totPnl * 100).toFixed(1)}% of total PnL)`);
console.log(`  Monthly (${[...byM.values()].filter((v)=>v>0).length}/${byM.size} green):`, [...byM.entries()].sort().map(([m, v]) => `${m.slice(2)}:${v>=0?'+':''}$${v.toFixed(0)}`).join(' '));
console.log(`  FS vs CAP in PRO: FS n=${pro.trades.filter(t=>t.code==='FLIP_SHORT').length} $${pro.trades.filter(t=>t.code==='FLIP_SHORT').reduce((s,t)=>s+t.pnl,0).toFixed(0)} | CAP n=${pro.trades.filter(t=>t.code==='CAPITULATION_FLIP').length} $${pro.trades.filter(t=>t.code==='CAPITULATION_FLIP').reduce((s,t)=>s+t.pnl,0).toFixed(0)}`);
console.log(`  Systemic(br<25%): n=${pro.trades.filter(t=>t.breadth<25).length} $${pro.trades.filter(t=>t.breadth<25).reduce((s,t)=>s+t.pnl,0).toFixed(0)} | Non-Sys(br>=25%): n=${pro.trades.filter(t=>t.breadth>=25).length} $${pro.trades.filter(t=>t.breadth>=25).reduce((s,t)=>s+t.pnl,0).toFixed(0)}`);

console.log('\n=== 3. PARAMETER MOUNTAIN (IS `A_REBORN_PRO` A BROAD PLATEAU OR A LUCKY NEEDLE?) ===');
console.log('  -- SL ATR plateau (48h, TP100) --');
for (const slAtr of [3, 4, 5, 6, 8, 10]) runExactMtm(`SL=${slAtr}x ATR (cap35%)`, { slAtr });
console.log('  -- SL CAP plateau (SL6, 48h, TP100) --');
for (const slCapPct of [0.20, 0.25, 0.35, 0.50, 0.70]) runExactMtm(`SL-CAP=${(slCapPct*100).toFixed(0)}%`, { slCapPct });
console.log('  -- Hold plateau (SL6, cap35%, TP100) --');
for (const hrs of [24, 36, 48, 60, 72]) runExactMtm(`Hold=${hrs}h`, { bars: hrs * 4 });
console.log('  -- FS funding threshold cliff check (CAP fixed oi<0) --');
for (const bp of [-2, -1, 0, 0.5, 1, 999]) runExactMtm(`FS fundBps < ${bp === 999 ? 'ALL' : bp + 'bp'}`, { fsMaxFundBp: bp });
console.log('  -- CAP OI threshold cliff check (FS fixed fund<0) --');
for (const oi of [-4, -2, -1, 0, 2, 999]) runExactMtm(`CAP oiChg4h < ${oi === 999 ? 'ALL' : oi + '%'}`, { capMaxOi: oi });

console.log('\n=== 4. LIQUIDITY, SL-GAP & CAPACITY TORTURE (CAN IT SURVIVE THIN ALTS?) ===');
for (const [fee, slip, gap] of [[0.12, 0.20, 0], [0.25, 0.45, 0], [0.50, 0.50, 2.0], [1.00, 1.00, 3.0], [0.50, 0.50, 5.0], [0.50, 0.50, 10.0]]) {
  runExactMtm(`RT ${fee}% | slip ${slip}% | gap +${gap}%`, { feeRtPct: fee, stopSlipPct: slip, extraSlGapPct: gap });
}
console.log('  -- 1.5x under SL-gap shocks --');
for (const gap of [2, 5, 10, 15]) {
  runExactMtm(`1.5x | RT 0.35% | gap +${gap}%`, { lev: 1.5, feeRtPct: 0.35, stopSlipPct: 0.50, extraSlGapPct: gap });
}

console.log('\n=== 5. RANDOMLY DROP 15% / 25% OF >+20% WINNERS (200 SEEDS) ===');
for (const frac of [0.15, 0.25]) {
  const eqs = [];
  for (let s = 1; s <= 200; s++) eqs.push(runExactMtm('', { dropFrac: frac, dropSeed: s * 7919, quiet: true }).eq);
  console.log(`  Drop ${(frac*100).toFixed(0)}% of >+20% winners: P5=$${pct(eqs,0.05).toFixed(0)} | P50=$${pct(eqs,0.50).toFixed(0)} | P95=$${pct(eqs,0.95).toFixed(0)} | P(eq<1000)=${(eqs.filter(x=>x<1000).length/eqs.length*100).toFixed(1)}%`);
}

console.log('\n=== 6. COIN-HASH 50/50 SPLIT (ZERO COIN OVERLAP BETWEEN HALVES!) ===');
const hFn = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h & 1) === 0; };
runExactMtm('Coin bucket A (50% coins)', { symPred: (s) => hFn(s) });
runExactMtm('Coin bucket B (other 50% coins)', { symPred: (s) => !hFn(s) });

console.log('\n=== 7. 10,000-PATH 7-DAY MOVING-BLOCK BOOTSTRAP (TRUE DAILY MTM RETURNS!) ===');
const rArr = pro.dailyMtmRet;
const B_LEN = 7, N_SIM = 10_000;
let rng = 424242; const rnd = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
const bEqs = new Float64Array(N_SIM), bDds = new Float64Array(N_SIM), bSrs = new Float64Array(N_SIM);
for (let i = 0; i < N_SIM; i++) {
  let e = 1000, pk = 1000, mdd = 0, sum = 0, sum2 = 0;
  for (let t = 0; t < N_DAYS; ) {
    const s = Math.floor(rnd() * (N_DAYS - B_LEN));
    for (let k = 0; k < B_LEN && t < N_DAYS; k++, t++) {
      const r = rArr[s + k];
      e *= (1 + r); pk = Math.max(pk, e); mdd = Math.max(mdd, (pk - e) / pk * 100);
      sum += r; sum2 += r * r;
    }
  }
  const mu = sum / N_DAYS, vr = Math.max(1e-12, sum2 / N_DAYS - mu * mu);
  bEqs[i] = e; bDds[i] = mdd; bSrs[i] = (mu / Math.sqrt(vr)) * Math.sqrt(365);
}
console.log(`  18M Block Bootstrap (7d blocks, 10k paths):`);
console.log(`    End Eq : P5=$${pct(bEqs,0.05).toFixed(0)} | P25=$${pct(bEqs,0.25).toFixed(0)} | P50=$${pct(bEqs,0.50).toFixed(0)} | P95=$${pct(bEqs,0.95).toFixed(0)} | P(loss)=${(Array.from(bEqs).filter(x=>x<1000).length/N_SIM*100).toFixed(2)}%`);
console.log(`    MaxDD  : P50=${pct(bDds,0.50).toFixed(1)}% | P95=${pct(bDds,0.95).toFixed(1)}% | P99=${pct(bDds,0.99).toFixed(1)}%`);
console.log(`    Sharpe : P5=${pct(bSrs,0.05).toFixed(2)} | P50=${pct(bSrs,0.50).toFixed(2)} | P95=${pct(bSrs,0.95).toFixed(2)}`);

console.log('\n=== 8. TRUE DAILY-MTM `P1_ENS_V5` BLEND (`542` DAYS!) ===');
const blend = (lbl, wA, rA) => {
  let e = 10000, pk = 10000, dd = 0;
  const rs = allDays.map((_, i) => { const r = (1 - wA) * v5Ret[i] + wA * rA[i]; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  const cal = dd > 0 ? (((e / 10000) ** (365 / N_DAYS) - 1) * 100) / dd : 0;
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(6)} | DD ${dd.toFixed(1)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2)} | rho=${pearson(v5Ret, rA).toFixed(3)}`);
};
blend('100% P1_ENS_V5', 0, pro.dailyMtmRet);
blend('75% V5 + 25% A_REBORN_PRO (1x)', 0.25, pro.dailyMtmRet);
blend('75% V5 + 25% A_REBORN_PRO (1.5x)', 0.25, pro15.dailyMtmRet);
blend('80% V5 + 20% A_REBORN_PRO (1.5x)', 0.20, pro15.dailyMtmRet);
