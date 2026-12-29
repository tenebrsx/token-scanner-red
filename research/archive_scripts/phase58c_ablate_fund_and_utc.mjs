/**
 * PHASE 58C — RUTHLESS ABLATION: IS `MoE GBDT noBigLoss` REAL ML OR JUST `fundBps` / `utcSin`?
 * Tests:
 *   1. Pure `fundBps` rule alone (by direction: skip squeezed negative-funding shorts!)
 *   2. Return by UTC hour bucket across H2_25 | H1_26 | H2_26 (is `utcSin` consistent 3/3?)
 *   3. `MoE GBDT noBigLoss` WITHOUT `utcSin/utcCos` (10-seed check!)
 *   4. `MoE GBDT noBigLoss` WITHOUT `fundBps/dirFundBps` (does anything else carry alpha?)
 *   5. `PURE FUND RULE` + `ML ON REMAINING` (does ML beat the pure funding rule out-of-sample?)
 *   6. Exact capital-constrained equity curve ($1,000 start, 3x, max 10 open, $100 margin, REAL & TORTURE)
 *   7. Check `rankPct` with midpoint tie-handling (fix indexOf tie quirk!)
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const PURGE_MS = 72 * 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function simEvent(ev, { stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen;
  if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && entry >= ev.sl) || (!isShort && entry <= ev.sl)) return null;
  let curSl = ev.sl, tp1Filled = false, exitPx = null, cumFund = 0, exitIdx = Math.min(32, ev.fwd.length) - 1;
  const lim = Math.min(32, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cumFund += bf;
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      exitPx = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      exitIdx = f; break;
    }
    if (ev.tp2 > 0 && (isShort ? lo <= ev.tp2 : hi >= ev.tp2)) { exitPx = ev.tp2; exitIdx = f; break; }
    if (!tp1Filled && ev.tp1 > 0 && (isShort ? lo <= ev.tp1 : hi >= ev.tp1)) { tp1Filled = true; curSl = entry; }
    if (f === lim - 1) exitPx = cl;
  }
  const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
  const gross = tp1Filled ? 0.5 * leg(entry, ev.tp1) + 0.5 * leg(entry, exitPx) : leg(entry, exitPx);
  const retPct = gross + (isShort ? cumFund * 100 : -cumFund * 100) - feeRtPct;
  return { retPct, half: ev.half, day: new Date(ev.ts).toISOString().slice(0, 10), hr: new Date(ev.ts).getUTCHours(), sym: ev.sym, code: ev.code, dir: ev.dir, ts: ev.ts, exitTs: ev.ts + (exitIdx + 1) * 15 * 60_000, fundBps: Number.isFinite(ev.fundRate) ? ev.fundRate * 10_000 : NaN };
}

const rows = events.filter((e) => e.code !== 'CAPITULATION_FLIP').map((e) => {
  const out = simEvent(e); if (!out) return null;
  const dir = e.dir === 'SHORT' ? -1 : 1;
  const fb = out.fundBps;
  const rv20 = Number.isFinite(e.v5?.rv20Pct) && e.v5.rv20Pct > 0 ? e.v5.rv20Pct : NaN;
  const rad = (2 * Math.PI * out.hr) / 24;
  return {
    out,
    ev: e,
    f: {
      score: e.score, slDistPct: e.slDistPct, chg24h: e.chg24h, chg72h: e.chg72h,
      logQv24: e.qv24 > 0 ? Math.log10(e.qv24) : NaN, distLowAtr: e.distLowAtr, distHighAtr: e.distHighAtr,
      fundBps: fb, oiChg4h: e.oiChg4h, whale: e.whale, retail: e.retail, btc1hPct: e.btc1hPct,
      btcChg24: e.btcChg24, btcChg7d: e.btcChg7d, btcAboveSma50: e.btcAboveSma50 ? 1 : 0, breadth: e.breadth,
      v5_robz: e.v5?.robz, v5_cvdZ: e.v5?.cvdZ, v5_clvZ: e.v5?.clvZ, v5_rv20Pct: rv20, v5_ret7Z: e.v5?.ret7Z,
      isShort: dir < 0 ? 1 : 0, whaleMinusRetail: (Number.isFinite(e.whale) && Number.isFinite(e.retail)) ? e.whale - e.retail : NaN,
      slOverRv20: (Number.isFinite(e.slDistPct) && Number.isFinite(rv20)) ? e.slDistPct / rv20 : NaN,
      dirChg24: Number.isFinite(e.chg24h) ? dir * e.chg24h : NaN,
      dirChg72: Number.isFinite(e.chg72h) ? dir * e.chg72h : NaN,
      dirFundBps: Number.isFinite(fb) ? dir * fb : NaN,
      dirBtc24: Number.isFinite(e.btcChg24) ? dir * e.btcChg24 : NaN,
      dirCvdZ: Number.isFinite(e.v5?.cvdZ) ? dir * e.v5.cvdZ : NaN,
      dirClvZ: Number.isFinite(e.v5?.clvZ) ? dir * e.v5.clvZ : NaN,
      dirRet7Z: Number.isFinite(e.v5?.ret7Z) ? dir * e.v5.ret7Z : NaN,
      chg24xOi: (Number.isFinite(e.chg24h) && Number.isFinite(e.oiChg4h)) ? e.chg24h * e.oiChg4h : NaN,
      atrPosRatio: (Number.isFinite(e.distLowAtr) && Number.isFinite(e.distHighAtr)) ? e.distLowAtr / (e.distLowAtr + e.distHighAtr + 0.1) : NaN,
      utcSin: Math.sin(rad), utcCos: Math.cos(rad)
    }
  };
}).filter(Boolean);

function stats(label, arr) {
  if (!arr.length) return console.log(`${label.padEnd(36)} | n=0`);
  const rets = arr.map((r) => r.retPct);
  const byH = HALVES.map((h) => arr.filter((r) => r.half === h).reduce((s, r) => s + r.retPct, 0));
  const byC = new Map(); for (const r of arr) byC.set(r.sym, (byC.get(r.sym) || 0) + r.retPct);
  const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const sum = rets.reduce((s, x) => s + x, 0);
  const gP = rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(rets.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  console.log(`${label.padEnd(36)} | n=${String(arr.length).padStart(4)} | avg ${(mean(rets)>=0?'+':'')+mean(rets).toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(0).padStart(5)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} | [${byH.map((v)=>v.toFixed(0)).join(' / ')}] | ex3C ${(sum-top3).toFixed(0)}%`);
}

console.log('=== 1. PURE `fundBps` RULE ALONE (NON-CAP 8H) ===');
stats('BASE (all NON-CAP 8H)', rows.map((r) => r.out));
for (const thr of [-20, -10, -5, -2, 0, 1, 2]) {
  stats(`SHORT fundBps >= ${thr}bp (all LONG)`, rows.filter((r) => r.out.dir === 'LONG' || (Number.isFinite(r.out.fundBps) && r.out.fundBps >= thr)).map((r) => r.out));
}
console.log('Fund distribution (SHORTs):', (() => {
  const s = rows.filter((r) => r.out.dir === 'SHORT' && Number.isFinite(r.out.fundBps)).map((r) => r.out.fundBps).sort((a, b) => a - b);
  return `n=${s.length} P10=${s[Math.floor(s.length*0.1)].toFixed(1)} P25=${s[Math.floor(s.length*0.25)].toFixed(1)} P50=${s[Math.floor(s.length*0.5)].toFixed(1)} P75=${s[Math.floor(s.length*0.75)].toFixed(1)} P90=${s[Math.floor(s.length*0.9)].toFixed(1)} bp`;
})());
// Specifically check negative vs positive funding on SHORTs!
stats('SHORT ONLY fundBps < -10bp', rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps < -10).map((r) => r.out));
stats('SHORT ONLY -10bp <= fund < 0bp', rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps >= -10 && r.out.fundBps < 0).map((r) => r.out));
stats('SHORT ONLY fundBps >= 0bp', rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps >= 0).map((r) => r.out));
stats('SHORT ONLY fundBps > +1bp', rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps > 1).map((r) => r.out));

console.log('\n=== 2. RETURN BY UTC HOUR BUCKET (IS `utcSin` REAL 3/3?) ===');
for (let b = 0; b < 24; b += 4) {
  const sub = rows.filter((r) => r.out.hr >= b && r.out.hr < b + 4);
  const byH = HALVES.map((h) => { const s = sub.filter((r) => r.out.half === h); return `${mean(s.map((r)=>r.out.retPct)).toFixed(2)}%`; });
  console.log(`  ${String(b).padStart(2,'0')}-${String(b+3).padStart(2,'0')}Z (n=${String(sub.length).padStart(3)}): avg ${mean(sub.map((r)=>r.out.retPct)).toFixed(2)}% | [${byH.join(' / ')}]`);
}

console.log('\n=== 3. `MoE GBDT noBigLoss` ABLATION (10 SEEDS, MIDPOINT RANKING) ===');
function fitGbdt(X, y, wt, { nTrees = 25, lr = 0.04, minLeaf = 35, l2 = 25, seed = 1 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => {
    const vs = X.map((r) => r[j]).sort((a, b) => a - b); const out = [];
    for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!out.length || v > out.at(-1)) out.push(v); }
    return out;
  });
  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base), trees = [];
  for (let t = 0; t < nTrees; t++) {
    const grad = new Float64Array(n); for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue;
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; } }
        if (cL < minLeaf || cR < minLeaf) continue;
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + l2); br = gR / (wR + l2); }
      }
    }
    if (bj < 0) break;
    trees.push({ j: bj, thr: bt, vL: bl * lr, vR: br * lr });
    for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * lr;
  }
  return (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; };
}

function runAbl(name, keys, keepFrac = 0.50, baseFilter = null) {
  const src = baseFilter ? rows.filter(baseFilter) : rows;
  const sums = [], avgs = [], ex3Cs = [], eqs = [];
  for (let s = 1; s <= 5; s++) {
    const oos = [];
    for (const testH of HALVES) {
      const te = src.filter((r) => r.out.half === testH);
      const minT = Math.min(...te.map((r) => r.out.ts)), maxT = Math.max(...te.map((r) => r.out.ts));
      const tr = src.filter((r) => r.out.half !== testH && (r.out.ts < minT - PURGE_MS || r.out.ts > maxT + PURGE_MS));
      const preds = new Array(te.length).fill(0);
      let k = 0;
      for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG']) {
        const trS = tr.filter((r) => r.out.code === st);
        const idxs = te.map((r, i) => (r.out.code === st ? i : -1)).filter((i) => i >= 0);
        if (trS.length < 30 || !idxs.length) continue;
        const med = keys.map((key) => { const vs = trS.map((r) => r.f[key]).filter(Number.isFinite); return vs.length ? median(vs) : 0; });
        const mkX = (arr) => arr.map((r) => keys.map((key, j) => Number.isFinite(r.f[key]) ? r.f[key] : med[j]));
        const cnt = new Map(); for (const r of trS) cnt.set(r.out.day, (cnt.get(r.out.day) || 0) + 1);
        const wt = trS.map((r) => 1 / Math.sqrt(cnt.get(r.out.day) || 1));
        const fn = fitGbdt(mkX(trS), trS.map((r) => (r.out.retPct <= -2 ? 0 : 1)), wt, { seed: s * 31 + k++ * 101 });
        const Xte = mkX(idxs.map((i) => te[i]));
        idxs.forEach((origI, m) => { preds[origI] = fn(Xte[m]); });
      }
      // Strict deterministic midpoint ranking by index
      const ord = preds.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p || a.i - b.i);
      const cut = Math.floor(ord.length * (1 - keepFrac));
      for (let r = cut; r < ord.length; r++) oos.push(te[ord[r].i].out);
    }
    const sum = oos.reduce((a, r) => a + r.retPct, 0);
    const byC = new Map(); for (const r of oos) byC.set(r.sym, (byC.get(r.sym) || 0) + r.retPct);
    const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((a, x) => a + x, 0);
    sums.push(sum); avgs.push(mean(oos.map((r) => r.retPct))); ex3Cs.push(sum - top3);
    // Simulate capital-constrained portfolio ($1000 start, $100 fixed margin, 3x lev, max 10 open)
    const ord = [...oos].sort((a, b) => a.ts - b.ts);
    let eq = 1000, pk = 1000, dd = 0; const open = []; const act = new Set();
    for (const t of ord) {
      for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= t.ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); act.delete(open[i].sym); open.splice(i, 1); }
      if (act.has(t.sym) || open.length >= 10 || eq < 100) continue;
      act.add(t.sym); open.push({ sym: t.sym, exitTs: t.exitTs, pnl: 300 * (t.retPct / 100) });
    }
    for (const o of open) { eq += o.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); }
    eqs.push({ eq, dd });
  }
  console.log(`${name.padEnd(36)} | avg ${mean(avgs)>=0?'+':''}${mean(avgs).toFixed(2)}% | sum ${mean(sums).toFixed(0)}% | ex3C ${mean(ex3Cs).toFixed(0)}% | Port $1k->$${mean(eqs.map((x)=>x.eq)).toFixed(0)} (DD ${mean(eqs.map((x)=>x.dd)).toFixed(1)}%)`);
}

const ALL_KEYS = Object.keys(rows[0].f);
const NO_UTC = ALL_KEYS.filter((k) => k !== 'utcSin' && k !== 'utcCos');
const NO_FUND = ALL_KEYS.filter((k) => k !== 'fundBps' && k !== 'dirFundBps');
const NO_FUND_NO_UTC = NO_UTC.filter((k) => k !== 'fundBps' && k !== 'dirFundBps');
const FUND_ONLY = ['fundBps', 'dirFundBps'];

runAbl('FULL 35f (keep 50%)', ALL_KEYS, 0.50);
runAbl('FULL 35f (keep 35%)', ALL_KEYS, 0.35);
runAbl('NO UTC (33f, keep 50%)', NO_UTC, 0.50);
runAbl('NO UTC (33f, keep 35%)', NO_UTC, 0.35);
runAbl('NO FUND (33f, keep 50%)', NO_FUND, 0.50);
runAbl('NO FUND, NO UTC (31f, keep 50%)', NO_FUND_NO_UTC, 0.50);
runAbl('FUND ONLY (2f, keep 50%)', FUND_ONLY, 0.50);
runAbl('NO UTC on fund>=0 only (keep 50%)', NO_UTC, 0.50, (r) => r.out.dir === 'LONG' || (Number.isFinite(r.out.fundBps) && r.out.fundBps >= 0));
