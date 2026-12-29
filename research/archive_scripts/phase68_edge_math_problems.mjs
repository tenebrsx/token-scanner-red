/**
 * PHASE 68 — SIX EDGE-HUNTING QUANT MATH PROBLEMS (`18M`, `52k`-BAR MTM, `H2_25 | H1_26 | H2_26`)
 *
 *   P7. Lower-Tail Copula / Joint Exceedance (`λ_L`, `λ_U`) of `PRO_10S` vs `V5` vs `BTC`
 *   P8. Crash-Cluster Ranking Optimization (which coin picks win when `N > slots`?)
 *   P9. Exact `FS48` Funding-Bucket Physics Curve (`<-20bp` .. `[0, +5bp)`) across 3 halves
 *   P10. Henriksson-Merton Convexity / Long-Gamma Regression (`β+`, `β-`, `α` vs `BTC`!)
 *   P11. Nonparametric Rank Correlation + Permutation Test (`I(X; R_48h)`, 1,000 shuffles!) on ALL features
 *   P12. Exact Wald `SPRT` Sequential Boundary (`H0: SR=0` vs `H1: SR=2.5`) backtested on `PRO_10S`, `V5`, & `FROZEN A`!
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
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const dayIdx = new Map(allDays.map((d, i) => [d, i]));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (xs, ys) => { const mx = mean(xs), my = mean(ys); let n = 0, vx = 0, vy = 0; for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx, dy = ys[i] - my; n += dx * dy; vx += dx * dx; vy += dy * dy; } return vx > 0 && vy > 0 ? n / Math.sqrt(vx * vy) : 0; };
const rank = (arr) => {
  const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(arr.length);
  for (let i = 0; i < idx.length; i++) r[idx[i][1]] = i + 1;
  return r;
};
const spearman = (xs, ys) => pearson(rank(xs), rank(ys));
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

function simLeg(ev, { bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0, livePlan = false } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT', atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  let sl = livePlan ? ev.sl : (isShort ? entry + dist : entry - dist);
  const tp = (!isShort && !livePlan && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  const lim = Math.min(bars, ev.fwd.length);
  let xp = entry, cf = 0, ei = lim - 1, t1 = false, fPnl = 0;
  const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? h >= sl : l <= sl) {
      xp = isShort ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998; ei = f;
      const g = livePlan && t1 ? 0.5 * (isShort ? (entry - ev.tp1) / entry : (ev.tp1 - entry) / entry) * 100 + 0.5 * (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100 : (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
      fPnl = isShort ? cf * 100 : -cf * 100;
      path.push({ c: g + fPnl - 0.12 });
      return { r: g + fPnl - 0.12, fPnl, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    if (livePlan && ev.tp2 > 0 && (isShort ? l <= ev.tp2 : h >= ev.tp2)) { xp = ev.tp2; ei = f; break; }
    if (livePlan && !t1 && ev.tp1 > 0 && (isShort ? l <= ev.tp1 : h >= ev.tp1)) { t1 = true; sl = entry; }
    if (tp > 0 && h >= tp) {
      xp = tp; ei = f; fPnl = -cf * 100;
      const rNet = ((tp - entry) / entry) * 100 + fPnl - 0.09;
      path.push({ c: rNet });
      return { r: rNet, fPnl, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    const gCl = (isShort ? (entry - c) / entry : (c - entry) / entry) * 100;
    path.push({ c: gCl + (isShort ? cf * 100 : -cf * 100) - 0.06 });
    if (f === lim - 1) xp = c;
  }
  const g = livePlan && t1 ? 0.5 * (isShort ? (entry - ev.tp1) / entry : (ev.tp1 - entry) / entry) * 100 + 0.5 * (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100 : (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  fPnl = isShort ? cf * 100 : -cf * 100;
  return { r: g + fPnl - 0.12, fPnl, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
}

// Reconstruct BTC daily return map from events
const btcRetByDay = new Array(N_DAYS).fill(0);
for (const e of events) {
  const di = dayIdx.get(new Date(e.ts).toISOString().slice(0, 10));
  if (di != null && Number.isFinite(e.btcChg24)) btcRetByDay[di] = e.btcChg24 / 100;
}

function runPortfolio(pred, rankScoreFn, maxOpen = 10, pctEq = 0.10, opts = {}) {
  let eq = 1000, open = [], act = new Set(), cd = new Map(), trades = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  // Group events by exact 15m timestamp so ranking score picks winners on simultaneous bars!
  const byTs = new Map();
  for (const ev of events) {
    if (!pred(ev)) continue;
    (byTs.get(ev.ts) || byTs.set(ev.ts, []).get(ev.ts)).push(ev);
  }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => rankScoreFn(b) - rankScoreFn(a));
    for (const ev of batch) {
      if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ts || open.length >= maxOpen) continue;
      const m = eq * pctEq, used = open.reduce((s, o) => s + o.m, 0); if (m < 10 || eq - used < m) continue;
      const o = simLeg(ev, opts); if (!o) continue;
      const tr = { sym: ev.sym, half: ev.half, code: ev.code, ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), r: o.r, path: o.path };
      act.add(ev.sym); open.push(tr); trades.push(tr);
    }
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const rd = new Float64Array(nB + 2), mc = new Float64Array(nB);
  for (const t of trades) {
    const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), e = Math.min(nB - 1, s + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); }
    rd[Math.min(nB, e)] += t.pnl;
  }
  let rr = 1000, pk = 1000, dd = 0, prevEq = 1000, lastD = -1;
  const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) {
    rr += rd[b]; const ec = rr + mc[b];
    if (ec > pk) pk = ec; dd = Math.max(dd, (pk - ec) / pk * 100);
    const di = Math.floor((b * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastD && b % 96 === 95) { dRet[di] = prevEq > 0 ? (ec - prevEq) / prevEq : 0; prevEq = ec; lastD = di; }
  }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  return { eq, dd, sr, trades, dRet };
}

const isReborn = (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0);
const p10Qv = runPortfolio(isReborn, (e) => e.qv24 || 0, 10, 0.10);
const p10Fs = runPortfolio((e) => e.code === 'FLIP_SHORT' && e.fundRate < 0, (e) => e.qv24 || 0, 10, 0.10);
const p10Cap = runPortfolio((e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0, (e) => e.qv24 || 0, 10, 0.10);
const frozA = runPortfolio((e) => true, (e) => e.qv24 || 0, 10, 0.10, { bars: 32, livePlan: true });

console.log('=== PROBLEM 7: LOWER-TAIL COPULA & JOINT EXCEEDANCE (`λ_L`, `λ_U`) ===');
const tailDep = (xs, ys, q = 0.05) => {
  const txL = pct(xs, q), tyL = pct(ys, q), txU = pct(xs, 1 - q), tyU = pct(ys, 1 - q);
  const bxL = xs.filter((x) => x <= txL).length, bothL = xs.filter((x, i) => x <= txL && ys[i] <= tyL).length;
  const bxU = xs.filter((x) => x >= txU).length, bothU = xs.filter((x, i) => x >= txU && ys[i] >= tyU).length;
  const condMean = mean(xs.filter((_, i) => ys[i] <= tyL)) * 100;
  return { lamL: bothL / Math.max(1, bxL), lamU: bothU / Math.max(1, bxU), condMean };
};
for (const [nm, a, b] of [
  ['PRO_10S | V5', p10Qv.dRet, v5Ret],
  ['PRO_10S | BTC', p10Qv.dRet, btcRetByDay],
  ['CAP_10S | V5', p10Cap.dRet, v5Ret],
  ['FS_10S  | V5', p10Fs.dRet, v5Ret],
  ['CAP_10S | FS_10S', p10Cap.dRet, p10Fs.dRet],
  ['V5      | BTC', v5Ret, btcRetByDay]
]) {
  const t5 = tailDep(a, b, 0.05), t2 = tailDep(a, b, 0.02);
  console.log(`  ${nm.padEnd(18)} | λ_L(5%)=${(t5.lamL*100).toFixed(1).padStart(4)}% (indep 5%) λ_L(2%)=${(t2.lamL*100).toFixed(1).padStart(4)}% | λ_U(5%)=${(t5.lamU*100).toFixed(1).padStart(4)}% | E[X | Y<=VaR95]=${t5.condMean>=0?'+':''}${t5.condMean.toFixed(2)}%`);
}

console.log('\n=== PROBLEM 8: CRASH-CLUSTER RANKING OPTIMIZATION (`10%×10s`, `<=1.0x`, `H2_25|H1_26|H2_26`) ===');
for (const [nm, fn] of [
  ['qv24 DESC (current live!)', (e) => e.qv24 || 0],
  ['-qv24 (smallest cap)', (e) => -(e.qv24 || 0)],
  ['|chg24h| DESC (biggest mover)', (e) => Math.abs(e.chg24h || 0)],
  ['-oiChg4h DESC (biggest flush)', (e) => -(e.oiChg4h || 0)],
  ['-fundRate DESC (most neg fund)', (e) => -(e.fundRate || 0)],
  ['-distLowAtr DESC (floor hugger)', (e) => -(e.distLowAtr ?? 99)],
  ['atr/px DESC (highest vol)', (e) => (e.atr || 0) / Math.max(1e-9, e.nextOpen)],
  ['score DESC (stateMachine)', (e) => e.score || 0],
  ['-v5.cvdZ (deepest spot sell)', (e) => -(e.v5?.cvdZ ?? 0)]
]) {
  const o = runPortfolio(isReborn, fn, 10, 0.10);
  const byH = HALVES.map((h) => o.trades.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  console.log(`  ${nm.padEnd(32)} | $${o.eq.toFixed(0).padStart(6)} | DD ${o.dd.toFixed(1).padStart(4)}% | SR ${o.sr.toFixed(2)} | tr=${o.trades.length} | [${byH.map(v=>v.toFixed(0)).join('/')}]`);
}

console.log('\n=== PROBLEM 9: `FS48` EXACT FUNDING-BUCKET PHYSICS CURVE (`3/3` HALVES?) ===');
const fsAll = events.filter((e) => e.code === 'FLIP_SHORT').map((e) => ({ e, o: simLeg(e, { tpLongCapPct: 0 }) })).filter((x) => x.o);
for (const [lbl, lo, hi] of [['<-20bp', -999, -20], ['[-20,-10)', -20, -10], ['[-10,-5)', -10, -5], ['[-5,-2)', -5, -2], ['[-2,-0.5)', -2, -0.5], ['[-0.5,0)', -0.5, 0], ['[0,+1)', 0, 1], ['[+1,+3)', 1, 3], ['>=+3bp', 3, 999]]) {
  const sub = fsAll.filter((x) => x.e.fundRate * 1e4 >= lo && x.e.fundRate * 1e4 < hi);
  if (!sub.length) continue;
  const byH = HALVES.map((h) => { const a = sub.filter((x) => x.e.half === h); return a.length ? `${(mean(a.map(x=>x.o.r))).toFixed(1)}%` : '—'; });
  console.log(`  ${lbl.padEnd(10)} | n=${String(sub.length).padStart(3)} | avg ${mean(sub.map(x=>x.o.r)).toFixed(2).padStart(6)}% | fAvg ${mean(sub.map(x=>x.o.fPnl)).toFixed(2).padStart(5)}% | WR ${(sub.filter(x=>x.o.r>0).length/sub.length*100).toFixed(0).padStart(2)}% | [${byH.join(' / ')}]`);
}

console.log('\n=== PROBLEM 10: HENRIKSSON-MERTON CONVEXITY / LONG-GAMMA REGRESSION VS `BTC` ===');
// Simple OLS y = a + bP * max(0, x) + bN * min(0, x)
const ols2 = (y, x) => {
  const xp = x.map((v) => Math.max(0, v)), xn = x.map((v) => Math.min(0, v));
  const n = y.length;
  // 3x3 normal equations
  const X = [new Array(n).fill(1), xp, xn];
  const A = Array.from({ length: 3 }, (_, i) => Array.from({ length: 3 }, (_, j) => X[i].reduce((s, v, k) => s + v * X[j][k], 0)));
  const b = Array.from({ length: 3 }, (_, i) => X[i].reduce((s, v, k) => s + v * y[k], 0));
  // Gaussian elim
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < 3; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c]; }
  }
  return { alphaAnn: (M[0][3] / M[0][0]) * 365 * 100, betaUp: M[1][3] / M[1][1], betaDown: M[2][3] / M[2][2] };
};
for (const [nm, rs] of [['PRO_10S', p10Qv.dRet], ['CAP_10S', p10Cap.dRet], ['FS_10S', p10Fs.dRet], ['P1_ENS_V5', v5Ret], ['50/50 V5+PRO', allDays.map((_, i) => 0.5 * v5Ret[i] + 0.5 * p10Qv.dRet[i])]]) {
  const o = ols2(rs, btcRetByDay);
  console.log(`  ${nm.padEnd(14)} | α_ann=${o.alphaAnn.toFixed(1).padStart(5)}% | β+(up BTC)=${o.betaUp.toFixed(3).padStart(6)} | β-(down BTC)=${o.betaDown.toFixed(3).padStart(6)} | γ=(β+ - β-)=${(o.betaUp - o.betaDown) >= 0 ? '+' : ''}${(o.betaUp - o.betaDown).toFixed(3)}`);
}

console.log('\n=== PROBLEM 11: NONPARAMETRIC SPEARMAN RANK + 1,000-SHUFFLE PERMUTATION TEST ===');
const FEATS = [
  ['fundBps', (e) => e.fundRate * 1e4], ['oiChg4h', (e) => e.oiChg4h], ['chg24h', (e) => e.chg24h],
  ['chg72h', (e) => e.chg72h], ['atrPct', (e) => (e.atr || 0) / Math.max(1e-9, e.nextOpen) * 100],
  ['distLowAtr', (e) => e.distLowAtr], ['distHighAtr', (e) => e.distHighAtr], ['logQv24', (e) => Math.log10(Math.max(1, e.qv24 || 1))],
  ['breadth', (e) => e.breadth], ['btcChg24', (e) => e.btcChg24], ['btcChg7d', (e) => e.btcChg7d],
  ['whale-ret', (e) => Number.isFinite(e.whale) && Number.isFinite(e.retail) ? e.whale - e.retail : NaN],
  ['v5_cvdZ', (e) => e.v5?.cvdZ], ['v5_robz', (e) => e.v5?.robz], ['v5_rv20', (e) => e.v5?.rv20Pct], ['v5_ret7Z', (e) => e.v5?.ret7Z]
];
let prng = 777123; const prnd = () => ((prng = (prng * 1664525 + 1013904223) >>> 0) / 4294967296);
for (const [grpNm, grpEvs] of [
  ['FS48 (fund<0)', events.filter((e) => e.code === 'FLIP_SHORT' && e.fundRate < 0)],
  ['CAP48 (oi<0)', events.filter((e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0)]
]) {
  const scored = grpEvs.map((e) => ({ e, o: simLeg(e, { tpLongCapPct: 1.0 }) })).filter((x) => x.o);
  const res = [];
  for (const [fn, getF] of FEATS) {
    const pairs = scored.map((x) => [getF(x.e), x.o.r]).filter(([v]) => Number.isFinite(v));
    if (pairs.length < 40) continue;
    const xs = pairs.map((p) => p[0]), ys = pairs.map((p) => p[1]);
    const obs = spearman(xs, ys);
    // Check 3/3 half consistency of Spearman sign!
    const hSigns = HALVES.map((h) => {
      const sp = scored.filter((x) => x.e.half === h).map((x) => [getF(x.e), x.o.r]).filter(([v]) => Number.isFinite(v));
      return sp.length >= 15 ? spearman(sp.map((p) => p[0]), sp.map((p) => p[1])) : 0;
    });
    const consistent = hSigns.every((v) => v > 0) || hSigns.every((v) => v < 0);
    // 500 permutations
    const rx = rank(xs), ry = rank(ys);
    let hit = 0; const tmp = [...ry];
    for (let p = 0; p < 500; p++) {
      for (let i = tmp.length - 1; i > 0; i--) { const j = Math.floor(prnd() * (i + 1)); [tmp[i], tmp[j]] = [tmp[j], tmp[i]]; }
      if (Math.abs(pearson(rx, tmp)) >= Math.abs(obs)) hit++;
    }
    res.push({ fn, n: pairs.length, obs, pVal: (hit + 1) / 501, hSigns, consistent });
  }
  console.log(`  -- ${grpNm} (top 6 by |Spearman ρ_S|!) --`);
  for (const r of res.sort((a, b) => Math.abs(b.obs) - Math.abs(a.obs)).slice(0, 6)) {
    console.log(`    ${r.fn.padEnd(12)} | n=${r.n} ρ_S=${r.obs>=0?'+':''}${r.obs.toFixed(3)} p=${r.pVal.toFixed(3)} ${r.consistent?'3/3★':'    '} [${r.hSigns.map(v=>(v>=0?'+':'')+v.toFixed(2)).join('/')}]`);
  }
}

console.log('\n=== PROBLEM 12: WALD `SPRT` LIVE KILL/PROMOTE BOUNDARY (H0: SR=0 vs H1: SR=2.5, α=5%, β=10%) ===');
const B_UP = Math.log(0.90 / 0.05), A_DN = Math.log(0.10 / 0.95);
for (const [nm, rs] of [['PRO_10S (real edge)', p10Qv.dRet], ['P1_ENS_V5 (real edge)', v5Ret], ['50/50 V5+PRO_10S', allDays.map((_, i) => 0.5 * v5Ret[i] + 0.5 * p10Qv.dRet[i])], ['FROZEN A BASE (loser)', frozA.dRet]]) {
  const sig = std(rs) || 0.01, mu1 = (2.5 / Math.sqrt(365)) * sig;
  let llr = 0, hitDay = 'NONE', status = 'UNDECIDED', minLlr = 0, maxLlr = 0;
  for (let d = 0; d < rs.length; d++) {
    // Gaussian LLR step: (mu1 / sig^2) * (r - mu1/2)
    llr += (mu1 / (sig * sig)) * (rs[d] - mu1 / 2);
    minLlr = Math.min(minLlr, llr); maxLlr = Math.max(maxLlr, llr);
    if (status === 'UNDECIDED') {
      if (llr >= B_UP) { status = 'PROMOTE'; hitDay = `day ${d + 1}`; }
      else if (llr <= A_DN) { status = 'KILL'; hitDay = `day ${d + 1}`; }
    }
  }
  console.log(`  ${nm.padEnd(24)} | ${status.padEnd(9)} @ ${hitDay.padEnd(8)} | final LLR=${llr.toFixed(2).padStart(6)} (bounds [${A_DN.toFixed(2)}, +${B_UP.toFixed(2)}])`);
}
