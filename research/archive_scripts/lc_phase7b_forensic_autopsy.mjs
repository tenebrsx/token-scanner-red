/**
 * LC-7B: SURGICAL FORENSIC AUTOPSY (ZERO MISTAKES!)
 *   1. Check 2025 ORIG vs UNSEEN by QUARTER (controls for calendar/BTC timing!)
 *   2. Print worst 12 2025 UNSEEN trades & check for bad ticks / 10x jumps / rebrands
 *   3. Check L1B, L1C (f7d<=0%), and L1_BASE (f7d<=+0.21% Binance default!) across ALL quarters 2021-Q1..2026-Q3
 *   4. Test `L1B` WITH NO-SL & SL+100% vs SL+75% specifically in 2025-2026 (did SL+75% get wick-hunted?)
 *   5. Print exact 2025-2026 C3 episode diff (568 ORIG vs 697 ALL)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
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

function bsearch(arr, ts) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; }
  return -1;
}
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
function isSeamDate(ts) {
  return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)]
    .some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}
function qtr(ts) { const d = new Date(ts); return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`; }

async function loadAll() {
  const bySym = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySym.has(sym)) bySym.set(sym, new Map()); bySym.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {}
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} }
  }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {}
  }

  const symMaps = new Map(), originTag = new Map(), sourceSets = new Map();
  const addB = (sym, bars, tag, srcName) => {
    if (!symMaps.has(sym)) { symMaps.set(sym, new Map()); originTag.set(sym, tag); sourceSets.set(sym, new Set()); }
    sourceSets.get(sym).add(srcName);
    const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b);
  };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')), 'ORIG', 'arch21_24'); } catch {}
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
      if (k15.length >= 96) addB(sym, build1hFrom15m(k15), 'ORIG', 'h1_25_zip');
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr), 'ORIG', 'vault_h2_26'); } catch {} }
  }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue;
    try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8')), 'UNSEEN', 'unseen_s3'); } catch {}
  }

  const out = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
    symMaps.delete(sym);
    if (bars.length >= 200) out.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySym.get(sym) || new Map(), origin: originTag.get(sym), srcs: [...sourceSets.get(sym)] });
  }
  return out;
}

function sim(s, btcMap, btcFund, { entryH = 336, holdH = 1440, slPct = 75, gapSlipPct = 5, rtCostPct = 0.50 } = {}) {
  const b = s.bars; if (entryH >= b.length || !(b[entryH][1] > 0)) return null;
  let f7d = 0; for (let k = 0; k < Math.min(entryH, 168); k++) f7d += s.fund.get(b[k][0]) || 0;
  let qv = 0; for (let k = 0; k < entryH; k++) qv += b[k][6] || 0;
  const avgQv = qv / (entryH / 24);
  const entry = b[entryH][1], endMax = Math.min(b.length - 1, entryH + holdH - 1);
  let exitIdx = endMax, exitPrice = b[endMax][4], fundPct = 0, reason = 'TIME', mae = 0, minAfter = entry;
  for (let j = entryH; j <= endMax; j++) {
    const bar = b[j];
    fundPct += (s.fund.get(bar[0]) || 0) * 100;
    const adv = ((bar[2] - entry) / entry) * 100; if (adv > mae) mae = adv;
    if (bar[3] > 0 && bar[3] < minAfter) minAfter = bar[3];
    if (slPct !== null && adv >= slPct) { exitPrice = entry * (1 + (slPct + gapSlipPct) / 100); exitIdx = j; reason = `SL+${slPct}`; break; }
    if (slPct === null && adv >= 90) { exitPrice = entry * 1.90; exitIdx = j; reason = 'LIQ'; break; }
  }
  // Check what price did at END of 60d even if stopped!
  const end60Ret = ((entry - b[endMax][4]) / entry) * 100;
  const gross = reason === 'LIQ' ? -100 : ((entry - exitPrice) / entry) * 100;
  let h = 0;
  const b0 = btcMap.get(b[entryH][0]), b1 = btcMap.get(b[exitIdx][0]);
  if (b0 && b1 && b0[1] > 0) {
    let bf = 0; for (let t = b[entryH][0]; t <= b[exitIdx][0]; t += HOUR_MS) bf += -(btcFund.get(t) || 0) * 100;
    h = ((b1[4] - b0[1]) / b0[1]) * 100 + bf;
  }
  const net = gross + fundPct + h - rtCostPct - 0.10;
  return { sym: s.sym, origin: s.origin, srcs: s.srcs.join('+'), ts: b[entryH][0], q: qtr(b[entryH][0]), yr: new Date(b[entryH][0]).getUTCFullYear(), f7d, avgQv, gross, fundPct, h, net, reason, mae, end60Ret, lastTs: s.lastTs, durD: (s.lastTs - s.firstTs) / DAY_MS };
}

function runC3Episodes(syms) {
  const eps = []; let lock = -1;
  const altList = syms.filter((s) => s.sym !== 'BTCUSDT');
  for (let ts = Date.UTC(2025, 0, 1); ts < Date.UTC(2026, 11, 26, 18) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of altList) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length) continue;
      if (s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue;
      active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    const legs = [];
    for (const c of cand) {
      const leg = (md) => {
        let ei = c.i + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; ei = fd; }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + 95);
        let f = 0; for (let j = ei; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push({ sym: c.s.sym, orig: c.s.origin, r: 0.5 * a + 0.5 * b });
      else if (a !== null) legs.push({ sym: c.s.sym, orig: c.s.origin, r: 0.5 * a });
      else if (b !== null) legs.push({ sym: c.s.sym, orig: c.s.origin, r: 0.5 * b });
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    const epPct = w * legs.reduce((a, x) => a + x.r, 0);
    const nUnseen = legs.filter((l) => l.orig === 'UNSEEN').length;
    eps.push({ dt: new Date(ts).toISOString().slice(0, 13), epPct, active, nLegs: legs.length, nUnseen, flush: ((fl.length / active) * 100).toFixed(1), syms: legs.filter((l) => l.orig === 'UNSEEN').map((l) => `${l.sym}:${l.r.toFixed(1)}%`).join(',') });
    lock = ts + 96 * HOUR_MS;
  }
  return eps;
}

async function main() {
  const syms = await loadAll();
  const btc = syms.find((s) => s.sym === 'BTCUSDT');
  const btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const newAll = syms.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));

  // Check overlap between unseen_s3 and h1_25_zip!
  const overlap = syms.filter((s) => s.srcs.includes('h1_25_zip') && s.srcs.includes('unseen_s3'));
  console.log(`Loaded ${syms.length} syms | newAll=${newAll.length} | overlap(h1_25_zip & unseen_s3)=${overlap.length}`);

  // Data hygiene: check 10x single-bar spikes in UNSEEN
  const spikes = [];
  for (const s of syms.filter((x) => x.origin === 'UNSEEN')) {
    for (let i = 1; i < s.bars.length; i++) {
      const r = s.bars[i][4] / s.bars[i - 1][4];
      if (r > 5 || r < 0.2) spikes.push(`${s.sym}@${new Date(s.bars[i][0]).toISOString().slice(0, 10)}(${r.toFixed(2)}x)`);
    }
  }
  console.log(`UNSEEN >5x single-hour jumps (${spikes.length}):`, spikes.slice(0, 15).join(', '));

  const l1b = newAll.map((s) => sim(s, btcMap, btc.fund, { slPct: 75 })).filter(Boolean);
  const l1b_nosl = newAll.map((s) => sim(s, btcMap, btc.fund, { slPct: null })).filter(Boolean);
  const l1b_100 = newAll.map((s) => sim(s, btcMap, btc.fund, { slPct: 100 })).filter(Boolean);

  console.log('\n=== 1. 2025-2026 ORIG vs UNSEEN CONTROLLED BY QUARTER (L1B D14->60d SL+75%+5gap) ===');
  const qs2526 = [...new Set(l1b.filter((t) => t.yr >= 2025).map((t) => t.q))].sort();
  for (const q of qs2526) {
    const fm = (arr) => {
      if (!arr.length) return '-'.padEnd(28);
      const mu = arr.reduce((a, x) => a + x.net, 0) / arr.length;
      const sl = arr.filter((x) => x.reason.startsWith('SL')).length / arr.length * 100;
      const h = arr.reduce((a, x) => a + x.h, 0) / arr.length;
      return `n=${String(arr.length).padStart(2)} SL=${sl.toFixed(0).padStart(2)}% h=${(h>=0?'+':'')+h.toFixed(1)}% mu=${(mu>=0?'+':'')+mu.toFixed(1)}%`.padEnd(29);
    };
    console.log(`  ${q} | ORIG: ${fm(l1b.filter((t) => t.q === q && t.origin === 'ORIG'))} | UNSEEN: ${fm(l1b.filter((t) => t.q === q && t.origin === 'UNSEEN'))}`);
  }

  console.log('\n=== 2. FULL QUARTER-BY-QUARTER CURVE (2021-Q1..2026-Q3): L1B vs L1C(f<=0) vs L1_BASE(f<=+0.21%) ===');
  const allQs = [...new Set(l1b.map((t) => t.q))].sort();
  for (const q of allQs) {
    const a = l1b.filter((t) => t.q === q);
    const c = a.filter((t) => t.f7d <= 0);
    const b = a.filter((t) => t.f7d <= 0.0021);
    const fm = (x) => x.length ? `${(x.reduce((s, t) => s + t.net, 0) / x.length >= 0 ? '+' : '') + (x.reduce((s, t) => s + t.net, 0) / x.length).toFixed(1)}%(${x.length})` : '-';
    console.log(`  ${q} | ALL:${fm(a).padEnd(13)} | F<=0%:${fm(c).padEnd(13)} | F<=+0.21%:${fm(b).padEnd(13)} | SL=${(a.filter((t) => t.reason.startsWith('SL')).length / a.length * 100).toFixed(0)}%`);
  }

  console.log('\n=== 3. WORST 12 `2025 UNSEEN` TRADES (CHECK REALITY + POST-STOP 60d OUTCOME!) ===');
  const w25u = l1b.filter((t) => t.yr === 2025 && t.origin === 'UNSEEN').sort((a, b) => a.net - b.net).slice(0, 12);
  for (const t of w25u) {
    console.log(`  ${t.sym.padEnd(15)} ${t.q} ent=${new Date(t.ts).toISOString().slice(0,10)} | qv=$${(t.avgQv/1e6).toFixed(0)}M f7=${(t.f7d*100).toFixed(2)}% | net=${t.net.toFixed(1)}% g=${t.gross.toFixed(0)}% f=${t.fundPct.toFixed(1)}% h=${t.h.toFixed(1)}% [${t.reason}] end60=${t.end60Ret.toFixed(0)}% dur=${t.durD.toFixed(0)}d`);
  }

  console.log('\n=== 4. DID `SL+75%` GET WICK-HUNTED IN 2025-2026? (SL+75 vs SL+100 vs NO-SL) ===');
  for (const [nm, arr] of [['SL+75% (+5gap)', l1b], ['SL+100% (+5gap)', l1b_100], ['NO-SL (liq90)', l1b_nosl]]) {
    const fm = (x) => {
      const mu = x.reduce((a, t) => a + t.net, 0) / x.length;
      const gp = x.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0), gl = Math.abs(x.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0));
      return `${mu >= 0 ? '+' : ''}${mu.toFixed(1)}%/PF${(gp / Math.max(1e-9, gl)).toFixed(2)}`;
    };
    console.log(`  ${nm.padEnd(18)} | ALL:${fm(arr)} | 21-24:${fm(arr.filter((t) => t.yr <= 2024))} | 25:${fm(arr.filter((t) => t.yr === 2025))} | 26:${fm(arr.filter((t) => t.yr === 2026))}`);
  }

  console.log('\n=== 5. STOP-THEN-DUMP RATE: OF ALL `SL+75%` STOPPED COINS, HOW MANY ENDED BELOW ENTRY AT DAY 60? ===');
  const stopped = l1b.filter((t) => t.reason.startsWith('SL'));
  const dumpedLater = stopped.filter((t) => t.end60Ret > 0);
  console.log(`  Stopped: ${stopped.length}/${l1b.length} (${(stopped.length / l1b.length * 100).toFixed(1)}%) | Ended BELOW entry at D60: ${dumpedLater.length}/${stopped.length} (${(dumpedLater.length / stopped.length * 100).toFixed(1)}%) | Mean end60 alt-only ret of stopped coins: ${(stopped.reduce((a, t) => a + t.end60Ret, 0) / stopped.length).toFixed(1)}%`);

  console.log('\n=== 6. 2025-2026 C3 EPISODES WITH `UNSEEN` COINS IN LIQ20 ===');
  const c3All = runC3Episodes(syms);
  const c3Orig = runC3Episodes(syms.filter((s) => s.origin === 'ORIG'));
  console.log(`  Episodes: ORIG=${c3Orig.length} ALL=${c3All.length}`);
  for (const e of c3All) {
    const o = c3Orig.find((x) => x.dt === e.dt);
    const diff = o ? (e.epPct - o.epPct).toFixed(2) : 'NEW';
    if (e.nUnseen > 0 || !o) {
      console.log(`  ${e.dt} | active=${e.active} fl=${e.flush}% | ep=${e.epPct.toFixed(2)}% (diff=${diff}%) | unseen=${e.nUnseen}/20 [${e.syms}]`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
