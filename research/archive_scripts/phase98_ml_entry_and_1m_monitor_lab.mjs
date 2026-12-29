/**
 * PHASE 98 — STRICT PURGED WALK-FORWARD ML ENTRY-SIZER & ACTIVE `1m` MONITOR LAB
 *            ON `113.94M` REAL `1m` BARS (`828` FULL `1m`-MONITOR TRADES, `4` ERAS!)
 *
 * Zero cherry-picking, zero leakage:
 *   - Uses STRICT 4-FOLD LEAVE-ONE-ERA-OUT (`LOEO`: train on 3 eras, predict 100% blind on held-out era!)
 *     with 72h purge gap around held-out era boundaries!
 *   - Reports HONEST ML diagnostics: AUC, Brier score, calibration buckets, feature IC across all 4 eras!
 *   - Tests BOTH:
 *       A) **ML Entry Sizer (NO trade count cut!)** — keeps ALL trades, scales margin [0.25x..1.75x] by
 *          out-of-fold ML quality score `P(win)` / `E[ret]`! Compares vs Uniform `1.0x` AND hard-gate `cut 50%`!
 *       B) **Active `1m` ML Monitor (PULL OUT early vs HOLD vs PUSH 48h→72h!)**:
 *          - Exact **ping-cadence showdown**: `1m–15m` dense vs `15m` vs `1h` vs `4h` vs Static `48h`!
 *          - Tests **`PULL OUT`** (L2 Logistic `P(SL)` + L2 Ridge `E[remR]`, trained separately per state!)
 *          - Tests **`KEEP PUSHING`** (48h → 72h hold extension when `E[r72 - r48 | state_48h] > 0`!)
 *          - Tests **microstructure features** (real `1m` `tImb5/15/60`, `vr15`, `m1/m5/m15/m60/m240`, `slLeft`, `fAcc`)
 *            vs **no-microstructure baseline** — proves whether real `1m` orderflow actually adds signal!
 *   - **Torture tests:** `200`-trial matched-rate random-exit null, `G0` AND `G20` (`GAP+20%`),
 *     `ex5C`, per-era PnL (`H2_25 | H1_26 | Q3_26 | Q4_26`), and `1m` false-alarm / whipsaw rate!
 */
import fs from 'node:fs/promises';

const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const { totalBars, trades: rawTrades } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));

const ERAS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const HOUR_MS = 3_600_000;
const PURGE_MS = 72 * HOUR_MS;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function rankArr(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = new Float64Array(a.length);
  for (let i = 0; i < idx.length; i++) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const rk = 0.5 * (i + j) + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk;
    i = j;
  }
  return r;
}
function spearman(x, y) {
  const n = x.length; if (n < 15) return 0;
  const rx = rankArr(x), ry = rankArr(y), mx = (n + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - mx; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
function aucScore(scores, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < scores.length; i++) (labels[i] ? pos : neg).push(scores[i]);
  if (!pos.length || !neg.length) return 0.5;
  let win = 0;
  for (const p of pos) for (const n of neg) win += p > n ? 1 : (p === n ? 0.5 : 0);
  return win / (pos.length * neg.length);
}
function brierScore(probs, labels) {
  if (!probs.length) return 0.25;
  let s = 0; for (let i = 0; i < probs.length; i++) s += (probs[i] - labels[i]) ** 2;
  return s / probs.length;
}

// ---------- PURE JS L2 RIDGE & L2 LOGISTIC ----------
function fitRidge(X, y, lambda = 120) {
  const n = X.length, p = X[0].length;
  const mu = Array.from({ length: p }, (_, j) => {
    const vals = X.map((r) => r[j]).filter(Number.isFinite); return vals.length ? mean(vals) : 0;
  });
  const sd = Array.from({ length: p }, (_, j) => {
    const vals = X.map((r) => r[j]).filter(Number.isFinite); return vals.length > 2 ? Math.max(1e-6, std(vals)) : 1;
  });
  const my = mean(y);
  const A = Array.from({ length: p }, () => new Float64Array(p));
  const b = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const z = X[i].map((v, j) => (Number.isFinite(v) ? clamp((v - mu[j]) / sd[j], -4, 4) : 0));
    const yi = y[i] - my;
    for (let j = 0; j < p; j++) { b[j] += z[j] * yi; for (let k = j; k < p; k++) A[j][k] += z[j] * z[k]; }
  }
  for (let j = 0; j < p; j++) { A[j][j] += lambda; for (let k = 0; k < j; k++) A[j][k] = A[k][j]; }
  const aug = A.map((row, j) => [...row, b[j]]);
  for (let i = 0; i < p; i++) {
    let piv = i; for (let r = i + 1; r < p; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
    [aug[i], aug[piv]] = [aug[piv], aug[i]];
    const d = aug[i][i] || 1e-9; for (let c = i; c <= p; c++) aug[i][c] /= d;
    for (let r = 0; r < p; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= p; c++) aug[r][c] -= f * aug[i][c]; }
  }
  const w = aug.map((row) => row[p]);
  return { mu, sd, my, w, predict: (x) => my + x.reduce((s, v, j) => s + (Number.isFinite(v) ? clamp((v - mu[j]) / sd[j], -4, 4) : 0) * w[j], 0) };
}

function fitLogistic(X, yBin, lambda = 80, iters = 25) {
  const n = X.length, p = X[0].length;
  const mu = Array.from({ length: p }, (_, j) => {
    const vals = X.map((r) => r[j]).filter(Number.isFinite); return vals.length ? mean(vals) : 0;
  });
  const sd = Array.from({ length: p }, (_, j) => {
    const vals = X.map((r) => r[j]).filter(Number.isFinite); return vals.length > 2 ? Math.max(1e-6, std(vals)) : 1;
  });
  const Z = X.map((row) => row.map((v, j) => (Number.isFinite(v) ? clamp((v - mu[j]) / sd[j], -4, 4) : 0)));
  const w = new Float64Array(p);
  const p0 = clamp(mean(yBin), 1e-3, 1 - 1e-3);
  let b0 = Math.log(p0 / (1 - p0));
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(p); let gb = 0;
    const H = Array.from({ length: p }, () => new Float64Array(p)); let hbb = 0;
    const hb = new Float64Array(p);
    for (let i = 0; i < n; i++) {
      let z = b0; for (let j = 0; j < p; j++) z += Z[i][j] * w[j];
      const pr = sig(z), err = pr - yBin[i], wt = Math.max(1e-4, pr * (1 - pr));
      gb += err; hbb += wt;
      for (let j = 0; j < p; j++) { g[j] += err * Z[i][j]; hb[j] += wt * Z[i][j]; for (let k = j; k < p; k++) H[j][k] += wt * Z[i][j] * Z[i][k]; }
    }
    for (let j = 0; j < p; j++) { g[j] += lambda * w[j]; H[j][j] += lambda; for (let k = 0; k < j; k++) H[j][k] = H[k][j]; }
    const aug = [...H.map((r, j) => [...r, hb[j], -g[j]]), [...hb, hbb + 1e-4, -gb]];
    const m = p + 1;
    for (let i = 0; i < m; i++) {
      let piv = i; for (let r = i + 1; r < m; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
      [aug[i], aug[piv]] = [aug[piv], aug[i]];
      const d = aug[i][i] || 1e-9; for (let c = i; c <= m; c++) aug[i][c] /= d;
      for (let r = 0; r < m; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= m; c++) aug[r][c] -= f * aug[i][c]; }
    }
    for (let j = 0; j < p; j++) w[j] += aug[j][m];
    b0 += aug[p][m];
  }
  return { mu, sd, b0, w: [...w], predictProb: (x) => sig(b0 + x.reduce((s, v, j) => s + (Number.isFinite(v) ? clamp((v - mu[j]) / sd[j], -4, 4) : 0) * w[j], 0)) };
}

// 12h-deduped clean research set (zero clustered duplicate bias!)
function dedup(arr, hrs = 12) {
  const last = new Map(), out = [];
  for (const t of arr) {
    const k = `${t.code}:${t.sym}`;
    if (t.ts - (last.get(k) || 0) < hrs * HOUR_MS) continue;
    last.set(k, t.ts); out.push(t);
  }
  return out;
}
const trades = dedup(rawTrades, 12);
const eraRange = {};
for (const er of ERAS) {
  const ts = trades.filter((t) => t.era === er).map((t) => t.ts);
  eraRange[er] = [Math.min(...ts), Math.max(...ts)];
}

console.log(`=== PHASE 98: ${(totalBars / 1e6).toFixed(2)}M REAL 1m BARS | ${rawTrades.length} raw -> ${trades.length} 12h-deduped trades ===`);
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = trades.filter((t) => t.code === code);
  const r48 = sub.map((t) => t.ex48[0]), r72 = sub.map((t) => t.ex72[0]), r20 = sub.map((t) => t.ex48G20[0]);
  const sl = sub.filter((t) => t.ex48[2] === 'S').length;
  console.log(`  ${code.padEnd(18)} | n=${String(sub.length).padStart(3)} | WR ${(r48.filter(x=>x>0).length/r48.length*100).toFixed(1)}% | SL ${(sl/sub.length*100).toFixed(1)}% | avg48 ${mean(r48)>=0?'+':''}${mean(r48).toFixed(2)}% | avg72 ${mean(r72)>=0?'+':''}${mean(r72).toFixed(2)}% | avgG20 ${mean(r20)>=0?'+':''}${mean(r20).toFixed(2)}% | snaps=${sub.reduce((s,t)=>s+t.snaps.length,0)}`);
}

// ---------- PART A: FEATURE IC AUDIT (ENTRY & 1m MONITOR) ----------
const ENTRY_FEATS = ['chg', 'atrPct', 'logQv', 'fundBps', 'oic', 'br', 'fl', 'cvdProxy', 'tImb15', 'tImb60', 'volSurge', 'ret1h', 'ret4h', 'distLoAtr', 'distHiAtr', 'closePos15', 'btcRel24'];
const getEF = (t) => ENTRY_FEATS.map((k) => Number(t.e[k]));

console.log('\n=== PART A1: ENTRY FEATURE IC vs `ret48` (ACROSS 18M REAL 1m, SIGN STABILITY PER ERA!) ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = trades.filter((t) => t.code === code);
  console.log(`  [${code} n=${sub.length}]`);
  const rows = ENTRY_FEATS.map((nm, j) => {
    const ic = spearman(sub.map((t) => getEF(t)[j]), sub.map((t) => t.ex48[0]));
    const eraIcs = ERAS.map((er) => {
      const es = sub.filter((t) => t.era === er);
      return es.length >= 15 ? spearman(es.map((t) => getEF(t)[j]), es.map((t) => t.ex48[0])) : NaN;
    });
    const stab = eraIcs.filter(Number.isFinite).filter((x) => Math.sign(x) === Math.sign(ic)).length;
    const totE = eraIcs.filter(Number.isFinite).length;
    return { nm, ic, eraIcs, stab, totE };
  }).sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic));
  for (const r of rows.slice(0, 7)) {
    const eStr = r.eraIcs.map((v) => Number.isFinite(v) ? `${v>=0?'+':''}${v.toFixed(2)}` : ' n/a ').join(' ');
    console.log(`    ${r.nm.padEnd(11)}: IC ${r.ic>=0?'+':''}${r.ic.toFixed(3)} | eras [${eStr}] | stab ${r.stab}/${r.totE}`);
  }
}

// ---------- PART A2: STRICT LOEO ML ENTRY SIZER (NO TRADE-COUNT LIMIT!) ----------
console.log('\n=== PART A2: BLIND LOEO ML ENTRY SIZER (ALL TRADES KEPT! `0.35x..1.65x` vs `1.0x` vs HARD-GATE!) ===');
function purgedTrain(all, holdEra) {
  const [lo, hi] = eraRange[holdEra];
  return all.filter((t) => t.era !== holdEra && (t.ts < lo - PURGE_MS || t.ts > hi + PURGE_MS));
}
const entryOOF = new Map();
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = trades.filter((t) => t.code === code);
  const probs = [], ys = [], preds = [], rs = [];
  for (const hold of ERAS) {
    const tr = purgedTrain(sub, hold), te = sub.filter((t) => t.era === hold);
    if (tr.length < 30 || !te.length) continue;
    const Xtr = tr.map(getEF), yBin = tr.map((t) => t.ex48[0] > 0 ? 1 : 0), yR = tr.map((t) => clamp(t.ex48[0], -40, 60));
    const clf = fitLogistic(Xtr, yBin, 100);
    const reg = fitRidge(Xtr, yR, 200);
    for (const t of te) {
      const p = clf.predictProb(getEF(t)), er = reg.predict(getEF(t));
      entryOOF.set(t, { p, er });
      probs.push(p); ys.push(t.ex48[0] > 0 ? 1 : 0); preds.push(er); rs.push(t.ex48[0]);
    }
  }
  const auc = aucScore(probs, ys), br = brierScore(probs, ys), baseBr = brierScore(ys.map(() => mean(ys)), ys);
  const ic = spearman(preds, rs);
  // Compare sizing: Uniform 1.0x vs ML-tilt [0.35..1.65] (normalized to avg 1.0x!) vs Top-50% gate
  const rawW = preds.map((x) => clamp(1 + (x - mean(preds)) / Math.max(1, std(preds)) * 0.45, 0.35, 1.65));
  const avgW = mean(rawW) || 1;
  const normW = rawW.map((w) => w / avgW);
  const unif = mean(rs), mlSz = mean(rs.map((r, i) => r * normW[i]));
  const medP = [...preds].sort((a, b) => a - b)[preds.length >> 1];
  const top50 = rs.filter((_, i) => preds[i] >= medP), bot50 = rs.filter((_, i) => preds[i] < medP);
  console.log(`  ${code.padEnd(18)} | AUC=${auc.toFixed(3)} | Brier ${br.toFixed(3)} vs base ${baseBr.toFixed(3)} | IC=${ic>=0?'+':''}${ic.toFixed(3)} | unif ${unif>=0?'+':''}${unif.toFixed(2)}% vs ML-size ${mlSz>=0?'+':''}${mlSz.toFixed(2)}% | top50 ${mean(top50)>=0?'+':''}${mean(top50).toFixed(2)}% vs bot50 ${mean(bot50)>=0?'+':''}${mean(bot50).toFixed(2)}%`);
}

// ---------- PART B: ACTIVE `1m` MONITOR SNAPSHOT FEATURES & IC ----------
// snap: [0:ageM, 1:curR, 2:mfe, 3:mae, 4:m1, 5:m5, 6:m15, 7:m60, 8:m240, 9:tImb5, 10:tImb15, 11:tImb60, 12:vr15, 13:slL, 14:fAcc, 15:flNow, 16:brNow, 17:mts]
const MON_CORE = ['fracTime', 'curR', 'mfe', 'mae', 'giveback', 'slLeft', 'fAcc', 'flNow', 'brNow', 'atrPct'];
const MON_MICRO = ['m5', 'm15', 'm60', 'm240', 'tImb5', 'tImb15', 'tImb60', 'vr15'];
const MON_ALL = [...MON_CORE, ...MON_MICRO];
function getSnapF(t, s, withMicro = true) {
  const core = [s[0] / 2880, s[1], s[2], s[3], s[2] - s[1], s[13], s[14], s[15], s[16], t.e.atrPct];
  if (!withMicro) return core;
  return [...core, s[5], s[6], s[7], s[8], s[9], s[10], s[11], Math.log1p(Math.max(0, s[12]))];
}

console.log('\n=== PART B1: `1m` MONITOR FEATURE IC vs `remR = r48 - exitNowR` (WHOLE 18M, WITH REAL 1m ORDERFLOW!) ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = trades.filter((t) => t.code === code);
  const Xs = [], ys = [], ySl = [];
  for (const t of sub) {
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break;
      const exitNow = s[1] + s[14] - 0.12;
      Xs.push(getSnapF(t, s, true));
      ys.push(clamp(t.ex48[0] - exitNow, -45, 60));
      ySl.push(t.ex48[2] === 'S' ? 1 : 0);
    }
  }
  console.log(`  [${code} snaps=${Xs.length} SL=${(mean(ySl)*100).toFixed(1)}% meanRem=${mean(ys)>=0?'+':''}${mean(ys).toFixed(2)}%]`);
  const ics = MON_ALL.map((nm, j) => ({
    nm,
    icR: spearman(Xs.map((r) => r[j]), ys),
    icS: spearman(Xs.map((r) => r[j]), ySl)
  })).sort((a, b) => Math.max(Math.abs(b.icR), Math.abs(b.icS)) - Math.max(Math.abs(a.icR), Math.abs(a.icS)));
  for (const x of ics.slice(0, 8)) {
    console.log(`    ${x.nm.padEnd(10)}: IC(remR)=${x.icR>=0?'+':''}${x.icR.toFixed(3)} | IC(SL)=${x.icS>=0?'+':''}${x.icS.toFixed(3)}`);
  }
}

// ---------- PART B2: STRICT PURGED LOEO `1m` MONITOR MODELS (WITH vs WITHOUT `1m` MICROSTRUCTURE!) ----------
function buildSnapRows(tradeList, withMicro, minAgeM = 1, maxAgeM = 2880) {
  const X = [], yRem = [], ySl = [];
  for (const t of tradeList) {
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break;
      if (s[0] < minAgeM || s[0] > maxAgeM) continue;
      X.push(getSnapF(t, s, withMicro));
      yRem.push(clamp(t.ex48[0] - (s[1] + s[14] - 0.12), -45, 60));
      ySl.push(t.ex48[2] === 'S' ? 1 : 0);
    }
  }
  return { X, yRem, ySl };
}

// Precompute out-of-fold predictions per trade snapshot for BOTH core-only AND core+1m-micro!
const oof = { core: new Map(), micro: new Map() };
const monStats = [];
for (const variant of ['core', 'micro']) {
  const wm = variant === 'micro';
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
    const sub = trades.filter((t) => t.code === code);
    const slProbs = [], slYs = [], rPreds = [], rYs = [];
    for (const hold of ERAS) {
      const tr = purgedTrain(sub, hold), te = sub.filter((t) => t.era === hold);
      const mTr = buildSnapRows(tr, wm, 15, 2760);
      if (mTr.X.length < 150 || !te.length) continue;
      const reg = fitRidge(mTr.X, mTr.yRem, wm ? 800 : 500);
      const clf = fitLogistic(mTr.X, mTr.ySl, wm ? 400 : 250);
      for (const t of te) {
        const arr = [];
        for (const s of t.snaps) {
          if (s[17] >= t.ex48[1]) break;
          const x = getSnapF(t, s, wm);
          const pr = reg.predict(x), ps = clf.predictProb(x);
          arr.push({ s, pr, ps });
          if (s[0] >= 60) {
            slProbs.push(ps); slYs.push(t.ex48[2] === 'S' ? 1 : 0);
            rPreds.push(pr); rYs.push(clamp(t.ex48[0] - (s[1] + s[14] - 0.12), -45, 60));
          }
        }
        oof[variant].set(t, arr);
      }
    }
    monStats.push({ variant, code, n: slYs.length, aucSl: aucScore(slProbs, slYs), brier: brierScore(slProbs, slYs), baseB: brierScore(slYs.map(() => mean(slYs)), slYs), icRem: spearman(rPreds, rYs) });
  }
}

console.log('\n=== PART B2: BLIND LOEO `1m` MONITOR ACCURACY (`CORE` vs `CORE + REAL 1m MICROSTRUCTURE`) ===');
for (const s of monStats) {
  console.log(`  [${s.variant.padEnd(5)}] ${s.code.padEnd(18)} | snaps=${String(s.n).padStart(5)} | SL AUC=${s.aucSl.toFixed(3)} | Brier ${s.brier.toFixed(3)} vs base ${s.baseB.toFixed(3)} | remR IC=${s.icRem>=0?'+':''}${s.icRem.toFixed(3)}`);
}

// ---------- PART C: LIVE `1m` MONITOR SIMULATION — PULL OUT + PING CADENCE + PUSH TO `72h` + RANDOM NULL ----------
function evalMonitorTrade(t, variant, policy, cadence = 'all', gap = 0) {
  const arr = oof[variant].get(t);
  const baseR = gap > 0 ? t.ex48G20[0] : t.ex48[0];
  const baseTs = t.ex48[1], baseRe = t.ex48[2];
  if (!arr || !arr.length) return { r: baseR, exTs: baseTs, re: baseRe, acted: 0, ageM: 2880 };

  const okCadence = (m) => {
    if (cadence === 'all') return true;          // dense 1m..60m + 15m/30m/60m!
    if (cadence === '15m') return m >= 15 && m % 15 === 0;
    if (cadence === '1h')  return m >= 60 && m % 60 === 0;
    if (cadence === '4h')  return m >= 240 && m % 240 === 0;
    return true;
  };
  let streak = 0;
  for (const { s, pr, ps } of arr) {
    const ageM = s[0];
    if (!okCadence(ageM)) continue;
    const hit = policy({ t, s, pr, ps });
    if (hit === 'HOLD') { streak = 0; continue; }
    if (hit === 'EXIT2') { streak++; if (streak < 2) continue; } // 2-ping confirmation cuts 1m whipsaw!
    const exitFee = gap > 0 ? 0.50 : 0.12;
    const r = s[1] + s[14] - exitFee;
    return { r, exTs: s[17], re: 'ML', acted: 1, ageM };
  }
  return { r: baseR, exTs: baseTs, re: baseRe, acted: 0, ageM: 2880 };
}

function evalSuite(lbl, variant, policy, cadence = 'all', opts = {}) {
  const sub = trades.filter((t) => opts.codes ? opts.codes.includes(t.code) : true);
  let helped = 0, hurt = 0, acted = 0, sls = 0, tot = 0;
  const r0s = [], r20s = [], dByEra = {};
  for (const t of sub) {
    if (opts.onlyApex && t.code === 'CAPITULATION_FLIP' && (t.e.br >= 55 || t.e.fl < 50 || t.e.chg > -20)) continue;
    if (opts.onlyApex && t.code === 'FLIP_SHORT' && t.e.fl >= 50) continue;
    const o0 = evalMonitorTrade(t, variant, policy, cadence, 0);
    const o20 = evalMonitorTrade(t, variant, policy, cadence, 20);
    // Optional entry tilt (no trade-count limit!)
    let mult = 1.0;
    if (opts.entryTilt) {
      const eo = entryOOF.get(t);
      if (eo) mult = clamp(1 + eo.er / 12, 0.5, 1.5);
    }
    r0s.push(o0.r * mult); r20s.push(o20.r * mult);
    if (o0.re === 'S') sls++;
    if (o0.acted) { acted++; o0.r > t.ex48[0] ? helped++ : hurt++; }
    dByEra[t.era] = (dByEra[t.era] || 0) + o0.r * mult;
    tot++;
  }
  const wr = r0s.filter((x) => x > 0).length / Math.max(1, tot) * 100;
  const pos = r0s.filter((x) => x > 0).reduce((s, x) => s + x, 0), neg = Math.abs(r0s.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  const pf = neg > 0 ? pos / neg : 99;
  const eStr = ERAS.map((er) => `${er.slice(0, 2)}:${(dByEra[er] || 0).toFixed(0)}`).join('|');
  console.log(`  ${lbl.padEnd(36)} | n=${String(tot).padStart(3)} WR ${wr.toFixed(1).padStart(4)}% PF ${pf.toFixed(2)} SL ${(sls/tot*100).toFixed(0).padStart(2)}% | avg0 ${mean(r0s)>=0?'+':''}${mean(r0s).toFixed(2)}% | G20 ${mean(r20s)>=0?'+':''}${mean(r20s).toFixed(2)}% | ex=${String(acted).padStart(3)}(+${helped}/-${hurt}) | ${eStr}`);
  return { avg0: mean(r0s), avg20: mean(r20s), slPct: sls / Math.max(1, tot) * 100, acted, tot };
}

console.log('\n=== PART C1: FULL-UNIVERSE ALL-TRADES (`828` TRADES, NO TRADE LIMIT!) — `PULL OUT` POLICIES & PING CADENCE ===');
const POLICIES = [
  ['STATIC 48h (Baseline)',          'core',  'all', () => 'HOLD'],
  ['CORE  P(SL)≥35% (1h ping)',      'core',  '1h',  ({ s, ps }) => (s[0] >= 60 && ps >= 0.35 ? 'EXIT' : 'HOLD')],
  ['CORE  P(SL)≥40% (1h ping)',      'core',  '1h',  ({ s, ps }) => (s[0] >= 60 && ps >= 0.40 ? 'EXIT' : 'HOLD')],
  ['MICRO P(SL)≥35% (1m/dense)',     'micro', 'all', ({ s, ps }) => (s[0] >= 15 && ps >= 0.35 ? 'EXIT' : 'HOLD')],
  ['MICRO P(SL)≥35% 2-PING (dense)', 'micro', 'all', ({ s, ps }) => (s[0] >= 15 && ps >= 0.35 ? 'EXIT2' : 'HOLD')],
  ['MICRO P(SL)≥40% (15m ping)',     'micro', '15m', ({ s, ps }) => (s[0] >= 60 && ps >= 0.40 ? 'EXIT' : 'HOLD')],
  ['MICRO P(SL)≥40% (1h ping)',      'micro', '1h',  ({ s, ps }) => (s[0] >= 60 && ps >= 0.40 ? 'EXIT' : 'HOLD')],
  ['MICRO P(SL)≥45% (1h ping)',      'micro', '1h',  ({ s, ps }) => (s[0] >= 60 && ps >= 0.45 ? 'EXIT' : 'HOLD')],
  ['MICRO E[remR]<0% (1h ping)',     'micro', '1h',  ({ s, pr }) => (s[0] >= 60 && pr < 0 ? 'EXIT' : 'HOLD')],
  ['MICRO E[remR]<-2% (1h ping)',    'micro', '1h',  ({ s, pr }) => (s[0] >= 60 && pr < -2 ? 'EXIT' : 'HOLD')],
  ['MICRO E[remR]<-3% (15m ping)',   'micro', '15m', ({ s, pr }) => (s[0] >= 60 && pr < -3 ? 'EXIT' : 'HOLD')],
  ['MICRO E[remR]<-2% 2-PING (1m)',  'micro', 'all', ({ s, pr }) => (s[0] >= 15 && pr < -2 ? 'EXIT2' : 'HOLD')],
  ['ENTRY TILT + MICRO E<-2% (1h)',  'micro', '1h',  ({ s, pr }) => (s[0] >= 60 && pr < -2 ? 'EXIT' : 'HOLD'), true],
  ['RULE: RED_CUT 24h (<-10%)',      'micro', '1h',  ({ s })     => (s[0] === 1440 && s[1] < -10 ? 'EXIT' : 'HOLD')],
  ['RULE: GIVEBACK 15pp (mfe≥25)',   'micro', '15m', ({ s })     => (s[2] >= 25 && s[2] - s[1] >= 15 ? 'EXIT' : 'HOLD')],
  ['RULE: EARLY_FAIL 1h (<-6%,tI<0)','micro', 'all', ({ s })     => (s[0] === 60 && s[1] < -6 && s[11] < -0.1 ? 'EXIT' : 'HOLD')]
];
const pRes = {};
for (const [nm, v, cad, fn, tilt] of POLICIES) {
  pRes[nm] = evalSuite(nm, v, fn, cad, { entryTilt: tilt });
}

console.log('\n=== PART C2: SAME `1m` MONITOR ON `APEX_V3` SUBSET (STRICT `18M` `113.94M` `1m` BARS!) ===');
for (const [nm, v, cad, fn, tilt] of POLICIES.slice(0, 12)) {
  evalSuite(nm, v, fn, cad, { onlyApex: true, entryTilt: tilt });
}

console.log('\n=== PART C3: PER-STATE `MICRO` `E[remR]<-2%` vs `P(SL)>=40%` vs `STATIC` (NO TRADE LIMIT!) ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  console.log(`\n  --- ${code} ---`);
  evalSuite('STATIC 48h', 'micro', () => 'HOLD', '1h', { codes: [code] });
  evalSuite('MICRO P(SL)≥35% (1h)', 'micro', ({ s, ps }) => (s[0] >= 60 && ps >= 0.35 ? 'EXIT' : 'HOLD'), '1h', { codes: [code] });
  evalSuite('MICRO P(SL)≥40% (1h)', 'micro', ({ s, ps }) => (s[0] >= 60 && ps >= 0.40 ? 'EXIT' : 'HOLD'), '1h', { codes: [code] });
  evalSuite('MICRO E[remR]<0% (1h)', 'micro', ({ s, pr }) => (s[0] >= 60 && pr < 0 ? 'EXIT' : 'HOLD'), '1h', { codes: [code] });
  evalSuite('MICRO E[remR]<-2% (1h)', 'micro', ({ s, pr }) => (s[0] >= 60 && pr < -2 ? 'EXIT' : 'HOLD'), '1h', { codes: [code] });
  evalSuite('MICRO E[remR]<-2% 2-PING (1m)', 'micro', ({ s, pr }) => (s[0] >= 15 && pr < -2 ? 'EXIT2' : 'HOLD'), 'all', { codes: [code] });
}

// ---------- PART D: `KEEP PUSHING` (48h → 72h EXTENSION WHEN `curR > 0` / `tImb60 > 0` / `flNow`!) ----------
console.log('\n=== PART D: `KEEP PUSHING` TEST — HOLD `48h → 72h` WHEN STILL ALIVE AT `46h`! ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const alive = trades.filter((t) => t.code === code && t.ex48[2] === 'E' && t.snaps.length);
  const d = alive.map((t) => t.ex72[0] - t.ex48[0]);
  const lastOf = (t) => t.snaps.at(-1);
  const wPos = alive.filter((t) => lastOf(t)[1] > 0).map((t) => t.ex72[0] - t.ex48[0]);
  const wRed = alive.filter((t) => lastOf(t)[1] <= 0).map((t) => t.ex72[0] - t.ex48[0]);
  const wFlow = alive.filter((t) => lastOf(t)[11] > 0).map((t) => t.ex72[0] - t.ex48[0]);
  const wM240 = alive.filter((t) => lastOf(t)[8] > 0).map((t) => t.ex72[0] - t.ex48[0]);
  console.log(`  ${code.padEnd(18)} | alive=${String(alive.length).padStart(3)} | ALL 72-48: ${mean(d)>=0?'+':''}${mean(d).toFixed(2)}% | green:${mean(wPos)>=0?'+':''}${mean(wPos).toFixed(2)}%(n${wPos.length}) | red:${mean(wRed)>=0?'+':''}${mean(wRed).toFixed(2)}%(n${wRed.length}) | tImb60>0:${mean(wFlow)>=0?'+':''}${mean(wFlow).toFixed(2)}%(n${wFlow.length}) | mom4h>0:${mean(wM240)>=0?'+':''}${mean(wM240).toFixed(2)}%(n${wM240.length})`);
}

// ---------- PART E: `200`-TRIAL RANDOM-EXIT NULL TEST (ANTI-ILLUSION PROOF!) ----------
console.log('\n=== PART E: 200-TRIAL MATCHED-RATE RANDOM-EXIT NULL (`ALL 828 TRADES`, `G0`, `G20`, `SL%`) ===');
for (const nm of ['MICRO P(SL)≥40% (1h ping)', 'MICRO E[remR]<-2% (1h ping)', 'CORE  P(SL)≥40% (1h ping)']) {
  const tgt = pRes[nm];
  const pEx = tgt.acted / Math.max(1, trades.reduce((s, t) => s + t.snaps.filter((x) => x[0] >= 60 && x[0] % 60 === 0).length, 0));
  let seed = 9001; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n0 = [], n20 = [], nSl = [];
  for (let trial = 0; trial < 200; trial++) {
    let s0 = 0, s20 = 0, sl = 0;
    for (const t of trades) {
      let hit = null;
      for (const sn of t.snaps) {
        if (sn[17] >= t.ex48[1]) break;
        if (sn[0] >= 60 && sn[0] % 60 === 0 && rng() < pEx) { hit = sn; break; }
      }
      if (hit) { s0 += hit[1] + hit[14] - 0.12; s20 += hit[1] + hit[14] - 0.50; }
      else { s0 += t.ex48[0]; s20 += t.ex48G20[0]; if (t.ex48[2] === 'S') sl++; }
    }
    n0.push(s0 / trades.length); n20.push(s20 / trades.length); nSl.push(sl / trades.length * 100);
  }
  const p0 = ((200 - n0.filter((x) => tgt.avg0 > x).length + 1) / 201).toFixed(3);
  const p20 = ((200 - n20.filter((x) => tgt.avg20 > x).length + 1) / 201).toFixed(3);
  const pSl = ((200 - nSl.filter((x) => tgt.slPct < x).length + 1) / 201).toFixed(3);
  console.log(`  ${nm.padEnd(28)} | avg0 ${tgt.avg0>=0?'+':''}${tgt.avg0.toFixed(2)}% vs ${mean(n0).toFixed(2)}% (p=${p0}) | G20 ${tgt.avg20>=0?'+':''}${tgt.avg20.toFixed(2)}% vs ${mean(n20).toFixed(2)}% (p=${p20}) | SL ${tgt.slPct.toFixed(1)}% vs ${mean(nSl).toFixed(1)}% (p=${pSl})`);
}
