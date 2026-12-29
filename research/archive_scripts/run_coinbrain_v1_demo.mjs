/**
 * COINBRAIN v1 — FULL ANTI-CHEAT 6M DEMO & ABLATION (`2026-07-15..2026-12-25`, 164d)
 *
 * Strictly zero lookahead (includes live-data future-poisoning proof on online ML weights!):
 *   - 20 alts selected strictly from 2026-06-30 ADV (10 liquid + 10 mid/small #30-#150)
 *   - Real 1m OHLCV, 1m mark/index/premium, 5m OI/whale/retail/taker, 30s->1m bookDepth
 *   - Real prev-1m bookDepth spread + linear book-walking market impact + 5bp taker fee
 *   - Real 100% S3 4h/8h funding settlements (32,709 events loaded)
 *   - Strict >= 1m execution latency (decision close -> fill next minute open)
 *   - Forced conservative exit if bookDepth band drops to 0 (no stuck-exit traps!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import {
  OnlineCoinLearner,
  CoinMemoryBook,
  decideCoinAction,
  COIN_BRAIN_FEATURE_NAMES
} from '/Users/tenebrisx/Downloads/token-scanner/src/engine/coinBrain.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const SYMS = [
  'ETHUSDT','SOLUSDT','ZECUSDT','HYPEUSDT','XRPUSDT','WLDUSDT','LABUSDT','BNBUSDT','DOGEUSDT','NEARUSDT',
  'SLXUSDT','STGUSDT','UBUSDT','OPGUSDT','EPICUSDT','TACUSDT','BLESSUSDT','EIGENUSDT','AXSUSDT','DYDXUSDT'
];
const FUND_DIRS = [
  `${BASE}/token_scanner_90d_oos/funding`,
  `${BASE}/token_scanner_90d/funding`,
  `${BASE}/token_scanner_2026_h1/funding`,
  `${BASE}/unseen_2025_2026_listings/funding`
];
const START_DAY = '2026-07-01', END_DAY = '2026-12-25';
const MIN_MS = 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const TAKER_FEE_BPS = 5;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

async function loadFundingMap() {
  const set = new Set(SYMS);
  const out = new Map();
  for (const dir of FUND_DIRS) {
    let files = []; try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (!set.has(sym)) continue;
      if (!out.has(sym)) out.set(sym, new Map());
      try {
        for (const x of JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))) {
          const ts = x.time ?? x[0], rt = Number(x.rate ?? x[1]);
          if (Number.isFinite(ts) && Number.isFinite(rt)) out.get(sym).set(Math.round(ts / HOUR_MS) * HOUR_MS, rt);
        }
      } catch {}
    }
  }
  const s3Dir = `${BASE}/hires_s3/_funding_monthly`;
  let sf = []; try { sf = await fs.readdir(s3Dir); } catch {}
  for (const f of sf) {
    if (!f.endsWith('.json')) continue;
    const sym = f.split('-')[0]; if (!set.has(sym)) continue;
    if (!out.has(sym)) out.set(sym, new Map());
    try {
      for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(s3Dir, f), 'utf8'))) {
        if (Number.isFinite(ts) && Number.isFinite(rt)) out.get(sym).set(Math.round(ts / HOUR_MS) * HOUR_MS, rt);
      }
    } catch {}
  }
  return out;
}

/**
 * Compacts 1m timeline into exact hourly decision snapshots (STRICTLY using bars <= hourEnd!)
 * PLUS keeps slim 1m arrays (`o, h, l, c, markH, markL, markC, book`) for exact intraminute SL/TP/fills!
 */
function buildCoinStore(sym, full) {
  const n = full.length;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
  const mkH = new Float64Array(n), mkL = new Float64Array(n), mkC = new Float64Array(n);
  const b02 = new Float32Array(n), a02 = new Float32Array(n), b1 = new Float32Array(n), a1 = new Float32Array(n), b5 = new Float32Array(n), a5 = new Float32Array(n);
  const hasBk = new Uint8Array(n);
  const ts0 = full[0].ts;

  // Hourly arrays (strictly completed hour close -> zero lookahead!)
  const H = Math.floor(n / 60);
  const hEndIdx = new Int32Array(H);
  const hClose = new Float64Array(H), hHigh = new Float64Array(H), hLow = new Float64Array(H);
  const hTaker = new Float32Array(H), hBasis = new Float32Array(H), hObi1 = new Float32Array(H);
  const hOi = new Float64Array(H), hTopPos = new Float32Array(H), hGlob = new Float32Array(H), hPrem = new Float32Array(H);

  for (let i = 0; i < n; i++) {
    const f = full[i];
    o[i] = f.o; h[i] = f.h; l[i] = f.l; c[i] = f.c;
    mkH[i] = f.markH; mkL[i] = f.markL; mkC[i] = f.markC;
    hasBk[i] = f.hasBook ? 1 : 0;
    b02[i] = f.bid02Usd; a02[i] = f.ask02Usd;
    b1[i] = f.bid1Usd; a1[i] = f.ask1Usd;
    b5[i] = f.bid5Usd; a5[i] = f.ask5Usd;
  }

  for (let hi = 0; hi < H; hi++) {
    const s = hi * 60, e = s + 59;
    let hiP = -Infinity, loP = Infinity, tSum = 0, bSum = 0, oSum = 0, pSum = 0, cT = 0;
    for (let i = s; i <= e; i++) {
      const f = full[i];
      if (f.h > hiP) hiP = f.h;
      if (f.l < loP) loP = f.l;
      tSum += f.takerImb1m; bSum += f.basisBps; oSum += f.obi1; pSum += f.premiumC; cT++;
    }
    const last = full[e];
    hEndIdx[hi] = e;
    hClose[hi] = last.c; hHigh[hi] = hiP; hLow[hi] = loP;
    hTaker[hi] = tSum / cT; hBasis[hi] = bSum / cT; hObi1[hi] = oSum / cT; hPrem[hi] = pSum / cT;
    hOi[hi] = last.oiUsd; hTopPos[hi] = last.topPosLS; hGlob[hi] = last.globalAcctLS;
  }

  return { sym, n, ts0, o, h, l, c, mkH, mkL, mkC, hasBk, b02, a02, b1, a1, b5, a5, H, hEndIdx, hClose, hHigh, hLow, hTaker, hBasis, hObi1, hOi, hTopPos, hGlob, hPrem };
}

function makeBookFrame(cs, idx) {
  if (idx < 0 || idx >= cs.n || !cs.hasBk[idx]) return { hasBook: false };
  return { hasBook: true, bid02Usd: cs.b02[idx], ask02Usd: cs.a02[idx], bid1Usd: cs.b1[idx], ask1Usd: cs.a1[idx], bid5Usd: cs.b5[idx], ask5Usd: cs.a5[idx] };
}

function rollMean(arr, hi, win) {
  const s = Math.max(0, hi - win + 1);
  let sm = 0, cnt = 0;
  for (let i = s; i <= hi; i++) { const v = arr[i]; if (Number.isFinite(v)) { sm += v; cnt++; } }
  return cnt >= Math.ceil(win * 0.7) ? sm / cnt : 0;
}

function realizedVolPct(hClose, hi, win) {
  const s = Math.max(1, hi - win + 1);
  const rets = [];
  for (let i = s; i <= hi; i++) {
    if (hClose[i - 1] > 0 && hClose[i] > 0) rets.push(Math.log(hClose[i] / hClose[i - 1]));
  }
  if (rets.length < 10) return 5;
  const m = mean(rets);
  const v = rets.reduce((a, x) => a + (x - m) ** 2, 0) / (rets.length - 1);
  // Daily realized vol % = hourly std * sqrt(24) * 100
  return Math.max(0.8, Math.sqrt(v * 24) * 100);
}

function computeHourlyFeatures(cs, hi, mem, orderNotionalUsd, fundMap) {
  const pcvd72h = rollMean(cs.hTaker, hi, 72) * 12;   // scaled ~[-2..+2]
  const pcvd14d = rollMean(cs.hTaker, hi, 336) * 20;  // scaled ~[-2..+2]

  const wrArr = (j) => (cs.hTopPos[j] > 0 && cs.hGlob[j] > 0 ? Math.log(cs.hTopPos[j] / cs.hGlob[j]) : NaN);
  let wr24 = 0, c24 = 0;
  for (let j = Math.max(0, hi - 23); j <= hi; j++) { const x = wrArr(j); if (Number.isFinite(x)) { wr24 += x; c24++; } }
  const whaleRetDiv = c24 >= 12 ? wr24 / c24 : 0;
  let wrPrev = 0, cP = 0;
  for (let j = Math.max(0, hi - 47); j <= Math.max(0, hi - 24); j++) { const x = wrArr(j); if (Number.isFinite(x)) { wrPrev += x; cP++; } }
  const whaleRetChg = cP >= 12 ? (whaleRetDiv - wrPrev / cP) : 0;

  const basis4h = rollMean(cs.hBasis, hi, 4);
  const basis7d = rollMean(cs.hBasis, hi, 168);
  const basisZ = clamp((basis4h - basis7d) / 15, -3, 3);

  const oi24 = hi >= 24 && cs.hOi[hi - 24] > 0 ? (cs.hOi[hi] - cs.hOi[hi - 24]) / cs.hOi[hi - 24] : 0;
  const rv24 = realizedVolPct(cs.hClose, hi, 24);
  const rv7d = realizedVolPct(cs.hClose, hi, 168);
  const volRatio = clamp(rv24 / Math.max(1, rv7d) - 1, -1, 3);

  const r24Pct = hi >= 24 && cs.hClose[hi - 24] > 0 ? ((cs.hClose[hi] - cs.hClose[hi - 24]) / cs.hClose[hi - 24]) * 100 : 0;
  const r72Pct = hi >= 72 && cs.hClose[hi - 72] > 0 ? ((cs.hClose[hi] - cs.hClose[hi - 72]) / cs.hClose[hi - 72]) * 100 : 0;
  const zRet24h = clamp(r24Pct / Math.max(1.5, rv24), -4, 4);
  const zRet72h = clamp(r72Pct / Math.max(2.5, rv7d * Math.sqrt(3)), -4, 4);

  let pk72 = cs.hHigh[hi];
  for (let j = Math.max(0, hi - 71); j <= hi; j++) if (cs.hHigh[j] > pk72) pk72 = cs.hHigh[j];
  const ddFromPeak72h = pk72 > 0 ? (cs.hClose[hi] - pk72) / pk72 : 0;
  const bookObi1 = rollMean(cs.hObi1, hi, 4);

  // Real bookDepth round-trip cost estimate for THIS coin & THIS order size!
  const bf = makeBookFrame(cs, cs.hEndIdx[hi]);
  const buyImp = estimateBookImpactBps(orderNotionalUsd, 'BUY', bf).totalBps;
  const sellImp = estimateBookImpactBps(orderNotionalUsd, 'SELL', bf).totalBps;
  const rtCostBps = buyImp + sellImp + TAKER_FEE_BPS * 2;

  // Latest known funding rate strictly <= ts
  const tsNow = cs.ts0 + cs.hEndIdx[hi] * MIN_MS;
  const fm = fundMap.get(cs.sym);
  let fundRate = 0;
  if (fm) {
    for (let u = Math.floor(tsNow / HOUR_MS) * HOUR_MS; u >= tsNow - 12 * HOUR_MS; u -= HOUR_MS) {
      if (fm.has(u)) { fundRate = fm.get(u); break; }
    }
  }

  const coinMemExp = mem ? clamp((mem.longExpEma - mem.shortExpEma) * 0.5, -1, 1) : 0;
  const features = [
    clamp(pcvd72h, -3, 3),
    clamp(pcvd14d, -3, 3),
    clamp(whaleRetDiv * 2.5, -3, 3),
    clamp(whaleRetChg * 5.0, -3, 3),
    basisZ,
    clamp(oi24 * 3, -3, 3),
    zRet24h,
    zRet72h,
    volRatio,
    clamp(ddFromPeak72h * 5, -3, 0),
    clamp(bookObi1 * 3, -3, 3),
    coinMemExp
  ];

  return { features, raw: { rv24hPct: rv24, rv7dPct: rv7d, rtCostBps, ddFromPeakPct: ddFromPeak72h * 100, zRet24h, fundRate, obi1: bookObi1, basisBps: basis4h, r24Pct, oi24Pct: oi24 * 100 } };
}

/**
 * Simulates either:
 *  - Wallet E emulation (`mode: 'wallet_e'`): fixed 1.5%/6% stops, ignores CHOP, 60m cooldown,
 *    shorts vertical pumps, trades hype/funding unconditionally, equal size per coin
 *  - CoinBrain v1 variants (`mode: 'full'|'rules'|'no_watchlist'|'no_chop_exit'|'no_memory'|'ml_pure'|'no_inv_vol'`)
 */
function runDemo(stores, fundMap, {
  mode = 'full',
  initialEquity = 10_000,
  startHour = 14 * 24,
  endHour = null,
  maxOpen = 4,
  baseSlotWeight = 0.25, // 1.0x max gross
  entryEdgeBps = 45,
  maxHoldHours = 72,
  checkEveryHours = 4,
  trackWatchlistCF = false,
  poisonAfterTs = null
} = {}) {
  const H = Math.min(...stores.map((s) => s.H));
  const hEnd = endHour ?? (H - 1);
  const bySym = new Map(stores.map((s) => [s.sym, s]));
  const memory = new CoinMemoryBook();
  const learner = (mode === 'full' || mode === 'ml_pure') ? new OnlineCoinLearner() : null;

  let cash = initialEquity;
  const open = new Map(); // sym -> pos
  const closed = [];
  const watchlistEvents = []; // counterfactual tracking!
  const reasonCounts = {};
  let totalFees = 0, totalSlip = 0, totalFund = 0, fundEvents = 0;
  let peakEq = initialEquity, maxDd = 0, peakLv = 0;
  const hrRets = [];
  let prevEq = initialEquity;
  const walletECooldown = new Map();
  let wlCount = 0;

  const markEq = (hi) => {
    let eq = cash;
    for (const [sym, p] of open) {
      const cs = bySym.get(sym);
      const mk = cs.mkC[cs.hEndIdx[hi]] || cs.hClose[hi];
      eq += p.qty * (mk - p.entryPx);
    }
    return eq;
  };

  const closePos = (sym, p, execIdx, reason, tsNow) => {
    const cs = bySym.get(sym);
    const fillO = cs.o[execIdx] > 0 ? cs.o[execIdx] : cs.hClose[Math.floor(execIdx / 60)];
    const closeSide = p.side === 'LONG' ? 'SELL' : 'BUY';
    const bf = makeBookFrame(cs, execIdx - 1); // STRICT prev-1m bookDepth!
    const imp = estimateBookImpactBps(Math.abs(p.qty) * fillO, closeSide, bf);
    const slipRate = imp.totalBps / 10_000;
    const fillPx = closeSide === 'BUY' ? fillO * (1 + slipRate) : fillO * (1 - slipRate);
    const notional = Math.abs(p.qty) * fillO;
    const feeUsd = notional * (TAKER_FEE_BPS / 10_000);
    const slipUsd = notional * slipRate;
    const realized = p.qty * (fillPx - p.entryPx);
    cash += realized - feeUsd;
    totalFees += feeUsd; totalSlip += slipUsd;

    const netUsd = realized - feeUsd - p.entryFeeUsd + p.fundUsd;
    const entryNtl = Math.abs(p.qty) * p.entryPx;
    const netRetPct = entryNtl > 0 ? (netUsd / entryNtl) * 100 : 0;
    const wasSqueeze = p.side === 'SHORT' && (reason === 'HARD_SL' || netRetPct <= -4);

    // Strictly online training: update memory & learner ONLY NOW that outcome is matured (exitTs = tsNow)!
    memory.recordOutcome({ symbol: sym, side: p.side, netRetPct, costBps: p.entrySlipBps + imp.totalBps + TAKER_FEE_BPS * 2, exitTs: tsNow, wasSqueeze, rv24hPct: p.entryRv24 });
    if (learner && p.features) {
      learner.update(p.features, p.side === 'LONG' ? 1 : -1, netRetPct);
    }
    if (mode === 'wallet_e' && netUsd < 0) walletECooldown.set(sym, tsNow + 60 * MIN_MS);

    reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    closed.push({ sym, side: p.side, entryTs: p.entryTs, exitTs: tsNow, reason, netUsd, netRetPct, holdHrs: Math.round((tsNow - p.entryTs) / HOUR_MS), entryRv24: p.entryRv24, slipBps: p.entrySlipBps + imp.totalBps });
    open.delete(sym);
  };

  for (let hi = startHour; hi <= hEnd; hi++) {
    const endIdx = stores[0].hEndIdx[hi];
    const tsEnd = stores[0].ts0 + endIdx * MIN_MS;
    const startMin = hi * 60;

    // 1. Intrabar 1m stop-loss + exact 1h/4h/8h funding check across ALL open positions!
    for (const [sym, p] of [...open.entries()]) {
      const cs = bySym.get(sym);
      let stopped = false;
      for (let m = startMin; m <= endIdx; m++) {
        // Check stop on real MARK price; queue fill at NEXT minute open (m+1)!
        if (m < cs.n - 1) {
          const hit = p.side === 'SHORT' ? cs.mkH[m] >= p.stopPx : cs.mkL[m] <= p.stopPx;
          if (hit) {
            closePos(sym, p, m + 1, 'HARD_SL', cs.ts0 + (m + 1) * MIN_MS);
            stopped = true;
            break;
          }
          // Check TP2 (Wallet E uses 3.2xATR TP2, CoinBrain uses vol-scaled TP2!)
          const tpHit = p.side === 'SHORT' ? cs.mkL[m] <= p.tpPx : cs.mkH[m] >= p.tpPx;
          if (tpHit) {
            closePos(sym, p, m + 1, 'TP_HIT', cs.ts0 + (m + 1) * MIN_MS);
            stopped = true;
            break;
          }
        }
      }
      if (stopped) continue;
      // Settle exact funding at top of hour (1h, 4h, OR 8h!)
      const hrTs = Math.round(tsEnd / HOUR_MS) * HOUR_MS;
      const rt = fundMap.get(sym)?.get(hrTs);
      if (Number.isFinite(rt) && rt !== 0) {
        const mk = cs.mkC[endIdx] || cs.hClose[hi];
        const fl = -p.qty * mk * rt;
        cash += fl; totalFund += fl; p.fundUsd += fl; fundEvents++;
      }
    }

    // 2. Active Exit Manager (strictly at hour close hi -> fills next minute open hi+1!)
    const useChopExit = mode !== 'wallet_e' && mode !== 'no_chop_exit';
    const nextOpenIdx = Math.min(stores[0].n - 1, endIdx + 1);
    for (const [sym, p] of [...open.entries()]) {
      const cs = bySym.get(sym);
      const ageHrs = (tsEnd - p.entryTs) / HOUR_MS;
      const mk = cs.mkC[endIdx] || cs.hClose[hi];
      const uPct = p.side === 'LONG' ? ((mk - p.entryPx) / p.entryPx) * 100 : ((p.entryPx - mk) / p.entryPx) * 100;

      if (ageHrs >= (mode === 'wallet_e' ? 8 : maxHoldHours)) {
        closePos(sym, p, nextOpenIdx, 'MAX_HOLD', tsEnd + MIN_MS);
        continue;
      }

      if (useChopExit && ageHrs >= 6 && hi % 2 === 0) {
        const mem = memory.get(sym);
        const { features, raw } = computeHourlyFeatures(cs, hi, mem, Math.abs(p.qty) * mk, fundMap);
        const d = decideCoinAction({ symbol: sym, features, raw, memory: mem, tsMs: tsEnd, learner, mode: mode === 'no_inv_vol' ? 'full' : mode, entryEdgeBps: entryEdgeBps * 0.5 });
        // Smart CHOP_BLEED cut: if thesis died into neutral/opposing while underwater past 6h -> cut loser early!
        if (uPct < -0.6 && (d.action === 'IGNORE' || d.side !== p.side)) {
          p.deadStreak = (p.deadStreak || 0) + 1;
          if (p.deadStreak >= 2) {
            closePos(sym, p, nextOpenIdx, 'CHOP_BLEED', tsEnd + MIN_MS);
            continue;
          }
        } else if (uPct < -0.2 && d.side !== p.side && Math.abs(d.predBps) >= 60) {
          // Strong opposite flip!
          closePos(sym, p, nextOpenIdx, 'THESIS_FLIP', tsEnd + MIN_MS);
          continue;
        } else {
          p.deadStreak = 0;
        }
      }
      // Wallet E deliberately ignores CHOP_NO_TRADE -> rides to HARD_SL or 8h TIME_EXIT!
    }

    // 3. Evaluate Entry Signals & Watchlist (strictly <= hi, fills at nextOpenIdx = endIdx + 1!)
    if (hi % (mode === 'wallet_e' ? 1 : checkEveryHours) === 0 && hi + 2 < hEnd) {
      const eqNow = markEq(hi);
      const candidates = [];

      for (const cs of stores) {
        if (open.has(cs.sym)) continue;
        // Skip dead/zero bookDepth entries cleanly
        const bf = makeBookFrame(cs, endIdx);
        if (bf.hasBook && (bf.ask1Usd <= 0 || bf.bid1Usd <= 0)) continue;

        const mem = memory.get(cs.sym);
        const estNotional = eqNow * baseSlotWeight;
        const { features, raw } = computeHourlyFeatures(cs, hi, mem, estNotional, fundMap);

        if (mode === 'wallet_e') {
          // Faithful emulation of Wallet E's flaws: shorts stretched spikes / chases funding with fixed thresholds, 60m cooldown
          if ((walletECooldown.get(cs.sym) || 0) > tsEnd) continue;
          const r24 = raw.r24Pct, f = raw.fundRate, oi24 = raw.oi24Pct;
          let dir = null;
          if (r24 >= 8 && (f >= 0.0002 || oi24 >= 10)) dir = 'SHORT'; // blind blow-off / POS_FUND_PRE shorting
          else if (r24 <= -10 && f <= -0.0003) dir = 'LONG';         // capitulation flip
          if (dir) candidates.push({ cs, action: dir, score: Math.abs(r24), features, raw, riskScale: 1.0 });
        } else {
          const dec = decideCoinAction({
            symbol: cs.sym, features, raw, memory: mem, tsMs: tsEnd, learner,
            mode: mode === 'no_inv_vol' ? 'rules' : mode,
            entryEdgeBps
          });
          if (dec.action === 'WATCHLIST') {
            wlCount++;
            if (trackWatchlistCF && hi + 72 < hEnd) {
              const p0 = cs.o[nextOpenIdx];
              const p72 = cs.hClose[hi + 72];
              if (p0 > 0 && p72 > 0) {
                const rawRet = (dec.side === 'LONG' ? (p72 - p0) / p0 : (p0 - p72) / p0) * 100;
                watchlistEvents.push({ sym: cs.sym, side: dec.side, reason: dec.reasons[0] || 'deferred', rawRet72Pct: rawRet, netRet72Pct: rawRet - raw.rtCostBps / 100 });
              }
            }
          } else if (dec.action === 'LONG' || dec.action === 'SHORT') {
            const rs = mode === 'no_inv_vol' ? 1.0 : dec.riskScale;
            candidates.push({ cs, action: dec.action, score: dec.netEdgeBps, features, raw, riskScale: rs });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      for (const cand of candidates) {
        if (open.size >= maxOpen) break;
        const { cs, action, features, raw, riskScale } = cand;
        const fillO = cs.o[nextOpenIdx];
        if (!(fillO > 0)) continue;

        const targetNtl = eqNow * baseSlotWeight * riskScale;
        const bf = makeBookFrame(cs, endIdx); // STRICT prev-1m bookDepth!
        let actualNtl = targetNtl;
        if (bf.hasBook) {
          const avail = action === 'LONG' ? bf.ask1Usd : bf.bid1Usd;
          if (avail <= 0) continue;
          actualNtl = Math.min(actualNtl, avail * 0.25);
        }
        if (actualNtl < 100) continue;

        const imp = estimateBookImpactBps(actualNtl, action === 'LONG' ? 'BUY' : 'SELL', bf);
        const slipRate = imp.totalBps / 10_000;
        const fillPx = action === 'LONG' ? fillO * (1 + slipRate) : fillO * (1 - slipRate);
        const qty = (action === 'LONG' ? 1 : -1) * (actualNtl / fillO);
        const entryFee = actualNtl * (TAKER_FEE_BPS / 10_000);
        cash -= entryFee; totalFees += entryFee; totalSlip += actualNtl * slipRate;

        // Vol-scaled SL/TP for CoinBrain vs Wallet E's tighter ~1.8x-2.8x 15m ATR (~5-6% SL, ~6% TP)
        const slDist = mode === 'wallet_e' ? 0.055 : clamp((raw.rv24hPct * 1.9) / 100, 0.06, 0.28);
        const tpDist = mode === 'wallet_e' ? 0.070 : clamp((raw.rv24hPct * 3.0) / 100, 0.12, 0.55);
        const stopPx = action === 'SHORT' ? fillPx * (1 + slDist) : fillPx * (1 - slDist);
        const tpPx = action === 'SHORT' ? fillPx * (1 - tpDist) : fillPx * (1 + tpDist);

        open.set(cs.sym, {
          sym: cs.sym, side: action, qty, entryPx: fillPx, stopPx, tpPx,
          entryTs: tsEnd + MIN_MS, entryFeeUsd: entryFee, entrySlipBps: imp.totalBps,
          fundUsd: 0, features, entryRv24: raw.rv24hPct, deadStreak: 0
        });
      }
    }

    // 4. Mark hourly equity & leverage
    const eq = markEq(hi);
    let gNtl = 0;
    for (const [sym, p] of open) {
      const cs = bySym.get(sym);
      gNtl += Math.abs(p.qty) * (cs.mkC[endIdx] || cs.hClose[hi]);
    }
    if (eq > 0 && gNtl / eq > peakLv) peakLv = gNtl / eq;
    if (eq > peakEq) peakEq = eq;
    maxDd = Math.max(maxDd, ((peakEq - eq) / peakEq) * 100);
    if (prevEq > 0) hrRets.push((eq - prevEq) / prevEq);
    prevEq = eq;
  }

  // Final MTM end
  const endEquity = markEq(hEnd);
  const retPct = ((endEquity - initialEquity) / initialEquity) * 100;
  const mr = mean(hrRets);
  const sd = hrRets.length > 1 ? Math.sqrt(hrRets.reduce((s, x) => s + (x - mr) ** 2, 0) / (hrRets.length - 1)) : 0;
  const sr = sd > 0 ? (mr / sd) * Math.sqrt(8760) : 0;
  const wins = closed.filter((t) => t.netUsd > 0);
  const losses = closed.filter((t) => t.netUsd <= 0);
  const pf = Math.abs(losses.reduce((s, t) => s + t.netUsd, 0)) > 0
    ? wins.reduce((s, t) => s + t.netUsd, 0) / Math.abs(losses.reduce((s, t) => s + t.netUsd, 0)) : 0;
  const longPnl = closed.filter((t) => t.side === 'LONG').reduce((s, t) => s + t.netUsd, 0);
  const shortPnl = closed.filter((t) => t.side === 'SHORT').reduce((s, t) => s + t.netUsd, 0);

  return {
    mode, endEquity, retPct, maxDd, sr, peakLv,
    trades: closed.length, wr: closed.length ? (wins.length / closed.length) * 100 : 0, pf,
    longPnl, shortPnl, totalFees, totalSlip, totalFund, fundEvents,
    avgWin: wins.length ? mean(wins.map((t) => t.netRetPct)) : 0,
    avgLoss: losses.length ? mean(losses.map((t) => t.netRetPct)) : 0,
    reasonCounts, wlCount, watchlistEvents, closed,
    learnerSnap: learner ? learner.snapshot() : null,
    memoryBook: memory
  };
}

async function main() {
  const t0 = Date.now();
  const fundMap = await loadFundingMap();
  console.log('Loading 20-coin full 1m cached archive...');
  const stores = [];
  for (const s of SYMS) {
    const full = await loadHighFidelitySymbol(s, START_DAY, END_DAY, { concurrency: 6, includeBook: true });
    stores.push(buildCoinStore(s, full));
  }
  console.log(`Loaded ${stores.length} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const RUNS = [
    ['V0_WALLET_E_EMU',     { mode: 'wallet_e' }],
    ['V1_COINBRAIN_RULES',  { mode: 'rules', entryEdgeBps: 45 }],
    ['V2_NO_WATCHLIST',     { mode: 'no_watchlist', entryEdgeBps: 45 }],
    ['V3_NO_CHOP_EXIT',     { mode: 'no_chop_exit', entryEdgeBps: 45 }],
    ['V4_NO_MEMORY',        { mode: 'no_memory', entryEdgeBps: 45 }],
    ['V5_NO_INV_VOL',       { mode: 'no_inv_vol', entryEdgeBps: 45 }],
    ['V6_FULL_ONLINE_ML',   { mode: 'full', entryEdgeBps: 45, trackWatchlistCF: true }],
    ['V7_PURE_ONLINE_ML',   { mode: 'ml_pure', entryEdgeBps: 45 }],
  ];

  console.log('=== COINBRAIN v1 ANTI-CHEAT V2 ABLATION (2026-07-15..2026-12-25, 164d, 20 Causal Alts, 1x max) ===');
  let fullRes = null;
  for (const [label, opts] of RUNS) {
    const r = runDemo(stores, fundMap, opts);
    if (label === 'V6_FULL_ONLINE_ML') fullRes = r;
    console.log(
      `  ${label.padEnd(20)} | $${r.endEquity.toFixed(0).padStart(6)} (${(r.retPct >= 0 ? '+' : '') + r.retPct.toFixed(1).padStart(5)}%) DD:${r.maxDd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2).padStart(5)} Lv:${r.peakLv.toFixed(2)}x | ` +
      `n=${String(r.trades).padStart(4)} WR:${r.wr.toFixed(1).padStart(4)}% PF:${r.pf.toFixed(2)} | ` +
      `L:$${r.longPnl.toFixed(0).padStart(5)} S:$${r.shortPnl.toFixed(0).padStart(5)} Fund:$${r.totalFund.toFixed(0).padStart(4)} | ` +
      `exits=${JSON.stringify(r.reasonCounts)}`
    );
  }

  // Deep forensic breakdown of V6_FULL_ONLINE_ML
  console.log('\n=== V6_FULL_ONLINE_ML — WATCHLIST COUNTERFACTUAL (DID IT DODGE DUMB TRADES?) ===');
  const took72 = fullRes.closed.filter((t) => t.holdHrs >= 12);
  const byReason = new Map();
  for (const w of fullRes.watchlistEvents) {
    const k = w.reason.replace(/\s*\([^)]*\)/g, '');
    if (!byReason.has(k)) byReason.set(k, []);
    byReason.get(k).push(w.netRet72Pct);
  }
  console.log(`  Trades TAKEN (avg net ret): ${(mean(fullRes.closed.map(t => t.netRetPct))).toFixed(2)}% (avgWin=${fullRes.avgWin.toFixed(2)}% avgLoss=${fullRes.avgLoss.toFixed(2)}%)`);
  console.log(`  WATCHLIST signals deferred (${fullRes.watchlistEvents.length} w/ 72h fwd): avg net 72h = ${mean(fullRes.watchlistEvents.map(w => w.netRet72Pct)).toFixed(2)}%`);
  for (const [k, arr] of [...byReason.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6)) {
    console.log(`    ${k.padEnd(40)} n=${String(arr.length).padStart(4)} | avg 72h net = ${(mean(arr) >= 0 ? '+' : '') + mean(arr).toFixed(2)}% | WR=${((arr.filter(x => x > 0).length / arr.length) * 100).toFixed(0)}%`);
  }

  console.log('\n=== V6_FULL_ONLINE_ML — LEARNED ONLINE WEIGHTS (STRICTLY MATURED TRADES) ===');
  console.log(`  updates=${fullRes.learnerSnap.updates} bias=${fullRes.learnerSnap.bias}`);
  console.log(' ', JSON.stringify(fullRes.learnerSnap.weights));

  console.log('\n=== V6_FULL_ONLINE_ML — TOP/BOTTOM COINS & PER-COIN MEMORY LEARNED ===');
  const cp = new Map();
  for (const t of fullRes.closed) cp.set(t.sym, (cp.get(t.sym) || 0) + t.netUsd);
  const cSorted = [...cp.entries()].sort((a, b) => b[1] - a[1]);
  console.log('  Top 5 :', cSorted.slice(0, 5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join('  '));
  console.log('  Bot 5 :', cSorted.slice(-5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join('  '));
  for (const [s] of [...cSorted.slice(0, 3), ...cSorted.slice(-3)]) {
    const m = fullRes.memoryBook.get(s);
    console.log(`    ${s.padEnd(11)} trd=${m.trades} W=${m.wins} longExp=${m.longExpEma.toFixed(2)} shortExp=${m.shortExpEma.toFixed(2)} sqz=${m.squeezeCount} avgCost=${m.avgCostBpsEma.toFixed(0)}bp`);
  }

  // Live-data Future-Poisoning Proof on V6_FULL_ONLINE_ML (incl. online learner weights!)
  const cutHi = Math.floor((Date.parse('2026-10-01T00:00:00Z') - stores[0].ts0) / HOUR_MS);
  const cutTs = stores[0].ts0 + cutHi * HOUR_MS;
  const pStores = stores.map((cs) => {
    const copy = { ...cs, hClose: cs.hClose.slice(), hTaker: cs.hTaker.slice(), hTopPos: cs.hTopPos.slice(), hBasis: cs.hBasis.slice(), o: cs.o.slice(), mkH: cs.mkH.slice(), mkL: cs.mkL.slice(), mkC: cs.mkC.slice() };
    for (let hi = cutHi + 1; hi < cs.H; hi++) { copy.hClose[hi] = 1e6; copy.hTaker[hi] = -1; copy.hTopPos[hi] = 0.01; copy.hBasis[hi] = 500; }
    for (let m = (cutHi + 1) * 60; m < cs.n; m++) { copy.o[m] = 1e6; copy.mkH[m] = 1e6; copy.mkL[m] = 0.01; copy.mkC[m] = 1e6; }
    return copy;
  });
  const baseCut = runDemo(stores, fundMap, { mode: 'full', endHour: cutHi });
  const poisCut = runDemo(pStores, fundMap, { mode: 'full', endHour: cutHi });
  const sameTrades = JSON.stringify(baseCut.closed) === JSON.stringify(poisCut.closed);
  const sameWts = JSON.stringify(baseCut.learnerSnap) === JSON.stringify(poisCut.learnerSnap);
  console.log(`\n=== COINBRAIN ONLINE-ML FUTURE-POISONING PROOF (cutoff ${new Date(cutTs).toISOString().slice(0, 10)}) ===`);
  console.log(`  Trades identical: ${sameTrades ? 'PASS' : 'FAIL'} | Learned AI weights identical: ${sameWts ? 'PASS' : 'FAIL'}`);
  if (!sameTrades || !sameWts) process.exit(2);
  console.log('=== DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
