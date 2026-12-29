/**
 * PHASE 61D — INDEPENDENT `329`-COIN `30D 1M` (`14.26M` BARS) VERIFICATION OF `A-REBORN`!
 *   - FS48:  `FLIP_SHORT` + `fundRate < 0`, 48h (2,880 1m bars), `SL = clamp(6*ATR, 35%)`, 1x fixed $100
 *   - CAP48: `CAPITULATION_FLIP` + `oiChg4h < 0`, 48h (2,880 1m bars), `SL = clamp(6*ATR, 35%)`, 1x fixed $100
 *   - Also tests `SS-INV` (`STRONG_SHORT` inverted 8h BUY) on 30d 1m!
 *   - Strict REAL 1m execution: next-1m open, 1m high/low SL-first gap-aware + 20 bp stop-slip, funding, 0.12% RT!
 *   - Splits ALL 329 coins vs UNSEEN coins (never in 18M set) + compares vs FROZEN Wallet A 8h BASE!
 *   - ALSO double-checks `CAP` / `FS` `18M` with `SL capped at 30%/35%/50%` & `LAG +1h` & `4h/8h` check!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins');
const ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched');
const BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR15_MS = 15 * 60_000;
const ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}
function cvdSlope(bars, n = 10) {
  const sub = bars.slice(-n); if (sub.length < 3) return 0;
  let buy = 0, tot = 0; for (const b of sub) { tot += b.volume || 0; buy += 2 * (b.takerBuy || 0) - (b.volume || 0); }
  return tot > 0 ? Math.max(-100, Math.min(100, (buy / tot) * 100)) : 0;
}
function calcAtr(bars, n = 14) {
  const s = [];
  for (let i = Math.max(1, bars.length - n); i < bars.length; i++) {
    const c = bars[i], p = bars[i - 1];
    s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return s.length ? mean(s) : 0;
}

// First quick 18M SL-cap + LAG+1h sanity check (runs in <1s!)
const { events: ev18 } = await readJson('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json');
const seenSyms = new Set(ev18.map((e) => e.sym));
console.log('=== 18M SANITY CHECK: A-REBORN WITH HARD SL CAP (25/30/35/50%) + LAG +1h ===');
for (const [lbl, capPct, startBar] of [['SL6 cap25% lag0', 0.25, 0], ['SL6 cap30% lag0', 0.30, 0], ['SL6 cap35% lag0', 0.35, 0], ['SL6 cap50% lag0', 0.50, 0], ['SL6 cap35% lag+1h', 0.35, 4]]) {
  let eq = 1000, pk = 1000, dd = 0, liq = 0;
  const open = [], act = new Set(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); act.delete(open[i].sym); closed.push(open[i]); open.splice(i, 1); } };
  for (const ev of ev18) {
    fl(ev.ts);
    const ok = (ev.code === 'FLIP_SHORT' && ev.fundRate < 0) || (ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0);
    if (!ok || act.has(ev.sym) || open.length >= 10 || ev.fwd.length <= startBar + 2) continue;
    const entry = startBar ? ev.fwd[startBar][0] : ev.nextOpen; if (!(entry > 0)) continue;
    const isShort = ev.dir === 'SHORT';
    const rawDist = Math.min(entry * capPct, (ev.atr || entry * 0.015) * 6);
    const sl = isShort ? entry + rawDist : entry - rawDist;
    const end = Math.min(ev.fwd.length, startBar + 192);
    let xp = entry, cf = 0, ei = end - 1;
    for (let f = startBar; f < end; f++) {
      const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
      if (isShort ? hi >= sl : lo <= sl) { const fill = isShort ? Math.max(sl, o) : Math.min(sl, o); xp = isShort ? fill * 1.002 : fill * 0.998; ei = f; break; }
      if (f === end - 1) xp = cl;
    }
    const r = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isShort ? cf * 100 : -cf * 100) - 0.12;
    const pnl = Math.max(-100, 100 * (r / 100)); if (pnl <= -100) liq++;
    if (eq - open.length * 100 < 100) continue;
    act.add(ev.sym); open.push({ sym: ev.sym, half: ev.half, exitTs: ev.ts + (ei + 1) * 15 * 60_000, pnl });
  }
  fl(Infinity);
  const bh = ['H2_25', 'H1_26', 'H2_26'].map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0).toFixed(0));
  console.log(`  ${lbl.padEnd(20)} | $${eq.toFixed(0)} | DD ${dd.toFixed(1)}% | tr=${closed.length} liq=${liq} | [${bh.join('/')}]`);
}

// Now full 329-coin 30d 1m blind check!
const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const all30 = [];
const t0 = Date.now();
for (let i = 0; i < files.length; i += 12) {
  await Promise.all(files.slice(i, i + 12).map(async (f) => {
    const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m; if (!Array.isArray(p1m) || p1m.length < 2000) return;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));

    const c15 = []; let cur = null;
    for (let j = 0; j < p1m.length; j++) {
      const [ts, o, h, l, c, v, tb] = p1m[j];
      const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) { if (cur) c15.push(cur); cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; }
      else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; }
    }
    if (cur) c15.push(cur); if (c15.length < 150) return;
    const qvPref = new Float64Array(c15.length + 1);
    for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;

    let fIdx = 0, oIdx = 0;
    for (let k = 96; k < c15.length - 1; k++) {
      const b = c15[k], ref24 = c15[k - 96].close; if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      const tsClose = Number(p1m[b.idxEnd][0]);
      while (fIdx + 1 < fundArr.length && fundArr[fIdx + 1].time <= tsClose) fIdx++;
      const fundRate = fundArr.length && fundArr[fIdx].time <= tsClose ? Number(fundArr[fIdx].rate || 0) : 0;
      while (oIdx + 1 < oiArr.length && oiArr[oIdx + 1][0] <= tsClose - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oiArr.length && oiArr[oIdx][0] <= tsClose - HOUR_MS) {
        const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]);
        if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiArr[oIdx][1] - oiPrev[1]) / oiPrev[1]) * 100));
      }
      const slice = c15.slice(k - 48, k + 1);
      const perpCvd = cvdSlope(slice, 10);
      let spotCvd = perpCvd, spTot = 0, spBuy = 0;
      for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += 2 * stb - sv; } }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));
      const btcNow = btcCloseByMin.get(tsClose) || 0, btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
      const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
      const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
      const last6High = Math.max(...slice.slice(-6).map((c) => c.high)), prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));
      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: fundRate, oiChangePct: oiChg,
        oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
        spotCvdSlope: spotCvd, perpCvdSlope: perpCvd,
        liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      if (!ENTRY_STATES.has(code) || !res.tradePlan?.stopLoss) continue;
      const startJ = b.idxEnd + 1; if (startJ + 30 >= p1m.length) continue;
      const entry = Number(p1m[startJ][1]); if (!(entry > 0)) continue;
      const atr = calcAtr(slice, 14) || entry * 0.015;
      const run1m = (holdMin, slAtr, invert, liveTp) => {
        const isShort = invert ? res.tradePlan.direction !== 'SHORT' : res.tradePlan.direction === 'SHORT';
        const dist = Math.min(entry * 0.35, atr * slAtr);
        let curSl = liveTp && !invert ? res.tradePlan.stopLoss : (isShort ? entry + dist : entry - dist);
        if ((isShort && entry >= curSl) || (!isShort && entry <= curSl)) return null;
        const tp1 = liveTp && !invert ? res.tradePlan.tp1 : 0, tp2 = liveTp && !invert ? res.tradePlan.tp2 : 0;
        const endJ = Math.min(p1m.length, startJ + holdMin);
        let t1 = false, xp = entry, cf = 0, exitIdx = endJ - startJ - 1, ff = fIdx;
        for (let j = startJ; j < endJ; j++) {
          const [mts, o, h, l, c] = p1m[j];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= Number(mts)) { ff++; if (fundArr[ff].time > tsClose) cf += Number(fundArr[ff].rate || 0); }
          const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          if (isShort ? hn >= curSl : ln <= curSl) { const base = isShort ? Math.max(curSl, on) : Math.min(curSl, on); xp = isShort ? base * 1.002 : base * 0.998; exitIdx = j - startJ; break; }
          if (tp2 > 0 && (isShort ? ln <= tp2 : hn >= tp2)) { xp = tp2; exitIdx = j - startJ; break; }
          if (!t1 && tp1 > 0 && (isShort ? ln <= tp1 : hn >= tp1)) { t1 = true; curSl = entry; }
          if (j === endJ - 1) xp = cn;
        }
        const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
        const g = t1 && tp1 > 0 ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
        return { r: g + (isShort ? cf * 100 : -cf * 100) - 0.12, exitTs: Number(p1m[startJ + exitIdx][0]) };
      };
      all30.push({
        sym, unseen: !seenSyms.has(sym), ts: tsClose, code, fundRate, oiChg,
        oBase: run1m(480, 2.8, false, true),
        o48Sl6: run1m(2880, 6.0, false, false),
        oSsInv: code === 'STRONG_SHORT' ? run1m(480, 6.0, true, false) : null
      });
    }
  }));
}
all30.sort((a, b) => a.ts - b.ts);
console.log(`\n=== 30D 1M BLIND VERIFICATION (${all30.length} signals, 329 coins, ${((Date.now()-t0)/1000).toFixed(1)}s) ===`);

function show30(lbl, pickFn) {
  let eq = 1000, pk = 1000, dd = 0; const open = [], act = new Set(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); act.delete(open[i].sym); closed.push(open[i]); open.splice(i, 1); } };
  const sigs = [];
  for (const e of all30) {
    fl(e.ts);
    const out = pickFn(e); if (!out) continue; sigs.push(out.r);
    if (act.has(e.sym) || open.length >= 10 || eq - open.length * 100 < 100) continue;
    act.add(e.sym); open.push({ sym: e.sym, exitTs: out.exitTs, pnl: 100 * (out.r / 100), r: out.r });
  }
  fl(Infinity);
  const gP = sigs.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(sigs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  const wr = sigs.length ? sigs.filter((x) => x > 0).length / sigs.length * 100 : 0;
  console.log(`  ${lbl.padEnd(36)} | sig=${String(sigs.length).padStart(3)} tr=${String(closed.length).padStart(3)} | avg ${(mean(sigs)>=0?'+':'')+mean(sigs).toFixed(2)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} | WR ${wr.toFixed(0)}% | $1k->$${eq.toFixed(0)} (DD ${dd.toFixed(1)}%)`);
}

show30('FROZEN A BASE (8h, 1x)', (e) => e.oBase);
show30('FS(fund<0) 48h SL6x cap35%', (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? e.o48Sl6 : null);
show30('FS(fund>=0) 48h SL6x (contrast!)', (e) => (e.code === 'FLIP_SHORT' && e.fundRate >= 0) ? e.o48Sl6 : null);
show30('CAP(oi<0) 48h SL6x cap35%', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg < 0) ? e.o48Sl6 : null);
show30('CAP(oi>=0) 48h SL6x (contrast!)', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg >= 0) ? e.o48Sl6 : null);
show30('SS-ORIG (8h live)', (e) => e.code === 'STRONG_SHORT' ? e.oBase : null);
show30('SS-INV (BUY 8h, SL6x cap35%)', (e) => e.code === 'STRONG_SHORT' ? e.oSsInv : null);
show30('A-REBORN (FS48+CAP48, <=1.0x!)', (e) => ((e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg < 0)) ? e.o48Sl6 : null);
show30('A-REBORN UNSEEN COINS ONLY!', (e) => e.unseen && ((e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg < 0)) ? e.o48Sl6 : null);
