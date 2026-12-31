/**
 * phase214_00_plan_5y_events.mjs — Plan exact 5-6Y (2021-2026) real spot+perp 1h fetch!
 *
 * Scans local mega_7y/funding + mega_7y/1d (zero network calls) for ALL Binance USDT symbols
 * with live read-only Binance spot margin status (`isMarginTradingAllowed`), listing:
 *   - NEG events (prevR8h <= -50bp/8h, MARGIN_YES — long perp + short spot!)
 *   - POS events (prevR8h >= +30bp/+50bp/8h, ALL Binance-spot-listed — long spot + short perp, ZERO borrow!)
 * Merges nearby events per coin into compact [start-24h, end+14d] fetch windows so total API calls are tiny!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '../../src/backtest/shadowWalletResMom.js';

const C = path.join(os.homedir(), 'token_scanner_cache');
const P1D = path.join(C, 'mega_7y/1d');
const FUND = path.join(C, 'mega_7y/funding');
const OUT_DIR = path.resolve('research/phase214_dn_destroy_and_rebuild');
fs.mkdirSync(OUT_DIR, { recursive: true });
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const BASE_MS = Date.UTC(2021, 0, 1);
const END_MS = Date.UTC(2026, 10, 30, 23, 0, 0);
const STD_IVS = [1, 2, 4, 8];

const resp = await fetch('https://data-api.binance.vision/api/v3/exchangeInfo', { signal: AbortSignal.timeout(15000) });
const info = await resp.json();
const spotMap = new Map();
for (const s of info.symbols || []) {
  if (s.quoteAsset === 'USDT' && s.status === 'TRADING') {
    spotMap.set(s.symbol, Boolean(s.isMarginTradingAllowed));
  }
}
console.log(`Live Binance TRADING USDT spot symbols: ${spotMap.size}`);

const norm8h = (arr, idx) => {
  if (idx <= 0 || idx >= arr.length) return null;
  const dtH = (arr[idx][0] - arr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bd = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
  return bd <= 0.35 ? { ivH, rate8h: arr[idx][1] * (8 / ivH) } : null;
};

const negWindows = [], posWindows = [];
const negByYr = {}, posByYr = {};
let negEvents = 0, posEvents = 0, negCoins = 0, posCoins = 0;
const syms = fs.readdirSync(P1D).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedResMomSymbol(s) && spotMap.has(s)).sort();

const mergeWins = (list, sym, isMargin) => {
  if (!list.length) return [];
  list.sort((a, b) => a - b);
  const wins = [];
  let s = list[0] - 24 * HOUR, e = list[0] + 10 * DAY;
  for (let i = 1; i < list.length; i++) {
    const ws = list[i] - 24 * HOUR, we = list[i] + 10 * DAY;
    if (ws <= e && we - s <= 40 * DAY) e = Math.max(e, we);
    else { wins.push({ sym, isMargin, startMs: s, endMs: Math.min(e, END_MS + 10 * DAY) }); s = ws; e = we; }
  }
  wins.push({ sym, isMargin, startMs: s, endMs: Math.min(e, END_MS + 10 * DAY) });
  return wins;
};

for (const sym of syms) {
  const fp = path.join(FUND, `${sym}.json`);
  if (!fs.existsSync(fp)) continue;
  const rawD = JSON.parse(fs.readFileSync(path.join(P1D, `${sym}.json`), 'utf8'));
  const rawF = JSON.parse(fs.readFileSync(fp, 'utf8'));
  if (!Array.isArray(rawD) || !Array.isArray(rawF) || rawF.length < 20) continue;
  const qvByD = new Map();
  for (const r of rawD) { const d = Math.floor(Number(r[0]) / DAY) * DAY; qvByD.set(d, Number(r[7] ?? r[5] * r[4])); }

  const fMap = new Map();
  for (const e of rawF) {
    const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
    if (rt > BASE_MS && rt <= END_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.15) fMap.set(Math.round(rt / M1) * M1, rr);
  }
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  const isMargin = spotMap.get(sym);
  const negTs = [], posTs = [];
  let lastNeg = 0, lastPos = 0;

  for (let i = 1; i < fArr.length; i++) {
    const [ts] = fArr[i];
    const nf = norm8h(fArr, i);
    if (!nf) continue;
    const prevD = Math.floor(ts / DAY) * DAY - DAY;
    const qv = qvByD.get(prevD) || 0;
    if (qv < 5_000_000) continue;
    const yr = new Date(ts).getUTCFullYear();
    if (isMargin && nf.rate8h <= -0.0050 && ts - lastNeg >= 24 * HOUR) {
      negTs.push(ts); lastNeg = ts; negEvents++; negByYr[yr] = (negByYr[yr] || 0) + 1;
    }
    if (nf.rate8h >= 0.0030 && ts - lastPos >= 24 * HOUR) {
      posTs.push(ts); lastPos = ts; posEvents++; posByYr[yr] = (posByYr[yr] || 0) + 1;
    }
  }
  if (negTs.length) { negCoins++; negWindows.push(...mergeWins(negTs, sym, isMargin)); }
  if (posTs.length) { posCoins++; posWindows.push(...mergeWins(posTs, sym, isMargin)); }
}

console.log(`NEG (<= -50bp/8h, MARGIN_YES): ${negEvents} events, ${negCoins} coins, ${negWindows.length} merged windows | yrs=${JSON.stringify(negByYr)}`);
console.log(`POS (>= +30bp/8h, ALL SPOT):   ${posEvents} events, ${posCoins} coins, ${posWindows.length} merged windows | yrs=${JSON.stringify(posByYr)}`);

// Also write plan json for fast fetcher!
const plan = {
  generatedAt: new Date().toISOString(),
  negEvents, negCoins, negByYr, negWindows,
  posEvents, posCoins, posByYr, posWindows,
};
fs.writeFileSync(path.join(OUT_DIR, 'r20_5y_event_plan.json'), JSON.stringify(plan, null, 2) + '\n');
console.log(`Saved plan: ${negWindows.length + posWindows.length} total windows`);
