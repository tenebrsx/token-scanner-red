/**
 * PHASE 16 — FORENSICS (`LUNA`, `ETH`, `longFund`, `SL+60%`) & PRINCIPLED STRUCTURAL UPGRADES
 *
 * Tests EVERY weakness exposed in Phase 15 and evaluates clean, zero-hack structural upgrades
 * on `7Y (2020-03..2026-12)`, `6Y modern (2021-01..2026-12)`, `EX-ETH`, `EX-TOP5-MAJORS`,
 * `lagD=1d/2d`, and `50bp/way` costs (`M_total = 2,060`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const M7_1D = `${BASE}/mega_7y/1d`;
const M7_FUND = `${BASE}/mega_7y/funding`;
const OLD_CRYPTO = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS5 = new Set(['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT']);
const DAY_MS = 86_400_000, M_TOTAL = 2060;

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };
const srOf = (arr) => { const s = std(arr); return arr.length >= 20 && s > 0 ? (mean(arr)/s)*Math.sqrt(365) : 0; };

function stats(arr, ds) {
  let eq = 10_000, pk = 10_000, dd = 0; const h1 = [], h2 = [], byYr = new Map(), m6 = [];
  for (let i = 0; i < arr.length; i++) {
    const r = Number.isFinite(arr[i]) ? arr[i] : 0;
    eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
    const y = ds[i].slice(0, 4); if (y <= '2023') h1.push(r); else h2.push(r);
    if (y >= '2021') m6.push(r);
    byYr.set(y, (byYr.get(y) || 1) * (1 + r));
  }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const yrs = [...byYr.entries()].sort().map(([y, v]) => `${y.slice(2)}:${((v - 1) * 100 >= 0 ? '+' : '') + ((v - 1) * 100).toFixed(0)}`).join(' ');
  return { eq, cagr, dd, sr: d.srAnn, h1: srOf(h1), h2: srOf(h2), sr6y: srOf(m6), dsr: d.dsr * 100, yrs };
}

async function main() {
  const days = []; for (let ms = Date.UTC(2020, 0, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2020-03-01'), dsOut = days.slice(s0);

  const cryptoAllow = new Set((await fs.readdir(OLD_CRYPTO)).filter(x => x.endsWith('.json')).map(x => x.replace('.json', '')));
  let btc = null; const alts = [];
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
      if (i < firstP) firstP = i; if (i > lastP) lastP = i;
    }
    try { for (const [ts, fr] of JSON.parse(await fs.readFile(path.join(M7_FUND, `${s}.json`), 'utf8'))) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; } } catch {}
    const obj = { sym: s, ph, pl, pc, pqv, cvd, clv, fund, firstP, lastP };
    if (s === 'BTCUSDT') btc = obj; else alts.push(obj);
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
  const zFund = buildRobz('fund');
  const rvCache = alts.map(() => new Float32Array(D).fill(-1));
  const semiCache = alts.map(() => new Float32Array(D).fill(-1));
  const rv20 = (k, i, floor = 0.015) => {
    let base = rvCache[k][i];
    if (base < 0) {
      const pc = alts[k].pc, rs = [];
      for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.log(pc[u] / pc[u - 1]));
      base = (rvCache[k][i] = rs.length >= 10 ? std(rs) : 0.05);
    }
    return Math.max(floor, base);
  };
  const semi20 = (k, i, floor = 0.015) => {
    let base = semiCache[k][i];
    if (base < 0) {
      const pc = alts[k].pc, rs = [];
      for (let u = Math.max(1, i - 19); u <= i; u++) if (pc[u - 1] > 0 && pc[u] > 0) rs.push(Math.min(0, Math.log(pc[u] / pc[u - 1])));
      base = (semiCache[k][i] = rs.length >= 10 ? Math.sqrt(mean(rs.map(x => x * x))) * Math.sqrt(2) : 0.05);
    }
    return Math.max(floor, base);
  };
  const btcRv20 = (i) => {
    const rs = []; for (let u = Math.max(1, i - 19); u <= i; u++) if (btc.pc[u - 1] > 0 && btc.pc[u] > 0) rs.push(Math.log(btc.pc[u] / btc.pc[u - 1]));
    return rs.length >= 10 ? Math.max(0.01, std(rs)) : 0.03;
  };
  const evalTri = (tri, k, i) => (Number.isFinite(tri[0][k][i]) && Number.isFinite(tri[1][k][i]) && Number.isFinite(tri[2][k][i]))
    ? (0.25 * tri[0][k][i] + 0.50 * tri[1][k][i] + 0.25 * tri[2][k][i]) : null;

  function runP1({
    wClv = 0.15, wNegFund = 0, qFrac = 0.15, holdD = 7, topN = 75, lagD = 0, feeBps = 7,
    excludeSyms = null, rvFloor = 0.015, volPow = 1.0, advPow = 0.25, useSemiVol = false,
    slMode = 'wick', slMult = 1.60, longSlMult = null, longCrashBlock = null,
    minDeltaW = 0, maxCoinSideFrac = null, traceLuna = false, trackFundByCoin = false,
    ddBrake = null
  } = {}) {
    const tranches = Array.from({ length: holdD }, () => []), rows = [];
    const sigFn = (k, i) => {
      if (i < 0) return null;
      const a = evalTri(zCvd, k, i); if (a == null) return null;
      let val = a;
      if (wClv > 0) { const b = evalTri(zClv, k, i); if (b != null) val = (1 - wClv) * val + wClv * b; }
      if (wNegFund > 0) { const f = evalTri(zFund, k, i); if (f != null) val -= wNegFund * f; }
      return val;
    };
    const coinLF = new Map(), coinSF = new Map();
    const lunaLog = [];
    let slHits = 0, lSlHits = 0;

    for (let i = Math.max(45, s0 - 15); i < D; i++) {
      const si = i - lagD; let raw = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = alts[leg.k], p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i], lo = s.pl[i];
        if (!(p0 > 0)) continue;
        let dp = 0, df = -leg.w * (s.fund[i] || 0);
        const uRet = p1 > 0 ? (leg.w > 0 ? (p1 / leg.entry - 1) : (1 - p1 / leg.entry)) : 0;
        if (leg.w < 0 && slMult) {
          let effMult = slMult;
          if (slMode === 'adapt') effMult = Math.max(slMult, 1 + 4.5 * rv20(leg.k, leg.openI) * Math.sqrt(holdD));
          const hit = (slMode === 'close') ? (p1 > 0 && p1 >= leg.entry * effMult) : (hi > 0 && hi >= leg.entry * effMult);
          if (hit) {
            const fill = slMode === 'close' ? p1 : Math.max(leg.entry * (effMult + 0.05), p0);
            dp = leg.w * (fill / p0 - 1); leg.closed = true; if (i >= s0) slHits++;
          } else if (p1 > 0 && i - leg.openI >= 1 && uRet < -0.01 && (sigFn(leg.k, si) ?? -1) > 0) {
            dp = leg.w * (p1 / p0 - 1); leg.closed = true;
          } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        } else if (leg.w > 0 && longSlMult && ((slMode === 'close') ? (p1 > 0 && p1 <= leg.entry * longSlMult) : (lo > 0 && lo <= leg.entry * longSlMult))) {
          const fill = slMode === 'close' ? p1 : Math.min(leg.entry * (longSlMult - 0.03), p0);
          dp = leg.w * (fill / p0 - 1); leg.closed = true; if (i >= s0) lSlHits++;
        } else if (p1 > 0 && i - leg.openI >= 1 && uRet < -0.01) {
          const rk = sigFn(leg.k, si);
          if (rk !== null && ((leg.w > 0 && rk < 0) || (leg.w < 0 && rk > 0))) { dp = leg.w * (p1 / p0 - 1); leg.closed = true; }
          else dp = leg.w * (p1 / p0 - 1);
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        raw += dp + df;
        if (trackFundByCoin && i >= s0) {
          if (leg.w > 0) coinLF.set(leg.sym, (coinLF.get(leg.sym) || 0) + df);
          else coinSF.set(leg.sym, (coinSF.get(leg.sym) || 0) + df);
        }
        if (traceLuna && leg.sym === 'LUNAUSDT' && days[i] >= '2022-05-01' && days[i] <= '2022-05-16') {
          lunaLog.push(`${days[i]} w=${(leg.w * 100).toFixed(2)}% p0=${p0.toFixed(3)} p1=${p1.toFixed(3)} dp=${(dp * 100).toFixed(2)}% df=${(df * 100).toFixed(2)}%`);
        }
      }

      const slot = i % holdD, prevSlot = tranches[slot], pool = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k]; if (excludeSyms?.has(s.sym)) continue;
        if (si < 14 || si - s.firstP < 14 || !(s.pc[si] > 0) || s.pqv[si] < 3_000_000) continue;
        const p = sigFn(k, si); if (p === null) continue;
        let q7 = 0; for (let u = si - 6; u <= si; u++) if (u >= 0) q7 += s.pqv[u] || 0;
        const r3d = (si >= 3 && s.pc[si - 3] > 0) ? (s.pc[si] / s.pc[si - 3] - 1) : 0;
        pool.push({ k, s, q7: q7 / 7, v: p, r3d });
      }
      pool.sort((a, b) => b.q7 - a.q7); const top = pool.slice(0, topN);
      const gS = Math.min(1, 0.04 / btcRv20(si));
      if (top.length >= 20) {
        top.sort((a, b) => a.v - b.v); const kPick = Math.max(2, Math.floor(top.length * qFrac));
        const isPk = (x) => { let pk = x.s.pc[si]; for (let u = Math.max(0, si - 20); u <= si; u++) if (x.s.ph[u] > pk) pk = x.s.ph[u]; return pk > 0 && x.s.pc[si] >= pk * 0.95; };
        const isKnife = (x) => longCrashBlock !== null && x.r3d <= longCrashBlock;
        let sh, lo;
        if (prevSlot.length) {
          const bufK = Math.max(kPick + 1, Math.floor(top.length * 0.25));
          const pS = new Set(prevSlot.filter(l => !l.closed && l.w < 0).map(l => l.sym));
          const pL = new Set(prevSlot.filter(l => !l.closed && l.w > 0).map(l => l.sym));
          const kS = top.filter((x, idx) => pS.has(x.s.sym) && idx < bufK && !isPk(x));
          const kL = [...top].reverse().filter((x, idx) => pL.has(x.s.sym) && idx < bufK && !isKnife(x));
          const sSet = new Set(kS.map(x => x.s.sym)), lSet = new Set(kL.map(x => x.s.sym));
          sh = [...kS]; for (const x of top) { if (sh.length >= kPick) break; if (!sSet.has(x.s.sym) && !isPk(x)) { sh.push(x); sSet.add(x.s.sym); } }
          lo = [...kL]; for (const x of [...top].reverse()) { if (lo.length >= kPick) break; if (!lSet.has(x.s.sym) && !sSet.has(x.s.sym) && !isKnife(x)) { lo.push(x); lSet.add(x.s.sym); } }
          sh = sh.slice(0, kPick); lo = lo.slice(0, kPick);
        } else { sh = top.filter(x => !isPk(x)).slice(0, kPick); lo = [...top].reverse().filter(x => !isKnife(x)).slice(0, kPick); }
        const rw = (list) => list.map(x => {
          const v = useSemiVol ? semi20(x.k, si, rvFloor) : rv20(x.k, si, rvFloor);
          return Math.pow(Math.max(0.1, Math.abs(x.v)), 0.5) * Math.pow(1 / v, volPow) * Math.pow(Math.max(1, x.q7 / 1e6), advPow);
        });
        const norm = (arr) => {
          const tot = arr.reduce((a, b) => a + b, 0); if (!(tot > 0)) return arr.map(() => 0);
          let ws = arr.map(v => v / tot);
          if (maxCoinSideFrac) {
            for (let it = 0; it < 5; it++) {
              let exc = 0, free = 0;
              ws = ws.map(w => { if (w > maxCoinSideFrac) { exc += w - maxCoinSideFrac; return maxCoinSideFrac; } free += w; return w; });
              if (exc <= 1e-6 || free <= 0) break;
              ws = ws.map(w => w < maxCoinSideFrac ? w + exc * (w / free) : w);
            }
          }
          return ws;
        };
        const lW = norm(rw(lo)), sW = norm(rw(sh)), sl = (1 / holdD) * gS, legs = [];
        lo.forEach((x, idx) => { const w = 0.5 * sl * lW[idx]; if (w > 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        sh.forEach((x, idx) => { const w = -0.5 * sl * sW[idx]; if (w < 0) legs.push({ k: x.k, sym: x.s.sym, w, entry: x.s.pc[i], openI: i, closed: false }); });
        tranches[slot] = legs;
      } else tranches[slot] = [];
      const curW = new Map(); for (const tr of tranches) for (const l of tr) if (!l.closed) curW.set(l.sym, (curW.get(l.sym) || 0) + l.w);
      if (i >= s0) rows.push({ raw, curW });
    }
    const out = [], prevW = new Map();
    for (const row of rows) {
      let to = 0;
      const effW = new Map();
      for (const k of new Set([...prevW.keys(), ...row.curW.keys()])) {
        const pw = prevW.get(k) || 0, nw = row.curW.get(k) || 0;
        const dw = Math.abs(nw - pw);
        if (minDeltaW > 0 && dw < minDeltaW && nw !== 0 && pw !== 0) effW.set(k, pw);
        else { to += dw; if (nw !== 0) effW.set(k, nw); }
      }
      prevW.clear(); for (const [k, v] of effW) prevW.set(k, v);
      out.push(row.raw - to * (feeBps / 10_000));
    }
    return {
      rets: out, slHits, lSlHits, lunaLog,
      topLF: [...coinLF.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
      botLF: [...coinLF.entries()].sort((a, b) => a[1] - b[1]).slice(0, 5),
      topSF: [...coinSF.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
    };
  }

  function buildC({ brThr = 0.15, hold = 2, nPick = 50, selector = 'DROP', rtBpsOneWay = 7 } = {}) {
    const rArr = new Float64Array(dsOut.length), actArr = new Uint8Array(dsOut.length);
    let epRem = 0, epSyms = [];
    for (let rel = 0; rel < dsOut.length; rel++) {
      const i = s0 + rel;
      if (epRem > 0) {
        let er = 0;
        for (const s of epSyms) {
          const p0 = s.pc[i - 1], p1 = s.pc[i];
          if (Number.isFinite(p0) && p0 > 0 && Number.isFinite(p1) && p1 > 0) er += (1 / epSyms.length) * Math.max(-0.99, Math.min(3, (p1 / p0 - 1) - (s.fund[i] || 0)));
          else if (i > s.lastP) er += (1 / epSyms.length) * (-0.5);
        }
        rArr[rel] = 0.5 * er; actArr[rel] = 1; epRem--;
        if (epRem === 0) rArr[rel] -= 0.5 * (rtBpsOneWay / 10_000);
      } else {
        let act = 0, flush = 0; const cand = [];
        for (const s of alts) if (s.pqv[i - 1] >= 1_000_000 && s.pc[i - 1] > 0 && s.pc[i - 2] > 0) {
          act++; const r24 = s.pc[i - 1] / s.pc[i - 2] - 1;
          if (r24 <= -0.15) { flush++; cand.push({ s, r24, qv: s.pqv[i - 1] }); }
        }
        if (act >= 15 && flush / act >= brThr) {
          if (selector === 'LIQ') cand.sort((a, b) => b.qv - a.qv); else cand.sort((a, b) => a.r24 - b.r24);
          epSyms = cand.slice(0, Math.min(nPick, cand.length)).map(x => x.s);
          epRem = hold; rArr[rel] = -0.5 * (rtBpsOneWay / 10_000); actArr[rel] = 1;
        }
      }
    }
    return { rArr, actArr };
  }
  const ms = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'].map(s => s === 'BTCUSDT' ? btc : bySym.get(s)).filter(Boolean);
  const t1R = new Float64Array(dsOut.length), t1W = new Float64Array(dsOut.length); let pT = 0;
  for (let rel = 0; rel < dsOut.length; rel++) {
    const i = s0 + rel; let r = 0, tot = 0;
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
  const c1Live = buildC({ brThr: 0.15, hold: 2, nPick: 50, selector: 'DROP', rtBpsOneWay: 7 });
  const c3Live = buildC({ brThr: 0.15, hold: 4, nPick: 20, selector: 'LIQ', rtBpsOneWay: 7 });

  const buildU1 = (p1R, cObj, cCap = 0.20, tCap = 0.20, ddBrake = null) => {
    const out = []; let prevP = 1, prevC = 0, prevT = 0, prevTE = 0, eq = 1, pk = 1;
    for (let rel = 0; rel < dsOut.length; rel++) {
      const dd = pk > 0 ? (pk - eq) / pk : 0;
      const scale = ddBrake && dd >= ddBrake.thr ? ddBrake.scale : 1;
      const cSc = prevC > 0 ? prevC / 0.5 : 0, tSc = prevT > 0 && prevTE > 0 ? Math.min(1, prevT / prevTE) : 0;
      const pr = scale * (cSc * cObj.rArr[rel] + tSc * t1R[rel] + prevP * p1R[rel]);
      const nC = cObj.actArr[rel] ? cCap : 0, nT = Math.min(tCap, t1W[rel]), nP = Math.max(0, 1 - nC - nT);
      const ret = pr - scale * (Math.abs(nP - prevP) * 0.0007 + (nC !== prevC ? cCap * 0.0007 : 0));
      eq *= Math.max(0.001, 1 + ret); if (eq > pk) pk = eq;
      out.push(ret); prevP = nP; prevC = nC; prevT = nT; prevTE = t1W[rel];
    }
    return out;
  };
  const ens = (opts = {}) => {
    const a = runP1({ wClv: 0.15, qFrac: 0.15, holdD: 7, ...opts });
    const b = runP1({ wClv: 0.15, qFrac: 0.10, holdD: 3, ...opts });
    return { rets: a.rets.map((x, i) => 0.5 * x + 0.5 * b.rets[i]), sl: a.slHits + b.slHits, lSl: a.lSlHits + b.lSlHits, a, b };
  };
  const fmt = (lbl, arr) => {
    const s = stats(arr, dsOut);
    console.log(`  ${lbl.padEnd(36)} | $${s.eq.toFixed(0).padStart(9)} (${s.cagr.toFixed(1).padStart(5)}%) DD:${s.dd.toFixed(1).padStart(4)}% SR:${s.sr.toFixed(2).padStart(5)} (${s.h1.toFixed(2)}/${s.h2.toFixed(2)}) 6Y:${s.sr6y.toFixed(2)} DSR:${s.dsr.toFixed(1).padStart(5)}% | ${s.yrs}`);
    return s;
  };

  console.log('=== 1. FORENSICS: LUNA 2022-05, ETH DOMINANCE, AND `longFund` CARRY ===');
  const baseEns = ens({ traceLuna: true, trackFundByCoin: true });
  console.log('  LUNA 7T trace (first 10 rows):');
  for (const ln of baseEns.a.lunaLog.slice(0, 10)) console.log('   ', ln);
  console.log('  Top LONG-funding payers (7T):', baseEns.a.topLF.map(([c, v]) => `${c}:+${(v * 100).toFixed(1)}%`).join(', '));
  console.log('  Worst LONG-funding coins (7T):', baseEns.a.botLF.map(([c, v]) => `${c}:${(v * 100).toFixed(1)}%`).join(', '));
  console.log('  Top SHORT-funding payers (7T):', baseEns.a.topSF.map(([c, v]) => `${c}:+${(v * 100).toFixed(1)}%`).join(', '));

  console.log('\n=== 2. BROADNESS PROOF: `EX-ETH` & `EX-TOP5-MAJORS` (P1 ALONE) ===');
  fmt('BASE P1 ENS (all alts)', baseEns.rets);
  fmt('P1 ENS EX-ETH', ens({ excludeSyms: new Set(['ETHUSDT']) }).rets);
  fmt('P1 ENS EX-TOP5 (no BTC/ETH/BNB/SOL/XRP)', ens({ excludeSyms: MAJORS5 }).rets);
  fmt('P1 ENS advPow=0.00 (equal liquidity)', ens({ advPow: 0 }).rets);
  fmt('P1 ENS advPow=0.10', ens({ advPow: 0.10 }).rets);
  fmt('P1 ENS rvFloor=0.03 (cap ETH tilt)', ens({ rvFloor: 0.03 }).rets);
  fmt('P1 ENS rvFloor=0.04', ens({ rvFloor: 0.04 }).rets);
  fmt('P1 ENS volPow=0.5 (sqrt inv-vol)', ens({ volPow: 0.5 }).rets);
  fmt('P1 ENS volPow=0.0 (no inv-vol)', ens({ volPow: 0 }).rets);
  fmt('P1 ENS semiVol (downside vol)', ens({ useSemiVol: true }).rets);
  fmt('P1 ENS maxCoinSideFrac=0.25', ens({ maxCoinSideFrac: 0.25 }).rets);
  fmt('P1 ENS maxCoinSideFrac=0.15', ens({ maxCoinSideFrac: 0.15 }).rets);

  console.log('\n=== 3. SHORT SL & LONG COLLAPSE GUARD (FIXING `SL+60%` & `LUNA`!) ===');
  fmt('BASE wick SL+60% (SL:' + baseEns.sl + ')', baseEns.rets);
  for (const [lbl, o] of [
    ['wick SL+80%', { slMode: 'wick', slMult: 1.80 }],
    ['wick SL+100%', { slMode: 'wick', slMult: 2.00 }],
    ['wick SL+125%', { slMode: 'wick', slMult: 2.25 }],
    ['wick SL+150%', { slMode: 'wick', slMult: 2.50 }],
    ['close SL+60%', { slMode: 'close', slMult: 1.60 }],
    ['close SL+80%', { slMode: 'close', slMult: 1.80 }],
    ['close SL+100%', { slMode: 'close', slMult: 2.00 }],
    ['adapt vol-SL (min 60%)', { slMode: 'adapt', slMult: 1.60 }],
    ['adapt vol-SL (min 100%)', { slMode: 'adapt', slMult: 2.00 }],
    ['NO SL (naked short ref)', { slMult: null }],
    ['longCrashBlock r3d<=-35%', { longCrashBlock: -0.35 }],
    ['longCrashBlock r3d<=-45%', { longCrashBlock: -0.45 }],
    ['longSl -35% (wick)', { longSlMult: 0.65 }],
    ['longSl -50% (wick)', { longSlMult: 0.50 }],
    ['longSl -50% (close)', { slMode: 'close', slMult: 1.60, longSlMult: 0.50 }]
  ]) {
    const r = ens(o);
    fmt(`${lbl} (S:${r.sl} L:${r.lSl})`, r.rets);
  }

  console.log('\n=== 4. NEW STRUCTURAL UPGRADES (FUNDING TILT, MIN-DELTA, DD-BRAKE, C1+C3 SPLIT) ===');
  for (const wf of [0.05, 0.10, 0.15, 0.25]) fmt(`P1 ENS + negFund w=${wf.toFixed(2)}`, ens({ wNegFund: wf }).rets);
  fmt('P1 ENS minDeltaW=0.005 (fee 7bp)', ens({ minDeltaW: 0.005 }).rets);
  fmt('P1 ENS minDeltaW=0.010 (fee 7bp)', ens({ minDeltaW: 0.010 }).rets);
  fmt('P1 ENS BASE (fee 50bp)', ens({ feeBps: 50 }).rets);
  fmt('P1 ENS minDeltaW=0.005 (fee 50bp)', ens({ minDeltaW: 0.005, feeBps: 50 }).rets);

  const cBlend = { rArr: c1Live.rArr.map((x, i) => 0.5 * x + 0.5 * c3Live.rArr[i]), actArr: c1Live.actArr.map((x, i) => x || c3Live.actArr[i] ? 1 : 0) };
  console.log('\n=== 5. COMBINED `SUPER-X` CANDIDATES (ALL WITH ACTUAL LIVE `C1 DROP50 48h` + `T1-10`!) ===');
  fmt('LIVE SUPER-X (C1 20/20, SL+60w)', buildU1(baseEns.rets, c1Live));
  fmt('LIVE SUPER-G (C3 20/20, SL+60w)', buildU1(baseEns.rets, c3Live));
  fmt('SUPER-X + C1/C3 50/50 split', buildU1(baseEns.rets, cBlend));
  const up1 = ens({ slMode: 'wick', slMult: 2.00 });
  const up2 = ens({ slMode: 'close', slMult: 2.00 });
  const up3 = ens({ slMode: 'wick', slMult: 2.00, rvFloor: 0.03 });
  const up4 = ens({ slMode: 'wick', slMult: 2.00, wNegFund: 0.10 });
  const up5 = ens({ slMode: 'wick', slMult: 2.00, longCrashBlock: -0.35 });
  const up6 = ens({ slMode: 'wick', slMult: 2.00, volPow: 0.5, advPow: 0.10 });
  fmt('CAND1: SUPER-X SL+100w', buildU1(up1.rets, c1Live));
  fmt('CAND2: SUPER-X SL+100c', buildU1(up2.rets, c1Live));
  fmt('CAND3: SUPER-X SL+100w + rvFl3%', buildU1(up3.rets, c1Live));
  fmt('CAND4: SUPER-X SL+100w + nFund10', buildU1(up4.rets, c1Live));
  fmt('CAND5: SUPER-X SL+100w + noKnife35', buildU1(up5.rets, c1Live));
  fmt('CAND6: SUPER-X SL+100w+vp.5+adv.1', buildU1(up6.rets, c1Live));
  fmt('CAND1 + DD-Brake(15%->0.5x)', buildU1(up1.rets, c1Live, 0.20, 0.20, { thr: 0.15, scale: 0.5 }));
  fmt('CAND1 + DD-Brake(12%->0.6x)', buildU1(up1.rets, c1Live, 0.20, 0.20, { thr: 0.12, scale: 0.6 }));

  console.log('\n=== 6. CHECK `EX-ETH` & `lagD=2d` & `50bp` ON TOP CANDIDATES ===');
  for (const [nm, o] of [
    ['BASE (SL+60w)', { slMode: 'wick', slMult: 1.60 }],
    ['SL+100w', { slMode: 'wick', slMult: 2.00 }],
    ['SL+100c', { slMode: 'close', slMult: 2.00 }],
    ['SL+100w+nFund10', { slMode: 'wick', slMult: 2.00, wNegFund: 0.10 }],
    ['SL+100w+noKnife35', { slMode: 'wick', slMult: 2.00, longCrashBlock: -0.35 }],
    ['SL+100w+vp.5+adv.1', { slMode: 'wick', slMult: 2.00, volPow: 0.5, advPow: 0.10 }]
  ]) {
    const exEth = stats(ens({ ...o, excludeSyms: new Set(['ETHUSDT']) }).rets, dsOut);
    const l2 = stats(ens({ ...o, lagD: 2 }).rets, dsOut);
    const f50 = stats(ens({ ...o, feeBps: 50 }).rets, dsOut);
    console.log(`  ${nm.padEnd(22)} | EX-ETH SR:${exEth.sr.toFixed(2)} (${exEth.h1.toFixed(2)}/${exEth.h2.toFixed(2)}) | lag2d SR:${l2.sr.toFixed(2)} | 50bp SR:${f50.sr.toFixed(2)}`);
  }
  console.log('=== PHASE 16 DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
