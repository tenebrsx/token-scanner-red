/**
 * 01_r22_blind_q4_2026_1m.mjs — R22 Cycle 1:
 *   SACRED BLIND OUT-OF-SAMPLE CHECK: `2026-09-28 .. 2026-12-26` (ZERO overlap with R21's 2025-01..2026-09!)
 *   TWO real 1-MINUTE vaults, deduped strictly so zero coin-minute is double-counted:
 *     - Vault A (`hires_s3`): 25 non-BTC alts, `2026-09-28 .. 2026-11-25` (REAL `mark1m`!)
 *     - Vault B (`token_scanner_30d_1m_coins` + `30d_enriched`): 329 non-equity coins,
 *       `2026-11-26 .. 2026-12-26` (REAL `markByTime`!)
 *     (Plus any `hires_s3` bars after 2026-11-25 for symbols absent from Vault B.)
 *
 * ZERO parameter tweaks — exact FROZEN formulas from R21:
 *   - C6_12H_RAW      : ret15m<=-0.05, qv1>=4*avgQv60, clv>=0.65, c>o, 12h, 6h CD, Long, 1x iso NO-SL
 *   - C6_12H_FNG_LT40 : same + lagged FNG < 40 (>=24h old!)
 *   - R20C_12H_RAW    : ret60m>=+0.15, qv1>=5*avgQv60, clv<=0.25, c<o, 12h, 6h CD, Short, 1x iso NO-SL
 *   - R20C_12H_FV     : same + prevNorm8h >= -0.0005
 *   - R20C_24H_FV     : same + prevNorm8h >= -0.0005, 24h hold (pre-flagged neighborhood from R21!)
 *   - COMBO_12H       : C6_12H_FNG_LT40 + R20C_12H_FV (shared $1,000, maxPer60m=3, exact 1m MTM kill!)
 *   - COMBO_24H       : C6_12H_FNG_LT40 + R20C_24H_FV (shared $1,000, maxPer60m=3, exact 1m MTM kill!)
 *
 * Trial delta: +0 (strictly blind OOS test of frozen R21 arms -> ledger stays 701 global / 570 Long!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const H_DIR = path.join(C, 'hires_s3');
const P30_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E30_DIR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/r22_blind_q4_2026_1m.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');

const T0 = Date.UTC(2026, 8, 28, 0, 0, 0); // 2026-09-28T00:00Z (strictly AFTER R21's 2026-09-27!)
const T_V_SPLIT = Date.UTC(2026, 10, 26, 0, 0, 0); // 2026-11-26T00:00Z (Vault A vs Vault B boundary!)
const T_END = Date.UTC(2026, 11, 27, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1); // 129,600 minutes (90 days!)
const VAULTS = ['token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding', 'token_scanner_30d_enriched'];

const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

const hSyms = fs.readdirSync(H_DIR).filter((s) => s !== 'BTCUSDT' && s !== '_funding_monthly' && !isExcludedLongSym(s) && fs.statSync(path.join(H_DIR, s)).isDirectory());
const p30Syms = fs.readdirSync(P30_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s));
const hSet = new Set(hSyms), p30Set = new Set(p30Syms);
const allSyms = [...new Set([...hSyms, ...p30Syms])].sort();

function loadFundingMerged(sym) {
  const mp = new Map(), bad = new Set();
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = v === 'token_scanner_30d_enriched' ? (raw.fundingArr || []) : (Array.isArray(raw) ? raw : []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
    }
  }
  for (const bk of bad) mp.delete(bk);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]);
}

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), markO = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, barsA = 0, barsB = 0;

  // Vault A (hires_s3): exact 1m + real mark1m
  if (hSet.has(sym)) {
    const sDir = path.join(H_DIR, sym);
    for (const f of fs.readdirSync(sDir).filter((x) => x.endsWith('.json') && x >= '2026-09-28').sort()) {
      const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
      for (const r of (d.klines1m || [])) {
        if (!(r[0] >= T0 && r[0] < T_END && r[0] < CUTOFF_MS)) continue;
        // Avoid double-loading Nov26+ if Vault B also covers this sym (prefer Vault B's markByTime? Actually mark1m is even finer; just fill non-overlapping!)
        if (p30Set.has(sym) && r[0] >= T_V_SPLIT) continue;
        if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
        const idx = Math.round((r[0] - T0) / M1); if (idx < 0 || idx >= MAX_M) continue;
        o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5];
        if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; barsA++;
      }
      for (const r of (d.mark1m || [])) {
        if (!(r[0] >= T0 && r[0] < T_END && r[0] < CUTOFF_MS)) continue;
        if (p30Set.has(sym) && r[0] >= T_V_SPLIT) continue;
        const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[1] > 0) markO[idx] = r[1];
      }
    }
  }
  // Vault B (30d_1m_coins + 30d_enriched): exact 1m + real markByTime
  if (p30Set.has(sym)) {
    const pData = JSON.parse(fs.readFileSync(path.join(P30_DIR, `${sym}.json`), 'utf8'));
    for (const r of (pData.perp1m || [])) {
      if (!(r[0] >= T_V_SPLIT && r[0] < T_END && r[0] < CUTOFF_MS)) continue;
      if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      const idx = Math.round((r[0] - T0) / M1); if (idx < 0 || idx >= MAX_M) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5];
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; barsB++;
    }
    const ep = path.join(E30_DIR, `${sym}.json`);
    if (fs.existsSync(ep)) {
      const ed = JSON.parse(fs.readFileSync(ep, 'utf8'));
      for (const [tsS, v] of Object.entries(ed.markByTime || {})) {
        const ts = +tsS; if (!(ts >= T_V_SPLIT && ts < T_END && ts < CUTOFF_MS && +v > 0)) continue;
        const idx = Math.round((ts - T0) / M1); if (idx >= 0 && idx < MAX_M) markO[idx] = +v;
      }
    }
  }
  const fund = loadFundingMerged(sym);
  return { o, h, l, c, bv, markO, minIdx, maxIdx, barsA, barsB, fund };
}

function fnv1a(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function simIso1x(d, eIdx, hold, side, feeRt = 0.004) {
  if (eIdx < 0 || eIdx + hold >= MAX_M) return null;
  const ep = d.o[eIdx]; if (!(ep > 0 && d.bv[eIdx] > 0)) return null;
  const entryTs = T0 + eIdx * M1;
  let exIdx = eIdx + hold, exPx = d.o[exIdx], liq = false;
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  const closeCurve = new Float32Array(hold), advCurve = new Float32Array(hold);
  const eFee = (feeRt / 2) * 100;
  let cumF = 0, exitBar = hold - 1, missingMark = 0;
  for (let i = 0; i < hold; i++) {
    const k = eIdx + i; const op = d.o[k], lo = d.l[k], hi = d.h[k], cl = d.c[k];
    if (!(op > 0 && lo > 0 && hi >= lo && cl > 0)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.length && d.fund[fp][0] <= barTs) {
      const [ft, fr] = d.fund[fp];
      if (ft >= entryTs) {
        const fi = Math.round((ft - T0) / M1);
        const mp = d.markO[fi] > 0 ? d.markO[fi] : (missingMark++, d.c[fi]);
        if (!(mp > 0)) return null;
        cumF += (-side) * (mp / ep) * fr * 100;
      }
      fp++;
    }
    const clR = side === 1 ? (cl - ep) / ep : (ep - cl) / ep;
    const adR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
    closeCurve[i] = Math.max(-100, clR * 100 - eFee + cumF);
    advCurve[i] = Math.max(-100, adR * 100 - eFee + cumF);
    if ((side === -1 && hi >= ep * 1.95) || (side === 1 && lo <= ep * 0.05)) {
      exIdx = k + 1; liq = true; exitBar = i; closeCurve[i] = -100; advCurve[i] = -100; break;
    }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  while (fp < d.fund.length && d.fund[fp][0] < exitTs) {
    const [ft, fr] = d.fund[fp];
    if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); const mp = d.markO[fi] > 0 ? d.markO[fi] : (missingMark++, d.c[fi]); if (!(mp > 0)) return null; cumF += (-side) * (mp / ep) * fr * 100; }
    fp++;
  }
  const gross = liq ? -100 : side * ((exPx - ep) / ep) * 100;
  const fee = liq ? 0 : eFee + (feeRt / 2) * (exPx / ep) * 100;
  const tot = Math.max(-100, liq ? -100 : gross - fee + cumF);
  return { entryIdx: eIdx, exitIdx: exIdx, entryTs, exitTs, tot, dir: Math.max(-100, liq ? -100 : gross - fee), fund: cumF, liq, missingMark, qvEn: d.bv[eIdx] * ep, closeCurve: closeCurve.subarray(0, exitBar + 1), advCurve: advCurve.subarray(0, exitBar + 1) };
}

const ARM_CFG = {
  C6_12H_RAW:       { side: 1,  hold: 720,  cd: 360 },
  C6_12H_FNG_LT40:  { side: 1,  hold: 720,  cd: 360 },
  R20C_12H_RAW:     { side: -1, hold: 720,  cd: 360 },
  R20C_12H_FV:      { side: -1, hold: 720,  cd: 360 },
  R20C_24H_FV:      { side: -1, hold: 1440, cd: 360 },
};
const ARMS = Object.keys(ARM_CFG);
const stats = Object.fromEntries(ARMS.map((k) => [k, { raw: 0, ep: 0, cens: 0, fills: [] }]));
let totalBarsA = 0, totalBarsB = 0, totalMissingMark = 0, coinsLoaded = 0;
const t0 = Date.now();
const tradeFd = fs.openSync(TRADE_DUMP, 'w');

for (const sym of allSyms) {
  const d = loadCoin(sym);
  if (d.barsA + d.barsB < 2000) continue;
  coinsLoaded++; totalBarsA += d.barsA; totalBarsB += d.barsB;
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0);
  const winQv = (a, b) => qvP[b + 1] - qvP[a];
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));
  let fPtr = 0;

  for (let m = Math.max(65, d.minIdx + 65); m <= Math.min(MAX_M - 1445, d.maxIdx - 2); m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.length && d.fund[fPtr][0] <= closeTs) fPtr++;
    let prevNorm8h = null;
    if (fPtr >= 2) {
      const iv = (d.fund[fPtr - 1][0] - d.fund[fPtr - 2][0]) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (closeTs - d.fund[fPtr - 1][0]) <= iv * HOUR + 15 * M1) prevNorm8h = d.fund[fPtr - 1][1] * (8 / iv);
    }
    const avgQv60 = winQv(m - 60, m - 1) / 60;
    if (!(avgQv60 > 0)) continue;
    const qv1 = bvm * cm, clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const isC6 = d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] <= -0.05 && qv1 >= 4.0 * avgQv60 && clv >= 0.65 && cm > om;
    const isR20C = d.c[m - 60] > 0 && (cm - d.c[m - 60]) / d.c[m - 60] >= 0.15 && qv1 >= 5.0 * avgQv60 && clv <= 0.25 && cm < om;
    if (!isC6 && !isR20C) { for (const k of ARMS) cs[k].prevRaw = false; continue; }
    const fng = getLagFng(closeTs);
    const fvOk = prevNorm8h !== null && prevNorm8h >= -0.0005;
    const hit = { C6_12H_RAW: isC6, C6_12H_FNG_LT40: isC6 && fng !== null && fng < 40, R20C_12H_RAW: isR20C, R20C_12H_FV: isR20C && fvOk, R20C_24H_FV: isR20C && fvOk };

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = ARM_CFG[k];
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m < st.busyUntil || m - st.lastCd < cfg.cd) continue;
      st.lastCd = m; st.busyUntil = m + 1 + cfg.hold;
      const sim = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.004);
      if (!sim) { S.cens++; continue; }
      st.busyUntil = sim.exitIdx; totalMissingMark += sim.missingMark;
      const s2x = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.008);
      const s3x = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.012);
      const d1m = simIso1x(d, m + 2, cfg.hold, cfg.side, 0.004);
      const inv = simIso1x(d, m + 1, cfg.hold, -cfg.side, 0.004);
      const rec = {
        arm: k, sym, vault: sim.entryTs < T_V_SPLIT ? 'A_SEP28_NOV25' : 'B_NOV26_DEC26',
        t: sim.entryTs, exitTs: sim.exitTs, entryIdx: sim.entryIdx, exitIdx: sim.exitIdx,
        tot: r3(sim.tot), dir: r3(sim.dir), fund: r3(sim.fund), liq: sim.liq,
        tot2x: s2x ? r3(s2x.tot) : null, tot3x: s3x ? r3(s3x.tot) : null, d1m: d1m ? r3(d1m.tot) : null, inv: inv ? r3(inv.tot) : null,
        qvEn: Math.round(sim.qvEn), fng, prevN8: prevNorm8h !== null ? r3(prevNorm8h * 100) : null,
        tieHash: fnv1a(`${sym}:${sim.entryTs}:${k}`),
        closeCurve: sim.closeCurve, advCurve: sim.advCurve,
      };
      S.fills.push(rec);
      const { closeCurve: _c, advCurve: _a, tieHash: _h, ...dump } = rec;
      fs.writeSync(tradeFd, JSON.stringify(dump) + '\n');
    }
  }
}
fs.closeSync(tradeFd);

function pf1m(list, slotPct = 0.02, useAdv = false, maxPer60m = 3, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.entryIdx - b.entryIdx || a.tieHash - b.tieHash);
  if (!f.length) return { n: 0, finalEq: 1000, retPct: 0, maxDdPct: 0, kill: false };
  const slotUsd = 1000 * slotPct; let eq = 1000, peakClose = 1000, maxDd = 0, kill = false, n = 0;
  let open = [], wave = [], ptr = 0, cur = f[0].entryIdx, mx = f.reduce((m, x) => Math.max(m, x.exitIdx), cur);
  while (cur <= mx && (ptr < f.length || open.length)) {
    if (!open.length && ptr < f.length && cur < f[ptr].entryIdx) cur = f[ptr].entryIdx;
    for (let i = open.length - 1; i >= 0; i--) { if (open[i].exitIdx <= cur) { eq += slotUsd * (open[i].tot / 100); open.splice(i, 1); } }
    while (wave.length && cur - wave[0] > 60) wave.shift();
    while (ptr < f.length && f[ptr].entryIdx === cur) {
      const tr = f[ptr++];
      if (kill || open.length >= 20 || wave.length >= maxPer60m || open.some((p) => p.sym === tr.sym)) continue;
      open.push(tr); wave.push(cur); n++;
    }
    let uC = 0, uA = 0;
    for (const p of open) { const off = Math.min(Math.max(0, cur - p.entryIdx), p.closeCurve.length - 1); uC += slotUsd * (p.closeCurve[off] / 100); uA += slotUsd * (p.advCurve[off] / 100); }
    const mc = eq + uC; if (mc > peakClose) peakClose = mc;
    const mv = useAdv ? eq + uA : mc; const dd = ((peakClose - mv) / peakClose) * 100; if (dd > maxDd) maxDd = dd;
    if (!kill && (mv <= 850 || dd >= 15)) { kill = true; for (const p of open) { const off = Math.min(Math.max(0, cur - p.entryIdx), p.closeCurve.length - 1); eq += slotUsd * (Math.max(-100, p.closeCurve[off] - 0.2) / 100); } open = []; break; }
    cur++;
  }
  return { n, finalEq: r2(eq), retPct: r2((eq - 1000) / 10), maxDdPct: r2(maxDd), kill };
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const st = (s) => {
  if (!s.length) return null;
  const t = s.map((x) => x.tot).sort((a, b) => a - b), tr5 = Math.floor(t.length * 0.05);
  const dm = new Map(); for (const x of s) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  return { n: s.length, coins: new Set(s.map((x) => x.sym)).size, liqs: s.filter((x) => x.liq).length, wr: r2((t.filter((v) => v > 0).length / t.length) * 100), mean: r3(mean(t)), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))), med: r3(median(t)), trm5: r3(mean(t.slice(tr5, t.length - tr5))), dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))) };
};

const summ = (S) => {
  const f = S.fills;
  if (!f.length) return { raw: S.raw, ep: S.ep, cens: S.cens, fills: 0 };
  const cm = new Map(); for (const x of f) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const dr = new Set(top.slice(0, n).map(([s]) => s)); return st(f.filter((x) => !dr.has(x.sym))); };
  const f2 = f.filter((x) => x.tot2x !== null), f3 = f.filter((x) => x.tot3x !== null), fd = f.filter((x) => x.d1m !== null), fi = f.filter((x) => x.inv !== null);
  return {
    raw: S.raw, ep: S.ep, cens: S.cens,
    overall: st(f),
    vaultA_Sep28_Nov25: st(f.filter((x) => x.vault === 'A_SEP28_NOV25')),
    vaultB_Nov26_Dec26_329c: st(f.filter((x) => x.vault === 'B_NOV26_DEC26')),
    mean2x: f2.length ? r3(mean(f2.map((x) => x.tot2x))) : null,
    mean3x: f3.length ? r3(mean(f3.map((x) => x.tot3x))) : null,
    d1mMean: fd.length ? r3(mean(fd.map((x) => x.d1m))) : null,
    invMean: fi.length ? r3(mean(fi.map((x) => x.inv))) : null,
    medQvEnUsd: r2(median(f.map((x) => x.qvEn))),
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5),
    pf2_close: pf1m(f, 0.02, false, 3), pf2_adv: pf1m(f, 0.02, true, 3),
    pf2_d3: pf1m(f, 0.02, false, 3, new Set(top.slice(0, 3).map(([s]) => s))),
    pf3_close: pf1m(f, 0.03, false, 3),
    top5Coins: top.slice(0, 5).map(([s, v]) => [s, r2(v)]),
  };
};

const combo12 = [...stats.C6_12H_FNG_LT40.fills, ...stats.R20C_12H_FV.fills];
const combo24 = [...stats.C6_12H_FNG_LT40.fills, ...stats.R20C_24H_FV.fills];
const cTop = (l) => { const m = new Map(); for (const x of l) m.set(x.sym, (m.get(x.sym) || 0) + x.tot); return [...m.entries()].sort((a, b) => b[1] - a[1]); };

const out = {
  lab: 'long_trigger_lab_r22_blind_q4_2026_and_scale',
  cycle: 'R22_CYCLE1_SACRED_BLIND_Q4_2026_1M',
  span: ['2026-09-28T00:00Z', '2026-12-26T04:29Z'],
  audit: { coinsLoaded, totalBarsA, totalBarsB, totalBars: totalBarsA + totalBarsB, totalMissingMark, elapsedSec: r2((Date.now() - t0) / 1000) },
  arms: Object.fromEntries(ARMS.map((k) => [k, summ(stats[k])])),
  combo12_Q4: { pf2_C: pf1m(combo12, 0.02, false, 3), pf2_ADV: pf1m(combo12, 0.02, true, 3), pf2_d3: pf1m(combo12, 0.02, false, 3, new Set(cTop(combo12).slice(0, 3).map(([s]) => s))), pf3_C: pf1m(combo12, 0.03, false, 3) },
  combo24_Q4: { pf2_C: pf1m(combo24, 0.02, false, 3), pf2_ADV: pf1m(combo24, 0.02, true, 3), pf2_d3: pf1m(combo24, 0.02, false, 3, new Set(cTop(combo24).slice(0, 3).map(([s]) => s))), pf3_C: pf1m(combo24, 0.03, false, 3) },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('AUDIT:', JSON.stringify(out.audit));
for (const k of ARMS) {
  const a = out.arms[k]; if (!a.overall) { console.log(k, 'ZERO_FILLS'); continue; }
  const o = a.overall;
  console.log(`${k.padEnd(18)} | n=${o.n}(c=${o.coins}, liq=${o.liqs}) WR=${o.wr}% mean=${o.mean}%(d=${o.dir}% f=${o.fund}%) med=${o.med}% trm5=${o.trm5}% t=${o.dayT} | 2x=${a.mean2x}% 3x=${a.mean3x}% d1m=${a.d1mMean}% inv=${a.invMean}% | exT1=${a.exTop1?.mean}% exT3=${a.exTop3?.mean}% exT5=${a.exTop5?.mean}%`);
  console.log(`   A(Sep28-Nov25)=${a.vaultA_Sep28_Nov25?.mean}%(n=${a.vaultA_Sep28_Nov25?.n || 0}) B(329c)=${a.vaultB_Nov26_Dec26_329c?.mean}%(n=${a.vaultB_Nov26_Dec26_329c?.n || 0}) | PF2_C=$${a.pf2_close.finalEq}(dd${a.pf2_close.maxDdPct}%,k=${a.pf2_close.kill}) ADV=$${a.pf2_adv.finalEq}(dd${a.pf2_adv.maxDdPct}%) d3=$${a.pf2_d3.finalEq} PF3_C=$${a.pf3_close.finalEq}`);
}
console.log('COMBO_12H_Q4:', JSON.stringify(out.combo12_Q4));
console.log('COMBO_24H_Q4:', JSON.stringify(out.combo24_Q4));
