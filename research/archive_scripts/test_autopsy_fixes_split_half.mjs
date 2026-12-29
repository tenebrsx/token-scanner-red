/**
 * AUTOPSY-DERIVED STRUCTURAL FIX VERIFICATION (SPLIT-HALF: 2021-2023 vs 2024-2026, M=770)
 *
 * Tests ONLY the 4 clean, structural fixes revealed by `forensic_wins_losses_4sleeves.mjs`:
 *   1. C3 Basket-Level 24h Thesis-Fail Exit (vs hold 96h)
 *   2. T1 SMA50 Hysteresis / Confirm-Days Whipsaw Reduction (+ Spot vs Perp funding note)
 *   3. RM50 Short-Squeeze Elimination:
 *        - Long Top-10 ResMom vs SHORT BTC (1.0x & beta-matched — zero alt short-squeeze!)
 *        - L/S RM50 with tighter SL+30% vs SL+60%
 *        - 7-day staggered daily tranches (cuts weekday luck + smooths squeeze spikes!)
 *   4. L1_BASE erratic-funding filter (`f7d hourly std <= median/5bps`) check across 21-24/25/26
 *
 * Plus updated portfolio comparison (`DUAL`, `TRI`, `QUAD`) ONLY using fixes that win BOTH halves!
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
const H1_25_ZIP_DIRS = ['/Users/tenebrisx/token_scanner_cache/btc_2025_h1', '/Users/tenebrisx/token_scanner_cache/eth_2025_h1', '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips', '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips', '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'];
const H2_25_TO_26_VAULTS = ['/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2', '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1', '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos', '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'];
const STABLES = new Set(['USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT', 'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT']);
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];

function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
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
function isSeamDate(ts) { return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)].some((s) => Math.abs(ts - s) < 2 * DAY_MS); }
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };
const pearson = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };

function rep(nm, rets, days, startIdx = 0) {
  const arr = rets.slice(startIdx), ds = days.slice(startIdx);
  let eq = 10_000, pk = 10_000, dd = 0, uw = 0, mUw = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq >= pk) { pk = eq; uw = 0; } else { uw++; mUw = Math.max(mUw, uw); } dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(ds[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: 770 });
  const rA = arr.filter((_, i) => new Date(ds[i]).getUTCFullYear() <= 2023);
  const rB = arr.filter((_, i) => new Date(ds[i]).getUTCFullYear() >= 2024);
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn;
  const srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / Math.max(0.1, dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (21-23:${srA.toFixed(2)} 24-26:${srB.toFixed(2)}) DSR770:${(d.dsr * 100).toFixed(1).padStart(5)}%`);
  console.log(`      ${yrs}`);
}

async function main() {
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map(), originTag = new Map();
  const addB = (sym, bars, tag) => { if (!symMaps.has(sym)) { symMaps.set(sym, new Map()); originTag.set(sym, tag); } const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8')), 'ORIG'); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(sym, build1hFrom15m(k15), 'ORIG'); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr), 'ORIG'); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8')), 'UNSEEN'); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, symsH = [], dPanel = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length < 200) continue;
    const fm = bySymF.get(sym) || new Map();
    symsH.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fm, origin: originTag.get(sym) });
    const dm = new Map();
    for (const b of bars) {
      const d = Math.floor(b[0] / DAY_MS) * DAY_MS;
      let r = dm.get(d); if (!r) { r = { c: -1, h: -1e12, qv: 0, f: 0, flat: 0, n: 0, lastTs: -1 }; dm.set(d, r); }
      r.qv += b[6] || 0; if (b[2] > r.h) r.h = b[2]; if (b[2] === b[3]) r.flat++; r.n++;
      if (b[0] >= r.lastTs && b[4] > 0) { r.lastTs = b[0]; r.c = b[4]; }
      const fr = fm.get(b[0]); if (fr) r.f += fr;
    }
    const c = new Float64Array(D).fill(NaN), hi = new Float64Array(D), qv = new Float64Array(D), fund = new Float64Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++; }
      else if (r && r.c > 0) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; }
    }
    if (valid >= 30) dPanel.push({ sym, c, hi, qv, fund, ok, firstIdx });
  }
  const btcH = symsH.find((s) => s.sym === 'BTCUSDT'), btcMap = new Map(btcH.bars.map((b) => [b[0], b]));
  const btcD = dPanel.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btcD.c[i] > 0 && btcD.c[i - 1] > 0) btcR[i] = (btcD.c[i] - btcD.c[i - 1]) / btcD.c[i - 1];
  const s0 = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));

  // ---------- 1. C3 BASKET-LEVEL 24h THESIS-FAIL EXIT ----------
  console.log('=== 1. C3 BASKET-LEVEL 24h THESIS-FAIL EXIT (vs hold 96h, zero look-ahead!) ===');
  const runC3 = (fail24hPct = null) => {
    const daily = new Map(); let lock = -1, cuts = 0;
    const altsH = symsH.filter((s) => s.sym !== 'BTCUSDT');
    for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
      if (ts < lock) continue; let active = 0; const fl = [];
      for (const s of altsH) {
        if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
        const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length || s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
        let qv = 0, flat = 0; for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
        if (qv < 1_000_000 || flat >= 6) continue; active++;
        if (((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100 <= -15) fl.push({ s, i, qv, g: s.bars[i][4] > s.bars[i][1] });
      }
      if (active < 40 || (fl.length / active) * 100 < 15) continue;
      const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
      const calcLegs = (hh) => {
        const legs = [];
        for (const c of cand) {
          const leg = (md) => {
            let ei = c.i + 1;
            if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; ei = fd; }
            if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
            const end = Math.min(c.s.bars.length - 1, ei + hh - 1);
            let f = 0; for (let j = ei; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
            return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 + f - 0.20);
          };
          const a = leg('PURE'), b = leg('GREEN');
          if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
        }
        const w = Math.min(0.50 / legs.length, 0.025);
        return w * legs.reduce((a, x) => a + x, 0);
      };
      let epPct = calcLegs(96), holdUsed = 96;
      if (fail24hPct !== null) {
        // Strictly check realized basket PnL at +24h close (exact execution exit at +24h!)
        const p24 = calcLegs(24);
        if (p24 <= fail24hPct) { epPct = p24; holdUsed = 24; cuts++; }
      }
      const d = Math.floor(ts / DAY_MS) * DAY_MS;
      daily.set(d, (daily.get(d) || 0) + epPct / 100);
      lock = ts + holdUsed * HOUR_MS;
    }
    return { rets: days.map((d) => daily.get(d) || 0), cuts };
  };
  const c3Base = runC3(null);
  const c3Cut1 = runC3(-1);
  const c3Cut2 = runC3(-2);
  const c3Cut3 = runC3(-3);
  rep('C3 Base (96h, no exit)', c3Base.rets, days, s0);
  rep(`C3 24h-fail <=-1% (cuts=${c3Cut1.cuts})`, c3Cut1.rets, days, s0);
  rep(`C3 24h-fail <=-2% (cuts=${c3Cut2.cuts})`, c3Cut2.rets, days, s0);
  rep(`C3 24h-fail <=-3% (cuts=${c3Cut3.cuts})`, c3Cut3.rets, days, s0);

  // ---------- 2. T1 WHIPSAW FIX (HYSTERESIS BAND & CONFIRM DAYS, + SPOT) ----------
  console.log('\n=== 2. T1 WHIPSAW FIX (HYSTERESIS, CONFIRM DAYS, & SPOT FUNDING CHECK!) ===');
  const runT1 = ({ band = 0, confirm = 1, spot = false } = {}) => {
    const prev = new Float64Array(LIQUID_MAJORS.length), state = new Uint8Array(LIQUID_MAJORS.length), streak = new Int32Array(LIQUID_MAJORS.length);
    const mSyms = LIQUID_MAJORS.map((nm) => dPanel.find((s) => s.sym === nm));
    let entries = 0;
    const rets = days.map((_, i) => {
      if (i < 51) return 0; let dr = 0;
      for (let m = 0; m < mSyms.length; m++) {
        const s = mSyms[m]; if (!s || !(s.c[i] > 0 && s.c[i - 1] > 0)) continue;
        let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (s.c[i - k] > 0) { sum += s.c[i - k]; cnt++; }
        if (cnt < 40) continue; const sma = sum / cnt;
        if (state[m] === 0) {
          if (s.c[i - 1] > sma * (1 + band)) { streak[m]++; if (streak[m] >= confirm) { state[m] = 1; streak[m] = 0; entries++; } } else streak[m] = 0;
        } else {
          if (s.c[i - 1] < sma * (1 - band)) { streak[m]++; if (streak[m] >= confirm) { state[m] = 0; streak[m] = 0; } } else streak[m] = 0;
        }
        let tgt = state[m];
        if (tgt > 0) { const rs = []; for (let k = 1; k <= 20; k++) if (s.c[i - k] > 0 && s.c[i - k - 1] > 0) rs.push((s.c[i - k] - s.c[i - k - 1]) / s.c[i - k - 1]); if (rs.length >= 12) { const mu = mean(rs), sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); } }
        dr -= Math.abs(tgt - prev[m]) * 0.1 * (spot ? 0.0010 : 0.0005);
        dr += tgt * 0.1 * (((s.c[i] - s.c[i - 1]) / s.c[i - 1]) - (spot ? 0 : s.fund[i]));
        prev[m] = tgt;
      }
      return dr;
    });
    return { rets, entries };
  };
  const t1B = runT1();
  const t1H2 = runT1({ band: 0.02 });
  const t1H3 = runT1({ band: 0.03 });
  const t1H5 = runT1({ band: 0.05 });
  const t1C2 = runT1({ confirm: 2 });
  const t1C3 = runT1({ confirm: 3 });
  const t1Spot = runT1({ spot: true });
  rep(`T1 Base Perp (ent=${t1B.entries})`, t1B.rets, days, s0);
  rep(`T1 Band +-2% (ent=${t1H2.entries})`, t1H2.rets, days, s0);
  rep(`T1 Band +-3% (ent=${t1H3.entries})`, t1H3.rets, days, s0);
  rep(`T1 Band +-5% (ent=${t1H5.entries})`, t1H5.rets, days, s0);
  rep(`T1 Confirm 2d (ent=${t1C2.entries})`, t1C2.rets, days, s0);
  rep(`T1 Confirm 3d (ent=${t1C3.entries})`, t1C3.rets, days, s0);
  rep(`T1 SPOT (no fund, 20bp RT)`, t1Spot.rets, days, s0);

  // ---------- 3. RM50 SHORT-SQUEEZE FIX (BTC-HEDGED LONG vs STAGGERED 7-TRANCHE L/S!) ----------
  console.log('\n=== 3. RM50 SHORT-SQUEEZE FIX (LONG-ONLY vs SHORT BTC, SL+30/60%, & 7-TRANCHE STAGGER!) ===');
  const runRM = ({ mode = 'LS', slPct = 60, offset = 0, hedgeScale = 1.0 } = {}) => {
    const daily = new Float64Array(D); let prevW = new Map();
    for (let i = Math.max(92, s0) + offset; i + 7 < D; i += 7) {
      const cands = [];
      for (const s of dPanel) {
        if (s.sym === 'BTCUSDT' || i - s.firstIdx < 14 || !s.ok[i] || s.qv[i] < 15e6 || !(s.c[i] > 0)) continue;
        const beta = rollBeta(s.c, btcR, i, 30); if (!Number.isFinite(beta)) continue;
        const sig = retRange(s.c, i - 21, i - 2) - beta * retRange(btcD.c, i - 21, i - 2);
        if (!Number.isFinite(sig)) continue;
        let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
        cands.push({ s, sig, qv7, beta });
      }
      cands.sort((a, b) => b.qv7 - a.qv7);
      const pool = cands.slice(0, 50); if (pool.length < 15) continue;
      pool.sort((a, b) => a.sig - b.sig);
      const k = Math.max(3, Math.floor(pool.length * 0.2));
      const shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
      const newW = new Map();
      for (const x of longs) newW.set(x.s.sym, +0.5 / longs.length);
      if (mode === 'LS') {
        for (const x of shorts) newW.set(x.s.sym, -0.5 / shorts.length);
      } else if (mode === 'LONG_VS_BTC') {
        const avgBeta = Math.max(0.5, Math.min(2.0, mean(longs.map((x) => x.beta))));
        newW.set('BTCUSDT', -0.5 * (hedgeScale === 'BETA' ? avgBeta : hedgeScale));
      }
      let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
      daily[i] -= turn * 0.0007;
      for (const [sym, w] of newW) {
        const s = sym === 'BTCUSDT' ? btcD : pool.find((x) => x.s.sym === sym)?.s; if (!s) continue;
        let cumRaw = 0, alive = true; const eP = s.c[i];
        for (let d = i + 1; d <= i + 7; d++) {
          if (!alive) continue;
          if (slPct !== null && sym !== 'BTCUSDT' && w < 0 && s.hi[d] >= eP * (1 + slPct / 100)) {
            const dr = Math.abs(w) * (-((slPct + 5) / 100) - cumRaw); daily[d] += dr; alive = false; continue;
          }
          if (sym !== 'BTCUSDT' && w < 0 && s.hi[d] >= eP * 1.90) {
            const dr = Math.abs(w) * Math.min(0, -1.0 - cumRaw); daily[d] += dr; alive = false; continue;
          }
          const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
          let step = w > 0 ? (r - s.fund[d]) : -(r - s.fund[d]);
          if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
          cumRaw += step; daily[d] += Math.abs(w) * step;
        }
      }
      prevW = newW;
    }
    return Array.from(daily);
  };
  const rmLS60 = runRM({ mode: 'LS', slPct: 60 });
  const rmLS30 = runRM({ mode: 'LS', slPct: 30 });
  const rmBTC1 = runRM({ mode: 'LONG_VS_BTC', hedgeScale: 1.0 });
  const rmBTCb = runRM({ mode: 'LONG_VS_BTC', hedgeScale: 'BETA' });
  // 7-tranche staggered daily blend (1/7 capital each weekday, 0 luck!)
  const rmStag = new Float64Array(D);
  const rmBtcStag = new Float64Array(D);
  for (let off = 0; off < 7; off++) {
    const a = runRM({ mode: 'LS', slPct: 60, offset: off });
    const b = runRM({ mode: 'LONG_VS_BTC', hedgeScale: 1.0, offset: off });
    for (let i = 0; i < D; i++) { rmStag[i] += a[i] / 7; rmBtcStag[i] += b[i] / 7; }
  }
  rep('RM50 L/S SL+60% (wk0)', rmLS60, days, s0);
  rep('RM50 L/S SL+30% (wk0)', rmLS30, days, s0);
  rep('RM50 L/S SL+60% (7-TRANCHE!)', Array.from(rmStag), days, s0);
  rep('RM50 LONG vs 1x BTC (wk0)', rmBTC1, days, s0);
  rep('RM50 LONG vs Beta BTC (wk0)', rmBTCb, days, s0);
  rep('RM50 LONG vs 1x BTC (7-TRANCHE!)', Array.from(rmBtcStag), days, s0);

  // ---------- 4. L1_BASE FUNDING-STD CHECK ----------
  console.log('\n=== 4. L1_BASE FUNDING-VOLATILITY CHECK (f7d hourly std <= 4 bps vs all L1_BASE) ===');
  const newAll = symsH.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));
  const testL1 = (maxStdBps) => {
    const rows = [];
    for (const s of newAll) {
      const b = s.bars, ei = 336; if (ei >= b.length || !(b[ei][1] > 0)) continue;
      let f7d = 0, fa = []; for (let k = 0; k < 168; k++) { const fr = s.fund.get(b[k][0]) || 0; f7d += fr; fa.push(fr); }
      if (f7d > 0.0021) continue;
      const fm = mean(fa), fStd = Math.sqrt(mean(fa.map((x) => (x - fm) ** 2))) * 10000;
      if (maxStdBps !== null && fStd > maxStdBps) continue;
      const entry = b[ei][1], endMax = Math.min(b.length - 1, ei + 1439);
      let exitIdx = endMax, exitPrice = b[endMax][4], fp = 0;
      for (let j = ei; j <= endMax; j++) { fp += (s.fund.get(b[j][0]) || 0) * 100; if (((b[j][2] - entry) / entry) * 100 >= 75) { exitPrice = entry * 1.80; exitIdx = j; break; } }
      const b0 = btcMap.get(b[ei][0]), b1 = btcMap.get(b[exitIdx][0]);
      const h = b0 && b1 ? ((b1[4] - b0[1]) / b0[1]) * 100 : 0;
      rows.push({ yr: new Date(b[ei][0]).getUTCFullYear(), net: ((entry - exitPrice) / entry) * 100 + fp + h - 0.60 });
    }
    const stat = (arr) => { const gp = arr.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0), gl = Math.abs(arr.filter((x) => x.net < 0).reduce((a, x) => a + x.net, 0)); return `${mean(arr.map((x) => x.net)).toFixed(1)}%/PF${(gp / Math.max(1e-9, gl)).toFixed(2)}(${arr.length})`; };
    console.log(`  maxFStd=${String(maxStdBps ?? 'NONE').padEnd(5)} | ALL:${stat(rows)} | 21-24:${stat(rows.filter((x) => x.yr <= 2024))} | 25:${stat(rows.filter((x) => x.yr === 2025))} | 26:${stat(rows.filter((x) => x.yr === 2026))}`);
  };
  testL1(null); testL1(6); testL1(4); testL1(3);

  // ---------- 5. COMBINED PORTFOLIOS (7-TRANCHE STAGGERED `RM50`!) ----------
  console.log('\n=== 5. CLEAN COMBINED PORTFOLIOS (ZERO WEEKDAY LUCK: 7-TRANCHE STAGGERED RM50!, M=770) ===');
  console.log(`  rho(C3, RM50_7T)      = ${pearson(c3Base.rets.slice(s0), Array.from(rmStag).slice(s0)).toFixed(4)}`);
  console.log(`  rho(T1, RM50_7T)      = ${pearson(t1B.rets.slice(s0), Array.from(rmStag).slice(s0)).toFixed(4)}`);
  console.log(`  rho(C3, RM50_BTC_7T)  = ${pearson(c3Base.rets.slice(s0), Array.from(rmBtcStag).slice(s0)).toFixed(4)}`);
  console.log(`  rho(T1, RM50_BTC_7T)  = ${pearson(t1B.rets.slice(s0), Array.from(rmBtcStag).slice(s0)).toFixed(4)}`);
  rep('DUAL: C3 + 0.5x T1 (base)', days.map((_, i) => c3Base.rets[i] + 0.5 * t1B.rets[i]), days, s0);
  rep('TRI: C3 + T1 + RM50_7T', days.map((_, i) => (2 / 3) * c3Base.rets[i] + (1 / 3) * t1B.rets[i] + (1 / 3) * rmStag[i]), days, s0);
  rep('TRI: C3 + T1 + RM50_BTC_7T', days.map((_, i) => (2 / 3) * c3Base.rets[i] + (1 / 3) * t1B.rets[i] + (1 / 3) * rmBtcStag[i]), days, s0);
  rep('TRI: C3 + T1_H2 + RM50_7T', days.map((_, i) => (2 / 3) * c3Base.rets[i] + (1 / 3) * t1H2.rets[i] + (1 / 3) * rmStag[i]), days, s0);
  rep('TRI: C3_cut2 + T1_H2 + RM50_7T', days.map((_, i) => (2 / 3) * c3Cut2.rets[i] + (1 / 3) * t1H2.rets[i] + (1 / 3) * rmStag[i]), days, s0);
  rep('TRI: C3_cut2 + T1_SPOT + RM50_7T', days.map((_, i) => (2 / 3) * c3Cut2.rets[i] + (1 / 3) * t1Spot.rets[i] + (1 / 3) * rmStag[i]), days, s0);
}

main().catch((e) => { console.error(e); process.exit(1); });
