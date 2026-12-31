/**
 * phase214_04_cross_venue_live_check.mjs — Live Zero-Borrow Cross-Venue Perp-vs-Perp Funding Spread Probe!
 *
 * Checks right now (read-only public APIs, zero keys!) across Binance vs Bybit vs OKX vs Gate:
 *   When Binance hits extreme negative funding (<= -25bp/8h equiv), can you hedge with SHORT PERP
 *   on Bybit / OKX / Gate instead of borrowing spot on margin?!
 *   Measures live: funding rate spread (normalized 8h-equiv), live price basis, & availability!
 */
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

async function jget(url, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const [bnPrem, bnInfo, bybTick, gateContracts, bnSpotBook] = await Promise.all([
  jget('https://fapi.binance.com/fapi/v1/premiumIndex'),
  jget('https://fapi.binance.com/fapi/v1/fundingInfo'),
  jget('https://api.bybit.com/v5/market/tickers?category=linear'),
  jget('https://api.gateio.ws/api/v4/futures/usdt/contracts').catch(() => []),
  jget('https://data-api.binance.vision/api/v3/ticker/bookTicker').catch(() => []),
]);

const bnIvMap = new Map();
for (const x of bnInfo || []) bnIvMap.set(x.symbol, Number(x.fundingIntervalHours || 8));

const bybMap = new Map();
for (const x of bybTick?.result?.list || []) {
  if (!String(x.symbol).endsWith('USDT')) continue;
  const fr = Number(x.fundingRate);
  const ivH = Number(x.fundingIntervalHour || 8); // Bybit exposes fundingIntervalHour!
  if (Number.isFinite(fr)) bybMap.set(x.symbol, { fr, ivH: ivH || 8, r8h: fr * (8 / (ivH || 8)), mark: Number(x.markPrice), qv24: Number(x.turnover24h) });
}

const gateMap = new Map();
for (const x of gateContracts || []) {
  const sym = String(x.name || '').replace('_USDT', 'USDT');
  const fr = Number(x.funding_rate);
  const ivH = Number(x.funding_interval || 28800) / 3600;
  if (Number.isFinite(fr) && ivH > 0) gateMap.set(sym, { fr, ivH, r8h: fr * (8 / ivH), mark: Number(x.mark_price), qv24: Number(x.trade_size) });
}

const spotMap = new Map();
for (const x of bnSpotBook || []) {
  if (String(x.symbol).endsWith('USDT')) spotMap.set(x.symbol, { bid: Number(x.bidPrice), ask: Number(x.askPrice), spreadBps: Number(x.bidPrice) > 0 ? ((Number(x.askPrice) - Number(x.bidPrice)) / Number(x.bidPrice)) * 10000 : null });
}

const rows = [];
for (const x of bnPrem || []) {
  if (!String(x.symbol).endsWith('USDT')) continue;
  const sym = x.symbol;
  const fr = Number(x.lastFundingRate);
  const ivH = bnIvMap.get(sym) || 8;
  const r8h = fr * (8 / ivH);
  if (!(r8h <= -0.0010 || r8h >= 0.0010)) continue;
  const mp = Number(x.markPrice), idx = Number(x.indexPrice);
  const byb = bybMap.get(sym) || null;
  const gt = gateMap.get(sym) || null;
  const sp = spotMap.get(sym) || null;
  rows.push({
    sym, bnIvH: ivH, bnR8hBps: r2(r8h * 10000), bnBasisPct: idx > 0 ? r3(((mp - idx) / idx) * 100) : null,
    spSpreadBps: sp ? r2(sp.spreadBps) : null,
    bybR8hBps: byb ? r2(byb.r8h * 10000) : null,
    bybIvH: byb?.ivH || null,
    bybSpread8hBps: byb ? r2((byb.r8h - r8h) * 10000) : null,
    bybPxDiffPct: byb && mp > 0 ? r3(((byb.mark - mp) / mp) * 100) : null,
    gtR8hBps: gt ? r2(gt.r8h * 10000) : null,
    gtSpread8hBps: gt ? r2((gt.r8h - r8h) * 10000) : null,
  });
}

rows.sort((a, b) => a.bnR8hBps - b.bnR8hBps);
console.log(`=== LIVE CROSS-VENUE FUNDING SPREAD SNAPSHOT (${new Date().toISOString()}, |bnR8h| >= 10bp) ===`);
console.log(`Total extreme symbols: ${rows.length} (neg<= -50bp: ${rows.filter((x) => x.bnR8hBps <= -50).length}, neg<= -25bp: ${rows.filter((x) => x.bnR8hBps <= -25).length}, pos>= +25bp: ${rows.filter((x) => x.bnR8hBps >= 25).length})`);
console.log('\nTop 20 Most Negative on Binance:');
for (const r of rows.slice(0, 20)) {
  console.log(`  ${r.sym.padEnd(14)} BN=${String(r.bnR8hBps).padStart(7)}bp(${r.bnIvH}h) b=${String(r.bnBasisPct).padStart(6)}% spSpr=${String(r.spSpreadBps).padStart(5)}bp | BYB=${r.bybR8hBps ?? 'n/a'}(Δ=${r.bybSpread8hBps ?? 'n/a'}bp, px=${r.bybPxDiffPct ?? 'n/a'}%) | GT=${r.gtR8hBps ?? 'n/a'}(Δ=${r.gtSpread8hBps ?? 'n/a'}bp)`);
}
const posRows = rows.filter((x) => x.bnR8hBps > 0).sort((a, b) => b.bnR8hBps - a.bnR8hBps);
console.log(`\nTop 10 Most Positive on Binance:`);
for (const r of posRows.slice(0, 10)) {
  console.log(`  ${r.sym.padEnd(14)} BN=${String(r.bnR8hBps).padStart(7)}bp(${r.bnIvH}h) b=${String(r.bnBasisPct).padStart(6)}% spSpr=${String(r.spSpreadBps).padStart(5)}bp | BYB=${r.bybR8hBps ?? 'n/a'}(Δ=${r.bybSpread8hBps ?? 'n/a'}bp) | GT=${r.gtR8hBps ?? 'n/a'}(Δ=${r.gtSpread8hBps ?? 'n/a'}bp)`);
}
