/**
 * 02_r25_cycle2_ml_monv2_plus_slss_exec.mjs — R25 Cycle 2:
 *   EXACT 1-MINUTE EXECUTION × `MonV2` × `shadowSlSsExecLab` (#53–#55) UPGRADE LAB!
 *   Tests 10 distinct execution upgrades directly on the exact 3,986 (`15m`) + 783 (blind `30d` real-spot!)
 *   Wallet A Control (`stateMachine.js`) entries, using full 48h `1m` bars + real funding + `markByTime`!
 *
 *   Maker-limit fill rule (conservative, queue unobservability disclosed!):
 *     - LONG limit at `ep * (1 - pb)`: waits up to `4h` (`240` 1m bars); fills ONLY if `low <= limitPx * 0.9995`
 *       (strict 5bps cross-through!). Cancels cleanly if unfilled (missed opportunity logged!).
 *     - SHORT limit at `ep * (1 + pb)`: fills ONLY if `high >= limitPx * 1.0005`.
 *     - Reports BOTH `0.25%` maker-entry RT (`feeLim`) AND brutal `0.40%` RT + `2.0%` SL overshoot (`R40+SL2`)!
 *
 *   Arms (trial delta: +9 -> 732 global / 601 Long):
 *     - `E0_CTRL_W2_24H`          : #37 exact baseline (mkt, 24h NO-BE, TP2=3.2*ATR, MonV2>=0.55, SL_CAP_15)
 *     - `E1_MONV2_24H_NOTP`       : mkt, 24h, **NO TP2 cap**, MonV2>=0.55, SL_CAP_15 (drops broken M5!)
 *     - `E2_MONV2_48H_NOTP`       : mkt, **48h**, NO TP2 cap, MonV2>=0.55, SL_CAP_15
 *     - `E3_MONV2_T40_24H_NOTP`   : E1 with tighter MonV2>=0.40 (plateau check)
 *     - `E4_MONV2_T65_24H_NOTP`   : E1 with looser MonV2>=0.65 (plateau check)
 *     - `E5_LIM10_48H_SL12_TP25`  : -1.0% limit (4h), 48h NO-BE, SL 12% / TP 25%, NO MonV2
 *     - `E6_LIM15_48H_SL12_TP25_M`: #53 style -1.5% limit (4h), 48h NO-BE, SL12/TP25, **+ MonV2>=0.55!**
 *     - `E7_LIM15_48H_NOTP_MONV2` : -1.5% limit (4h), 48h **NO TP cap**, SL_CAP_15, MonV2>=0.55
 *     - `E8_DYN_FUND_24H_NOTP_M`  : E1 + R23 dynamic funding exit (`norm8h <= -20bps -> close ft+1m` on Shorts)
 *     - `E9_SS_INV_LONG_LIM10_8H` : #55 exact: `STRONG_SHORT -> INVERTED LONG`, -1.0% limit(4h), 8h NO-BE, raw SL
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const ARMS = [
  { id: 'E0_CTRL_W2_24H', pb: 0, maxH: 24, tpMode: 'TP2', slMode: 'CAP15', monTh: 0.55, dynF: false, onlyInvSS: false },
  { id: 'E1_MONV2_24H_NOTP', pb: 0, maxH: 24, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.55, dynF: false, onlyInvSS: false },
  { id: 'E2_MONV2_48H_NOTP', pb: 0, maxH: 48, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.55, dynF: false, onlyInvSS: false },
  { id: 'E3_MONV2_T40_24H_NOTP', pb: 0, maxH: 24, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.40, dynF: false, onlyInvSS: false },
  { id: 'E4_MONV2_T65_24H_NOTP', pb: 0, maxH: 24, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.65, dynF: false, onlyInvSS: false },
  { id: 'E5_LIM10_48H_SL12_TP25', pb: 0.010, maxH: 48, tpMode: 'TP25', slMode: 'SL12', monTh: null, dynF: false, onlyInvSS: false },
  { id: 'E6_LIM15_48H_SL12_TP25_M', pb: 0.015, maxH: 48, tpMode: 'TP25', slMode: 'SL12', monTh: 0.55, dynF: false, onlyInvSS: false },
  { id: 'E7_LIM15_48H_NOTP_MONV2', pb: 0.015, maxH: 48, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.55, dynF: false, onlyInvSS: false },
  { id: 'E8_DYN_FUND_24H_NOTP_M', pb: 0, maxH: 24, tpMode: 'NONE', slMode: 'CAP15', monTh: 0.55, dynF: true, onlyInvSS: false },
  { id: 'E9_SS_INV_LONG_LIM10_8H', pb: 0.010, maxH: 8, tpMode: 'NONE', slMode: 'RAW', monTh: null, dynF: false, onlyInvSS: true },
];

function simExec(o, h, l, c, bv, fund, mkMap, T0, MAX_M, feat, cfg, feeRt, slOver) {
  const sigIdx = Math.round((feat.t - T0) / M1);
  if (sigIdx < 0 || sigIdx + 240 + cfg.maxH * 60 + 2 >= MAX_M) return { cens: true };
  if (!(o[sigIdx] > 0 && bv[sigIdx] > 0)) return { cens: true };

  const side = cfg.onlyInvSS ? 1 : feat.side;
  const isL = side === 1;
  const sigPx = o[sigIdx];
  let eIdx = sigIdx, ep = sigPx;

  if (cfg.pb > 0) {
    const limPx = isL ? sigPx * (1 - cfg.pb) : sigPx * (1 + cfg.pb);
    const fillCross = isL ? limPx * 0.9995 : limPx * 1.0005;
    let filled = false;
    for (let w = 0; w < 240; w++) {
      const k = sigIdx + w;
      if (!(h[k] > 0 && l[k] > 0)) return { cens: true };
      if ((isL && l[k] <= fillCross) || (!isL && h[k] >= fillCross)) {
        // Fill at limit price (conservative: worst open if gapped past limPx)
        ep = isL ? Math.min(o[k], limPx) : Math.max(o[k], limPx);
        eIdx = k + 1; filled = true; break;
      }
    }
    if (!filled) return { unfilled: true };
  }

  const maxMin = cfg.maxH * 60;
  if (eIdx + maxMin + 1 >= MAX_M || !(o[eIdx + maxMin] > 0)) return { cens: true };
  const entryTs = T0 + eIdx * M1;
  if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < entryTs + maxMin * M1) return { cens: true };

  const rawSlFrac = Math.max(0.01, (feat.slDistPct || 6) / 100);
  const slFrac = cfg.slMode === 'SL12' ? 0.12 : (cfg.slMode === 'CAP15' ? Math.min(rawSlFrac, WALLET_A_SL_CAP_FRAC) : rawSlFrac);
  const slPx = isL ? ep * (1 - slFrac) : ep * (1 + slFrac);
  const tpPx = cfg.tpMode === 'TP25' ? (isL ? ep * 1.25 : ep * 0.75)
    : cfg.tpMode === 'TP2' ? (isL ? ep * (1 + Math.min(0.35, rawSlFrac * 1.9)) : ep * (1 - Math.min(0.35, rawSlFrac * 1.9)))
    : null;

  let exIdx = eIdx + maxMin, exPx = o[exIdx], reason = 'TIME';
  let mfe = 0, cumF = 0;
  let fLo = 0, fHi = fund.length - 1, fp = fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }

  for (let i = 0; i < maxMin; i++) {
    const k = eIdx + i; const op = o[k], hi = h[k], lo = l[k], cl = c[k];
    if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) return { cens: true };
    const barTs = T0 + k * M1;
    let fExit = false;
    while (fp < fund.length && fund[fp][0] <= barTs) {
      const [ft, fr] = fund[fp];
      if (ft >= entryTs) {
        const mk = mkMap ? Number(mkMap[String(ft)]) : 0;
        const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)];
        if (!(sm > 0)) return { cens: true };
        cumF += (-side) * (sm / ep) * fr * 100;
        if (cfg.dynF && side === -1 && fp >= 1 && i < maxMin - 1) {
          const iv = (ft - fund[fp - 1][0]) / HOUR;
          const n8 = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
          if (n8 <= -0.002) { exIdx = k + 1; exPx = o[exIdx]; reason = 'FUND_EXIT'; fExit = true; fp++; break; }
        }
      }
      fp++;
    }
    if (fExit) break;
    const hiR = (side * ((isL ? hi : lo) - ep) / ep) * 100; if (hiR > mfe) mfe = hiR;
    // SL before TP
    if ((isL && lo <= slPx) || (!isL && hi >= slPx)) {
      exPx = isL ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver);
      exIdx = k + 1; reason = 'SL'; break;
    }
    if (tpPx !== null && ((isL && hi >= tpPx) || (!isL && lo <= tpPx))) {
      exPx = tpPx; exIdx = k + 1; reason = 'TP'; break;
    }
    if (cfg.monTh !== null && i >= 59 && i < maxMin - 1 && i % 5 === 4) {
      const curR = (side * (cl - ep) / ep) * 100;
      const slDistPct = slFrac * 100;
      const slLeftPct = isL ? ((cl - slPx) / ep) * 100 : ((slPx - cl) / ep) * 100;
      const mon = scoreScaleFreeMonV2(MON_V2, { slDistPct, fracTime: clamp((i + 1) / maxMin, 0, 1.5), slLeftPct, curR, mfe, flNow: feat.flPct ?? 33.3, brNow: feat.brPct ?? 36.5 });
      if (mon.available && mon.prob >= cfg.monTh) { exPx = o[k + 1]; exIdx = k + 1; reason = 'MONV2'; break; }
    }
  }
  const exitTs = T0 + exIdx * M1;
  while (fp < fund.length && fund[fp][0] < exitTs) {
    const [ft, fr] = fund[fp];
    if (ft >= entryTs) { const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return { cens: true }; cumF += (-side) * (sm / ep) * fr * 100; }
    fp++;
  }
  const gross = (side * (exPx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { entryTs, exitTs, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF };
}

function runDataset(tag, T0, T_END, feats, loadCoinFn) {
  console.log(`\nRunning R25 Cycle 2 on ${tag} (${feats.length} entries)...`);
  const MAX_M = Math.round((T_END - T0) / M1);
  const bySym = new Map(); for (const f of feats) (bySym.get(f.sym) || bySym.set(f.sym, []).get(f.sym)).push(f);
  const acc = Object.fromEntries(ARMS.map((a) => [a.id, { unfilled: 0, cens: 0, fills: [] }]));
  let done = 0;
  for (const [sym, list] of bySym.entries()) {
    const d = loadCoinFn(sym, MAX_M); if (!d) continue;
    for (const feat of list) {
      for (const cfg of ARMS) {
        if (cfg.onlyInvSS && feat.state !== 'STRONG_SHORT') continue;
        const S = acc[cfg.id];
        const feeMk = cfg.pb > 0 ? 0.0025 : 0.0040;
        const rM = simExec(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, cfg, feeMk, cfg.pb > 0 ? 0.02 : 0.02);
        if (rM.unfilled) { S.unfilled++; continue; }
        if (rM.cens) { S.cens++; continue; }
        const r40 = cfg.pb > 0 ? simExec(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, cfg, 0.0040, 0.02) : rM;
        S.fills.push({ sym, state: feat.state, dir: cfg.onlyInvSS ? 'LONG' : feat.dir, hasRealSpot: feat.hasRealSpot, frBps: feat.norm8hBps, t: rM.entryTs, exitTs: r40.exitTs, rsn: r40.reason, pMk: r3(rM.tot), p40: r3(r40.tot), d40: r3(r40.dir), f40: r3(r40.fund) });
      }
    }
    if (++done % 50 === 0 || done === bySym.size) console.log(`  ${tag} [${done}/${bySym.size}] RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
  }
  const pfSim = (list, field, slot = 0.03) => {
    const f = [...list].sort((a, b) => a.t - b.t); let eq = 1000, pk = 1000, dd = 0, kill = false, n = 0; const open = []; const bm = {};
    for (const tr of f) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); const p = 1000 * slot * (c[field] / 100); eq += p; const ym = new Date(c.exitTs).toISOString().slice(0, 7); bm[ym] = (bm[ym] || 0) + p; if (eq > pk) pk = eq; const d0 = ((pk - eq) / pk) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true; }
      if (kill || open.length >= 18 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); n++;
    }
    while (open.length) { const c = open.shift(); const p = 1000 * slot * (c[field] / 100); eq += p; const ym = new Date(c.exitTs).toISOString().slice(0, 7); bm[ym] = (bm[ym] || 0) + p; if (eq > pk) pk = eq; const d0 = ((pk - eq) / pk) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true; }
    const mv = Object.values(bm); return { n, eq: r2(eq), dd: r2(dd), kill, posMo: `${mv.filter((v) => v > 0).length}/${mv.length}` };
  };
  const sm = (arr) => {
    if (!arr.length) return { n: 0 };
    const dm = new Map(), cm = new Map();
    for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.p40; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40); }
    const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
    const ex1 = top.length > 1 ? arr.filter((x) => x.sym !== top[0][0]) : [];
    const w = arr.filter((x) => x.p40 > 0), l = arr.filter((x) => x.p40 <= 0);
    return { n: arr.length, wr: r2((w.length / arr.length) * 100), pf: r2(l.length ? w.reduce((s, x) => s + x.p40, 0) / Math.abs(l.reduce((s, x) => s + x.p40, 0)) : Infinity), avgMk: r3(mean(arr.map((x) => x.pMk))), avg40: r3(mean(arr.map((x) => x.p40))), d40: r3(mean(arr.map((x) => x.d40))), f40: r3(mean(arr.map((x) => x.f40))), med40: r3(median(arr.map((x) => x.p40))), exT1: ex1.length ? r3(mean(ex1.map((x) => x.p40))) : null, dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))), pf3_40: pfSim(arr, 'p40', 0.03) };
  };
  const out = {};
  for (const cfg of ARMS) {
    const S = acc[cfg.id];
    const bySt = {}; for (const st of ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) bySt[st] = sm(S.fills.filter((x) => x.state === st));
    out[cfg.id] = { unfilled: S.unfilled, cens: S.cens, fillRatePct: (S.fills.length + S.unfilled) > 0 ? r2((S.fills.length / (S.fills.length + S.unfilled)) * 100) : 0, all: sm(S.fills), longOnly: sm(S.fills.filter((x) => x.dir === 'LONG')), shortOnly: sm(S.fills.filter((x) => x.dir === 'SHORT')), slFrGtM2: cfg.id === 'E6_LIM15_48H_SL12_TP25_M' ? sm(S.fills.filter((x) => x.state === 'STRONG_LONG' && x.frBps > -2)) : undefined, byState: bySt };
  }
  return out;
}

const f15 = fs.readFileSync(`${DIR}/r25_cycle1_features_15m.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const f30 = fs.readFileSync(`${DIR}/r25_cycle1_features_30d.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);

const T0_15 = Date.UTC(2025, 6, 1), TEND_15 = Date.UTC(2026, 8, 28);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const res15 = runDataset('15m', T0_15, TEND_15, f15, (sym, MAX_M) => {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
    for (const r of arr) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_15) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr); }
  }
  for (const bk of bad) fMap.delete(bk);
  return { o, h, l, c, bv, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]), mkMap: null };
});

const T0_30 = Date.UTC(2026, 10, 25), TEND_30 = Date.UTC(2026, 11, 27);
const res30 = runDataset('30d', T0_30, TEND_30, f30, (sym, MAX_M) => {
  const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_30) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } }
  const fMap = new Map(), bad = new Set();
  for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr); }
  for (const bk of bad) fMap.delete(bk);
  return { o, h, l, c, bv, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]), mkMap: enr.markByTime || {} };
});

const out = {
  lab: 'long_trigger_lab_r25_wallet_a_ml_1m_cycle2_exec',
  elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 723, newVariants: 9, conservativeGlobal: 732, previousLong: 592, newLong: 601 },
  vault15m: res15,
  blind30d_realSpot: res30,
};
fs.writeFileSync(`${DIR}/r25_cycle2_exec_monv2.json`, JSON.stringify(out, null, 2) + '\n');

const show = (lbl, obj) => {
  console.log(`\n=== ${lbl} ===`);
  for (const [k, v] of Object.entries(obj)) {
    const a = v.all; if (!a.n) { console.log(k, 'ZERO'); continue; }
    console.log(`${k.padEnd(25)} | n=${String(a.n).padStart(4)}(fill=${v.fillRatePct}%) | mk=${a.avgMk}% | R40: WR=${a.wr}% PF=${a.pf} avg=${a.avg40}% (d=${a.d40}% f=${a.f40}%) med=${a.med40}% t=${a.dayT} exT1=${a.exT1}% $${a.pf3_40.eq}(k=${a.pf3_40.kill}) | L=${v.longOnly.avg40 || 'n/a'}% S=${v.shortOnly.avg40 || 'n/a'}%`);
    for (const st of ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) {
      const s = v.byState[st]; if (s.n && (k === 'E1_MONV2_24H_NOTP' || k === 'E6_LIM15_48H_SL12_TP25_M' || k === 'E7_LIM15_48H_NOTP_MONV2' || k === 'E8_DYN_FUND_24H_NOTP_M')) console.log(`   ${st.padEnd(18)}: n=${String(s.n).padStart(4)} WR=${s.wr}% PF=${s.pf} r40=${s.avg40}% (mk=${s.avgMk}%, med=${s.med40}%, exT1=${s.exT1}%)`);
    }
    if (v.slFrGtM2?.n) console.log(`   #54 SL fr>-2bp   : n=${v.slFrGtM2.n} WR=${v.slFrGtM2.wr}% r40=${v.slFrGtM2.avg40}% (mk=${v.slFrGtM2.avgMk}%, exT1=${v.slFrGtM2.exT1}%)`);
  }
};
show('15M VAULT (`2025-07..2026-09`)', res15);
show('BLIND 30D REAL-SPOT (`2026-11-26..12-26`)', res30);
