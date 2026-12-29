/**
 * FORENSIC WIN/LOSS AUTOPSY ACROSS ALL 4 SURVIVING SLEEVES (697 SYMS, 2021-2026)
 *   100% DIAGNOSTIC — ZERO PARAMETER SWEEPING, ZERO CHEATING!
 *
 * Inspects:
 *   1. C3 (LIQ20 h96 SPLIT50 0.5x): Winners vs Losers on pre-entry state, worst 10 episodes,
 *      intra-episode PnL path (24h, 48h, 72h, 96h) & BTC-regime split!
 *   2. T1 (Liquid-10 > SMA50 Vol25%, exact funding): Per-coin attribution, whipsaw duration
 *      (<=3d vs >=14d trades), and exact drawdown decomposition (2022 vs 2025 vs 2026).
 *   3. RM50 (RES_MOM_2_21 Top-50, SL+60%+5gap): Winners vs Losers, worst 10 weeks, top 10
 *      short-stopped coins, AND Daniel-Moskowitz (2016) Momentum-Crash test during C3 cascade weeks!
 *   4. L1_BASE (D14->60d BTCH f7d<=+0.21% SL+75%+5gap): Winners vs SLs on launch-window
 *      observables (r14d, drawdown from ATH, avgQv14, BTC 30d trend, funding std).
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
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
const retRange = (c, i, j) => (c[i] > 0 && c[j] > 0 ? (c[j] - c[i]) / c[i] : NaN);
const rollBeta = (c, btcR, endI, len) => { const xs = [], ys = []; for (let k = endI - len + 1; k <= endI; k++) if (k >= 1 && c[k] > 0 && c[k - 1] > 0) { xs.push(btcR[k]); ys.push((c[k] - c[k - 1]) / c[k - 1]); } if (xs.length < Math.floor(len * 0.7)) return NaN; const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let k = 0; k < xs.length; k++) { cov += (xs[k] - mx) * (ys[k] - my); vx += (xs[k] - mx) ** 2; } return vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1; };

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
  const btcSma50 = new Float64Array(D).fill(NaN);
  for (let i = 50; i < D; i++) { let s = 0, k = 0; for (let j = 1; j <= 50; j++) if (btcD.c[i - j] > 0) { s += btcD.c[i - j]; k++; } if (k >= 40) btcSma50[i] = s / k; }
  const dIdx = new Map(days.map((d, i) => [d, i]));
  console.log(`Loaded ${symsH.length} syms in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // =========================================================================
  // 1. C3 (LIQ20 h96 SPLIT50 0.5x) WIN vs LOSS AUTOPSY + PATH (24/48/72/96h)
  // =========================================================================
  const c3Eps = []; const c3Days = new Set(); let lock = -1, prevEpTs = -1e15;
  const altsH = symsH.filter((s) => s.sym !== 'BTCUSDT');
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const i = bsearch(s.bars, ts); if (i < 24 || i + 1 >= s.bars.length || s.bars[i][0] - s.bars[i - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = i - 23; k <= i; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      const r24 = ((s.bars[i][4] - s.bars[i - 24][4]) / s.bars[i - 24][4]) * 100;
      if (r24 <= -15) fl.push({ s, i, qv, r24, g: s.bars[i][4] > s.bars[i][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20);
    const legs = [], path = { 24: [], 48: [], 72: [], 96: [] };
    let greenFill = 0, avgFund = 0, fundCnt = 0;
    for (const c of cand) {
      avgFund += c.s.fund.get(c.s.bars[c.i][0]) || 0; fundCnt++;
      const leg = (md, hh = 96) => {
        let ei = c.i + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.bars.length - 2, c.i + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; ei = fd; }
        if (ei >= c.s.bars.length || !(c.s.bars[ei][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, ei + hh - 1);
        let f = 0; for (let j = ei; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[ei][1]) / c.s.bars[ei][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE', 96), b = leg('GREEN', 96);
      if (b !== null) greenFill++;
      if (a !== null && b !== null) legs.push({ sym: c.s.sym, r: 0.5 * a + 0.5 * b });
      else if (a !== null) legs.push({ sym: c.s.sym, r: 0.5 * a });
      else if (b !== null) legs.push({ sym: c.s.sym, r: 0.5 * b });
      for (const hh of [24, 48, 72, 96]) { const pa = leg('PURE', hh); if (pa !== null) path[hh].push(pa); }
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    const epPct = w * legs.reduce((a, x) => a + x.r, 0);
    const bi = bsearch(btcH.bars, ts);
    const btc24 = bi >= 24 ? ((btcH.bars[bi][4] - btcH.bars[bi - 24][4]) / btcH.bars[bi - 24][4]) * 100 : 0;
    const di = dIdx.get(Math.floor(ts / DAY_MS) * DAY_MS) ?? -1;
    const btcBull = di > 50 && Number.isFinite(btcSma50[di]) ? btcD.c[di - 1] > btcSma50[di] : false;
    const worstLeg = [...legs].sort((a, b) => a.r - b.r)[0];
    const bestLeg = [...legs].sort((a, b) => b.r - a.r)[0];
    const medAltDrop = med(cand.map((c) => c.r24));
    const daysSincePrev = (ts - prevEpTs) / DAY_MS;
    c3Eps.push({
      dt: new Date(ts).toISOString().slice(0, 13), ts, yr: new Date(ts).getUTCFullYear(), epPct,
      flush: (fl.length / active) * 100, btc24, btcBull, medAltDrop, greenRate: greenFill / cand.length * 100,
      avgFundPct: fundCnt ? (avgFund / fundCnt) * 100 : 0, daysSincePrev,
      p24: mean(path[24]) * 0.5, p48: mean(path[48]) * 0.5, p72: mean(path[72]) * 0.5, p96: mean(path[96]) * 0.5,
      worst: `${worstLeg.sym}:${worstLeg.r.toFixed(0)}%`, best: `${bestLeg.sym}:+${bestLeg.r.toFixed(0)}%`
    });
    for (let k = 0; k < 7; k++) c3Days.add(Math.floor(ts / DAY_MS) * DAY_MS + k * DAY_MS);
    prevEpTs = ts; lock = ts + 96 * HOUR_MS;
  }

  console.log('=== 1. C3 (LIQ20 h96) WIN vs LOSS AUTOPSY ===');
  const cW = c3Eps.filter((e) => e.epPct > 0), cL = c3Eps.filter((e) => e.epPct <= 0);
  console.log(`  Total: ${c3Eps.length} ep (${cW.length}W / ${cL.length}L = ${(cW.length / c3Eps.length * 100).toFixed(1)}%W) | AvgW=+${mean(cW.map((e) => e.epPct)).toFixed(2)}% AvgL=${mean(cL.map((e) => e.epPct)).toFixed(2)}%`);
  const cmp = (lbl, fn) => console.log(`  ${lbl.padEnd(24)} | WIN med=${med(cW.map(fn)).toFixed(2)} (mu=${mean(cW.map(fn)).toFixed(2)}) | LOSS med=${med(cL.map(fn)).toFixed(2)} (mu=${mean(cL.map(fn)).toFixed(2)})`);
  cmp('flush %', (e) => e.flush);
  cmp('BTC 24h %', (e) => e.btc24);
  cmp('LIQ20 med alt 24h %', (e) => e.medAltDrop);
  cmp('1stGreen fill %', (e) => e.greenRate);
  cmp('entry funding (bps)', (e) => e.avgFundPct * 100);
  cmp('days since prev ep', (e) => Math.min(90, e.daysSincePrev));
  cmp('PnL @ +24h (PURE 0.5x)', (e) => e.p24);
  cmp('PnL @ +48h (PURE 0.5x)', (e) => e.p48);
  cmp('PnL @ +72h (PURE 0.5x)', (e) => e.p72);
  cmp('PnL @ +96h (PURE 0.5x)', (e) => e.p96);
  const backToBack = c3Eps.filter((e) => e.daysSincePrev <= 7);
  const fresh = c3Eps.filter((e) => e.daysSincePrev > 7);
  console.log(`  Cluster check: <=7d since prev (${backToBack.length} ep) mu=${mean(backToBack.map((e) => e.epPct)).toFixed(2)}% WR=${(backToBack.filter((e) => e.epPct > 0).length / Math.max(1, backToBack.length) * 100).toFixed(0)}% | >7d fresh (${fresh.length} ep) mu=${mean(fresh.map((e) => e.epPct)).toFixed(2)}% WR=${(fresh.filter((e) => e.epPct > 0).length / Math.max(1, fresh.length) * 100).toFixed(0)}%`);
  const btcDropBig = c3Eps.filter((e) => e.btc24 <= -5), btcMild = c3Eps.filter((e) => e.btc24 > -5);
  console.log(`  BTC24 check: <=-5% (${btcDropBig.length} ep) mu=${mean(btcDropBig.map((e) => e.epPct)).toFixed(2)}% WR=${(btcDropBig.filter((e) => e.epPct > 0).length / Math.max(1, btcDropBig.length) * 100).toFixed(0)}% | >-5% (${btcMild.length} ep) mu=${mean(btcMild.map((e) => e.epPct)).toFixed(2)}% WR=${(btcMild.filter((e) => e.epPct > 0).length / Math.max(1, btcMild.length) * 100).toFixed(0)}%`);
  const h24Neg = c3Eps.filter((e) => e.p24 < -1), h24Pos = c3Eps.filter((e) => e.p24 >= -1);
  console.log(`  24h Path check: p24<-1% (${h24Neg.length}) -> final mu=${mean(h24Neg.map((e) => e.epPct)).toFixed(2)}% (WR ${(h24Neg.filter((e) => e.epPct > 0).length / Math.max(1, h24Neg.length) * 100).toFixed(0)}%) | p24>=-1% (${h24Pos.length}) -> final mu=${mean(h24Pos.map((e) => e.epPct)).toFixed(2)}%`);
  console.log('  Worst 8 C3 episodes:');
  for (const e of [...c3Eps].sort((a, b) => a.epPct - b.epPct).slice(0, 8)) {
    console.log(`    ${e.dt} | ep=${e.epPct.toFixed(2)}% | fl=${e.flush.toFixed(1)}% btc24=${e.btc24.toFixed(1)}% bull=${e.btcBull ? 'Y' : 'N'} gap=${Math.min(999, e.daysSincePrev).toFixed(0)}d | 24h=${e.p24.toFixed(1)}%->96h=${e.p96.toFixed(1)}% | W:${e.worst} B:${e.best}`);
  }

  // =========================================================================
  // 2. T1 (LIQUID-10 > SMA50 Vol25%, exact funding) PER-COIN & WHIPSAW AUDIT
  // =========================================================================
  console.log('\n=== 2. T1 (LIQUID-10 > SMA50 Vol25%, EXACT FUNDING) PER-COIN & WHIPSAW AUTOPSY ===');
  let whipLe3 = [], whipMid = [], whipGt14 = [];
  for (const sym of LIQUID_MAJORS) {
    const s = dPanel.find((x) => x.sym === sym); if (!s) continue;
    let inTr = false, trStart = 0, trPnl = 0, prevW = 0, tot = 0, feeTot = 0, fundTot = 0, entries = 0;
    for (let i = 51; i < D; i++) {
      if (!(s.c[i] > 0 && s.c[i - 1] > 0)) continue;
      let sum = 0, cnt = 0; for (let k = 1; k <= 50; k++) if (s.c[i - k] > 0) { sum += s.c[i - k]; cnt++; }
      let tgt = cnt >= 40 && s.c[i - 1] > sum / cnt ? 1 : 0;
      if (tgt > 0) { const rs = []; for (let k = 1; k <= 20; k++) if (s.c[i - k] > 0 && s.c[i - k - 1] > 0) rs.push((s.c[i - k] - s.c[i - k - 1]) / s.c[i - k - 1]); if (rs.length >= 12) { const mu = mean(rs), sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.min(1, 0.25 / sd); } }
      const fee = Math.abs(tgt - prevW) * 0.0005;
      const g = tgt * ((s.c[i] - s.c[i - 1]) / s.c[i - 1]);
      const fd = -tgt * s.fund[i];
      tot += g + fd - fee; feeTot += fee; fundTot += fd;
      if (!inTr && tgt > 0) { inTr = true; trStart = i; trPnl = g + fd - fee; entries++; }
      else if (inTr && tgt > 0) { trPnl += g + fd - fee; }
      else if (inTr && tgt === 0) {
        trPnl -= fee; const dur = i - trStart;
        if (dur <= 3) whipLe3.push(trPnl * 100); else if (dur <= 14) whipMid.push(trPnl * 100); else whipGt14.push(trPnl * 100);
        inTr = false;
      }
      prevW = tgt;
    }
    console.log(`  ${sym.padEnd(10)} | contrib=${(tot * 100 * 0.1).toFixed(2)}% (raw ${(tot * 100).toFixed(1)}%) | fund=${(fundTot * 100).toFixed(1)}% fee=${(feeTot * 100).toFixed(1)}% | entries=${entries}`);
  }
  console.log(`  T1 Duration buckets (raw coin %): <=3d (${whipLe3.length} tr) sum=${whipLe3.reduce((a, b) => a + b, 0).toFixed(1)}% mu=${mean(whipLe3).toFixed(2)}% | 4-14d (${whipMid.length} tr) sum=${whipMid.reduce((a, b) => a + b, 0).toFixed(1)}% mu=${mean(whipMid).toFixed(2)}% | >14d (${whipGt14.length} tr) sum=${whipGt14.reduce((a, b) => a + b, 0).toFixed(1)}% mu=${mean(whipGt14).toFixed(2)}%`);

  // =========================================================================
  // 3. RM50 (RES_MOM_2_21 Top-50, SL+60%+5gap) WIN/LOSS & MOMENTUM-CRASH TEST!
  // =========================================================================
  console.log('\n=== 3. RM50 (RES_MOM_2_21 Top-50, SL+60%) WIN/LOSS & DANIEL-MOSKOWITZ MOMENTUM-CRASH AUDIT ===');
  const weeks = []; const shortStopCoins = new Map();
  const sIdx = days.findIndex((d) => d >= Date.UTC(2021, 3, 1));
  let prevW = new Map();
  for (let i = Math.max(92, sIdx); i + 7 < D; i += 7) {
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
    const shorts = pool.slice(0, k), longs = pool.slice(pool.length - k);
    const newW = new Map();
    for (const x of longs) newW.set(x.s.sym, +0.5 / longs.length);
    for (const x of shorts) newW.set(x.s.sym, -0.5 / shorts.length);
    let turn = 0; for (const ky of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(ky) || 0) - (prevW.get(ky) || 0));
    let wkPnl = -turn * 0.0007, lPnl = 0, sPnl = 0, sls = 0;
    const symBy = new Map(pool.map((x) => [x.s.sym, x.s]));
    for (const [sym, w] of newW) {
      const s = symBy.get(sym); if (!s) continue;
      let cumRaw = 0, alive = true; const eP = s.c[i];
      for (let d = i + 1; d <= i + 7; d++) {
        if (!alive) continue;
        if (w < 0 && s.hi[d] >= eP * 1.60) {
          const loss = -0.65 - cumRaw; wkPnl += Math.abs(w) * loss; sPnl += Math.abs(w) * loss; sls++;
          shortStopCoins.set(sym, (shortStopCoins.get(sym) || 0) + 1); alive = false; continue;
        }
        const r = s.c[d] > 0 && s.c[d - 1] > 0 ? (s.c[d] - s.c[d - 1]) / s.c[d - 1] : 0;
        let step = w > 0 ? (r - s.fund[d]) : -(r - s.fund[d]);
        if (cumRaw + step < -1.0) { step = -1.0 - cumRaw; alive = false; }
        cumRaw += step; const dr = Math.abs(w) * step; wkPnl += dr; if (w > 0) lPnl += dr; else sPnl += dr;
      }
    }
    const btc7 = retRange(btcD.c, i, i + 7) * 100;
    const btcPrev30 = retRange(btcD.c, i - 30, i) * 100;
    const disp = (() => { const vs = pool.map((x) => x.sig); const m = mean(vs); return Math.sqrt(mean(vs.map((v) => (v - m) ** 2))) * 100; })();
    let inC3 = false; for (let d = i - 3; d <= i + 7; d++) if (d >= 0 && c3Days.has(days[d])) inC3 = true;
    const afterC3 = (() => { for (let d = i - 14; d <= i; d++) if (d >= 0 && c3Days.has(days[d])) return true; return false; })();
    weeks.push({ dt: new Date(days[i]).toISOString().slice(0, 10), yr: new Date(days[i]).getUTCFullYear(), wkPct: wkPnl * 100, lPct: lPnl * 100, sPct: sPnl * 100, sls, btc7, btcPrev30, disp, inC3, afterC3, btcBull: btcD.c[i - 1] > btcSma50[i] });
    prevW = newW;
  }
  const rW = weeks.filter((w) => w.wkPct > 0), rL = weeks.filter((w) => w.wkPct <= 0);
  console.log(`  Total: ${weeks.length} wks (${rW.length}W / ${rL.length}L = ${(rW.length / weeks.length * 100).toFixed(1)}%W) | AvgW=+${mean(rW.map((w) => w.wkPct)).toFixed(2)}% AvgL=${mean(rL.map((w) => w.wkPct)).toFixed(2)}% | LongSum=${(weeks.reduce((a, w) => a + w.lPct, 0)).toFixed(1)}% ShortSum=${(weeks.reduce((a, w) => a + w.sPct, 0)).toFixed(1)}%`);
  const rcmp = (lbl, fn) => console.log(`  ${lbl.padEnd(24)} | WIN med=${med(rW.map(fn)).toFixed(1)} (mu=${mean(rW.map(fn)).toFixed(1)}) | LOSS med=${med(rL.map(fn)).toFixed(1)} (mu=${mean(rL.map(fn)).toFixed(1)})`);
  rcmp('BTC prev 30d %', (w) => w.btcPrev30);
  rcmp('BTC fwd 7d %', (w) => w.btc7);
  rcmp('XS ResMom dispersion %', (w) => w.disp);
  rcmp('Short SL hits/wk', (w) => w.sls);
  const wAfterC3 = weeks.filter((w) => w.afterC3), wNoC3 = weeks.filter((w) => !w.afterC3);
  console.log(`  MOMENTUM-CRASH TEST (after C3 flush <=14d): C3(${wAfterC3.length} wk) mu=${mean(wAfterC3.map((w) => w.wkPct)).toFixed(2)}% WR=${(wAfterC3.filter((w) => w.wkPct > 0).length / Math.max(1, wAfterC3.length) * 100).toFixed(0)}% | Normal(${wNoC3.length} wk) mu=${mean(wNoC3.map((w) => w.wkPct)).toFixed(2)}% WR=${(wNoC3.filter((w) => w.wkPct > 0).length / Math.max(1, wNoC3.length) * 100).toFixed(0)}%`);
  const wBull = weeks.filter((w) => w.btcBull), wBear = weeks.filter((w) => !w.btcBull);
  console.log(`  BTC Regime check: BULL(${wBull.length} wk) mu=${mean(wBull.map((w) => w.wkPct)).toFixed(2)}% WR=${(wBull.filter((w) => w.wkPct > 0).length / wBull.length * 100).toFixed(0)}% | BEAR(${wBear.length} wk) mu=${mean(wBear.map((w) => w.wkPct)).toFixed(2)}% WR=${(wBear.filter((w) => w.wkPct > 0).length / wBear.length * 100).toFixed(0)}%`);
  const wHighDisp = weeks.filter((w) => w.disp >= med(weeks.map((x) => x.disp))), wLowDisp = weeks.filter((w) => w.disp < med(weeks.map((x) => x.disp)));
  console.log(`  Dispersion split: HIGH(${wHighDisp.length}) mu=${mean(wHighDisp.map((w) => w.wkPct)).toFixed(2)}% | LOW(${wLowDisp.length}) mu=${mean(wLowDisp.map((w) => w.wkPct)).toFixed(2)}%`);
  console.log('  Worst 8 RM50 weeks:');
  for (const w of [...weeks].sort((a, b) => a.wkPct - b.wkPct).slice(0, 8)) {
    console.log(`    ${w.dt} | net=${w.wkPct.toFixed(2)}% (L:${w.lPct.toFixed(1)}% S:${w.sPct.toFixed(1)}%) sl=${w.sls} | btc30=${w.btcPrev30.toFixed(0)}% btc7=${w.btc7.toFixed(0)}% disp=${w.disp.toFixed(0)}% C3=${w.afterC3 ? 'Y' : 'N'}`);
  }
  console.log('  Top 8 most-stopped RM50 shorts:', [...shortStopCoins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s, n]) => `${s}:${n}`).join(', '));

  // =========================================================================
  // 4. L1_BASE (D14->60d BTCH f7d<=+0.21% SL+75%+5gap) WIN vs SL AUTOPSY
  // =========================================================================
  console.log('\n=== 4. L1_BASE (D14->60d f7d<=+0.21% SL+75%) WIN vs SL AUTOPSY ===');
  const newAll = symsH.filter((s) => s.sym !== 'BTCUSDT' && s.firstTs > Date.UTC(2021, 2, 1) && s.firstTs < Date.UTC(2026, 8, 1) && !isSeamDate(s.firstTs) && s.bars.length >= 720 && !(s.origin === 'UNSEEN' && s.firstTs < Date.UTC(2025, 0, 3)));
  const lRows = [];
  for (const s of newAll) {
    const b = s.bars, ei = 336; if (ei >= b.length || !(b[ei][1] > 0)) continue;
    let f7d = 0, fArr = []; for (let k = 0; k < 168; k++) { const fr = s.fund.get(b[k][0]) || 0; f7d += fr; fArr.push(fr); }
    if (f7d > 0.0021) continue;
    let peak = 0, qvSum = 0; for (let k = 0; k < ei; k++) { if (b[k][2] > peak) peak = b[k][2]; qvSum += b[k][6] || 0; }
    const r14 = ((b[ei][1] - b[0][1]) / b[0][1]) * 100;
    const ddFromAth = peak > 0 ? ((b[ei][1] - peak) / peak) * 100 : 0;
    const avgQv14M = qvSum / 14 / 1e6;
    const fMean = mean(fArr), fStd = Math.sqrt(mean(fArr.map((x) => (x - fMean) ** 2))) * 10000;
    const entry = b[ei][1], endMax = Math.min(b.length - 1, ei + 1439);
    let exitIdx = endMax, exitPrice = b[endMax][4], stopped = false, fp = 0;
    for (let j = ei; j <= endMax; j++) {
      fp += (s.fund.get(b[j][0]) || 0) * 100;
      if (((b[j][2] - entry) / entry) * 100 >= 75) { exitPrice = entry * 1.80; exitIdx = j; stopped = true; break; }
    }
    const b0 = btcMap.get(b[ei][0]), b1 = btcMap.get(b[exitIdx][0]);
    const h = b0 && b1 ? ((b1[4] - b0[1]) / b0[1]) * 100 : 0;
    const net = ((entry - exitPrice) / entry) * 100 + fp + h - 0.60;
    const di = dIdx.get(Math.floor(b[ei][0] / DAY_MS) * DAY_MS) ?? -1;
    const btc30 = di >= 30 ? retRange(btcD.c, di - 30, di) * 100 : 0;
    lRows.push({ sym: s.sym, net, stopped, f7dPct: f7d * 100, fStdBps: fStd, r14, ddFromAth, avgQv14M, btc30 });
  }
  const lW = lRows.filter((r) => r.net > 0), lS = lRows.filter((r) => r.stopped);
  console.log(`  Total: ${lRows.length} (${lW.length}W = ${(lW.length / lRows.length * 100).toFixed(0)}%W | ${lS.length} SL+75% = ${(lS.length / lRows.length * 100).toFixed(0)}%) | AvgW=+${mean(lW.map((r) => r.net)).toFixed(1)}% AvgSL=${mean(lS.map((r) => r.net)).toFixed(1)}%`);
  const lcmp = (lbl, fn) => console.log(`  ${lbl.padEnd(24)} | WIN med=${med(lW.map(fn)).toFixed(2)} | SL med=${med(lS.map(fn)).toFixed(2)}`);
  lcmp('launch 14d ret %', (r) => r.r14);
  lcmp('dd from D1-14 ATH %', (r) => r.ddFromAth);
  lcmp('avg daily qv ($M)', (r) => r.avgQv14M);
  lcmp('f7d cum %', (r) => r.f7dPct);
  lcmp('f7d hourly std (bps)', (r) => r.fStdBps);
  lcmp('BTC prev 30d %', (r) => r.btc30);
}

main().catch((e) => { console.error(e); process.exit(1); });
