/**
 * PHASE 64 — ORTHOGONALITY, REGIME BREAKDOWN & SIZING FRONTIER FOR `A_REBORN_PRO`
 *
 * Tests 5 un-tested first-principles questions on exact `52k`-bar `15m` MTM daily returns:
 *   H1. Asymmetric FS vs CAP sizing (`0.5/1.0`, `1.0/1.0`, `0.75/1.25`, `0.5/1.5`, `CAP-only`)
 *   H2. Inverse-ATR / SL-risk sizing on 48h `A_REBORN_PRO` (0.75%, 1.0%, 1.5% risk/trade, capped <=1.5x margin)
 *   H3. Regime autopsy: BTC bull vs bear (`btcAboveSma50`, `btcChg7d > 5% / < -5%`), V5 drawdowns,
 *       AND `DD-Brake (12/6 -> 0.6x)` on `A_REBORN_PRO`
 *   H4. TRUE Orthogonality vs `P1_ENS_V5` AND `C1/C3` proxy (`CAP` crash-day) AND `T1` (BTC SMA50+Vol25%!)
 *       -> check if `A_REBORN_PRO` is genuinely a 4th orthogonal pillar alongside `V5 + C3 + T1`!
 *   H5. Exact `A_REBORN_PRO` edge decay across `H2_25 | H1_26 | H2_26` separately for `FS48` and `CAP48`
 *       (is `FS48` actually decaying or steady? is `CAP48` decaying or accelerating?)
 *   H6. What if `A_REBORN_PRO` holds an overlapping `FS48`+`CAP48` on the SAME day (long/short hedging vs net beta)?
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const N_DAYS = allDays.length;
const T0 = Date.parse(allDays[0] + 'T00:00:00Z');
const T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (xs, ys) => {
  const mx = mean(xs), my = mean(ys);
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  const vx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const vy = ys.reduce((a, y) => a + (y - my) ** 2, 0);
  return vx > 0 && vy > 0 ? num / Math.sqrt(vx * vy) : 0;
};
const dayIdx = new Map(allDays.map((d, i) => [d, i]));

// Also construct real T1 proxy (BTC > SMA50 * Vol25% daily?) from `btcChg24` embedded in events!
const btcDailyChg = new Float64Array(N_DAYS);
const btcAbove = new Int8Array(N_DAYS).fill(-1);
for (const e of events) {
  const di = dayIdx.get(new Date(e.ts).toISOString().slice(0, 10));
  if (di == null) continue;
  if (Number.isFinite(e.btcChg24)) btcDailyChg[di] = e.btcChg24 / 100;
  if (e.btcAboveSma50 != null) btcAbove[di] = e.btcAboveSma50 ? 1 : 0;
}
// Forward-fill btcAbove
for (let d = 1; d < N_DAYS; d++) if (btcAbove[d] === -1) btcAbove[d] = btcAbove[d - 1];
const t1Ret = allDays.map((_, d) => (d > 0 && btcAbove[d - 1] === 1 ? Math.max(-0.2, Math.min(0.2, btcDailyChg[d] * 0.5)) : 0));

function simLeg(ev, { bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  if (!ev.fwd?.length) return null;
  const entry = ev.nextOpen; if (!(entry > 0)) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const slDistFrac = dist / entry;
  const sl = isShort ? entry + dist : entry - dist;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  let xp = entry, cf = 0, ei = 0, reason = 'TIME';
  const lim = Math.min(bars, ev.fwd.length);
  const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? h >= sl : l <= sl) {
      const base = isShort ? Math.max(sl, o) : Math.min(sl, o);
      xp = isShort ? base * (1 + stopSlipPct / 100) : base * (1 - stopSlipPct / 100);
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
  return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path, slDistFrac, reason };
}

function run(label, {
  maxOpen = 20, pctEq = 0.05, cdHrs = 24,
  fsMult = 1.0, capMult = 1.0,
  riskPctEq = 0, maxSlotPct = 0.08,
  ddBrake = false,
  fsFilter = () => true, capFilter = () => true,
  printHalves = false
} = {}) {
  let eq = 1000, pk = 1000, braking = false, open = [], act = new Set(), cd = new Map(), trades = [], liqs = 0;
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= ts) {
        eq += o.pnl; if (eq > pk) pk = eq;
        const ddNow = (pk - eq) / pk * 100;
        if (ddBrake) { if (ddNow >= 12) braking = true; else if (ddNow <= 6) braking = false; }
        if (cdHrs > 0) cd.set(o.sym, o.exitTs + cdHrs * HOUR_MS);
        act.delete(o.sym); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && ev.fundRate < 0 && fsMult > 0 && fsFilter(ev);
    const isCap = ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0 && capMult > 0 && capFilter(ev);
    if (!isFs && !isCap) continue;
    if (act.has(ev.sym) || (cdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) || open.length >= maxOpen) continue;
    const out = simLeg(ev); if (!out) continue;
    const brakeScale = ddBrake && braking ? 0.6 : 1.0;
    const sideMult = isFs ? fsMult : capMult;
    let margin = riskPctEq > 0
      ? Math.min(eq * maxSlotPct, (eq * riskPctEq) / Math.max(0.05, out.slDistFrac))
      : eq * pctEq * sideMult;
    margin *= brakeScale;
    const used = open.reduce((s, o) => s + o.margin, 0);
    if (margin < 10 || eq - used < margin) continue;
    let pnl = margin * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    const tr = { sym: ev.sym, code: ev.code, half: ev.half, ts: ev.ts, exitTs: out.exitTs, btcAbove: ev.btcAboveSma50, btc7d: ev.btcChg7d, margin, pnl, r: out.r, path: out.path };
    act.add(ev.sym); open.push(tr); trades.push(tr);
  }
  flush(1e15);
  const nBarsTotal = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const realDiff = new Float64Array(nBarsTotal + 2);
  const mtmCl = new Float64Array(nBarsTotal), mtmW = new Float64Array(nBarsTotal);
  for (const t of trades) {
    const sIdx = Math.max(0, Math.floor((t.ts - T0) / BAR_MS));
    const eIdx = Math.min(nBarsTotal - 1, sIdx + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) {
      const bi = sIdx + k; if (bi >= nBarsTotal) break;
      mtmCl[bi] += Math.max(-t.margin, t.margin * (t.path[k].c / 100));
      mtmW[bi] += Math.max(-t.margin, t.margin * (t.path[k].w / 100));
    }
    realDiff[Math.min(nBarsTotal, eIdx)] += t.pnl;
  }
  let runReal = 1000, pkW = 1000, ddW = 0, prevEq = 1000, lastD = -1;
  const dRet = new Array(N_DAYS).fill(0);
  for (let bi = 0; bi < nBarsTotal; bi++) {
    runReal += realDiff[bi];
    const eW = runReal + mtmW[bi], eCl = runReal + mtmCl[bi];
    if (eW > pkW) pkW = eW; ddW = Math.max(ddW, (pkW - eW) / pkW * 100);
    const di = Math.floor((bi * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastD && bi % 96 === 95) {
      dRet[di] = prevEq > 0 ? (eCl - prevEq) / prevEq : 0; prevEq = eCl; lastD = di;
    }
  }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  const byH = ['H2_25', 'H1_26', 'H2_26'].map((h) => trades.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const gP = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(5)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | PF ${(gN>0?gP/gN:0).toFixed(2)} tr=${String(trades.length).padStart(3)} | [${byH.map((v)=>v.toFixed(0)).join('/')}]`);
  if (printHalves) {
    for (const c of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
      const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => {
        const sub = trades.filter((t) => t.code === c && t.half === h);
        return `${h}:${sub.length}/$${sub.reduce((s, t) => s + t.pnl, 0).toFixed(0)}`;
      });
      console.log(`   ${c.padEnd(18)}: ${hs.join(' | ')}`);
    }
  }
  return { dRet, eq, ddW, sr, cal, trades };
}

console.log('=== H1 & H2: ASYMMETRIC FS/CAP WEIGHTING, INVERSE-ATR RISK SIZING & DD-BRAKE (`<=1.0x`!) ===');
const pro = run('BASE PRO (FS 5% / CAP 5%)', { printHalves: true });
run('Asym: FS 3.5% / CAP 6.5%', { fsMult: 0.7, capMult: 1.3 });
run('Asym: FS 2.5% / CAP 7.5%', { fsMult: 0.5, capMult: 1.5 });
run('Asym: FS 2.5% / CAP 5.0%', { fsMult: 0.5, capMult: 1.0 });
run('CAP ONLY (7.5%, 13 slots)', { fsMult: 0, capMult: 1.5, maxOpen: 13 });
run('CAP ONLY (5.0%, 20 slots)', { fsMult: 0, capMult: 1.0 });
run('FS ONLY  (5.0%, 20 slots)', { fsMult: 1.0, capMult: 0 });
run('Inv-ATR Risk 0.75% (cap 8%/slot)', { riskPctEq: 0.0075, maxSlotPct: 0.08 });
run('Inv-ATR Risk 1.00% (cap 8%/slot)', { riskPctEq: 0.010, maxSlotPct: 0.08 });
run('Inv-ATR Risk 1.50% (cap 10%/slot)', { riskPctEq: 0.015, maxSlotPct: 0.10 });
run('BASE PRO + DD-Brake 12/6->0.6x', { ddBrake: true });

console.log('\n=== H3: BTC REGIME AUTOPSY (BULL vs BEAR & ALTSEASON SQUEEZE!) ===');
const fsT = pro.trades.filter((t) => t.code === 'FLIP_SHORT');
const capT = pro.trades.filter((t) => t.code === 'CAPITULATION_FLIP');
const stat = (lbl, arr) => console.log(`  ${lbl.padEnd(34)} | n=${String(arr.length).padStart(3)} | avg ${mean(arr.map(t=>t.r)).toFixed(2).padStart(6)}% | sum $${arr.reduce((s,t)=>s+t.pnl,0).toFixed(0).padStart(5)} | WR ${(arr.filter(t=>t.r>0).length/Math.max(1,arr.length)*100).toFixed(1)}%`);
stat('FS48 | BTC > SMA50 (bull)', fsT.filter((t) => t.btcAbove === true));
stat('FS48 | BTC <= SMA50 (bear)', fsT.filter((t) => t.btcAbove === false));
stat('FS48 | BTC 7d > +5% (hot)', fsT.filter((t) => t.btc7d > 5));
stat('FS48 | BTC 7d [-5%, +5%] (chop)', fsT.filter((t) => t.btc7d >= -5 && t.btc7d <= 5));
stat('FS48 | BTC 7d < -5% (dump)', fsT.filter((t) => t.btc7d < -5));
stat('CAP48 | BTC > SMA50 (bull)', capT.filter((t) => t.btcAbove === true));
stat('CAP48 | BTC <= SMA50 (bear)', capT.filter((t) => t.btcAbove === false));
stat('CAP48 | BTC 7d > +5% (hot)', capT.filter((t) => t.btc7d > 5));
stat('CAP48 | BTC 7d [-5%, +5%] (chop)', capT.filter((t) => t.btc7d >= -5 && t.btc7d <= 5));
stat('CAP48 | BTC 7d < -5% (dump)', capT.filter((t) => t.btc7d < -5));

// Test regime-gated FS48/CAP48 cleanly
console.log('  -- Candidate Regime Gates --');
run('FS skip when BTC7d>+5%', { fsFilter: (e) => !(e.btcChg7d > 5) });
run('FS skip when BTC>SMA50', { fsFilter: (e) => !e.btcAboveSma50 });
run('CAP skip when BTC7d>+5%', { capFilter: (e) => !(e.btcChg7d > 5) });

console.log('\n=== H4: ORTHOGONALITY MATRIX & V5 BLEND FRONTIER (TRUE DAILY MTM!) ===');
const fsOnly = run('fs_ret', { fsMult: 1, capMult: 0 });
const capOnly = run('cap_ret', { fsMult: 0, capMult: 1 });
// Also check P1_ENS_V5 worst drawdown days!
let v5Pk = 1, v5Dd = new Float64Array(N_DAYS), v5Eq = 1;
for (let d = 0; d < N_DAYS; d++) { v5Eq *= (1 + v5Ret[d]); v5Pk = Math.max(v5Pk, v5Eq); v5Dd[d] = (v5Pk - v5Eq) / v5Pk * 100; }
const v5StressDays = allDays.map((_, d) => d).filter((d) => v5Ret[d] <= -0.015);
const proStressMean = mean(v5StressDays.map((d) => pro.dRet[d])) * 100;
console.log(`  rho(PRO, V5)   = ${pearson(pro.dRet, v5Ret).toFixed(3)} | rho(FS, V5) = ${pearson(fsOnly.dRet, v5Ret).toFixed(3)} | rho(CAP, V5) = ${pearson(capOnly.dRet, v5Ret).toFixed(3)}`);
console.log(`  rho(PRO, T1*)  = ${pearson(pro.dRet, t1Ret).toFixed(3)} | rho(FS, CAP)= ${pearson(fsOnly.dRet, capOnly.dRet).toFixed(3)}`);
console.log(`  On ${v5StressDays.length} V5 worst days (V5 <= -1.5%): mean PRO daily return = ${proStressMean >= 0 ? '+' : ''}${proStressMean.toFixed(3)}% (crash hedge?)`);
const blend = (lbl, wV5, wP) => {
  let e = 10000, pk = 10000, dd = 0;
  const rs = allDays.map((_, i) => { const r = wV5 * v5Ret[i] + wP * pro.dRet[i]; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  const cal = dd > 0 ? (((e / 10000) ** (365 / N_DAYS) - 1) * 100) / dd : 0;
  console.log(`  ${lbl.padEnd(32)} | $${e.toFixed(0).padStart(6)} | DD ${dd.toFixed(1)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2)}`);
};
blend('100% V5', 1.0, 0.0);
blend('85% V5 + 15% A_REBORN_PRO', 0.85, 0.15);
blend('75% V5 + 25% A_REBORN_PRO', 0.75, 0.25);
blend('65% V5 + 35% A_REBORN_PRO', 0.65, 0.35);
blend('50% V5 + 50% A_REBORN_PRO', 0.50, 0.50);
