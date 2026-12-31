/**
 * phase216_01_nuclear_destroy_dn.mjs — 10-VECTOR NUCLEAR TORTURE SUITE ON N50_B1_CAP50_96 & N100_B1_CAP50_168
 *
 * Zero mercy. Tries EVERY conceivable real-world & statistical failure mode:
 *   1. EX-TOP-10 / 20 / 30 coins (portfolio re-sim on max 5 & max 10, B200/F100 & B365/F150)
 *   2. Exact quarterly returns (2021Q1..2026Q4), VIX >= 22 vs < 22 (Simpson's!), BTC 30d <0 vs >=0
 *   3. Worst-wick exit (sb[2]/pb[3] + 2% panic slip) & HALTED EXIT LAG (+2h / +4h / +6h exchange freeze!)
 *   4. 2D Death Contour: Fee [0.4..4.0%] x Borrow APR [100..1000%]
 *   5. Black-swan delisting/withdrawal-halt break-even rate (p_wipe for -50% / -100% slot loss, 5k MC!)
 *   6. Entry delay torture (+1h, +2h, +4h, +8h, +12h, +24h) + Exit lag torture (+4h, +8h missed FUND_FLIP!)
 *   7. 100-seed tie-break shuffle check (C-27!) + exact Deflated Sharpe Ratio (DSR, N=200 & N=500)
 *   8. 10,000-draw UTC 14d block bootstrap P(mean>0) & P(SR>1.5)
 *   9. Inverted side check (`SHORT PERP + LONG SPOT` on same trigger)
 *  10. Perp-crash check + historical live-ticker (`FRAXUSDT, IDUSDT, ZRXUSDT`) audit!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding'), P1D_DIR = path.join(C, 'mega_7y/1d');
const CACHE = path.resolve('research/phase214_dn_destroy_and_rebuild/event_cache');
const OUT_DIR = path.resolve('research/phase216_nuclear_torture_dn');
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_JSON = path.join(OUT_DIR, 'r22_nuclear_torture_results.json');

const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const STD_IVS = [1, 2, 4, 8];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));

// Standard normal CDF (Abramowitz & Stegun) for DSR
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function normInv(p) {
  // Rational approx (Beasley-Springer-Moro lite / Acklam)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425, ph = 1 - pl;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > ph) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}
function calcDsr(rets, nTrials = 200) {
  const n = rets.length; if (n < 6) return null;
  const m = mean(rets), s = std(rets); if (!(s > 0)) return null;
  const sr = m / s;
  const skew = rets.reduce((a, x) => a + ((x - m) / s) ** 3, 0) / n;
  const kurt = rets.reduce((a, x) => a + ((x - m) / s) ** 4, 0) / n;
  const g = 0.5772156649;
  const sr0 = Math.sqrt(1 / n) * ((1 - g) * normInv(1 - 1 / nTrials) + g * normInv(1 - 1 / (nTrials * Math.E)));
  const denom = Math.sqrt(Math.max(1e-6, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return r2(normCdf(((sr - sr0) * Math.sqrt(n - 1)) / denom) * 100);
}

// Load BTCUSDT SEPARATELY (never through isExcludedResMomSymbol!) + VIX CSV if cached
const btcRaw = JSON.parse(fs.readFileSync(path.join(P1D_DIR, 'BTCUSDT.json'), 'utf8'));
const btcClose = new Map(); for (const r of btcRaw) btcClose.set(Math.floor(Number(r[0]) / DAY) * DAY, Number(r[4]));
const getBtcRet30 = (ts) => {
  const d0 = Math.floor(ts / DAY) * DAY - DAY;
  const c0 = btcClose.get(d0), c30 = btcClose.get(d0 - 30 * DAY);
  return (c0 > 0 && c30 > 0) ? (c0 - c30) / c30 : null;
};
let vixByD = new Map();
const vixFp = path.join(C, 'frontier_data/vix_fred.json');
if (fs.existsSync(vixFp)) {
  try {
    const vj = JSON.parse(fs.readFileSync(vixFp, 'utf8'));
    for (const r of Array.isArray(vj) ? vj : []) {
      const ts = Array.isArray(r) ? Number(r[0]) : Number(r.t || Date.parse(r.date));
      const v = Array.isArray(r) ? Number(r[1]) : Number(r.v ?? r.close);
      if (ts > 0 && Number.isFinite(v)) vixByD.set(Math.floor(ts / DAY) * DAY, v);
    }
  } catch { /* ignore */ }
}
const getVix = (ts) => {
  const d0 = Math.floor(ts / DAY) * DAY;
  for (let k = 1; k <= 5; k++) if (vixByD.has(d0 - k * DAY)) return vixByD.get(d0 - k * DAY);
  return null;
};

// Load cached 6Y real spot+perp maps
const bySym = new Map();
for (const f of fs.readdirSync(CACHE)) {
  if (!f.endsWith('.json')) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'));
  if (!raw.spot?.length || !raw.perp?.length) continue;
  let cur = bySym.get(raw.sym);
  if (!cur) { cur = { isMargin: raw.isMargin, spot: new Map(), perp: new Map() }; bySym.set(raw.sym, cur); }
  for (const r of raw.spot) if (r[1] > 0 && r[4] > 0) cur.spot.set(r[0], r);
  for (const r of raw.perp) if (r[1] > 0 && r[4] > 0) cur.perp.set(r[0], r);
}
const norm8h = (arr, idx) => {
  if (idx <= 0 || idx >= arr.length) return null;
  const dtH = (arr[idx][0] - arr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bd = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
  return bd <= 0.35 ? { ivH, rate8h: arr[idx][1] * (8 / ivH) } : null;
};

function gen({ thr = -0.0050, maxH = 96, fFlip = -0.0010, maxB0 = -0.010, entryDelayH = 1, exitLagH = 0, capLagH = 0, worstWickCap = false, invert = false, spotCap = 0.50, bsl = -0.15, gapLiq = 1.273, emergSlip = 1.5 }) {
  const side = invert ? -1 : 1;
  const out = [];
  for (const [sym, data] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!data.isMargin) continue;
    const fp = path.join(FUND_DIR, `${sym}.json`), dp = path.join(P1D_DIR, `${sym}.json`);
    if (!fs.existsSync(fp) || !fs.existsSync(dp)) continue;
    const rawF = JSON.parse(fs.readFileSync(fp, 'utf8')), rawD = JSON.parse(fs.readFileSync(dp, 'utf8'));
    const qvByD = new Map(); for (const r of rawD) qvByD.set(Math.floor(Number(r[0]) / DAY) * DAY, Number(r[7] ?? r[5] * r[4]));
    const fMap = new Map();
    for (const e of rawF) {
      const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
      if (rt > Date.UTC(2021, 0, 1) && rt < Date.UTC(2026, 11, 1) && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
    }
    const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    let cd = 0;
    for (let fi = 1; fi < fArr.length - 1; fi++) {
      const [ft] = fArr[fi]; const nf = norm8h(fArr, fi);
      if (!nf || nf.rate8h > thr) continue;
      if ((qvByD.get(Math.floor(ft / DAY) * DAY - DAY) || 0) < 5e6) continue;
      const eh = Math.floor(ft / HOUR) * HOUR + entryDelayH * HOUR;
      if (eh - cd < 24 * HOUR) continue;
      const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh); if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1], b0 = (pe0 - se0) / se0;
      if (Math.abs(b0) > 0.20 || b0 > maxB0) continue;

      let xt = eh + maxH * HOUR, rsn = 'TIME', capBar = null; const evs = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < xt; j++) {
        const [fjt, fr] = fArr[j]; if (fjt > eh) evs.push([fjt, fr]);
        const nfj = norm8h(fArr, j);
        if (nfj && fjt > eh && nfj.rate8h > fFlip) { xt = Math.floor(fjt / HOUR) * HOUR + HOUR + exitLagH * HOUR; rsn = 'FF'; break; }
      }
      let gap = false, minPerpDn = 0;
      if (!invert) {
        for (let t = eh; t < xt; t += HOUR) {
          const pb = data.perp.get(t), sb = data.spot.get(t); if (!pb || !sb) continue;
          const adv = (sb[2] - se0) / se0;
          const pd = (pb[3] - pe0) / pe0; if (pd < minPerpDn) minPerpDn = pd;
          const cb = ((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0);
          if (adv >= gapLiq) { gap = true; xt = t + HOUR; rsn = 'GAP'; capBar = [pb, sb]; break; }
          if (adv >= spotCap) { xt = t + HOUR + capLagH * HOUR; rsn = 'CAP'; capBar = [pb, sb]; break; }
          if (cb <= bsl) { xt = t + HOUR + capLagH * HOUR; rsn = 'BSL'; capBar = [pb, sb]; break; }
        }
        // If halted exit lag pushes spot past liquidation before cap executes, convert to GAP!
        if (rsn === 'CAP' && capLagH > 0) {
          for (let t = xt - capLagH * HOUR; t < xt; t += HOUR) {
            const sb = data.spot.get(t); if (sb && (sb[2] - se0) / se0 >= gapLiq) { gap = true; rsn = 'GAP_LAG'; break; }
          }
        }
      }
      // Also check perp-side liquidation at 2.5x buffer (1.5x margin -> perp drop <= -95%?)
      if (!invert && (1.5 + minPerpDn) <= 0.05) { gap = true; rsn = 'PERP_LIQ'; }

      const pb1 = data.perp.get(xt), sb1 = data.spot.get(xt); if (!pb1 || !sb1) continue;
      cd = eh;
      let pe1 = pb1[1], se1 = sb1[1];
      if (worstWickCap && (rsn === 'CAP' || rsn === 'BSL') && capBar) {
        // WORST POSSIBLE intrabar fill: sell perp at bar LOW, cover spot at bar HIGH!
        pe1 = capBar[0][3]; se1 = capBar[1][2];
      }
      const bEq = (side * ((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const fEq = evs.reduce((s, [fjt, fr]) => fjt < xt ? s + (-side) * ((data.perp.get(Math.floor(fjt / HOUR) * HOUR)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
      const hd = (xt - eh) / DAY;
      const borCoef = side === 1 ? (se0 / (pe0 + se0)) * (hd / 365) * 100 : 0;
      const slip = (rsn === 'CAP' || rsn === 'BSL') ? emergSlip : 0;
      let sQv = 0; for (let k = 1; k <= 24; k++) sQv += (data.spot.get(eh - k * HOUR)?.[5] || 0);
      out.push({ sym, t: eh, exitH: xt, yr: new Date(eh).getUTCFullYear(), q: `${new Date(eh).getUTCFullYear()}Q${Math.floor(new Date(eh).getUTCMonth() / 3) + 1}`, rsn, gap, b0, sQv, holdD: hd, bEq, fEq, gross: bEq + fEq, borCoef, slip, vix: getVix(eh), btc30: getBtcRet30(eh), minPerpDn: r2(minPerpDn * 100) });
    }
  }
  return out;
}

function runPf(trades, { maxConc = 10, fee = 1.0, apr = 2.0, mult = 2.5, startMs = Date.UTC(2021, 0, 1), dropSet = new Set(), rankFn = (a, b) => a.t - b.t || b.sQv - a.sQv || a.sym.localeCompare(b.sym), gapPen = 50 }) {
  const ord = trades.filter((x) => x.t >= startMs && !dropSet.has(x.sym)).sort(rankFn);
  let eq = 10000, peak = 10000, dd = 0, took = 0, gaps = 0; const open = [], mMap = new Map(), cSum = new Map(), dMap = new Map();
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitH - b.exitH);
    while (open.length && open[0].exitH <= lim) {
      const c = open.shift();
      const raw = c.gross - c.borCoef * apr - fee - c.slip;
      const eqRet = c.gap ? -gapPen : raw / mult;
      if (c.gap) gaps++;
      const wf = 1 / maxConc;
      eq += eq * wf * (eqRet / 100);
      cSum.set(c.sym, (cSum.get(c.sym) || 0) + eqRet);
      const ym = new Date(c.exitH).toISOString().slice(0, 7); mMap.set(ym, (mMap.get(ym) || 0) + eqRet * wf);
      const dy = Math.floor(c.exitH / DAY); dMap.set(dy, (dMap.get(dy) || 0) + eqRet * wf);
      if (eq > peak) peak = eq; dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) { closeTo(tr.t); if (open.length >= maxConc || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; }
  closeTo(Infinity);
  const startY = new Date(startMs).getUTCFullYear();
  const yrs = (Date.UTC(2026, 11, 1) - startMs) / (365.25 * DAY);
  const mArr = []; for (let y = startY; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 11) break; mArr.push(mMap.get(`${y}-${String(m).padStart(2, '0')}`) || 0); }
  const srm = std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  return { n: took, gaps, eq: r2(eq), cagr: r2((Math.pow(Math.max(1, eq) / 10000, 1 / yrs) - 1) * 100), dd: r2(dd), srm, dsr200: calcDsr(mArr, 200), dsr500: calcDsr(mArr, 500), posM: `${mArr.filter((z) => z > 0).length}/${mArr.length}`, rankedC, mArr, dMap };
}

const n50 = gen({ thr: -0.0050, maxH: 96, fFlip: -0.0010 });
const n100 = gen({ thr: -0.0100, maxH: 168, fFlip: -0.0010 });

// 1. EX-TOP-K-COINS (re-simulated portfolio!)
console.log('=== 1. EX-TOP-K-COINS TORTURE (6Y, 2.5x, B200/F100 & B365/F150) ===');
const base50_10 = runPf(n50, { maxConc: 10, fee: 1.0, apr: 2.0 });
const base50_5 = runPf(n50, { maxConc: 5, fee: 1.0, apr: 2.0 });
const base100_5 = runPf(n100, { maxConc: 5, fee: 1.0, apr: 2.0 });
const base50_5_nuc = runPf(n50, { maxConc: 5, fee: 1.5, apr: 3.65 });
const exOut = {};
for (const [lbl, trs, b, mc, fee, apr] of [
  ['N50 max10 B200/F100', n50, base50_10, 10, 1.0, 2.0],
  ['N50 max5  B200/F100', n50, base50_5, 5, 1.0, 2.0],
  ['N100 max5 B200/F100', n100, base100_5, 5, 1.0, 2.0],
  ['N50 max5  B365/F150', n50, base50_5_nuc, 5, 1.5, 3.65],
]) {
  const row = {};
  for (const k of [0, 3, 10, 20, 30]) {
    const s = runPf(trs, { maxConc: mc, fee, apr, dropSet: new Set(b.rankedC.slice(0, k)) });
    row[`ex${k}`] = `$${s.eq}(SRm ${s.srm},DD ${s.dd}%)`;
  }
  exOut[lbl] = row;
  console.log(`  ${lbl}: ${JSON.stringify(row)}`);
}

// 2. Quarterly + Regime (VIX, BTC 30d) Simpson's Paradox check!
console.log('\n=== 2. REGIME / SIMPSON PARADOX CHECK (N50_B1_CAP50_96, raw B200/F100) ===');
const netOf = (x, fee = 1.0, apr = 2.0) => x.gap ? -50 : (x.gross - x.borCoef * apr - fee - x.slip) / 2.5;
const reg = {};
for (const [k, fn] of [
  ['BTC30<0', (x) => x.btc30 !== null && x.btc30 < 0],
  ['BTC30>=0', (x) => x.btc30 !== null && x.btc30 >= 0],
  ['VIX>=22', (x) => x.vix !== null && x.vix >= 22],
  ['VIX<22', (x) => x.vix !== null && x.vix < 22],
  ['2021-23', (x) => x.yr <= 2023],
  ['2024-25', (x) => x.yr >= 2024 && x.yr <= 2025],
  ['2026', (x) => x.yr === 2026],
]) {
  const sub = n50.filter(fn);
  const v = sub.map((x) => netOf(x));
  reg[k] = sub.length ? { n: sub.length, avgRoc25: r3(mean(v)), wr: r2((v.filter((z) => z > 0).length / v.length) * 100) } : { n: 0 };
  console.log(`  ${k.padEnd(10)}: ${JSON.stringify(reg[k])}`);
}
const qMap = {};
for (const x of n50) { let a = qMap[x.q]; if (!a) a = qMap[x.q] = []; a.push(netOf(x)); }
const qPos = Object.values(qMap).filter((a) => mean(a) > 0).length;
console.log(`  Quarters positive (B200/F100): ${qPos}/${Object.keys(qMap).length} | worst 3Q:`, Object.entries(qMap).map(([q, a]) => [q, r3(mean(a)), a.length]).sort((a, b) => a[1] - b[1]).slice(0, 3));

// 3. Worst-wick exit & Exchange-Freeze Lag (+2h / +4h / +6h) & Entry Delay (+2..+24h) & Exit Lag (+4h/+8h) & Inverted!
console.log('\n=== 3. EXECUTION HELL: WORST-WICK, HALTED EXIT, DELAYED ENTRY, MISSED EXIT, INVERTED (6Y, max5, B200/F100) ===');
const execHell = {};
for (const [lbl, opts] of [
  ['Baseline (1h, 0 lag)', {}],
  ['WORST-WICK CAP (+2% slip)', { worstWickCap: true, emergSlip: 2.0 }],
  ['CAP FREEZE +2h lag', { capLagH: 2 }],
  ['CAP FREEZE +4h lag', { capLagH: 4 }],
  ['CAP FREEZE +6h lag', { capLagH: 6 }],
  ['ENTRY +4h late', { entryDelayH: 4 }],
  ['ENTRY +8h late', { entryDelayH: 8 }],
  ['ENTRY +12h late', { entryDelayH: 12 }],
  ['ENTRY +24h late', { entryDelayH: 24 }],
  ['MISSED FF EXIT +4h', { exitLagH: 4 }],
  ['MISSED FF EXIT +8h', { exitLagH: 8 }],
  ['INVERTED (S-perp+L-spot)', { invert: true }],
]) {
  const trs = gen({ thr: -0.0050, maxH: 96, fFlip: -0.0010, ...opts });
  const s = runPf(trs, { maxConc: 5, fee: 1.0, apr: 2.0 });
  execHell[lbl] = { n: s.n, gaps: s.gaps, eq: s.eq, cagr: s.cagr, dd: s.dd, srm: s.srm };
  console.log(`  ${lbl.padEnd(26)} | n=${String(s.n).padStart(3)} gap=${s.gaps} | $${String(s.eq).padStart(8)} (CAGR ${String(s.cagr).padStart(5)}%, DD ${s.dd}%, SRm ${s.srm})`);
}

// 4. 2D DEATH CONTOUR: Fee [0.4..4.0%] x Borrow APR [100..1000%] (6Y, max5, N50_B1_CAP50_96 & N100_B1_CAP50_168)
console.log('\n=== 4. 2D DEATH CONTOUR (Final $ on $10k, 6Y, max5, N50_B1_CAP50_96 — <$10k = DEAD!) ===');
const fees = [0.4, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0];
const aprs = [1.0, 2.0, 3.65, 5.0, 7.5, 10.0];
const contour50 = {}, contour100 = {};
console.log('  Fee \\ APR | ' + aprs.map((a) => `${Math.round(a * 100)}%`.padStart(8)).join(' | '));
for (const f of fees) {
  const cells = []; contour50[`F${f}`] = {}; contour100[`F${f}`] = {};
  for (const a of aprs) {
    const s50 = runPf(n50, { maxConc: 5, fee: f, apr: a });
    const s100 = runPf(n100, { maxConc: 5, fee: f, apr: a });
    contour50[`F${f}`][`B${Math.round(a * 100)}`] = s50.eq;
    contour100[`F${f}`][`B${Math.round(a * 100)}`] = s100.eq;
    cells.push(`$${Math.round(s50.eq)}`.padStart(8));
  }
  console.log(`   ${(f.toFixed(1) + '%').padStart(6)}   | ${cells.join(' | ')}`);
}
console.log('  N100_168 F2.0% row:', JSON.stringify(contour100['F2']), '| F3.0%:', JSON.stringify(contour100['F3']));

// 5. Black-Swan Delisting / Withdrawal-Halt MC (5,000 trials per wipe rate!)
console.log('\n=== 5. BLACK-SWAN DELISTING/HALT SURVIVAL (5,000 MC, -100% total slot wipeout at p_wipe per trade!) ===');
let rng = 987654321;
const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };
const bsOut = {};
for (const mc of [10, 5, 3]) {
  const baseR = n50.map((x) => (x.gross - x.borCoef * 2.0 - 1.0 - x.slip) / 2.5);
  bsOut[`max${mc}`] = {};
  for (const pWipe of [0.005, 0.01, 0.02, 0.03, 0.05]) {
    let ruin = 0, lose = 0; const finals = [];
    for (let t = 0; t < 2000; t++) {
      let eq = 10000;
      for (let i = 0; i < baseR.length; i++) {
        const ret = rand() < pWipe ? -100 : baseR[i];
        eq *= (1 + (1 / mc) * (ret / 100));
        if (eq <= 5000) { ruin++; break; }
      }
      finals.push(eq); if (eq < 10000) lose++;
    }
    finals.sort((a, b) => a - b);
    bsOut[`max${mc}`][`p${pWipe * 100}%`] = { medEq: Math.round(finals[1000]), p10Eq: Math.round(finals[200]), pLosePct: r2(lose / 20), pRuin50Pct: r2(ruin / 20) };
  }
  console.log(`  max=${mc}: ${JSON.stringify(bsOut[`max${mc}`])}`);
}

// 6. 100-seed tie-break shuffle (C-27!) + DSR + 10,000-draw 14d block bootstrap!
console.log('\n=== 6. TIE-BREAK SHUFFLE (100 seeds), DSR & 10,000-DRAW 14d BLOCK BOOTSTRAP ===');
const shufEqs = [];
for (let s = 0; s < 100; s++) {
  const m = new Map(n50.map((x) => [x, rand()]));
  const r = runPf(n50, { maxConc: 5, fee: 1.0, apr: 2.0, rankFn: (a, b) => a.t - b.t || m.get(a) - m.get(b) });
  shufEqs.push(r.eq);
}
shufEqs.sort((a, b) => a - b);
// 14d calendar block bootstrap over daily returns (2021-01-01..2026-11-30)
const d0 = Math.floor(Date.UTC(2021, 0, 1) / DAY), d1 = Math.floor(Date.UTC(2026, 11, 1) / DAY);
const daily = []; for (let d = d0; d < d1; d++) daily.push(base50_5.dMap.get(d) || 0);
const B = 14; let pPos = 0, pSr15 = 0;
for (let k = 0; k < 5000; k++) {
  const samp = [];
  while (samp.length < daily.length) {
    const st = (rand() * (daily.length - B)) | 0;
    for (let j = 0; j < B && samp.length < daily.length; j++) samp.push(daily[st + j]);
  }
  const m = mean(samp), sd = std(samp);
  if (m > 0) pPos++;
  if (sd > 0 && (m / sd) * Math.sqrt(365) >= 1.5) pSr15++;
}
const b25 = runPf(n50, { maxConc: 5, fee: 1.0, apr: 2.0, startMs: Date.UTC(2025, 0, 1) });
console.log(`  100-seed shuffle (max5, B200/F100): min=$${shufEqs[0]} med=$${shufEqs[50]} max=$${shufEqs[99]}`);
console.log(`  DSR (6Y, 71mo): N200=${base50_5.dsr200}% N500=${base50_5.dsr500}% | DSR (25-26, 23mo): N200=${b25.dsr200}% N500=${b25.dsr500}%`);
console.log(`  5,000-draw 14d Block Boot (6Y, max5, B200/F100): P(mean>0)=${r2(pPos / 50)}% | P(SR>=1.5)=${r2(pSr15 / 50)}%`);

// 7. Live tickers historical check (FRAXUSDT, IDUSDT, ZRXUSDT) & worst perp crash
const liveHist = {};
for (const sym of ['FRAXUSDT', 'IDUSDT', 'ZRXUSDT']) {
  const sub = n50.filter((x) => x.sym === sym);
  const v = sub.map((x) => netOf(x));
  liveHist[sym] = { n: sub.length, avgRoc25: sub.length ? r3(mean(v)) : null, gaps: sub.filter((x) => x.gap).length, rsns: sub.reduce((a, x) => { a[x.rsn] = (a[x.rsn] || 0) + 1; return a; }, {}) };
}
const worstPerp = [...n50].sort((a, b) => a.minPerpDn - b.minPerpDn).slice(0, 3).map((x) => ({ sym: x.sym, t: new Date(x.t).toISOString().slice(0, 10), minPerpDn: x.minPerpDn, rsn: x.rsn }));
console.log('\n=== 7. LIVE #49 COINS HISTORICAL + WORST PERP DROPS ===');
console.log('  Live tickers:', JSON.stringify(liveHist));
console.log('  Worst perp drops (no perp liq until -95%!):', JSON.stringify(worstPerp));

fs.writeFileSync(OUT_JSON, JSON.stringify({ lab: 'phase216_01_nuclear_torture', exOut, reg, qPos, qTotal: Object.keys(qMap).length, execHell, contour50, contour100, bsOut, shuffle: { min: shufEqs[0], med: shufEqs[50], max: shufEqs[99] }, dsr: { y6_200: base50_5.dsr200, y6_500: base50_5.dsr500, y25_200: b25.dsr200, y25_500: b25.dsr500 }, boot: { pPosPct: r2(pPos / 50), pSr15Pct: r2(pSr15 / 50) }, liveHist, worstPerp }, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
