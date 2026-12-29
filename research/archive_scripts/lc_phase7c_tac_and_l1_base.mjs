/**
 * LC-7C: FINAL SANITY CHECKS (ZERO MISTAKES!)
 *   1. Inspect TACUSDT@2026-07-07/08-23 + ARIAUSDT + CUDISUSDT + MUSDT >5x jumps (real vs corrupt!)
 *   2. Exact 697-symbol daily MTM for `L1_BASE (f7d <= +0.21%, Binance default rate!)`
 *   3. Exact test of the ALREADY pre-registered §7 kill-switch: pause 30d after 4 consecutive SL+75% hits
 *   4. Compare DUAL vs TRI(L1B) vs TRI(L1C) vs TRI(L1_BASE) + TRI(L1B_KILL4) + DSR(M=600)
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
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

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

async function inspectJumps() {
  console.log('=== 1. INSPECT >5x SINGLE-HOUR JUMPS IN UNSEEN (REAL CRASH vs BAD PRINT!) ===');
  for (const [sym, iso] of [['TACUSDT', '2026-07-07'], ['TACUSDT', '2026-08-23'], ['MUSDT', '2026-06-25'], ['CUDISUSDT', '2025-11-04'], ['ARIAUSDT', '2026-04-09']]) {
    const bars = JSON.parse(await fs.readFile(path.join(UNSEEN_K, `${sym}.json`), 'utf8'));
    const t = Date.parse(`${iso}T00:00:00Z`);
    const sub = bars.filter((b) => b[0] >= t - 6 * HOUR_MS && b[0] <= t + 36 * HOUR_MS);
    const maxJ = sub.reduce((best, b, i) => {
      if (i === 0) return best;
      const r = b[4] / sub[i - 1][4];
      return Math.abs(Math.log(r)) > Math.abs(Math.log(best.r)) ? { r, b, prev: sub[i - 1] } : best;
    }, { r: 1 });
    const dt = maxJ.b ? new Date(maxJ.b[0]).toISOString().slice(0, 16) : '-';
    const qv = maxJ.b ? (maxJ.b[6] / 1e6).toFixed(2) : '-';
    console.log(`  ${sym.padEnd(10)} ${iso} | worstBar=${dt} prevC=${maxJ.prev?.[4]} O=${maxJ.b?.[1]} H=${maxJ.b?.[2]} L=${maxJ.b?.[3]} C=${maxJ.b?.[4]} qv=$${qv}M (${maxJ.r.toFixed(2)}x)`);
  }
  // Check TACUSDT around 2026-08-23 to 2026-08-27
  const tac = JSON.parse(await fs.readFile(path.join(UNSEEN_K, 'TACUSDT.json'), 'utf8'));
  console.log('  TACUSDT 2026-08-23..27 daily closes:', tac.filter((b) => b[0] >= Date.UTC(2026, 7, 22) && b[0] <= Date.UTC(2026, 7, 28) && new Date(b[0]).getUTCHours() === 4).map((b) => `${new Date(b[0]).toISOString().slice(0, 10)}:C=${b[4]}/qv=$${(b[6]/1e6).toFixed(1)}M`).join(' | '));
}

async function main() {
  await inspectJumps();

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

  const symMaps = new Map(), originTag = new Map();
  const addB = (sym, bars, tag) => { if (!symMaps.has(sym)) { symMaps.set(sym, new Map()); originTag.set(sym, tag); } const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')), 'ORIG'); } catch {} }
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
      if (k15.length >= 96) addB(sym, build1hFrom15m(k15), 'ORIG');
    }
  }));
  for (const dir of H2_25_TO_26_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr), 'ORIG'); } catch {} }
  }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8')), 'UNSEEN'); } catch {} }

  const symsAll = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length >= 200) symsAll.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySym.get(sym) || new Map(), origin: originTag.get(sym) });
  }
  const btc = symsAll.find((s) => s.sym === 'BTCUSDT'), btcMap = new Map(btc.bars.map((b) => [b[0], b]));
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 11, 26); d += DAY_MS) days.push(d);
  const newAll = symsAll.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));

  // C3 (and C3 excluding TACUSDT for sanity)
  const runC3 = (list) => {
    const daily = new Map(); let lock = -1;
    const alts = list.filter((s) => s.sym !== 'BTCUSDT');
    for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 11, 26, 18) - 96 * HOUR_MS; ts += HOUR_MS) {
      if (ts < lock) continue; let active = 0; const fl = [];
      for (const s of alts) {
        if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
        const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length || s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
        let qv = 0, flat = 0; for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
        if (qv < 1_000_000 || flat >= 6) continue; active++;
        if (((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
      }
      if (active < 40 || (fl.length / active) * 100 < 15) continue;
      const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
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
        if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
      }
      const w = Math.min(0.50 / legs.length, 0.025);
      const d = Math.floor(ts / DAY_MS) * DAY_MS; daily.set(d, (daily.get(d) || 0) + (w * legs.reduce((a, x) => a + x, 0)) / 100);
      lock = ts + 96 * HOUR_MS;
    }
    return days.map((d) => daily.get(d) || 0);
  };
  const runT1 = () => {
    const prevPos = new Map(LIQUID_MAJORS.map((s) => [s, 0])), dMaps = new Map();
    for (const sym of LIQUID_MAJORS) { const s = symsAll.find((x) => x.sym === sym), dm = new Map(); if (s) for (const b of s.bars) if (new Date(b[0]).getUTCHours() === 0 && b[4] > 0) dm.set(Math.floor(b[0] / DAY_MS) * DAY_MS, b[4]); dMaps.set(sym, dm); }
    return days.map((d) => {
      let dr = 0; const slot = 1 / LIQUID_MAJORS.length;
      for (const sym of LIQUID_MAJORS) {
        const dm = dMaps.get(sym), cNow = dm.get(d), cPrev = dm.get(d - DAY_MS); if (!cNow || !cPrev) continue;
        let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) { const ck = dm.get(d - k * DAY_MS); if (ck) { sum += ck; cnt++; } }
        if (cnt < 40) { prevPos.set(sym, 0); continue; }
        let target = cPrev > sum / cnt ? 1 : 0;
        if (target > 0) { const rs = []; for (let k = 1; k <= 20; k++) { const a = dm.get(d - k * DAY_MS), b = dm.get(d - (k + 1) * DAY_MS); if (a && b) rs.push((a - b) / b); } if (rs.length >= 12) { const mu = rs.reduce((x, y) => x + y, 0) / rs.length; const sd = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) target = Math.min(1.0, 0.25 / sd); } }
        dr -= Math.abs(target - prevPos.get(sym)) * slot * 0.0005; dr += target * slot * ((cNow - cPrev) / cPrev); prevPos.set(sym, target);
      }
      return dr;
    });
  };
  const buildL1MTM = ({ f7dMax = null, kill4PauseDays = 0, slotFrac = 0.025, maxOpen = 20 }) => {
    const dIdx = new Map(days.map((d, i) => [d, i]));
    const trades = [];
    for (const s of newAll) {
      const b = s.bars, ei = 336; if (ei >= b.length || !(b[ei][1] > 0)) continue;
      let f7d = 0; for (let k = 0; k < 168; k++) f7d += s.fund.get(b[k][0]) || 0;
      if (f7dMax !== null && f7d > f7dMax) continue;
      const entry = b[ei][1], endMax = Math.min(b.length - 1, ei + 1439);
      let exitIdx = endMax, exitPrice = b[endMax][4], stopped = false;
      for (let j = ei; j <= endMax; j++) { if (((b[j][2] - entry) / entry) * 100 >= 75) { exitPrice = entry * 1.80; exitIdx = j; stopped = true; break; } }
      trades.push({ s, ei, exitIdx, entry, exitPrice, entryTs: b[ei][0], exitTs: b[exitIdx][0], stopped });
    }
    trades.sort((a, b) => a.entryTs - b.entryTs);
    const active = [], events = []; // track realized stop events for causal kill-switch
    const portDaily = new Float64Array(days.length);
    let taken = 0, skip = 0, paused = 0, consecSL = 0, pauseUntil = -1, evtPtr = 0;
    for (const t of trades) {
      // Process ONLY exits strictly <= t.entryTs (100% causal!)
      const due = [];
      while (evtPtr < events.length && events[evtPtr].exitTs <= t.entryTs) { due.push(events[evtPtr++]); }
      for (const e of due) {
        if (e.stopped) { consecSL++; if (kill4PauseDays > 0 && consecSL >= 4) { pauseUntil = Math.max(pauseUntil, e.exitTs + kill4PauseDays * DAY_MS); consecSL = 0; } }
        else consecSL = 0;
      }
      if (kill4PauseDays > 0 && t.entryTs < pauseUntil) { paused++; continue; }
      for (let k = active.length - 1; k >= 0; k--) if (active[k] <= t.entryTs) active.splice(k, 1);
      if (active.length >= maxOpen) { skip++; continue; }
      active.push(t.exitTs); taken++;
      // insert exit event sorted
      let ins = events.length; while (ins > evtPtr && events[ins - 1].exitTs > t.exitTs) ins--;
      events.splice(ins, 0, { exitTs: t.exitTs, stopped: t.stopped });

      const b = t.s.bars, halfCost = 0.003; // 0.60% RT alt+hedge / 2
      let prevP = t.entry, prevB = btcMap.get(b[t.ei][0])?.[1] || 0, curD = Math.floor(t.entryTs / DAY_MS) * DAY_MS, cf = 0, cbf = 0;
      const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) portDaily[ix] += slotFrac * v; };
      add(curD, -halfCost);
      for (let j = t.ei; j <= t.exitIdx; j++) {
        const bar = b[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
        if (d !== curD) {
          const bn = btcMap.get(bar[0])?.[1] || prevB;
          add(curD, -(bar[1] - prevP) / prevP + (prevB > 0 ? (bn - prevB) / prevB : 0) + cf + cbf);
          prevP = bar[1]; prevB = bn; curD = d; cf = 0; cbf = 0;
        }
        cf += t.s.fund.get(bar[0]) || 0; cbf += -(btc.fund.get(bar[0]) || 0);
      }
      const be = btcMap.get(b[t.exitIdx][0])?.[4] || prevB;
      add(curD, -(t.exitPrice - prevP) / prevP + (prevB > 0 ? (be - prevB) / prevB : 0) + cf + cbf - halfCost);
    }
    return { rets: Array.from(portDaily), taken, skip, paused };
  };

  const report = (nm, rets) => {
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < rets.length; i++) { eq *= Math.max(0.001, 1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + rets[i])); }
    const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
    const d6 = computeDeflatedSharpeRatio(rets, { numTrials: 600 });
    const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(((byYr.get(y) || 1) - 1) * 100 >= 0 ? '+' : '') + (((byYr.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ');
    console.log(`  ${nm.padEnd(36)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / dd).toFixed(2)} | SR:${d6.srAnn.toFixed(2)} DSR600:${(d6.dsr * 100).toFixed(1).padStart(5)}% | ${yrs}`);
  };

  console.log('\n=== 2. C3 SANITY (WITH vs WITHOUT TACUSDT) ===');
  const c3 = runC3(symsAll);
  const c3NoTac = runC3(symsAll.filter((s) => s.sym !== 'TACUSDT'));
  report('C3 ALL (697 syms)', c3);
  report('C3 excl. TACUSDT (696 syms)', c3NoTac);

  console.log('\n=== 3. L1_BASE (f7d<=+0.21% DEFAULT RATE) & PRE-REGISTERED KILL-SWITCH (4 SL -> 30d PAUSE) ===');
  const t1 = runT1();
  const l1b = buildL1MTM({ slotFrac: 0.05 });
  const l1bKill = buildL1MTM({ kill4PauseDays: 30, slotFrac: 0.05 });
  const l1c = buildL1MTM({ f7dMax: 0, slotFrac: 0.05 });
  const l1Base = buildL1MTM({ f7dMax: 0.0021, slotFrac: 0.05 });
  const l1BaseKill = buildL1MTM({ f7dMax: 0.0021, kill4PauseDays: 30, slotFrac: 0.05 });
  console.log(`  Counts: L1B=${l1b.taken}(sk=${l1b.skip}) | L1B_Kill4=${l1bKill.taken}(pa=${l1bKill.paused}) | L1C=${l1c.taken} | L1_BASE=${l1Base.taken}(sk=${l1Base.skip}) | L1_BASE_Kill4=${l1BaseKill.taken}(pa=${l1BaseKill.paused})`);

  report('L1B (unfilt, 0.5x)', l1b.rets.map((x) => x * 0.5));
  report('L1B + Kill4/30d (0.5x)', l1bKill.rets.map((x) => x * 0.5));
  report('L1C (f7d<=0%, 0.5x)', l1c.rets.map((x) => x * 0.5));
  report('L1_BASE (f7d<=+0.21%, 0.5x)', l1Base.rets.map((x) => x * 0.5));
  report('L1_BASE + Kill4/30d (0.5x)', l1BaseKill.rets.map((x) => x * 0.5));

  console.log('\n=== 4. FINAL SHOWDOWN: DUAL vs TRI (ALL 697 SYMS, STRICT <=1.0x EQ BUDGET) ===');
  report('DUAL: C3 + 0.5x T1', c3.map((r, i) => r + 0.5 * t1[i]));
  report('DUAL (excl TACUSDT)', c3NoTac.map((r, i) => r + 0.5 * t1[i]));
  report('TRI 1/3 (L1B unfilt)', c3.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1b.rets[i]));
  report('TRI 1/3 (L1B + Kill4)', c3.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1bKill.rets[i]));
  report('TRI 1/3 (L1C f7d<=0%)', c3.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1c.rets[i]));
  report('TRI 1/3 (L1_BASE f7d<=+0.21%)', c3.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1Base.rets[i]));
  report('TRI 1/3 (L1_BASE + Kill4)', c3.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1BaseKill.rets[i]));
  report('TRI 1/3 (L1_BASE, excl TACUSDT)', c3NoTac.map((r, i) => (2 / 3) * r + (1 / 3) * t1[i] + (1 / 3) * l1Base.rets[i]));
}

main().catch((e) => { console.error(e); process.exit(1); });
