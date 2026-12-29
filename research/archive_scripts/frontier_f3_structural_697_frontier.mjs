/**
 * FRONTIER F3: STRUCTURAL CEILING TESTS ON FULL 697-SYMBOL ZERO-SURVIVORSHIP ARCHIVE (2021-2026)
 *
 * Tests genuinely distinct, textbook structural upgrades (NO arbitrary grid-fitting!):
 *   1. RM50_7T Base (21d skip 2d, eq-weight 10L/10S, SL+60%+5gap, 7 staggered tranches)
 *   2. RM50_IR (Information-Ratio / Residual-Sharpe Momentum: sum(eps)/std(eps)!)
 *   3. RM50_MULTI (Parameter-Free Horizon Ensemble: avg z of {14d, 21d, 28d, 42d}!)
 *   4. RM50_IVOL_W (Inverse-Volatility 1/σ_30d leg weights inside Top/Bot 20%!)
 *   5. RM50_BETA_N (Exact Beta-Neutral scaling: L/S weights adjusted for port beta = 0 vs BTC!)
 *   6. RM50_RANK_LIN (Linear z-rank weighting across ALL 50 coins!)
 *   7. RM50_SKIP_NEGF_SHORT (Skip shorting coins with 3d funding <= -0.50% — stops suicide short squeezes!)
 *   8. RM50_SEMI_VAR (Barndorff-Nielsen Signed Realized Semivariance RS+ - RS-!)
 *   9. RM50_DOWNSIDE_BETA (Ang-Chen-Xing 2006 RFS: β- minus β+!)
 *  10. RM50_VOL_MOM (Dollar-Volume-Trend / Liquidity-Adjusted Momentum!)
 *  11. RM50_CONCENTRATED check: N20 vs N30 vs N40 vs N50 (is N30-35 smooth or peaky?)
 *  12. RM50_RES_VT (25% / 35% internal vol targeting on RM50_7T!)
 *  13. RM50_SPOT_RES (Residual momentum on Top-50 vs BTC-hedged LONG ONLY)
 *  14. Portfolio comparison vs TRI (C3 + T1_SPOT + RM50_7T, <=1.0x eq budget, DSR830!)
 *
 * Every test split-half checked: 2021-2023 vs 2024-2026!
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
    out.push([ts, +c[1], +c[2], +c[3], +c[4], +c[5], +c[7]]);
  }
  return out;
}
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i]-ma)*(b[i]-mb); da += (a[i]-ma)**2; db += (b[i]-mb)**2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };

function rollBetaAndResid(c, btcR, endI, len = 30) {
  const xs = [], ys = [];
  for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push(c[k] / c[k - 1] - 1); }
  if (xs.length < Math.floor(len * 0.7)) return null;
  const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0;
  for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; }
  const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
  const eps = ys.map((y, k) => y - beta * xs[k]);
  return { beta, eps, vol: std(ys) };
}

function rep(nm, rets, days, startIdx, mTrials = 840) {
  const arr = rets.slice(startIdx), ds = days.slice(startIdx);
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(ds[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: mTrials });
  const rA = arr.filter((_, i) => new Date(ds[i]).getUTCFullYear() <= 2023);
  const rB = arr.filter((_, i) => new Date(ds[i]).getUTCFullYear() >= 2024);
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn;
  const srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map(y => `${String(y).slice(2)}:${byYr.has(y) ? (((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)) : '-'}`).join(' ');
  console.log(`  ${nm.padEnd(30)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, srA, srB, dsr: d.dsr * 100 };
}

async function main() {
  console.log('=== FRONTIER F3: Loading full 697-symbol zero-survivorship archive ===');
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(sym, build1hFrom15m(k15)); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addB(sym, build1hFrom15m(arr)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addB(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'))); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, symsH = [], dPanel = [];
  for (const [sym, m] of symMaps.entries()) {
    const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(sym);
    if (bars.length < 200) continue;
    const fm = bySymF.get(sym) || new Map();
    symsH.push({ sym, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: fm });
    const dm = new Map();
    for (const b of bars) {
      const d = Math.floor(b[0] / DAY_MS) * DAY_MS;
      let r = dm.get(d); if (!r) { r = { c: -1, h: -1e12, qv: 0, f: 0, flat: 0, n: 0, lastTs: -1, rsP: 0, rsN: 0 }; dm.set(d, r); }
      r.qv += b[6] || 0; if (b[2] > r.h) r.h = b[2]; if (b[2] === b[3]) r.flat++; r.n++;
      if (b[1] > 0 && b[4] > 0) { const lr = Math.log(b[4] / b[1]); if (lr > 0) r.rsP += lr * lr; else r.rsN += lr * lr; }
      if (b[0] >= r.lastTs && b[4] > 0) { r.lastTs = b[0]; r.c = b[4]; }
      const fr = fm.get(b[0]); if (fr) r.f += fr;
    }
    const c = new Float64Array(D).fill(NaN), hi = new Float64Array(D), qv = new Float64Array(D), fund = new Float64Array(D), rsDiff = new Float64Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) {
        c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f;
        rsDiff[i] = (r.rsP + r.rsN) > 0 ? (r.rsP - r.rsN) / (r.rsP + r.rsN) : 0;
        ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++;
      } else if (r && r.c > 0) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; }
    }
    if (valid >= 30) dPanel.push({ sym, c, hi, qv, fund, rsDiff, ok, firstIdx });
  }
  const btcD = dPanel.find(s => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(D); for (let i = 1; i < D; i++) if (btcD.c[i] > 0 && btcD.c[i - 1] > 0) btcR[i] = btcD.c[i] / btcD.c[i - 1] - 1;
  const s0 = days.findIndex(d => d >= Date.UTC(2021, 3, 1));
  const altsD = dPanel.filter(s => s.sym !== 'BTCUSDT');
  console.log(`Loaded ${dPanel.length} daily perps (${D} days, s0=${new Date(days[s0]).toISOString().slice(0,10)})`);

  // Fast 7-tranche daily-staggered cross-sectional simulator (exact SL+60%+5gap, exact |Δw| 7bp/side fee, exact funding!)
  function run7T(label, scoreFn, { topN = 50, qFrac = 0.2, weightMode = 'EQ', skipNegFShort = null, oneWayFee = 0.0007, slPct = 0.60, gap = 0.05, vtPct = null, holdD = 7 } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D);
    const prevW = new Map();
    const symById = new Map(altsD.map(s => [s.sym, s]));
    const eqHist = [];
    for (let i = Math.max(45, s0 - 20); i < D; i++) {
      // Mark active tranches from yesterday -> today (day i)
      let rawDay = 0;
      const curW = new Map();
      for (const tr of tranches) {
        for (const leg of tr) {
          if (leg.closed) continue;
          const s = symById.get(leg.sym);
          const p0 = s.c[i - 1], p1 = s.c[i], hi = s.hi[i];
          if (!(p0 > 0)) continue;
          const fr = s.fund[i] || 0;
          if (leg.w < 0 && hi > 0 && hi >= leg.entry * (1 + slPct)) {
            // Stop hit intra-day! Fill at max(entry*(1+sl+gap), open/prev) conservatively
            const fill = Math.max(leg.entry * (1 + slPct + gap), p0);
            rawDay += leg.w * (fill / p0 - 1) + (-leg.w * fr);
            leg.closed = true;
          } else if (p1 > 0) {
            rawDay += leg.w * (p1 / p0 - 1) + (-leg.w * fr);
            curW.set(leg.sym, (curW.get(leg.sym) || 0) + leg.w);
          }
        }
      }
      // Rotate tranche at close of day i (executes tomorrow i+1 — zero lookahead!)
      const slot = i % holdD;
      // Compute eligible Top-N pool strictly <= i
      const pool = [];
      for (const s of altsD) {
        if (!s.ok[i] || i - s.firstIdx < 14 || s.qv[i] < 15_000_000) continue;
        let q7 = 0; for (let k = i - 6; k <= i; k++) q7 += s.qv[k] || 0;
        const sc = scoreFn(s, i);
        if (!sc || !Number.isFinite(sc.score)) continue;
        pool.push({ s, q7, ...sc });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN);
      const nextTr = [];
      if (top.length >= 10) {
        top.sort((a, b) => a.score - b.score);
        if (weightMode === 'RANK_LIN') {
          const scores = top.map(x => x.score), ms = mean(scores), sd = std(scores) || 1;
          const zs = scores.map(z => Math.max(-3, Math.min(3, (z - ms) / sd)));
          const mz = mean(zs);
          const cent = zs.map(z => z - mz);
          const posSum = cent.filter(z => z > 0).reduce((a, b) => a + b, 0) || 1;
          const negSum = Math.abs(cent.filter(z => z < 0).reduce((a, b) => a + b, 0)) || 1;
          for (let j = 0; j < top.length; j++) {
            const w = cent[j] >= 0 ? (0.5 / holdD) * (cent[j] / posSum) : -(0.5 / holdD) * (Math.abs(cent[j]) / negSum);
            if (Math.abs(w) > 1e-4) nextTr.push({ sym: top[j].s.sym, w, entry: top[j].s.c[i], closed: false });
          }
        } else {
          const k = Math.max(2, Math.floor(top.length * qFrac));
          let shorts = top.slice(0, k);
          if (skipNegFShort !== null) {
            shorts = top.filter(x => {
              let f3 = 0; for (let d = i - 2; d <= i; d++) f3 += x.s.fund[d] || 0;
              return f3 > skipNegFShort;
            }).slice(0, k);
          }
          const longs = top.slice(top.length - k);
          const wFor = (list, sign) => {
            if (weightMode === 'IVOL') {
              const inv = list.map(x => 1 / Math.max(0.02, x.vol || 0.08));
              const sum = inv.reduce((a, b) => a + b, 0) || 1;
              return list.map((x, idx) => ({ x, raw: sign * (0.5 / holdD) * (inv[idx] / sum) }));
            }
            return list.map(x => ({ x, raw: sign * (0.5 / holdD) / list.length }));
          };
          let lw = wFor(longs, 1), sw = wFor(shorts, -1);
          if (weightMode === 'BETA_N') {
            const bL = mean(longs.map(x => Math.max(0.2, x.beta ?? 1)));
            const bS = mean(shorts.map(x => Math.max(0.2, x.beta ?? 1)));
            // Solve grossL*bL = grossS*bS subject to grossL+grossS = 1.0
            const gL = bS / (bL + bS), gS = bL / (bL + bS);
            lw = longs.map(x => ({ x, raw: (gL / holdD) / longs.length }));
            sw = shorts.map(x => ({ x, raw: -(gS / holdD) / shorts.length }));
          }
          for (const { x, raw } of [...lw, ...sw]) nextTr.push({ sym: x.s.sym, w: raw, entry: x.s.c[i], closed: false });
        }
      }
      tranches[slot] = nextTr;
      // Optional vol targeting scale strictly from trailing 30d equity returns (<= 1.0x cap!)
      let scale = 1;
      if (vtPct !== null && eqHist.length >= 20) {
        const rv = std(eqHist.slice(-30)) * Math.sqrt(365) * 100;
        if (rv > 0) scale = Math.min(1, vtPct / rv);
        for (const tr of tranches) for (const leg of tr) if (!leg.closed) leg.w *= 1; // scale applied on day return & turnover
      }
      const newW = new Map();
      for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w * scale);
      let fee = 0;
      const allK = new Set([...prevW.keys(), ...newW.keys()]);
      for (const sym of allK) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      eqHist.push(rawDay);
      dailyR[i] = rawDay * scale - fee;
    }
    return rep(label, Array.from(dailyR), days, s0);
  }

  // Score builders (all strictly <= i!)
  const rmScore = (s, i, lb = 21, sk = 2) => {
    const rb = rollBetaAndResid(s.c, btcR, i - sk, 30);
    if (!rb) return null;
    const p0 = s.c[i - sk - lb], p1 = s.c[i - sk];
    if (!(p0 > 0 && p1 > 0)) return null;
    let btcCum = 1; for (let k = i - sk - lb + 1; k <= i - sk; k++) btcCum *= (1 + btcR[k]);
    return { score: (p1 / p0 - 1) - rb.beta * (btcCum - 1), beta: rb.beta, vol: rb.vol };
  };
  const rmIRScore = (s, i, lb = 21, sk = 2) => {
    const rb = rollBetaAndResid(s.c, btcR, i - sk, Math.max(30, lb));
    if (!rb || rb.eps.length < 15) return null;
    const sl = rb.eps.slice(-lb);
    const sd = std(sl); if (sd < 1e-6) return null;
    return { score: mean(sl) / sd, beta: rb.beta, vol: rb.vol };
  };
  const rmMultiScore = (s, i) => {
    let sum = 0, cnt = 0, beta = 1, vol = 0.08;
    for (const lb of [14, 21, 28, 42]) {
      const x = rmScore(s, i, lb, 2);
      if (x) { sum += x.score / Math.sqrt(lb / 21); cnt++; beta = x.beta; vol = x.vol; }
    }
    return cnt >= 3 ? { score: sum / cnt, beta, vol } : null;
  };
  const rmIRMulti = (s, i) => {
    let sum = 0, cnt = 0, beta = 1, vol = 0.08;
    for (const lb of [14, 21, 28, 42]) {
      const x = rmIRScore(s, i, lb, 2);
      if (x) { sum += x.score; cnt++; beta = x.beta; vol = x.vol; }
    }
    return cnt >= 3 ? { score: sum / cnt, beta, vol } : null;
  };
  const semiVarScore = (s, i, lb = 21) => {
    let sum = 0, c = 0;
    for (let k = i - lb + 1; k <= i; k++) if (s.ok[k]) { sum += s.rsDiff[k]; c++; }
    return c >= 14 ? { score: sum / c, beta: 1, vol: 0.08 } : null;
  };
  const downBetaScore = (s, i, lb = 60) => {
    const upX = [], upY = [], dnX = [], dnY = [];
    for (let k = i - lb + 1; k <= i; k++) {
      if (k < 1 || !(s.c[k] > 0 && s.c[k - 1] > 0)) continue;
      const r = s.c[k] / s.c[k - 1] - 1;
      if (btcR[k] >= 0) { upX.push(btcR[k]); upY.push(r); } else { dnX.push(btcR[k]); dnY.push(r); }
    }
    if (upX.length < 15 || dnX.length < 15) return null;
    const betaOf = (xs, ys) => { const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let j = 0; j < xs.length; j++) { cov += (xs[j]-mx)*(ys[j]-my); vx += (xs[j]-mx)**2; } return vx > 1e-8 ? cov / vx : 1; };
    return { score: betaOf(dnX, dnY) - betaOf(upX, upY), beta: 1, vol: 0.08 };
  };
  const volTrendScore = (s, i, lb = 21, sk = 2) => {
    let num = 0, den = 0;
    for (let k = i - sk - lb + 1; k <= i - sk; k++) if (k >= 1 && s.c[k] > 0 && s.c[k - 1] > 0 && s.qv[k] > 0) {
      const r = (s.c[k] / s.c[k - 1] - 1) - btcR[k];
      num += r * s.qv[k]; den += s.qv[k];
    }
    return den > 0 ? { score: num / den, beta: 1, vol: 0.08 } : null;
  };
  const rawMomVolAdj = (s, i, lb = 21, sk = 2) => {
    const x = rmScore(s, i, lb, sk);
    return (x && x.vol > 0) ? { score: x.score / Math.max(0.02, x.vol), beta: x.beta, vol: x.vol } : null;
  };

  console.log('\n--- 1. STRUCTURAL RM50_7T UPGRADES (SL+60%+5gap, 14bp RT, 21-23 / 24-26 split!) ---');
  const rBase = run7T('RM50_7T BASE (21d, EQ)', (s, i) => rmScore(s, i, 21, 2));
  const rIR   = run7T('RM50_IR (ResSharpe 21d)', (s, i) => rmIRScore(s, i, 21, 2));
  const rIR30 = run7T('RM50_IR (ResSharpe 30d)', (s, i) => rmIRScore(s, i, 30, 2));
  const rMult = run7T('RM50_MULTI (14/21/28/42d)', rmMultiScore);
  const rIRMu = run7T('RM50_IR_MULTI (14/21/28/42)', rmIRMulti);
  const rIvol = run7T('RM50_IVOL_W (1/σ weights)', (s, i) => rmScore(s, i, 21, 2), { weightMode: 'IVOL' });
  const rIRIv = run7T('RM50_IR + IVOL_W', (s, i) => rmIRScore(s, i, 21, 2), { weightMode: 'IVOL' });
  const rBeta = run7T('RM50_BETA_N (β=0 vs BTC)', (s, i) => rmScore(s, i, 21, 2), { weightMode: 'BETA_N' });
  const rLin  = run7T('RM50_RANK_LIN (all 50 z-w)', (s, i) => rmScore(s, i, 21, 2), { weightMode: 'RANK_LIN' });
  const rNoNF = run7T('RM50_SKIP_NEGF_S (3d<=-0.5%)', (s, i) => rmScore(s, i, 21, 2), { skipNegFShort: -0.005 });
  const rNoNF2= run7T('RM50_SKIP_NEGF_S (3d<=-1.0%)', (s, i) => rmScore(s, i, 21, 2), { skipNegFShort: -0.01 });
  const rVT30 = run7T('RM50_7T VT=30% (<=1x)', (s, i) => rmScore(s, i, 21, 2), { vtPct: 30 });
  const rH14  = run7T('RM50_14T (14d hold stagger)', (s, i) => rmScore(s, i, 21, 2), { holdD: 14 });
  const rH21  = run7T('RM50_21T (21d hold stagger)', (s, i) => rmScore(s, i, 21, 2), { holdD: 21 });
  const rRV   = run7T('RM50_VOLADJ (ResRet/σ)', (s, i) => rawMomVolAdj(s, i, 21, 2));

  console.log('\n--- 2. UNTESTED CROSS-SECTIONAL FACTOR FAMILIES (Top-50, 7T, 14bp RT) ---');
  run7T('SEMI_VAR (RS+ - RS-, 21d +)', semiVarScore);
  run7T('SEMI_VAR (RS+ - RS-, 21d -)', (s, i) => { const x = semiVarScore(s, i, 21); return x ? { ...x, score: -x.score } : null; });
  run7T('DOWNSIDE_BETA (β- - β+ +)', downBetaScore);
  run7T('DOWNSIDE_BETA (β- - β+ -)', (s, i) => { const x = downBetaScore(s, i, 60); return x ? { ...x, score: -x.score } : null; });
  run7T('VOL_WEIGHTED_MOM (21d +)', volTrendScore);

  console.log('\n--- 3. TOP-N CONCENTRATION PLATEAU (7T, SL+60%+5gap, IR vs RAW) ---');
  for (const n of [20, 30, 40, 50, 75]) {
    run7T(`RAW_RM N${n} (7T, 20%)`, (s, i) => rmScore(s, i, 21, 2), { topN: n });
    run7T(`IR_RM  N${n} (7T, 20%)`, (s, i) => rmIRScore(s, i, 21, 2), { topN: n });
  }
  const rN30 = run7T('RM30_7T_IR_IVOL (combo chk)', (s, i) => rmIRScore(s, i, 21, 2), { topN: 30, weightMode: 'IVOL' });
  const r50M = run7T('RM50_7T_IR_MULTI_IVOL', rmIRMulti, { topN: 50, weightMode: 'IVOL' });
  const r30M = run7T('RM30_7T_MULTI_IVOL', rmMultiScore, { topN: 30, weightMode: 'IVOL' });

  // Build C3 & T1_SPOT (+ BTC>SMA50 check!) exact daily arrays for portfolio showdown!
  console.log('\n--- 4. EXACT PORTFOLIO SHOWDOWN (<= 1.0x eq budget, M=840 DSR!) ---');
  const c3Map = new Map(); let lock = -1;
  const altsH = symsH.filter(s => s.sym !== 'BTCUSDT');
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
    const legs = [];
    for (const c of cand) {
      const leg = md => {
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
    c3Map.set(Math.floor(ts / DAY_MS) * DAY_MS, w * legs.reduce((a, x) => a + x, 0) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3Arr = days.map(d => c3Map.get(d) || 0).slice(s0);

  const l10D = LIQUID_MAJORS.map(sym => dPanel.find(x => x.sym === sym)).filter(Boolean);
  const runT1 = (btcGate = false) => {
    const prev = new Float64Array(l10D.length), out = new Float64Array(D);
    for (let i = 55; i < D; i++) {
      let btcOk = true;
      if (btcGate) { let sm = 0; for (let k = i - 50; k < i; k++) sm += btcD.c[k]; btcOk = btcD.c[i - 1] > sm / 50; }
      let gross = 0, fee = 0;
      for (let j = 0; j < l10D.length; j++) {
        const s = l10D[j]; let w = 0;
        if (btcOk && s.c[i - 1] > 0) {
          let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (s.c[k] > 0) { sm += s.c[k]; ok++; }
          const rs = []; for (let k = i - 20; k < i; k++) if (s.c[k] > 0 && s.c[k - 1] > 0) rs.push(s.c[k] / s.c[k - 1] - 1);
          const rv = std(rs) * Math.sqrt(365) * 100;
          if (ok === 50 && s.c[i - 1] > sm / 50 && rv > 0) w = (1 / l10D.length) * Math.min(1, 25 / rv);
        }
        fee += Math.abs(w - prev[j]) * 0.001; // spot 20bp RT!
        if (s.c[i] > 0 && s.c[i - 1] > 0) gross += w * (s.c[i] / s.c[i - 1] - 1);
        prev[j] = w;
      }
      out[i] = gross - fee;
    }
    return Array.from(out).slice(s0);
  };
  const t1Arr = runT1(false), t1BtcArr = runT1(true);
  const blend = (arrs, ws) => arrs[0].map((_, i) => ws.reduce((s, w, k) => s + w * arrs[k][i], 0));
  const dsS0 = days.slice(s0);
  rep('BENCH: C3 alone (0.5x res)', c3Arr, dsS0, 0);
  rep('BENCH: T1_SPOT alone', t1Arr, dsS0, 0);
  rep('BENCH: T1_SPOT+BTC>SMA50', t1BtcArr, dsS0, 0);
  rep('TRI_BASE (C3+T1+RM50_7T)', blend([c3Arr, t1Arr, rBase.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_IR (C3+T1+RM50_IR)', blend([c3Arr, t1Arr, rIR.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_MULT (C3+T1+RM50_MULT)', blend([c3Arr, t1Arr, rMult.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_IVOL (C3+T1+RM50_IVOL)', blend([c3Arr, t1Arr, rIvol.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_IR_IV (C3+T1+IR_IVOL)', blend([c3Arr, t1Arr, rIRIv.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_NONF (C3+T1+SKIP_NEGF)', blend([c3Arr, t1Arr, rNoNF.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_BTCG+IR_IV', blend([c3Arr, t1BtcArr, rIRIv.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_N30_IR_IV', blend([c3Arr, t1BtcArr, rN30.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  rep('TRI_H14 (C3+T1+RM50_14T)', blend([c3Arr, t1Arr, rH14.arr], [1/3, 1/3, 1/3]), dsS0, 0);
  console.log(`\nCorrs vs base: ρ(C3,IR_IV)=${pearson(c3Arr, rIRIv.arr).toFixed(3)} ρ(T1,IR_IV)=${pearson(t1Arr, rIRIv.arr).toFixed(3)} ρ(C3,MULT)=${pearson(c3Arr, rMult.arr).toFixed(3)} ρ(T1,MULT)=${pearson(t1Arr, rMult.arr).toFixed(3)}`);
  console.log('=== FRONTIER F3 COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
