/**
 * PHASE 57 — CAN ML / SMART EXITS FIX `WALLET A`? (STRICT 3-FOLD PURGED WALK-FORWARD)
 *
 * Uses `phase54_events_18m.json` (2,210 causal Wallet A entry events, 155 coins,
 * 2025-07-01 -> 2026-12-25, 3 independent 6-month halves: H2_25 | H1_26 | H2_26).
 *
 * Execution: REAL (nextOpen, gap-aware SL, +20bp stop-slip, funding, 0.12% RT, 1x unlevered
 * return per trade so comparisons have zero leverage distortion!).
 *
 * Tests:
 *   1. Baseline Wallet A 8h TP1/TP2 vs Hold/Exit variants (active in-trade close/keep!)
 *   2. 3-fold leave-one-half-out purged (72h purge!) ML Entry Filters:
 *      Logistic P(win), Ridge E[ret], Huber E[ret], and 1-var baseline ablations
 *      on ALL trades, NON-CAP, FLIP_SHORT, and CAPITULATION_FLIP.
 *   3. Single-feature IC stability across ALL 3 halves (must hold sign in 3/3 halves!).
 */
import fs from 'node:fs/promises';

const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { meta, events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const PURGE_MS = 72 * 3_600_000;
const HALVES = ['H2_25', 'H1_26', 'H2_26'];

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function corr(xs, ys) {
  if (xs.length < 5) return 0;
  const mx = mean(xs), my = mean(ys);
  let num = 0, vx = 0, vy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    num += dx * dy; vx += dx * dx; vy += dy * dy;
  }
  return vx > 1e-12 && vy > 1e-12 ? num / Math.sqrt(vx * vy) : 0;
}

function aucScore(preds, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < preds.length; i++) (labels[i] > 0 ? pos : neg).push(preds[i]);
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : (p === n ? 0.5 : 0);
  return wins / (pos.length * neg.length);
}

function evalTrade(ev, { maxHoldBars = 32, noTp = false, thesisExit = false, earlyCutBars = 0, earlyCutPct = -1.5, trailAfterTp1 = false, stopSlipPct = 0.20, feeRtPct = 0.12, useSl = true } = {}) {
  const entry = ev.nextOpen;
  if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  let sl = ev.sl;
  if (useSl && ((isShort && entry >= sl) || (!isShort && entry <= sl))) return null;
  let tp1 = noTp ? 0 : ev.tp1;
  let tp2 = noTp ? 0 : ev.tp2;
  let curSl = useSl ? sl : (isShort ? 1e18 : 0);
  let tp1Filled = false, exitPx = null, reason = 'TIME', cumFund = 0, invStreak = 0, mfe = 0;
  const lim = Math.min(maxHoldBars, ev.fwd.length);

  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf, bits] = ev.fwd[f];
    cumFund += bf;
    const fav = isShort ? (entry - lo) / entry : (hi - entry) / entry;
    if (fav > mfe) mfe = fav;
    const slHit = useSl && (isShort ? hi >= curSl : lo <= curSl);
    const tp1Hit = !tp1Filled && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1);
    const tp2Hit = tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2);

    if (slHit) {
      const baseFill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      exitPx = isShort ? baseFill * (1 + stopSlipPct / 100) : baseFill * (1 - stopSlipPct / 100);
      reason = tp1Filled ? 'BE' : 'SL';
      break;
    }
    if (tp2Hit) { exitPx = tp2; reason = 'TP2'; break; }
    if (tp1Hit) {
      tp1Filled = true;
      curSl = entry;
      if (trailAfterTp1 && ev.atr > 0) {
        const lock = isShort ? entry - ev.atr * 0.5 : entry + ev.atr * 0.5;
        if ((isShort && lock > cl) || (!isShort && lock < cl)) curSl = lock;
      }
    }
    if (earlyCutBars > 0 && f === earlyCutBars - 1 && !tp1Filled) {
      const uPct = (isShort ? (entry - cl) / entry : (cl - entry) / entry) * 100;
      if (uPct <= earlyCutPct) { exitPx = cl; reason = 'EARLY_CUT'; break; }
    }
    if (thesisExit && bits > 0) {
      if ((bits & 1) || (isShort && (bits & 2))) { exitPx = cl; reason = 'KILL'; break; }
      if (!tp1Filled) {
        const opp = isShort ? (bits & 4) : (bits & 8);
        if (opp) { invStreak++; if (invStreak >= 2) { exitPx = cl; reason = 'DEAD'; break; } }
        else invStreak = 0;
      }
    }
    if (f === lim - 1) { exitPx = cl; reason = 'TIME'; }
  }
  const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
  const gross = tp1Filled && !noTp ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, exitPx) : leg(entry, exitPx);
  const fund = isShort ? cumFund * 100 : -cumFund * 100;
  return { retPct: gross + fund - feeRtPct, reason, half: ev.half, sym: ev.sym, code: ev.code, ts: ev.ts };
}

const FEATURE_DEFS = [
  ['score', (e) => e.score],
  ['slDistPct', (e) => e.slDistPct],
  ['chg24h', (e) => e.chg24h],
  ['chg72h', (e) => e.chg72h],
  ['logQv24', (e) => (e.qv24 > 0 ? Math.log10(e.qv24) : NaN)],
  ['distLowAtr', (e) => e.distLowAtr],
  ['distHighAtr', (e) => e.distHighAtr],
  ['fundBps', (e) => (Number.isFinite(e.fundRate) ? e.fundRate * 10_000 : NaN)],
  ['oiChg4h', (e) => e.oiChg4h],
  ['whale', (e) => e.whale],
  ['retail', (e) => e.retail],
  ['btc1hPct', (e) => e.btc1hPct],
  ['btcChg24', (e) => e.btcChg24],
  ['btcChg7d', (e) => e.btcChg7d],
  ['btcAboveSma50', (e) => (e.btcAboveSma50 ? 1 : 0)],
  ['breadth', (e) => e.breadth],
  ['v5_robz', (e) => e.v5?.robz],
  ['v5_cvdZ', (e) => e.v5?.cvdZ],
  ['v5_clvZ', (e) => e.v5?.clvZ],
  ['v5_rv20Pct', (e) => e.v5?.rv20Pct],
  ['v5_ret7Z', (e) => e.v5?.ret7Z],
  ['isShort', (e) => (e.dir === 'SHORT' ? 1 : 0)]
];

function rawFeats(e) {
  return FEATURE_DEFS.map(([, fn]) => {
    const v = Number(fn(e));
    return Number.isFinite(v) ? v : NaN;
  });
}

function fitScaler(X) {
  const d = X[0].length;
  const med = new Array(d).fill(0), mu = new Array(d).fill(0), sd = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    const vals = X.map((r) => r[j]).filter(Number.isFinite);
    med[j] = vals.length ? median(vals) : 0;
    const filled = X.map((r) => (Number.isFinite(r[j]) ? r[j] : med[j]));
    mu[j] = mean(filled);
    sd[j] = Math.max(1e-6, std(filled));
  }
  return { med, mu, sd };
}

const transform = (X, sc) => X.map((r) => r.map((v, j) => {
  const x = Number.isFinite(v) ? v : sc.med[j];
  return Math.max(-4, Math.min(4, (x - sc.mu[j]) / sc.sd[j]));
}));

function fitLinear(X, y, { kind = 'ridge', l2 = 2.0, lr = 0.03, epochs = 250, huberDelta = 1.0 } = {}) {
  const n = X.length, d = X[0].length;
  const w = new Float64Array(d);
  let b = 0;
  for (let ep = 0; ep < epochs; ep++) {
    let gb = 0;
    const gw = new Float64Array(d);
    for (let i = 0; i < n; i++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * X[i][j];
      let err;
      if (kind === 'logistic') {
        const p = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
        err = p - (y[i] > 0 ? 1 : 0);
      } else if (kind === 'huber') {
        const diff = z - y[i];
        err = Math.abs(diff) <= huberDelta ? diff : huberDelta * Math.sign(diff);
      } else {
        err = z - y[i];
      }
      gb += err;
      for (let j = 0; j < d; j++) gw[j] += err * X[i][j];
    }
    b -= (lr / n) * gb;
    for (let j = 0; j < d; j++) w[j] -= (lr / n) * (gw[j] + l2 * w[j]);
  }
  return (x) => {
    let z = b;
    for (let j = 0; j < d; j++) z += w[j] * x[j];
    return kind === 'logistic' ? 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z)))) : z;
  };
}

function summarize(label, trades) {
  if (!trades.length) return console.log(`${label.padEnd(36)} | n=0`);
  const rets = trades.map((t) => t.retPct);
  const wins = rets.filter((r) => r > 0).length;
  const sum = rets.reduce((s, x) => s + x, 0);
  const byH = Object.fromEntries(HALVES.map((h) => [h, trades.filter((t) => t.half === h).reduce((s, t) => s + t.retPct, 0)]));
  const gPos = rets.filter((r) => r > 0).reduce((s, x) => s + x, 0);
  const gNeg = Math.abs(rets.filter((r) => r < 0).reduce((s, x) => s + x, 0));
  const pf = gNeg > 0 ? gPos / gNeg : 0;
  // Ex-top-3-coins
  const byCoin = new Map();
  for (const t of trades) byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.retPct);
  const top3 = [...byCoin.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const greenH = HALVES.filter((h) => byH[h] > 0).length;
  console.log(
    `${label.padEnd(36)} | n=${String(trades.length).padStart(4)} | avg ${(mean(rets) >= 0 ? '+' : '') + mean(rets).toFixed(2)}% | sum ${(sum >= 0 ? '+' : '') + sum.toFixed(0).padStart(5)}% | WR ${(wins / trades.length * 100).toFixed(1)}% | PF ${pf.toFixed(2)} | ${greenH}/3 [${byH.H2_25.toFixed(0)}/${byH.H1_26.toFixed(0)}/${byH.H2_26.toFixed(0)}] | ex3C ${(sum - top3).toFixed(0)}%`
  );
}

console.log(`=== PART A: ACTIVE IN-TRADE EXIT / HOLD TEST ON WALLET A (18M REAL, 1x unlevered, ${meta.count} events) ===`);
const allBase = events.map((e) => evalTrade(e, { maxHoldBars: 32 })).filter(Boolean);
summarize('A_BASE (8h TP1/TP2 + SL)', allBase);
summarize('A + THESIS_EXIT (KILL/DEAD bits)', events.map((e) => evalTrade(e, { maxHoldBars: 32, thesisExit: true })).filter(Boolean));
summarize('A + EARLY_CUT (2h if <= -1.5%)', events.map((e) => evalTrade(e, { maxHoldBars: 32, earlyCutBars: 8, earlyCutPct: -1.5 })).filter(Boolean));
summarize('A + EARLY_CUT (4h if <= -2.0%)', events.map((e) => evalTrade(e, { maxHoldBars: 32, earlyCutBars: 16, earlyCutPct: -2.0 })).filter(Boolean));
summarize('A + TRAIL_AFTER_TP1 (+0.5 ATR)', events.map((e) => evalTrade(e, { maxHoldBars: 32, trailAfterTp1: true })).filter(Boolean));
summarize('A + NO-TP 8h (with SL)', events.map((e) => evalTrade(e, { maxHoldBars: 32, noTp: true })).filter(Boolean));
summarize('A + NO-TP 24h (with SL)', events.map((e) => evalTrade(e, { maxHoldBars: 96, noTp: true })).filter(Boolean));
summarize('A + NO-TP 48h (with SL)', events.map((e) => evalTrade(e, { maxHoldBars: 192, noTp: true })).filter(Boolean));
summarize('A + NO-TP 72h (with SL)', events.map((e) => evalTrade(e, { maxHoldBars: 288, noTp: true })).filter(Boolean));
summarize('A + NO-TP 48h (NO SL)', events.map((e) => evalTrade(e, { maxHoldBars: 192, noTp: true, useSl: false })).filter(Boolean));
summarize('A + NO-TP 72h (NO SL)', events.map((e) => evalTrade(e, { maxHoldBars: 288, noTp: true, useSl: false })).filter(Boolean));

console.log('\n=== PART A2: BY STATE (Wallet A 8h BASE vs 48h NO-TP) ===');
for (const code of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']) {
  const sub = events.filter((e) => e.code === code);
  summarize(`${code} 8h BASE`, sub.map((e) => evalTrade(e, { maxHoldBars: 32 })).filter(Boolean));
  summarize(`${code} 48h NO-TP+SL`, sub.map((e) => evalTrade(e, { maxHoldBars: 192, noTp: true })).filter(Boolean));
}

function runWalkForward(subsetName, filterFn, exitOpts = { maxHoldBars: 32 }) {
  const rows = events
    .filter(filterFn)
    .map((e) => ({ e, out: evalTrade(e, exitOpts), x: rawFeats(e) }))
    .filter((r) => r.out);
  console.log(`\n=== PART B: 3-FOLD PURGED WALK-FORWARD ML — ${subsetName} (n=${rows.length}, 72h purge) ===`);
  summarize('UNFILTERED BASE', rows.map((r) => r.out));

  for (const kind of ['logistic', 'ridge', 'huber']) {
    const allOos = [];
    const aucs = [], ics = [];
    for (const testH of HALVES) {
      const testRows = rows.filter((r) => r.e.half === testH);
      const minT = Math.min(...testRows.map((r) => r.e.ts));
      const maxT = Math.max(...testRows.map((r) => r.e.ts));
      const trRows = rows.filter((r) => r.e.half !== testH && (r.e.ts < minT - PURGE_MS || r.e.ts > maxT + PURGE_MS));
      const sc = fitScaler(trRows.map((r) => r.x));
      const Xtr = transform(trRows.map((r) => r.x), sc);
      const ytr = trRows.map((r) => (kind === 'logistic' ? (r.out.retPct > 0 ? 1 : 0) : Math.max(-20, Math.min(20, r.out.retPct)) / 5));
      const predFn = fitLinear(Xtr, ytr, { kind, l2: kind === 'logistic' ? 5.0 : 15.0, lr: kind === 'logistic' ? 0.08 : 0.05, epochs: 220, huberDelta: 1.0 });
      const Xte = transform(testRows.map((r) => r.x), sc);
      const preds = Xte.map(predFn);
      const labels = testRows.map((r) => r.out.retPct);
      aucs.push(aucScore(preds, labels));
      ics.push(corr(preds, labels));
      const thr = kind === 'logistic' ? 0.50 : 0.0;
      const medP = median(preds);
      for (let i = 0; i < testRows.length; i++) allOos.push({ ...testRows[i].out, pred: preds[i], takePos: preds[i] > thr, takeTop50: preds[i] >= medP });
    }
    console.log(`  [${kind}] mean AUC=${mean(aucs).toFixed(3)} [${aucs.map((v)=>v.toFixed(3)).join('/')}] | mean IC=${mean(ics).toFixed(3)} [${ics.map((v)=>v.toFixed(3)).join('/')}]`);
    summarize(`  ${kind} TAKE (pred > ${kind === 'logistic' ? '0.50' : '0'})`, allOos.filter((r) => r.takePos));
    summarize(`  ${kind} TOP 50%`, allOos.filter((r) => r.takeTop50));
    summarize(`  ${kind} SKIPPED BOT 50%`, allOos.filter((r) => !r.takeTop50));
  }

  // Feature IC stability across ALL 3 halves
  const stable = [];
  for (let j = 0; j < FEATURE_DEFS.length; j++) {
    const hIcs = HALVES.map((h) => {
      const sub = rows.filter((r) => r.e.half === h && Number.isFinite(r.x[j]));
      return corr(sub.map((r) => r.x[j]), sub.map((r) => r.out.retPct));
    });
    const sameSign = (hIcs[0] > 0 && hIcs[1] > 0 && hIcs[2] > 0) || (hIcs[0] < 0 && hIcs[1] < 0 && hIcs[2] < 0);
    if (sameSign && Math.abs(mean(hIcs)) >= 0.04) stable.push({ name: FEATURE_DEFS[j][0], meanIc: mean(hIcs), hIcs });
  }
  stable.sort((a, b) => Math.abs(b.meanIc) - Math.abs(a.meanIc));
  console.log('  Stable 3/3 same-sign features (|IC|>=0.04):', stable.length ? stable.map((s) => `${s.name}:${s.meanIc >= 0 ? '+' : ''}${s.meanIc.toFixed(3)}[${s.hIcs.map((v)=>v.toFixed(2)).join('/')}]`).join(', ') : 'NONE');
}

runWalkForward('ALL WALLET A (8h TP1/TP2)', () => true, { maxHoldBars: 32 });
runWalkForward('NON-CAP ONLY (8h TP1/TP2)', (e) => e.code !== 'CAPITULATION_FLIP', { maxHoldBars: 32 });
runWalkForward('FLIP_SHORT ONLY (8h TP1/TP2)', (e) => e.code === 'FLIP_SHORT', { maxHoldBars: 32 });
runWalkForward('CAPITULATION_FLIP (48h NO-TP+SL)', (e) => e.code === 'CAPITULATION_FLIP', { maxHoldBars: 192, noTp: true });
runWalkForward('CAPITULATION_FLIP (72h NO-SL)', (e) => e.code === 'CAPITULATION_FLIP', { maxHoldBars: 288, noTp: true, useSl: false });
