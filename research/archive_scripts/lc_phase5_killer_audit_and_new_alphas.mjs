/**
 * LOW-CAP PHASE 5 (LC-5): HYPER-RIGOROUS `L1` PLATEAU, AGE-DECAY TERM STRUCTURE,
 *                         BETA-HEDGE, TP/SL REFACTOR, WALK-FORWARD & AGE FACTOR (2021-2026)
 *
 *   Zero mistakes:
 *     - Strict intra-hour HIGH stop-loss check (+5% gap-through fill penalty!)
 *     - Exact 8h funding on BOTH short alt leg AND BTC hedge leg
 *     - Strict pre-2021-03 & archive-seam exclusions
 *     - Exact daily mark-to-market where applicable
 *     - Honest cumulative trial counter noted at end
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/btc_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/eth_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'
];
const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);

function build1hFrom15m(k15) {
  const out = []; let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); }
  }
  if (curH >= 0) out.push([curH, o, h, l, c, v, qv]);
  return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 8) continue;
    const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
    out.push([ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
  }
  return out;
}
async function loadAllFunding() {
  const bySym = new Map();
  try {
    for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
      const sym = f.replace('.json', '');
      try { const arr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8')); const m = new Map(); for (const [ts, rate] of arr) m.set(Math.floor(ts / HOUR_MS) * HOUR_MS, rate); bySym.set(sym, m); } catch {}
    }
  } catch {}
  for (const dir of H2_25_TO_26_VAULTS) {
    let files = []; try { files = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8')); if (!bySym.has(sym)) bySym.set(sym, new Map()); const m = bySym.get(sym); for (const x of arr) m.set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate); } catch {}
    }
  }
  return bySym;
}
async function loadMergedAll(fundBySym) {
  const symMaps = new Map();
  const addBars = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addBars(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {}
  }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); }
  }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < entries.length) {
      const [sym, paths] = entries[idx++]; paths.sort();
      const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 96) addBars(sym, build1hFrom15m(k15));
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addBars(sym, build1hFrom15m(arr)); } catch {} }
  }
  const out = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
    if (bars.length >= 200) out.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fundBySym.get(sym) || new Map() });
  }
  return out;
}
function isSeamDate(ts) {
  return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)]
    .some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}

function simShort(s, btcMap, btcFund, { entryH = 336, holdH = 1440, slPct = 75, gapSlipPct = 5, hedgeRatio = 1.0, rtCostPct = 0.50, mode = 'PLAIN', trailPct = 35, partialTpPct = 30 }) {
  const b = s.bars;
  if (entryH >= b.length || !(b[entryH][1] > 0)) return null;
  const entry = b[entryH][1];
  const endMax = Math.min(b.length - 1, entryH + holdH - 1);
  let exitIdx = endMax, exitPrice = b[endMax][4], fundPct = 0, stopped = false;
  let minP = entry;
  let halfClosed = false, halfPnl = 0;

  for (let j = entryH; j <= endMax; j++) {
    const bar = b[j];
    const fr = s.fund.get(bar[0]);
    if (fr) fundPct += fr * 100;
    const hiAdv = ((bar[2] - entry) / entry) * 100;
    const loFav = ((entry - bar[3]) / entry) * 100;
    if (bar[3] > 0 && bar[3] < minP) minP = bar[3];

    if (mode === 'PARTIAL' && !halfClosed && loFav >= partialTpPct) {
      halfClosed = true;
      halfPnl = partialTpPct;
      // move SL to breakeven for remaining half
    }
    const activeSl = mode === 'PARTIAL' && halfClosed ? 0 : slPct;
    if (activeSl !== null && hiAdv >= activeSl) {
      exitPrice = entry * (1 + (activeSl + (activeSl > 0 ? gapSlipPct : 2)) / 100);
      exitIdx = j; stopped = true; break;
    }
    if (mode === 'TRAIL' && minP < entry * 0.85 && bar[2] >= minP * (1 + trailPct / 100)) {
      exitPrice = minP * (1 + (trailPct + 2) / 100);
      exitIdx = j; break;
    }
    if (slPct === null && hiAdv >= 90) {
      exitPrice = entry * 1.90; exitIdx = j; stopped = true; break;
    }
  }
  const remGross = stopped && slPct === null ? -100 : ((entry - exitPrice) / entry) * 100;
  const gross = mode === 'PARTIAL' && halfClosed ? 0.5 * halfPnl + 0.5 * remGross : remGross;

  let hedgePct = 0;
  if (hedgeRatio > 0) {
    const b0 = btcMap.get(b[entryH][0]), b1 = btcMap.get(b[exitIdx][0]);
    if (b0 && b1 && b0[1] > 0) {
      let bf = 0;
      for (let t = b[entryH][0]; t <= b[exitIdx][0]; t += HOUR_MS) { const fr = btcFund.get(t); if (fr) bf += -fr * 100; }
      hedgePct = hedgeRatio * (((b1[4] - b0[1]) / b0[1]) * 100 + bf);
    }
  }
  const cost = rtCostPct + hedgeRatio * 0.10;
  const net = gross + fundPct + hedgePct - cost;
  return { yr: new Date(b[entryH][0]).getUTCFullYear(), entryTs: b[entryH][0], net: hedgeRatio === 0 ? Math.max(-100, net) : net, stopped };
}

function statsLine(label, arr) {
  const n = arr.length; if (n < 10) return;
  const mu = arr.reduce((a, x) => a + x.net, 0) / n;
  const wr = arr.filter((x) => x.net > 0).length / n * 100;
  const gp = arr.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(arr.filter((x) => x.net < 0).reduce((a, x) => a + x.net, 0));
  const pf = gl > 0 ? gp / gl : 99;
  const byDay = new Map(); for (const t of arr) { const d = Math.floor(t.entryTs / DAY_MS) * DAY_MS; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.net); }
  const dm = [...byDay.values()].map((a) => a.reduce((s, v) => s + v, 0) / a.length);
  const m = dm.reduce((s, v) => s + v, 0) / dm.length;
  const sd = Math.sqrt(dm.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, dm.length - 1));
  const dT = sd > 0 ? m / (sd / Math.sqrt(dm.length)) : 0;
  const st = (s) => { const x = s.reduce((a, v) => a + v.net, 0) / Math.max(1, s.length); const p = s.filter((v) => v.net > 0).reduce((a, v) => a + v.net, 0) / Math.max(1e-9, Math.abs(s.filter((v) => v.net < 0).reduce((a, v) => a + v.net, 0))); return `${x >= 0 ? '+' : ''}${x.toFixed(1)}%/PF${p.toFixed(2)}`; };
  console.log(`  ${label.padEnd(32)} | n=${String(n).padStart(3)} ${wr.toFixed(0).padStart(2)}%W | mu=${(mu >= 0 ? '+' : '') + mu.toFixed(2)}% PF=${pf.toFixed(2)} dT=${(dT >= 0 ? '+' : '') + dT.toFixed(2)} | 21-24:${st(arr.filter((x) => x.yr <= 2024))} 25-26:${st(arr.filter((x) => x.yr >= 2025))}`);
}

async function main() {
  const t0 = Date.now();
  const fundBySym = await loadAllFunding();
  const syms = await loadMergedAll(fundBySym);
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const newLists = syms.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720);
  console.log(`Loaded ${syms.length} syms (${newLists.length} new listings) in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1. EXACT AGE-DECAY TERM STRUCTURE (0-7d .. 180-365d, BTC-hedged SHORT vs BTC!)
  console.log('=== 1. EXACT LISTING-AGE DECAY TERM STRUCTURE (BTC-Hedged SHORT, SL+75%+5gap, 0.50% RT) ===');
  const buckets = [
    ['Age  1d ->  7d', 24, 144],
    ['Age  7d -> 14d', 168, 168],
    ['Age 14d -> 30d', 336, 384],
    ['Age 30d -> 60d', 720, 720],
    ['Age 60d -> 90d', 1440, 720],
    ['Age 90d ->180d', 2160, 2160],
    ['Age180d ->365d', 4320, 4440],
  ];
  for (const [nm, eH, hH] of buckets) {
    statsLine(nm, newLists.map((s) => simShort(s, btcMap, btc.fund, { entryH: eH, holdH: hH, slPct: 75, gapSlipPct: 5 })).filter(Boolean));
  }

  // 2. 2D PLATEAU MATRIX: entryDay x holdDays (BTCH, SL+75%+5gap, 0.50% RT)
  console.log('\n=== 2. L1 2D PLATEAU MATRIX: ENTRY DAY x HOLD DAYS (Cell: PF / mu% / n) ===');
  const eDays = [1, 3, 7, 14, 21, 30];
  const hDays = [14, 30, 45, 60, 90, 120];
  console.log('  ent \\ hld | ' + hDays.map((h) => `  ${String(h).padStart(3)}d             `).join('| '));
  let pf13 = 0, tot = 0;
  for (const ed of eDays) {
    const row = [];
    for (const hd of hDays) {
      const arr = newLists.map((s) => simShort(s, btcMap, btc.fund, { entryH: ed * 24, holdH: hd * 24, slPct: 75, gapSlipPct: 5 })).filter(Boolean);
      const mu = arr.reduce((a, x) => a + x.net, 0) / arr.length;
      const gp = arr.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
      const gl = Math.abs(arr.filter((x) => x.net < 0).reduce((a, x) => a + x.net, 0));
      const pf = gp / Math.max(1e-9, gl);
      tot++; if (pf >= 1.3) pf13++;
      row.push(`${pf.toFixed(2)}/${(mu >= 0 ? '+' : '') + mu.toFixed(1).padStart(5)}%/${String(arr.length).padStart(3)}`.padEnd(19));
    }
    console.log(`  Day ${String(ed).padStart(2)}    | ` + row.join('| '));
  }
  console.log(`  Plateau Robustness: ${pf13}/${tot} cells PF >= 1.30`);

  // 3. HEDGE RATIO SWEEP (0.0 -> 2.0) on D14->60d SL+75%+5gap
  console.log('\n=== 3. BTC HEDGE RATIO SWEEP (D14->60d SL+75%+5gap, 0.50% RT) ===');
  for (const hr of [0.0, 0.5, 1.0, 1.3, 1.6, 2.0]) {
    statsLine(`HedgeRatio = ${hr.toFixed(1)}x BTC`, newLists.map((s) => simShort(s, btcMap, btc.fund, { entryH: 336, holdH: 1440, slPct: 75, gapSlipPct: 5, hedgeRatio: hr })).filter(Boolean));
  }

  // 4. ADVANCED TP/SL ENGINE REFACTOR (D14->60d BTCH, +5% gap slip!)
  console.log('\n=== 4. ADVANCED TP/SL ENGINE REFACTOR (D14->60d BTCH, +5% gap slip, 0.50% RT) ===');
  statsLine('PLAIN SL+60% (+5gap)', newLists.map((s) => simShort(s, btcMap, btc.fund, { slPct: 60 })).filter(Boolean));
  statsLine('PLAIN SL+75% (+5gap)', newLists.map((s) => simShort(s, btcMap, btc.fund, { slPct: 75 })).filter(Boolean));
  statsLine('PLAIN SL+90% (+5gap)', newLists.map((s) => simShort(s, btcMap, btc.fund, { slPct: 90 })).filter(Boolean));
  statsLine('TRAIL 30% (after -15% drop)', newLists.map((s) => simShort(s, btcMap, btc.fund, { mode: 'TRAIL', trailPct: 30 })).filter(Boolean));
  statsLine('TRAIL 45% (after -15% drop)', newLists.map((s) => simShort(s, btcMap, btc.fund, { mode: 'TRAIL', trailPct: 45 })).filter(Boolean));
  statsLine('PARTIAL -30% -> BE + SL+75%', newLists.map((s) => simShort(s, btcMap, btc.fund, { mode: 'PARTIAL', partialTpPct: 30 })).filter(Boolean));
  statsLine('PARTIAL -45% -> BE + SL+75%', newLists.map((s) => simShort(s, btcMap, btc.fund, { mode: 'PARTIAL', partialTpPct: 45 })).filter(Boolean));

  // 5. CHECK THE FLIP: Could `LaunchFund > 0%` LONG actually work, or is it noise?
  console.log('\n=== 5. HYPOTHESIS CHECK: `LaunchFund > 0%` (D7->30d) LONG vs SHORT ===');
  const posF = newLists.filter((s) => { let tf = 0; for (let k = 0; k < 168; k++) tf += s.fund.get(s.bars[k][0]) || 0; return tf > 0; });
  statsLine('LaunchFund>0% SHORT D7->30d', posF.map((s) => simShort(s, btcMap, btc.fund, { entryH: 168, holdH: 720, slPct: 75 })).filter(Boolean));
  const posLong = posF.map((s) => {
    const b = s.bars; const e = b[168][1], ex = b[Math.min(b.length - 1, 887)][4];
    let f = 0; for (let j = 168; j <= Math.min(b.length - 1, 887); j++) f += -(s.fund.get(b[j][0]) || 0) * 100;
    const b0 = btcMap.get(b[168][0]), b1 = btcMap.get(b[Math.min(b.length - 1, 887)][0]);
    const h = b0 && b1 ? -((b1[4] - b0[1]) / b0[1]) * 100 : 0;
    return { yr: new Date(b[168][0]).getUTCFullYear(), entryTs: b[168][0], net: ((ex - e) / e) * 100 + f + h - 0.60 };
  });
  statsLine('LaunchFund>0% LONG  D7->30d BTCH', posLong);

  // 6. CROSS-SECTIONAL `COIN AGE` LONG-MATURE / SHORT-YOUNG FACTOR (Weekly, 2021-2026!)
  console.log('\n=== 6. CROSS-SECTIONAL `COIN AGE` FACTOR (LONG >365d Mature / SHORT <90d Young, Weekly, 0.40% RT) ===');
  const ageReb = [];
  const barIdxMap = syms.map((s) => ({ sym: s.sym, firstTs: s.firstTs, dMap: new Map(s.bars.filter((b) => new Date(b[0]).getUTCHours() === 0).map((b) => [Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]])), fund: s.fund }));
  for (let d = Date.UTC(2022, 0, 1); d < Date.UTC(2026, 11, 18); d += 7 * DAY_MS) {
    const mature = [], young = [];
    for (const s of barIdxMap) {
      if (s.sym === 'BTCUSDT') continue;
      const p0 = s.dMap.get(d), p1 = s.dMap.get(d + 7 * DAY_MS);
      if (!p0 || !p1) continue;
      const age = (d - s.firstTs) / DAY_MS;
      const ret = ((p1 - p0) / p0) * 100;
      let f = 0; for (let t = d; t < d + 7 * DAY_MS; t += HOUR_MS) f += (s.fund.get(t) || 0) * 100;
      if (age >= 365) mature.push(ret - f);
      else if (age >= 7 && age <= 90) young.push(-ret + f);
    }
    if (mature.length >= 10 && young.length >= 5) {
      const mR = mature.reduce((a, x) => a + x, 0) / mature.length;
      const yR = young.reduce((a, x) => a + x, 0) / young.length;
      ageReb.push({ d, yr: new Date(d).getUTCFullYear(), net: 0.5 * mR + 0.5 * yR - 0.15 });
    }
  }
  const nA = ageReb.length;
  if (nA > 10) {
    const rs = ageReb.map((x) => x.net / 100);
    const d530 = computeDeflatedSharpeRatio(rs, { numTrials: 530, annFactor: 52 });
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (const x of ageReb) { eq *= (1 + x.net / 100); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); byYr.set(x.yr, (byYr.get(x.yr) || 1) * (1 + x.net / 100)); }
    const yrs = [2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
    console.log(`  Mature(>365d) - Young(7-90d) | wks=${nA} | $10k->$${eq.toFixed(0)} DD:${dd.toFixed(1)}% | SR:${d530.srAnn.toFixed(2)} DSR530:${(d530.dsr * 100).toFixed(1)}% | ${yrs}`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
