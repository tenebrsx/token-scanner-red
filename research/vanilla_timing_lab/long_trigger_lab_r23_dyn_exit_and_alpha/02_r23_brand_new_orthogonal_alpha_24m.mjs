/**
 * 02_r23_brand_new_orthogonal_alpha_24m.mjs — R23 Cycle 2:
 *   3 GENUINELY NEW, ORTHOGONAL 1-MINUTE ALPHA MECHANISMS (178 coins, 93.5M 1m bars, 2025-07..2026-09):
 *     1) `R23_Z4_VOL_SHOCK_LONG`  : Self-normalized crash (`ret60m / (60m_vol_72h) <= -4.0`),
 *                                   `clv >= 0.65`, `c > o`, `qv1 >= 3*avgQv60`, 1x iso NO-SL, 12h!
 *     2) `R23_BASE_ABSORP_LONG`   : Post-dump high-buy-flow tight shelf (`ret24h <= -10%`,
 *                                   `rng4h <= 4%`, `4h takerBuyRatio >= 0.53`, `c > hi4h`), 1x iso NO-SL, 24h!
 *     3) `R23_POS_FUND_BRKDN_SH`  : SHORT trend breakdown WITH crowded Longs paying us!
 *                                   (`prevNorm8h >= +2bp/8h`, `c < lo24h`, `qv1 >= 2*avgQv60`, `q1 <= -0.15`),
 *                                   1x iso NO-SL, 24h, + dynamic `norm8h <= -20bp` escape!
 *
 * Includes ALL QA fixes: pre-gate raw/ep, censored locks CD, no sim2x fallback,
 * exact 1m synchronized MTM kill (CLOSE & ADV), maxPer60m=3 wave cap, inverted side,
 * FNG split, H2_25/H1_26/Q3_26, exTop5/exTop10.
 * Trial delta: +3 -> 703->706 global / 572->575 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/r23_cycle2_orthogonal_15m.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');
const SCRATCH_MTM = OUT.replace(/\.json$/, '_mtm.bin');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1), T_END = Date.UTC(2026, 8, 28);
const MAX_M = Math.round((T_END - T0) / M1);
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);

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
const allSyms = [...coinSet].sort();

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rows = 0;
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; if (r[0] >= CUTOFF_MS) continue;
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5]; tbb[idx] = Math.min(r[6], r[5]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rows++;
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  return { o, h, l, c, bv, tbb, minIdx, maxIdx, rows, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]) };
}

function simIso1x(d, eIdx, hold, side, feeRt = 0.004, dynFundExit = null, recMtm = false) {
  if (eIdx < 0 || eIdx + hold >= MAX_M) return null;
  const ep = d.o[eIdx]; if (!(ep > 0 && d.bv[eIdx] > 0)) return null;
  const entryTs = T0 + eIdx * M1;
  let exIdx = eIdx + hold, exPx = d.o[exIdx], liq = false, fundExit = false;
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  const closeCurve = recMtm ? new Float32Array(hold) : null, advCurve = recMtm ? new Float32Array(hold) : null;
  const eFee = (feeRt / 2) * 100; let cumF = 0, exitBar = hold - 1;
  for (let i = 0; i < hold; i++) {
    const k = eIdx + i; const op = d.o[k], lo = d.l[k], hi = d.h[k], cl = d.c[k];
    if (!(op > 0 && lo > 0 && hi >= lo && cl > 0)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.length && d.fund[fp][0] <= barTs) {
      const [ft, fr] = d.fund[fp];
      if (ft >= entryTs) {
        const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null;
        cumF += (-side) * (d.c[fi] / ep) * fr * 100;
        if (dynFundExit !== null && fp >= 1 && i < hold - 1) {
          const iv = (ft - d.fund[fp - 1][0]) / HOUR;
          const n8 = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
          if (n8 <= dynFundExit) { exIdx = k + 1; exPx = d.o[exIdx]; fundExit = true; fp++; break; }
        }
      }
      fp++;
    }
    if (recMtm) {
      const clR = side === 1 ? (cl - ep) / ep : (ep - cl) / ep;
      const adR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
      closeCurve[i] = Math.max(-100, clR * 100 - eFee + cumF);
      advCurve[i] = Math.max(-100, adR * 100 - eFee + cumF);
    }
    if (fundExit) { exitBar = i; if (!(exPx > 0)) return null; const gr = side * ((exPx - ep) / ep) * 100 - eFee - (feeRt / 2) * (exPx / ep) * 100 + cumF; if (recMtm) closeCurve[i] = Math.max(-100, gr); break; }
    if ((side === -1 && hi >= ep * 1.95) || (side === 1 && lo <= ep * 0.05)) { exIdx = k + 1; liq = true; exitBar = i; if (recMtm) { closeCurve[i] = -100; advCurve[i] = -100; } break; }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  while (fp < d.fund.length && d.fund[fp][0] < exitTs) {
    const [ft, fr] = d.fund[fp]; if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null; cumF += (-side) * (d.c[fi] / ep) * fr * 100; }
    fp++;
  }
  const gross = liq ? -100 : side * ((exPx - ep) / ep) * 100, fee = liq ? 0 : eFee + (feeRt / 2) * (exPx / ep) * 100;
  return { entryIdx: eIdx, exitIdx: exIdx, entryTs, exitTs, tot: Math.max(-100, liq ? -100 : gross - fee + cumF), dir: Math.max(-100, liq ? -100 : gross - fee), fund: cumF, liq, fundExit, nBars: exitBar + 1, closeCurve: recMtm ? closeCurve.subarray(0, exitBar + 1) : null, advCurve: recMtm ? advCurve.subarray(0, exitBar + 1) : null };
}

function fnv1a(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const CFG = {
  R23_Z4_VOL_SHOCK_LONG: { side: 1,  hold: 720,  cd: 360,  dynF: null },
  R23_BASE_ABSORP_LONG:  { side: 1,  hold: 1440, cd: 1440, dynF: null },
  R23_POS_FUND_BRKDN_SH: { side: -1, hold: 1440, cd: 720,  dynF: -0.002 },
};
const ARMS = Object.keys(CFG);
const stats = Object.fromEntries(ARMS.map((k) => [k, { raw: 0, ep: 0, cens: 0, fills: [], inv: [] }]));
const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const mtmFd = fs.openSync(SCRATCH_MTM, 'w');
let mtmOffTot = 0, totalBars = 0; const tStart = Date.now();

console.log(`Running R23 Cycle 2 (3 new orthogonal 1m mechanisms) across ${allSyms.length} coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rows < 5000) continue;
  totalBars += d.rows;

  // Prefix sums: qv, bv, tbb, sq(logRet^2) for O(1) 72h volatility!
  const qvP = new Float64Array(MAX_M + 1), bvP = new Float64Array(MAX_M + 1), tbP = new Float64Array(MAX_M + 1), r2P = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) {
    const ok = d.c[i] > 0 && d.bv[i] > 0;
    qvP[i + 1] = qvP[i] + (ok ? d.bv[i] * d.c[i] : 0);
    bvP[i + 1] = bvP[i] + (ok ? d.bv[i] : 0);
    tbP[i + 1] = tbP[i] + (ok ? d.tbb[i] : 0);
    const rr = (i > 0 && d.c[i] > 0 && d.c[i - 1] > 0) ? (d.c[i] - d.c[i - 1]) / d.c[i - 1] : 0;
    r2P[i + 1] = r2P[i] + (Math.abs(rr) < 0.5 ? rr * rr : 0);
  }
  const win = (p, a, b) => p[b + 1] - p[a];
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));
  let fPtr = 0;

  for (let m = Math.max(4325, d.minIdx + 4325); m <= Math.min(MAX_M - 1445, d.maxIdx - 2); m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.length && d.fund[fPtr][0] <= closeTs) fPtr++;
    let prevNorm8h = null;
    if (fPtr >= 2) {
      const iv = (d.fund[fPtr - 1][0] - d.fund[fPtr - 2][0]) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (closeTs - d.fund[fPtr - 1][0]) <= iv * HOUR + 15 * M1) prevNorm8h = d.fund[fPtr - 1][1] * (8 / iv);
    }
    const avgQv60 = win(qvP, m - 60, m - 1) / 60;
    if (!(avgQv60 > 0)) continue;
    const qv1 = bvm * cm, clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5, q1 = (2 * d.tbb[m] - bvm) / bvm;
    const hit = {};

    // 1) Self-normalized 60m -4 sigma crash reclaim
    if (cm > om && clv >= 0.65 && qv1 >= 3.0 * avgQv60 && d.c[m - 60] > 0) {
      const var1m = win(r2P, m - 4320, m - 61) / 4260;
      const sig60 = Math.sqrt(Math.max(1e-10, var1m) * 60);
      if ((cm - d.c[m - 60]) / d.c[m - 60] / sig60 <= -4.0) hit.R23_Z4_VOL_SHOCK_LONG = true;
    }
    // 2) Post-dump 4h tight absorption shelf breakout (fast gate: ret24h <= -10% & 4h tb ratio >= 0.53!)
    if (d.c[m - 1440] > 0 && (cm - d.c[m - 1440]) / d.c[m - 1440] <= -0.10 && cm > om && q1 >= 0.15) {
      const sbv = win(bvP, m - 240, m - 1);
      if (sbv > 0 && win(tbP, m - 240, m - 1) / sbv >= 0.53) {
        let hi4 = -Infinity, lo4 = Infinity;
        for (let k = m - 240; k < m; k++) { if (d.h[k] > hi4) hi4 = d.h[k]; if (d.l[k] < lo4) lo4 = d.l[k]; }
        if (lo4 > 0 && (hi4 - lo4) / lo4 <= 0.04 && cm > hi4) hit.R23_BASE_ABSORP_LONG = true;
      }
    }
    // 3) Positive-funding trend breakdown Short (with dynamic funding-collapse exit!)
    if (prevNorm8h !== null && prevNorm8h >= 0.0002 && q1 <= -0.15 && qv1 >= 2.0 * avgQv60) {
      let lo24 = Infinity; for (let k = m - 1440; k < m; k++) if (d.l[k] > 0 && d.l[k] < lo24) lo24 = d.l[k];
      if (Number.isFinite(lo24) && cm < lo24) hit.R23_POS_FUND_BRKDN_SH = true;
    }

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = CFG[k];
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m < st.busyUntil || m - st.lastCd < cfg.cd) continue;
      st.lastCd = m; st.busyUntil = m + 1 + cfg.hold;
      const sim = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.004, cfg.dynF, true);
      if (!sim) { S.cens++; continue; }
      st.busyUntil = sim.exitIdx;
      const s2x = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.008, cfg.dynF, false);
      const inv = simIso1x(d, m + 1, cfg.hold, -cfg.side, 0.004, null, false);
      if (inv) S.inv.push(inv.tot);
      let mtmOff = -1, mtmLen = 0;
      if (sim.closeCurve) {
        mtmOff = mtmOffTot; mtmLen = sim.nBars;
        fs.writeSync(mtmFd, Buffer.from(sim.closeCurve.buffer, sim.closeCurve.byteOffset, sim.nBars * 4));
        fs.writeSync(mtmFd, Buffer.from(sim.advCurve.buffer, sim.advCurve.byteOffset, sim.nBars * 4));
        mtmOffTot += sim.nBars * 8;
      }
      const rec = {
        arm: k, sym, t: sim.entryTs, exitTs: sim.exitTs, entryIdx: sim.entryIdx, exitIdx: sim.exitIdx,
        tot: r3(sim.tot), dir: r3(sim.dir), fund: r3(sim.fund), liq: sim.liq, fundExit: sim.fundExit,
        tot2x: s2x ? r3(s2x.tot) : null, fng: getLagFng(sim.entryTs), tieHash: fnv1a(`${sym}:${sim.entryTs}:${k}`), mtmOff, mtmLen,
      };
      S.fills.push(rec);
      const { mtmOff: _o, mtmLen: _l, tieHash: _h, ...dump } = rec;
      fs.writeSync(tradeFd, JSON.stringify(dump) + '\n');
    }
  }
  if ((ci + 1) % 45 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | Z4=${stats.R23_Z4_VOL_SHOCK_LONG.fills.length} BASE=${stats.R23_BASE_ABSORP_LONG.fills.length} BRKDN=${stats.R23_POS_FUND_BRKDN_SH.fills.length}`);
  }
}
fs.closeSync(tradeFd); fs.closeSync(mtmFd);

const mtmReadFd = fs.openSync(SCRATCH_MTM, 'r');
function readC(off, len) {
  const b = Buffer.allocUnsafe(len * 8); fs.readSync(mtmReadFd, b, 0, len * 8, off);
  const close = new Float32Array(len), adv = new Float32Array(len);
  for (let i = 0; i < len; i++) { close[i] = b.readFloatLE(i * 4); adv[i] = b.readFloatLE((len + i) * 4); }
  return { close, adv };
}
function pf1m(list, slotPct = 0.02, useAdv = false, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym) && x.mtmOff >= 0).sort((a, b) => a.entryIdx - b.entryIdx || a.tieHash - b.tieHash);
  if (!f.length) return { n: 0, finalEq: 1000, maxDdPct: 0, kill: false };
  const slotUsd = 1000 * slotPct; let eq = 1000, peakClose = 1000, maxDd = 0, kill = false, n = 0;
  let open = [], wave = [], ptr = 0, cur = f[0].entryIdx, mx = f.reduce((m, x) => Math.max(m, x.exitIdx), cur);
  while (cur <= mx && (ptr < f.length || open.length)) {
    if (!open.length && ptr < f.length && cur < f[ptr].entryIdx) cur = f[ptr].entryIdx;
    for (let i = open.length - 1; i >= 0; i--) { if (open[i].tr.exitIdx <= cur) { eq += slotUsd * (open[i].tr.tot / 100); open.splice(i, 1); } }
    while (wave.length && cur - wave[0] > 60) wave.shift();
    while (ptr < f.length && f[ptr].entryIdx === cur) {
      const tr = f[ptr++]; if (kill || open.length >= 20 || wave.length >= 3 || open.some((p) => p.tr.sym === tr.sym)) continue;
      const cv = readC(tr.mtmOff, tr.mtmLen); open.push({ tr, close: cv.close, adv: cv.adv }); wave.push(cur); n++;
    }
    let uC = 0, uA = 0; for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); uC += slotUsd * (p.close[off] / 100); uA += slotUsd * (p.adv[off] / 100); }
    const mc = eq + uC; if (mc > peakClose) peakClose = mc; const mv = useAdv ? eq + uA : mc; const dd = ((peakClose - mv) / peakClose) * 100; if (dd > maxDd) maxDd = dd;
    if (!kill && (mv <= 850 || dd >= 15)) { kill = true; for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); eq += slotUsd * (Math.max(-100, p.close[off] - 0.2) / 100); } open = []; break; }
    cur++;
  }
  return { n, finalEq: r2(eq), maxDdPct: r2(maxDd), kill };
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ = (S) => {
  const f = S.fills; if (!f.length) return { raw: S.raw, ep: S.ep, cens: S.cens, fills: 0 };
  const t = f.map((x) => x.tot).sort((a, b) => a - b), tr5 = Math.floor(t.length * 0.05);
  const w = t.filter((v) => v > 0), l = t.filter((v) => v <= 0);
  const dm = new Map(), cm = new Map();
  for (const x of f) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const dr = new Set(top.slice(0, n).map(([k]) => k)); const sub = f.filter((x) => !dr.has(x.sym)); return sub.length ? r3(mean(sub.map((x) => x.tot))) : null; };
  const era = (fn) => { const s = f.filter(fn); return s.length ? { n: s.length, mean: r3(mean(s.map((x) => x.tot))) } : null; };
  const v2 = f.filter((x) => x.tot2x !== null);
  return {
    raw: S.raw, ep: S.ep, cens: S.cens, fills: f.length, coins: cm.size, liqs: f.filter((x) => x.liq).length, fundExits: f.filter((x) => x.fundExit).length,
    wr: r2((w.length / t.length) * 100), pf: r2(l.length ? w.reduce((a, b) => a + b, 0) / Math.abs(l.reduce((a, b) => a + b, 0)) : Infinity),
    mean: r3(mean(t)), dir: r3(mean(f.map((x) => x.dir))), fund: r3(mean(f.map((x) => x.fund))),
    med: r3(median(t)), trm5: r3(mean(t.slice(tr5, t.length - tr5))),
    mean2x: v2.length ? r3(mean(v2.map((x) => x.tot2x))) : null,
    invMean: S.inv.length ? r3(mean(S.inv)) : null,
    dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))),
    exTop5: ex(5), exTop10: ex(10),
    pf2_close: pf1m(f, 0.02, false), pf2_adv: pf1m(f, 0.02, true), pf2_d5: pf1m(f, 0.02, false, new Set(top.slice(0, 5).map(([k]) => k))),
    eras: { H2_25: era((x) => x.t < SPLIT_H1_26), H1_26: era((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26), Q3_26: era((x) => x.t >= SPLIT_Q3_26) },
    fng: { lt40: f.filter((x) => x.fng !== null && x.fng < 40).length ? r3(mean(f.filter((x) => x.fng !== null && x.fng < 40).map((x) => x.tot))) : null, ge40: f.filter((x) => x.fng !== null && x.fng >= 40).length ? r3(mean(f.filter((x) => x.fng !== null && x.fng >= 40).map((x) => x.tot))) : null },
  };
};

const out = {
  lab: 'long_trigger_lab_r23_dyn_exit_and_alpha',
  cycle: 'R23_CYCLE2_ORTHOGONAL_15M_178C',
  totalBars, mtmScratchMB: r2(mtmOffTot / 1e6), elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 703, newMechanisms: 3, conservativeGlobal: 706, previousLong: 572, newLong: 575 },
  arms: Object.fromEntries(ARMS.map((k) => [k, summ(stats[k])])),
};
fs.closeSync(mtmReadFd); fs.unlinkSync(SCRATCH_MTM);
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
