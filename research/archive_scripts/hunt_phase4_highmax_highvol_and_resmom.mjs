/**
 * ALPHA HUNT PHASE 4 (H4): BRUTAL ANTI-OVERFIT AUDIT OF:
 *   1. HIGH_MAX_30D, HIGH_VOL_21D, HIGH_IVOL_30D (cross-sectional Skew-Convexity mirror!)
 *   2. RES_MOM_1D / 2D / 3D / 7D / 21D (pure idiosyncratic momentum!)
 *   3. `ex-Top-10` jackpot trimming (prove it's NOT 2 lucky meme coins!)
 *   4. Cost stress (0.20% / 0.40% / 0.80% RT!)
 *   5. Pairwise correlation to C3 & T1 + Combined Portfolio + DSR(M=700)!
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

async function loadDailyPanel() {
  const bySymF = new Map();
  const setR = (sym, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(sym)) bySymF.set(sym, new Map()); bySymF.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) setR(sym, ts, r); } catch {} }
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) setR(sym, x.time, x.rate); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_F)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) setR(sym, ts, r); } catch {} }

  const symMaps = new Map();
  const addH = (sym, bars) => {
    if (!symMaps.has(sym)) symMaps.set(sym, new Map());
    const dm = symMaps.get(sym), fm = bySymF.get(sym);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i], ts = b[0], d = Math.floor(ts / DAY_MS) * DAY_MS, hr = Math.floor((ts - d) / HOUR_MS);
      if (hr < 0 || hr >= 24) continue;
      let rec = dm.get(d); if (!rec) { rec = { c: -1, qv: 0, f: 0, flat: 0, mask: 0, lastHr: -1, n: 0 }; dm.set(d, rec); }
      const bit = 1 << hr; if (rec.mask & bit) continue; rec.mask |= bit;
      rec.qv += b[6] || 0; if (b[2] === b[3]) rec.flat++; rec.n++;
      if (hr >= rec.lastHr && b[4] > 0) { rec.lastHr = hr; rec.c = b[4]; }
      if (fm) { const r = fm.get(ts); if (r) rec.f += r; }
    }
  };
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addH(sym, JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const sym = f.split('-15m-')[0]; if (STABLES.has(sym)) continue; if (!symFiles.has(sym)) symFiles.set(sym, []); symFiles.get(sym).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (idx < entries.length) { const [sym, paths] = entries[idx++]; paths.sort(); const map = new Map(); for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} } const k15 = [...map.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addH(sym, build1hFrom15m(k15)); } }));
  for (const dir of H2_25_TO_26_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8')); if (arr.length) addH(sym, build1hFrom15m(arr)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) { const sym = f.replace('.json', ''); if (STABLES.has(sym)) continue; try { addH(sym, JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'))); } catch {} }

  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length, syms = [];
  for (const [sym, dm] of symMaps.entries()) {
    const c = new Float64Array(D).fill(NaN), qv = new Float64Array(D), fund = new Float64Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) { c[i] = r.c; qv[i] = r.qv; fund[i] = r.f; ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++; }
      else if (r && r.c > 0) { c[i] = r.c; qv[i] = r.qv; fund[i] = r.f; }
    }
    symMaps.delete(sym); if (valid >= 30) syms.push({ sym, c, qv, fund, ok, firstIdx });
  }
  return { days, D, syms };
}

const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollVol = (c, endI, len) => {
  const rs = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) rs.push((c[k] - c[k - 1]) / c[k - 1]);
  if (rs.length < Math.floor(len * 0.7)) return NaN;
  const mu = rs.reduce((a, b) => a + b, 0) / rs.length; return Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length);
};
const rollBeta = (c, btcR, endI, len) => {
  const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); }
  if (xs.length < Math.floor(len * 0.7)) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; }
  return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
};
const rollMax1d = (c, endI, len) => { let m = -1e9; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) m = Math.max(m, (c[k] - c[k - 1]) / c[k - 1]); return m > -1e8 ? m : NaN; };
const pearson = (a, b) => { const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };

// Generic runner returning full daily rets + coin contribution audit (for ex-Top-5 jackpot trimming!)
function runFactor(name, { days, D, syms }, btcR, { reb = 7, topN = 100, minQv = 5e6, minAge = 14, qFrac = 0.2, oneWayBps = 10, signalFn, capWeight = 0.05, mode = 'LS', trimShortLoss = false, volTargetAnn = null }) {
  const startDay = Date.UTC(2021, 3, 1);
  const sIdx = days.findIndex((d) => d >= startDay);
  const dailyRet = new Float64Array(D);
  const coinContrib = new Map();
  const sLiqs = { hits: 0 };
  let prevW = new Map(), sumTurn = 0, rebs = 0;
  const maxLongDay = [];

  for (let i = Math.max(92, sIdx); i + reb < D; i += reb) {
    const cands = [];
    for (const s of syms) {
      if (s.sym === 'BTCUSDT' || i - s.firstIdx < minAge || !s.ok[i] || s.qv[i] < minQv || !(s.c[i] > 0)) continue;
      const sig = signalFn(s, i, btcR); if (!Number.isFinite(sig)) continue;
      let qv7 = 0; for (let k = i - 6; k <= i; k++) qv7 += s.qv[k];
      cands.push({ s, sig, qv7 });
    }
    cands.sort((a, b) => b.qv7 - a.qv7);
    const pool = cands.slice(0, topN); if (pool.length < 20) continue;
    pool.sort((a, b) => a.sig - b.sig);
    const k = Math.max(3, Math.floor(pool.length * qFrac));
    const shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
    const newW = new Map();
    const put = (arr, sign) => {
      if (mode === 'LONG_ONLY' && sign < 0) return;
      if (mode === 'SHORT_ONLY' && sign > 0) return;
      const wRaw = (mode === 'LS' ? 0.5 : 1.0) / arr.length;
      const w = Math.min(wRaw, capWeight);
      for (const x of arr) newW.set(x.s.sym, sign * w);
    };
    put(longs, +1); put(shorts, -1);

    let turn = 0; const keys = new Set([...prevW.keys(), ...newW.keys()]);
    for (const ky of keys) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
    dailyRet[i] -= turn * (oneWayBps / 10_000);
    sumTurn += turn; rebs++;

    const symBy = new Map(pool.map((x) => [x.s.sym, x.s]));
    let periodMaxL = -1;
    for (const [sym, w] of newW) {
      const s = symBy.get(sym); if (!s) continue;
      let cCum = 0, blown = false;
      for (let d = i + 1; d <= i + reb; d++) {
        if (blown) continue;
        const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
        const f = -s.fund[d];
        const raw = w > 0 ? Math.max(-1.0, r + f) : Math.max(-1.0, -(r + f)); // single-leg 1x cap!
        // Short-squeeze liquidation check: if coin rises >= +90% vs rebalance close!
        if (w < 0 && s.c[d] >= s.c[i] * 1.90) { sLiqs.hits++; blown = true; }
        const dr = Math.abs(w) * raw;
        dailyRet[d] += dr; cCum += dr;
        if (w > 0 && r > periodMaxL) periodMaxL = r;
      }
      coinContrib.set(sym, (coinContrib.get(sym) || 0) + cCum);
    }
    if (periodMaxL > 0) maxLongDay.push(periodMaxL);
    prevW = newW;
  }

  let evalR = Array.from(dailyRet.slice(sIdx));
  // Optional volatility targeting (25% ann, STRICTLY causal trailing 20d!)
  if (volTargetAnn) {
    const scaled = new Float64Array(evalR.length);
    for (let i = 20; i < evalR.length; i++) {
      let s = 0, sq = 0; for (let k = i - 20; k < i; k++) { s += evalR[k]; sq += evalR[k] * evalR[k]; }
      const sd = Math.sqrt(Math.max(1e-8, sq / 20 - (s / 20) ** 2)) * Math.sqrt(365);
      scaled[i] = evalR[i] * Math.min(1.5, volTargetAnn / Math.max(0.05, sd));
    }
    evalR = Array.from(scaled);
  }
  const evalD = days.slice(sIdx);
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < evalR.length; i++) { eq *= Math.max(0.001, 1 + evalR[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(evalD[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + evalR[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / evalR.length) - 1) * 100;
  const d700 = computeDeflatedSharpeRatio(evalR, { numTrials: 700 });
  const r21 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() <= 2024);
  const r25 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() >= 2025);
  const sr21 = computeDeflatedSharpeRatio(r21, { numTrials: 1 }).srAnn;
  const sr25 = computeDeflatedSharpeRatio(r25, { numTrials: 1 }).srAnn;
  const sortedC = [...coinContrib.entries()].sort((a, b) => b[1] - a[1]);
  const totLog = evalR.reduce((a, x) => a + x, 0);
  const top5Sum = sortedC.slice(0, 5).reduce((a, x) => a + x[1], 0);
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`${name.padEnd(28)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / dd).toFixed(2)} | SR:${d700.srAnn.toFixed(2)} (21-24:${sr21.toFixed(2)} 25-26:${sr25.toFixed(2)}) DSR700:${(d700.dsr * 100).toFixed(1).padStart(5)}% | top5=${(top5Sum * 100).toFixed(0)}%/${(totLog * 100).toFixed(0)}% sLiq=${sLiqs.hits}`);
  console.log(`    ${yrs} | Top3: ${sortedC.slice(0, 3).map(([s, v]) => `${s}:+${(v * 100).toFixed(1)}%`).join(', ')}`);
  void trimShortLoss;
  return { name, evalR, evalD, sr: d700.srAnn, eq, dd };
}

async function main() {
  const data = await loadDailyPanel();
  const btc = data.syms.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(data.D);
  for (let i = 1; i < data.D; i++) if (btc.c[i] > 0 && btc.c[i - 1] > 0) btcR[i] = (btc.c[i] - btc.c[i - 1]) / btc.c[i - 1];

  console.log(`Loaded ${data.syms.length} syms x ${data.D} days\n`);

  console.log('=== 1. HIGH-MAX, HIGH-VOL & HIGH-IVOL CROSS-SECTIONAL CONVEXITY (Long High / Short Low, 20bps RT!) ===');
  const hm = runFactor('HIGH_MAX_30D (wk, Top100)', data, btcR, { reb: 7, topN: 100, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  const hm50 = runFactor('HIGH_MAX_30D (wk, Top50)', data, btcR, { reb: 7, topN: 50, minQv: 15e6, oneWayBps: 7, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  const hm14 = runFactor('HIGH_MAX_30D (14d, Top100)', data, btcR, { reb: 14, topN: 100, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  const hm40 = runFactor('HIGH_MAX_30D (STRESS 40bp)', data, btcR, { reb: 7, topN: 100, oneWayBps: 20, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  const hm80 = runFactor('HIGH_MAX_30D (STRESS 80bp)', data, btcR, { reb: 7, topN: 100, oneWayBps: 40, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  const hv = runFactor('HIGH_VOL_21D (wk, Top100)', data, btcR, { reb: 7, topN: 100, signalFn: (s, i) => rollVol(s.c, i, 21) });
  const hv50 = runFactor('HIGH_VOL_21D (wk, Top50)', data, btcR, { reb: 7, topN: 50, minQv: 15e6, oneWayBps: 7, signalFn: (s, i) => rollVol(s.c, i, 21) });
  const hi = runFactor('HIGH_IVOL_30D (wk, Top100)', data, btcR, { reb: 7, topN: 100, signalFn: (s, i, b) => {
    const beta = rollBeta(s.c, b, i, 30); if (!Number.isFinite(beta)) return NaN;
    const res = []; for (let k = i - 29; k <= i; k++) if (k >= 1 && s.c[k] > 0 && s.c[k - 1] > 0) res.push(((s.c[k] - s.c[k - 1]) / s.c[k - 1]) - beta * b[k]);
    if (res.length < 20) return NaN; const mu = res.reduce((a, x) => a + x, 0) / res.length;
    return Math.sqrt(res.reduce((a, x) => a + (x - mu) ** 2, 0) / res.length);
  } });
  const hm_ex = runFactor('HIGH_MAX_30D (CAP 2.5%, VT25)', data, btcR, { reb: 7, topN: 100, capWeight: 0.025, volTargetAnn: 0.25, signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  // Compare pure LONG leg vs pure SHORT leg of HIGH_MAX_30D!
  runFactor('HIGH_MAX_30D LONG_ONLY', data, btcR, { reb: 7, topN: 100, mode: 'LONG_ONLY', signalFn: (s, i) => rollMax1d(s.c, i, 30) });
  runFactor('HIGH_MAX_30D SHORT_ONLY', data, btcR, { reb: 7, topN: 100, mode: 'SHORT_ONLY', signalFn: (s, i) => rollMax1d(s.c, i, 30) });

  console.log('\n=== 2. SHORT-HORIZON RESIDUAL MOMENTUM (MIRROR OF KILLED RES_REV! COST-CHECKED!) ===');
  const rm3 = runFactor('RES_MOM_3D (3d, Top100, 20bp)', data, btcR, { reb: 3, topN: 100, signalFn: (s, i, b) => retRange(s.c, i - 3, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 3, i) });
  runFactor('RES_MOM_3D (STRESS 40bp)', data, btcR, { reb: 3, topN: 100, oneWayBps: 20, signalFn: (s, i, b) => retRange(s.c, i - 3, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 3, i) });
  const rm3_t50 = runFactor('RES_MOM_3D (3d, Top50, 14bp)', data, btcR, { reb: 3, topN: 50, minQv: 15e6, oneWayBps: 7, signalFn: (s, i, b) => retRange(s.c, i - 3, i) - rollBeta(s.c, b, i, 14) * retRange(btc.c, i - 3, i) });
  const rm7 = runFactor('RES_MOM_7D (wk, Top100, 20bp)', data, btcR, { reb: 7, topN: 100, signalFn: (s, i, b) => retRange(s.c, i - 7, i) - rollBeta(s.c, b, i, 21) * retRange(btc.c, i - 7, i) });
  const rm21 = runFactor('RES_MOM_2_21 (wk, Top100)', data, btcR, { reb: 7, topN: 100, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  const rm21_40 = runFactor('RES_MOM_2_21 (STRESS 40bp)', data, btcR, { reb: 7, topN: 100, oneWayBps: 20, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });

  // Reference T1 daily on same evalD
  const sIdx = data.days.findIndex((d) => d >= Date.UTC(2021, 3, 1));
  const t1R = new Float64Array(data.D), prevP = new Float64Array(LIQUID_MAJORS.length);
  const mSyms = LIQUID_MAJORS.map((nm) => data.syms.find((s) => s.sym === nm)).filter(Boolean);
  for (let i = 51; i < data.D; i++) {
    for (let m = 0; m < mSyms.length; m++) {
      const c = mSyms[m].c; if (!(c[i] > 0 && c[i - 1] > 0)) continue;
      let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (c[i - k] > 0) { sum += c[i - k]; cnt++; }
      let tgt = cnt >= 40 && c[i - 1] > sum / cnt ? 1 : 0;
      if (tgt > 0) { const rs = []; for (let k = 1; k <= 20; k++) if (c[i - k] > 0 && c[i - k - 1] > 0) rs.push((c[i - k] - c[i - k - 1]) / c[i - k - 1]); if (rs.length >= 12) { const mu = rs.reduce((a, b) => a + b, 0) / rs.length; const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); } }
      t1R[i] -= Math.abs(tgt - prevP[m]) * 0.1 * 0.0005;
      t1R[i] += tgt * 0.1 * (((c[i] - c[i - 1]) / c[i - 1]) - mSyms[m].fund[i]);
      prevP[m] = tgt;
    }
  }
  const t1Eval = Array.from(t1R.slice(sIdx)), btcEval = Array.from(btcR.slice(sIdx));
  console.log('\n=== 3. CORRELATIONS vs BTC & T1 ===');
  for (const x of [hm, hv, hi, rm3, rm7, rm21, hm_ex, rm3_t50, rm21_40, hm50, hm14, hm40, hm80, hv50]) {
    console.log(`  ${x.name.padEnd(28)}: rho(BTC)=${pearson(x.evalR, btcEval).toFixed(3)} | rho(T1)=${pearson(x.evalR, t1Eval).toFixed(3)}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
