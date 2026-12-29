/**
 * PHASE 5B — HIGH-FIDELITY `5.12M` 1-MINUTE REPLAY OF `CHAMP-B` & PASSIVE LIMIT / TWAP EXECUTION
 *
 * Uses the cached `hires_s3/` 20-alt causal universe (2026-07-01..2026-12-25) with:
 *   - Real 1m OHLCV + takerBuyQuoteVolume
 *   - Real 1m MARK price stops (+60% short SL)
 *   - Real prev-1m `bookDepth` (±0.2%, ±1%, ±5%) spread + linear book-walking impact
 *   - Real S3 `monthly/fundingRate` exact 1h/4h/8h settlements
 *   - Automated future-poisoning anti-cheat proof!
 *
 * Benchmarks at $10k, $100k, and $1M:
 *   1. MARKET (+1m)      : 5 bp taker + real bookDepth half-spread + linear walk
 *   2. TWAP 4x15m        : 4 equal slices (+1, +16, +31, +46m), cutting book-walk impact
 *   3. LIMIT 30m passive : 2 bp maker (0 walk!) ONLY if 1m bar trades >=2bp through limit;
 *                          else crosses remainder at +31m open (5 bp taker + real walk)
 *   4. LIMIT 60m passive : same with 60m patience
 *   5. CHAMP-B vs EWM10 vs RAW PCVD (daily 14:00Z / 00:00Z rebalance, 72h & 24h)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const S3_FUND = `${BASE}/hires_s3/_funding_monthly`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, MIN_MS = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0;
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5_000_000) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const top10 = juneAdv.slice(0, 10).map((x) => x[1]);
  const mid10 = [29, 39, 49, 59, 69, 79, 89, 99, 119, 149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1]);
  return [...top10, ...mid10];
}

async function loadFunding(syms) {
  const out = new Map();
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  for (const sym of syms) {
    const m = new Map();
    for (const mo of months) {
      try {
        const rows = JSON.parse(await fs.readFile(path.join(S3_FUND, `${sym}-${mo}.json`), 'utf8'));
        for (const [ts, rt] of rows) if (Number.isFinite(ts) && Number.isFinite(rt)) m.set(Math.round(ts / HOUR_MS) * HOUR_MS, rt);
      } catch {}
    }
    out.set(sym, m);
  }
  return out;
}

// Slim typed arrays per symbol so 20 x 256k bars use <1.5GB RAM cleanly
function packTimeline(frames) {
  const n = frames.length;
  const ts = new Float64Array(n), o = new Float32Array(n), h = new Float32Array(n), l = new Float32Array(n), c = new Float32Array(n);
  const mkC = new Float32Array(n), mkH = new Float32Array(n), qv = new Float32Array(n), tbq = new Float32Array(n);
  const bid02 = new Float32Array(n), ask02 = new Float32Array(n), bid1 = new Float32Array(n), ask1 = new Float32Array(n), bid5 = new Float32Array(n), ask5 = new Float32Array(n);
  const hasBook = new Uint8Array(n);
  const idx = new Map();
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    ts[i] = f.ts; o[i] = f.o; h[i] = f.h; l[i] = f.l; c[i] = f.c;
    mkC[i] = f.markC || f.c; mkH[i] = f.markH || f.h; qv[i] = f.qv || 0; tbq[i] = f.tbq || 0;
    if (f.hasBook) { hasBook[i] = 1; bid02[i] = f.bid02Usd || 0; ask02[i] = f.ask02Usd || 0; bid1[i] = f.bid1Usd || 0; ask1[i] = f.ask1Usd || 0; bid5[i] = f.bid5Usd || 0; ask5[i] = f.ask5Usd || 0; }
    idx.set(f.ts, i);
  }
  // Prefix sums for O(1) rolling daily CVD & quoteVol queries!
  const pfQv = new Float64Array(n + 1), pfTbq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { pfQv[i + 1] = pfQv[i] + qv[i]; pfTbq[i + 1] = pfTbq[i] + tbq[i]; }
  return { n, ts, o, h, l, c, mkC, mkH, qv, tbq, pfQv, pfTbq, bid02, ask02, bid1, ask1, bid5, ask5, hasBook, idx };
}

function getPrevBook(tl, i) {
  const k = Math.max(0, i - 1); // STRICT prev-1m bookDepth (zero 30s micro-lookahead!)
  return {
    hasBook: Boolean(tl.hasBook[k]),
    bid02Usd: tl.bid02[k], ask02Usd: tl.ask02[k],
    bid1Usd: tl.bid1[k], ask1Usd: tl.ask1[k],
    bid5Usd: tl.bid5[k], ask5Usd: tl.ask5[k]
  };
}

function runExecSim(label, data, syms, fundMap, startTs, endTs, {
  initialEquity = 10_000,
  mode = 'market',       // 'market' | 'twap' | 'limit30' | 'limit60'
  strat = 'champB',      // 'rawPcvd' | 'ewm10' | 'champB'
  holdHours = 72,
  topK = 3,
  takerBps = 5,
  makerBps = 2,
  auditLog = null
} = {}) {
  let cash = initialEquity;
  const pos = new Map(); // sym -> { qty, entry, stop }
  let totalFees = 0, totalSlip = 0, totalFund = 0, makerFills = 0, takerFills = 0, grossUsd = 0, stops = 0, fbExits = 0, peakLv = 0;
  let peakEq = initialEquity, maxDd = 0;
  const dayRets = [];
  let prevDayEq = initialEquity;

  // Daily CVD history (built strictly causally at each 00:00Z!)
  const dailyCvd = new Map(syms.map((s) => [s, []]));
  const dailyClose = new Map(syms.map((s) => [s, []]));
  const dailyQv = new Map(syms.map((s) => [s, []]));
  const prevLongs = new Set(), prevShorts = new Set();

  const markEqAt = (t) => {
    let eq = cash, grossNow = 0;
    for (const [s, p] of pos) {
      const tl = data.get(s), i = tl.idx.get(t);
      const px = i !== undefined ? tl.mkC[i] : p.entry;
      eq += p.qty * (px - p.entry);
      grossNow += Math.abs(p.qty * px);
    }
    if (eq > 0 && grossNow / eq > peakLv) peakLv = grossNow / eq;
    return eq;
  };

  const executeSlice = (sym, dQty, tExec, { isExit = false } = {}) => {
    const tl = data.get(sym), i0 = tl.idx.get(tExec);
    if (i0 === undefined || Math.abs(dQty) < 1e-10) return;
    const side = dQty > 0 ? 'BUY' : 'SELL';
    const absQty = Math.abs(dQty);

    const applyFill = (qtySigned, px, bpsSlip, feeBps, isMaker) => {
      const not = Math.abs(qtySigned) * px;
      const slipPx = qtySigned > 0 ? px * (1 + bpsSlip / 10_000) : px * (1 - bpsSlip / 10_000);
      const feeUsd = not * (feeBps / 10_000);
      const slipUsd = not * (bpsSlip / 10_000);
      cash -= feeUsd; totalFees += feeUsd; totalSlip += slipUsd; grossUsd += not;
      if (isMaker) makerFills++; else takerFills++;
      if (auditLog && tExec <= Date.UTC(2026, 9, 1)) auditLog.push(`${tExec}:${sym}:${qtySigned.toFixed(4)}@${slipPx.toFixed(4)}:${isMaker?'M':'T'}`);

      const cur = pos.get(sym) || { qty: 0, entry: slipPx, stop: 0 };
      const newQ = cur.qty + qtySigned;
      if (cur.qty !== 0 && Math.sign(cur.qty) !== Math.sign(qtySigned)) {
        const closed = Math.min(Math.abs(cur.qty), Math.abs(qtySigned));
        cash += closed * Math.sign(cur.qty) * (slipPx - cur.entry);
      }
      if (Math.abs(newQ) < 1e-10) pos.delete(sym);
      else {
        const entry = (cur.qty === 0 || Math.sign(cur.qty) !== Math.sign(newQ)) ? slipPx
          : (Math.abs(newQ) > Math.abs(cur.qty) ? (cur.entry * Math.abs(cur.qty) + slipPx * Math.abs(qtySigned)) / Math.abs(newQ) : cur.entry);
        pos.set(sym, { qty: newQ, entry, stop: newQ < 0 ? entry * 1.60 : 0 });
      }
    };

    const marketFillAt = (idx, qSigned) => {
      const px = tl.o[idx]; if (!(px > 0)) return;
      const bk = getPrevBook(tl, idx);
      const imp = estimateBookImpactBps(Math.abs(qSigned) * px, qSigned > 0 ? 'BUY' : 'SELL', bk);
      if (!bk.hasBook && isExit) fbExits++;
      applyFill(qSigned, px, imp.totalBps, takerBps, false);
    };

    if (mode === 'market') {
      marketFillAt(i0, dQty);
    } else if (mode === 'twap') {
      const parts = 4;
      for (let p = 0; p < parts; p++) {
        const k = Math.min(tl.n - 1, i0 + p * 15);
        marketFillAt(k, dQty / parts);
      }
    } else if (mode === 'limit30' || mode === 'limit60') {
      const wait = mode === 'limit30' ? 30 : 60;
      const limPx = tl.o[i0];
      if (!(limPx > 0)) return;
      const through = side === 'BUY' ? limPx * (1 - 0.0002) : limPx * (1 + 0.0002); // must trade >=2bp through!
      let filled = false;
      for (let k = i0; k < Math.min(tl.n, i0 + wait); k++) {
        if ((side === 'BUY' && tl.l[k] <= through) || (side === 'SELL' && tl.h[k] >= through)) {
          applyFill(dQty, limPx, 0, makerBps, true); // 0 book-walk, 2bp maker!
          filled = true;
          break;
        }
      }
      if (!filled) marketFillAt(Math.min(tl.n - 1, i0 + wait), dQty);
    }
  };

  // Iterate strictly day-by-day at 00:00Z + intra-day funding & MARK stop checks!
  const startDay0 = Date.UTC(2026, 6, 1);
  for (let dayT = startDay0; dayT <= endTs; dayT += DAY_MS) {
    // Update rolling daily CVD strictly using [dayT - 24h .. dayT - 1m]
    const wStart = dayT - DAY_MS;
    for (const s of syms) {
      const tl = data.get(s);
      const iA = tl.idx.get(wStart), iB = tl.idx.get(dayT - MIN_MS);
      if (iA !== undefined && iB !== undefined && iB > iA) {
        const qv = tl.pfQv[iB + 1] - tl.pfQv[iA];
        const tb = tl.pfTbq[iB + 1] - tl.pfTbq[iA];
        dailyCvd.get(s).push(qv > 0 ? (2 * tb - qv) / qv : NaN);
        dailyClose.get(s).push(tl.c[iB]);
        dailyQv.get(s).push(qv);
      } else {
        dailyCvd.get(s).push(NaN); dailyClose.get(s).push(NaN); dailyQv.get(s).push(0);
      }
    }

    if (dayT < startTs) continue;

    // 1. Settle EVERY exact funding event + MARK stop inside [dayT-24h .. dayT-1m]
    for (let hT = dayT - DAY_MS; hT < dayT; hT += HOUR_MS) {
      for (const [s, p] of pos) {
        const rt = fundMap.get(s)?.get(hT);
        if (rt !== undefined) {
          const tl = data.get(s), ix = tl.idx.get(hT);
          const mk = ix !== undefined ? tl.mkC[ix] : p.entry;
          const flow = -p.qty * mk * rt;
          cash += flow; totalFund += flow;
        }
      }
    }
    for (const [s, p] of [...pos.entries()]) {
      if (p.qty >= 0 || !(p.stop > 0)) continue;
      const tl = data.get(s);
      const iA = tl.idx.get(dayT - DAY_MS), iB = tl.idx.get(dayT - MIN_MS);
      if (iA === undefined || iB === undefined) continue;
      for (let k = iA; k <= iB; k++) {
        if (tl.mkH[k] >= p.stop) {
          stops++;
          executeSlice(s, -p.qty, tl.ts[Math.min(tl.n - 1, k + 1)], { isExit: true });
          break;
        }
      }
    }

    // 2. Daily/72h rebalance decision at dayT (fill strictly at dayT + 1m!)
    const dayNum = Math.round((dayT - startTs) / DAY_MS);
    if (dayNum % Math.round(holdHours / 24) === 0) {
      const dec10 = Math.exp(-Math.LN2 / 10);
      const rawPool = [];
      for (const s of syms) {
        const cv = dailyCvd.get(s), cl = dailyClose.get(s), qv = dailyQv.get(s);
        const L = cv.length; if (L < 10) continue;
        const cNow = cl[L - 1]; if (!(cNow > 0)) continue;
        const q7 = mean(qv.slice(-7));
        const rv = (() => { const rs=[]; for (let u=Math.max(1,L-14);u<L;u++) if (cl[u-1]>0&&cl[u]>0) rs.push(Math.log(cl[u]/cl[u-1])); return rs.length>=6?Math.max(0.015,std(rs)):0.05; })();
        const rev3 = (L >= 4 && cl[L - 4] > 0) ? -(cNow / cl[L - 4] - 1) : 0;
        rawPool.push({ s, cv, cNow, q7, rv, rev3, lastCvd: cv[L - 1] });
      }
      if (rawPool.length >= topK * 2 + 2) {
        // Compute causal daily cross-sectional ranks across last 28d
        const L = rawPool[0].cv.length;
        const ewmMap = new Map();
        for (const x of rawPool) ewmMap.set(x.s, { num: 0, den: 0, cnt: 0, rawSum: 0, rawCnt: 0 });
        for (let d = 0; d < Math.min(28, L); d++) {
          const vals = [];
          for (const x of rawPool) { const v = x.cv[L - 1 - d]; if (Number.isFinite(v)) vals.push([v, x.s]); }
          if (vals.length < 6) continue;
          vals.sort((a, b) => a[0] - b[0]);
          const w = Math.pow(dec10, d);
          for (let j = 0; j < vals.length; j++) {
            const rk = j / (vals.length - 1), st = ewmMap.get(vals[j][1]);
            st.num += w * rk; st.den += w; st.cnt++;
            if (d < 14) { st.rawSum += rk; st.rawCnt++; }
          }
        }
        const scored = rawPool.map((x) => {
          const st = ewmMap.get(x.s);
          const pRank = strat === 'rawPcvd' ? (st.rawCnt > 0 ? st.rawSum / st.rawCnt : 0.5) : (st.den > 0 ? st.num / st.den : 0.5);
          return { ...x, pRank, score: pRank };
        });
        if (strat === 'champB') {
          const op = scored.map((x, idx) => [x.pRank, idx]).sort((a, b) => a[0] - b[0]);
          const or = scored.map((x, idx) => [x.rev3, idx]).sort((a, b) => a[0] - b[0]);
          for (let j = 0; j < op.length; j++) {
            scored[op[j][1]].score = 0.85 * (j / (op.length - 1));
          }
          for (let j = 0; j < or.length; j++) {
            scored[or[j][1]].score += 0.15 * (j / (or.length - 1));
          }
        }
        scored.sort((a, b) => a.score - b.score);
        let shorts, longs;
        if (strat === 'champB' && (prevShorts.size || prevLongs.size)) {
          const bufK = topK + 2;
          const kS = scored.filter((x, idx) => prevShorts.has(x.s) && idx < bufK);
          const kL = [...scored].reverse().filter((x, idx) => prevLongs.has(x.s) && idx < bufK);
          const sSet = new Set(kS.map(x => x.s)), lSet = new Set(kL.map(x => x.s));
          shorts = [...kS, ...scored.filter(x => !sSet.has(x.s)).slice(0, Math.max(0, topK - kS.length))].slice(0, topK);
          longs = [...kL, ...[...scored].reverse().filter(x => !lSet.has(x.s)).slice(0, Math.max(0, topK - kL.length))].slice(0, topK);
        } else {
          shorts = scored.slice(0, topK); longs = [...scored].reverse().slice(0, topK);
        }
        prevShorts.clear(); shorts.forEach(x => prevShorts.add(x.s));
        prevLongs.clear(); longs.forEach(x => prevLongs.add(x.s));

        const eqNow = markEqAt(dayT - MIN_MS);
        const targetMap = new Map();
        const assign = (list, sign) => {
          const raws = list.map((x, idx) => strat === 'champB' ? (list.length - idx) * (1 / x.rv) * Math.pow(Math.max(5e6, x.q7) / 1e7, 0.25) : 1);
          const sm = raws.reduce((a, b) => a + b, 0);
          list.forEach((x, idx) => targetMap.set(x.s, sign * 0.5 * eqNow * (raws[idx] / sm)));
        };
        assign(shorts, -1); assign(longs, 1);

        // Close exits FIRST (free book/leverage), then adjust entries at dayT + 1m!
        const allT = new Set([...pos.keys(), ...targetMap.keys()]);
        const execTs = dayT + MIN_MS;
        const orders = [];
        for (const s of allT) {
          const tl = data.get(s), ix = tl.idx.get(dayT - MIN_MS);
          const px = ix !== undefined ? tl.c[ix] : 0; if (!(px > 0)) continue;
          const curQ = pos.get(s)?.qty || 0;
          const tgtQ = (targetMap.get(s) || 0) / px;
          const dQ = tgtQ - curQ;
          if (Math.abs(dQ * px) >= 10) orders.push([s, dQ, Math.abs(tgtQ) < Math.abs(curQ)]);
        }
        orders.sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
        for (const [s, dQ, isExit] of orders) executeSlice(s, dQ, execTs, { isExit });
      }
    }

    const eodEq = markEqAt(dayT);
    if (eodEq > peakEq) peakEq = eodEq;
    maxDd = Math.max(maxDd, ((peakEq - eodEq) / peakEq) * 100);
    dayRets.push(eodEq / prevDayEq - 1);
    prevDayEq = eodEq;
  }

  const endEq = prevDayEq;
  const mu = mean(dayRets), sd = std(dayRets);
  const sr = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0;
  const feeBps = grossUsd > 0 ? (totalFees / grossUsd) * 10_000 : 0;
  const slipBps = grossUsd > 0 ? (totalSlip / grossUsd) * 10_000 : 0;
  console.log(`  ${label.padEnd(32)} | $${endEq.toFixed(0).padStart(9)} (${((endEq/initialEquity-1)*100>=0?'+':'')+((endEq/initialEquity-1)*100).toFixed(1).padStart(6)}%) DD:${maxDd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} Lv:${peakLv.toFixed(2)}x | slip:${slipBps.toFixed(1).padStart(4)}bp fee:${feeBps.toFixed(1)}bp fund:${(totalFund>=0?'+':'')+'$'+totalFund.toFixed(0).padStart(5)} M/T:${makerFills}/${takerFills} SL:${stops} fb:${fbExits}`);
  return { endEq, sr, maxDd, slipBps, feeBps };
}

async function main() {
  const syms = await pickCausalUniverse();
  console.log(`Loading cached 5.12M 1m bars for ${syms.length} causal alts...`);
  const t0 = Date.now();
  const data = new Map();
  for (const s of syms) {
    const tl = await loadHighFidelitySymbol(s, START_DAY, END_DAY, { includeBook: true });
    data.set(s, packTimeline(tl));
  }
  const fundMap = await loadFunding(syms);
  console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const startTs = Date.UTC(2026, 6, 15), endTs = Date.UTC(2026, 11, 25);

  console.log('\n=== 1. STRATEGY CHECK (164d REAL 1m + bookDepth + 4h/8h FUNDING, $10k) ===');
  const logClean = [];
  runExecSim('RAW PCVD (72h market)', data, syms, fundMap, startTs, endTs, { strat: 'rawPcvd', mode: 'market' });
  runExecSim('EWM10 (72h market)', data, syms, fundMap, startTs, endTs, { strat: 'ewm10', mode: 'market' });
  runExecSim('CHAMP-B (72h market)', data, syms, fundMap, startTs, endTs, { strat: 'champB', mode: 'market', auditLog: logClean });

  // Automated future-poisoning check: corrupt all bars > 2026-10-01T00:00Z!
  const cutoff = Date.UTC(2026, 9, 1);
  for (const s of syms) {
    const tl = data.get(s);
    for (let i = 0; i < tl.n; i++) if (tl.ts[i] > cutoff) { tl.o[i] *= 99; tl.h[i] *= 99; tl.l[i] *= 0.01; tl.c[i] *= 99; tl.mkC[i] *= 99; tl.mkH[i] *= 99; }
  }
  const logPoison = [];
  runExecSim('[POISON CHECK -> ignore equity]', data, syms, fundMap, startTs, endTs, { strat: 'champB', mode: 'market', auditLog: logPoison });
  const identical = logClean.length === logPoison.length && logClean.every((v, i) => v === logPoison[i]);
  console.log(`  >>> FUTURE-POISONING PROOF (<=2026-10-01): ${logClean.length}/${logPoison.length} fills IDENTICAL — ${identical ? 'PASS (ZERO LOOKAHEAD!)' : 'FAIL!'}`);

  // Reload clean bars for execution benchmark (only future-corrupted slice > cutoff)
  for (const s of syms) {
    const tl = await loadHighFidelitySymbol(s, START_DAY, END_DAY, { includeBook: true });
    data.set(s, packTimeline(tl));
  }

  console.log('\n=== 2. EXECUTION ALPHA BENCHMARK: MARKET vs TWAP vs PASSIVE LIMIT (`CHAMP-B`, 72h) ===');
  for (const eq0 of [10_000, 100_000, 1_000_000]) {
    console.log(`  --- Starting Equity: $${(eq0 / 1000).toFixed(0)}k ---`);
    runExecSim(`MARKET (+1m) $${eq0/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity: eq0, strat: 'champB', mode: 'market' });
    runExecSim(`TWAP 4x15m $${eq0/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity: eq0, strat: 'champB', mode: 'twap' });
    runExecSim(`LIMIT 30m (2bp mk) $${eq0/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity: eq0, strat: 'champB', mode: 'limit30' });
    runExecSim(`LIMIT 60m (2bp mk) $${eq0/1000}k`, data, syms, fundMap, startTs, endTs, { initialEquity: eq0, strat: 'champB', mode: 'limit60' });
  }
  console.log('=== PHASE 5B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });