/**
 * phase214_06_audit_99wr_kill_attempt.mjs — WORLD'S MOST PARANOID KILL ATTEMPT ON NEG50_B1_FF10 (99.46% WR, t=+24.46!)
 *
 * Tests EVERY possible reason 99.46% WR could be a mirage:
 *   1. Strict `fjt > eh` (never credit funding settling at the exact entry hour open!)
 *   2. Exact list of ALL 6 losers & ALL 26 liq10 / 7 liq15 events + spot/perp timestamps!
 *   3. REAL liquidation penalty: charge -100% of leg (-50% of trade eq) or -25% on EVERY liq10 / liq15 event!
 *   4. Missing borrow inventory proxy: drop the TOP 10%, 20%, 30%, 50% best funding trades (assume borrow pool = 0!)
 *   5. Extreme borrow APR torture: 100%, 365%, 500%, 1000%, 2000% APR!
 *   6. Real live-spread + fee torture: 0.40%, 1.00%, 1.50%, 2.00% RT (covers 25-57bp live spot spreads!)
 *   7. True BUFFERED PORTFOLIO CAGR, Sharpe, MaxDD (2.0x / 2.5x / 3.0x total capital required, realistic non-zero idle cash!)
 *   8. Exact pre-trade filter check: can |ret24h| / spotQv24 >= $5M / basis0 in [-4%, -1%] eliminate liq15?
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding');
const P1D_DIR = path.join(C, 'mega_7y/1d');
const DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
const CACHE = path.join(DIR, 'event_cache');
const OUT_JSON = path.join(DIR, 'r20_06_kill_attempt.json');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const STD_IVS = [1, 2, 4, 8];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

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

const trades = [];
for (const [sym, data] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (!data.isMargin) continue;
  const fp = path.join(FUND_DIR, `${sym}.json`), dp = path.join(P1D_DIR, `${sym}.json`);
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

  let lastCd = 0;
  for (let fi = 1; fi < fArr.length - 1; fi++) {
    const [ft] = fArr[fi];
    const nf = norm8h(fArr, fi);
    if (!nf || nf.rate8h > -0.0050) continue;
    const prevD = Math.floor(ft / DAY) * DAY - DAY;
    if ((qvByD.get(prevD) || 0) < 5_000_000) continue;
    const eh = Math.floor(ft / HOUR) * HOUR + HOUR;
    if (eh - lastCd < 24 * HOUR) continue;
    const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh);
    if (!pb0 || !sb0) continue;
    const pe0 = pb0[1], se0 = sb0[1];
    const basis0 = (pe0 - se0) / se0;
    if (Math.abs(basis0) > 0.20 || basis0 > -0.010) continue;

    let exitH = eh + 96 * HOUR, reason = 'TIME';
    const evsStrict = [], evsIncl = [];
    for (let j = fi + 1; j < fArr.length && fArr[j][0] < exitH; j++) {
      const [fjt, fr] = fArr[j];
      evsIncl.push([fjt, fr]);
      if (fjt > eh) evsStrict.push([fjt, fr]); // STRICT: exclude settlement at exact entry hour open!
      const nfj = norm8h(fArr, j);
      if (nfj && nfj.rate8h > -0.0010 && fjt > eh) { exitH = Math.floor(fjt / HOUR) * HOUR + HOUR; reason = 'FUND_FLIP'; break; }
    }
    const pb1 = data.perp.get(exitH), sb1 = data.spot.get(exitH);
    if (!pb1 || !sb1) continue;
    lastCd = eh;

    const pe1 = pb1[1], se1 = sb1[1];
    const basisEq = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
    const calcF = (list) => list.reduce((s, [fjt, fr]) => fjt < exitH ? s - ((data.perp.get(Math.floor(fjt / HOUR) * HOUR)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
    const fStrict = calcF(evsStrict), fIncl = calcF(evsIncl);
    const holdD = (exitH - eh) / DAY;
    const borCoef = (se0 / (pe0 + se0)) * holdD * 100 / 365;
    let maxSpUp = 0, minPerpDn = 0, minCloseB = 0;
    for (let t = eh; t < exitH; t += HOUR) {
      const pb = data.perp.get(t), sb = data.spot.get(t);
      if (!pb || !sb) continue;
      maxSpUp = Math.max(maxSpUp, (sb[2] - se0) / se0);
      minPerpDn = Math.min(minPerpDn, (pb[3] - pe0) / pe0);
      minCloseB = Math.min(minCloseB, (((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0)) * 100);
    }
    const liq10 = ((1 + 1.0) / (1 + maxSpUp) <= 1.10) || (1.0 + minPerpDn <= 0.05);
    const liq15 = ((1 + 1.5) / (1 + maxSpUp) <= 1.10) || (1.5 + minPerpDn <= 0.05);
    const liq20 = ((1 + 2.0) / (1 + maxSpUp) <= 1.10) || (2.0 + minPerpDn <= 0.05);
    let sQv24 = 0; for (let k = 1; k <= 24; k++) sQv24 += (data.spot.get(eh - k * HOUR)?.[5] || 0);
    const sbPrev24 = data.spot.get(eh - 24 * HOUR);
    const sRet24 = sbPrev24 ? ((se0 - sbPrev24[4]) / sbPrev24[4]) * 100 : null;
    const grossStrict = basisEq + fStrict;
    trades.push({
      sym, t: eh, exitH, iso: new Date(eh).toISOString(), yr: new Date(eh).getUTCFullYear(), holdD: r2(holdD), reason,
      ivH: nf.ivH, r8hBps: r2(nf.rate8h * 10000), basis0Pct: r3(basis0 * 100),
      basisEq: r3(basisEq), fStrict: r3(fStrict), fIncl: r3(fIncl), borCoef,
      grossStrict: r3(grossStrict),
      netStrictB100: r3(grossStrict - borCoef * 1.00 - 0.40),
      maxSpUpPct: r2(maxSpUp * 100), minPerpDnPct: r2(minPerpDn * 100), minCloseB: r2(minCloseB),
      liq10, liq15, liq20, sQv24: Math.round(sQv24), sRet24: sRet24 !== null ? r2(sRet24) : null,
      spSpotLiq10: (1 + 1.0) / (1 + maxSpUp) <= 1.10,
      spSpotLiq15: (1 + 1.5) / (1 + maxSpUp) <= 1.10,
    });
  }
}

console.log(`=== 1. STRICT fjt > eh BUG CHECK (n=${trades.length}) ===`);
console.log(`  Incl fjt>=eh fund avg: ${r3(mean(trades.map((x) => x.fIncl)))}% | STRICT fjt>eh fund avg: ${r3(mean(trades.map((x) => x.fStrict)))}%`);
console.log(`  STRICT avg net(B100, F40): ${r3(mean(trades.map((x) => x.netStrictB100)))}% | WR: ${r2((trades.filter((x) => x.netStrictB100 > 0).length / trades.length) * 100)}%`);
const losers = trades.filter((x) => x.netStrictB100 <= 0).sort((a, b) => a.netStrictB100 - b.netStrictB100);
console.log(`  ALL ${losers.length} losers (strict fjt>eh, B100, F40):`);
for (const x of losers.slice(0, 10)) console.log(`    ${x.sym} ${x.iso} (${x.ivH}h, ${x.reason}, ${x.holdD}d) b0=${x.basis0Pct}% b=${x.basisEq}% f=${x.fStrict}% net=${x.netStrictB100}%`);

console.log(`\n=== 2. LIQUIDATION EVENTS ON NEG50_B1_FF10 (liq10=${trades.filter((x) => x.liq10).length}, liq15=${trades.filter((x) => x.liq15).length}, liq20=${trades.filter((x) => x.liq20).length}) ===`);
for (const x of trades.filter((z) => z.liq15)) {
  console.log(`  LIQ15: ${x.sym} ${x.iso} (${x.ivH}h, ${x.holdD}d) spUp=+${x.maxSpUpPct}% pDn=${x.minPerpDnPct}% wCB=${x.minCloseB}% b0=${x.basis0Pct}% sQv=$${r2(x.sQv24 / 1e6)}M sRet24=${x.sRet24}% netNoLiq=${x.netStrictB100}%`);
}
console.log(`  (Total spot-side liq10=${trades.filter((x) => x.spSpotLiq10).length}, perp-side=${trades.filter((x) => x.liq10 && !x.spSpotLiq10).length}; liq20=${trades.filter((x) => x.liq20).map((z) => `${z.sym}(sp+${z.maxSpUpPct}%)`).join(',')})`);

console.log('\n=== 3. BORROW APR & LIVE-SPREAD COST TORTURE (strict fjt>eh) ===');
for (const [apr, fee, lbl] of [[1.0, 0.4, 'B100_F40'], [3.65, 0.4, 'B365_F40'], [5.0, 0.4, 'B500_F40'], [10.0, 0.4, 'B1000_F40'], [20.0, 0.4, 'B2000_F40'], [1.0, 1.0, 'B100_F100'], [1.0, 1.5, 'B100_F150'], [1.0, 2.0, 'B100_F200'], [3.65, 1.5, 'B365_F150']]) {
  const v = trades.map((x) => x.grossStrict - x.borCoef * apr - fee);
  const t = r2(mean(v) / (std(v) / Math.sqrt(v.length)));
  console.log(`  ${lbl.padEnd(11)} | avg=${r3(mean(v))}% | WR=${r2((v.filter((z) => z > 0).length / v.length) * 100)}% | t=${t}`);
}

console.log('\n=== 4. MISSING BORROW INVENTORY TORTURE (Drop TOP X% best funding trades!) ===');
const byFund = [...trades].sort((a, b) => b.fStrict - a.fStrict);
for (const pct of [0, 10, 20, 30, 50]) {
  const cut = Math.floor(byFund.length * (pct / 100));
  const rem = byFund.slice(cut);
  const v = rem.map((x) => x.netStrictB100);
  console.log(`  Drop top ${String(pct).padStart(2)}% (${String(rem.length).padStart(4)} left) | avgB100=${r3(mean(v))}% | WR=${r2((v.filter((z) => z > 0).length / v.length) * 100)}% | t=${r2(mean(v) / (std(v) / Math.sqrt(v.length)))}`);
}

console.log('\n=== 5. REAL BUFFERED TWO-WALLET PORTFOLIO (CHARGING ACTUAL LIQUIDATION WIPEOUTS!) ===');
// Suppose total equity = $10,000, max 10 concurrent trades, each trade gets $1,000 TOTAL capital
//   - At B=1.0x (2.0x cap): $500 active paired leg ($250 perp + $250 spot) + $500 buffer -> retOnEq = ret / 2.0!
//   - At B=1.5x (2.5x cap): $400 active paired leg + $600 buffer -> retOnEq = ret / 2.5!
//   - At B=2.0x (3.0x cap): $333 active paired leg + $667 buffer -> retOnEq = ret / 3.0!
// When liquidated, charge -25% or -50% or -100% of that trade's TOTAL allocated $1,000 equity (nuclear stress)!
const simBuf = (mult, liqFlag, liqLossPct, fee = 0.40, apr = 1.00) => {
  const ord = [...trades].sort((a, b) => a.t - b.t || b.sQv24 - a.sQv24 || a.sym.localeCompare(b.sym));
  let eq = 10000, peak = 10000, dd = 0, took = 0, liqs = 0;
  const open = [], yrEq = {};
  const mMap = new Map();
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitH - b.exitH);
    while (open.length && open[0].exitH <= lim) {
      const c = open.shift();
      const rawRet = c.grossStrict - c.borCoef * apr - fee;
      const eqRet = c[liqFlag] ? -liqLossPct : rawRet / mult;
      if (c[liqFlag]) liqs++;
      const pnl = eq * 0.10 * (eqRet / 100);
      eq += pnl;
      const ym = new Date(c.exitH).toISOString().slice(0, 7);
      mMap.set(ym, (mMap.get(ym) || 0) + eqRet * 0.10);
      const yr = new Date(c.exitH).getUTCFullYear();
      yrEq[yr] = (yrEq[yr] || 0) + pnl;
      if (eq > peak) peak = eq;
      dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) { closeTo(tr.t); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; }
  closeTo(Infinity);
  const yrs = 5.91;
  const cagr = r2((Math.pow(eq / 10000, 1 / yrs) - 1) * 100);
  // Monthly Sharpe across ALL 71 months (2021-01..2026-11, idle months = 0%!)
  const mArr = [];
  for (let y = 2021; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 11) break; const k = `${y}-${String(m).padStart(2, '0')}`; mArr.push(mMap.get(k) || 0); }
  const srm = std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
  return { took, liqs, eq: r2(eq), cagr, dd: r2(dd), srm, posM: mArr.filter((z) => z > 0).length, nM: mArr.length, yrEq: Object.fromEntries(Object.entries(yrEq).map(([k, v]) => [k, r2(v)])) };
};

for (const [label, mult, flag, pen, fee, apr] of [
  ['2.0x cap, liq10=-50%, B100/F40', 2.0, 'liq10', 50, 0.4, 1.0],
  ['2.0x cap, liq10=-100%, B100/F40', 2.0, 'liq10', 100, 0.4, 1.0],
  ['2.5x cap, liq15=-50%, B100/F40', 2.5, 'liq15', 50, 0.4, 1.0],
  ['2.5x cap, liq15=-100%, B100/F40', 2.5, 'liq15', 100, 0.4, 1.0],
  ['3.0x cap, liq20=-50%, B100/F40', 3.0, 'liq20', 50, 0.4, 1.0],
  ['2.5x cap, liq15=-50%, B365/F150', 2.5, 'liq15', 50, 1.5, 3.65],
  ['3.0x cap, liq20=-100%, B365/F150', 3.0, 'liq20', 100, 1.5, 3.65],
  ['3.0x cap, liq20=-50%, B500/F100', 3.0, 'liq20', 50, 1.0, 5.0],
]) {
  const res = simBuf(mult, flag, pen, fee, apr);
  console.log(`  ${label.padEnd(32)} | n=${res.took} liq=${res.liqs} | $${res.eq} (CAGR ${res.cagr}%, DD ${res.dd}%, SRm ${res.srm}, ${res.posM}/${res.nM}mo)`);
}

// 6. Test simple ex-ante filter on liq15 (spotQv24 >= $5M, |basis0| <= 4%, sRet24 <= 40%)
console.log('\n=== 6. SIMPLE EX-ANTE SQUEEZE GUARD CHECK (on NEG50_B1_FF10 strict) ===');
for (const [name, fn] of [
  ['ALL NEG50_B1', () => true],
  ['basis0 in [-4%,-1%]', (x) => x.basis0Pct >= -4 && x.basis0Pct <= -1],
  ['sQv24 >= $5M', (x) => x.sQv24 >= 5e6],
  ['sRet24 <= 30%', (x) => x.sRet24 !== null && x.sRet24 <= 30],
  ['sRet24 <= 30% & sQv24 >= $5M', (x) => x.sRet24 !== null && x.sRet24 <= 30 && x.sQv24 >= 5e6],
  ['basis0 in [-5%,-1%] & sRet24 <= 30%', (x) => x.basis0Pct >= -5 && x.basis0Pct <= -1 && x.sRet24 !== null && x.sRet24 <= 30],
]) {
  const sub = trades.filter(fn);
  console.log(`  ${name.padEnd(35)} | n=${String(sub.length).padStart(4)} avg=${r3(mean(sub.map((x) => x.netStrictB100)))}% WR=${r2((sub.filter((x) => x.netStrictB100 > 0).length / sub.length) * 100)}% liq10=${sub.filter((x) => x.liq10).length} liq15=${sub.filter((x) => x.liq15).length} liq20=${sub.filter((x) => x.liq20).length}`);
}

fs.writeFileSync(OUT_JSON, JSON.stringify({
  lab: 'phase214_06_kill_attempt',
  n: trades.length,
  losersCount: losers.length,
  losers,
  liq15Events: trades.filter((z) => z.liq15),
  liq20Events: trades.filter((z) => z.liq20),
  buffered25_B100_F40_pen50: simBuf(2.5, 'liq15', 50, 0.4, 1.0),
  buffered30_B365_F150_pen100: simBuf(3.0, 'liq20', 100, 1.5, 3.65),
  buffered25_B365_F150_pen50: simBuf(2.5, 'liq15', 50, 1.5, 3.65),
}, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
