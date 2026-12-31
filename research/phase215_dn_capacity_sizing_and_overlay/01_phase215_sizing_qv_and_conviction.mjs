/**
 * phase215_01_sizing_qv_and_conviction.mjs — Slot-Sizing Frontier, Liquidity Filters, Conviction Scaling & Delisted Sample Check!
 *
 * Strictly isolated offline research on Phase 214's permanent 6Y real spot+perp 1h cache:
 *   1. Slot-sizing / concentration frontier on 2.5x Classic (0 gaps!):
 *      max 10 x 10%, max 6 x 16.7%, max 5 x 20%, max 4 x 25%, max 3 x 33.3% across 6Y & 2025-26!
 *   2. Spot liquidity filters (spotQv24 >= $0 / $2M / $5M / $10M / $20M) — reduces C-48 spread risk?
 *   3. Conviction scaling: 1.5x/2x weight when basis0 <= -2.0% or r8h <= -100bp (capped inside maxSlot equity!).
 *   4. Funding-flip exit sensitivity (FF > -5bp, -10bp, -20bp, -30bp, +0bp) & maxHold (72/96/168/240h).
 *   5. Read-only sample check of excluded delisted/perp-only NEG50 coins (`BLZ`, `XEM`, `STMX`, `UXLINK`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const C = path.join(os.homedir(), 'token_scanner_cache');
const FUND_DIR = path.join(C, 'mega_7y/funding'), P1D_DIR = path.join(C, 'mega_7y/1d');
const CACHE = path.resolve('research/phase214_dn_destroy_and_rebuild/event_cache');
const OUT_DIR = path.resolve('research/phase215_dn_capacity_sizing_and_overlay');
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_JSON = path.join(OUT_DIR, 'r21_sizing_qv_conviction.json');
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

// Build reusable full trade list for N50_B1_CAP50 (configurable fFlip, maxH, minSpotQv24)
function buildTrades({ thr = -0.0050, maxBasis0 = -0.010, fFlip = -0.0010, maxH = 96, minSpotQv24 = 0, spotCap = 0.50, basisSl = -0.15, gapLiq = 1.273 }) {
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
      const eh = Math.floor(ft / HOUR) * HOUR + HOUR;
      if (eh - cd < 24 * HOUR) continue;
      const pb0 = data.perp.get(eh), sb0 = data.spot.get(eh); if (!pb0 || !sb0) continue;
      const pe0 = pb0[1], se0 = sb0[1], b0 = (pe0 - se0) / se0;
      if (Math.abs(b0) > 0.20 || b0 > maxBasis0) continue;
      let sQv = 0; for (let k = 1; k <= 24; k++) sQv += (data.spot.get(eh - k * HOUR)?.[5] || 0);
      if (sQv < minSpotQv24) continue;
      let xt = eh + maxH * HOUR, rsn = 'TIME'; const evs = [];
      for (let j = fi + 1; j < fArr.length && fArr[j][0] < xt; j++) {
        const [fjt, fr] = fArr[j]; if (fjt > eh) evs.push([fjt, fr]);
        const nfj = norm8h(fArr, j);
        if (nfj && fjt > eh && nfj.rate8h > fFlip) { xt = Math.floor(fjt / HOUR) * HOUR + HOUR; rsn = 'FF'; break; }
      }
      let gap = false;
      for (let t = eh; t < xt; t += HOUR) {
        const pb = data.perp.get(t), sb = data.spot.get(t); if (!pb || !sb) continue;
        const adv = (sb[2] - se0) / se0, cb = ((pb[4] - pe0) - (sb[4] - se0)) / (pe0 + se0);
        if (adv >= gapLiq) { gap = true; xt = t + HOUR; rsn = 'GAP'; break; }
        if (adv >= spotCap) { xt = t + HOUR; rsn = 'CAP'; break; }
        if (cb <= basisSl) { xt = t + HOUR; rsn = 'BSL'; break; }
      }
      const pb1 = data.perp.get(xt), sb1 = data.spot.get(xt); if (!pb1 || !sb1) continue;
      cd = eh;
      const pe1 = pb1[1], se1 = sb1[1];
      const bEq = (((pe1 - pe0) - (se1 - se0)) / (pe0 + se0)) * 100;
      const fEq = evs.reduce((s, [fjt, fr]) => fjt < xt ? s - ((data.perp.get(Math.floor(fjt / HOUR) * HOUR)?.[4] ?? pe0) / (pe0 + se0)) * fr * 100 : s, 0);
      const hd = (xt - eh) / DAY;
      const borCoef = (se0 / (pe0 + se0)) * (hd / 365) * 100;
      const slip = (rsn === 'CAP' || rsn === 'BSL') ? 1.5 : 0;
      out.push({ sym, t: eh, exitH: xt, rsn, gap, b0, r8h: nf.rate8h, sQv, holdD: hd, bEq, fEq, gross: bEq + fEq, borCoef, slip });
    }
  }
  return out;
}

function sim(trades, { maxConc = 10, fee = 1.0, apr = 2.0, mult = 2.5, startMs = Date.UTC(2021, 0, 1), convFn = null, rankFn = (a, b) => a.t - b.t || b.sQv - a.sQv || a.sym.localeCompare(b.sym) }) {
  const ord = trades.filter((x) => x.t >= startMs).sort(rankFn);
  let eq = 10000, peak = 10000, dd = 0, took = 0, gaps = 0, busy = 0; const open = [], mMap = new Map();
  let usedFrac = 0;
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitH - b.exitH);
    while (open.length && open[0].exitH <= lim) {
      const c = open.shift(); usedFrac -= c.wf;
      if (c.gap) gaps++;
      const raw = c.gross - c.borCoef * apr - fee - c.slip;
      const eqRet = c.gap ? -50 : raw / mult;
      eq += eq * c.wf * (eqRet / 100);
      mMap.set(new Date(c.exitH).toISOString().slice(0, 7), (mMap.get(new Date(c.exitH).toISOString().slice(0, 7)) || 0) + eqRet * c.wf);
      if (eq > peak) peak = eq; dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) {
    closeTo(tr.t);
    if (open.length >= maxConc || open.some((p) => p.sym === tr.sym)) continue;
    const baseWf = 1 / maxConc;
    const wf = convFn ? Math.min(1 - usedFrac, baseWf * convFn(tr)) : baseWf;
    if (wf < baseWf * 0.5 || usedFrac + wf > 1.0001) continue;
    open.push({ ...tr, wf }); usedFrac += wf; took++; busy += tr.holdD * 24 * wf;
  }
  closeTo(Infinity);
  const startY = new Date(startMs).getUTCFullYear();
  const yrs = (Date.UTC(2026, 11, 1) - startMs) / (365.25 * DAY);
  const mArr = []; for (let y = startY; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 11) break; mArr.push(mMap.get(`${y}-${String(m).padStart(2, '0')}`) || 0); }
  const srm = std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
  return { n: took, gaps, eq: r2(eq), cagr: r2((Math.pow(eq / 10000, 1 / yrs) - 1) * 100), dd: r2(dd), srm, util: r2((busy / (yrs * 365.25 * 24)) * 100), posM: `${mArr.filter((z) => z > 0).length}/${mArr.length}` };
}

const base = buildTrades({});
console.log(`=== 1. SLOT-SIZING FRONTIER (N50_B1_CAP50_96, 2.5x Classic, B200/F100, 0 GAPS!) ===`);
const szOut = {};
for (const mc of [10, 6, 5, 4, 3]) {
  const s6 = sim(base, { maxConc: mc, fee: 1.0, apr: 2.0 });
  const s6c = sim(base, { maxConc: mc, fee: 0.4, apr: 1.0 });
  const s25 = sim(base, { maxConc: mc, fee: 1.0, apr: 2.0, startMs: Date.UTC(2025, 0, 1) });
  szOut[`max${mc}`] = { y6_B200_F100: s6, y6_B100_F40: s6c, y25_26_B200_F100: s25 };
  console.log(`  max=${mc} (${r2(100 / mc)}%) | 6Y(B100/F40)=$${s6c.eq}(CAGR ${s6c.cagr}%,DD ${s6c.dd}%,SRm ${s6c.srm}) | 6Y(B200/F100)=$${s6.eq}(CAGR ${s6.cagr}%,DD ${s6.dd}%,SRm ${s6.srm},util ${s6.util}%) | 25-26(B200/F100)=$${s25.eq}(CAGR ${s25.cagr}%,DD ${s25.dd}%,SRm ${s25.srm})`);
}

console.log(`\n=== 2. SPOT LIQUIDITY FILTER (spotQv24, 6Y, 2.5x, max 5x20%, B200/F100) ===`);
const qvOut = {};
for (const qv of [0, 2e6, 5e6, 10e6, 20e6]) {
  const ts = qv === 0 ? base : buildTrades({ minSpotQv24: qv });
  const s = sim(ts, { maxConc: 5, fee: 1.0, apr: 2.0 });
  qvOut[`spQv_${qv / 1e6}M`] = s;
  console.log(`  spQv24 >= $${String(qv / 1e6).padStart(2)}M | n=${String(s.n).padStart(3)} gap=${s.gaps} | $${s.eq} (CAGR ${s.cagr}%, DD ${s.dd}%, SRm ${s.srm}, ${s.posM}, util ${s.util}%)`);
}

console.log(`\n=== 3. CONVICTION SCALING (6Y, 2.5x, max 10 base, B200/F100) ===`);
const convOut = {};
for (const [name, fn] of [
  ['Equal 1x (10%)', null],
  ['2x if b0<=-2% (cap 100%)', (x) => x.b0 <= -0.02 ? 2.0 : 1.0],
  ['2x if r8h<=-100bp', (x) => x.r8h <= -0.010 ? 2.0 : 1.0],
  ['2x if b0<=-2% & r8h<=-100bp', (x) => (x.b0 <= -0.02 && x.r8h <= -0.010) ? 2.0 : 1.0],
  ['Rank by |b0| desc (max 5)', null],
]) {
  const s = name.includes('Rank')
    ? sim(base, { maxConc: 5, fee: 1.0, apr: 2.0, rankFn: (a, b) => a.t - b.t || a.b0 - b.b0 })
    : sim(base, { maxConc: 10, fee: 1.0, apr: 2.0, convFn: fn });
  convOut[name] = s;
  console.log(`  ${name.padEnd(28)} | n=${s.n} gap=${s.gaps} | $${s.eq} (CAGR ${s.cagr}%, DD ${s.dd}%, SRm ${s.srm}, util ${s.util}%)`);
}

console.log(`\n=== 4. EXIT PLATEAU (fFlip & maxH, 6Y, 2.5x, max 5x20%, B200/F100) ===`);
const exOut = {};
for (const [ff, mh] of [[-0.0020, 96], [-0.0010, 72], [-0.0010, 96], [-0.0010, 168], [-0.0010, 240], [-0.0005, 168], [0.0000, 168]]) {
  const ts = buildTrades({ fFlip: ff, maxH: mh });
  const s = sim(ts, { maxConc: 5, fee: 1.0, apr: 2.0 });
  const k = `ff${Math.round(ff * 10000)}_${mh}h`;
  exOut[k] = s;
  console.log(`  ${k.padEnd(14)} | n=${String(s.n).padStart(3)} gap=${s.gaps} | $${s.eq} (CAGR ${s.cagr}%, DD ${s.dd}%, SRm ${s.srm}, ${s.posM})`);
}

// 5. Quick read-only check on delisted coins (BLZUSDT, XEMUSDT, STMXUSDT, UXLINKUSDT) spot availability on Binance vision
const delistCheck = {};
for (const s of ['BLZUSDT', 'XEMUSDT', 'STMXUSDT', 'UXLINKUSDT']) {
  try {
    const r = await fetch(`https://data-api.binance.vision/api/v3/exchangeInfo?symbol=${s}`, { signal: AbortSignal.timeout(6000) });
    const j = r.ok ? await r.json() : null;
    const symInfo = j?.symbols?.[0];
    delistCheck[s] = symInfo ? { status: symInfo.status, isMargin: symInfo.isMarginTradingAllowed } : `HTTP_${r.status}`;
  } catch (e) { delistCheck[s] = e.message; }
}
console.log('\n=== 5. EXCLUDED DELISTED COINS STATUS ===\n ', JSON.stringify(delistCheck));

fs.writeFileSync(OUT_JSON, JSON.stringify({ lab: 'phase215_01_sizing_qv_conviction', szOut, qvOut, convOut, exOut, delistCheck }, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
