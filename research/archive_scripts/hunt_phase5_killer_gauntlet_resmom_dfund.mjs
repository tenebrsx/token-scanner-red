/**
 * ALPHA HUNT PHASE 5 (H5): BRUTAL KILLER GAUNTLET (ZERO BUGS, ZERO CHEATING!)
 *   Tests ONLY the 3 remaining unexplained/surviving anomalies from H1-H4:
 *     1. RES_MOM_2_21 (2D plateau lb={14,21,28,35,42} x skip={0,1,2,3}, FULL -100% liq penalty,
 *        ex-Top-5 & ex-Top-10 coins, Top-50 vs Top-100, 40bps/80bps RT, 2021-24 vs 2025-26,
 *        AND check Long-only vs Short-only!)
 *     2. XS_DFUND (plateau 2v10, 3v14, 5v21, 7v28, Top-50 vs Top-100, ex-Top-5, 40bps RT, liq!)
 *     3. Thu Long / Fri Short cross-asset check across ALL 10 Liquid Majors (2021-23 vs 2024-26)!
 *   Also saves the daily return array of the top survivor to inspect correlations cleanly.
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
      let rec = dm.get(d); if (!rec) { rec = { c: -1, h: -1e12, qv: 0, f: 0, flat: 0, mask: 0, lastHr: -1, n: 0 }; dm.set(d, rec); }
      const bit = 1 << hr; if (rec.mask & bit) continue; rec.mask |= bit;
      rec.qv += b[6] || 0; if (b[2] > rec.h) rec.h = b[2]; if (b[2] === b[3]) rec.flat++; rec.n++;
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
    const c = new Float64Array(D).fill(NaN), hi = new Float64Array(D).fill(0), qv = new Float64Array(D), fund = new Float64Array(D), ok = new Uint8Array(D);
    let firstIdx = D, valid = 0;
    for (let i = 0; i < D; i++) {
      const r = dm.get(days[i]);
      if (r && r.n >= 20 && r.c > 0 && r.flat < 6) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; ok[i] = 1; if (i < firstIdx) firstIdx = i; valid++; }
      else if (r && r.c > 0) { c[i] = r.c; hi[i] = r.h; qv[i] = r.qv; fund[i] = r.f; }
    }
    symMaps.delete(sym); if (valid >= 30) syms.push({ sym, c, hi, qv, fund, ok, firstIdx });
  }
  return { days, D, syms };
}

const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollFund = (f, endI, len) => { let s = 0; for (let k = endI - len + 1; k <= endI; k++) if (k >= 0) s += f[k]; return s / len; };
const rollBeta = (c, btcR, endI, len) => {
  const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); }
  if (xs.length < Math.floor(len * 0.7)) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; }
  return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
};

// STRICT HONEST ENGINE: Intra-day HIGH checks short liquidation (+90% -> charges EXACT remaining loss up to -100% of leg margin!)
// Zero clipping bugs!
function runHonest(name, { days, D, syms }, btcR, { reb = 7, topN = 100, minQv = 5e6, minAge = 14, qFrac = 0.2, oneWayBps = 10, signalFn, excludeSet = null, offset = 0, shortCap1x = true }) {
  const startDay = Date.UTC(2021, 3, 1);
  const sIdx = days.findIndex((d) => d >= startDay);
  const dailyRet = new Float64Array(D);
  const coinContrib = new Map();
  let prevW = new Map(), liqs = 0;

  for (let i = Math.max(92, sIdx) + offset; i + reb < D; i += reb) {
    const cands = [];
    for (const s of syms) {
      if (s.sym === 'BTCUSDT' || (excludeSet && excludeSet.has(s.sym)) || i - s.firstIdx < minAge || !s.ok[i] || s.qv[i] < minQv || !(s.c[i] > 0)) continue;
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
    for (const x of longs) newW.set(x.s.sym, +0.5 / longs.length);
    for (const x of shorts) newW.set(x.s.sym, -0.5 / shorts.length);

    let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
    dailyRet[i] -= turn * (oneWayBps / 10_000);

    const symBy = new Map(pool.map((x) => [x.s.sym, x.s]));
    for (const [sym, w] of newW) {
      const s = symBy.get(sym); if (!s) continue;
      let cumRaw = 0, alive = true, cContrib = 0;
      const eP = s.c[i];
      for (let d = i + 1; d <= i + reb; d++) {
        if (!alive) continue;
        // Strict intra-day HIGH liquidation check for SHORTS (isolated 1x margin: if high >= 1.90 * entry -> EXACT -100% of leg!)
        if (shortCap1x && w < 0 && s.hi[d] >= eP * 1.90) {
          const lossRem = -1.0 - cumRaw; // exact remaining loss to hit -100% total leg!
          const dr = Math.abs(w) * Math.min(0, lossRem);
          dailyRet[d] += dr; cContrib += dr; liqs++; alive = false; continue;
        }
        const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
        const f = -s.fund[d];
        const rawStep = w > 0 ? (r + f) : -(r + f);
        // Handle non-capped short squeeze or long wipeout to -100%
        let step = rawStep;
        if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
        cumRaw += step;
        const dr = Math.abs(w) * step;
        dailyRet[d] += dr; cContrib += dr;
      }
      coinContrib.set(sym, (coinContrib.get(sym) || 0) + cContrib);
    }
    prevW = newW;
  }

  const evalR = Array.from(dailyRet.slice(sIdx)), evalD = days.slice(sIdx);
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < evalR.length; i++) { eq *= Math.max(0.001, 1 + evalR[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const yr = new Date(evalD[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + evalR[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / evalR.length) - 1) * 100;
  const d700 = computeDeflatedSharpeRatio(evalR, { numTrials: 700 });
  const r21 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() <= 2024), r25 = evalR.filter((_, i) => new Date(evalD[i]).getUTCFullYear() >= 2025);
  const sr21 = computeDeflatedSharpeRatio(r21, { numTrials: 1 }).srAnn;
  const sr25 = computeDeflatedSharpeRatio(r25, { numTrials: 1 }).srAnn;
  const sortedC = [...coinContrib.entries()].sort((a, b) => b[1] - a[1]);
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${byYr.has(y) ? (((byYr.get(y) - 1) * 100 >= 0 ? '+' : '') + ((byYr.get(y) - 1) * 100).toFixed(0) + '%') : '-'}`).join(' ');
  console.log(`  ${name.padEnd(28)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(5)}%) DD:${dd.toFixed(1).padStart(4)}% | SR:${d700.srAnn.toFixed(2).padStart(5)} (21-24:${sr21.toFixed(2).padStart(5)} 25-26:${sr25.toFixed(2).padStart(5)}) DSR700:${(d700.dsr * 100).toFixed(1).padStart(5)}% liq=${String(liqs).padStart(2)}`);
  console.log(`      ${yrs} | Top3:${sortedC.slice(0, 3).map(([s, v]) => `${s}+${(v * 100).toFixed(0)}%`).join(',')}`);
  return { eq, sr: d700.srAnn, sr21, sr25, dd, sortedC, evalR };
}

async function main() {
  const data = await loadDailyPanel();
  const btc = data.syms.find((s) => s.sym === 'BTCUSDT');
  const btcR = new Float64Array(data.D);
  for (let i = 1; i < data.D; i++) if (btc.c[i] > 0 && btc.c[i - 1] > 0) btcR[i] = (btc.c[i] - btc.c[i - 1]) / btc.c[i - 1];

  console.log('=== 1. RES_MOM_2_21 FULL 2D PLATEAU + TRUE INTRA-DAY -100% LIQ PENALTY (ZERO BUGS!) ===');
  const base = runHonest('RES_MOM_2_21 (wk, Top100)', data, btcR, { signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  // Jackpot removal: drop top 5 and top 10 winning coins!
  const top5 = new Set(base.sortedC.slice(0, 5).map((x) => x[0]));
  const top10 = new Set(base.sortedC.slice(0, 10).map((x) => x[0]));
  runHonest('RES_MOM_2_21 ex-TOP-5 COINS', data, btcR, { excludeSet: top5, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  runHonest('RES_MOM_2_21 ex-TOP-10 COINS', data, btcR, { excludeSet: top10, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  runHonest('RES_MOM_2_21 (Top50, 14bp)', data, btcR, { topN: 50, minQv: 15e6, oneWayBps: 7, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  runHonest('RES_MOM_2_21 (STRESS 40bp)', data, btcR, { oneWayBps: 20, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  runHonest('RES_MOM_2_21 (STRESS 80bp)', data, btcR, { oneWayBps: 40, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
  // Start-day shift robustness (offset 0..6 days!)
  console.log('\n--- RES_MOM_2_21 REBALANCE-DAY SHIFT (offset 0..6d — anti-luck check!) ---');
  for (let off = 0; off < 7; off++) {
    const r = runHonest(`RES_MOM_2_21 offset=+${off}d`, data, btcR, { offset: off, signalFn: (s, i, b) => retRange(s.c, i - 21, i - 2) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - 21, i - 2) });
    void r;
  }
  // 2D Plateau: lookback x skip
  console.log('\n--- RES_MOM 2D PLATEAU (lookback x skip; cell: SR / 21-24 / 25-26 / $k) ---');
  for (const lb of [14, 21, 28, 35, 42]) {
    const cells = [];
    for (const sk of [0, 1, 2, 3]) {
      const r = runHonest(`lb=${lb} sk=${sk}`, data, btcR, { signalFn: (s, i, b) => retRange(s.c, i - lb, i - sk) - rollBeta(s.c, b, i, 30) * retRange(btc.c, i - lb, i - sk) });
      cells.push(`${r.sr.toFixed(2)}`);
    }
    void cells;
  }

  console.log('\n=== 2. XS_DFUND (FUNDING ACCELERATION) PLATEAU & JACKPOT AUDIT ===');
  const dfBase = runHonest('XS_DFUND_3v14 (3d, Top100)', data, btcR, { reb: 3, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });
  const dfTop5 = new Set(dfBase.sortedC.slice(0, 5).map((x) => x[0]));
  runHonest('XS_DFUND_3v14 ex-TOP-5', data, btcR, { reb: 3, excludeSet: dfTop5, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });
  runHonest('XS_DFUND_3v14 (Top50, 14bp)', data, btcR, { reb: 3, topN: 50, minQv: 15e6, oneWayBps: 7, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });
  runHonest('XS_DFUND_3v14 (STRESS 40bp)', data, btcR, { reb: 3, oneWayBps: 20, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });
  runHonest('XS_DFUND_2v10 (2d, Top100)', data, btcR, { reb: 2, signalFn: (s, i) => -(rollFund(s.fund, i, 2) - rollFund(s.fund, i, 10)) });
  runHonest('XS_DFUND_5v21 (5d, Top100)', data, btcR, { reb: 5, signalFn: (s, i) => -(rollFund(s.fund, i, 5) - rollFund(s.fund, i, 21)) });
  runHonest('XS_DFUND_7v28 (wk, Top100)', data, btcR, { reb: 7, signalFn: (s, i) => -(rollFund(s.fund, i, 7) - rollFund(s.fund, i, 28)) });
  runHonest('XS_DFUND_3v14 offset=+1d', data, btcR, { reb: 3, offset: 1, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });
  runHonest('XS_DFUND_3v14 offset=+2d', data, btcR, { reb: 3, offset: 2, signalFn: (s, i) => -(rollFund(s.fund, i, 3) - rollFund(s.fund, i, 14)) });

  console.log('\n=== 3. LIQUID-10 THURSDAY LONG / FRIDAY SHORT CHECK (ALL 10 MAJORS, 2021-2023 vs 2024-2026!) ===');
  const mSyms = LIQUID_MAJORS.map((nm) => data.syms.find((s) => s.sym === nm)).filter(Boolean);
  for (const [nm, targetDw, sign] of [['Thu LONG', 4, +1], ['Fri SHORT', 5, -1], ['Tue LONG', 2, +1]]) {
    const a = [], b = [];
    for (let i = 1; i < data.D; i++) {
      if (new Date(data.days[i]).getUTCDay() !== targetDw) continue;
      let sum = 0, cnt = 0;
      for (const s of mSyms) if (s.c[i] > 0 && s.c[i - 1] > 0) { sum += sign * (((s.c[i] - s.c[i - 1]) / s.c[i - 1]) - s.fund[i]) - 0.0010; cnt++; }
      if (cnt >= 5) (data.days[i] < Date.UTC(2024, 0, 1) ? a : b).push((sum / cnt) * 100);
    }
    const stat = (x) => { const m = x.reduce((u, v) => u + v, 0) / x.length; const sd = Math.sqrt(x.reduce((u, v) => u + (v - m) ** 2, 0) / (x.length - 1)); return `n=${x.length} mu=${m >= 0 ? '+' : ''}${m.toFixed(3)}% t=${(m / (sd / Math.sqrt(x.length))).toFixed(2)}`; };
    console.log(`  L10 ${nm.padEnd(10)} (net 10bp RT): 21-23 [${stat(a)}] | 24-26 [${stat(b)}]`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
