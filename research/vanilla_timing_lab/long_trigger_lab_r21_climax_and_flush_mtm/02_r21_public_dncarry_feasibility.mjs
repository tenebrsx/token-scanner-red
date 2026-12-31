/**
 * 02_r21_public_dncarry_feasibility.mjs — One-shot READ-ONLY PUBLIC Binance check for DN_CARRY
 *
 * ZERO API keys, ZERO secrets, ZERO orders, ZERO loops, ZERO mutations.
 * Checks live public endpoints:
 *   1) fapi/v1/premiumIndex (real-time perp mark, index, lastFundingRate)
 *   2) fapi/v1/fundingInfo  (dynamic 1h/2h/4h/8h interval)
 *   3) fapi/v1/ticker/bookTicker (real-time perp bid/ask spread)
 *   4) api/v3/exchangeInfo  (isSpotTradingAllowed, isMarginTradingAllowed!)
 *   5) api/v3/ticker/bookTicker (real-time spot bid/ask spread)
 *
 * Also cross-checks ALL 45 unique coins that fired DN_CARRY_80BP in R19 to see what %
 * even have `isMarginTradingAllowed === true` on Binance Spot!
 * (Live hourly borrow APR & actual lendable inventory require authenticated /sapi/v1/margin/* —
 *  explicitly disclosed as NOT queried here.)
 */
import fs from 'node:fs';
import { isExcludedLongSym } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_public_dncarry_feasibility.json';

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'token-scanner-research/1.0' } });
    if (!res.ok) return { ok: false, status: res.status, url };
    return { ok: true, status: res.status, data: await res.json() };
  } catch (e) {
    return { ok: false, status: 'ERR', error: String(e.message || e), url };
  } finally {
    clearTimeout(timer);
  }
}

const r19 = JSON.parse(fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle2b_329c_hedged_basis_fixed.json', 'utf8'));
const r19Tort = JSON.parse(fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle4_dn_carry_torture.json', 'utf8'));
const r19TopSyms = new Set([
  ...r19.tiers.DN_CARRY_80BP.top5Coins.map(([s]) => s),
  ...r19Tort.DN_CARRY_80BP.worst5BasisBlowouts.map((x) => x.sym),
  ...r19Tort.DN_CARRY_80BP.worst5NetTrades.map((x) => x.sym),
  ...r19Tort.DN_CARRY_80BP.top5NetTrades.map((x) => x.sym),
]);

const [premR, fInfoR, pBookR, sInfoR, sBookR] = await Promise.all([
  getJson('https://fapi.binance.com/fapi/v1/premiumIndex'),
  getJson('https://fapi.binance.com/fapi/v1/fundingInfo'),
  getJson('https://fapi.binance.com/fapi/v1/ticker/bookTicker'),
  getJson('https://api.binance.com/api/v3/exchangeInfo?permissions=MARGIN'),
  getJson('https://api.binance.com/api/v3/ticker/bookTicker'),
]);

const out = {
  checkedAt: new Date().toISOString(),
  note: 'Public read-only snapshot only. Actual borrow inventory & live borrow APR require authenticated /sapi/v1/margin/* (NOT queried).',
  endpoints: {
    premiumIndex: { ok: premR.ok, status: premR.status },
    fundingInfo: { ok: fInfoR.ok, status: fInfoR.status },
    perpBook: { ok: pBookR.ok, status: pBookR.status },
    spotMarginInfo: { ok: sInfoR.ok, status: sInfoR.status },
    spotBook: { ok: sBookR.ok, status: sBookR.status },
  },
};

if (!premR.ok || !sInfoR.ok) {
  out.blocked = true;
  out.reason = 'One or more public Binance endpoints returned non-OK (e.g. geo/network block). No bypass attempted.';
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}

const ivMap = new Map();
if (fInfoR.ok && Array.isArray(fInfoR.data)) for (const x of fInfoR.data) ivMap.set(x.symbol, Number(x.fundingIntervalHours) || 8);
const pBook = new Map();
if (pBookR.ok && Array.isArray(pBookR.data)) for (const x of pBookR.data) pBook.set(x.symbol, { b: +x.bidPrice, a: +x.askPrice });
const sBook = new Map();
if (sBookR.ok && Array.isArray(sBookR.data)) for (const x of sBookR.data) sBook.set(x.symbol, { b: +x.bidPrice, a: +x.askPrice });

const marginSyms = new Set();
const sStatus = new Map();
for (const s of (sInfoR.data.symbols || [])) {
  sStatus.set(s.symbol, { status: s.status, isMargin: !!s.isMarginTradingAllowed });
  if (s.status === 'TRADING' && s.isMarginTradingAllowed) marginSyms.add(s.symbol);
}

const neg30 = [], neg80 = [];
for (const p of premR.data) {
  const sym = p.symbol;
  if (!sym.endsWith('USDT') || isExcludedLongSym(sym)) continue;
  const fr = Number(p.lastFundingRate), iv = ivMap.get(sym) || 8;
  const norm8h = fr * (8 / iv);
  if (norm8h > -0.003) continue;
  const pb = pBook.get(sym), sb = sBook.get(sym);
  const pMid = pb ? (pb.b + pb.a) / 2 : Number(p.markPrice);
  const sMid = sb ? (sb.b + sb.a) / 2 : Number(p.indexPrice);
  const pSpreadBps = pb && pMid > 0 ? +(((pb.a - pb.b) / pMid) * 10000).toFixed(1) : null;
  const sSpreadBps = sb && sMid > 0 ? +(((sb.a - sb.b) / sMid) * 10000).toFixed(1) : null;
  const basisPct = sMid > 0 ? +(((pMid - sMid) / sMid) * 100).toFixed(3) : null;
  const entrySpreadCostBps = (pSpreadBps !== null && sSpreadBps !== null) ? +((pSpreadBps + sSpreadBps) / 2).toFixed(1) : null;
  const row = {
    sym, ivH: iv, ratePct: +(fr * 100).toFixed(4), norm8hPct: +(norm8h * 100).toFixed(3),
    hasSpotBook: !!sb, isMarginAllowed: marginSyms.has(sym),
    basisPct, pSpreadBps, sSpreadBps, twoLegHalfSpreadBps: entrySpreadCostBps,
  };
  neg30.push(row);
  if (norm8h <= -0.008) neg80.push(row);
}
neg30.sort((a, b) => a.norm8hPct - b.norm8hPct);

const r19Check = [...r19TopSyms].sort().map((s) => ({ sym: s, spotStatus: sStatus.get(s)?.status || 'NOT_LISTED_MARGIN', isMarginAllowed: marginSyms.has(s), hasSpotBook: sBook.has(s) }));

out.totalUsdtMarginTradingSymbols = marginSyms.size;
out.liveNeg30bp = {
  count: neg30.length,
  withSpotBook: neg30.filter((x) => x.hasSpotBook).length,
  withMarginAllowed: neg30.filter((x) => x.isMarginAllowed).length,
  withMarginAndBasisLtM1: neg30.filter((x) => x.isMarginAllowed && x.basisPct !== null && x.basisPct < -1).length,
  rows: neg30.slice(0, 30),
};
out.liveNeg80bp = {
  count: neg80.length,
  withMarginAllowed: neg80.filter((x) => x.isMarginAllowed).length,
  withMarginAndBasisLtM1: neg80.filter((x) => x.isMarginAllowed && x.basisPct !== null && x.basisPct < -1).length,
};
out.r19NotableCoinsMarginCheck = {
  totalChecked: r19Check.length,
  marginAllowed: r19Check.filter((x) => x.isMarginAllowed).length,
  notMarginAllowed: r19Check.filter((x) => !x.isMarginAllowed).length,
  coins: r19Check,
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
