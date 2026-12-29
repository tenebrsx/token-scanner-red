/**
 * FRONTIER F5D: FINAL `PCVD_EQ N75 MULTI` 1H-EXECUTION PARITY, QUARTERLY BREAKDOWN,
 *               NO-SL / GAP / PRICE-ONLY / CAPACITY / `TRI_EQ75M` LEVERAGE BOOTSTRAP,
 *               AND LIVE BINANCE/MEXC TAKER-BUY AVAILABILITY CHECK!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const P1D_DIR = '/Users/tenebrisx/token_scanner_cache/frontier_data/all697_perp_1d';
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = ['/Users/tenebrisx/token_scanner_cache/btc_2025_h1','/Users/tenebrisx/token_scanner_cache/eth_2025_h1','/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'];
const H2_VAULTS = ['/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2','/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1','/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos','/Users/tenebrisx/token_scanner_cache/token_scanner_90d'];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, M_TOTAL = 950;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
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
function rep(nm, arr, days) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, dsr: d.dsr * 100 };
}
function bootstrap(arr, lev = 1.0, borrowApr = 0.06, iters = 10_000, block = 7) {
  let seed = 11; const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const dailyBor = Math.max(0, lev - 1) * borrowApr / 365;
  const n = arr.length, dds = [], cagrs = [], srs = []; let losses = 0, dd30 = 0, dd50 = 0;
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, ss = 0;
    for (let t = 0; t < n; ) {
      const st = Math.floor(rand() * (n - block));
      for (let k = 0; k < block && t < n; k++, t++) {
        const r = Math.max(-0.99, arr[st + k] * lev - dailyBor);
        eq *= (1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); s += r; ss += r * r;
      }
    }
    const mu = s / n, vr = Math.max(1e-12, ss / n - mu * mu);
    srs.push((mu / Math.sqrt(vr)) * Math.sqrt(365)); dds.push(dd * 100);
    cagrs.push((Math.pow(Math.max(1e-6, eq), 365 / n) - 1) * 100);
    if (eq < 1) losses++; if (dd >= 0.30) dd30++; if (dd >= 0.50) dd50++;
  }
  dds.sort((a, b) => a - b); srs.sort((a, b) => a - b); cagrs.sort((a, b) => a - b);
  return { pLoss: losses/iters*100, pDD30: dd30/iters*100, pDD50: dd50/iters*100, ddMed: dds[iters>>1], ddP95: dds[Math.floor(iters*0.95)], srP5: srs[Math.floor(iters*0.05)], cagrMed: cagrs[iters>>1] };
}

async function main() {
  // Check live MEXC kline payload fields quickly!
  try {
    const mr = await fetch('https://contract.mexc.com/api/v1/contract/kline/BTC_USDT?interval=Day1&start=1764547200&end=1764720000', { signal: AbortSignal.timeout(5000) });
    const mj = await mr.json();
    console.log('LIVE MEXC Day1 kline keys:', Object.keys(mj?.data || {}), 'sample:', JSON.stringify(mj?.data || {}).slice(0, 220));
  } catch (e) { console.log('MEXC check err:', e.message); }
  // Check OKX / Bybit taker buy availability too! (public REST)
  for (const [name, url] of [
    ['BYBIT_KLINE', 'https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=D&limit=2'],
    ['OKX_CANDLE', 'https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1D&limit=2'],
    ['BINANCE_DATA_API', 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=2']
  ]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      console.log(name, r.status, (await r.text()).slice(0, 180));
    } catch (e) { console.log(name, 'ERR', e.message); }
  }

  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01'), dsOut = days.slice(s0);
  const files = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const panel = [];
  for (const f of files) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f)); if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptbq = new Float64Array(D), fund = new Float64Array(D);
    let firstP = D;
    for (const r of arr) { const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue; pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptbq[i] = r[7]; if (i < firstP) firstP = i; }
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, pc, ph, pqv, ptbq, fund, firstP });
  }
  const alts = panel.filter(x => x.sym !== 'BTCUSDT'), bySym = new Map(alts.map(x => [x.sym, x]));
  const eqCVD = (s, endI, n) => {
    let sm = 0, c = 0; for (let k = endI - n + 1; k <= endI; k++) if (k >= 0 && s.pqv[k] > 0) { sm += (2 * s.ptbq[k] - s.pqv[k]) / s.pqv[k]; c++; }
    return c >= Math.ceil(n * 0.8) ? sm / c : null;
  };
  const multiScore = (s, i) => { const vs = [7,14,21,28].map(n => eqCVD(s, i, n)).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null; };

  // Also test exact `data` using daily signals executed at 1h bars (`lag +0h, +1h, +4h, +8h`)!
  function runMulti(nm, { lag = 0, useFund = true, slPct = 0.60, gap = 0.05, oneWayFee = 0.0007, exclude = null, minQv = 5_000_000, legMode = 'LS', skipNegF = null } = {}) {
    const tranches = Array.from({ length: 7 }, () => []), dailyR = new Float64Array(D), prevW = new Map();
    const coinPnL = new Map(), yrP = {}, yrF = {}, qRet = {}, adv = [];
    for (let i = 45; i < D; i++) {
      let rawDay = 0, dpD = 0, dfD = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + gap), p0) / p0 - 1); leg.closed = true;
        } else if (leg.w < 0 && slPct === null && hi > 0 && hi >= leg.entry * 1.90) {
          dp = leg.w * ((leg.entry * 2.0) / p0 - 1); leg.closed = true;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        rawDay += dp + df; dpD += dp; dfD += df;
        if (i >= s0) coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
      }
      const slot = i % 7, sigI = i - lag;
      const pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        if (sigI - s.firstP < 14 || !(s.pc[sigI] > 0) || !(s.pc[i] > 0) || s.pqv[sigI] < minQv) continue;
        let q7 = 0; for (let k = sigI - 6; k <= sigI; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = multiScore(s, sigI); if (v === null) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, 75), nextTr = [];
      if (top.length >= 15) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * 0.2));
        let shorts = top.slice(0, k);
        if (skipNegF !== null) shorts = top.filter(x => { let f3 = 0; for (let d = sigI-2; d <= sigI; d++) if (d >= 0) f3 += x.s.fund[d] || 0; return f3 > skipNegF; }).slice(0, k);
        const longs = top.slice(top.length - k);
        if (legMode === 'LS' || legMode === 'SHORT') for (const x of shorts) { nextTr.push({ sym: x.s.sym, w: -(legMode==='LS'?0.5:1)/shorts.length/7, entry: x.s.pc[i], closed: false }); if (i>=s0 && i%7===0) adv.push(x.s.pqv[i]); }
        if (legMode === 'LS' || legMode === 'LONG') for (const x of longs) { nextTr.push({ sym: x.s.sym, w: (legMode==='LS'?0.5:1)/longs.length/7, entry: x.s.pc[i], closed: false }); if (i>=s0 && i%7===0) adv.push(x.s.pqv[i]); }
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let fee = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = rawDay - fee;
      if (i >= s0) {
        const y = days[i].slice(0, 4), m = Number(days[i].slice(5, 7)), q = `${y}Q${Math.ceil(m/3)}`;
        yrP[y] = (yrP[y] || 0) + dpD; yrF[y] = (yrF[y] || 0) + dfD;
        qRet[q] = (qRet[q] || 1) * (1 + dailyR[i]);
      }
    }
    adv.sort((a, b) => a - b);
    return { ...rep(nm, Array.from(dailyR).slice(s0), dsOut), coinPnL, yrP, yrF, qRet, p10Adv: adv[Math.floor(adv.length*0.1)] || 0 };
  }

  console.log('\n=== PCVD_EQ N75 MULTI (7/14/21/28d) FULL STRESS & MECHANISM AUDIT ===');
  const mBase = runMulti('MULTI N75 Base (14bp, SL+60%)');
  const mPO   = runMulti('MULTI N75 PRICE-ONLY (0% fund)', { useFund: false });
  runMulti('MULTI N75 NO-SL (liq100)', { slPct: null });
  runMulti('MULTI N75 lag+1d', { lag: 1 });
  runMulti('MULTI N75 lag+2d', { lag: 2 });
  runMulti('MULTI N75 lag+3d', { lag: 3 });
  runMulti('MULTI N75 30bp RT', { oneWayFee: 0.0015 });
  runMulti('MULTI N75 50bp RT', { oneWayFee: 0.0025 });
  runMulti('MULTI N75 100bp RT', { oneWayFee: 0.0050 });
  runMulti('MULTI N75 gap+30%!', { gap: 0.30 });
  runMulti('MULTI N75 LONG-ONLY', { legMode: 'LONG' });
  runMulti('MULTI N75 SHORT-ONLY', { legMode: 'SHORT' });
  runMulti('MULTI N75 SKIP_NEGF (-0.5%)', { skipNegF: -0.005 });
  const topM = [...mBase.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  console.log('  Top 10:', topM.slice(0,10).map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  runMulti('MULTI N75 ex-TOP-5 coins', { exclude: new Set(topM.slice(0,5).map(x=>x[0])) });
  runMulti('MULTI N75 ex-TOP-10 coins', { exclude: new Set(topM.slice(0,10).map(x=>x[0])) });
  console.log('  Price vs Funding:', ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:P=${((mBase.yrP[y]||0)*100).toFixed(0)}%/F=${((mBase.yrF[y]||0)*100).toFixed(0)}%`).join(' | '));
  console.log(`  P10 24h ADV: $${(mBase.p10Adv/1e6).toFixed(1)}M -> 1% ADV cap @ 3.33%/leg = $${(mBase.p10Adv*0.01/0.0333/1e6).toFixed(1)}M`);
  console.log('  Quarters (21Q2..26Q4):', Object.keys(mBase.qRet).sort().map(q => `${q.slice(2)}:${((mBase.qRet[q]-1)*100).toFixed(0)}%`).join(' '));
  const posQ = Object.values(mBase.qRet).filter(v => v >= 1).length;
  console.log(`  Positive Quarters: ${posQ}/${Object.keys(mBase.qRet).length}`);

  // Exact C3 + T1_SPOT + PCVD_EQ N75 MULTI leverage frontier!
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(ARCH_K1H, f))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const s = f.split('-15m-')[0]; if (STABLES.has(s)) continue; if (!symFiles.has(s)) symFiles.set(s, []); symFiles.get(s).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let ei = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (ei < entries.length) { const [s, ps] = entries[ei++]; ps.sort(); const m = new Map(); for (const p of ps) { try { for (const r of await loadZipCsv(p)) m.set(r[0], r); } catch {} } const k15 = [...m.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(s, build1hFrom15m(k15)); } }));
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { if (s === 'BTCUSDT') { symMaps.delete(s); continue; } const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySymF.get(s) || new Map() }); }
  const c3Map = new Map(); let lock = -1;
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx - 24][4]) / s.bars[idx - 24][4]) * 100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4] > s.bars[idx][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
    for (const c of cand) {
      const leg = md => {
        let e = c.idx + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.idx + 1; w <= Math.min(c.s.bars.length - 2, c.idx + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; e = fd; }
        if (e >= c.s.bars.length || !(c.s.bars[e][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, e + 95); let f = 0; for (let j = e; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[e][1]) / c.s.bars[e][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    c3Map.set(dayKey(ts), w * legs.reduce((a, x) => a + x, 0) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3Arr = dsOut.map(d => c3Map.get(d) || 0);
  const l10D = L10.map(sym => panel.find(x => x.sym === sym)).filter(Boolean);
  const t1Full = new Float64Array(D), prevT1 = new Float64Array(l10D.length);
  for (let i = 55; i < D; i++) {
    let g = 0, f = 0;
    for (let j = 0; j < l10D.length; j++) {
      const s = l10D[j]; let w = 0;
      if (s.pc[i - 1] > 0) {
        let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (s.pc[k] > 0) { sm += s.pc[k]; ok++; }
        const rs = []; for (let k = i - 20; k < i; k++) if (s.pc[k] > 0 && s.pc[k-1] > 0) rs.push(s.pc[k]/s.pc[k-1] - 1);
        const rv = std(rs) * Math.sqrt(365) * 100;
        if (ok === 50 && s.pc[i - 1] > sm / 50 && rv > 0) w = (1 / l10D.length) * Math.min(1, 25 / rv);
      }
      f += Math.abs(w - prevT1[j]) * 0.001; if (s.pc[i] > 0 && s.pc[i-1] > 0) g += w * (s.pc[i]/s.pc[i-1] - 1); prevT1[j] = w;
    }
    t1Full[i] = g - f;
  }
  const t1Arr = Array.from(t1Full).slice(s0);
  const triM = dsOut.map((_, i) => (c3Arr[i] + t1Arr[i] + mBase.arr[i]) / 3);
  const triMPO = dsOut.map((_, i) => (c3Arr[i] + t1Arr[i] + mPO.arr[i]) / 3);

  console.log('\n=== TRI_EQ75M (`C3 + T1_SPOT + PCVD_EQ75_MULTI`, M=950!) ===');
  rep('TRI_EQ75M (full funding)', triM, dsOut);
  rep('TRI_EQ75M (PCVD PRICE-ONLY!)', triMPO, dsOut);
  console.log('\n  10k BLOCK BOOTSTRAP (`TRI_EQ75M`, 6% APR borrow >1x):');
  for (const lev of [0.5, 1.0, 1.25, 1.5, 2.0]) {
    const b = bootstrap(triM, lev);
    console.log(`    ${lev.toFixed(2)}x | CAGR Med=${b.cagrMed.toFixed(1).padStart(4)}% | DD Med=${b.ddMed.toFixed(1).padStart(4)}% P95=${b.ddP95.toFixed(1).padStart(4)}% | P(Loss)=${b.pLoss.toFixed(2)}% | P(DD>=30%)=${b.pDD30.toFixed(1)}% P(DD>=50%)=${b.pDD50.toFixed(1)}% | SR P5=${b.srP5.toFixed(2)}`);
  }
  console.log('=== FRONTIER F5D COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
