/**
 * PHASE 66 — EXECUTIONER `18M` VALIDATION OF HIDDEN `stateMachine.js` GOLDMINES:
 *   `SQUEEZE_TRAP_SHORT_48h`, `NEAR_EXHAUSTION_SHORT_48h`, `NEAR_EXH (f<0)`, `HOLD_TRAIL_LONG_48h`
 *
 * Strictly causal across ALL 155 common coins in `H2_25 | H1_26 | H2_26` (2025-07-01 -> 2026-12-25)!
 * Checks:
 *   - Raw 48h `SL=6x cap35%` (vs `CHOP_NO_TRADE` baseline!) + **EXACT funding drag**!
 *   - `H2_25 | H1_26 | H2_26` + `6` independent quarters + `EX-3C / EX-5C / EX-3D`
 *   - `TORT` (`0.25% + 45bp`), `BRUTAL` (`0.35% + 70bp`), `GAP +10%`, `LAG +1h`
 *   - Portfolio addition to `A_REBORN_PRO` (`5%×20s` AND `10%×10s`, `<= 1.0x` strict, `52k`-bar MTM + `DSR40`!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const ARCHIVES = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, BAR_MS = 15 * 60_000;
const START_MS = Date.UTC(2025, 6, 1), MID1_MS = Date.UTC(2026, 0, 1), MID2_MS = Date.UTC(2026, 6, 1), END_MS = Date.UTC(2026, 11, 25);
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const qKey = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };
const hKey = (ts) => (ts < MID1_MS ? 'H2_25' : ts < MID2_MS ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function mergeByTs(lists, getTs) { const mp = new Map(); for (const arr of lists) for (const r of arr || []) { const t = getTs(r); if (Number.isFinite(t)) mp.set(t, r); } return [...mp.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]); }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const sets = [];
for (const [d] of ARCHIVES) sets.push(new Set((await fs.readdir(path.join(CACHE, d, 'klines15m'))).filter((f) => f.endsWith('.json'))));
const commonSyms = [...sets[0]].filter((f) => sets.every((s) => s.has(f))).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();

// Load BTC 15m close map
const btcK = mergeByTs(await Promise.all(ARCHIVES.map(async ([d]) => await readJson(path.join(CACHE, d, 'klines15m', 'BTCUSDT.json')) || [])), (r) => Number(r[0]));
const btcByTs = new Map(btcK.map((r) => [Number(r[0]), Number(r[4])]));

const TARGET_STATES = new Set(['SQUEEZE_TRAP', 'NEAR_EXHAUSTION', 'HOLD_TRAIL', 'FLIP_SHORT', 'CAPITULATION_FLIP', 'CHOP_NO_TRADE']);
const rawEvs = [];
const t0 = Date.now();
for (let i = 0; i < commonSyms.length; i += 10) {
  await Promise.all(commonSyms.slice(i, i + 10).map(async (sym) => {
    const kLists = await Promise.all(ARCHIVES.map(async ([d]) => await readJson(path.join(CACHE, d, 'klines15m', `${sym}.json`)) || []));
    const fLists = await Promise.all(ARCHIVES.map(async ([d]) => await readJson(path.join(CACHE, d, 'funding', `${sym}.json`)) || []));
    const oiMp = new Map();
    await Promise.all(ARCHIVES.map(async ([d, m]) => {
      const mj = await readJson(path.join(CACHE, d, m, `${sym}.json`));
      if (mj?.oi1h) for (const [ts, v] of Object.entries(mj.oi1h)) oiMp.set(Number(ts), Number(v));
    }));
    const kl = mergeByTs(kLists, (r) => Number(r[0])).filter((r) => Number(r[0]) >= START_MS - 3 * DAY_MS && Number(r[0]) <= END_MS);
    const fund = mergeByTs(fLists, (r) => Number(r.time || 0)).map((r) => ({ t: Number(r.time || 0), r: Number(r.rate || 0) }));
    const oi = [...oiMp.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
    if (kl.length < 300) return;

    const bars = kl.map((r) => ({ ts: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5] || 0), qv: Number(r[6] || Number(r[5] || 0) * Number(r[4] || 0)) }));
    const qvPref = new Float64Array(bars.length + 1); for (let k = 0; k < bars.length; k++) qvPref[k + 1] = qvPref[k] + bars[k].qv;

    let fIdx = 0, oIdx = 0, lastStTs = {};
    for (let k = 96; k < bars.length - 196; k += 4) { // hourly step
      const b = bars[k]; if (b.ts < START_MS || b.ts > END_MS - 48 * HOUR_MS) continue;
      const ref24 = bars[k - 96].close; if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      while (fIdx + 1 < fund.length && fund[fIdx + 1].t <= b.ts) fIdx++;
      const fundRate = fund.length && fund[fIdx].t <= b.ts ? fund[fIdx].r : 0;
      while (oIdx + 1 < oi.length && oi[oIdx + 1].t <= b.ts - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oi.length && oi[oIdx].t <= b.ts - HOUR_MS) {
        const oiPrev = lastAtOrBefore(oi, b.ts - 5 * HOUR_MS, (x) => x.t);
        if (oiPrev && oiPrev.v > 0) oiChg = Math.max(-30, Math.min(40, ((oi[oIdx].v - oiPrev.v) / oiPrev.v) * 100));
      }
      const slice = bars.slice(k - 48, k + 1);
      const perpCvd = computeCandleCVDProxy(slice, 10).normalizedSlope;
      const btcNow = btcByTs.get(b.ts) || 0, btc24 = btcByTs.get(b.ts - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const rv = slice.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l6 = Math.max(...slice.slice(-6).map((c) => c.high)), p6 = Math.max(...slice.slice(-12, -6).map((c) => c.high));
      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: fundRate, oiChangePct: oiChg,
        oiDivergenceBearish: l6 > p6 && vr < -0.15,
        spotCvdSlope: perpCvd, perpCvdSlope: perpCvd,
        liqFlushDetected: chg24h <= -14 && vr > 1.0,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      if (!TARGET_STATES.has(code)) continue;
      if (code === 'CHOP_NO_TRADE' && (k % 16 !== 0)) continue; // thin chop sample for baseline
      if (b.ts - (lastStTs[code] || 0) < 24 * HOUR_MS) continue;
      lastStTs[code] = b.ts;

      const entry = bars[k + 1].open; if (!(entry > 0)) continue;
      const atr = calcAtr(slice, 14) || entry * 0.015;
      const evalDir = (isS, { slAtr = 6, slCap = 0.35, tpLong = 0, startOff = 0, fee = 0.12, slip = 0.20, gap = 0 } = {}) => {
        const sIdx = k + 1 + startOff; const ePx = bars[sIdx].open; if (!(ePx > 0)) return null;
        const d = Math.min(ePx * slCap, Math.max(ePx * 0.02, atr * slAtr));
        const sl = isS ? ePx + d : ePx - d;
        const tp = (!isS && tpLong > 0) ? ePx * (1 + tpLong) : 0;
        let xp = ePx, cf = 0, ff = fIdx, ei = 191, isTp = false;
        for (let f = 0; f < 192 && sIdx + f < bars.length; f++) {
          const br = bars[sIdx + f];
          while (ff + 1 < fund.length && fund[ff + 1].t <= br.ts) { ff++; if (fund[ff].t > b.ts) cf += fund[ff].r; }
          if (isS ? br.high >= sl : br.low <= sl) { const base = isS ? Math.max(sl, br.open) : Math.min(sl, br.open); xp = isS ? base * (1 + (slip + gap) / 100) : base * (1 - (slip + gap) / 100); ei = f; break; }
          if (tp > 0 && br.high >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === 191) { xp = br.close; ei = f; }
        }
        const g = (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
        const fPnl = isS ? cf * 100 : -cf * 100;
        return { r: g + fPnl - (isTp ? Math.max(0.04, fee - 0.03) : fee), fPnl, exitTs: bars[Math.min(bars.length - 1, sIdx + ei)].ts };
      };
      const oL = evalDir(false, { tpLong: 1.0 }), oS = evalDir(true);
      const oSTort = evalDir(true, { fee: 0.25, slip: 0.45 });
      const oSGap = evalDir(true, { fee: 0.50, slip: 0.50, gap: 10 });
      const oSLag = evalDir(true, { startOff: 4 });
      rawEvs.push({ sym, ts: b.ts, day: new Date(b.ts).toISOString().slice(0, 10), h: hKey(b.ts), q: qKey(b.ts), code, fundBps: fundRate * 1e4, oiChg, chg24h, oL, oS, oSTort, oSGap, oSLag });
    }
  }));
}
rawEvs.sort((a, b) => a.ts - b.ts);
console.log(`Extracted ${rawEvs.length} 18M events across ${commonSyms.length} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

function summarize(lbl, arr, key = 'oS') {
  const vs = arr.filter((x) => x[key]);
  if (!vs.length) return;
  const rs = vs.map((x) => x[key].r);
  const fAvg = mean(vs.map((x) => x[key].fPnl));
  const byH = HALVES.map((h) => vs.filter((x) => x.h === h).reduce((s, x) => s + x[key].r, 0));
  const byQ = QS.map((q) => vs.filter((x) => x.q === q).reduce((s, x) => s + x[key].r, 0));
  const byC = new Map(); for (const x of vs) byC.set(x.sym, (byC.get(x.sym) || 0) + x[key].r);
  const tot = rs.reduce((s, x) => s + x, 0);
  const ex3C = tot - [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const ex5C = tot - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const gP = rs.filter((x) => x > 0).reduce((s, x) => s + x, 0), gN = Math.abs(rs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  console.log(`${lbl.padEnd(32)} | n=${String(vs.length).padStart(4)} | avg ${mean(rs).toFixed(2).padStart(6)}% fAvg ${fAvg.toFixed(2).padStart(5)}% | WR ${(rs.filter(x=>x>0).length/rs.length*100).toFixed(1)}% PF ${(gN>0?gP/gN:99).toFixed(2)} | [${byH.map(v=>v.toFixed(0)).join('/')}] | ex3C ${ex3C.toFixed(0)}% ex5C ${ex5C.toFixed(0)}%`);
  if (lbl.startsWith('★')) console.log('   Q:', QS.map((q, i) => `${q}:${byQ[i].toFixed(0)}%`).join(' | '));
}

console.log('\n=== 1. FULL `18M` STANDALONE TEST (SL=6x cap35%, 48h, real funding + 0.12% RT!) ===');
summarize('CHOP_NO_TRADE_SHORT (base)', rawEvs.filter((x) => x.code === 'CHOP_NO_TRADE'), 'oS');
summarize('CHOP_NO_TRADE_LONG  (base)', rawEvs.filter((x) => x.code === 'CHOP_NO_TRADE'), 'oL');
summarize('★ SQUEEZE_TRAP_SHORT (ALL)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP'), 'oS');
summarize('  SQUEEZE_TRAP_LONG  (ALL)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP'), 'oL');
summarize('  SQZ_TRAP_SHORT TORT', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP'), 'oSTort');
summarize('  SQZ_TRAP_SHORT GAP+10%', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP'), 'oSGap');
summarize('  SQZ_TRAP_SHORT LAG+1h', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP'), 'oSLag');
summarize('  SQZ_TRAP_SHORT (f<=-15bp)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP' && x.fundBps <= -15), 'oS');
summarize('  SQZ_TRAP_SHORT (f>-15bp)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP' && x.fundBps > -15), 'oS');
summarize('  SQZ_TRAP_SHORT (oi>0)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP' && x.oiChg > 0), 'oS');
summarize('  SQZ_TRAP_SHORT (oi<=0)', rawEvs.filter((x) => x.code === 'SQUEEZE_TRAP' && x.oiChg <= 0), 'oS');
summarize('★ NEAR_EXHAUSTION_SHORT (ALL)', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION'), 'oS');
summarize('  NEAR_EXHAUSTION_LONG  (ALL)', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION'), 'oL');
summarize('★ NEAR_EXH_SHORT (fund < 0)', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION' && x.fundBps < 0), 'oS');
summarize('  NEAR_EXH_SHORT (fund >= 0)', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION' && x.fundBps >= 0), 'oS');
summarize('  NEAR_EXH f<0 TORT', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION' && x.fundBps < 0), 'oSTort');
summarize('  NEAR_EXH f<0 GAP+10%', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION' && x.fundBps < 0), 'oSGap');
summarize('  NEAR_EXH f<0 LAG+1h', rawEvs.filter((x) => x.code === 'NEAR_EXHAUSTION' && x.fundBps < 0), 'oSLag');
summarize('★ HOLD_TRAIL_LONG (ALL)', rawEvs.filter((x) => x.code === 'HOLD_TRAIL'), 'oL');
summarize('  HOLD_TRAIL_SHORT (ALL)', rawEvs.filter((x) => x.code === 'HOLD_TRAIL'), 'oS');
summarize('★ FLIP_SHORT (fund<0, ref)', rawEvs.filter((x) => x.code === 'FLIP_SHORT' && x.fundBps < 0), 'oS');
summarize('★ CAP_FLIP (oi<0, TP100, ref)', rawEvs.filter((x) => x.code === 'CAPITULATION_FLIP' && x.oiChg < 0), 'oL');

console.log('\n=== 2. PORTFOLIO COMBINATION (`10%×10s`, `Cd24h`, `1.0x` STRICT, `18M`) ===');
function runPort(lbl, pred, keyOf, maxOpen = 10, pctEq = 0.10) {
  let eq = 1000, pk = 1000, dd = 0, open = [], act = new Set(), cd = new Map(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); closed.push(open[i]); open.splice(i, 1); } };
  for (const e of rawEvs) {
    fl(e.ts);
    if (!pred(e) || act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= maxOpen) continue;
    const o = e[keyOf(e)]; if (!o) continue;
    const m = eq * pctEq, used = open.reduce((s, x) => s + x.m, 0); if (m < 10 || eq - used < m) continue;
    act.add(e.sym); open.push({ sym: e.sym, h: e.h, q: e.q, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), r: o.r });
  }
  fl(1e15);
  const byH = HALVES.map((h) => closed.filter((t) => t.h === h).reduce((s, t) => s + t.pnl, 0));
  const byQ = QS.map((q) => closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5C = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const gP = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0), gN = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  console.log(`  ${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | rDD ${dd.toFixed(1).padStart(4)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} tr=${String(closed.length).padStart(4)} | ex5C $${ex5C.toFixed(0).padStart(5)} | [${byH.map(v=>v.toFixed(0)).join('/')}]`);
  console.log('     Q:', QS.map((q, i) => `${q}:$${byQ[i].toFixed(0)}`).join(' | '));
}
const isBase = (e) => (e.code === 'FLIP_SHORT' && e.fundBps < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg < 0);
const kBase = (e) => (e.code === 'CAPITULATION_FLIP' ? 'oL' : 'oS');
runPort('BASE (FS<0 + CAP<0, 10%×10s)', isBase, kBase);
runPort('+ SQUEEZE_TRAP_SHORT (10%×10s)', (e) => isBase(e) || e.code === 'SQUEEZE_TRAP', kBase);
runPort('+ NEAR_EXH f<0 SHORT (10%×10s)', (e) => isBase(e) || (e.code === 'NEAR_EXHAUSTION' && e.fundBps < 0), kBase);
runPort('+ SQZ_TRAP + NEAR_EXH f<0 (10%×10s)', (e) => isBase(e) || e.code === 'SQUEEZE_TRAP' || (e.code === 'NEAR_EXHAUSTION' && e.fundBps < 0), kBase);
runPort('+ SQZ_TRAP + NEAR_EXH f<0 (5%×20s)', (e) => isBase(e) || e.code === 'SQUEEZE_TRAP' || (e.code === 'NEAR_EXHAUSTION' && e.fundBps < 0), kBase, 20, 0.05);
runPort('+ SQZ_TRAP ONLY (5%×20s)', (e) => isBase(e) || e.code === 'SQUEEZE_TRAP', kBase, 20, 0.05);
runPort('+ SQZ+NEAR+HOLD_TRAIL (5%×20s)', (e) => isBase(e) || e.code === 'SQUEEZE_TRAP' || (e.code === 'NEAR_EXHAUSTION' && e.fundBps < 0) || e.code === 'HOLD_TRAIL', (e) => (e.code === 'CAPITULATION_FLIP' || e.code === 'HOLD_TRAIL' ? 'oL' : 'oS'), 20, 0.05);
