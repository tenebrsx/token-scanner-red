/**
 * phase214_05_bn_vs_byb_xvenue_90d.mjs — REAL 90d Cross-Venue Perp-vs-Perp Funding Arb (Binance vs Bybit!)
 *
 * ZERO spot borrow! ZERO borrow pool stockout! Works even on PERP-ONLY coins (`BTW`, `RIVER`, `MYX`, `ICNT`, `SOON`)!
 * First checks live Bybit+Binance fundingInterval truth (never trusts API label blindly — computes actual dtH!).
 * Fetches 60d of REAL funding history + 1h perp klines from BOTH Binance fapi & Bybit v5 for top extreme coins,
 * then backtests LONG cheap-funding perp + SHORT rich-funding perp with:
 *   - exact normalized 8h funding spread entry (`|spread8h| >= 25bp / 50bp / 100bp`)
 *   - REAL Binance vs Bybit 1h mark/trade price basis P&L (NO basis=0!)
 *   - BOTH 0.20% RT maker & 0.44% RT taker fees (4 taker legs x 11bp or 0.40% RT) + 0.80% 2x stress!
 *   - dynamic spread-convergence exit (`spread8h <= 10bp`) vs 48h/96h cap + entry delay +1h!
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT_JSON = path.resolve('research/phase214_dn_destroy_and_rebuild/r20_xvenue_bn_byb_results.json');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const STD_IVS = [1, 2, 4, 8];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jget(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  return r.json();
}

// 1. Pick top 35 currently-extreme-funding symbols listed on BOTH Binance and Bybit!
const [bnPrem, bybTick] = await Promise.all([
  jget('https://fapi.binance.com/fapi/v1/premiumIndex'),
  jget('https://api.bybit.com/v5/market/tickers?category=linear'),
]);
const bybLive = new Map();
for (const x of bybTick?.result?.list || []) {
  if (String(x.symbol).endsWith('USDT')) bybLive.set(x.symbol, { fr: Number(x.fundingRate), ivH: Number(x.fundingIntervalHour || 0) });
}
const candMap = new Map();
for (const x of bnPrem || []) {
  const s = x.symbol;
  if (!s.endsWith('USDT') || !bybLive.has(s)) continue;
  const bnAbs = Math.abs(Number(x.lastFundingRate));
  const byAbs = Math.abs(bybLive.get(s).fr);
  candMap.set(s, Math.max(bnAbs, byAbs));
}
// Also force-include key perp-only & extreme symbols mentioned in 00/04!
for (const s of ['BTWUSDT', 'IDUSDT', 'POWRUSDT', 'ZRXUSDT', 'HYPERUSDT', 'ICNTUSDT', 'DIAUSDT', 'CETUSUSDT', 'MEMEUSDT', 'EDENUSDT', 'SAHARAUSDT', 'BARDUSDT', 'MAGMAUSDT', 'RIVERUSDT', 'PIPPINUSDT', 'MYXUSDT', 'SOONUSDT', 'MUSDT', 'EULUSDT', 'ACEUSDT', 'ARKUSDT', 'CKBUSDT', 'CFGUSDT', 'BLURUSDT']) {
  if (bybLive.has(s) && !candMap.has(s)) candMap.set(s, 1);
}
const syms = [...candMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 32).map(([s]) => s);
console.log(`Testing ${syms.length} Binance+Bybit paired perps (60d real funding + 1h perp prices): ${syms.slice(0, 12).join(',')}...`);

// Check live Bybit interval truth on BTWUSDT & IDUSDT & POWRUSDT first!
async function getBybFund(sym, startMs) {
  const rows = [];
  let end = Date.now();
  for (let page = 0; page < 8; page++) {
    const j = await jget(`https://api.bybit.com/v5/market/funding/history?category=linear&symbol=${sym}&endTime=${end}&limit=200`);
    const list = j?.result?.list || [];
    if (!list.length) break;
    for (const e of list) {
      const t = Number(e.fundingRateTimestamp), r = Number(e.fundingRate);
      if (t >= startMs && Number.isFinite(r)) rows.push([Math.round(t / M1) * M1, r]);
    }
    const oldest = Math.min(...list.map((e) => Number(e.fundingRateTimestamp)));
    if (oldest <= startMs || list.length < 200) break;
    end = oldest - 1;
    await sleep(60);
  }
  const mp = new Map(); for (const [t, r] of rows) mp.set(t, r);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]);
}

async function getBnFund(sym, startMs) {
  const rows = [];
  let st = startMs;
  for (let page = 0; page < 4; page++) {
    const j = await jget(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}&startTime=${st}&limit=1000`);
    if (!Array.isArray(j) || !j.length) break;
    for (const e of j) {
      const t = Number(e.fundingTime), r = Number(e.fundingRate);
      if (Number.isFinite(r)) rows.push([Math.round(t / M1) * M1, r]);
    }
    if (j.length < 1000) break;
    st = Number(j[j.length - 1].fundingTime) + 1;
    await sleep(60);
  }
  const mp = new Map(); for (const [t, r] of rows) mp.set(t, r);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]);
}

async function getBn1h(sym, startMs) {
  const mp = new Map();
  let st = startMs;
  for (let p = 0; p < 2; p++) {
    const j = await jget(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1h&startTime=${st}&limit=1000`);
    if (!Array.isArray(j) || !j.length) break;
    for (const r of j) mp.set(Number(r[0]), [Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[7])]);
    if (j.length < 1000) break;
    st = Number(j[j.length - 1][0]) + HOUR;
  }
  return mp;
}

async function getByb1h(sym, startMs) {
  const mp = new Map();
  let end = Date.now();
  for (let p = 0; p < 2; p++) {
    const j = await jget(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${sym}&interval=60&end=${end}&limit=1000`);
    const list = j?.result?.list || [];
    if (!list.length) break;
    for (const r of list) {
      const t = Number(r[0]);
      if (t >= startMs) mp.set(t, [Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[6])]);
    }
    const oldest = Math.min(...list.map((r) => Number(r[0])));
    if (oldest <= startMs || list.length < 1000) break;
    end = oldest - HOUR;
  }
  return mp;
}

function normAt(arr) {
  const out = new Map();
  for (let i = 1; i < arr.length; i++) {
    const dtH = (arr[i][0] - arr[i - 1][0]) / HOUR;
    if (!(dtH > 0.7 && dtH <= 10.5)) continue;
    let ivH = 8, bd = Infinity;
    for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
    if (bd <= 0.35) out.set(Math.floor(arr[i][0] / HOUR) * HOUR, { ts: arr[i][0], r8h: arr[i][1] * (8 / ivH), fr: arr[i][1], ivH });
  }
  return out;
}

const START_MS = Date.now() - 60 * DAY;
const ARMS = [
  { id: 'XV_25_FF10', thr: 0.0025, maxH: 96, flip: 0.0010, delayH: 1 },
  { id: 'XV_50_FF10', thr: 0.0050, maxH: 96, flip: 0.0010, delayH: 1 },
  { id: 'XV_50_48H',  thr: 0.0050, maxH: 48, flip: null,   delayH: 1 },
  { id: 'XV_100_FF20',thr: 0.0100, maxH: 96, flip: 0.0020, delayH: 1 },
  { id: 'XV_50_FF10_D2H', thr: 0.0050, maxH: 96, flip: 0.0010, delayH: 2 },
  { id: 'XV_50_PX_GUARD', thr: 0.0050, maxH: 96, flip: 0.0010, delayH: 1, maxPxAdv: 0.01 }, // require entry price diff favorable/flat (<=1% adverse!)
];
const rowsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const ivVerify = {};

for (const sym of syms) {
  const [bnF, byF, bnK, byK] = await Promise.all([
    getBnFund(sym, START_MS), getBybFund(sym, START_MS), getBn1h(sym, START_MS), getByb1h(sym, START_MS),
  ]);
  await sleep(120);
  if (bnF.length < 15 || byF.length < 15 || bnK.size < 200 || byK.size < 200) continue;
  const bnN = normAt(bnF), byN = normAt(byF);
  // Log actual funding intervals & latest rates for verification
  const lastBn = bnF.length >= 2 ? (bnF[bnF.length - 1][0] - bnF[bnF.length - 2][0]) / HOUR : null;
  const lastBy = byF.length >= 2 ? (byF[byF.length - 1][0] - byF[byF.length - 2][0]) / HOUR : null;
  if (['BTWUSDT', 'IDUSDT', 'POWRUSDT', 'MAGMAUSDT', 'RIVERUSDT', 'PIPPINUSDT'].includes(sym)) {
    ivVerify[sym] = { bnDtH: r2(lastBn), bnLastFrBps: r2(bnF[bnF.length - 1][1] * 10000), byDtH: r2(lastBy), byLastFrBps: r2(byF[byF.length - 1][1] * 10000), byApiIvH: bybLive.get(sym)?.ivH };
  }

  // Forward-fill last known 8h-normalized funding rate at each hour h
  const hours = [...bnK.keys()].filter((h) => byK.has(h)).sort((a, b) => a - b);
  let curBn = null, curBy = null;
  const bnPay = new Map(), byPay = new Map();
  for (const [t, r] of bnF) { const h = Math.floor(t / HOUR) * HOUR; bnPay.set(h, (bnPay.get(h) || 0) + r); }
  for (const [t, r] of byF) { const h = Math.floor(t / HOUR) * HOUR; byPay.set(h, (byPay.get(h) || 0) + r); }

  const lastCd = Object.fromEntries(ARMS.map((a) => [a.id, 0]));
  for (let hi = 0; hi < hours.length - 2; hi++) {
    const h = hours[hi];
    if (bnN.has(h)) curBn = bnN.get(h).r8h;
    if (byN.has(h)) curBy = byN.get(h).r8h;
    if (curBn === null || curBy === null) continue;
    // sp = byR8h - bnR8h; if sp > 0 -> LONG BN + SHORT BYB collects sp! If sp < 0 -> SHORT BN + LONG BYB collects |sp|!
    const sp = curBy - curBn;
    const bnSide = sp >= 0 ? 1 : -1;
    const absSp = Math.abs(sp);
    if (absSp < 0.0025) continue;

    for (const a of ARMS) {
      if (absSp < a.thr || h - lastCd[a.id] < 24 * HOUR) continue;
      const eh = h + a.delayH * HOUR;
      const eb = bnK.get(eh), ey = byK.get(eh);
      if (!eb || !ey) continue;
      const pe0 = eb[0], ye0 = ey[0];
      // Entry adverse price diff: if LONG BN (+1) + SHORT BYB (-1), favorable if ye0 >= pe0 (short high, long low!)
      const entryPxEdge = bnSide === 1 ? (ye0 - pe0) / pe0 : (pe0 - ye0) / ye0;
      if (a.maxPxAdv !== undefined && entryPxEdge < -a.maxPxAdv) continue;
      if (Math.abs((ye0 - pe0) / pe0) > 0.15) continue;

      let exitH = eh + a.maxH * HOUR, reason = 'TIME';
      let fBn = 0, fBy = 0, cBn = curBn, cBy = curBy;
      for (let t = eh + HOUR; t <= Math.min(exitH, hours[hours.length - 1]); t += HOUR) {
        if (bnN.has(t)) cBn = bnN.get(t).r8h;
        if (byN.has(t)) cBy = byN.get(t).r8h;
        const bMark = bnK.get(t)?.[3] ?? pe0;
        const yMark = byK.get(t)?.[3] ?? ye0;
        if (bnPay.has(t)) fBn += (-bnSide) * (bMark / (pe0 + ye0)) * bnPay.get(t) * 100;
        if (byPay.has(t)) fBy += (bnSide) * (yMark / (pe0 + ye0)) * byPay.get(t) * 100;
        const liveSp = bnSide === 1 ? (cBy - cBn) : (cBn - cBy);
        if (a.flip !== null && liveSp <= a.flip) { exitH = t + a.delayH * HOUR; reason = 'CONV'; break; }
      }
      const xb = bnK.get(exitH), xy = byK.get(exitH);
      if (!xb || !xy) continue;
      lastCd[a.id] = h;
      const pe1 = xb[0], ye1 = xy[0];
      // Equal-coin qty (TRUE delta=0!): capital = pe0 + ye0
      const basisEq = (bnSide * ((pe1 - pe0) - (ye1 - ye0)) / (pe0 + ye0)) * 100;
      const fundEq = fBn + fBy;
      const netT44 = basisEq + fundEq - 0.44; // 4 taker legs (11bp avg each leg / 2 = 0.22% entry + 0.22% exit)
      const netM20 = basisEq + fundEq - 0.20;
      const netT88 = basisEq + fundEq - 0.88;
      // Track max adverse basis drawdown (for two-venue liquidation risk!)
      let minBasis = 0;
      for (let t = eh; t < exitH; t += HOUR) {
        const kb = bnK.get(t), ky = byK.get(t);
        if (!kb || !ky) continue;
        const bc = (bnSide * ((kb[3] - pe0) - (ky[3] - ye0)) / (pe0 + ye0)) * 100;
        if (bc < minBasis) minBasis = bc;
      }
      rowsByArm[a.id].push({ sym, t: eh, exitH, reason, bnSide, sp0Bps: r2(absSp * 10000), entryPxEdgePct: r3(entryPxEdge * 100), basisEq: r3(basisEq), fundEq: r3(fundEq), netM20: r3(netM20), netT44: r3(netT44), netT88: r3(netT88), minBasis: r2(minBasis), holdH: (exitH - eh) / HOUR });
    }
  }
}

console.log('\n=== REAL INTERVAL VERIFICATION (BN vs BYB) ===');
console.log(JSON.stringify(ivVerify, null, 2));

const out = { lab: 'phase214_05_xvenue_bn_byb_60d', symsTested: syms.length, ivVerify, arms: {} };
console.log('\n=== REAL 60d CROSS-VENUE PERP-VS-PERP (BINANCE vs BYBIT, ZERO SPOT BORROW!) ===');
for (const a of ARMS) {
  const f = rowsByArm[a.id];
  if (!f.length) { console.log(`${a.id.padEnd(18)} | n=0`); continue; }
  const coins = new Set(f.map((x) => x.sym));
  const days = new Map(); for (const x of f) { const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) { b = [0, 0]; days.set(d, b); } b[0] += x.netT44; b[1]++; }
  const da = [...days.values()].map(([s, c]) => s / c);
  const t44 = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;
  const worstB = r2(Math.min(...f.map((x) => x.minBasis)));
  // PF10 ($1k, 10% slot, max 10 conc)
  const ord = [...f].sort((u, v) => u.t - v.t);
  let eq = 1000, peak = 1000, dd = 0, took = 0; const open = [];
  for (const tr of ord) {
    open.sort((u, v) => u.exitH - v.exitH);
    while (open.length && open[0].exitH <= tr.t) { const c = open.shift(); eq += 100 * (c.netT44 / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
    if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); took++;
  }
  while (open.length) { const c = open.shift(); eq += 100 * (c.netT44 / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
  const s = {
    n: f.length, coins: coins.size, avgHoldH: r2(mean(f.map((x) => x.holdH))),
    basis: r3(mean(f.map((x) => x.basisEq))), fund: r3(mean(f.map((x) => x.fundEq))),
    M20: r3(mean(f.map((x) => x.netM20))), T44: r3(mean(f.map((x) => x.netT44))), T88: r3(mean(f.map((x) => x.netT88))),
    wrT44: r2((f.filter((x) => x.netT44 > 0).length / f.length) * 100), dayT44: t44, worstBasisPct: worstB,
    pf10: { n: took, eq: r2(eq), dd: r2(dd) },
  };
  out.arms[a.id] = s;
  console.log(`${a.id.padEnd(18)} | n=${String(s.n).padStart(3)}(${String(s.coins).padStart(2)}c) h=${s.avgHoldH}h | basis=${s.basis}% fund=${s.fund}% | M20=${s.M20}% T44=${s.T44}%(WR ${s.wrT44}%,t=${t44}) T88=${s.T88}% | wB=${worstB}% | PF10=$${s.pf10.eq}(dd${s.pf10.dd}%)`);
}
// Print coin breakdown for XV_50_FF10
const byC = new Map(); for (const x of rowsByArm.XV_50_FF10) { const a = byC.get(x.sym) || []; a.push(x.netT44); byC.set(x.sym, a); }
const topC = [...byC.entries()].map(([s, a]) => ({ s, n: a.length, sum: r2(a.reduce((u, v) => u + v, 0)), avg: r2(mean(a)) })).sort((a, b) => b.sum - a.sum);
console.log('\nXV_50_FF10 top/bottom coins:', JSON.stringify(topC.slice(0, 8)), '...', JSON.stringify(topC.slice(-5)));
out.xv50Coins = topC;
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
