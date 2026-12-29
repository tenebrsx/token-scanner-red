/**
 * PHASE 54B — EXECUTIONER TORTURE, ROOT-CAUSE ABLATION & RECONSTRUCTION
 * Reads `phase54_events_18m.json` (155 common coins, FULL 18M = 25H2 | 26H1 | 26H2 blind!)
 * Runs in ~1–2s! Zero hand-waving, zero defending draft 1.
 *
 * Tests:
 *   1. EXACT ONE-RULE-AT-A-TIME ABLATION explaining A (+$509) vs C (-$448) vs D (-$359) on FLIP_SHORT!
 *   2. STANDALONE PER-STATE EXECUTIONER MATRIX across 3 independent halves (25H2 | 26H1 | 26H2)
 *      under REAL (nextOpen, gap-aware SL, +20bp stop-slip, funding, 0.12% RT)
 *      AND TORTURE (nextOpen, gap-aware SL, +45bp stop-slip, funding, 0.25% RT)
 *      AND EX-TOP-3-COINS / EX-TOP-5-TRADES!
 *   3. FEATURE DISSECTION per state (wf24, chg72, ret7Z, V5 robz/cvdZ/clvZ, slDist, whale, retail, oiChg, btc7d, btcSma50, breadth, fundRate)
 *   4. EXIT & HOLD HORIZON MATRIX (8h / 16h / 24h / 48h / 72h, TP1/TP2 vs V5 6×rv20 vs NO-TP trailing)
 *   5. SIZING & LEVERAGE EXECUTIONER (fixed vs 1%/2% vol-risk vs 3x vs 5x — expose liqs!)
 *   6. RECONSTRUCTED "MONSTER" CANDIDATES — must pass ALL 3 halves + TORTURE + EX-TOP5!
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { meta, events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
console.log(`Loaded ${meta.count} events (${meta.start} -> ${meta.end}, ${meta.coins} coins)`);
console.log('Counts:', JSON.stringify(meta.countsByHalf));

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const BAR_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

function simulate(cfg) {
  const {
    states = null,
    filter = null,
    useNextOpen = true,
    gapAwareSl = true,
    feeRtPct = 0.12,
    stopSlipPct = 0.20,     // realistic market stop slip!
    leverage = 3,
    fixedMargin = 100,
    compPct = 0,
    minMargin = 60,
    maxMargin = 250,
    riskPctEquity = 0,      // vol-risk sizing: margin = eq * riskPct / (slFrac * lev)
    maxOpen = 999,
    maxPerSymCdBars = 0,    // per-symbol entry cooldown
    lossCdBars = 0,
    tp1Scale = 0.5,
    maxHoldBars = 32,
    longSlAtrCap = 0,
    shortSlMaxPct = 0,
    catSlPct = 0,
    profitLock = false,
    step2Lock = false,
    breadthGate = false,
    floorGuard = false,
    btcVeto = false,
    thesisExit = false,
    v5TpMode = false,
    v5TpRvMult = 6,
    noTpOnlyTime = false,
    useFunding = true,
    includeLiqCheck = true,
    startEq = 1000
  } = cfg;

  let realized = 0, peak = startEq, maxDd = 0, liqs = 0;
  const openUntil = []; // { sym, exitTs, pnlUsd, margin, half, state, netPct }
  const activeSyms = new Set();
  const symCd = new Map();
  const lossCd = new Map();
  const closed = [];

  const flushUpTo = (ts) => {
    for (let i = openUntil.length - 1; i >= 0; i--) {
      if (openUntil[i].exitTs <= ts) {
        const o = openUntil[i];
        realized += o.pnlUsd;
        const eq = startEq + realized;
        if (eq > peak) peak = eq;
        maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
        if (o.pnlUsd < 0 && lossCdBars > 0) lossCd.set(o.sym, Math.max(lossCd.get(o.sym) || 0, o.exitTs + lossCdBars * BAR_MS));
        activeSyms.delete(o.sym);
        closed.push(o);
        openUntil.splice(i, 1);
      }
    }
  };

  for (const ev of events) {
    flushUpTo(ev.ts);
    if (states && !states.has(ev.code)) continue;
    if (activeSyms.has(ev.sym)) continue;
    if (openUntil.length >= maxOpen) continue;
    if (maxPerSymCdBars > 0 && (symCd.get(ev.sym) || 0) > ev.ts) continue;
    if (lossCdBars > 0 && (lossCd.get(ev.sym) || 0) > ev.ts) continue;
    if (breadthGate && ev.code === 'STRONG_SHORT' && ev.breadth > 70) continue;
    if (floorGuard && ev.code === 'FLIP_SHORT' && ev.distLowAtr < 1.0) continue;
    if (btcVeto && ((ev.dir === 'SHORT' && ev.btc1hPct >= 1.0) || (ev.dir === 'LONG' && ev.btc1hPct <= -1.5))) continue;
    if (filter && !filter(ev)) continue;

    const eqNow = startEq + realized;
    const entry = useNextOpen ? ev.nextOpen : ev.entryClose;
    if (!(entry > 0) || !ev.fwd.length) continue;

    let sl = ev.sl;
    if (ev.dir === 'LONG' && longSlAtrCap > 0) sl = Math.max(sl, ev.entryClose - ev.atr * longSlAtrCap);
    if (ev.dir === 'SHORT' && shortSlMaxPct > 0) sl = Math.min(sl, ev.entryClose * (1 + shortSlMaxPct));
    if (catSlPct > 0) {
      if (ev.dir === 'LONG') sl = Math.max(sl, ev.entryClose * (1 - catSlPct));
      else sl = Math.min(sl, ev.entryClose * (1 + catSlPct));
    }
    const isShort = ev.dir === 'SHORT';
    // Skip if next-bar open already gapped past SL!
    if ((isShort && entry >= sl) || (!isShort && entry <= sl)) continue;
    const slFrac = Math.max(0.01, Math.abs(sl - entry) / entry);

    let margin;
    if (riskPctEquity > 0) {
      margin = Math.min(eqNow * 0.30, (eqNow * (riskPctEquity / 100)) / (slFrac * leverage));
      margin = Math.max(20, Math.min(maxMargin > 0 ? maxMargin : eqNow * 0.30, margin));
    } else if (compPct > 0) {
      margin = Math.max(minMargin, Math.min(maxMargin, eqNow * compPct));
    } else {
      margin = fixedMargin;
    }
    const used = openUntil.reduce((s, o) => s + o.margin, 0);
    if (eqNow - used < margin || eqNow < 20) continue;

    let tp1 = ev.tp1, tp2 = ev.tp2;
    if (noTpOnlyTime) { tp1 = 0; tp2 = 0; }
    else if (v5TpMode && isShort) {
      const tpPct = Math.max(15, Math.min(55, (ev.v5?.rv20Pct || 5) * v5TpRvMult));
      tp1 = entry * (1 - tpPct / 100);
      tp2 = tp1 * 0.5;
    }
    const liqDist = Math.max(0.01, (1 / leverage) - 0.005);
    const liqPx = isShort ? entry * (1 + liqDist) : entry * (1 - liqDist);

    let tp1Filled = false, lock1 = false, lock2 = false, mfeAtr = 0, mfeDist = 0, invStreak = 0;
    let curSl = sl, exitPx = null, reason = 'TIME', exitBarIdx = Math.min(maxHoldBars, ev.fwd.length) - 1;
    let cumFund = 0;
    const lim = Math.min(maxHoldBars, ev.fwd.length);
    for (let f = 0; f < lim; f++) {
      const [o, hi, lo, cl, bf, bits] = ev.fwd[f];
      cumFund += bf;
      const favDist = isShort ? (entry - lo) : (hi - entry);
      const favAtr = ev.atr > 0 ? favDist / ev.atr : 0;
      if (favAtr > mfeAtr) mfeAtr = favAtr;
      if (favDist > mfeDist) mfeDist = favDist;

      const liqHit = includeLiqCheck && !tp1Filled && leverage >= 5 && (isShort ? hi >= liqPx : lo <= liqPx);
      const slHit = isShort ? hi >= curSl : lo <= curSl;
      const tp1Hit = !tp1Filled && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1);
      const tp2Hit = tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2);

      if (liqHit) { exitPx = liqPx; reason = 'LIQ'; exitBarIdx = f; break; }
      if (slHit) {
        const baseFill = gapAwareSl ? (isShort ? Math.max(curSl, o) : Math.min(curSl, o)) : curSl;
        exitPx = isShort ? baseFill * (1 + stopSlipPct / 100) : baseFill * (1 - stopSlipPct / 100);
        reason = lock2 ? 'PL2' : lock1 ? 'PL1' : tp1Filled ? 'BE' : 'SL';
        exitBarIdx = f; break;
      }
      if (tp2Hit) { exitPx = tp2; reason = 'TP2'; exitBarIdx = f; break; }
      if (tp1Hit) {
        if (v5TpMode && isShort) { exitPx = tp1; reason = 'V5_TP'; exitBarIdx = f; break; }
        tp1Filled = true; curSl = entry;
      }
      if (tp1Filled && profitLock && !lock1 && ev.atr > 0 && mfeAtr >= 2.2) {
        const lv = isShort ? entry - ev.atr : entry + ev.atr;
        if ((isShort && lv < curSl && lv > cl) || (!isShort && lv > curSl && lv < cl)) { curSl = lv; lock1 = true; }
      }
      if (tp1Filled && step2Lock && !lock2) {
        const d2 = Math.abs(tp2 - entry);
        if (d2 > 0 && mfeDist >= d2 * 0.75) {
          const lv2 = isShort ? entry - d2 * 0.5 : entry + d2 * 0.5;
          if ((isShort && lv2 < curSl && lv2 > cl) || (!isShort && lv2 > curSl && lv2 < cl)) { curSl = lv2; lock2 = true; }
        }
      }
      if (thesisExit && bits > 0) {
        if ((bits & 1) || (isShort && (bits & 2))) { exitPx = cl; reason = 'KILL'; exitBarIdx = f; break; }
        if (!tp1Filled) {
          const opp = isShort ? (bits & 4) : (bits & 8);
          if (opp) { invStreak++; if (invStreak >= 2) { exitPx = cl; reason = 'DEAD'; exitBarIdx = f; break; } }
          else invStreak = 0;
        }
      }
      if (f === lim - 1) { exitPx = cl; reason = 'TIME'; exitBarIdx = f; }
    }

    const legPct = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
    const fundPct = useFunding ? (isShort ? cumFund * 100 : -cumFund * 100) : 0;
    const notional = margin * leverage;
    let netPct, pnlUsd;
    if (reason === 'LIQ') { liqs++; netPct = -100 / leverage; pnlUsd = -margin; }
    else {
      const gross = tp1Filled
        ? legPct(entry, tp1) * tp1Scale + legPct(entry, exitPx) * (1 - tp1Scale)
        : legPct(entry, exitPx);
      netPct = gross + fundPct - feeRtPct;
      pnlUsd = Math.max(-margin, (netPct / 100) * notional);
    }
    const exitTs = ev.ts + (exitBarIdx + 1) * BAR_MS;
    activeSyms.add(ev.sym);
    if (maxPerSymCdBars > 0) symCd.set(ev.sym, exitTs + maxPerSymCdBars * BAR_MS);
    openUntil.push({ sym: ev.sym, exitTs, entryTs: ev.ts, pnlUsd, margin, half: ev.half, state: ev.code, netPct, reason, fundPct });
  }
  flushUpTo(Infinity);

  const eq = startEq + realized;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(closed.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  const pf = gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
  const h = { H2_25: 0, H1_26: 0, H2_26: 0 };
  for (const t of closed) h[t.half] += t.pnlUsd;
  const allPos = h.H2_25 > 0 && h.H1_26 > 0 && h.H2_26 > 0;
  // Daily equity curve for Sharpe
  const byDay = new Map();
  for (const t of closed) { const dk = Math.floor(t.exitTs / DAY_MS); byDay.set(dk, (byDay.get(dk) || 0) + t.pnlUsd); }
  let dEq = startEq; const dRets = [];
  const minD = Math.floor(Date.UTC(2025, 6, 1) / DAY_MS), maxD = Math.floor(Date.UTC(2026, 11, 25) / DAY_MS);
  for (let d = minD; d <= maxD; d++) { const p = byDay.get(d) || 0; dRets.push(dEq > 0 ? p / dEq : 0); dEq += p; }
  const sr = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  // Concentration check
  const byCoin = new Map();
  for (const t of closed) byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.pnlUsd);
  const topCoins = [...byCoin.entries()].sort((a, b) => b[1] - a[1]);
  const exTop3Coins = realized - topCoins.slice(0, 3).reduce((s, x) => s + Math.max(0, x[1]), 0);
  const topTrades = [...closed].sort((a, b) => b.pnlUsd - a.pnlUsd);
  const exTop5Trades = realized - topTrades.slice(0, 5).reduce((s, x) => s + Math.max(0, x.pnlUsd), 0);
  return {
    eq, ret: (eq / startEq - 1) * 100, pnl: realized, maxDd, sr, n: closed.length,
    wr: closed.length ? wins.length / closed.length * 100 : 0, pf, liqs, h, allPos,
    exTop3Coins, exTop5Trades, topCoin: topCoins[0] ? `${topCoins[0][0]}($${topCoins[0][1].toFixed(0)})` : '-',
    avgNet: closed.length ? mean(closed.map((t) => t.netPct)) : 0, closed, dRets
  };
}

const fmt = (lbl, r) => {
  const star = r.allPos ? '★' : ' ';
  console.log(`${star}${lbl.padEnd(32)} | $${r.eq.toFixed(0).padStart(5)} (${(r.ret >= 0 ? '+' : '') + r.ret.toFixed(0).padStart(4)}%) | ${r.h.H2_25 >= 0 ? '+' : ''}${r.h.H2_25.toFixed(0).padStart(4)} / ${r.h.H1_26 >= 0 ? '+' : ''}${r.h.H1_26.toFixed(0).padStart(4)} / ${r.h.H2_26 >= 0 ? '+' : ''}${r.h.H2_26.toFixed(0).padStart(4)} | DD ${r.maxDd.toFixed(0).padStart(2)}% | SR ${r.sr.toFixed(2).padStart(5)} | n=${String(r.n).padStart(4)} WR=${r.wr.toFixed(0).padStart(2)}% PF=${r.pf.toFixed(2)} | L=${r.liqs} | ex3C=${r.exTop3Coins >= 0 ? '+' : ''}${r.exTop3Coins.toFixed(0).padStart(4)} ex5T=${r.exTop5Trades >= 0 ? '+' : ''}${r.exTop5Trades.toFixed(0).padStart(4)}`);
};

const S4 = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const ONLY = (s) => new Set([s]);

console.log('\n=== 1. ROOT-CAUSE ABLATION: WHY DID FLIP_SHORT MAKE +$509 IN A AND LOSE -$448 IN C? (18M, REAL FRICTION!) ===');
console.log(' Config                           | EndEq  (Ret%) | 25H2 / 26H1 / 26H2  | DD   | SR    | Trades / WR / PF      | L | ex3C / ex5T');
const ablBase = { states: ONLY('FLIP_SHORT'), useNextOpen: true, gapAwareSl: true, feeRtPct: 0.12, stopSlipPct: 0.20 };
fmt('FLIP only: A base (fixed $100)', simulate({ ...ablBase }));
fmt('FLIP only: + noDelay/noGap (old)', simulate({ ...ablBase, useNextOpen: false, gapAwareSl: false, stopSlipPct: 0, useFunding: false }));
fmt('FLIP only: + thesisExit', simulate({ ...ablBase, thesisExit: true }));
fmt('FLIP only: + floorGuard(<1ATR)', simulate({ ...ablBase, floorGuard: true }));
fmt('FLIP only: + shortSlMax 8%', simulate({ ...ablBase, shortSlMaxPct: 0.08 }));
fmt('FLIP only: + catSl 20%', simulate({ ...ablBase, catSlPct: 0.20 }));
fmt('FLIP only: + profitLock', simulate({ ...ablBase, profitLock: true }));
fmt('FLIP only: + btcVeto', simulate({ ...ablBase, btcVeto: true }));
fmt('FLIP only: + lossCd 60m', simulate({ ...ablBase, lossCdBars: 4 }));
fmt('FLIP only: + compPct 10% [60-250]', simulate({ ...ablBase, compPct: 0.10 }));
fmt('FLIP only: FULL C rules', simulate({ ...ablBase, thesisExit: true, floorGuard: true, shortSlMaxPct: 0.08, profitLock: true, compPct: 0.10 }));
fmt('FLIP only: FULL D rules', simulate({ ...ablBase, thesisExit: true, floorGuard: true, catSlPct: 0.20, profitLock: true, step2Lock: true, btcVeto: true, lossCdBars: 4, compPct: 0.10 }));

console.log('\n=== 2. STANDALONE PER-STATE VERDICT ACROSS ALL 3 HALVES (REAL vs TORTURE FRICTION, FIXED $100x3x) ===');
for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'CAPITULATION_FLIP', 'STRONG_LONG']) {
  fmt(`${st} REAL(0.12+20bp)`, simulate({ states: ONLY(st), feeRtPct: 0.12, stopSlipPct: 0.20 }));
  fmt(`${st} TORT(0.25+45bp)`, simulate({ states: ONLY(st), feeRtPct: 0.25, stopSlipPct: 0.45 }));
}

console.log('\n=== 3. PER-STATE FEATURE & V5-FLOW DISSECTION (REAL FRICTION, FIXED $100x3x) ===');
for (const st of ['CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) {
  const b = { states: ONLY(st), feeRtPct: 0.12, stopSlipPct: 0.20 };
  console.log(`--- ${st} ---`);
  fmt('  BASE', simulate(b));
  fmt('  wf24 >= -15%', simulate({ ...b, filter: (e) => e.chg24h >= -15 }));
  fmt('  ret7Z >= -1.5σ', simulate({ ...b, filter: (e) => e.v5?.ret7Z == null || e.v5.ret7Z >= -1.5 }));
  fmt('  V5_ALIGN (sgn*robz > 0)', simulate({ ...b, filter: (e) => e.v5 && (e.dir === 'LONG' ? e.v5.robz > 0 : e.v5.robz < 0) }));
  fmt('  V5_CONTRA (sgn*robz < 0)', simulate({ ...b, filter: (e) => e.v5 && (e.dir === 'LONG' ? e.v5.robz < 0 : e.v5.robz > 0) }));
  fmt('  btcAboveSma50 = true', simulate({ ...b, filter: (e) => e.btcAboveSma50 === true }));
  fmt('  btcAboveSma50 = false', simulate({ ...b, filter: (e) => e.btcAboveSma50 === false }));
  fmt('  slDist <= 8%', simulate({ ...b, filter: (e) => e.slDistPct <= 8 }));
  fmt('  slDist > 8%', simulate({ ...b, filter: (e) => e.slDistPct > 8 }));
  fmt('  fund extreme favorable', simulate({ ...b, filter: (e) => e.dir === 'LONG' ? e.fundRate <= 0 : e.fundRate >= 0 }));
  fmt('  hold=24h (96 bars)', simulate({ ...b, maxHoldBars: 96 }));
  fmt('  hold=48h (192 bars)', simulate({ ...b, maxHoldBars: 192 }));
  fmt('  hold=72h (288 bars)', simulate({ ...b, maxHoldBars: 288 }));
  if (st !== 'CAPITULATION_FLIP') {
    fmt('  V5 TP 6×rv20 (72h)', simulate({ ...b, maxHoldBars: 288, v5TpMode: true }));
    fmt('  noTP hold=24h', simulate({ ...b, maxHoldBars: 96, noTpOnlyTime: true }));
  }
}

console.log('\n=== 4. FULL WALLETS A–E vs E-CORE & RECONSTRUCTED MONSTERS (18M, REAL + TORTURE!) ===');
const mDefs = [
  ['A BASE (old ideal close)', { states: S4, useNextOpen: false, gapAwareSl: false, stopSlipPct: 0, useFunding: false }],
  ['A BASE (REAL nextOpen+gap+f)', { states: S4 }],
  ['B BASE (REAL)', { states: S4, longSlAtrCap: 1.8, thesisExit: true }],
  ['C BASE (REAL)', { states: S4, compPct: 0.10, longSlAtrCap: 1.8, shortSlMaxPct: 0.08, profitLock: true, breadthGate: true, floorGuard: true, thesisExit: true }],
  ['D BASE (REAL)', { states: S4, compPct: 0.10, longSlAtrCap: 1.8, catSlPct: 0.20, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true }],
  ['E BASE 5x (REAL)', { states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true }],
  ['E-Core 5x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15 }],
  ['E-Core 3x (REAL, no liq?)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15 }],
  ['E-Core 3x (TORT 0.25+45bp)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15, feeRtPct: 0.25, stopSlipPct: 0.45 }],
  ['E-Core 5x (TORT 0.25+45bp)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 5, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15, feeRtPct: 0.25, stopSlipPct: 0.45 }],
  ['E-Core+ALIGN 3x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, compPct: 0.10, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => (e.dir !== 'SHORT' || e.chg24h >= -15) && e.v5 && (e.dir === 'LONG' ? e.v5.robz > 0 : e.v5.robz < 0) }],
  ['E-Core+V5TP(72h) 3x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, compPct: 0.10, tp1Scale: 0.65, maxHoldBars: 288, v5TpMode: true, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15 }],
  ['E-Core+V5TP(72h) 3x (TORT)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, compPct: 0.10, tp1Scale: 0.65, maxHoldBars: 288, v5TpMode: true, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15, feeRtPct: 0.25, stopSlipPct: 0.45 }],
  ['E-Core Risk2% 3x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, riskPctEquity: 2, maxMargin: 400, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15 }],
  ['E-Core Risk3% 3x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, riskPctEquity: 3, maxMargin: 500, tp1Scale: 0.65, longSlAtrCap: 1.8, catSlPct: 0.165, profitLock: true, step2Lock: true, breadthGate: true, floorGuard: true, btcVeto: true, lossCdBars: 4, thesisExit: true, filter: (e) => e.dir !== 'SHORT' || e.chg24h >= -15 }],
  ['SS+CAP no-SL-cap 3x (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, fixedMargin: 100 }],
  ['SS+CAP fixed 24h (REAL)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, fixedMargin: 100, maxHoldBars: 96 }],
  ['SS+CAP fixed 24h (TORT)', { states: new Set(['STRONG_SHORT', 'CAPITULATION_FLIP']), leverage: 3, fixedMargin: 100, maxHoldBars: 96, feeRtPct: 0.25, stopSlipPct: 0.45 }],
  ['SS+CAP+V5CONTRA(FLIP)+ALIGN', { states: S4, leverage: 3, fixedMargin: 100, filter: (e) => e.code === 'FLIP_SHORT' ? (e.v5 && e.v5.robz > 0) : (e.code === 'STRONG_SHORT' || e.code === 'CAPITULATION_FLIP') }]
];
for (const [nm, c] of mDefs) fmt(nm, simulate(c));
