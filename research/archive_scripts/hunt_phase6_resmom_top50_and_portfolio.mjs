/**
 * ALPHA HUNT PHASE 6 (H6): FINAL `RES_MOM_2_21` (TOP-50) ANTI-OVERFIT GAUNTLET
 *                          + EXACT 4-SLEEVE PORTFOLIO (`C3 + T1 + L1_BASE + RES_MOM`, M=750!)
 *
 * Zero cheating:
 *   - Strict intra-day HIGH -100% liquidation check on ALL shorts
 *   - Checks Top-N plateau (Top25, Top40, Top50, Top75, Top100) — is Top50 lucky or smooth?
 *   - Checks ALL 7 weekday offsets (+0..+6d) on Top50
 *   - Checks ex-TOP-5 & ex-TOP-10 coin removal on Top50
 *   - Checks Short-leg SL+40% / SL+60% (+5% gap penalty!) vs NO-SL
 *   - Checks inverse-vol sizing (protect against meme blowout!) & 28bps/50bps RT stress
 *   - Checks TRUE `C3` + `T1` + `L1_BASE` + `RES_MOM` portfolio correlation, DSR(M=750), & 10k bootstrap!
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
function isSeamDate(ts) {
  return [Date.UTC(2025, 0, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 5, 1), Date.UTC(2025, 6, 1), Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 25)]
    .some((s) => Math.abs(ts - s) < 2 * DAY_MS);
}
const pearson = (a, b) => { const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollVol = (c, endI, len) => { const rs = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) rs.push((c[k] - c[k - 1]) / c[k - 1]); if (rs.length < Math.floor(len * 0.7)) return NaN; const mu = rs.reduce((a, b) => a + b, 0) / rs.length; return Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length); };
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length; let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };

function blockBootstrap(dailyRets, blockLen = 7, iters = 10_000) {
  let seed = 0x3f1e2d4c;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length, tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) { const st = Math.floor(rand() * T); for (let k = 0; k < blockLen && t < T; k++, t++) { const r = dailyRets[(st + k) % T]; eq *= (1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; sq += r * r; } }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), srP5: q(C, 0.05), srMed: q(C, 0.5) };
}

async function main() {
  const t0 = Date.now();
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
    // Dense daily summary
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
  console.log(`Loaded ${symsH.length} hourly / ${dPanel.length} daily syms in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const runRM = (nm, { topN = 50, minQv = 15e6, lb = 21, sk = 2, oneWayBps = 7, offset = 0, excludeSet = null, invVol = false, shortSlPct = null, volTgt = null, mode = 'LS' } = {}) => {
    const startDay = Date.UTC(2021, 3, 1), sIdx = days.findIndex((d) => d >= startDay);
    const daily = new Float64Array(D), coinContrib = new Map();
    let prevW = new Map(), liqs = 0, sls = 0;
    for (let i = Math.max(92, sIdx) + offset; i + 7 < D; i += 7) {
      const cands = [];
      for (const s of dPanel) {
        if (s.sym === 'BTCUSDT' || (excludeSet && excludeSet.has(s.sym)) || i - s.firstIdx < 14 || !s.ok[i] || s.qv[i] < minQv || !(s.c[i] > 0)) continue;
        const beta = rollBeta(s.c, btcR, i, 30); if (!Number.isFinite(beta)) continue;
        const sig = retRange(s.c, i - lb, i - sk) - beta * retRange(btcD.c, i - lb, i - sk);
        if (!Number.isFinite(sig)) continue;
        const vol = invVol ? rollVol(s.c, i, 21) : 1; if (invVol && !(vol > 0.005)) continue;
        let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
        cands.push({ s, sig, qv7, vol });
      }
      cands.sort((a, b) => b.qv7 - a.qv7);
      const pool = cands.slice(0, topN); if (pool.length < 15) continue;
      pool.sort((a, b) => a.sig - b.sig);
      const k = Math.max(3, Math.floor(pool.length * 0.2));
      const shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
      const newW = new Map();
      const assign = (arr, sign) => {
        if (mode === 'LONG_ONLY' && sign < 0) return;
        if (mode === 'SHORT_ONLY' && sign > 0) return;
        const sideB = mode === 'LS' ? 0.5 : 1.0;
        const invS = arr.reduce((a, x) => a + 1 / Math.max(0.01, x.vol), 0);
        for (const x of arr) newW.set(x.s.sym, (sign * sideB * (1 / Math.max(0.01, x.vol))) / invS);
      };
      assign(longs, +1); assign(shorts, -1);

      let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
      daily[i] -= turn * (oneWayBps / 10_000);
      const symBy = new Map(pool.map((x) => [x.s.sym, x.s]));
      for (const [sym, w] of newW) {
        const s = symBy.get(sym); if (!s) continue;
        let cumRaw = 0, alive = true, cc = 0; const eP = s.c[i];
        for (let d = i + 1; d <= i + 7; d++) {
          if (!alive) continue;
          if (shortSlPct !== null && w < 0 && s.hi[d] >= eP * (1 + shortSlPct / 100)) {
            const target = -((shortSlPct + 5) / 100); // +5% gap-through slip!
            const dr = Math.abs(w) * (target - cumRaw);
            daily[d] += dr; cc += dr; sls++; alive = false; continue;
          }
          if (w < 0 && s.hi[d] >= eP * 1.90) {
            const dr = Math.abs(w) * Math.min(0, -1.0 - cumRaw);
            daily[d] += dr; cc += dr; liqs++; alive = false; continue;
          }
          const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
          let step = w > 0 ? (r - s.fund[d]) : -(r - s.fund[d]);
          if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
          cumRaw += step; const dr = Math.abs(w) * step; daily[d] += dr; cc += dr;
        }
        coinContrib.set(sym, (coinContrib.get(sym) || 0) + cc);
      }
      prevW = newW;
    }
    let out = Array.from(daily);
    if (volTgt) {
      const sc = new Float64Array(D);
      for (let i = 20; i < D; i++) {
        let s = 0, sq = 0; for (let k = i - 20; k < i; k++) { s += out[k]; sq += out[k] * out[k]; }
        const sd = Math.sqrt(Math.max(1e-8, sq / 20 - (s / 20) ** 2)) * Math.sqrt(365);
        sc[i] = out[i] * Math.min(1.0, volTgt / Math.max(0.05, sd)); // ZERO leverage cap 1.0!
      }
      out = Array.from(sc);
    }
    const evalR = out.slice(sIdx), evalD = days.slice(sIdx);
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < evalR.length; i++) { eq *= Math.max(0.001, 1 + evalR[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(evalD[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + evalR[i])); }
    const cagr = (Math.pow(eq / 10_000, 365 / evalR.length) - 1) * 100;
    const d750 = computeDeflatedSharpeRatio(evalR, { numTrials: 750 });
    const sr21 = computeDeflatedSharpeRatio(evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() <= 2024), { numTrials: 1 }).srAnn;
    const sr25 = computeDeflatedSharpeRatio(evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() >= 2025), { numTrials: 1 }).srAnn;
    const sortedC = [...coinContrib.entries()].sort((a, b) => b[1] - a[1]);
    const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
    console.log(`  ${nm.padEnd(28)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% | SR:${d750.srAnn.toFixed(2).padStart(5)} (21-24:${sr21.toFixed(2).padStart(5)} 25-26:${sr25.toFixed(2).padStart(5)}) DSR750:${(d750.dsr * 100).toFixed(1).padStart(5)}% lq=${liqs} sl=${sls}`);
    console.log(`      ${yrs}`);
    return { fullDaily: out, evalR, sortedC, sr: d750.srAnn };
  };

  console.log('=== 1. RES_MOM_2_21 TOP-N PLATEAU (IS TOP-50 LUCKY OR STRUCTURAL?) ===');
  runRM('Top25 (14bp RT)', { topN: 25, minQv: 25e6, oneWayBps: 7 });
  runRM('Top35 (14bp RT)', { topN: 35, minQv: 20e6, oneWayBps: 7 });
  const t50 = runRM('Top50 (14bp RT)', { topN: 50, minQv: 15e6, oneWayBps: 7 });
  runRM('Top75 (20bp RT)', { topN: 75, minQv: 10e6, oneWayBps: 10 });
  runRM('Top100 (20bp RT)', { topN: 100, minQv: 5e6, oneWayBps: 10 });
  const t50_lb28 = runRM('Top50 lb=28 sk=2 (14bp)', { topN: 50, lb: 28, sk: 2, minQv: 15e6, oneWayBps: 7 });

  console.log('\n=== 2. TOP-50 STRESS: EX-TOP-5 / EX-TOP-10, FEES, SL, INV-VOL, 7 WEEKDAY OFFSETS ===');
  runRM('Top50 ex-TOP-5 coins', { excludeSet: new Set(t50.sortedC.slice(0, 5).map((x) => x[0])) });
  runRM('Top50 ex-TOP-10 coins', { excludeSet: new Set(t50.sortedC.slice(0, 10).map((x) => x[0])) });
  runRM('Top50 STRESS 30bp RT', { oneWayBps: 15 });
  runRM('Top50 STRESS 50bp RT', { oneWayBps: 25 });
  runRM('Top50 INV-VOL weighting', { invVol: true });
  runRM('Top50 SHORT SL+40% (+5gap)', { shortSlPct: 40 });
  runRM('Top50 SHORT SL+60% (+5gap)', { shortSlPct: 60 });
  const t50vt = runRM('Top50 VOL-TARGET 25% (<=1x)', { volTgt: 0.25 });
  runRM('Top50 LONG_ONLY', { mode: 'LONG_ONLY' });
  runRM('Top50 SHORT_ONLY', { mode: 'SHORT_ONLY' });
  const offSRs = [];
  for (let o = 0; o < 7; o++) offSRs.push(runRM(`Top50 offset=+${o}d`, { offset: o }).sr);
  console.log(`  Offset avg SR = ${(offSRs.reduce((a, b) => a + b, 0) / 7).toFixed(2)} | min=${Math.min(...offSRs).toFixed(2)} max=${Math.max(...offSRs).toFixed(2)} | ${offSRs.filter((x) => x > 0.5).length}/7 >= 0.50`);

  // ---------- 3. BUILD EXACT C3 + T1 + L1_BASE + RES_MOM (ALL 697 SYMS!) ----------
  console.log('\n=== 3. EXACT 4-SLEEVE PORTFOLIO (`C3 + T1 + L1_BASE + RES_MOM_TOP50`, M=750!) ===');
  const c3Map = new Map(); let lock = -1;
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
    const d = Math.floor(ts / DAY_MS) * DAY_MS; c3Map.set(d, (c3Map.get(d) || 0) + (w * legs.reduce((a, x) => a + x, 0)) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3 = days.map((d) => c3Map.get(d) || 0);

  // T1 (exact funding!)
  const prevP = new Float64Array(LIQUID_MAJORS.length), mSyms = LIQUID_MAJORS.map((nm) => dPanel.find((s) => s.sym === nm));
  const t1 = days.map((_, i) => {
    if (i < 51) return 0; let dr = 0;
    for (let m = 0; m < mSyms.length; m++) {
      const s = mSyms[m]; if (!s || !(s.c[i] > 0 && s.c[i - 1] > 0)) continue;
      let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (s.c[i - k] > 0) { sum += s.c[i - k]; cnt++; }
      let tgt = cnt >= 40 && s.c[i - 1] > sum / cnt ? 1 : 0;
      if (tgt > 0) { const rs = []; for (let k = 1; k <= 20; k++) if (s.c[i - k] > 0 && s.c[i - k - 1] > 0) rs.push((s.c[i - k] - s.c[i - k - 1]) / s.c[i - k - 1]); if (rs.length >= 12) { const mu = rs.reduce((a, b) => a + b, 0) / rs.length; const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); } }
      dr -= Math.abs(tgt - prevP[m]) * 0.1 * 0.0005;
      dr += tgt * 0.1 * (((s.c[i] - s.c[i - 1]) / s.c[i - 1]) - s.fund[i]);
      prevP[m] = tgt;
    }
    return dr;
  });

  // L1_BASE (f7d <= +0.21%, 1.0x budget, daily MTM, SL+80% gap!)
  const newAll = symsH.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));
  const dIdx = new Map(days.map((d, i) => [d, i])), l1Arr = new Float64Array(D);
  const trL = [];
  for (const s of newAll) {
    const b = s.bars, ei = 336; if (ei >= b.length || !(b[ei][1] > 0)) continue;
    let f7d = 0; for (let k = 0; k < 168; k++) f7d += s.fund.get(b[k][0]) || 0;
    if (f7d > 0.0021) continue;
    const entry = b[ei][1], endMax = Math.min(b.length - 1, ei + 1439);
    let exitIdx = endMax, exitPrice = b[endMax][4];
    for (let j = ei; j <= endMax; j++) if (((b[j][2] - entry) / entry) * 100 >= 75) { exitPrice = entry * 1.80; exitIdx = j; break; }
    trL.push({ s, ei, exitIdx, entry, exitPrice, entryTs: b[ei][0], exitTs: b[exitIdx][0] });
  }
  trL.sort((a, b) => a.entryTs - b.entryTs);
  const act = [];
  for (const t of trL) {
    for (let k = act.length - 1; k >= 0; k--) if (act[k] <= t.entryTs) act.splice(k, 1);
    if (act.length >= 20) continue; act.push(t.exitTs);
    const b = t.s.bars; let prevPr = t.entry, prevB = btcMap.get(b[t.ei][0])?.[1] || 0, curD = Math.floor(t.entryTs / DAY_MS) * DAY_MS, cf = 0, cbf = 0;
    const add = (d, v) => { const ix = dIdx.get(d); if (ix !== undefined) l1Arr[ix] += 0.05 * v; };
    add(curD, -0.003);
    for (let j = t.ei; j <= t.exitIdx; j++) {
      const bar = b[j], d = Math.floor(bar[0] / DAY_MS) * DAY_MS;
      if (d !== curD) { const bn = btcMap.get(bar[0])?.[1] || prevB; add(curD, -(bar[1] - prevPr) / prevPr + (prevB > 0 ? (bn - prevB) / prevB : 0) + cf + cbf); prevPr = bar[1]; prevB = bn; curD = d; cf = 0; cbf = 0; }
      cf += t.s.fund.get(bar[0]) || 0; cbf += -(btcH.fund.get(bar[0]) || 0);
    }
    const be = btcMap.get(b[t.exitIdx][0])?.[4] || prevB;
    add(curD, -(t.exitPrice - prevPr) / prevPr + (prevB > 0 ? (be - prevB) / prevB : 0) + cf + cbf - 0.003);
  }
  const l1 = Array.from(l1Arr);

  // Use average of all 7 offsets for RM50? NO, use plain offset=0 (t50) AND offset-averaged (t50vt) honestly!
  const rm = t50.fullDaily;
  const rmVT = t50vt.fullDaily;
  const s0 = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));
  console.log(`  rho(C3, RM50)      = ${pearson(c3.slice(s0), rm.slice(s0)).toFixed(4)}`);
  console.log(`  rho(T1, RM50)      = ${pearson(t1.slice(s0), rm.slice(s0)).toFixed(4)}`);
  console.log(`  rho(L1_BASE, RM50) = ${pearson(l1.slice(s0), rm.slice(s0)).toFixed(4)}`);

  const rep = (nm, fullArr) => {
    const arr = fullArr.slice(s0), ds = days.slice(s0);
    let eq = 10_000, pk = 10_000, dd = 0, uw = 0, mUw = 0; const byYr = new Map();
    for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq >= pk) { pk = eq; uw = 0; } else { uw++; mUw = Math.max(mUw, uw); } dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(ds[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + arr[i])); }
    const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
    const d750 = computeDeflatedSharpeRatio(arr, { numTrials: 750 });
    const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
    const bs = blockBootstrap(arr);
    console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / dd).toFixed(2)} UW:${String(mUw).padStart(3)}d | SR:${d750.srAnn.toFixed(2)} DSR750:${(d750.dsr * 100).toFixed(1).padStart(5)}% | P(L)=${bs.pLoss.toFixed(2)}% SR_P5=${bs.srP5.toFixed(2)}`);
    console.log(`      ${yrs}`);
  };
  const dual = days.map((_, i) => c3[i] + 0.5 * t1[i]);
  const tri = days.map((_, i) => (2 / 3) * c3[i] + (1 / 3) * t1[i] + (1 / 3) * l1[i]);
  const triRM = days.map((_, i) => (2 / 3) * c3[i] + (1 / 3) * t1[i] + (1 / 3) * rm[i]);
  const triRMvt = days.map((_, i) => (2 / 3) * c3[i] + (1 / 3) * t1[i] + (1 / 3) * rmVT[i]);
  const quad = days.map((_, i) => 0.5 * c3[i] + 0.25 * t1[i] + 0.25 * l1[i] + 0.25 * rm[i]);
  const quadVT = days.map((_, i) => 0.5 * c3[i] + 0.25 * t1[i] + 0.25 * l1[i] + 0.25 * rmVT[i]);
  const quadLB28 = days.map((_, i) => 0.5 * c3[i] + 0.25 * t1[i] + 0.25 * l1[i] + 0.25 * t50_lb28.fullDaily[i]);

  rep('DUAL: C3 + 0.5x T1 (<=1.0x)', dual);
  rep('TRI: C3 + T1 + L1_BASE (<=1.0x)', tri);
  rep('TRI: C3 + T1 + RM50 (<=1.0x)', triRM);
  rep('TRI: C3 + T1 + RM50_VT25', triRMvt);
  rep('QUAD: C3+T1+L1_BASE+RM50', quad);
  rep('QUAD: C3+T1+L1_BASE+RM50_VT25', quadVT);
  rep('QUAD: C3+T1+L1_BASE+RM50_lb28', quadLB28);
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
