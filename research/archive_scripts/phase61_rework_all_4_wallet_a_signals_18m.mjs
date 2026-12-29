/**
 * PHASE 61 — FULL FIRST-PRINCIPLES REWORK LAB FOR ALL 4 `WALLET A` SIGNALS
 *   (`STRONG_SHORT`, `STRONG_LONG`, `FLIP_SHORT`, `CAPITULATION_FLIP`)
 *
 * Uses `phase54_events_18m.json` (2,210 causal 18M events, 155 coins, H2_25 | H1_26 | H2_26).
 * Checks:
 *   1. TRUE RAW FORWARD PHYSICS (NO SL / NO TP) at 4h / 8h / 24h / 48h / 72h (orig vs INVERTED!)
 *   2. DELAYED ENTRY ("wait 1h/2h/4h" or "retest"!) — are we firing too early?
 *   3. SL/TP GEOMETRY REWORK (1.5x / 2.8x live / 4x / 6x ATR, symmetric R:R, NO-TP, NO-SL)
 *   4. FEATURE-SPLIT REWORK (top 3/3-green, ex3C>0 rework rules per state — incl. V5 z-scores,
 *      whale/retail, oiChg4h, fundBps, distLowAtr, chg24h, breadth!)
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function evalRaw(ev, { bars = 32, startBar = 0, invert = false, slAtr = 0, tp1Atr = 0, tp2Atr = 0, useLivePlan = false, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  if (!ev.fwd || ev.fwd.length <= startBar + 2) return null;
  const entry = startBar === 0 ? ev.nextOpen : ev.fwd[startBar][0];
  if (!(entry > 0)) return null;
  const isShort = invert ? ev.dir !== 'SHORT' : ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  let sl = 0, tp1 = 0, tp2 = 0;
  if (useLivePlan && !invert) { sl = ev.sl; tp1 = ev.tp1; tp2 = ev.tp2; }
  else {
    sl = slAtr > 0 ? (isShort ? entry + atr * slAtr : entry - atr * slAtr) : 0;
    tp1 = tp1Atr > 0 ? (isShort ? entry - atr * tp1Atr : entry + atr * tp1Atr) : 0;
    tp2 = tp2Atr > 0 ? (isShort ? entry - atr * tp2Atr : entry + atr * tp2Atr) : 0;
  }
  if (sl > 0 && ((isShort && entry >= sl) || (!isShort && entry <= sl))) return null;
  let curSl = sl, t1 = false, xp = entry, cf = 0;
  const end = Math.min(ev.fwd.length, startBar + bars);
  for (let f = startBar; f < end; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    if (curSl > 0 && (isShort ? hi >= curSl : lo <= curSl)) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      break;
    }
    if (tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2)) { xp = tp2; break; }
    if (!t1 && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1)) { t1 = true; curSl = entry; }
    if (f === end - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 && tp1 > 0 && tp2 > 0 ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
  return { r: g + (isShort ? cf * 100 : -cf * 100) - feeRtPct, half: ev.half, sym: ev.sym };
}

function show(label, arr) {
  if (!arr.length) return console.log(`  ${label.padEnd(36)} | n=0`);
  const rs = arr.map((x) => x.r);
  const sum = rs.reduce((s, x) => s + x, 0);
  const gP = rs.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(rs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  const byH = HALVES.map((h) => arr.filter((x) => x.half === h).reduce((s, x) => s + x.r, 0));
  const byC = new Map(); for (const x of arr) byC.set(x.sym, (byC.get(x.sym) || 0) + x.r);
  const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const gr = byH.filter((x) => x > 0).length;
  console.log(`  ${label.padEnd(36)} | n=${String(arr.length).padStart(4)} | avg ${(mean(rs)>=0?'+':'')+mean(rs).toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(0).padStart(5)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} | WR ${(rs.filter((x)=>x>0).length/rs.length*100).toFixed(1)}% | ${gr}/3 [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C ${(sum-top3).toFixed(0)}%`);
}

for (const code of ['STRONG_SHORT', 'STRONG_LONG', 'FLIP_SHORT', 'CAPITULATION_FLIP']) {
  const sub = events.filter((e) => e.code === code);
  console.log(`\n================ ${code} (n=${sub.length}) ================`);
  console.log('-- 1. Raw Physics (NO SL / NO TP): original vs INVERTED --');
  for (const [lbl, bars] of [['4h', 16], ['8h', 32], ['24h', 96], ['48h', 192], ['72h', 288]]) {
    show(`ORIG raw ${lbl}`, sub.map((e) => evalRaw(e, { bars })).filter(Boolean));
  }
  for (const [lbl, bars] of [['8h', 32], ['24h', 96], ['48h', 192], ['72h', 288]]) {
    show(`INVERTED raw ${lbl}`, sub.map((e) => evalRaw(e, { bars, invert: true })).filter(Boolean));
  }

  console.log('-- 2. Delay Entry & SL/TP Geometry Rework --');
  show('LIVE plan (8h, 1.1-2.8x ATR SL)', sub.map((e) => evalRaw(e, { bars: 32, useLivePlan: true })).filter(Boolean));
  show('WAIT +1h (bar 4, live SL/TP, 8h)', sub.map((e) => evalRaw(e, { bars: 32, startBar: 4, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2 })).filter(Boolean));
  show('WAIT +2h (bar 8, 2.8x SL, 8h)', sub.map((e) => evalRaw(e, { bars: 32, startBar: 8, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2 })).filter(Boolean));
  show('WAIT +4h (bar 16, 2.8x SL, 8h)', sub.map((e) => evalRaw(e, { bars: 32, startBar: 16, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2 })).filter(Boolean));
  show('SL 4.0x ATR, TP 2/4x (24h)', sub.map((e) => evalRaw(e, { bars: 96, slAtr: 4.0, tp1Atr: 2.0, tp2Atr: 4.0 })).filter(Boolean));
  show('SL 6.0x ATR, NO-TP (48h)', sub.map((e) => evalRaw(e, { bars: 192, slAtr: 6.0 })).filter(Boolean));
  show('INVERTED SL 4.0x ATR, NO-TP (48h)', sub.map((e) => evalRaw(e, { bars: 192, invert: true, slAtr: 4.0 })).filter(Boolean));
  show('INVERTED SL 4.0x ATR, NO-TP (24h)', sub.map((e) => evalRaw(e, { bars: 96, invert: true, slAtr: 4.0 })).filter(Boolean));

  console.log('-- 3. Best 1-Rule Feature Reworks (3/3 halves or strongest lift, raw 24h & 48h w/ SL 6x ATR) --');
  const filters = [
    ['chg24h >= +15%', (e) => e.chg24h >= 15],
    ['chg24h <= -15%', (e) => e.chg24h <= -15],
    ['chg24h in [-8,+8%]', (e) => Math.abs(e.chg24h) <= 10],
    ['chg72h >= +25%', (e) => e.chg72h >= 25],
    ['chg72h <= -20%', (e) => e.chg72h <= -20],
    ['distLowAtr >= 2.0', (e) => e.distLowAtr >= 2.0],
    ['distLowAtr < 1.5', (e) => e.distLowAtr < 1.5],
    ['distHighAtr < 1.5 (near peak)', (e) => e.distHighAtr < 1.5],
    ['fundBps < 0', (e) => e.fundRate < 0],
    ['fundBps in [-10,0)', (e) => e.fundRate * 1e4 >= -10 && e.fundRate * 1e4 < 0],
    ['fundBps >= +2bp', (e) => e.fundRate * 1e4 >= 2],
    ['oiChg4h < 0', (e) => e.oiChg4h < 0],
    ['oiChg4h > +2%', (e) => e.oiChg4h > 2],
    ['whale > 1.5', (e) => e.whale > 1.5],
    ['retail > 1.5', (e) => e.retail > 1.5],
    ['whale < retail', (e) => e.whale < e.retail],
    ['v5_ret7Z > +1.0', (e) => e.v5?.ret7Z > 1.0],
    ['v5_ret7Z < -1.0', (e) => e.v5?.ret7Z < -1.0],
    ['v5_cvdZ < -0.5', (e) => e.v5?.cvdZ < -0.5],
    ['v5_cvdZ > +0.5', (e) => e.v5?.cvdZ > 0.5],
    ['v5_robz < -0.5', (e) => e.v5?.robz < -0.5],
    ['v5_robz > +0.5', (e) => e.v5?.robz > 0.5],
    ['breadth < 30%', (e) => e.breadth < 30],
    ['breadth > 60%', (e) => e.breadth > 60],
    ['btcChg24 < -2%', (e) => e.btcChg24 < -2],
    ['btcChg24 > +2%', (e) => e.btcChg24 > 2]
  ];
  const scored = [];
  for (const [nm, fn] of filters) {
    const fSub = sub.filter(fn);
    if (fSub.length < 15) continue;
    for (const inv of [false, true]) {
      for (const bars of [32, 96, 192]) {
        const out = fSub.map((e) => evalRaw(e, { bars, invert: inv, slAtr: 6.0 })).filter(Boolean);
        if (out.length < 15) continue;
        const byH = HALVES.map((h) => out.filter((x) => x.half === h).reduce((s, x) => s + x.r, 0));
        const gr = byH.filter((x) => x > 0).length;
        const rs = out.map((x) => x.r);
        const avg = mean(rs);
        const sum = rs.reduce((s, x) => s + x, 0);
        const byC = new Map(); for (const x of out) byC.set(x.sym, (byC.get(x.sym) || 0) + x.r);
        const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
        const gP = rs.filter((x) => x > 0).reduce((s, x) => s + x, 0);
        const gN = Math.abs(rs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
        const pf = gN > 0 ? gP / gN : 0;
        if (gr === 3 && avg > 0.5 && sum - top3 > 0) {
          scored.push({ nm: `${inv ? 'INV ' : 'ORIG '}${nm} (${bars/4}h,SL6)`, n: out.length, avg, sum, pf, wr: rs.filter((x)=>x>0).length/rs.length*100, byH, ex3C: sum - top3 });
        }
      }
    }
  }
  scored.sort((a, b) => (b.pf * Math.log(b.n)) - (a.pf * Math.log(a.n)));
  if (!scored.length) console.log('  NONE passed (3/3 green + avg>0.5% + ex3C>0 + n>=15)');
  for (const s of scored.slice(0, 8)) {
    console.log(`  ★ ${s.nm.padEnd(42)} | n=${String(s.n).padStart(3)} | avg +${s.avg.toFixed(2)}% | sum +${s.sum.toFixed(0).padStart(4)}% | PF ${s.pf.toFixed(2)} | WR ${s.wr.toFixed(1)}% | [${s.byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C +${s.ex3C.toFixed(0)}%`);
  }
}
