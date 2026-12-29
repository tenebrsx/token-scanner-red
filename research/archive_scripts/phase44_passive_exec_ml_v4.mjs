/**
 * PHASE 44 — PASSIVE EXECUTION ML v4 (`12` CAUSAL MICROSTRUCTURE FEATURES, `7` PASSIVE ACTIONS,
 * BIDIRECTIONAL `H1→H2` & `H2→H1` BLIND CHECK + `P95` TAIL + `1,000`-TRIAL DAY-BLOCK BOOTSTRAP!)
 *
 * Strictly zero `TAKER` action (avoids Phase 35C trap). Uses exact `q=0.04`, `0.5x` opp vol,
 * walk-slip-only `perm=0.35x`, `<= 0` crossing forbidden.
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
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * q)))]; };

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
    cost += part * ((sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000 + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function simParent(fr, i0, sd, sz, offBps, knifeDodge = false, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o; let rem = sz, cost = 0, cur = i0, kdDone = false;
  for (const w of [30, 30, 60]) {
    if (rem <= 1) break;
    const basePx = fr[cur].o; if (!(basePx > 0)) break;
    const fp = fr[Math.max(0, cur - 1)];
    const fp5 = fr[Math.max(0, cur - 6)];
    let effOff = offBps;
    if (knifeDodge && !kdDone) {
      const dS = sd === 'BUY' ? 1 : -1;
      const bNow = sd === 'BUY' ? (fp.bid02Usd || 0) : (fp.ask02Usd || 0);
      const bPrev = sd === 'BUY' ? (fp5.bid02Usd || 0) : (fp5.ask02Usd || 0);
      const pullPct = bPrev > 0 ? ((bNow - bPrev) / bPrev) * 100 : 0;
      if (dS * (fp.takerImb1m || 0) <= -0.55 && pullPct <= -15) { effOff += 15; kdDone = true; }
    }
    const lim = sd === 'BUY' ? basePx * (1 - effOff / 10_000) : basePx * (1 + effOff / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(fr.length - 35, cur + w);
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + 2.0); rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, pf, 6, 5);
  return cost / sz;
}

function simSliced(fr, i0, sd, sz, offBps, b02, knifeDodge = false, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o;
  const slices = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / slices; let cost = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const fp = fr[Math.max(0, start - 1)];
    const fp5 = fr[Math.max(0, start - 6)];
    let effOff = offBps;
    if (knifeDodge) {
      const dS = sd === 'BUY' ? 1 : -1;
      const bNow = sd === 'BUY' ? (fp.bid02Usd || 0) : (fp.ask02Usd || 0);
      const bPrev = sd === 'BUY' ? (fp5.bid02Usd || 0) : (fp5.ask02Usd || 0);
      const pullPct = bPrev > 0 ? ((bNow - bPrev) / bPrev) * 100 : 0;
      if (dS * (fp.takerImb1m || 0) <= -0.55 && pullPct <= -15) effOff += 15;
    }
    const lim = sd === 'BUY' ? basePx * (1 - effOff / 10_000) : basePx * (1 + effOff / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part; const end = Math.min(fr.length - 2, start + 25);
    for (let k = start; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + cumPerm + 2.0); rem -= t; }
    }
    if (rem > 1) {
      const px = fr[end].o, b2 = fr[Math.max(0, end - 1)];
      const imp = estimateBookImpactBps(rem, sd, b2);
      cost += rem * ((sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000 + cumPerm + imp.totalBps + 5.0);
      cumPerm += pf * imp.impactBps;
    }
  }
  return cost / sz;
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

function fitRidge(X, y, lam = 400) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const yc = Math.max(-200, Math.min(200, y[i])), xi = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += xi[r] * yc;
      for (let c = 0; c < D; c++) XtX[r][c] += xi[r] * xi[c];
      XtX[r][D] += xi[r]; XtX[D][r] += xi[r];
    }
    Xty[D] += yc; XtX[D][D] += 1;
  }
  return solveLinear(XtX, Array.from(Xty));
}

function dayBlockBootP5(diffsByDay, trials = 1000) {
  const days = Object.values(diffsByDay); if (days.length < 5) return 0;
  let seed = 42; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const outs = [];
  for (let t = 0; t < trials; t++) {
    let s = 0, c = 0;
    for (let k = 0; k < days.length; k++) { const d = days[Math.floor(rnd() * days.length)]; s += d.sum; c += d.cnt; }
    outs.push(c > 0 ? s / c : 0);
  }
  return pct(outs, 0.05);
}

const ACT_NAMES = ['P2_TW', 'P5_TW', 'P10_TW', 'SL_P2', 'SL_P5', 'SL_P10', 'SL_P5_KD'];
const FEAT_NAMES = ['logSzB02','halfSpr','sqrtImp','obi02','obi5','tkr1m','tkr5m','rv30','ret15m','pull5m','logConv','isBuy'];

function evalSplit(label, tr, te, lam = 400, riskPen = 0) {
  const D = FEAT_NAMES.length;
  const mu = Array.from({ length: D }, (_, j) => mean(tr.map((r) => r.x[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((r) => r.x[j]))));
  const norm = (x) => x.map((v, j) => Math.max(-4, Math.min(4, (v - mu[j]) / sd[j])));
  const xTr = tr.map((r) => norm(r.x)), xTe = te.map((r) => norm(r.x));
  const models = ACT_NAMES.map((_, a) => fitRidge(xTr, tr.map((r) => r.costs[a] - r.adaptKd), lam));
  const pred = (beta, xn) => { let s = beta[D]; for (let j = 0; j < D; j++) s += beta[j] * xn[j]; return s; };

  const picked = xTe.map((xn, idx) => {
    let ba = 0, bv = 1e9;
    for (let a = 0; a < ACT_NAMES.length; a++) {
      const v = pred(models[a], xn) + riskPen * Math.abs(te[idx].x[7]); // optional vol tiebreak
      if (v < bv) { bv = v; ba = a; }
    }
    return ba;
  });
  const mlCosts = te.map((r, i) => r.costs[picked[i]]);
  const kdCosts = te.map((r) => r.adaptKd);
  const v1Costs = te.map((r) => r.adaptV1);
  const byDay = {};
  for (let i = 0; i < te.length; i++) {
    const dk = te[i].day;
    const o = byDay[dk] || (byDay[dk] = { sum: 0, cnt: 0 });
    o.sum += kdCosts[i] - mlCosts[i]; o.cnt++;
  }
  const p5 = dayBlockBootP5(byDay, 1000);
  const cnt = {}; for (const a of picked) cnt[ACT_NAMES[a]] = (cnt[ACT_NAMES[a]] || 0) + 1;
  const perSz = [1_000, 10_000, 50_000, 100_000].map((sz) => {
    const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].sz === sz) idxs.push(i);
    if (!idxs.length) return '';
    return `$${sz/1000}k:${mean(idxs.map((i)=>mlCosts[i])).toFixed(2)}vs${mean(idxs.map((i)=>kdCosts[i])).toFixed(2)}`;
  }).join(' | ');
  console.log(`[${label} λ=${lam}] ML=${mean(mlCosts).toFixed(2)}bp vs KD=${mean(kdCosts).toFixed(2)} (d=${(mean(kdCosts)-mean(mlCosts)>=0?'+':'')}${(mean(kdCosts)-mean(mlCosts)).toFixed(2)}, P5=${p5>=0?'+':''}${p5.toFixed(2)}) | P95: ${pct(mlCosts,0.95).toFixed(1)} vs ${pct(kdCosts,0.95).toFixed(1)} (v1:${mean(v1Costs).toFixed(2)})`);
  console.log(`   ${perSz} | ${Object.entries(cnt).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k}:${(v/te.length*100).toFixed(0)}%`).join(' ')}`);
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15), h1EndTs = Date.UTC(2026, 9, 4), h2StartTs = Date.UTC(2026, 9, 5);
  const eps = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1EndTs && f.ts < h2StartTs)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)], fp5 = fr[Math.max(0, i - 6)];
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      const ret15m = fr[i - 15].c > 0 ? ((fp.c / fr[i - 15].c) - 1) * 10_000 : 0;
      let tq = 0, tb = 0; for (let k = i - 5; k < i; k++) { tq += fr[k].qv || 0; tb += fr[k].tbq || 0; }
      const tkr5m = tq > 0 ? (2 * tb - tq) / tq : 0;
      const day = d.toISOString().slice(0, 10);
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const b1 = Math.max(b02, sd === 'BUY' ? (fp.bid1Usd || b02) : (fp.ask1Usd || b02));
          const bPrev = Math.max(1000, sd === 'BUY' ? (fp5.bid02Usd || b02) : (fp5.ask02Usd || b02));
          const pull5m = Math.max(-1, Math.min(2, (b02 - bPrev) / bPrev));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const x = [
            Math.log10(sz / b02), imp.halfSpreadBps, Math.sqrt(imp.impactBps),
            dS * (fp.obi02 || 0), dS * (fp.obi5 || 0), dS * (fp.takerImb1m || 0),
            dS * tkr5m, rv30, dS * ret15m, pull5m, Math.log(b1 / b02), dS
          ];
          const p2 = simParent(fr, i, sd, sz, 2, false);
          const p5 = simParent(fr, i, sd, sz, 5, false);
          const p10 = simParent(fr, i, sd, sz, 10, false);
          const sl2 = simSliced(fr, i, sd, sz, 2, b02, false);
          const sl5 = simSliced(fr, i, sd, sz, 5, b02, false);
          const sl10 = simSliced(fr, i, sd, sz, 10, b02, false);
          const p5kd = simParent(fr, i, sd, sz, 5, true);
          const sl5kd = simSliced(fr, i, sd, sz, 5, b02, true);
          if ([p2, p5, p10, sl2, sl5, sl10, p5kd, sl5kd].some((c) => !Number.isFinite(c))) continue;
          eps.push({
            ts: f.ts, day, sz, x,
            costs: [p2, p5, p10, sl2, sl5, sl10, sl5kd],
            adaptV1: sz / b02 <= 0.05 ? p5 : sl5,
            adaptKd: sz / b02 <= 0.05 ? p5kd : sl5kd
          });
        }
      }
    }
  }
  const h1 = eps.filter((e) => e.ts < h1EndTs), h2 = eps.filter((e) => e.ts >= h2StartTs);
  console.log(`=== PHASE 44 PASSIVE ML v4 (12 FEATS, 7 PASSIVE ACTIONS, NO TAKER) | H1=${h1.length} H2=${h2.length} ===`);
  for (const lam of [200, 1000, 3000]) {
    evalSplit('H1 -> H2 BLIND', h1, h2, lam);
    evalSplit('H2 -> H1 BLIND', h2, h1, lam);
  }
  console.log('\n[ACTION TABLE] mean (P95) across ALL:');
  for (let a = 0; a < ACT_NAMES.length; a++) {
    const row = [1_000, 10_000, 50_000, 100_000].map((sz) => {
      const c = eps.filter((r) => r.sz === sz).map((r) => r.costs[a]);
      return `$${sz/1000}k:${mean(c).toFixed(2)}(${pct(c,0.95).toFixed(0)})`;
    }).join(' | ');
    console.log(`  ${ACT_NAMES[a].padEnd(9)} | ${row}`);
  }
  console.log('=== PHASE 44 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
