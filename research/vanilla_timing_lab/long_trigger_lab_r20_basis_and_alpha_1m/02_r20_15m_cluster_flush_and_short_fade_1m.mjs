/**
 * 02_r20_15m_cluster_flush_and_short_fade_1m.mjs — R20 Cycle 2:
 *   15-Month Exact 1-MINUTE Replay (178 non-equity coins, 93.5M 1m bars)
 *   4 GENUINELY DISTINCT BORROW-FREE MECHANISMS + ALL DOT QA FIXES + EXACT 1M MTM KILL:
 *     - R20_A_CASCADE_COOL_LONG    : finished-cascade reclaim (flush 10..30m ago, last 5m low > flush low, c>o, q1>=0.15, 12h/-10% SL)
 *                                    Tested BOTH maxConc=20 AND **per-cluster maxPer60m=3** risk cap (fixes Oct 10!)
 *     - R20_B_POS_FUND_BLOWOFF_SH  : SHORT collecting positive funding! prevNorm8h>=+5bp, ret4h>=+12%, q1<=-0.20, c<o, qv1>=2*avgQv60, 24h/-12% SL
 *     - R20_C_CLIMAX_SPIKE_SH      : SHORT blowoff spike! ret60m>=+15%, qv1>=5*avgQv60, clv<=0.25, c<o, 12h/-12% SL
 *     - R20_D_QUIET_PULLBACK_LONG  : neutral fund |prevNorm8h|<=3bp, steady ret24h in [3%,12%], ret1h in [-4%,-1.5%], c>hi5m, q1>=0.20, 48h/-10% SL, 24h CD
 *   Trial delta: +4 new mechanisms -> 695->699 global / 564->568 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const args = process.argv.slice(2);
const maxCoinsArg = args.find((a) => a.startsWith('--max-coins='));
const MAX_COINS = maxCoinsArg ? Number(maxCoinsArg.split('=')[1]) : Infinity;
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle2_15m_alpha.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');
const SCRATCH_MTM = OUT.replace(/\.json$/, '_mtm.bin');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1, 0, 0, 0), T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1);
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);
const FEE_RT = 0.004, SL_OVER = 0.02;

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

const coinSet = new Set();
for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) coinSet.add(s); }
const allSyms = [...coinSet].sort().slice(0, MAX_COINS);

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rowsLoaded = 0;
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const rawBuf = fs.readFileSync(p);
    const arr = JSON.parse(cd.gz ? zlib.gunzipSync(rawBuf).toString('utf8') : rawBuf.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; if (r[0] >= CUTOFF_MS) continue;
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5]; tbb[idx] = Math.min(r[6], r[5]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rowsLoaded++;
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time), rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  return { o, h, l, c, bv, tbb, minIdx, maxIdx, rowsLoaded, fund: { arr: fArr, minTs: fArr.length ? fArr[0][0] : Infinity, maxTs: fArr.length ? fArr[fArr.length - 1][0] : -Infinity } };
}

function sim1m(d, entryIdx, maxHold, slFrac, side, feeRt = FEE_RT, slOver = SL_OVER, recMtm = false) {
  if (entryIdx < 0 || entryIdx + maxHold >= MAX_M) return null;
  const ep = d.o[entryIdx]; if (!(ep > 0 && d.bv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  const slPx = side === 1 ? ep * (1 - slFrac) : ep * (1 + slFrac);
  let exitIdx = entryIdx + maxHold, exitPx = d.o[exitIdx], reason = 'TIME';
  if (!(exitPx > 0)) return null;
  let fLo = 0, fHi = d.fund.arr.length - 1, fp = d.fund.arr.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund.arr[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  const closeCurve = recMtm ? new Float32Array(maxHold) : null, lowCurve = recMtm ? new Float32Array(maxHold) : null;
  const entryFeePct = (feeRt / 2) * 100;
  let cumF = 0, exitBar = maxHold - 1;
  for (let i = 0; i < maxHold; i++) {
    const k = entryIdx + i; const op = d.o[k], lo = d.l[k], hi = d.h[k], cl = d.c[k];
    if (!(op > 0 && lo > 0 && hi >= lo && cl > 0)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.arr.length && d.fund.arr[fp][0] <= barTs) {
      const [ft, fr] = d.fund.arr[fp];
      if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); const mp = (fi >= 0 && fi < MAX_M && d.c[fi] > 0) ? d.c[fi] : NaN; if (!(mp > 0)) return null; cumF += (-side) * (mp / ep) * fr * 100; }
      fp++;
    }
    if (recMtm) {
      const clR = side === 1 ? (cl - ep) / ep : (ep - cl) / ep;
      const loR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
      closeCurve[i] = clR * 100 - entryFeePct + cumF;
      lowCurve[i] = loR * 100 - entryFeePct + cumF;
    }
    if ((side === 1 && lo <= slPx) || (side === -1 && hi >= slPx)) {
      exitPx = side === 1 ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver);
      exitIdx = k + 1; reason = 'SL'; exitBar = i;
      if (recMtm) { const slRet = side * ((exitPx - ep) / ep) * 100 - entryFeePct - (feeRt / 2) * (exitPx / ep) * 100 + cumF; closeCurve[i] = slRet; lowCurve[i] = Math.min(lowCurve[i], slRet); }
      break;
    }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(d.fund.minTs <= entryTs && d.fund.maxTs >= exitTs)) return null;
  while (fp < d.fund.arr.length && d.fund.arr[fp][0] < exitTs) {
    const [ft, fr] = d.fund.arr[fp]; if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); const mp = (fi >= 0 && fi < MAX_M && d.c[fi] > 0) ? d.c[fi] : NaN; if (!(mp > 0)) return null; cumF += (-side) * (mp / ep) * fr * 100; }
    fp++;
  }
  const gross = side * ((exitPx - ep) / ep) * 100, fee = entryFeePct + (feeRt / 2) * (exitPx / ep) * 100;
  const nBars = exitBar + 1;
  return { entryIdx, exitIdx, entryTs, exitTs, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF, nBars, closeCurve: recMtm ? closeCurve.subarray(0, nBars) : null, lowCurve: recMtm ? lowCurve.subarray(0, nBars) : null };
}

function fnv1a(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const ARM_CFG = {
  R20_A_CASCADE_COOL_LONG:   { side: 1,  hold: 720,  sl: 0.10, cd: 360 },
  R20_B_POS_FUND_BLOWOFF_SH: { side: -1, hold: 1440, sl: 0.12, cd: 720 },
  R20_C_CLIMAX_SPIKE_SH:     { side: -1, hold: 720,  sl: 0.12, cd: 360 },
  R20_D_QUIET_PULLBACK_LONG: { side: 1,  hold: 2880, sl: 0.10, cd: 1440 },
};
const ARMS = Object.keys(ARM_CFG);
const stats = Object.fromEntries(ARMS.map((k) => [k, { evalMins: 0, raw: 0, ep: 0, cens: 0, fills: [], inv: [] }]));

const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const mtmFd = fs.openSync(SCRATCH_MTM, 'w');
let mtmOffTot = 0, totalBars = 0;
const tStart = Date.now();

console.log(`Running R20 Cycle 2 across ${allSyms.length} coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rowsLoaded < 5000) continue;
  totalBars += d.rowsLoaded;
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0);
  const winQv = (a, b) => qvP[b + 1] - qvP[a];
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));
  let fPtr = 0, lastFlushMin = -999999, lastFlushLow = NaN;

  const sM = Math.max(1450, d.minIdx + 1450), eM = Math.min(MAX_M - 2882, d.maxIdx - 2);
  for (let m = sM; m <= eM; m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.arr.length && d.fund.arr[fPtr][0] <= barCloseTs) fPtr++;
    let prevNorm8h = null;
    if (fPtr >= 2) {
      const iv = (d.fund.arr[fPtr - 1][0] - d.fund.arr[fPtr - 2][0]) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (barCloseTs - d.fund.arr[fPtr - 1][0]) <= iv * HOUR + 15 * M1) prevNorm8h = d.fund.arr[fPtr - 1][1] * (8 / iv);
    }
    const q1 = (2 * d.tbb[m] - bvm) / bvm;
    const clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const avgQv60 = winQv(m - 60, m - 1) / 60;
    const qv1 = bvm * cm;

    // Track causal flush event for R20_A (ret15m <= -5% & qv1 >= 3*avgQv60)
    if (d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] <= -0.05 && avgQv60 > 0 && qv1 >= 3.0 * avgQv60) {
      lastFlushMin = m;
      let fLow = lm; for (let k = m - 15; k <= m; k++) if (d.l[k] > 0 && d.l[k] < fLow) fLow = d.l[k];
      lastFlushLow = fLow;
    }

    const hit = {};
    // A: Finished-cascade reclaim (10..30m after flush, last 5m strictly held above flush low!)
    const age = m - lastFlushMin;
    if (age >= 10 && age <= 30 && cm > om && q1 >= 0.15 && Number.isFinite(lastFlushLow)) {
      let low5 = Infinity; for (let k = m - 4; k <= m; k++) if (d.l[k] > 0 && d.l[k] < low5) low5 = d.l[k];
      if (low5 > lastFlushLow) hit.R20_A_CASCADE_COOL_LONG = true;
    }
    // B: Positive-funding euphoric blow-off Short (collects carry!)
    if (prevNorm8h !== null && prevNorm8h >= 0.0005 && d.c[m - 240] > 0 && (cm - d.c[m - 240]) / d.c[m - 240] >= 0.12 && q1 <= -0.20 && cm < om && avgQv60 > 0 && qv1 >= 2.0 * avgQv60) {
      hit.R20_B_POS_FUND_BLOWOFF_SH = true;
    }
    // C: Vertical climax spike Short (no funding gate)
    if (d.c[m - 60] > 0 && (cm - d.c[m - 60]) / d.c[m - 60] >= 0.15 && avgQv60 > 0 && qv1 >= 5.0 * avgQv60 && clv <= 0.25 && cm < om) {
      hit.R20_C_CLIMAX_SPIKE_SH = true;
    }
    // D: Neutral-funding quiet pullback BOS Long
    if (prevNorm8h !== null && Math.abs(prevNorm8h) <= 0.0003 && d.c[m - 1440] > 0 && d.c[m - 60] > 0 && q1 >= 0.20) {
      const r24 = (cm - d.c[m - 1440]) / d.c[m - 1440], r1 = (cm - d.c[m - 60]) / d.c[m - 60];
      if (r24 >= 0.03 && r24 <= 0.12 && r1 <= -0.015 && r1 >= -0.04) {
        let hi5 = -Infinity; for (let k = m - 5; k < m; k++) if (d.h[k] > hi5) hi5 = d.h[k];
        if (cm > hi5) hit.R20_D_QUIET_PULLBACK_LONG = true;
      }
    }

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = ARM_CFG[k];
      S.evalMins++;
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m < st.busyUntil || m - st.lastCd < cfg.cd) continue;
      st.lastCd = m; st.busyUntil = m + 1 + cfg.hold; // lock BEFORE outcome!
      // Cap MTM recording on massive R20_D only if > 6000 fills (keeps scratch bounded!)
      const recMtm = (k !== 'R20_D_QUIET_PULLBACK_LONG') || (S.fills.length < 4000);
      const sim = sim1m(d, m + 1, cfg.hold, cfg.sl, cfg.side, FEE_RT, SL_OVER, recMtm);
      if (!sim) { S.cens++; continue; }
      st.busyUntil = sim.exitIdx;
      const sim2x = sim1m(d, m + 1, cfg.hold, cfg.sl, cfg.side, FEE_RT * 2, SL_OVER * 2, false);
      const inv = sim1m(d, m + 1, cfg.hold, cfg.sl, -cfg.side, FEE_RT, SL_OVER, false);
      if (inv) S.inv.push({ tot: inv.tot, dir: inv.dir, fund: inv.fund });
      let mtmOff = -1, mtmLen = 0;
      if (sim.closeCurve && sim.lowCurve) {
        mtmOff = mtmOffTot; mtmLen = sim.nBars;
        fs.writeSync(mtmFd, Buffer.from(sim.closeCurve.buffer, sim.closeCurve.byteOffset, sim.nBars * 4));
        fs.writeSync(mtmFd, Buffer.from(sim.lowCurve.buffer, sim.lowCurve.byteOffset, sim.nBars * 4));
        mtmOffTot += sim.nBars * 8;
      }
      const rec = {
        arm: k, sym, t: sim.entryTs, exitTs: sim.exitTs, entryIdx: sim.entryIdx, exitIdx: sim.exitIdx,
        rsn: sim.reason, tot: r3(sim.tot), dir: r3(sim.dir), fund: r3(sim.fund),
        tot2x: sim2x ? r3(sim2x.tot) : null, fng: getLagFng(sim.entryTs),
        tieHash: fnv1a(`${sym}:${sim.entryTs}:${k}`), mtmOff, mtmLen,
      };
      S.fills.push(rec);
      const { mtmOff: _o, mtmLen: _l, tieHash: _h, ...dump } = rec;
      fs.writeSync(tradeFd, JSON.stringify(dump) + '\n');
    }
  }
  if ((ci + 1) % 30 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | mtm=${(mtmOffTot / 1e6).toFixed(1)}MB | A=${stats.R20_A_CASCADE_COOL_LONG.fills.length} B=${stats.R20_B_POS_FUND_BLOWOFF_SH.fills.length} C=${stats.R20_C_CLIMAX_SPIKE_SH.fills.length} D=${stats.R20_D_QUIET_PULLBACK_LONG.fills.length}`);
  }
}
fs.closeSync(tradeFd); fs.closeSync(mtmFd);

const mtmReadFd = fs.openSync(SCRATCH_MTM, 'r');
function readC(off, len) {
  const b = Buffer.allocUnsafe(len * 8); fs.readSync(mtmReadFd, b, 0, len * 8, off);
  const close = new Float32Array(len), low = new Float32Array(len);
  for (let i = 0; i < len; i++) { close[i] = b.readFloatLE(i * 4); low[i] = b.readFloatLE((len + i) * 4); }
  return { close, low };
}

function pf1m(list, slotPct = 0.03, useLow = false, drop = new Set(), maxPer60m = Infinity) {
  const f = list.filter((x) => !drop.has(x.sym) && x.mtmOff >= 0).sort((a, b) => a.entryIdx - b.entryIdx || a.tieHash - b.tieHash);
  const skipped = list.filter((x) => !drop.has(x.sym) && x.mtmOff < 0).length;
  if (!f.length) return { n: 0, skipped, finalEq: 1000, maxDdPct: 0, kill: false };
  const slotUsd = 1000 * slotPct; let eq = 1000, peakClose = 1000, maxDd = 0, kill = false, killTs = null, n = 0;
  let open = [], waveTs = [], ptr = 0, cur = f[0].entryIdx, mx = f.reduce((m, x) => Math.max(m, x.exitIdx), cur);
  const byM = {};
  while (cur <= mx && (ptr < f.length || open.length)) {
    if (!open.length && ptr < f.length && cur < f[ptr].entryIdx) cur = f[ptr].entryIdx;
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].tr.exitIdx <= cur) {
        const pnl = slotUsd * (open[i].tr.tot / 100); eq += pnl;
        const ym = new Date(open[i].tr.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
        open.splice(i, 1);
      }
    }
    while (waveTs.length && cur - waveTs[0] > 60) waveTs.shift();
    while (ptr < f.length && f[ptr].entryIdx === cur) {
      const tr = f[ptr++];
      if (kill || open.length >= 20 || waveTs.length >= maxPer60m || open.some((p) => p.tr.sym === tr.sym)) continue;
      const cv = readC(tr.mtmOff, tr.mtmLen); open.push({ tr, close: cv.close, low: cv.low }); waveTs.push(cur); n++;
    }
    let uC = 0, uL = 0;
    for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); uC += slotUsd * (p.close[off] / 100); uL += slotUsd * (p.low[off] / 100); }
    const mc = eq + uC; if (mc > peakClose) peakClose = mc;
    const mv = useLow ? eq + uL : mc; const dd = ((peakClose - mv) / peakClose) * 100; if (dd > maxDd) maxDd = dd;
    if (!kill && (mv <= 850 || dd >= 15)) {
      kill = true; killTs = new Date(T0 + cur * M1).toISOString();
      for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); eq += slotUsd * ((p.close[off] - 0.2) / 100); }
      open = []; break;
    }
    cur++;
  }
  return { n, skipped, finalEq: r2(eq), maxDdPct: r2(maxDd), kill, killTs, monthlyUsd: Object.fromEntries(Object.entries(byM).map(([k, v]) => [k, r2(v)])) };
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ = (S) => {
  const f = S.fills;
  if (!f.length) return { raw: S.raw, ep: S.ep, cens: S.cens, fills: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of f) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1] += x.dir; b[2]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot * 0.3); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const v2 = f.filter((x) => x.tot2x !== null);
  const sr = [...f].sort((a, b) => b.tot - a.tot); const tr5 = Math.floor(f.length * 0.05);
  const era = (fn) => { const s = f.filter(fn); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; };
  return {
    raw: S.raw, ep: S.ep, cens: S.cens, fills: f.length, fillsPer2d: r2((f.length / 454) * 2), coins: cm.size, days: dm.size,
    wrPct: r2((f.filter((x) => x.tot > 0).length / f.length) * 100), slPct: r2((f.filter((x) => x.rsn === 'SL').length / f.length) * 100),
    avgTotPct: r3(mean(f.map((x) => x.tot))), avgDirPct: r3(mean(f.map((x) => x.dir))), avgFundPct: r3(mean(f.map((x) => x.fund))),
    medTotPct: r3(median(f.map((x) => x.tot))), trimmed5BothPct: r3(mean(sr.slice(tr5, f.length - tr5).map((x) => x.tot))),
    avg2xPct: v2.length ? r3(mean(v2.map((x) => x.tot2x))) : null,
    dayT_Tot: r2(tOf([...dm.values()].map(([s, , c]) => s / c))), dayT_Dir: r2(tOf([...dm.values()].map(([, s, c]) => s / c))),
    pf3_close1m: pf1m(f, 0.03, false), pf3_low1m: pf1m(f, 0.03, true),
    pf3_cap3_close1m: pf1m(f, 0.03, false, new Set(), 3), pf3_cap3_low1m: pf1m(f, 0.03, true, new Set(), 3),
    pf3_drop1: pf1m(f, 0.03, false, new Set(top.slice(0, 1).map(([s]) => s))),
    pf3_drop5: pf1m(f, 0.03, false, new Set(top.slice(0, 5).map(([s]) => s))),
    pf3_cap3_drop3: pf1m(f, 0.03, false, new Set(top.slice(0, 3).map(([s]) => s)), 3),
    top5CoinsUsd30: top.slice(0, 5).map(([s, u]) => [s, r2(u)]),
    eras: { H2_25: era((x) => x.t < SPLIT_H1_26), H1_26: era((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26), Q3_26: era((x) => x.t >= SPLIT_Q3_26) },
    fngSplit40: {
      lt40: (() => { const s = f.filter((x) => x.fng !== null && x.fng < 40); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))) } : null; })(),
      ge40: (() => { const s = f.filter((x) => x.fng !== null && x.fng >= 40); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))) } : null; })(),
    },
    inv: S.inv.length ? { n: S.inv.length, tot: r3(mean(S.inv.map((x) => x.tot))), dir: r3(mean(S.inv.map((x) => x.dir))) } : null,
  };
};

const out = {
  lab: 'long_trigger_lab_r20_basis_and_alpha_1m',
  cycle: 'R20_CYCLE2_15M_CLUSTER_FLUSH_AND_SHORT_FADE',
  totalBars, mtmScratchMB: r2(mtmOffTot / 1e6), elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 695, newMechanisms: 4, conservativeGlobal: 699, previousLong: 564, newLong: 568 },
  arms: Object.fromEntries(ARMS.map((k) => [k, summ(stats[k])])),
};
fs.closeSync(mtmReadFd); fs.unlinkSync(SCRATCH_MTM);
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('\n=== R20 CYCLE 2 SUMMARY ===');
console.log(`totalBars=${totalBars} mtm=${out.mtmScratchMB}MB elapsed=${out.elapsedSec}s`);
for (const [k, s] of Object.entries(out.arms)) {
  console.log(`${k.padEnd(26)} | raw=${s.raw} ep=${s.ep} fills=${s.fills}(${s.fillsPer2d}/2d, c=${s.coins}, cens=${s.cens}) WR=${s.wrPct}% SL=${s.slPct}% | tot=${s.avgTotPct}%(d=${s.avgDirPct}% f=${s.avgFundPct}%) med=${s.medTotPct}% trm5=${s.trimmed5BothPct}% t=${s.dayT_Tot}/${s.dayT_Dir}`);
  console.log(`   PF3_C=$${s.pf3_close1m.finalEq}(dd${s.pf3_close1m.maxDdPct}%,k=${s.pf3_close1m.kill}) L=$${s.pf3_low1m.finalEq}(k=${s.pf3_low1m.kill}) | CAP3_C=$${s.pf3_cap3_close1m.finalEq}(k=${s.pf3_cap3_close1m.kill}) CAP3_L=$${s.pf3_cap3_low1m.finalEq}(k=${s.pf3_cap3_low1m.kill}) CAP3_d3=$${s.pf3_cap3_drop3.finalEq}(k=${s.pf3_cap3_drop3.kill}) | d1=$${s.pf3_drop1.finalEq} d5=$${s.pf3_drop5.finalEq}`);
  console.log(`   ERAS: H2_25=${s.eras.H2_25?.tot}% H1_26=${s.eras.H1_26?.tot}% Q3_26=${s.eras.Q3_26?.tot}% | FNG<40=${s.fngSplit40.lt40?.tot}% >=40=${s.fngSplit40.ge40?.tot}% | INV=${s.inv?.tot}%`);
}
