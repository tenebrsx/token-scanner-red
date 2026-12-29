/**
 * DEDICATED BLIND TEST — Exact Production `Wallet K` (`SNIPER v2 MAXP` · 3x | 10% risk | 33% cap)
 *
 * Uses the EXACT live production code:
 *   - `detectPeakDropTrigger` & `classifyShortObSignal` & `WALLET_K_CONFIG` from `src/backtest/shadowWalletK.js`
 *   - `simulateTpSlTrade` from `src/engine/slSystem.js`
 *
 * Reports:
 *   1. Full 6-Month OOS (`Q3 + Q4 2026`) start/end equity, Stress, DD, Liqs, EVERY trade summary
 *   2. Exact 30-Day Tail Blind (`2026-11-26 -> 2026-12-26`) trade-by-trade log
 *   3. Exact 7-Day Tail Blind (`2026-12-19 -> 2026-12-26`) trade-by-trade log
 *   4. Honesty Check: 18M rolling 30-day & 7-day window distribution (median / p25 / worst / best)
 *      + 18M excluding the 17/17 `2025-11` outlier month!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';
import { WALLET_K_CONFIG, classifyShortObSignal, detectPeakDropTrigger } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletK.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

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
function applyCooldown(events, cdMs = WALLET_K_CONFIG.cooldownMs) {
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdMs);
    }
  }
  return out;
}
function pctile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * s.length)))];
}
function simWallet(trades, k, startEq = WALLET_K_CONFIG.startBalance) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  const { leverage: lev, riskCapPct: riskPct, maxMarginFrac, maxOpen, maintMarginPct } = WALLET_K_CONFIG;
  const liqLossPct = 100 / lev - maintMarginPct;
  let eq = startEq, peak = startEq, dd = 0, liqs = 0, wins = 0, gw = 0, gl = 0;
  const open = [], log = [];

  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= maxOpen || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * maxMarginFrac, (eq * (riskPct / 100)) / (slFrac * lev));
    const isLiq = t.maePct >= liqLossPct;
    const netPct = t[k].net;
    const pnl = isLiq ? -margin : margin * lev * (netPct / 100);
    if (isLiq) liqs++;
    if (netPct > 0) { wins++; gw += netPct; } else { gl += Math.abs(netPct); }
    open.push({ exitTs: t[k].exitTs, pnl });
    log.push({ ...t, margin, pnl, netPct, exitReason: t[k].exitReason, exitTs: t[k].exitTs, eqAfterCloseEst: eq + pnl });
  }
  for (const o of open) {
    eq += o.pnl;
    if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return {
    startEq, endEq: eq, netUsd: eq - startEq,
    roi: ((eq - startEq) / startEq) * 100,
    dd, liqs, taken: log.length,
    wr: log.length ? (wins / log.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    log
  };
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function runVault(v) {
  const roster = JSON.parse(await fs.readFile(path.join(v.dir, v.rosterFile), 'utf8'));
  const symsSet = new Set();
  for (const k of v.subList) {
    const list = v.mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck];
    for (const s of list || []) symsSet.add(s);
  }
  const staticCtx = new Map();
  for (const sym of symsSet) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15Raw = JSON.parse(await fs.readFile(path.join(v.dir, 'klines15m', `${sym}.json`), 'utf8'));
      const k15Obj = k15Raw.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }));
      const fund = JSON.parse(await fs.readFile(path.join(v.dir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15Raw);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      staticCtx.set(sym, { k15Obj, fund, fMap, hBars, hIdx });
    } catch {}
  }

  const events = [];
  const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
  for (let idx = 0; idx < v.subList.length; idx++) {
    const item = v.subList[idx];
    let cStart, cEnd, syms, chunkPathDir;
    if (v.mode === 'month') {
      const [yr, mo] = item.split('-').map(Number);
      cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
      syms = roster.monthSymbols[item] || [];
      chunkPathDir = path.join(v.dir, 'chunks_1m', item);
    } else {
      cStart = roster.startTs + idx * (totalSpan / 3);
      cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
      syms = roster.chunkSymbols[item.ck] || [];
      chunkPathDir = path.join(v.dir, item.chunkDir, item.sub);
    }

    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15Obj } = sc;
      for (let i = 98; i < k15Obj.length - 60; i++) {
        const b = k15Obj[i], ts = b.time;
        if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        // Exact production detector from shadowWalletK.js!
        const trig = detectPeakDropTrigger(k15Obj.slice(i - 97, i + 1), { useLastBar: true });
        if (trig) {
          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push(trig);
        }
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        if (v.isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
        else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
      } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const trig of list) {
        const idx0 = p1Idx.get(trig.barCloseMs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((trig.peak24 - p15) / trig.peak24) * 100 < 5.0) continue;

        const barTs = trig.barCloseMs - BAR15_MS;
        const fundRate = getLatestFunding(sc.fund, barTs);
        const hi = sc.hIdx.get(Math.floor(barTs / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const krutons = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
        // Exact production classifier from shadowWalletK.js!
        const match = classifyShortObSignal({ chg24Pct: trig.chg24Pct, fundingRate: fundRate, krutons });
        if (!match) continue;

        const entryIdx = idx0 + 15;
        const entryRef = perp1m[entryIdx][1];
        const sl005 = trig.peak24 * 1.005;
        const slDistPct = ((sl005 - entryRef) / entryRef) * 100;

        const r = simulateTpSlTrade({
          bars1m: perp1m, startIdx: entryIdx, side: 'SHORT',
          slPrice: sl005, tp1Pct: match.tp1Pct, tp2Pct: match.tp2Pct, atrPct: krutons.atrPct,
          fundingMap: sc.fMap, friction: FR_REAL,
          tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: match.maxHoldMin },
          slOptions: match.slOptions
        });
        const s = simulateTpSlTrade({
          bars1m: perp1m, startIdx: entryIdx, side: 'SHORT',
          slPrice: sl005, tp1Pct: match.tp1Pct, tp2Pct: match.tp2Pct, atrPct: krutons.atrPct,
          fundingMap: sc.fMap, friction: FR_STRESS,
          tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: match.maxHoldMin },
          slOptions: match.slOptions
        });

        let maePct = 0;
        for (let j = entryIdx; j < perp1m.length && perp1m[j][0] <= r.exitTs; j++) {
          const adv = ((perp1m[j][2] - entryRef) / entryRef) * 100;
          if (adv > maePct) maePct = adv;
        }

        events.push({
          group: v.group, vault: v.label, sym, matchTag: match.matchTag,
          entryTs: perp1m[entryIdx][0], entryPrice: entryRef, slPrice: sl005, slDistPct, maePct,
          chg24Pct: trig.chg24Pct, ob: krutons.overboughtMR, vol: krutons.volScore, mom: krutons.momScore,
          fundPct: fundRate * 100, r, s
        });
      }
    }
  }
  return { trades: applyCooldown(events), startTs: roster.startTs || 0, endTs: roster.endTs || 0 };
}

function showSummary(lbl, trades) {
  const wR = simWallet(trades, 'r'), wS = simWallet(trades, 's');
  console.log(
    `  ${lbl.padEnd(30)} | n=${String(wR.taken).padStart(3)} | WR:${wR.wr.toFixed(1)}% PF:${wR.pf.toFixed(2)}(S:${wS.pf.toFixed(2)}) | $1000 -> $${wR.endEq.toFixed(0).padStart(6)} (${wR.netUsd>=0?'+$':'-$'}${Math.abs(wR.netUsd).toFixed(0)}, ${wR.roi>=0?'+':''}${wR.roi.toFixed(1)}%) | Stress:${wS.roi>=0?'+':''}${wS.roi.toFixed(1)}% | DD:${wR.dd.toFixed(1)}% Liq:${wR.liqs}`
  );
  return wR;
}

async function main() {
  const t0 = Date.now();
  const out = [];
  for (const v of VAULTS) out.push(await runVault(v));
  const all = out.flatMap((x) => x.trades);
  const oos = all.filter((x) => x.group === 'OOS');
  const maxEnd = out[3].endTs;
  const d30 = maxEnd - 30 * 86_400_000;
  const d7 = maxEnd - 7 * 86_400_000;

  console.log(`=== EXACT PRODUCTION WALLET K BLIND TEST (${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log(`  Config: SNIPER v2 MAXP (+10%, OB>=60, vol>=80, mom<95, fund -0.05..0%) | 3x lev | 10% risk | 33% cap\n`);

  showSummary('6M OOS (Q3 + Q4 2026)', oos);
  showSummary('Q3 2026 (90d)', all.filter((x) => x.vault === 'Q3_2026'));
  showSummary('Q4 2026 (90d)', all.filter((x) => x.vault === 'Q4_2026'));
  const w30 = showSummary('Final 30d Blind (Nov26-Dec26)', all.filter((x) => x.entryTs >= d30));
  const w7  = showSummary('Final 7d Blind (Dec19-Dec26)', all.filter((x) => x.entryTs >= d7));
  console.log('  -- Honesty Checks --');
  showSummary('18M FULL (incl. 2025-11 17/17)', all);
  showSummary('18M EX-2025-11 (no outlier)', all.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) !== '2025-11'));

  // Rolling 30-day and 7-day blind window stats across entire 18m history
  const minStart = Math.min(...all.map((x) => x.entryTs));
  const roll30 = [], roll7 = [];
  for (let ts = minStart; ts + 30 * 86_400_000 <= maxEnd; ts += 7 * 86_400_000) {
    const sub = all.filter((x) => x.entryTs >= ts && x.entryTs < ts + 30 * 86_400_000);
    if (sub.length) roll30.push(simWallet(sub, 'r').roi);
  }
  for (let ts = minStart; ts + 7 * 86_400_000 <= maxEnd; ts += 7 * 86_400_000) {
    const sub = all.filter((x) => x.entryTs >= ts && x.entryTs < ts + 7 * 86_400_000);
    if (sub.length) roll7.push(simWallet(sub, 'r').roi);
  }
  console.log(`\n=== ROLLING WINDOW DISTRIBUTION (18 Months, active windows only) ===`);
  console.log(`  30-day windows (${roll30.length}): worst ${Math.min(...roll30).toFixed(1)}% | p25 ${pctile(roll30,25).toFixed(1)}% | MEDIAN +${pctile(roll30,50).toFixed(1)}% | p75 +${pctile(roll30,75).toFixed(1)}% | best +${Math.max(...roll30).toFixed(1)}% | green: ${roll30.filter((v)=>v>0).length}/${roll30.length}`);
  console.log(`   7-day windows (${roll7.length}): worst ${Math.min(...roll7).toFixed(1)}% | p25 ${pctile(roll7,25).toFixed(1)}% | MEDIAN +${pctile(roll7,50).toFixed(1)}% | p75 +${pctile(roll7,75).toFixed(1)}% | best +${Math.max(...roll7).toFixed(1)}% | green: ${roll7.filter((v)=>v>0).length}/${roll7.length}`);

  console.log(`\n=== FINAL 30-DAY BLIND TRADE LOG (${w30.taken} trades · $1,000 -> $${w30.endEq.toFixed(2)}) ===`);
  for (const t of w30.log) {
    console.log(`  ${new Date(t.entryTs).toISOString().slice(0,16)}Z | ${t.sym.padEnd(14)} | ${t.matchTag.padEnd(14)} | +${t.chg24Pct.toFixed(0)}% OB:${t.ob.toFixed(0)} V:${t.vol.toFixed(0)} M:${t.mom.toFixed(0)} | ${t.netPct>=0?'+':''}${t.netPct.toFixed(2)}% | ${t.pnl>=0?'+$':'-$'}${Math.abs(t.pnl).toFixed(2)} | ${t.exitReason}`);
  }
  console.log(`\n=== FINAL 7-DAY BLIND TRADE LOG (${w7.taken} trades · $1,000 -> $${w7.endEq.toFixed(2)}) ===`);
  if (!w7.log.length) console.log('  (0 trades)');
  for (const t of w7.log) {
    console.log(`  ${new Date(t.entryTs).toISOString().slice(0,16)}Z | ${t.sym.padEnd(14)} | ${t.matchTag.padEnd(14)} | ${t.netPct>=0?'+':''}${t.netPct.toFixed(2)}% | ${t.pnl>=0?'+$':'-$'}${Math.abs(t.pnl).toFixed(2)} | ${t.exitReason}`);
  }

  // Exit reason distribution in 6M OOS
  const reasons = {};
  for (const t of oos) { const k = t.r.exitReason; reasons[k] = (reasons[k] || 0) + 1; }
  console.log(`\n=== 6M OOS EXIT REASONS ===`, reasons);
}

main().catch((e) => { console.error(e); process.exit(1); });
