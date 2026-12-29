/**
 * PHASE 15 — ADVERSARIAL RED-TEAM: DESTROY `SUPER-X`, `SUPER-G`, `SUPER-D`, AND `P1`
 *
 * Ruthlessly attacks EVERY assumption behind the 7Y results (`2020-03-01 .. 2026-12-26`, `696` crypto perps):
 *   1. True live-parity `C1(DROP50, 48h)` & `C3(LIQ20, 96h)` vs `DROP6(48h)` under `7/50/100/200 bp` crash slippage!
 *   2. Signal lag decay curve `lagD = {0, 1, 2, 3, 5, 7, 14}` (exposes any timing mirage / S3 d-2 lag!)
 *   3. Delisting penalty `{0%, -50%, -90%}` on vanished longs & cost torture `{7, 20, 50, 100 bp}`
 *   4. Rebalance phase sensitivity (all `7` phases of `7T` & `3` phases of `3T`)
 *   5. Forensic decomposition: Long vs Short PnL, Funding carry (L vs S), `SL+60%` hits, `CHOP_EXIT` ablation
 *   6. Realized BTC beta, BTC<=-5% crisis return, Top-10-days/Top-5-coins removal, Leave-one-year-out
 *   7. Worst 8 drawdown episodes (dates, depth, duration, primary sleeve culprit)
 *   8. Exact live `P1_CLV_BLEND` + `P1_FAST_Q10_3T_CLV` check vs `betaHedge` / `peakDefer` / `buffer` ablations
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2020;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [], byYr = new Map();
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r);
    if (eq > pk) pk = eq;
    dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4);
    if (y <= '2023') h1.push(r); else h2.push(r);
    byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = [...byYr.entries()].sort().map(([y, v]) => `${y.slice(2)}:${((v - 1) * 100 >= 0 ? '+' : '') + ((v - 1) * 100).toFixed(0)}`).join(' ');
  return { eq, cagr, dd, calmar: dd > 0 ? cagr / dd : 0, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), dsr: d.dsr * 100, yrs };
}

function topDrawdowns(arr, ds, n = 8) {
  const eq = [1];
  for (const r of arr) eq.push(eq.at(-1) * Math.max(0.001, 1 + r));
  const dds = [];
  let pk = 1, pkI = 0, inDd = false, curMin = 0, trI = 0;
  for (let i = 1; i < eq.length; i++) {
    if (eq[i] >= pk) {
      if (inDd && curMin <= -0.05) dds.push({ start: ds[pkI], trough: ds[trI - 1], end: ds[i - 1], depth: curMin * 100, days: i - pkI });
      pk = eq[i]; pkI = i; inDd = false; curMin = 0;
    } else {
      const dd = eq[i] / pk - 1;
      if (!inDd || dd < curMin) { curMin = dd; trI = i; }
      inDd = true;
    }
  }
  if (inDd && curMin <= -0.05) dds.push({ start: ds[pkI], trough: ds[trI - 1], end: 'OPEN', depth: curMin * 100, days: eq.length - pkI });
  return dds.sort((a, b) => a.depth - b.depth).slice(0, n);
}

function betaTo(port, bench) {
  const mx = mean(bench), my = mean(port);
  let cov = 0, vx = 0;
  for (let i = 0; i < port.length; i++) { cov += (bench[i] - mx) * (port[i] - my); vx += (bench[i] - mx) ** 2; }
  return vx > 0 ? cov / vx : 0;
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json', '')));
  let btc = null, eth = null; const alts = [];
  for (const f of (await fs.readdir(M7_1D)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || !cryptoAllow.has(s)) continue;
    const arr = JSON.parse(await fs.readFile(path.join(M7_1D, f), 'utf8')); if (arr.length < 20) continue;
    const ph = new Float64Array(D), pl = new Float64Array(D), pc = new Float64Array(D).fill(NaN), pqv = new Float64Array(D);
    const cvd = new Float64Array(D).fill(NaN), clv = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let firstP = D, lastP = -1;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (r[2] > r[3]) clv[i] = (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]);
      if (i < firstP) firstP = i;
      if (i > lastP) lastP = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, firstP, lastP };
    if (s === 'BTCUSDT') btc = obj;
    else if (s === 'ETHUSDT') eth = obj;
    if (s !== 'BTCUSDT') alts.push(obj);
  }
  const bySym = new Map(alts.map(a => [a.sym, a]));

  const buildRobz = (field) => {
    const zMat = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const pv = []; for (let k = 0; k < alts.length; k++) if (alts[k].pqv[i] >= 3_000_000 && Number.isFinite(alts[k][field][i])) pv.push([alts[k][field][i], k]);
      if (pv.length >= 8) {
        const vals = pv.map(x => x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v => Math.abs(v - med))) * 1.4826);
        for (const [v, k] of pv) zMat[k][i] = Math.max(-4, Math.min(4, (v - med) / mad));
      }
    }
    const mk = (hl) => {
      const dec = Math.exp(-Math.LN2 / hl);
      return alts.map((_, k) => {
        const src = zMat[k], out = new Float32Array(D).fill(NaN); let n = 0, d = 0, c = 0;
        for (let i = 0; i < D; i++) { n *= dec; d *= dec; if (Number.isFinite(src[i])) { n += src[i]; d += 1; c++; } if (c >= Math.min(7, hl) && d > 0) out[i] = n / d; }
        return out;
      });
    };
    return [mk(3), mk(7), mk(21)];
  };
  const zCvd = buildRobz('cvd'), zClv = buildRobz('clv');
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i) => {
    if (rvCache[k][i] >= 0) return rvCache[k][i];
    const pc = alts[k].pc, rs = [];
    for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1]));
    return (rvCache[k][i] = rs.length >= 10 ? Math.max(0.015, std(rs)) : 0.05);
  };
  const btcRv20 = (i) => {
    const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1]));
    return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03;
  };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25 * tri[0][k][i] + 0.50 * tri[1][k][i] + 0.25 * tri[2][k][i]) : null;

  function runP1({
    wClv = 0.15, qFrac = 0.15, holdD = 7, topN = 75, lagD = 0, feeBps = 7,
    phaseOff = 0, chopExit = true, peakDefer = true, buffer = true, slMult = 1.60,
    delistLongLoss = 0, trackDetails = false, execShiftNextClose = false,
    shortFundingCap = null, btcVolCap = 0.04, maxCoinFrac = null
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => {
      if (i < 0) return null;
      const a = evalTri(zCvd, k, i); if (a == null) return null;
      if (!wClv) return a; const b = evalTri(zClv, k, i); return b == null ? a : (1 - wClv) * a + wClv * b;
    };
    let longPnl = 0, shortPnl = 0, longFund = 0, shortFund = 0, slHits = 0, chopHits = 0, delistHits = 0;
    const coinPnl = new Map(), slByYr = new Map(), slCoins = new Map();
    const turnList = [];

    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD - (execShiftNextClose ? 1 : 0);
      let raw = 0, dLong = 0, dShort = 0, dLF = 0, dSF = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = alts[leg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        let dp = 0, df = -leg.w * (s.fund[i] || 0);
        const delistedNow = (!Number.isFinite(p1) || !(p1 > 0)) && i > s.lastP;
        if (delistedNow) {
          delistHits++;
          if (leg.w > 0) dp = -leg.w * delistLongLoss;
          else dp = 0; // conservative: don't grant free windfall on delisted short
          leg.closed = true;
        } else {
          const uRet = p1 > 0 ? (leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry)) : 0;
          if (leg.w < 0 && slMult && hi > 0 && hi >= leg.entry * slMult) {
            dp = leg.w * (Math.max(leg.entry * (slMult + 0.05), p0) / p0 - 1);
            leg.closed = true;
            if (i >= s0) {
              slHits++;
              const yr = days[i].slice(0, 4); slByYr.set(yr, (slByYr.get(yr) || 0) + 1);
              slCoins.set(leg.sym, (slCoins.get(leg.sym) || 0) + 1);
            }
          } else if (chopExit && p1 > 0 && i - leg.openI >= 1 && uRet < -0.01) {
            const rk = sigFn(leg.k, si);
            if (rk !== null && ((leg.w > 0 && rk < 0) || (leg.w < 0 && rk > 0))) {
              dp = leg.w * (p1 / p0 - 1); leg.closed = true;
              if (i >= s0) chopHits++;
            } else dp = leg.w * (p1 / p0 - 1);
          } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        }
        raw += dp + df;
        if (i >= s0) {
          if (leg.w > 0) { dLong += dp; dLF += df; } else { dShort += dp; dSF += df; }
          if (trackDetails) coinPnl.set(leg.sym, (coinPnl.get(leg.sym) || 0) + dp + df);
        }
      }
      if (i >= s0) { longPnl += dLong; shortPnl += dShort; longFund += dLF; shortFund += dSF; }

      const slot = (i + phaseOff) % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (si < 14 || si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3_000_000) continue;
        const p = sigFn(k, si); if (p === null) continue;
        if (shortFundingCap !== null && p < 0 && s.fund[si] < shortFundingCap) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        pool.push({ k, s, q7: q7 / 7, v: p });
      }
      pool.sort((a, b) => b.q7 - a.q7); const top = pool.slice(0, topN);
      const gS = btcVolCap ? Math.min(1, btcVolCap / btcRv20(si)) : 1;
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kPick = Math.max(2, Math.floor(top.length * qFrac));
        const isPk = (x) => {
          if (!peakDefer) return false;
          let pk = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > pk) pk = x.s.ph[u];
          return pk > 0 && x.s.pc[si] >= pk * 0.95;
        };
        let sh, lo;
        if (buffer && prevSlot.length) {
          const bufK = Math.max(kPick + 1, Math.floor(top.length * 0.25));
          const pS = new Set(prevSlot.filter(l => !l.closed && l.w < 0).map(l => l.sym));
          const pL = new Set(prevSlot.filter(l => !l.closed && l.w > 0).map(l => l.sym));
          const kS = top.filter((x, idx) => pS.has(x.s.sym) && idx < bufK && !isPk(x));
          const kL = [...top].reverse().filter((x, idx) => pL.has(x.s.sym) && idx < bufK);
          const sSet = new Set(kS.map(x => x.s.sym)), lSet = new Set(kL.map(x => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kPick) break; if (!sSet.has(x.s.sym) && !isPk(x)) { sh.push(x); sSet.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kPick) break; if (!lSet.has(x.s.sym) && !sSet.has(x.s.sym)) { lo.push(x); lSet.add(x.s.sym); } }
          sh = sh.slice(0, kPick); lo = lo.slice(0, kPick);
        } else { sh = top.filter(x => !isPk(x)).slice(0, kPick); lo = top.slice(-kPick).reverse(); }
        const rw = (list) => list.map(x => Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * (1 / rv20(x.k, si)) * Math.pow(Math.max(1, x.q7 / 1e6), 0.25));
        const capNorm = (arr) => {
          let tot = arr.reduce((a, b) => a + b, 0); if (!(tot > 0)) return arr.map(() => 0);
          let ws = arr.map(v => v / tot);
          if (maxCoinFrac) {
            const cap = maxCoinFrac * 2; // side fraction
            for (let it = 0; it < 4; it++) {
              let exc = 0, free = 0;
              ws = ws.map(w => { if (w > cap) { exc += w - cap; return cap; } free += w; return w; });
              if (exc <= 1e-6 || free <= 0) break;
              ws = ws.map(w => w < cap ? w + exc * (w / free) : w);
            }
          }
          return ws;
        };
        const lW = capNorm(rw(lo)), sW = capNorm(rw(sh)), sl = (1 / holdD) * gS, legs = [];
        lo.forEach((x, idx) => { const w = 0.5 * sl * lW[idx]; if (w > 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        sh.forEach((x, idx) => { const w = -0.5 * sl * sW[idx]; if (w < 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        tranches[slot] = legs;
      } else tranches[slot] = [];
      const curW = new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym, (curW.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, curW, dLong, dShort, dLF, dSF });
    }
    const out = [], prevW = new Map();
    for (const row of rows) {
      let to = 0; for (const k of new Set([...prevW.keys(), ...row.curW.keys()])) to += Math.abs((row.curW.get(k) || 0) - (prevW.get(k) || 0));
      turnList.push(to);
      prevW.clear(); for (const [k, v] of row.curW) prevW.set(k, v);
      out.push(row.raw - to * (feeBps / 10_000));
    }
    const avgTo = mean(turnList);
    return {
      rets: out,
      meta: {
        longPnl, shortPnl, longFund, shortFund, slHits, chopHits, delistHits,
        avgDailyToPct: avgTo * 100, annTurnX: avgTo * 365,
        slByYr: Object.fromEntries([...slByYr.entries()].sort()),
        topSlCoins: [...slCoins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
        topCoins: [...coinPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
        worstCoins: [...coinPnl.entries()].sort((a, b) => a[1] - b[1]).slice(0, 8),
        coinPnl
      }
    };
  }

  function buildC({ brThr = 0.15, hold = 2, nPick = 50, selector = 'DROP', rtBpsOneWay = 7, minQv = 1_000_000 } = {}) {
    const rArr = new Float64Array(dsOut.length), actArr = new Uint8Array(dsOut.length);
    let epRem = 0, epSyms = [], eps = 0, wins = 0, epEq = 1; const epRets = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (epRem > 0) {
        let er = 0;
        for (const s of epSyms) {
          const p0 = s.pc[i - 1], p1 = s.pc[i];
          if (Number.isFinite(p0) && p0 > 0 && Number.isFinite(p1) && p1 > 0) {
            er += (1 / epSyms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0)));
          } else if (i > s.lastP) {
            er += (1 / epSyms.length) * (-0.5);
          }
        }
        rArr[rel] = 0.5 * er; actArr[rel] = 1; epEq *= (1 + 0.5 * er); epRem--;
        if (epRem === 0) { rArr[rel] -= 0.5 * (rtBpsOneWay / 10_000); epEq *= (1 - 0.5 * (rtBpsOneWay / 10_000)); if (epEq > 1) wins++; epRets.push((epEq - 1) * 100); }
      } else {
        let act = 0, flush = 0; const cand = [];
        for (const s of alts) if (s.pqv[i - 1] >= minQv && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) {
          act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1;
          if (r24 <= -0.15) { flush++; cand.push({ s, r24, qv: s.pqv[i - 1] }); }
        }
        if (act >= 15 && flush / act >= brThr) {
          if (selector === 'LIQ') cand.sort((a, b) => b.qv - a.qv);
          else cand.sort((a, b) => a.r24 - b.r24);
          epSyms = cand.slice(0, Math.min(nPick, cand.length)).map(x => x.s);
          epRem = hold; rArr[rel] = -0.5 * (rtBpsOneWay / 10_000); actArr[rel] = 1; eps++; epEq = 1 - 0.5 * (rtBpsOneWay / 10_000);
        }
      }
    }
    return { rArr, actArr, eps, wins, avgEpPct: mean(epRets), worstEpPct: epRets.length ? Math.min(...epRets) : 0 };
  }

  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length), btcR = [];
  let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
    btcR.push(btc.pc[i - 1] > 0 && btc.pc[i] > 0 ? btc.pc[i] / btc.pc[i - 1] - 1 : 0);
    for (const m of ms) {
      if (i < 55 || !(m.pc[i - 1] > 0) || !(m.pc[i] > 0)) continue;
      let sma = 0, ok = 0; for (let u = i - 50; u < i; u++) if (m.pc[u] > 0) { sma += m.pc[u]; ok++; } if (ok < 40) continue; sma /= ok;
      const rs = []; for (let u = i - 20; u < i; u++) if (m.pc[u - 1] > 0 && m.pc[u] > 0) rs.push(Math.log(m.pc[u] / m.pc[u - 1]));
      const rv = rs.length >= 10 ? Math.max(0.01, std(rs) * Math.sqrt(365)) : 0.6;
      const w = m.pc[i - 1] > sma ? Math.min(1 / ms.length, (0.25 / rv) / ms.length) : 0;
      tot += w; r += w * ((m.pc[i] / m.pc[i - 1] - 1) - (m.fund[i] || 0));
    }
    t1R[rel] = Number.isFinite(r) ? r - Math.abs(tot - pT) * 0.0005 : 0; t1W[rel] = tot; pT = tot;
  }
  const ethR = dsOut.map((_, rel) => { const i = s0 + rel; return eth.pc[i - 1] > 0 && eth.pc[i] > 0 ? eth.pc[i] / eth.pc[i - 1] - 1 : 0; });

  function buildU1(p1R, cObj, cCap = 0.20, tCap = 0.20, swBps = 7) {
    const out = [], cContrib = [], tContrib = [], pContrib = [];
    let prevP = 1, prevC = 0, prevT = 0, prevTE = 0;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const cSc = prevC > 0 ? prevC / 0.5 : 0, tSc = prevT > 0 && prevTE > 0 ? Math.min(1, prevT / prevTE) : 0;
      const cc = cSc * cObj.rArr[rel], tc = tSc * t1R[rel], pc = prevP * p1R[rel];
      const nC = cObj.actArr[rel] ? cCap : 0, nT = Math.min(tCap, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      const sw = Math.abs(nP - prevP) * (swBps / 10_000) + (nC !== prevC ? cCap * (swBps / 10_000) : 0);
      out.push(cc + tc + pc - sw);
      cContrib.push(cc); tContrib.push(tc); pContrib.push(pc);
      prevP = nP; prevC = nC; prevT = nT; prevTE = t1W[rel];
    }
    return { out, cContrib, tContrib, pContrib };
  }

  const fmtLine = (lbl, arr) => {
    const s = stats(arr, dsOut);
    console.log(`  ${lbl.padEnd(36)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2).padStart(5)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) DSR:${s.dsr.toFixed(1).padStart(5)}% | ${s.yrs}`);
    return s;
  };

  console.log('=== 1. LIVE-PARITY CASCADE REALISM (C1 DROP50 48h vs C3 LIQ20 96h vs DROP6 48h) + CRASH SLIPPAGE ===');
  const p7Base = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, trackDetails: true });
  const p3Base = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, trackDetails: true });
  const ensG = p7Base.rets.map((x, i) => 0.5 * x + 0.5 * p3Base.rets[i]);

  const cDrop6 = buildC({ brThr: 0.15, hold: 2, nPick: 6, selector: 'DROP', rtBpsOneWay: 7, minQv: 3_000_000 });
  const c1Live7 = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 7 });
  const c1Live50 = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 50 });
  const c1Live100 = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 100 });
  const c1Live200 = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 200 });
  const c3Live7 = buildC({ brThr: 0.15, hold: 4, nPick: 20, selector: 'LIQ', rtBpsOneWay: 7 });
  const c3Live100 = buildC({ brThr: 0.15, hold: 4, nPick: 20, selector: 'LIQ', rtBpsOneWay: 100 });
  const c3Drop20 = buildC({ brThr: 0.15, hold: 2, nPick: 20, selector: 'DROP', rtBpsOneWay: 50 });
  console.log(`  C stats: DROP6(48h) eps=${cDrop6.eps} W=${cDrop6.wins} avg=${cDrop6.avgEpPct.toFixed(2)}% worst=${cDrop6.worstEpPct.toFixed(1)}%`);
  console.log(`  C stats: C1-LIVE(DROP50 48h 7bp)  eps=${c1Live7.eps} W=${c1Live7.wins} avg=${c1Live7.avgEpPct.toFixed(2)}% worst=${c1Live7.worstEpPct.toFixed(1)}%`);
  console.log(`  C stats: C1-LIVE(DROP50 48h 100bp) eps=${c1Live100.eps} W=${c1Live100.wins} avg=${c1Live100.avgEpPct.toFixed(2)}% worst=${c1Live100.worstEpPct.toFixed(1)}%`);
  console.log(`  C stats: C1-LIVE(DROP50 48h 200bp) eps=${c1Live200.eps} W=${c1Live200.wins} avg=${c1Live200.avgEpPct.toFixed(2)}% worst=${c1Live200.worstEpPct.toFixed(1)}%`);
  console.log(`  C stats: C3-LIVE(LIQ20 96h 7bp)   eps=${c3Live7.eps} W=${c3Live7.wins} avg=${c3Live7.avgEpPct.toFixed(2)}% worst=${c3Live7.worstEpPct.toFixed(1)}%`);
  console.log(`  C stats: C3-LIVE(LIQ20 96h 100bp) eps=${c3Live100.eps} W=${c3Live100.wins} avg=${c3Live100.avgEpPct.toFixed(2)}% worst=${c3Live100.worstEpPct.toFixed(1)}%`);
  fmtLine('SUPER-X (phase13 DROP6 7bp)', buildU1(ensG, cDrop6).out);
  fmtLine('SUPER-X ACTUAL LIVE C1(DROP50 7bp)', buildU1(ensG, c1Live7).out);
  fmtLine('SUPER-X LIVE C1(DROP50 50bp)', buildU1(ensG, c1Live50).out);
  fmtLine('SUPER-X LIVE C1(DROP50 100bp)', buildU1(ensG, c1Live100).out);
  fmtLine('SUPER-X LIVE C1(DROP50 200bp)', buildU1(ensG, c1Live200).out);
  fmtLine('SUPER-G ACTUAL LIVE C3(LIQ20 7bp)', buildU1(ensG, c3Live7).out);
  fmtLine('SUPER-G LIVE C3(LIQ20 100bp)', buildU1(ensG, c3Live100).out);
  fmtLine('SUPER-X DROP20(48h 50bp)', buildU1(ensG, c3Drop20).out);
  fmtLine('NO-CASCADE (P1 ENS + T1-10 only)', buildU1(ensG, { rArr: new Float64Array(dsOut.length), actArr: new Uint8Array(dsOut.length) }, 0, 0.20).out);

  console.log('\n=== 2. SIGNAL LAG DECAY CURVE (`lagD = 0,1,2,3,5,7,14`) + DELISTING / COST TORTURE ===');
  for (const lagD of [0, 1, 2, 3, 5, 7, 14]) {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, lagD }).rets;
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, lagD }).rets;
    const e = a.map((x, i) => 0.5 * x + 0.5 * b[i]);
    fmtLine(`P1 ENS lagD=${lagD}d (standalone)`, e);
  }
  for (const feeBps of [7, 20, 50, 100]) {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, feeBps }).rets;
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, feeBps }).rets;
    const e = a.map((x, i) => 0.5 * x + 0.5 * b[i]);
    fmtLine(`SUPER-X(C1 live) fee=${feeBps}bp/way`, buildU1(e, buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: feeBps })).out);
  }
  for (const dl of [0, 0.5, 0.9]) {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, delistLongLoss: dl });
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, delistLongLoss: dl });
    const e = a.rets.map((x, i) => 0.5 * x + 0.5 * b.rets[i]);
    fmtLine(`P1 ENS delistLoss=${Math.round(dl * 100)}% (hits:${a.meta.delistHits + b.meta.delistHits})`, e);
  }
  const shA = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, execShiftNextClose: true }).rets;
  const shB = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, execShiftNextClose: true }).rets;
  fmtLine('P1 ENS T+1 day close exec', shA.map((x, i) => 0.5 * x + 0.5 * shB[i]));

  console.log('\n=== 3. REBALANCE PHASE SENSITIVITY (ALL 7 PHASES OF 7T & 3 PHASES OF 3T) ===');
  const p7Ph = [];
  for (let p = 0; p < 7; p++) { const r = stats(runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, phaseOff: p }).rets, dsOut); p7Ph.push(r.sr.toFixed(2)); }
  const p3Ph = [];
  for (let p = 0; p < 3; p++) { const r = stats(runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, phaseOff: p }).rets, dsOut); p3Ph.push(r.sr.toFixed(2)); }
  console.log(`  7T phases [0..6] SR: ${p7Ph.join(' | ')}`);
  console.log(`  3T phases [0..2] SR: ${p3Ph.join(' | ')}`);

  console.log('\n=== 4. FORENSIC ANATOMY (P1 CLV 7T & 3T) ===');
  for (const [nm, obj] of [['P1_CLV_7T', p7Base], ['P1_FAST_3T_CLV', p3Base]]) {
    const m = obj.meta;
    console.log(`  ${nm}: longPnl=${(m.longPnl*100).toFixed(1)}% shortPnl=${(m.shortPnl*100).toFixed(1)}% | longFund=${(m.longFund*100).toFixed(1)}% shortFund=${(m.shortFund*100).toFixed(1)}% | dailyTO=${m.avgDailyToPct.toFixed(1)}% (${m.annTurnX.toFixed(1)}x/yr)`);
    console.log(`    SL+60% hits=${m.slHits} byYr=${JSON.stringify(m.slByYr)} top=${m.topSlCoins.map(([c,n])=>`${c}:${n}`).join(', ')} | chopExits=${m.chopHits}`);
    console.log(`    TOP WINNERS: ${m.topCoins.map(([c,v])=>`${c}:${(v*100).toFixed(1)}%`).join(', ')}`);
    console.log(`    WORST COINS: ${m.worstCoins.map(([c,v])=>`${c}:${(v*100).toFixed(1)}%`).join(', ')}`);
  }

  console.log('\n=== 5. COMPONENT ABLATIONS (IS `CHOP_EXIT`, `PEAK_DEFER`, `BUFFER`, `SL+60%`, `BTC_VOL_CAP` ACTUALLY HELPING?) ===');
  const abl = (lbl, opts) => {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, ...opts }).rets;
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, ...opts }).rets;
    fmtLine(lbl, a.map((x, i) => 0.5 * x + 0.5 * b[i]));
  };
  abl('BASE P1 ENS (all ON)', {});
  abl('NO CHOP_EXIT', { chopExit: false });
  abl('NO PEAK_DEFER', { peakDefer: false });
  abl('NO BUFFER HYSTERESIS', { buffer: false });
  abl('NO SL+60% (naked short!)', { slMult: null });
  abl('TIGHTER SL+35%', { slMult: 1.35 });
  abl('LOOSER SL+100%', { slMult: 2.0 });
  abl('NO BTC_VOL_CAP', { btcVolCap: null });
  abl('MAX COIN CAP 10% (sleeve)', { maxCoinFrac: 0.10 });
  abl('MAX COIN CAP 6% (sleeve)', { maxCoinFrac: 0.06 });
  abl('SHORT FUND FLOOR -0.05%/d', { shortFundingCap: -0.0005 });

  console.log('\n=== 6. TAIL RISK, BETA, EX-TOP-10-DAYS & LEAVE-ONE-YEAR-OUT (ACTUAL LIVE SUPER-X C1 DROP50 7bp) ===');
  const liveX = buildU1(ensG, c1Live7);
  const xR = liveX.out;
  const btcBeta = betaTo(xR, btcR), ethBeta = betaTo(xR, ethR);
  const crashIdx = btcR.map((r, i) => r <= -0.05 ? i : -1).filter(i => i >= 0);
  const crashP1 = mean(crashIdx.map(i => ensG[i])) * 100;
  const crashX = mean(crashIdx.map(i => xR[i])) * 100;
  const pumpIdx = btcR.map((r, i) => r >= 0.05 ? i : -1).filter(i => i >= 0);
  const pumpX = mean(pumpIdx.map(i => xR[i])) * 100;
  console.log(`  Beta BTC=${btcBeta.toFixed(3)} | Beta ETH=${ethBeta.toFixed(3)} | BTC<=-5% (${crashIdx.length}d): P1 ${crashP1.toFixed(2)}%/d, SUPER-X ${crashX.toFixed(2)}%/d | BTC>=+5% (${pumpIdx.length}d): SUPER-X ${pumpX.toFixed(2)}%/d`);
  const sortedX = [...xR].sort((a, b) => b - a);
  const exTop10 = xR.filter(r => r < sortedX[9]);
  const exTop20 = xR.filter(r => r < sortedX[19]);
  console.log(`  EX-TOP-10-DAYS SR: ${srOf(exTop10).toFixed(2)} | EX-TOP-20-DAYS SR: ${srOf(exTop20).toFixed(2)} (top10 days avg +${(mean(sortedX.slice(0,10))*100).toFixed(1)}%)`);
  const sumC = liveX.cContrib.reduce((a, b) => a + b, 0) * 100;
  const sumT = liveX.tContrib.reduce((a, b) => a + b, 0) * 100;
  const sumP = liveX.pContrib.reduce((a, b) => a + b, 0) * 100;
  console.log(`  LOG-ADDITIVE ATTRIBUTION SUM (approx): P1 +${sumP.toFixed(1)}% | T1-10 +${sumT.toFixed(1)}% | C1(DROP50) +${sumC.toFixed(1)}%`);

  console.log('\n  WORST 8 DRAWDOWNS (SUPER-X LIVE C1):');
  for (const d of topDrawdowns(xR, dsOut, 8)) {
    const iA = dsOut.indexOf(d.start), iB = d.end === 'OPEN' ? dsOut.length : dsOut.indexOf(d.end) + 1;
    const pS = liveX.pContrib.slice(iA, iB).reduce((a, b) => a + b, 0) * 100;
    const cS = liveX.cContrib.slice(iA, iB).reduce((a, b) => a + b, 0) * 100;
    const tS = liveX.tContrib.slice(iA, iB).reduce((a, b) => a + b, 0) * 100;
    console.log(`    ${d.start} -> ${d.trough} (end ${d.end}, ${String(d.days).padStart(3)}d) | DD ${d.depth.toFixed(1).padStart(6)}% | P1:${pS.toFixed(1)}% C1:${cS.toFixed(1)}% T1:${tS.toFixed(1)}%`);
  }

  const allYrs = [...new Set(dsOut.map(d => d.slice(0, 4)))].sort();
  const loyo = allYrs.map(yr => `${yr}:${srOf(xR.filter((_, i) => dsOut[i].slice(0, 4) !== yr)).toFixed(2)}`);
  console.log(`  LEAVE-ONE-YEAR-OUT SR: ${loyo.join(' | ')}`);
  console.log('=== PHASE 15 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
