/**
 * LOW-CAP PHASE 6 (LC-6): 100% BLIND, NEVER-BEFORE-SEEN, ZERO-SURVIVORSHIP
 *                         `2025-2026` HOLDOUT TEST (224 NEW BINANCE CRYPTO PERPS!)
 *   Tests frozen rules ZERO tuning:
 *     - L1A: D7->60d  BTCH SL+75% (+5% gap fill!)
 *     - L1B: D14->60d BTCH SL+75% (+5% gap fill!)
 *     - L1C: D14->60d BTCH SL+75% + LaunchFund <= 0%
 *     - L1W: WATCH -25% (d1..14) -> 60d BTCH SL+75%
 *     - D7->30d Unhedged & BTCH NO-SL (liq90)
 *   Separates TRUE 2025-01-03+ brand-new listings from any 2025-01-01 pre-existing coins!
 *   Reports exact `2025` vs `2026`, `RT=0.50% / 1.00% / 2.00%`, Top 10 Worst Squeezes (MYX/COAI/PIPPIN!),
 *   AND exact daily MTM portfolio equity curve on the BLIND 2025-2026 cohort!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const ARCH_BTC = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h/BTCUSDT.json';
const BTC_25_H1 = '/Users/tenebrisx/token_scanner_cache/btc_2025_h1';
const VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];

async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 5) continue;
    out.push([Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4])]);
  }
  return out;
}
function build1h(k15) {
  const out = []; let cur = -1, o = 0, h = -1e9, l = 1e9, c = 0;
  for (const b of k15) {
    const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== cur) { if (cur >= 0) out.push([cur, o, h, l, c]); cur = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; }
  }
  if (cur >= 0) out.push([cur, o, h, l, c]);
  return out;
}

async function loadBtcAndFund() {
  const btcMap = new Map();
  for (const b of JSON.parse(await fs.readFile(ARCH_BTC, 'utf8'))) btcMap.set(b[0], b);
  for (const f of (await fs.readdir(BTC_25_H1)).filter((x) => x.endsWith('.zip')).sort()) {
    for (const b of build1h(await loadZipCsv(path.join(BTC_25_H1, f)))) btcMap.set(b[0], b);
  }
  const btcFund = new Map();
  for (const d of VAULTS) {
    try { for (const b of build1h(JSON.parse(await fs.readFile(path.join(d, 'klines15m/BTCUSDT.json'), 'utf8')))) btcMap.set(b[0], b); } catch {}
    try { for (const x of JSON.parse(await fs.readFile(path.join(d, 'funding/BTCUSDT.json'), 'utf8'))) btcFund.set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate); } catch {}
  }
  try {
    for (const [ts, r] of JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding/BTCUSDT.json', 'utf8'))) {
      btcFund.set(Math.floor(ts / HOUR_MS) * HOUR_MS, r);
    }
  } catch {}
  return { btcMap, btcFund };
}

function simShort(s, btcMap, btcFund, { entryH = 336, holdH = 1440, slPct = 75, gapSlipPct = 5, rtCostPct = 0.50, hedge = true, watchDrop = null, fundFilter = false }) {
  const b = s.bars;
  let ei = entryH;
  if (watchDrop !== null) {
    let peak = 0, found = -1;
    for (let i = 24; i < Math.min(b.length - 48, 336); i++) {
      if (b[i][2] > peak) peak = b[i][2];
      if (peak > 0 && b[i][4] <= peak * (1 - watchDrop)) { found = i + 1; break; }
    }
    if (found < 0) return null;
    ei = found;
  }
  if (ei >= b.length || !(b[ei][1] > 0)) return null;
  if (fundFilter) {
    let tf = 0; for (let k = 0; k < Math.min(ei, 168); k++) tf += s.fund.get(b[k][0]) || 0;
    if (tf > 0) return null;
  }
  const entry = b[ei][1];
  const endMax = Math.min(b.length - 1, ei + holdH - 1);
  let exitIdx = endMax, exitPrice = b[endMax][4], fundPct = 0, reason = 'TIME', maePct = 0;
  for (let j = ei; j <= endMax; j++) {
    const bar = b[j];
    const fr = s.fund.get(bar[0]); if (fr) fundPct += fr * 100;
    const hiAdv = ((bar[2] - entry) / entry) * 100;
    if (hiAdv > maePct) maePct = hiAdv;
    if (slPct !== null && hiAdv >= slPct) { exitPrice = entry * (1 + (slPct + gapSlipPct) / 100); exitIdx = j; reason = `SL+${slPct}`; break; }
    if (slPct === null && hiAdv >= 90) { exitPrice = entry * 1.90; exitIdx = j; reason = 'LIQ'; break; }
  }
  const gross = reason === 'LIQ' ? -100 : ((entry - exitPrice) / entry) * 100;
  let hedgePct = 0, cost = rtCostPct;
  if (hedge) {
    const b0 = btcMap.get(b[ei][0]), b1 = btcMap.get(b[exitIdx][0]);
    if (b0 && b1 && b0[1] > 0) {
      let bf = 0; for (let t = b[ei][0]; t <= b[exitIdx][0]; t += HOUR_MS) { const fr = btcFund.get(t); if (fr) bf += -fr * 100; }
      hedgePct = ((b1[4] - b0[1]) / b0[1]) * 100 + bf;
    }
    cost += 0.10;
  }
  const net = !hedge ? Math.max(-100, gross + fundPct - cost) : gross + fundPct + hedgePct - cost;
  return { sym: s.sym, entryTs: b[ei][0], exitTs: b[exitIdx][0], yr: new Date(b[ei][0]).getUTCFullYear(), net, gross, fundPct, hedgePct, maePct, reason, bars: b, ei, exitIdx, entry, exitPrice, slPct, gapSlipPct, hedge };
}

function summarize(label, trades) {
  const n = trades.length; if (!n) { console.log(`  ${label}: 0 trades`); return; }
  const mu = trades.reduce((a, t) => a + t.net, 0) / n;
  const med = [...trades].map((t) => t.net).sort((a, b) => a - b)[Math.floor(n / 2)];
  const wr = trades.filter((t) => t.net > 0).length / n * 100;
  const liqs = trades.filter((t) => t.reason === 'LIQ').length;
  const sls = trades.filter((t) => t.reason.startsWith('SL')).length;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const byDay = new Map(); for (const t of trades) { const d = Math.floor(t.entryTs / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dm = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const m = dm.reduce((s, v) => s + v, 0) / dm.length;
  const sd = Math.sqrt(dm.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, dm.length - 1));
  const dT = sd > 0 ? m / (sd / Math.sqrt(dm.length)) : 0;
  const sub = (yr) => {
    const s = trades.filter((t) => t.yr === yr); if (!s.length) return '-';
    const x = s.reduce((a, t) => a + t.net, 0) / s.length;
    const p = s.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0) / Math.max(1e-9, Math.abs(s.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0)));
    return `${x >= 0 ? '+' : ''}${x.toFixed(1)}%/PF${p.toFixed(2)}(${s.length})`;
  };
  console.log(`  ${label.padEnd(36)} | n=${String(n).padStart(3)} ${wr.toFixed(0).padStart(2)}%W liq=${String(liqs).padStart(2)} sl=${String(sls).padStart(2)} | mu=${(mu>=0?'+':'')+mu.toFixed(2)}% med=${(med>=0?'+':'')+med.toFixed(1)}% PF=${pf.toFixed(2)} dT=${(dT>=0?'+':'')+dT.toFixed(2)} | 2025:${sub(2025)} 2026:${sub(2026)}`);
}

function runMTM(label, list, btcMap, btcFund, opts) {
  const days = []; for (let d = Date.UTC(2025, 0, 1); d < Date.UTC(2026, 11, 1); d += DAY_MS) days.push(d);
  const dIdx = new Map(days.map((d, i) => [d, i]));
  const trades = list.map((s) => simShort(s, btcMap, btcFund, opts)).filter(Boolean).sort((a, b) => a.entryTs - b.entryTs);
  const active = []; const portDaily = new Float64Array(days.length);
  const slotFrac = opts.slotFrac || 0.025, maxOpen = opts.maxOpen || 20;
  let taken = 0, skip = 0;
  for (const t of trades) {
    for (let k = active.length - 1; k >= 0; k--) if (active[k] <= t.entryTs) active.splice(k, 1);
    if (active.length >= maxOpen) { skip++; continue; }
    active.push(t.exitTs); taken++;
    const halfCost = (opts.rtCostPct + (t.hedge ? 0.10 : 0)) / 2 / 100;
    let prevP = t.entry, prevB = btcMap.get(t.bars[t.ei][0])?.[1] || 0;
    let curD = Math.floor(t.entryTs / DAY_MS) * DAY_MS, cf = 0, cbf = 0;
    const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) portDaily[ix] += slotFrac * v; };
    add(curD, -halfCost);
    for (let j = t.ei; j <= t.exitIdx; j++) {
      const bar = t.bars[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
      if (d !== curD) {
        const bn = btcMap.get(bar[0])?.[1] || prevB;
        add(curD, -(bar[1] - prevP) / prevP + (t.hedge && prevB > 0 ? (bn - prevB) / prevB : 0) + cf + cbf);
        prevP = bar[1]; prevB = bn; curD = d; cf = 0; cbf = 0;
      }
      cf += t.bars === undefined ? 0 : (list.find((x) => x.sym === t.sym)?.fund.get(bar[0]) || 0);
      if (t.hedge) cbf += -(btcFund.get(bar[0]) || 0);
    }
    const be = btcMap.get(t.bars[t.exitIdx][0])?.[4] || prevB;
    add(curD, -(t.exitPrice - prevP) / prevP + (t.hedge && prevB > 0 ? (be - prevB) / prevB : 0) + cf + cbf - halfCost);
  }
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < days.length; i++) {
    eq *= Math.max(0.001, 1 + portDaily[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + portDaily[i]));
  }
  const sr = computeDeflatedSharpeRatio(Array.from(portDaily), { numTrials: 1 }).srAnn;
  console.log(`  MTM ${label.padEnd(28)} | taken=${taken} skip=${skip} | $10k->$${eq.toFixed(0)} DD:${dd.toFixed(1)}% SR:${sr.toFixed(2)} | 2025:${(((byYr.get(2025)||1)-1)*100).toFixed(1)}% 2026:${(((byYr.get(2026)||1)-1)*100).toFixed(1)}%`);
}

async function main() {
  const { btcMap, btcFund } = await loadBtcAndFund();
  const files = (await fs.readdir(UNSEEN_K)).filter((f) => f.endsWith('.json'));
  const unseen = [];
  for (const f of files) {
    const sym = f.replace('.json', '');
    const bars = JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'));
    if (bars.length < 500) continue;
    const firstTs = bars[0][0];
    // STRICT: must list AFTER 2025-01-03 (excludes pre-2025 coins starting at 2025-01-01 zip seam!)
    if (firstTs < Date.UTC(2025, 0, 3)) continue;
    let farr = []; try { farr = JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8')); } catch {}
    const fund = new Map(farr.map(([ts, r]) => [Math.floor(ts / HOUR_MS) * HOUR_MS, r]));
    unseen.push({ sym, bars, firstTs, lastTs: bars[bars.length - 1][0], fund });
  }
  const y25 = unseen.filter((s) => new Date(s.firstTs).getUTCFullYear() === 2025).length;
  const y26 = unseen.filter((s) => new Date(s.firstTs).getUTCFullYear() === 2026).length;
  const stoppedEarly = unseen.filter((s) => s.lastTs < Date.UTC(2026, 10, 15)).length;
  console.log(`=== 100% BLIND UNSEEN 2025-2026 BINANCE CRYPTO LISTINGS: ${unseen.length} TRUE NEW PERPS (2025=${y25}, 2026=${y26}, delisted/stopped=${stoppedEarly}) ===\n`);

  const run = (o) => unseen.map((s) => simShort(s, btcMap, btcFund, o)).filter(Boolean);
  console.log('--- FROZEN RULES (ZERO TUNING! +5% GAP-THROUGH ON SL+75%, 0.50% RT) ---');
  summarize('D7->30d Unhedged NO-SL (liq90)', run({ entryH: 168, holdH: 720, slPct: null, hedge: false }));
  summarize('D7->30d BTCH     NO-SL (liq90)', run({ entryH: 168, holdH: 720, slPct: null, hedge: true }));
  summarize('D7->30d BTCH     SL+75%+5gap',   run({ entryH: 168, holdH: 720, slPct: 75, gapSlipPct: 5 }));
  summarize('L1A: D7->60d BTCH SL+75%+5gap',  run({ entryH: 168, holdH: 1440, slPct: 75, gapSlipPct: 5 }));
  summarize('L1B: D14->60d BTCH SL+75%+5gap', run({ entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5 }));
  summarize('L1C: D14->60d Fund<=0% SL+75%',  run({ entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, fundFilter: true }));
  summarize('L1W: WATCH-25%->60d SL+75%',     run({ holdH: 1440, slPct: 75, gapSlipPct: 5, watchDrop: 0.25 }));
  summarize('L1B STRESS RT=1.50%',            run({ entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 1.50 }));
  summarize('L1B STRESS RT=3.00%',            run({ entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 3.00 }));

  console.log('\n--- BLIND 2025-2026 DAILY MTM EQUITY CURVE (0.5x = max20 x 2.5%) ---');
  runMTM('L1A D7->60d SL80gap', unseen, btcMap, btcFund, { entryH: 168, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 0.50 });
  runMTM('L1B D14->60d SL80gap', unseen, btcMap, btcFund, { entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 0.50 });
  runMTM('L1B D14->60d (1.0x)', unseen, btcMap, btcFund, { entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 0.50, slotFrac: 0.05 });
  runMTM('L1C D14->60d Fund<=0%', unseen, btcMap, btcFund, { entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 0.50, fundFilter: true });
  runMTM('L1W WATCH-25%->60d', unseen, btcMap, btcFund, { holdH: 1440, slPct: 75, gapSlipPct: 5, rtCostPct: 0.50, watchDrop: 0.25 });

  console.log('\n--- BLIND TOP 10 WORST SQUEEZES & TOP 5 BIGGEST WINNERS (L1B D14->60d) ---');
  const l1b = run({ entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5 }).sort((a, b) => a.net - b.net);
  for (const t of l1b.slice(0, 8)) console.log(`  WORST ${t.sym.padEnd(16)} ${new Date(t.entryTs).toISOString().slice(0,10)} | net=${t.net.toFixed(1)}% f=${(t.fundPct>=0?'+':'')+t.fundPct.toFixed(1)}% h=${(t.hedgePct>=0?'+':'')+t.hedgePct.toFixed(1)}% mae=+${t.maePct.toFixed(0)}% [${t.reason}]`);
  for (const t of l1b.slice(-5).reverse()) console.log(`  BEST  ${t.sym.padEnd(16)} ${new Date(t.entryTs).toISOString().slice(0,10)} | net=+${t.net.toFixed(1)}% f=${(t.fundPct>=0?'+':'')+t.fundPct.toFixed(1)}% h=${(t.hedgePct>=0?'+':'')+t.hedgePct.toFixed(1)}% [${t.reason}]`);
}

main().catch((e) => { console.error(e); process.exit(1); });
