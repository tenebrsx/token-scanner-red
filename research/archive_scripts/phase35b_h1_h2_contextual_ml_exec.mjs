/**
 * PHASE 35B — H1->H2 BLIND CONTEXTUAL EXECUTION ML ARENA (PURE ESM JS, ZERO DEPS!)
 *
 * Trains on REAL `1m bookDepth + metrics` episodes (`H1: Jul 15 → Oct 3`, `24h` purge)
 * and evaluates STRICTLY BLIND on `H2: Oct 5 → Dec 25`:
 *   - 15 causal microstructure features (spread, walkImp, clip/b02, OBI02/1/5, quote-pull5m,
 *     takerImb1m, rv30m, oiChg15m, sin/cos UTC hr, isBuy)
 *   - 7 counterfactual execution actions (`TAKER`, `TWAP30`, `P0->TW`, `P5->TW`, `P12->TW`, `SL-P5`, `SL-P12`)
 *   - Models: L2 Logistic `P(fill)` (+ ECE & Brier), Pinball `Q90` tail model,
 *     Contextual Ridge, and **Contextual GBDT (depth-2 boosted trees!)**
 *   - Strict promotion check vs Stage 2 static `ADAPT` using 1,000-trial day-block bootstrap!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [
    ...juneAdv.slice(0, 10).map((x) => x[1]),
    ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  ];
}

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35, slices = 6, stepMin = 5) {
  const part = rem / slices; let cost = 0, perm = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * (drift + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function simParent(fr, i0, sd, sz, offBps, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o; let rem = sz, cost = 0, maker = 0, cur = i0;
  for (const w of [30, 30, 60]) {
    if (rem <= 1) break;
    const basePx = fr[cur].o; if (!(basePx > 0)) break;
    const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, cur - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(fr.length - 35, cur + w);
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + 2.0); maker += t; rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, pf, 6, 5);
  return { costBps: cost / sz, makerFrac: maker / sz };
}

function simSliced(fr, i0, sd, sz, offBps, b02, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o;
  const slices = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / slices;
  let cost = 0, maker = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, start - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part;
    const end = Math.min(fr.length - 2, start + 25);
    for (let k = start; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + cumPerm + 2.0); maker += t; rem -= t; }
    }
    if (rem > 1) {
      const px = fr[end].o, b2 = fr[Math.max(0, end - 1)];
      const imp = estimateBookImpactBps(rem, sd, b2);
      const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
      cost += rem * (drift + cumPerm + imp.totalBps + 5.0);
      cumPerm += pf * imp.impactBps;
    }
  }
  return { costBps: cost / sz, makerFrac: maker / sz };
}

function solveLinear(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i] || 1e-9; for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((row) => row[n]);
}

function fitRidge(X, y, lam = 100) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const yc = Math.max(-250, Math.min(250, y[i]));
    const xi = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += xi[r] * yc;
      for (let c = 0; c < D; c++) XtX[r][c] += xi[r] * xi[c];
      XtX[r][D] += xi[r]; XtX[D][r] += xi[r];
    }
    Xty[D] += yc; XtX[D][D] += 1;
  }
  return solveLinear(XtX, Array.from(Xty));
}

function fitPinballQ(X, y, tau = 0.90, lr = 0.5, epochs = 180) {
  const D = X[0].length;
  const w = new Float64Array(D);
  let b = pctile([...y].sort((a, c) => a - c), tau);
  for (let ep = 0; ep < epochs; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let pred = b; const xi = X[i];
      for (let j = 0; j < D; j++) pred += w[j] * xi[j];
      const err = y[i] - pred;
      const g = err >= 0 ? -tau : (1 - tau); // subgradient of pinball loss
      gb += g; for (let j = 0; j < D; j++) gw[j] += g * xi[j];
    }
    const step = lr / (1 + ep * 0.01);
    b -= step * (gb / X.length);
    for (let j = 0; j < D; j++) w[j] -= step * ((gw[j] + 10 * w[j]) / X.length);
  }
  return { w, b };
}

// Fast pure-JS Gradient-Boosted Depth-2 Regression Trees with L2 leaf reg
function fitBestSplit(X, resid, idxs, cands, lam = 40) {
  let gSum = 0; for (const i of idxs) gSum += resid[i];
  const nTot = idxs.length;
  if (nTot < 40) return null;
  const baseScore = (gSum * gSum) / (nTot + lam);
  let best = { gain: 0, j: -1, thr: 0 };
  for (let j = 0; j < cands.length; j++) {
    for (const thr of cands[j]) {
      let gL = 0, nL = 0;
      for (const i of idxs) if (X[i][j] <= thr) { gL += resid[i]; nL++; }
      const nR = nTot - nL;
      if (nL < 20 || nR < 20) continue;
      const gR = gSum - gL;
      const gain = (gL * gL) / (nL + lam) + (gR * gR) / (nR + lam) - baseScore;
      if (gain > best.gain) best = { gain, j, thr };
    }
  }
  return best.j >= 0 ? best : null;
}

function fitGbdt(X, y, { nTrees = 35, lr = 0.10, lam = 40 } = {}) {
  const n = X.length, D = X[0].length;
  const yc = y.map((v) => Math.max(-250, Math.min(250, v)));
  const init = mean(yc);
  const pred = new Float64Array(n).fill(init);
  const resid = new Float64Array(n);
  // Precompute 6 quantile split candidates per feature
  const cands = Array.from({ length: D }, (_, j) => {
    const col = X.map((r) => r[j]).sort((a, b) => a - b);
    return [0.15, 0.30, 0.50, 0.70, 0.85].map((p) => pctile(col, p));
  });
  const allIdx = Array.from({ length: n }, (_, i) => i);
  const trees = [];
  const imp = new Float64Array(D);

  for (let t = 0; t < nTrees; t++) {
    for (let i = 0; i < n; i++) resid[i] = yc[i] - pred[i];
    const root = fitBestSplit(X, resid, allIdx, cands, lam);
    if (!root) break;
    imp[root.j] += root.gain;
    const leftIdx = [], rightIdx = [];
    for (const i of allIdx) (X[i][root.j] <= root.thr ? leftIdx : rightIdx).push(i);
    const leafVal = (arr) => { let s = 0; for (const i of arr) s += resid[i]; return s / (arr.length + lam); };
    const ls = fitBestSplit(X, resid, leftIdx, cands, lam);
    const rs = fitBestSplit(X, resid, rightIdx, cands, lam);
    if (ls) imp[ls.j] += ls.gain;
    if (rs) imp[rs.j] += rs.gain;
    const buildLeaf = (arr, sp) => {
      if (!sp) return { leaf: true, val: leafVal(arr) };
      const a = [], b = [];
      for (const i of arr) (X[i][sp.j] <= sp.thr ? a : b).push(i);
      return { leaf: false, j: sp.j, thr: sp.thr, lv: leafVal(a), rv: leafVal(b) };
    };
    const tree = { j: root.j, thr: root.thr, L: buildLeaf(leftIdx, ls), R: buildLeaf(rightIdx, rs) };
    for (let i = 0; i < n; i++) {
      const br = X[i][tree.j] <= tree.thr ? tree.L : tree.R;
      const v = br.leaf ? br.val : (X[i][br.j] <= br.thr ? br.lv : br.rv);
      pred[i] += lr * v;
    }
    trees.push(tree);
  }
  return { init, lr, trees, imp };
}

function predGbdt(m, x) {
  let s = m.init;
  for (const t of m.trees) {
    const br = x[t.j] <= t.thr ? t.L : t.R;
    s += m.lr * (br.leaf ? br.val : (x[br.j] <= br.thr ? br.lv : br.rv));
  }
  return s;
}

function eceAndBrier(pairs) {
  const brier = mean(pairs.map((r) => (r.p - r.y) ** 2));
  const bins = Array.from({ length: 10 }, () => []);
  for (const r of pairs) bins[Math.min(9, Math.floor(r.p * 10))].push(r);
  let ece = 0;
  for (const b of bins) if (b.length) ece += (b.length / pairs.length) * Math.abs(mean(b.map((r) => r.p)) - mean(b.map((r) => r.y)));
  return { brier, ece };
}

function aucOf(pairs) {
  const pos = pairs.filter((r) => r.y === 1).map((r) => r.p).sort((a, b) => a - b);
  const neg = pairs.filter((r) => r.y === 0).map((r) => r.p).sort((a, b) => a - b);
  if (!pos.length || !neg.length) return 0.5;
  let w = 0, t = 0, j = 0;
  for (const p of pos) { while (j < neg.length && neg[j] < p) j++; let k = j; while (k < neg.length && neg[k] === p) k++; w += j; t += k - j; }
  return (w + 0.5 * t) / (pos.length * neg.length);
}

function blockBootstrapDelta(rows, getDelta, trials = 1000) {
  const byDay = new Map();
  for (const r of rows) {
    let arr = byDay.get(r.day); if (!arr) { arr = []; byDay.set(r.day, arr); }
    arr.push(getDelta(r));
  }
  const dayMeans = [...byDay.values()].map((a) => mean(a));
  const n = dayMeans.length;
  const out = new Float64Array(trials);
  let wins = 0;
  for (let t = 0; t < trials; t++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += dayMeans[Math.floor(Math.random() * n)];
    const m = s / n;
    out[t] = m; if (m > 0) wins++;
  }
  const sorted = Array.from(out).sort((a, b) => a - b);
  return { mean: mean(dayMeans), p5: pctile(sorted, 0.05), p95: pctile(sorted, 0.95), winPct: (wins / trials) * 100 };
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15);
  const h1EndTs = Date.UTC(2026, 9, 4);    // train < Oct 4
  const h2StartTs = Date.UTC(2026, 9, 5);  // 24h PURGE -> blind test >= Oct 5!
  const featNames = ['logClipB02','logClipUsd','halfSprBps','walkImpBps','dirObi02','dirObi1','dirObi5','samePull5m','oppPull5m','dirTkr1m','rv30Bps','oiChg15m','sinHr','cosHr','isBuy'];
  const actNames = ['TAKER','TWAP30','P0_TW','P5_TW','P12_TW','SL_P5','SL_P12'];
  const episodes = [];

  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true, includeMetrics: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      if (f.ts >= h1EndTs && f.ts < h2StartTs) continue; // strict 24h purge gap
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 8 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)];
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      const hr = d.getUTCHours(), day = d.toISOString().slice(0, 10);

      for (const sz of [1_000, 10_000, 50_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const x = [
            Math.log10(sz / b02), Math.log10(sz), imp.halfSpreadBps, imp.impactBps,
            dS * (fp.obi02 || 0), dS * (fp.obi1 || 0), dS * (fp.obi5 || 0),
            sd === 'BUY' ? (fp.bidPull5mPct || 0) : (fp.askPull5mPct || 0),
            sd === 'BUY' ? (fp.askPull5mPct || 0) : (fp.bidPull5mPct || 0),
            dS * (fp.takerImb1m || 0), rv30, fp.oiChg15mPct || 0,
            Math.sin((2 * Math.PI * hr) / 24), Math.cos((2 * Math.PI * hr) / 24), sd === 'BUY' ? 1 : -1
          ];
          const p0 = simParent(fr, i, sd, sz, 0);
          const p5 = simParent(fr, i, sd, sz, 5);
          const p12 = simParent(fr, i, sd, sz, 12);
          const sl5 = simSliced(fr, i, sd, sz, 5, b02);
          const sl12 = simSliced(fr, i, sd, sz, 12, b02);
          const tw = twapCost(fr, f.o, i, sz, sd, 0.35, 6, 5) / sz;
          const costs = [imp.totalBps + 5.0, tw, p0.costBps, p5.costBps, p12.costBps, sl5.costBps, sl12.costBps];
          if (costs.some((c) => !Number.isFinite(c))) continue;
          const adaptCost = sz <= 0.05 * b02 ? p5.costBps : sl5.costBps;
          episodes.push({ ts: f.ts, day, sz, x, costs, adaptCost, fill80: p5.makerFrac >= 0.8 ? 1 : 0 });
        }
      }
    }
  }

  const tr = episodes.filter((e) => e.ts < h1EndTs);
  const te = episodes.filter((e) => e.ts >= h2StartTs);
  console.log(`Episodes: total=${episodes.length} | H1_train=${tr.length} | H2_BLIND=${te.length} (24h purged!)`);

  const D = featNames.length;
  const mu = Array.from({ length: D }, (_, j) => mean(tr.map((r) => r.x[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((r) => r.x[j]))));
  const norm = (x) => x.map((v, j) => Math.max(-4, Math.min(4, (v - mu[j]) / sd[j])));
  const xTr = tr.map((r) => norm(r.x));
  const xTe = te.map((r) => norm(r.x));

  // 1) L2 Logistic P(fill >= 80% on P5_TW)
  const wL = new Float64Array(D);
  const br = Math.max(0.01, Math.min(0.99, mean(tr.map((r) => r.fill80))));
  let bL = Math.log(br / (1 - br));
  for (let ep = 0; ep < 250; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < tr.length; i++) {
      let z = bL; for (let j = 0; j < D; j++) z += wL[j] * xTr[i][j];
      const err = sigmoid(z) - tr[i].fill80;
      gb += err; for (let j = 0; j < D; j++) gw[j] += err * xTr[i][j];
    }
    bL -= 0.15 * (gb / tr.length);
    for (let j = 0; j < D; j++) wL[j] -= 0.15 * ((gw[j] + 20 * wL[j]) / tr.length);
  }
  const fPairs = te.map((r, i) => {
    let z = bL; for (let j = 0; j < D; j++) z += wL[j] * xTe[i][j];
    return { p: sigmoid(z), y: r.fill80 };
  });
  const { brier, ece } = eceAndBrier(fPairs);
  const brierConst = mean(te.map((r) => (br - r.fill80) ** 2));
  console.log(`\n[1] P(fill>=80% | P5_TW) H2 BLIND: AUC=${aucOf(fPairs).toFixed(4)} | Brier=${brier.toFixed(4)} vs const=${brierConst.toFixed(4)} | ECE=${ece.toFixed(4)}`);

  // 2) Pinball Q90 tail model per action + Ridge + GBDT
  const ridgeModels = [], gbdtModels = [], q90Models = [];
  const totalImp = new Float64Array(D);
  for (let a = 0; a < actNames.length; a++) {
    const ya = tr.map((r) => r.costs[a]);
    ridgeModels.push(fitRidge(xTr, ya, 120));
    const gm = fitGbdt(xTr, ya, { nTrees: 35, lr: 0.10, lam: 50 });
    gbdtModels.push(gm);
    for (let j = 0; j < D; j++) totalImp[j] += gm.imp[j];
    q90Models.push(fitPinballQ(xTr, ya, 0.90, 1.2, 160));
  }

  const predLin = (beta, xn) => { let s = beta[D]; for (let j = 0; j < D; j++) s += beta[j] * xn[j]; return s; };
  const predQ = (q, xn) => { let s = q.b; for (let j = 0; j < D; j++) s += q.w[j] * xn[j]; return s; };

  const evalSel = (name, chooseFn) => {
    const costs = [], counts = new Array(actNames.length).fill(0);
    for (let i = 0; i < te.length; i++) {
      const a = chooseFn(xTe[i], te[i]);
      counts[a]++; costs.push(te[i].costs[a]);
    }
    const sc = [...costs].sort((a, b) => a - b);
    const boot = blockBootstrapDelta(te.map((r, i) => ({ day: r.day, d: r.adaptCost - costs[i] })), (r) => r.d, 1000);
    const mix = actNames.map((n, a) => counts[a] ? `${n}:${((counts[a]/te.length)*100).toFixed(0)}%` : '').filter(Boolean).join(' ');
    console.log(`  ${name.padEnd(18)} | mean ${mean(costs).toFixed(2).padStart(6)}bp | p95:${pctile(sc,0.95).toFixed(0).padStart(3)} p99:${pctile(sc,0.99).toFixed(0).padStart(3)} | vsADAPT: ${boot.mean>=0?'+':''}${boot.mean.toFixed(2)}bp [P5 ${boot.p5>=0?'+':''}${boot.p5.toFixed(2)}, win ${boot.winPct.toFixed(0)}%] | ${mix}`);
  };

  console.log('\n[2] H2 BLIND EXECUTION POLICY ARENA (positive vsADAPT = BEATS Stage 2 ADAPT!):');
  evalSel('STATIC TAKER',   () => 0);
  evalSel('STATIC TWAP30',  () => 1);
  evalSel('STATIC P5_TW',   () => 3);
  evalSel('STATIC P12_TW',  () => 4);
  evalSel('STATIC SL_P5',   () => 5);
  evalSel('STATIC SL_P12',  () => 6);
  evalSel('STAGE2 ADAPT',   (_, r) => (r.sz <= 0.05 * Math.pow(10, Math.log10(r.sz) - r.x[0]) ? 3 : 5));
  evalSel('ML_RIDGE (l=0)', (xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predLin(ridgeModels[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
  evalSel('ML_RIDGE (l=.05)',(xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predLin(ridgeModels[a], xn) + 0.05 * Math.max(0, predQ(q90Models[a], xn)); if (v < bv) { bv = v; ba = a; } } return ba; });
  evalSel('ML_GBDT (l=0)',  (xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predGbdt(gbdtModels[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
  evalSel('ML_GBDT (l=.05)',(xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predGbdt(gbdtModels[a], xn) + 0.05 * Math.max(0, predQ(q90Models[a], xn)); if (v < bv) { bv = v; ba = a; } } return ba; });
  evalSel('ML_GBDT (l=.15)',(xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predGbdt(gbdtModels[a], xn) + 0.15 * Math.max(0, predQ(q90Models[a], xn)); if (v < bv) { bv = v; ba = a; } } return ba; });
  evalSel('ORACLE (upper)', (_, r) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) if (r.costs[a] < bv) { bv = r.costs[a]; ba = a; } return ba; });

  // Per-size breakdown for ADAPT vs ML_GBDT (l=0) vs STATIC P12_TW vs STATIC SL_P12
  console.log('\n[3] H2 BLIND PER-CLIP BREAKDOWN ($1k / $10k / $50k):');
  for (const sz of [1_000, 10_000, 50_000]) {
    const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].sz === sz) idxs.push(i);
    const mc = (fn) => mean(idxs.map((i) => te[i].costs[fn(xTe[i], te[i])])).toFixed(2);
    const ad = mean(idxs.map((i) => te[i].adaptCost)).toFixed(2);
    const gb = mc((xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predGbdt(gbdtModels[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
    const rg = mc((xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = predLin(ridgeModels[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
    console.log(`  $${String(sz/1000).padStart(2)}k | ADAPT:${ad}bp | ML_RIDGE:${rg}bp | ML_GBDT:${gb}bp | P5:${mc(()=>3)} | P12:${mc(()=>4)} | SL5:${mc(()=>5)} | SL12:${mc(()=>6)} | TW:${mc(()=>1)}`);
  }

  // Feature importance
  const totSum = Math.max(1e-9, Array.from(totalImp).reduce((a, b) => a + b, 0));
  const ranked = featNames.map((n, j) => [n, (totalImp[j] / totSum) * 100]).sort((a, b) => b[1] - a[1]);
  console.log('\n[4] GBDT FEATURE IMPORTANCE (% gain across all 7 actions):');
  console.log('  ' + ranked.slice(0, 10).map(([n, p]) => `${n}:${p.toFixed(1)}%`).join(' | '));
  console.log('=== PHASE 35B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
