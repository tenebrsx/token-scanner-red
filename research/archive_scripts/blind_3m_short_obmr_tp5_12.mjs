/**
 * TRUE BLIND OUT-OF-SAMPLE 3-MONTH TESTS (ZERO RETUNING!)
 *   - Q3 2026: 2026-06-29 -> 2026-09-27 (`token_scanner_90d_oos`, NEVER touched in discovery!)
 *   - Q4 2026: 2026-09-27 -> 2026-12-26 (`token_scanner_90d`, MOST RECENT, up to yesterday!)
 *
 * Frozen formula tested verbatim:
 *   - Top gainer (24h >= +15%) drops >= -5% off 24h peak
 *   - Holds >= -5% below peak at +15m (abort if reclaimed)
 *   - Flipped OB-MR >= 70 (1h) + volScore >= 70 (>= 1.8x) + (-0.05% < funding < 0%)
 *   - Primary: SL = peak24 * 1.005 | TP1 -5% (50% -> BE) | TP2 -12% | 12h max hold
 *   - Ref:     SL = peak24 * 1.005 | TP1 -8% (50% -> BE) | TP2 -18% | 12h max hold
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
  return out;
}

function simShort(perp1m, startIdx, fMap, fr, slPrice, tp1Pct, tp2Pct, maxHold = 720) {
  const b0 = perp1m[startIdx]; if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPrice;
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, exitP = null, exitReason = 'TIME', fundPct = 0;
  let exitTs = perp1m[Math.min(perp1m.length - 1, startIdx + maxHold)][0];
  let mae = 0, mfe = 0, r12h = 0;
  const end = Math.min(perp1m.length - 1, startIdx + maxHold);

  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct += f * 100 * (tp1Done ? 0.5 : 1);
    const up = ((b[2] - entry) / entry) * 100; if (up > mae) mae = up;
    const dn = ((entry - b[3]) / entry) * 100; if (dn > mfe) mfe = dn;

    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); exitReason = tp1Done ? 'BE' : 'SL'; exitTs = b[0]; }
      else if (b[3] <= tp2) { exitP = tp2; exitReason = 'TP2'; exitTs = b[0]; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
    if (j === end) r12h = ((b[4] - entry) / entry) * 100;
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 50 + ((entry - exitP) / entry) * 50
    : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, fundPct, exitReason, exitTs, mae, mfe, r12h };
}

function simPortfolio(trades, key = 'r5') {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0;
  const open = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    // Cap risk at 5% equity using actual stop distance
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
    open.push({ exitTs: t[key].exitTs, pnl: margin * 3 * (t[key].net / 100) });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { eq, roi: ((eq - 1000) / 1000) * 100, dd };
}

async function runBlind90d(label, vaultDir, rosterFile, chunkDirName) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const chunkNames = Object.keys(roster.chunkSymbols || {}); // '0', '1', '2'
  const subDirs = ['c1', 'c2', 'c3'];

  const allSyms = new Set();
  for (const ck of chunkNames) for (const s of roster.chunkSymbols[ck] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx });
    } catch {}
  }

  const events = [];
  const totalSpan = roster.endTs - roster.startTs;
  const chunkSpan = totalSpan / 3;

  for (let ci = 0; ci < 3; ci++) {
    const ck = String(ci);
    const sub = subDirs[ci];
    const cStart = roster.startTs + ci * chunkSpan;
    const cEnd = roster.startTs + (ci + 1) * chunkSpan;
    const syms = roster.chunkSymbols[ck] || [];

    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      let cd = 0;
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || ts < cd) continue;
        if (!roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 15) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        if (dd >= 5 && pdd < 5) {
          cd = ts + COOLDOWN_MS;
          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push({ sym, ts, closeTs: ts + BAR15_MS, peak24, chg24 });
        }
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        perp1m = JSON.parse(await fs.readFile(path.join(vaultDir, chunkDirName, sub, `${sym}.json`), 'utf8'));
      } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < 5) continue;

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const hSlice = sc.hBars.slice(Math.max(0, hi - 210), hi + 1);
        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        const kr = computeKrutonsMetrics(hSlice, { isHourly: true, fundingRate: fundRate });
        if (!kr.ready) continue;

        const entryRef = perp1m[idx0 + 15][1];
        const slPrice = c.peak24 * 1.005;
        const slDistPct = ((slPrice - entryRef) / entryRef) * 100;

        const r5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, slPrice, 5, 12, 720);
        const s5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, slPrice, 5, 12, 720);
        const r8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, slPrice, 8, 18, 720);
        const s8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, slPrice, 8, 18, 720);
        if (!r5 || !s5 || !r8 || !s8) continue;

        events.push({
          vault: label,
          sym: c.sym,
          entryTs: perp1m[idx0 + 15][0],
          iso: new Date(perp1m[idx0 + 15][0]).toISOString().slice(0, 16),
          chg24: c.chg24,
          fundPct,
          ob: kr.overboughtMR,
          volScore: kr.volScore,
          slDistPct,
          r5, s5, r8, s8
        });
      }
    }
  }
  return { label, span: `${new Date(roster.startTs).toISOString().slice(0, 10)} → ${new Date(roster.endTs).toISOString().slice(0, 10)}`, events };
}

function printRow(lbl, arr, rk = 'r5', sk = 's5') {
  if (!arr.length) return console.log(`  ${lbl.padEnd(36)} | n=   0`);
  const r = arr.map((e) => e[rk]), s = arr.map((e) => e[sk]);
  const wr = (r.filter((x) => x.net > 0).length / r.length) * 100;
  const gw = r.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(r.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const sgw = s.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const sgl = Math.abs(s.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const pf = gl > 0 ? gw / gl : 99, spf = sgl > 0 ? sgw / sgl : 99;
  const low12 = (r.filter((x) => x.r12h < 0).length / r.length) * 100;
  const maes = r.map((x) => x.mae).sort((a, b) => a - b);
  const maeM = maes[Math.floor(maes.length / 2)] || 0;
  const pR = simPortfolio(arr, rk), pS = simPortfolio(arr, sk);
  console.log(
    `  ${lbl.padEnd(36)} | n=${String(r.length).padStart(3)} | <0@12:${low12.toFixed(1)}% | MAE:${maeM.toFixed(1)}% | WR:${wr.toFixed(1)}% | PF:${pf.toFixed(2)} S:${spf.toFixed(2)} (${avg(r.map((x) => x.net))>=0?'+':''}${avg(r.map((x) => x.net)).toFixed(2)}%) | Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(1)}% (S:${pS.roi>=0?'+':''}${pS.roi.toFixed(1)}%) DD:${pR.dd.toFixed(1)}%`
  );
}

async function main() {
  const t0 = Date.now();
  const q3 = await runBlind90d('Q3_2026_BLIND', '/tmp/token_scanner_90d_oos', 'roster_oos.json', 'chunks_1m');
  const q4 = await runBlind90d('Q4_2026_BLIND', '/tmp/token_scanner_90d', 'roster_90d.json', 'chunks_v2');

  const opt = (e) => e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05;
  const core = (e) => e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0;
  const sqz = (e) => e.ob >= 70 && e.volScore >= 70 && e.fundPct <= -0.05;

  console.log(`\n=== TRUE BLIND 3-MONTH OUT-OF-SAMPLE TESTS (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
  console.log('Discovery benchmark (H1 2026 + H2 2025): OB>=70 + vol>=70 + -0.05<f<0 [TP1-5/-12]: n=116 | WR:69.8% | PF:1.50 (1.39/1.65) S:1.42 (+1.08%)\n');

  for (const res of [q3, q4, { label: 'COMBINED_6M_BLIND (Q3+Q4 2026)', span: '2026-06-29 → 2026-12-26', events: [...q3.events, ...q4.events] }]) {
    console.log(`--- ${res.label} (${res.span}, total -5%@15m held=${res.events.length}) ---`);
    printRow('BASE (no filter, TP1-5/-12)',        res.events, 'r5', 's5');
    printRow('Core OB+vol+f<0 (TP1-5/-12)',        res.events.filter(core), 'r5', 's5');
    printRow('SQUEEZE f<=-0.05% (TP1-5/-12)',      res.events.filter(sqz), 'r5', 's5');
    printRow('OPT -0.05<f<0 (TP1-5/-12) ★',        res.events.filter(opt), 'r5', 's5');
    printRow('OPT -0.05<f<0 (TP1-8/-18 ref)',      res.events.filter(opt), 'r8', 's8');
    console.log();
  }

  // Show actual trade log for Q3 & Q4 blind OPT hits
  const optAll = [...q3.events, ...q4.events].filter(opt);
  console.log(`--- OPT TRADE LOG (n=${optAll.length}, TP1-5/-12, Peak SL) ---`);
  for (const t of optAll.slice(-25)) {
    console.log(`  ${t.vault.slice(0,2)} ${t.iso} | ${t.sym.padEnd(14)} | 24h:+${t.chg24.toFixed(1)}% f:${t.fundPct.toFixed(4)}% ob:${t.ob} vs:${t.volScore} sl:${t.slDistPct.toFixed(1)}% | ${t.r5.exitReason.padEnd(4)} ${t.r5.net>=0?'+':''}${t.r5.net.toFixed(2)}%`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
