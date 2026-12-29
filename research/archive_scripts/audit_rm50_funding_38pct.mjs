/**
 * MANDATORY PARANOID AUDIT: WHERE DID `RM50_7T` `+38.1% (2025)` & `+26.3% (2026)` FUNDING COME FROM?!
 *   1. Split LONG-leg funding vs SHORT-leg funding by year (2021..2026)
 *   2. Print Top 15 single (sym, week, side) funding events & raw rate sanity check
 *   3. Check `RM50_7T` PRICE-ONLY (0% funding!) across 2021..2026
 *   4. Confirm ZERO double-counting from overlapping vaults (check `funding` timestamps per coin/day!)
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
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };

async function main() {
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(sym, build1hFrom15m(k15)); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'))); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, dPanel = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length < 200) continue;
    const fm = bySymF.get(sym) || new Map();
    const dm = new Map();
    for (const b of bars) {
      const d = Math.floor(b[0] / DAY_MS) * DAY_MS;
      let r = dm.get(d); if (!r) { r = { c: -1, h: -1e12, qv: 0, f: 0, fCnt: 0, flat: 0, n: 0, lastTs: -1 }; dm.set(d, r); }
      r.qv += b[6] || 0; if (b[2] > r.h) r.h = b[2]; if (b[2] === b[3]) r.flat++; r.n++;
      if (b[0] >= r.lastTs && b[4] > 0) { r.lastTs = b[0]; r.c = b[4]; }
      const fr = fm.get(b[0]); if (fr) { r.f += fr; r.fCnt++; }
    }
    const c = new Float64Array(D).fill(NaN), hi = new Float64Array(D), qv = new Float64Array(D), fund = new Float64Array(D), fCnt = new Uint8Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; fCnt[i] = r.fCnt; ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++; }
      else if (r && r.c > 0) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; fCnt[i] = r.fCnt; }
    }
    if (valid >= 30) dPanel.push({ sym, c, hi, qv, fund, fCnt, ok, firstIdx });
  }
  const btcD = dPanel.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btcD.c[i] > 0 && btcD.c[i - 1] > 0) btcR[i] = (btcD.c[i] - btcD.c[i - 1]) / btcD.c[i - 1];
  const s0 = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));

  // Run exact RM50_7T tracking LONG fund, SHORT fund, PRICE-ONLY equity, and Top 15 (sym, day) funding prints!
  const dailyAll = new Float64Array(D), dailyPriceOnly = new Float64Array(D);
  const fLongYr = new Map(), fShortYr = new Map(), pLongYr = new Map(), pShortYr = new Map();
  const topEvents = [];
  for (let off = 0; off < 7; off++) {
    let prevW = new Map();
    for (let i = Math.max(92, s0) + off; i + 7 < D; i += 7) {
      const cands = [];
      for (const s of dPanel) {
        if (s.sym === 'BTCUSDT' || i - s.firstIdx < 14 || !s.ok[i] || s.qv[i] < 15e6 || !(s.c[i] > 0)) continue;
        const beta = rollBeta(s.c, btcR, i, 30); if (!Number.isFinite(beta)) continue;
        const sig = retRange(s.c, i - 21, i - 2) - beta * retRange(btcD.c, i - 21, i - 2);
        if (!Number.isFinite(sig)) continue;
        let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
        cands.push({ s, sig, qv7 });
      }
      cands.sort((a, b) => b.qv7 - a.qv7);
      const pool = cands.slice(0, 50); if (pool.length < 15) continue;
      pool.sort((a, b) => a.sig - b.sig);
      const k = Math.max(3, Math.floor(pool.length * 0.2));
      const newW = new Map();
      for (const x of pool.slice(pool.length - k)) newW.set(x.s.sym, +0.5 / k);
      for (const x of pool.slice(0, k)) newW.set(x.s.sym, -0.5 / k);
      let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
      dailyAll[i] -= (turn * 0.0007) / 7; dailyPriceOnly[i] -= (turn * 0.0007) / 7;
      for (const [sym, w] of newW) {
        const s = pool.find((x) => x.s.sym === sym)?.s; if (!s) continue;
        let cumRaw = 0, alive = true; const eP = s.c[i];
        for (let d = i + 1; d <= i + 7; d++) {
          if (!alive) continue;
          if (w < 0 && s.hi[d] >= eP * 1.60) {
            const dr = (Math.abs(w) / 7) * (-0.65 - cumRaw);
            dailyAll[d] += dr; dailyPriceOnly[d] += dr; alive = false; continue;
          }
          const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
          const pRaw = w > 0 ? r : -r;
          const fRaw = w > 0 ? -s.fund[d] : s.fund[d];
          const yr = new Date(days[d]).getUTCFullYear();
          if (w > 0) { fLongYr.set(yr, (fLongYr.get(yr) || 0) + (Math.abs(w) / 7) * fRaw * 100); pLongYr.set(yr, (pLongYr.get(yr) || 0) + (Math.abs(w) / 7) * pRaw * 100); }
          else { fShortYr.set(yr, (fShortYr.get(yr) || 0) + (Math.abs(w) / 7) * fRaw * 100); pShortYr.set(yr, (pShortYr.get(yr) || 0) + (Math.abs(w) / 7) * pRaw * 100); }
          if (off === 0 && Math.abs(s.fund[d]) >= 0.02) topEvents.push({ sym, dt: new Date(days[d]).toISOString().slice(0, 10), side: w > 0 ? 'LONG' : 'SHORT', rawFundPct: s.fund[d] * 100, cnt: s.fCnt[d], earnedPct: fRaw * 100 });
          let step = pRaw + fRaw;
          if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
          cumRaw += step;
          dailyAll[d] += (Math.abs(w) / 7) * step;
          dailyPriceOnly[d] += (Math.abs(w) / 7) * pRaw;
        }
      }
      prevW = newW;
    }
  }

  console.log('=== 1. YEARLY DECOMPOSITION: PRICE PNL vs FUNDING PNL (PORTFOLIO % SUM, RM50_7T) ===');
  for (const y of [2021, 2022, 2023, 2024, 2025, 2026]) {
    console.log(`  ${y} | PRICE L=${(pLongYr.get(y)||0).toFixed(1).padStart(6)}% S=${(pShortYr.get(y)||0).toFixed(1).padStart(6)}% | FUND L=${(fLongYr.get(y)||0).toFixed(1).padStart(5)}% S=${(fShortYr.get(y)||0).toFixed(1).padStart(5)}% | TOT_FUND=${(((fLongYr.get(y)||0)+(fShortYr.get(y)||0))).toFixed(1)}%`);
  }

  console.log('\n=== 2. RM50_7T WITH EXACT FUNDING vs PRICE-ONLY (0% FUNDING!) ===');
  for (const [nm, arr] of [['RM50_7T (with exact funding)', dailyAll], ['RM50_7T (PRICE-ONLY, 0 fund)', dailyPriceOnly]]) {
    const sl = Array.from(arr.slice(s0));
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < sl.length; i++) { eq *= Math.max(0.001, 1 + sl[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(days[s0 + i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + sl[i])); }
    const sr = computeDeflatedSharpeRatio(sl, { numTrials: 795 });
    const yStr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(((byYr.get(y)||1)-1)*100>=0?'+':'')+(((byYr.get(y)||1)-1)*100).toFixed(0)}%`).join(' ');
    console.log(`  ${nm.padEnd(30)} | $${eq.toFixed(0).padStart(6)} DD:${dd.toFixed(1)}% SR:${sr.srAnn.toFixed(2)} DSR795:${(sr.dsr*100).toFixed(1)}% | ${yStr}`);
  }

  console.log('\n=== 3. TOP 15 SINGLE (SYM, DAY) FUNDING EVENTS (tranche 0, |dayFund|>=2%!) ===');
  topEvents.sort((a, b) => Math.abs(b.rawFundPct) - Math.abs(a.rawFundPct));
  for (const e of topEvents.slice(0, 15)) {
    console.log(`  ${e.dt} ${e.sym.padEnd(14)} ${e.side.padEnd(5)} | dayFund=${e.rawFundPct.toFixed(2)}% (settlements=${e.cnt}) | earned=${e.earnedPct >= 0 ? '+' : ''}${e.earnedPct.toFixed(2)}%`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
