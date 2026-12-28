/**
 * PURE DORMANT-COIN +8% SURGE IGNITION — FULL 365-DAY 2026 (H2 2025 SEALED)
 *
 * - SOLELY STRONG_LONG (zero shorts or other strategies!).
 * - Keeps H2 2025 100% SEALED!
 * - Tests raising the dormant-coin surge bar to +8% (2m, 5m, and 15m windows):
 *     1. SURGE_2M_8_R25      : +8% in 2m | 3d range<=25% | vol>=10x | immediate | SL-5/TP+8/+18 (8h)
 *     2. SURGE_2M_8_R15      : +8% in 2m | 3d range<=15% | vol>=10x | immediate | SL-5/TP+8/+18 (8h)
 *     3. SURGE_5M_8_R20      : +8% in 5m | 3d range<=20% | vol>=10x | immediate | SL-5/TP+8/+18 (8h)
 *     4. SURGE_5M_8_WIDE     : +8% in 5m | 3d range<=20% | vol>=10x | immediate | SL-7/TP+10/+25 (12h)
 *     5. SURGE_15M_8_R20     : +8% in 15m | 3d range<=20% | vol>=8x | immediate | SL-5/TP+8/+18 (8h)
 *     6. SURGE_5M_8_RETEST   : +8% in 5m | 3d range<=20% | wait 2-4.5% pullback + green 1m reclaim (30m TTL) | SL-5/TP+8/+18 (8h)
 *     7. SURGE_15M_8_RETEST  : +8% in 15m | 3d range<=20% | wait 2-4.5% pullback + green 1m reclaim (30m TTL) | SL-5/TP+8/+18 (8h)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const COOLDOWN_MS = 12 * HOUR_MS;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = { leverage: 3, maxPos: 5, tp1Scale: 0.50, compPct: 0.20, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 4 * HOUR_MS };

const MODELS = [
  { id: 'SURGE_2M_8_R25',    label: '1. +8% in 2m  | 3d<=25% | vol>=10x | Immed | SL-5/TP+8/+18 (8h)',    winM: 2,  minRet: 8.0, maxR3d: 25, minVolX: 10, retest: false, slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 },
  { id: 'SURGE_2M_8_R15',    label: '2. +8% in 2m  | 3d<=15% | vol>=10x | Immed | SL-5/TP+8/+18 (8h)',    winM: 2,  minRet: 8.0, maxR3d: 15, minVolX: 10, retest: false, slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 },
  { id: 'SURGE_5M_8_R20',    label: '3. +8% in 5m  | 3d<=20% | vol>=10x | Immed | SL-5/TP+8/+18 (8h)',    winM: 5,  minRet: 8.0, maxR3d: 20, minVolX: 10, retest: false, slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 },
  { id: 'SURGE_5M_8_WIDE',   label: '4. +8% in 5m  | 3d<=20% | vol>=10x | Immed | SL-7/TP+10/+25 (12h)',  winM: 5,  minRet: 8.0, maxR3d: 20, minVolX: 10, retest: false, slPct: 7.0, tp1Pct: 10.0, tp2Pct: 25.0, holdMin: 720 },
  { id: 'SURGE_15M_8_R20',   label: '5. +8% in 15m | 3d<=20% | vol>=8x  | Immed | SL-5/TP+8/+18 (8h)',    winM: 15, minRet: 8.0, maxR3d: 20, minVolX: 8,  retest: false, slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 },
  { id: 'SURGE_5M_8_RETEST', label: '6. +8% in 5m  | 3d<=20% | vol>=10x | Retest -2..-4.5% (8h)',         winM: 5,  minRet: 8.0, maxR3d: 20, minVolX: 10, retest: true,  slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 },
  { id: 'SURGE_15M_8_RETEST',label: '7. +8% in 15m | 3d<=20% | vol>=8x  | Retest -2..-4.5% (8h)',         winM: 15, minRet: 8.0, maxR3d: 20, minVolX: 8,  retest: true,  slPct: 5.0, tp1Pct: 8.0,  tp2Pct: 18.0, holdMin: 480 }
];

function applyAdverseFill(price, slipPct, isEntry) {
  const mult = slipPct / 100;
  return isEntry ? price * (1 + mult) : price * (1 - mult);
}
function getLiqPrice(entry, lev) {
  return entry * (1 - Math.max(0.01, (1 / lev) - LIQ_MMR));
}
function summarize(st) {
  const w = st.closed.filter((t) => t.usd > 0), l = st.closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((a, t) => a + t.usd, 0), gl = Math.abs(l.reduce((a, t) => a + t.usd, 0));
  const eq = START_BALANCE + st.realizedUsd;
  const roi = ((eq - START_BALANCE) / START_BALANCE) * 100;
  const bySeg = {};
  for (const t of st.closed) {
    bySeg[t.seg] = bySeg[t.seg] || { n: 0, w: 0, usd: 0 };
    bySeg[t.seg].n++; if (t.usd > 0) bySeg[t.seg].w++; bySeg[t.seg].usd += t.usd;
  }
  const byCoin = {};
  for (const t of st.closed) byCoin[t.sym] = (byCoin[t.sym] || 0) + t.usd;
  const topCoin = Object.entries(byCoin).sort((a, b) => b[1] - a[1])[0];
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 9.99 : 0),
    dd: st.maxDd, liqs: st.liqCount,
    avgW: w.length ? gw / w.length : 0,
    avgL: l.length ? -gl / l.length : 0,
    bySeg, topCoin
  };
}

async function main() {
  const t0 = Date.now();
  const h1Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d/roster_90d.json', 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      k15Dir: '/tmp/token_scanner_2026_h1/klines15m',
      fundDir: '/tmp/token_scanner_2026_h1/funding',
      chunks: [
        { label: '2026-01', start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 1, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-01', syms: h1Roster.monthSymbols['2026-01'] },
        { label: '2026-02', start: Date.UTC(2026, 1, 1), end: Date.UTC(2026, 2, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-02', syms: h1Roster.monthSymbols['2026-02'] },
        { label: '2026-03', start: Date.UTC(2026, 2, 1), end: Date.UTC(2026, 3, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-03', syms: h1Roster.monthSymbols['2026-03'] },
        { label: '2026-04', start: Date.UTC(2026, 3, 1), end: Date.UTC(2026, 4, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-04', syms: h1Roster.monthSymbols['2026-04'] },
        { label: '2026-05', start: Date.UTC(2026, 4, 1), end: Date.UTC(2026, 5, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-05', syms: h1Roster.monthSymbols['2026-05'] },
        { label: '2026-06', start: Date.UTC(2026, 5, 1), end: h1Roster.endTs,                 dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-06', syms: h1Roster.monthSymbols['2026-06'] }
      ]
    },
    {
      name: 'Q3_BULL', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d_oos/klines15m',
      fundDir: '/tmp/token_scanner_90d_oos/funding',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d_oos/chunks_1m/c${i + 1}`,
        syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d/klines15m',
      fundDir: '/tmp/token_scanner_90d/funding',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d/chunks_v2/c${i + 1}`,
        syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], armed: new Map(), closed: [], lossCooldown: new Map(), sigCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );

  console.log(`\n=== PURE DORMANT +8% SURGE IGNITION — FULL 365-DAY 2026 (H2 2025 SEALED) ===\n`);

  for (const seg of segments) {
    const staticCtx = new Map();
    for (const sym of new Set(seg.chunks.flatMap((c) => c.syms))) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        const fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8'));
        const p15Idx = new Map();
        const volPref15 = new Float64Array(bars15.length + 1);
        const qVolPref15 = new Float64Array(bars15.length + 1);
        for (let i = 0; i < bars15.length; i++) {
          const b = bars15[i];
          p15Idx.set(b[0], i);
          volPref15[i + 1] = volPref15[i] + b[5];
          qVolPref15[i + 1] = qVolPref15[i] + b[6];
        }
        const fMap = new Map();
        for (const f of fundingArr || []) fMap.set(Math.floor(f.time / 60_000) * 60_000, f.rate);
        staticCtx.set(sym, { bars15, p15Idx, volPref15, qVolPref15, fMap });
      } catch { /* skip */ }
    }

    for (const ch of seg.chunks) {
      const syms = ch.syms.filter((s) => staticCtx.has(s));
      const perp1mMap = new Map();
      const rangeCache = new Map();

      for (const sym of syms) {
        try {
          const perp1m = seg.gzipped
            ? JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(ch.dir, `${sym}.json.gz`))).toString('utf8'))
            : JSON.parse(await fs.readFile(path.join(ch.dir, `${sym}.json`), 'utf8'));
          if (!Array.isArray(perp1m) || perp1m.length < 500) continue;
          const p1Idx = new Map();
          const volPref1m = new Float64Array(perp1m.length + 1);
          for (let i = 0; i < perp1m.length; i++) {
            p1Idx.set(perp1m[i][0], i);
            volPref1m[i + 1] = volPref1m[i] + perp1m[i][5];
          }
          perp1mMap.set(sym, { perp1m, p1Idx, volPref1m });
        } catch { continue; }
      }

      const activeSyms = [...perp1mMap.keys()];

      for (let ts = ch.start; ts <= ch.end; ts += 60_000) {
        const prev15 = Math.floor(ts / 900_000) * 900_000 - 900_000;

        // 1. Manage fills, retest watches & open trades
        for (const st of states) {
          const fr = st.friction;
          const m = st.m;
          const usedMargin = () => { let sum = 0; for (const t of st.open.values()) sum += t.margin; return sum; };

          // Check armed retest setups
          if (m.retest && st.armed.size > 0) {
            for (const [sym, a] of [...st.armed.entries()]) {
              if (ts - a.armedTs > 30 * 60_000) { st.armed.delete(sym); continue; }
              const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined || idx1 < 1) continue;
              const b1 = m1.perp1m[idx1], prev1 = m1.perp1m[idx1 - 1];
              if (b1[2] > a.peak) a.peak = b1[2];
              const pbPct = ((a.peak - b1[4]) / a.peak) * 100;
              if (pbPct >= 2.0 && pbPct <= 4.5 && b1[4] > b1[1] && b1[4] > prev1[2]) {
                st.pending.push({ sym });
                st.armed.delete(sym);
              }
            }
          }

          while (st.pending.length) {
            const p = st.pending.shift();
            if (st.open.has(p.sym) || (st.lossCooldown.get(p.sym) || 0) > ts || st.open.size >= W_CFG.maxPos) continue;
            const m1 = perp1mMap.get(p.sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined) continue;
            const b1 = m1.perp1m[idx1];
            const fillPrice = Number(applyAdverseFill(b1[1], fr.entrySlip, true).toPrecision(6));
            const sl = Number((fillPrice * (1 - m.slPct / 100)).toPrecision(6));
            const tp1 = Number((fillPrice * (1 + m.tp1Pct / 100)).toPrecision(6));
            const tp2 = Number((fillPrice * (1 + m.tp2Pct / 100)).toPrecision(6));

            const curEq = START_BALANCE + st.realizedUsd;
            let margin = Math.max(W_CFG.minMargin, Math.min(W_CFG.maxMargin, Number((curEq * W_CFG.compPct).toFixed(2))));
            const slDistFrac = m.slPct / 100;
            const riskMargin = (curEq * W_CFG.riskCapPct) / (W_CFG.leverage * slDistFrac);
            margin = Math.max(W_CFG.minMargin, Math.min(margin, Number(riskMargin.toFixed(2))));
            if (curEq - usedMargin() < margin) continue;

            st.open.set(p.sym, {
              sym: p.sym, entry: fillPrice, lastPrice: fillPrice, sl, tp1, tp2,
              liqPrice: Number(getLiqPrice(fillPrice, W_CFG.leverage).toPrecision(6)),
              tp1Done: false, fundingPnlPct: 0, mins: 0,
              margin, notional: Number((margin * W_CFG.leverage).toFixed(2))
            });
          }

          for (const [sym, tr] of [...st.open.entries()]) {
            const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined) continue;
            const b1 = m1.perp1m[idx1];
            tr.mins++; tr.lastPrice = b1[4];
            const fRate = staticCtx.get(sym)?.fMap.get(ts);
            if (fRate) tr.fundingPnlPct += -fRate * 100 * (tr.tp1Done ? (1 - W_CFG.tp1Scale) : 1.0);

            const liqHit = !tr.tp1Done && b1[3] <= tr.liqPrice;
            const slHit = b1[3] <= tr.sl;
            const tp1Hit = !tr.tp1Done && b1[2] >= tr.tp1;
            const tp2Hit = b1[2] >= tr.tp2;
            let exitPrice = null, exitReason = null;

            if (liqHit) { exitPrice = tr.liqPrice; exitReason = 'LIQUIDATED'; st.liqCount++; }
            else if (slHit) {
              const rawStop = Math.min(tr.sl, b1[1]);
              exitPrice = Number(applyAdverseFill(rawStop, fr.stopSlip, false).toPrecision(6));
              if (!tr.tp1Done && exitPrice <= tr.liqPrice) { exitPrice = tr.liqPrice; exitReason = 'LIQUIDATED'; st.liqCount++; }
              else exitReason = tr.tp1Done ? 'BE_STOP' : 'HARD_SL';
            } else if (tp2Hit) { exitPrice = tr.tp2; exitReason = 'TP2_HIT'; }
            else {
              if (tp1Hit) { tr.tp1Done = true; tr.sl = tr.entry; }
              if (tr.mins >= m.holdMin) {
                exitPrice = Number(applyAdverseFill(b1[4], fr.entrySlip, false).toPrecision(6));
                exitReason = 'TIME_EXIT';
              }
            }

            if (exitPrice !== null) {
              let net, usd;
              if (exitReason === 'LIQUIDATED') { usd = Number((-tr.margin).toFixed(2)); net = -100 / W_CFG.leverage; }
              else {
                const gross = tr.tp1Done
                  ? ((tr.tp1 - tr.entry) / tr.entry) * 100 * W_CFG.tp1Scale + ((exitPrice - tr.entry) / tr.entry) * 100 * (1 - W_CFG.tp1Scale)
                  : ((exitPrice - tr.entry) / tr.entry) * 100;
                net = Number((gross + tr.fundingPnlPct - fr.feeRt).toFixed(3));
                usd = Number(Math.max(-tr.margin, (net / 100) * tr.notional).toFixed(2));
              }
              st.realizedUsd = Number((st.realizedUsd + usd).toFixed(2));
              if (usd < 0) st.lossCooldown.set(sym, ts + W_CFG.lossCdMs);
              st.closed.push({ sym: tr.sym, netPct: net, usd, exitReason, seg: seg.name });
              st.open.delete(sym);
            }
          }
        }

        // 2. Signals — fast check: >= +8% in 2m, 5m, or 15m!
        for (const sym of activeSyms) {
          const m1 = perp1mMap.get(sym);
          const idx1 = m1.p1Idx.get(ts);
          if (idx1 === undefined || idx1 < 15) continue;
          const b1 = m1.perp1m[idx1];
          if (b1[4] <= b1[1]) continue;

          const o2  = m1.perp1m[idx1 - 1][1];
          const o5  = m1.perp1m[idx1 - 4][1];
          const o15 = m1.perp1m[idx1 - 14][1];
          const ret2  = o2  > 0 ? ((b1[4] - o2)  / o2)  * 100 : 0;
          const ret5  = o5  > 0 ? ((b1[4] - o5)  / o5)  * 100 : 0;
          const ret15 = o15 > 0 ? ((b1[4] - o15) / o15) * 100 : 0;
          if (ret2 < 8.0 && ret5 < 8.0 && ret15 < 8.0) continue;

          const sc = staticCtx.get(sym);
          const cKey = `${sym}_${prev15}`;
          let r3 = rangeCache.get(cKey);
          if (r3 === undefined) {
            const pIdx15 = sc.p15Idx.get(prev15);
            if (pIdx15 === undefined || pIdx15 < 288) {
              r3 = null;
            } else {
              const vol24hM = (sc.qVolPref15[pIdx15 + 1] - sc.qVolPref15[pIdx15 - 95]) / 1e6;
              if (vol24hM < 5) {
                r3 = null;
              } else {
                let hi3d = 0, lo3d = Infinity;
                for (let k = pIdx15 - 287; k <= pIdx15; k++) {
                  const bk = sc.bars15[k];
                  if (bk[2] > hi3d) hi3d = bk[2];
                  if (bk[3] < lo3d) lo3d = bk[3];
                }
                const range3dPct = lo3d > 0 ? ((hi3d - lo3d) / lo3d) * 100 : 999;
                const avgVol1m = (sc.volPref15[pIdx15 + 1] - sc.volPref15[pIdx15 - 287]) / (288 * 15);
                r3 = { range3dPct, avgVol1m };
              }
            }
            rangeCache.set(cKey, r3);
          }
          if (!r3 || r3.range3dPct > 25 || r3.avgVol1m <= 0) continue;

          const vol2X  = (m1.volPref1m[idx1 + 1] - m1.volPref1m[idx1 - 1])  / (r3.avgVol1m * 2);
          const vol5X  = (m1.volPref1m[idx1 + 1] - m1.volPref1m[idx1 - 4])  / (r3.avgVol1m * 5);
          const vol15X = (m1.volPref1m[idx1 + 1] - m1.volPref1m[idx1 - 14]) / (r3.avgVol1m * 15);

          for (const st of states) {
            const m = st.m;
            const ret = m.winM === 2 ? ret2 : (m.winM === 5 ? ret5 : ret15);
            const volX = m.winM === 2 ? vol2X : (m.winM === 5 ? vol5X : vol15X);
            if (ret < m.minRet || r3.range3dPct > m.maxR3d || volX < m.minVolX) continue;
            if ((st.sigCooldown.get(sym) || 0) > ts) continue;
            if (st.pending.some((x) => x.sym === sym) || st.armed.has(sym)) continue;
            if (m.retest) {
              st.armed.set(sym, { armedTs: ts, peak: b1[2] });
            } else {
              st.pending.push({ sym });
            }
            st.sigCooldown.set(sym, ts + COOLDOWN_MS);
          }
        }

        for (const st of states) {
          let uUsd = 0;
          for (const t of st.open.values()) {
            const raw = t.tp1Done ? ((t.tp1 - t.entry) / t.entry) * 100 * W_CFG.tp1Scale + ((t.lastPrice - t.entry) / t.entry) * 100 * (1 - W_CFG.tp1Scale) : ((t.lastPrice - t.entry) / t.entry) * 100;
            uUsd += Math.max(-t.margin, ((raw + t.fundingPnlPct) / 100) * t.notional);
          }
          const eq = START_BALANCE + st.realizedUsd + uUsd;
          if (eq > st.peakEquity) st.peakEquity = eq;
          const dd = st.peakEquity > 0 ? ((st.peakEquity - eq) / st.peakEquity) * 100 : 0;
          if (dd > st.maxDd) st.maxDd = dd;
        }
      }
    }
    console.log(`  [Done segment ${seg.name}] elapsed ${((Date.now() - t0) / 60_000).toFixed(1)} min`);
  }

  console.log(`\n=== DORMANT +8% SURGE LEADERBOARD ($1,000 Start | Full 365-Day 2026) ===`);
  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    const segStr = Object.entries(r.bySeg).map(([k, v]) => `${k} ${v.n}t (${v.w}W, ${v.usd >= 0 ? '+' : ''}$${v.usd.toFixed(0)})`).join(' | ');
    const topStr = r.topCoin ? ` | Top: ${r.topCoin[0]} (${r.topCoin[1] >= 0 ? '+' : ''}$${r.topCoin[1].toFixed(0)})` : '';
    console.log(`  ${m.label}`);
    console.log(`    REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(1)}% | AvgW $${r.avgW.toFixed(1)} / AvgL $${r.avgL.toFixed(1)} | Liqs ${r.liqs}`);
    console.log(`    STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(1)}% | Liqs ${s.liqs}`);
    console.log(`    Segs  : ${segStr || '0 trades'}${topStr}`);
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
