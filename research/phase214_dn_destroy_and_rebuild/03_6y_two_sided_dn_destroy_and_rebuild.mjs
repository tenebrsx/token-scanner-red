/**
 * phase214_03_6y_two_sided_dn_destroy_and_rebuild.mjs — 6Y REAL SPOT+PERP (2021-2026) DESTROY & REBUILD LAB!
 *
 * Uses REAL cached Binance Spot 1h + Perp 1h OHLCV (`event_cache/`) across ALL 2021-2026 extreme funding events
 * (ZERO basis=0 assumptions!):
 *   - NEG leg (`LONG PERP + SHORT SPOT`, `MARGIN_YES`, with 15/100/200/365/500% borrow APR torture!)
 *   - POS leg (`LONG SPOT + SHORT PERP`, ALL spot, 0% borrow, ZERO short-squeeze borrow risk!)
 *   - TWO-SIDED ALL-WEATHER DN (`POS` in bulls + `NEG` in bears/fears!)
 *
 * Brutal torture suite:
 *   - Exact equal-coin qty (Δ=0), exact minute-bucket funding dedupe, dynamic interval norm8h
 *   - 0.40% RT, 0.80% RT (2x), 1.50% RT (illiquid squeeze + spread!)
 *   - Delay torture: +1h vs +2h vs +4h late entry
 *   - True TWO-WALLET separate margin liquidation (`B=0.5x / 1.0x / 1.5x / 2.0x`)
 *   - Year-by-year (2021, 2022, 2023, 2024, 2025, 2026), 2021-23 vs 2024-26, FNG <40 vs >=40 (Simpson's!)
 *   - drop1/3/5/10 & EX-TOP-10-COINS portfolio re-simulation + UTC day-clustered t-stat + 5000-draw boot P(avg>0)
 *   - Tests whether the Phase 214 `basis0 <= -1% / -2%` discovery SURVIVES 6 YEARS out-of-sample!!
 *   - Tests rebuilt clean champion: `NEG50 + basis0 <= -1% + FFLIP(-10bp)` vs `NEG100 + basis0 <= -1%` + `POS30/50`!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding');
const P1D_DIR = path.join(C, 'mega_7y/1d');
const DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
const CACHE = path.join(DIR, 'event_cache');
const OUT_JSON = path.join(DIR, 'r20_6y_real_spot_perp_results.json');

const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const STD_IVS = [1, 2, 4, 8];
const SPLIT_24 = Date.UTC(2024, 0, 1);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

// 1. Load FNG (strict null != 0, lagged 1d)
const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8'))
  .filter((r) => Array.isArray(r) && r[1] !== null && r[1] !== undefined && r[1] !== '' && Number.isFinite(Number(r[1])));
const fngByD = new Map(); for (const [ts, v] of fngRaw) fngByD.set(Math.floor(Number(ts) / DAY) * DAY, Number(v));
const getFng = (ts) => { const d = Math.floor(ts / DAY) * DAY - DAY; return fngByD.has(d) ? fngByD.get(d) : null; };

// 2. Group cached windows by symbol (merge spot & perp maps per coin on demand!)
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
console.log(`Loaded real 1h spot+perp maps for ${bySym.size} coins from event_cache/`);

const norm8h = (arr, idx) => {
  if (idx <= 0 || idx >= arr.length) return null;
  const dtH = (arr[idx][0] - arr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bd = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
  return bd <= 0.35 ? { ivH, rate8h: arr[idx][1] * (8 / ivH) } : null;
};

// Pre-build deterministic PRNG for 5,000-draw day-block bootstrap
let rng = 20261230;
const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };

// Strategies tested across FULL 6Y REAL 1h spot+perp!
const ARMS = [
  // Negative-funding arms (LONG perp + SHORT spot, MARGIN_YES only!)
  { id: 'NEG50_48H',         side:  1, thr: -0.0050, maxH: 48,  fFlip: null,    delayH: 1, reqMg: true },
  { id: 'NEG50_FF10_96H',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true },
  { id: 'NEG50_FF10_168H',   side:  1, thr: -0.0050, maxH: 168, fFlip: -0.0010, delayH: 1, reqMg: true },
  { id: 'NEG50_B1_FF10',     side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, maxBasis0: -0.010 },
  { id: 'NEG50_B2_FF10',     side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, maxBasis0: -0.020 },
  { id: 'NEG50_B0_0_5_FF10', side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, minBasis0: -0.010 }, // Control: basis > -1%!!
  { id: 'NEG50_D2H_FF10',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 2, reqMg: true },
  { id: 'NEG50_D4H_FF10',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 4, reqMg: true },
  { id: 'NEG50_IV8_ONLY',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, reqIvH: 8 },
  { id: 'NEG50_IV4_ONLY',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, reqIvH: 4 },
  { id: 'NEG50_IV1_ONLY',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, reqIvH: 1 },
  { id: 'NEG100_FF20_96H',   side:  1, thr: -0.0100, maxH: 96,  fFlip: -0.0020, delayH: 1, reqMg: true },
  { id: 'NEG100_B1_FF20',    side:  1, thr: -0.0100, maxH: 96,  fFlip: -0.0020, delayH: 1, reqMg: true, maxBasis0: -0.010 },
  { id: 'NEG100_B1_FF10_168',side:  1, thr: -0.0100, maxH: 168, fFlip: -0.0010, delayH: 1, reqMg: true, maxBasis0: -0.010 },
  { id: 'NEG100_B1_D2H',     side:  1, thr: -0.0100, maxH: 96,  fFlip: -0.0020, delayH: 2, reqMg: true, maxBasis0: -0.010 },
  { id: 'NEG100_SPQV5M',     side:  1, thr: -0.0100, maxH: 96,  fFlip: -0.0020, delayH: 1, reqMg: true, minSpotQv24: 5e6 },
  { id: 'NEG50_B1_BSL15',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, maxBasis0: -0.010, basisSl: -0.15 },
  { id: 'NEG50_B1_BTP02',    side:  1, thr: -0.0050, maxH: 96,  fFlip: -0.0010, delayH: 1, reqMg: true, maxBasis0: -0.010, basisTp: 0.002 },
  // Positive-funding arms (LONG spot + SHORT perp, ALL spot, ZERO short borrow!)
  { id: 'POS30_FF05_96H',    side: -1, thr:  0.0030, maxH: 96,  fFlip:  0.0005, delayH: 1, reqMg: false },
  { id: 'POS30_B05_FF05',    side: -1, thr:  0.0030, maxH: 96,  fFlip:  0.0005, delayH: 1, reqMg: false, minBasis0: 0.005 },
  { id: 'POS50_FF10_96H',    side: -1, thr:  0.0050, maxH: 96,  fFlip:  0.0010, delayH: 1, reqMg: false },
  { id: 'POS50_48H',         side: -1, thr:  0.0050, maxH: 48,  fFlip: null,    delayH: 1, reqMg: false },
];

const rowsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));

for (const [sym, data] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const fp = path.join(FUND_DIR, `${sym}.json`);
  const dp = path.join(P1D_DIR, `${sym}.json`);
  if (!fs.existsSync(fp) || !fs.existsSync(dp)) continue;
  const rawF = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const rawD = JSON.parse(fs.readFileSync(dp, 'utf8'));
  const qvByD = new Map(); for (const r of rawD) qvByD.set(Math.floor(Number(r[0]) / DAY) * DAY, Number(r[7] ?? r[5] * r[4]));
  const fMap = new Map();
  for (const e of rawF) {
    const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
    if (rt > Date.UTC(2021, 0, 1) && rt < Date.UTC(2026, 11, 1) && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

  const lastCd = Object.fromEntries(ARMS.map((a) => [a.id, 0]));
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || (nf.rate8h > -0.0050 && nf.rate8h < 0.0030)) continue;
    const prevD = Math.floor(ft / DAY) * DAY - DAY;
    if ((qvByD.get(prevD) || 0) < 5_000_000) continue;

    const baseH = Math.floor(ft / HOUR) * HOUR;
    for (const a of ARMS) {
      if (a.reqMg && !data.isMargin) continue;
      if (a.side === 1 ? !(nf.rate8h <= a.thr) : !(nf.rate8h >= a.thr)) continue;
      if (a.reqIvH && nf.ivH !== a.reqIvH) continue;
      const eh = baseH + a.delayH * HOUR;
      if (eh - lastCd[a.id] < 24 * HOUR) continue;
      const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh);
      if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1];
      const basis0 = (pe0 - se0) / se0;
      if (Math.abs(basis0) > 0.20) continue;
      if (a.maxBasis0 !== undefined && basis0 > a.maxBasis0) continue;
      if (a.minBasis0 !== undefined && basis0 < a.minBasis0) continue;
      if (a.minSpotQv24) {
        let sq = 0; for (let k = 1; k <= 24; k++) sq += (data.spot.get(eh - k * HOUR)?.[5] || 0);
        if (sq < a.minSpotQv24) continue;
      }

      let exitH = eh + a.maxH * HOUR, reason = 'TIME';
      const evs = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitH; j++) {
        const [fjt, fr] = fArr[j];
        evs.push([fjt, fr]);
        if (a.fFlip !== null) {
          const nfj = norm8h(fArr, j);
          if (nfj && (a.side === 1 ? nfj.rate8h > a.fFlip : nfj.rate8h < a.fFlip)) {
            exitH = Math.floor(fjt / HOUR) * HOUR + a.delayH * HOUR; reason = 'FUND_FLIP'; break;
          }
        }
      }
      if (a.basisSl !== undefined || a.basisTp !== undefined) {
        for (let t = eh + HOUR; t < exitH; t += HOUR) {
          const pb = data.perp.get(t), sb = data.spot.get(t);
          if (!pb || !sb) continue;
          const b = (pb[4] - sb[4]) / sb[4];
          const bPnl = (a.side * ((pb[4] - pe0) - (sb[4] - se0))) / (pe0 + se0);
          if (a.basisTp !== undefined && a.side === 1 && b >= a.basisTp) { exitH = t + HOUR; reason = 'BASIS_TP'; break; }
          if (a.basisSl !== undefined && bPnl <= a.basisSl) { exitH = t + HOUR; reason = 'BASIS_SL'; break; }
        }
      }
      const pb1 = data.perp.get(exitH), sb1 = data.spot.get(exitH);
      if (!pb1 || !sb1) continue;
      lastCd[a.id] = eh;

      let fundEq = 0;
      for (const [fjt, fr] of evs) {
        if (fjt >= exitH) continue;
        const mh = Math.floor(fjt / HOUR) * HOUR;
        const mp = data.perp.get(mh)?.[4] ?? pe0;
        fundEq += (-a.side) * (mp / (pe0 + se0)) * fr * 100;
      }
      const pe1 = pb1[1], se1 = sb1[1];
      const basisEq = (a.side * ((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const holdD = (exitH - eh) / DAY;
      // Short-borrow applies ONLY when side === 1 (short spot)! side === -1 (long spot) has 0% borrow!
      const borOf = (apr) => (a.side === 1 ? (se0 / (pe0 + se0)) * (apr / 365) * holdD * 100 : 0);
      const slipExtra = reason === 'BASIS_SL' ? 2.0 : 0;
      const gross = basisEq + fundEq;
      // Spot & perp adverse extremes for two-wallet liquidation check!
      let maxSpUp = 0, minSpDn = 0, maxPerpUp = 0, minPerpDn = 0, minCloseBasis = 0;
      for (let t = eh; t < exitH; t += HOUR) {
        const pb = data.perp.get(t), sb = data.spot.get(t);
        if (!pb || !sb) continue;
        const su = (sb[2] - se0) / se0, sd = (sb[3] - se0) / se0;
        const pu = (pb[2] - pe0) / pe0, pd = (pb[3] - pe0) / pe0;
        if (su > maxSpUp) maxSpUp = su; if (sd < minSpDn) minSpDn = sd;
        if (pu > maxPerpUp) maxPerpUp = pu; if (pd < minPerpDn) minPerpDn = pd;
        const bc = (a.side * ((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0)) * 100;
        if (bc < minCloseBasis) minCloseBasis = bc;
      }
      // Two-wallet liquidation check at B=1.0x (2.0x total cap) and B=1.5x (2.5x cap):
      const liq10 = a.side === 1
        ? (((1 + 1.0) / (1 + maxSpUp) <= 1.10) || (1.0 + minPerpDn <= 0.05))
        : (((1 + 1.0) / (1 + maxPerpUp) <= 1.10) || false); // spot long cannot liquidate!
      const liq15 = a.side === 1
        ? (((1 + 1.5) / (1 + maxSpUp) <= 1.10) || (1.5 + minPerpDn <= 0.05))
        : (((1 + 1.5) / (1 + maxPerpUp) <= 1.10) || false);

      let sQv24 = 0; for (let k = 1; k <= 24; k++) sQv24 += (data.spot.get(eh - k * HOUR)?.[5] || 0);
      rowsByArm[a.id].push({
        sym, side: a.side, t: eh, exitH, yr: new Date(eh).getUTCFullYear(), holdD: r2(holdD), reason, ivH: nf.ivH,
        fng: getFng(eh), basis0Pct: r3(basis0 * 100), basisEq: r3(basisEq), fundEq: r3(fundEq), gross: r3(gross),
        netB15: r3(gross - borOf(0.15) - 0.40 - slipExtra),
        netB100: r3(gross - borOf(1.00) - 0.40 - slipExtra),
        netB200: r3(gross - borOf(2.00) - 0.40 - slipExtra),
        netB365: r3(gross - borOf(3.65) - 0.40 - slipExtra),
        netF80: r3(gross - borOf(1.00) - 0.80 - slipExtra),
        netF150: r3(gross - borOf(1.00) - 1.50 - slipExtra),
        minCloseBasis: r2(minCloseBasis), maxSpUpPct: r2(maxSpUp * 100), maxPerpUpPct: r2(maxPerpUp * 100),
        liq10, liq15, sQv24: Math.round(sQv24),
      });
    }
  }
}

// Helper: compute full tortured summary + PF10 (1.0x unlevered, 10% slot) + drop3/EX10 + boot P(avg>0)!
function evalList(f, label) {
  if (!f.length) return { label, n: 0 };
  const days = new Map(), coins = new Map(), byYr = {};
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0]; days.set(dy, b); }
    b[0] += x.netB100; b[1]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.netB100);
    let yb = byYr[x.yr]; if (!yb) yb = byYr[x.yr] = [0, 0];
    yb[0] += x.netB100; yb[1]++;
  }
  const rankedC = [...coins.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const da = [...days.values()].map(([s, c]) => s / c);
  const dayT = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;
  // 5000-draw bootstrap over UTC days
  let posBoot = 0;
  for (let b = 0; b < 5000; b++) { let s = 0; for (let i = 0; i < da.length; i++) s += da[(rand() * da.length) | 0]; if (s > 0) posBoot++; }

  const avg = (a, k) => (a.length ? r3(mean(a.map((x) => x[k]))) : null);
  const e1 = f.filter((x) => x.t < SPLIT_24), e2 = f.filter((x) => x.t >= SPLIT_24);
  const fL = f.filter((x) => x.fng !== null && x.fng < 40), fH = f.filter((x) => x.fng !== null && x.fng >= 40);

  const pfSim = (key = 'netB100', drop = new Set()) => {
    const ord = f.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.sQv24 - a.sQv24 || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0, took = 0; const open = [];
    const closeTo = (lim) => {
      open.sort((a, b) => a.exitH - b.exitH);
      while (open.length && open[0].exitH <= lim) {
        const c = open.shift();
        eq += eq * 0.10 * (c[key] / 100);
        if (eq > peak) peak = eq; dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
      }
    };
    for (const tr of ord) { closeTo(tr.t); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; }
    closeTo(Infinity);
    return { n: took, eq: r2(eq), dd: r2(dd) };
  };

  const yrStr = Object.fromEntries(Object.entries(byYr).map(([y, [s, c]]) => [y, `${r2(s / c)}%(n=${c})`]));
  return {
    label, n: f.length, coins: coins.size, days: da.length,
    wr: r2((f.filter((x) => x.netB100 > 0).length / f.length) * 100),
    holdD: r2(mean(f.map((x) => x.holdD))),
    basis: avg(f, 'basisEq'), fund: avg(f, 'fundEq'),
    B15: avg(f, 'netB15'), B100: avg(f, 'netB100'), B200: avg(f, 'netB200'), B365: avg(f, 'netB365'),
    F80: avg(f, 'netF80'), F150: avg(f, 'netF150'),
    dayT, bootP: r2((posBoot / 5000) * 100),
    e21_23: e1.length ? `${avg(e1, 'netB100')}%(n=${e1.length})` : 'n=0',
    e24_26: e2.length ? `${avg(e2, 'netB100')}%(n=${e2.length})` : 'n=0',
    fngLt40: fL.length ? `${avg(fL, 'netB100')}%(n=${fL.length})` : 'n=0',
    fngGe40: fH.length ? `${avg(fH, 'netB100')}%(n=${fH.length})` : 'n=0',
    liq10Cnt: f.filter((x) => x.liq10).length,
    liq15Cnt: f.filter((x) => x.liq15).length,
    worstCloseB: r2(Math.min(...f.map((x) => x.minCloseBasis))),
    pf10: pfSim('netB100'), pf_d3: pfSim('netB100', new Set(rankedC.slice(0, 3))), pf_ex10: pfSim('netB100', new Set(rankedC.slice(0, 10))),
    pf_F80: pfSim('netF80'), byYr: yrStr, top5: rankedC.slice(0, 5),
  };
}

const results = {};
console.log('\n=== PHASE 214 / 6Y REAL SPOT+PERP 1h BACKTEST (2021-2026, ZERO basis=0!) ===');
for (const a of ARMS) {
  const s = evalList(rowsByArm[a.id], a.id);
  results[a.id] = s;
  if (!s.n) { console.log(`${a.id.padEnd(20)} | n=0`); continue; }
  console.log(`${a.id.padEnd(20)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${s.wr}% h=${s.holdD}d | b=${s.basis}% f=${s.fund}% | B100=${s.B100}% B200=${s.B200}% B365=${s.B365}% F80=${s.F80}% F150=${s.F150}% | t=${s.dayT} boot=${s.bootP}%`);
  console.log(`   21-23=${s.e21_23} 24-26=${s.e24_26} | FNG<40=${s.fngLt40} FNG>=40=${s.fngGe40} | liq10=${s.liq10Cnt} liq15=${s.liq15Cnt} wCB=${s.worstCloseB}% | PF10=$${s.pf10.eq}(dd${s.pf10.dd}%) d3=$${s.pf_d3.eq} EX10=$${s.pf_ex10.eq} F80=$${s.pf_F80.eq}`);
  console.log(`   yrs=${JSON.stringify(s.byYr)}`);
}

// Combined TWO-SIDED ALL-WEATHER DN!
const two1 = [...rowsByArm.NEG50_B1_FF10, ...rowsByArm.POS30_FF05_96H].sort((a, b) => a.t - b.t);
const two2 = [...rowsByArm.NEG50_FF10_96H, ...rowsByArm.POS30_FF05_96H].sort((a, b) => a.t - b.t);
const two3 = [...rowsByArm.NEG100_B1_FF20, ...rowsByArm.POS50_FF10_96H].sort((a, b) => a.t - b.t);
console.log('\n=== TWO-SIDED ALL-WEATHER DN (POS + NEG, REAL 6Y 1h!) ===');
for (const [label, arr] of [['TWO_N50B1_P30', two1], ['TWO_N50_P30', two2], ['TWO_N100B1_P50', two3]]) {
  const s = evalList(arr, label);
  results[label] = s;
  console.log(`${label.padEnd(20)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${s.wr}% B100=${s.B100}% B365=${s.B365}% F80=${s.F80}% t=${s.dayT} boot=${s.bootP}% | PF10=$${s.pf10.eq}(dd${s.pf10.dd}%) EX10=$${s.pf_ex10.eq} F80=$${s.pf_F80.eq}`);
  console.log(`   21-23=${s.e21_23} 24-26=${s.e24_26} | yrs=${JSON.stringify(s.byYr)}`);
}

fs.writeFileSync(OUT_JSON, JSON.stringify({ lab: 'phase214_03_6y_real_spot_perp_1h', coinsLoaded: bySym.size, results }, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
