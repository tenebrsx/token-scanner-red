/**
 * PHASE 39 — 11 BRAND-NEW ORTHOGONAL `7Y` SLEEVES (`mega_7y`: `760` perps + exact `funding`!)
 *
 * Tests genuinely NEW factors (incl. `qv/trades` institutional ticket size NEVER tested before!),
 * exact pre-fee `eqB` (fixes Phase 38 `50bp` ratio bug!), `corr` vs `P1_V2G`, and exact
 * `80/20` portfolio blend lift! Also tests `defillama_stables`, `dvol_BTC`, and `fng` overlays.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeRv20Pct, computeBetaVsBtc } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/mega_7y/1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const FRONTIER = `${BASE}/frontier_data`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => {
  const n = Math.min(x.length, y.length); if (n < 20) return 0;
  const mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; cov += a * b; vx += a * a; vy += b * b; }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
};
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, firstDi = {};
  const daySet = new Set();

  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      const o = r[1], h = r[2], l = r[3], c = r[4], qv = r[5], tr = Math.max(1, r[6] || 1), tbq = r[7];
      dm[dk] = { o, h, l, c, qv, tr, tsz: qv / tr, cvd: qv > 0 ? (2 * tbq - qv) / qv : 0, clv: h > l ? (2 * c - h - l) / (h - l) : 0 };
      daySet.add(dk);
    }
    perp[s] = dm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = {};
      for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); }
      fund[s] = fm;
    } catch { fund[s] = {}; }
  }

  const days = [...daySet].sort();
  const syms = Object.keys(perp).filter((s) => s !== 'BTCUSDT');
  const dayIdx = new Map(days.map((d, i) => [d, i]));
  for (const s of syms) {
    const ks = Object.keys(perp[s]).sort();
    firstDi[s] = ks.length ? (dayIdx.get(ks[0]) ?? 0) : 0;
  }

  // Precompute top-75 daily liquid pool + BTC daily closes
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const poolByDi = new Array(days.length).fill(null);
  const btcCloseByDi = days.map((d) => perp.BTCUSDT?.[d]?.c || 0);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di];
    const cands = [];
    for (const s of syms) {
      const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
      let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
      if (qN < 5) continue;
      cands.push([qSum / qN, s]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    poolByDi[di] = cands.slice(0, 75);
  }

  // Helper: multi-EWM RobZ over trailing days (same exact core math as P1_V2G!)
  const ewmMulti = (arr) => {
    const calc = (hl) => {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0;
      for (let d = 0; d < arr.length; d++) { const v = arr[arr.length - 1 - d]; if (!Number.isFinite(v)) continue; const w = dec ** d; num += w * v; den += w; }
      return den > 0 ? num / den : null;
    };
    const a = calc(3), b = calc(7), c = calc(21);
    return (a != null && b != null && c != null) ? (0.25 * a + 0.5 * b + 0.25 * c) : null;
  };

  function runFactor(name, scoreFn, { trCount = 7, qFrac = 0.15, feeBps = 7, useMulti = false, slShort = 1.0, slLong = 0.5 } = {}) {
    let eq = 10_000, pk = 10_000, maxDd = 0;
    const rets = [], byYr = {};
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1], yr = nextDk.slice(0, 4);
      const top = poolByDi[di] || [];
      const eqStart = eq; // EXACT pre-fee denominator!
      if (top.length >= 16) {
        const scored = [];
        for (const [qv7, s] of top) {
          const val = scoreFn(s, di, qv7);
          if (!Number.isFinite(val)) continue;
          const closes = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) closes.push(rk.c); }
          const rv = computeRv20Pct(closes, 3.0);
          scored.push({ s, val, rv, qv7 });
        }
        if (scored.length >= 12) {
          const med = medOf(scored.map((x) => x.val));
          const mad = Math.max(1e-6, medOf(scored.map((x) => Math.abs(x.val - med))) * 1.4826);
          for (const x of scored) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
          scored.sort((a, b) => a.z - b.z);
          const k = Math.max(2, Math.floor(scored.length * qFrac));
          const shorts = scored.slice(0, k), longs = scored.slice(-k).reverse();
          const slot = di % trCount, prev = slots[slot];
          const slotCap = eq / trCount;
          const assign = (arr, sign) => {
            const rw = arr.map((x) => (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
            const tot = rw.reduce((a, b) => a + b, 0);
            return arr.map((x, idx) => ({ s: x.s, sign, notional: slotCap * 0.5 * (rw[idx] / tot) }));
          };
          const nxt = [...assign(longs, 1), ...assign(shorts, -1)];
          const pMap = new Map(prev.map((l) => [l.s, l.sign * l.notional]));
          const nMap = new Map(nxt.map((l) => [l.s, l.sign * l.notional]));
          let turn = 0; for (const sy of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(sy) || 0) - (pMap.get(sy) || 0));
          eq -= turn * (feeBps / 10_000);
          slots[slot] = nxt;
        }
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.s][dk], d1 = perp[l.s][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.sign < 0 && d1.h >= d0.c * (1 + slShort)) { ret = -slShort; stopped = true; }
          else if (l.sign > 0 && d1.c <= d0.c * (1 - slLong)) { ret = -slLong; stopped = true; }
          const fr = fund[l.s]?.[nextDk] || 0;
          pnl += l.notional * ret - l.sign * l.notional * fr;
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      if (eq > pk) pk = eq; maxDd = Math.max(maxDd, (pk - eq) / pk);
      const dr = eq / eqStart - 1; rets.push(dr); byYr[yr] = (byYr[yr] || 1) * (1 + dr);
    }
    return { name, eq, maxDd, rets, byYr };
  }

  // Exact daily cross-sectional RobZ cache for fast reference P1_V2G & ticket-size flow
  const rawCvd = (s, k) => perp[s][days[k]]?.cvd;
  const ewmSeries = (s, di, fn, len = 28) => {
    const arr = []; for (let k = Math.max(0, di - len + 1); k <= di; k++) { const v = fn(s, k); if (Number.isFinite(v)) arr.push(v); }
    return arr.length >= 7 ? ewmMulti(arr) : null;
  };
  const meanWin = (s, di, n, fn) => {
    const a = []; for (let k = Math.max(0, di - n + 1); k <= di; k++) { const v = fn(s, k); if (Number.isFinite(v)) a.push(v); }
    return a.length >= Math.min(3, n) ? mean(a) : NaN;
  };

  const ref = runFactor('REF: P1_V2G(CVD+CLV)', (s, di) => {
    const c = ewmSeries(s, di, (ss, k) => perp[ss][days[k]]?.cvd);
    const l = ewmSeries(s, di, (ss, k) => perp[ss][days[k]]?.clv);
    if (c == null) return NaN;
    return 0.85 * c + 0.15 * (l ?? 0);
  });

  const defs = [
    ['S1: TICKET_FLOW', (s, di) => ewmSeries(s, di, (ss, k) => {
      const r = perp[ss][days[k]]; if (!r || !(r.tsz > 0)) return NaN;
      return r.cvd * Math.log(1 + r.tsz / 500);
    })],
    ['S2: TICKET_ACCEL', (s, di) => {
      const r3 = meanWin(s, di, 3, (ss, k) => perp[ss][days[k]]?.tsz);
      const r21 = meanWin(s, di, 21, (ss, k) => perp[ss][days[k]]?.tsz);
      return (r3 > 0 && r21 > 0) ? Math.log(r3 / r21) : NaN;
    }],
    ['S3: CARRY_YIELD_7D', (s, di) => {
      const f7 = meanWin(s, di, 7, (ss, k) => fund[ss]?.[days[k]]);
      return Number.isFinite(f7) ? -f7 : NaN;
    }],
    ['S4: CARRY_ACCEL', (s, di) => {
      const f3 = meanWin(s, di, 3, (ss, k) => fund[ss]?.[days[k]]);
      const f21 = meanWin(s, di, 21, (ss, k) => fund[ss]?.[days[k]]);
      return (Number.isFinite(f3) && Number.isFinite(f21)) ? -(f3 - f21) : NaN;
    }],
    ['S5: LOTTERY_MAX_FADE', (s, di) => {
      const rs = []; for (let k = Math.max(1, di - 9); k <= di; k++) { const a = perp[s][days[k - 1]]?.c, b = perp[s][days[k]]?.c; if (a > 0 && b > 0) rs.push(b / a - 1); }
      return rs.length >= 6 ? -Math.max(...rs) / Math.max(0.02, std(rs)) : NaN;
    }],
    ['S6: SKEW_FADE_20D', (s, di) => {
      const rs = []; for (let k = Math.max(1, di - 19); k <= di; k++) { const a = perp[s][days[k - 1]]?.c, b = perp[s][days[k]]?.c; if (a > 0 && b > 0) rs.push(b / a - 1); }
      if (rs.length < 12) return NaN;
      const m = mean(rs), sd = Math.max(1e-5, std(rs));
      return -mean(rs.map((r) => ((r - m) / sd) ** 3));
    }],
    ['S7: AMIHUD_REV_3D', (s, di) => {
      const a = perp[s][days[Math.max(0, di - 3)]]?.c, b = perp[s][days[di]]?.c, qv = perp[s][days[di]]?.qv;
      if (!(a > 0) || !(b > 0) || !(qv > 0)) return NaN;
      const r3 = b / a - 1;
      return -r3 * Math.log(1 + (Math.abs(r3) * 1e9) / qv);
    }],
    ['S8: LISTING_AGE_NEW', (s, di) => -Math.log(Math.max(2, di - (firstDi[s] || 0)))],
    ['S9: IDIO_REV_5D', (s, di) => {
      const a = perp[s][days[Math.max(0, di - 5)]]?.c, b = perp[s][days[di]]?.c;
      const ba = btcCloseByDi[Math.max(0, di - 5)], bb = btcCloseByDi[di];
      if (!(a > 0) || !(b > 0) || !(ba > 0) || !(bb > 0)) return NaN;
      return -((b / a - 1) - (bb / ba - 1));
    }],
    ['S10: LOW_VOL_ANOM', (s, di) => {
      const cs = []; for (let k = Math.max(0, di - 20); k <= di; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
      return cs.length >= 12 ? -computeRv20Pct(cs, 1.0) : NaN;
    }],
    ['S11: BLOCK_DECOUP', (s, di) => {
      const q3 = meanWin(s, di, 3, (ss, k) => perp[ss][days[k]]?.qv), q21 = meanWin(s, di, 21, (ss, k) => perp[ss][days[k]]?.qv);
      const t3 = meanWin(s, di, 3, (ss, k) => perp[ss][days[k]]?.tr), t21 = meanWin(s, di, 21, (ss, k) => perp[ss][days[k]]?.tr);
      return (q3 > 0 && q21 > 0 && t3 > 0 && t21 > 0) ? (Math.log(q3 / q21) - Math.log(t3 / t21)) : NaN;
    }],
    ['S12: MOM_21D_EX3', (s, di) => {
      const a = perp[s][days[Math.max(0, di - 21)]]?.c, b = perp[s][days[Math.max(0, di - 3)]]?.c;
      return (a > 0 && b > 0) ? (b / a - 1) : NaN;
    }],
    ['S13: MOM_60D_EX7', (s, di) => {
      const a = perp[s][days[Math.max(0, di - 60)]]?.c, b = perp[s][days[Math.max(0, di - 7)]]?.c;
      return (a > 0 && b > 0) ? (b / a - 1) : NaN;
    }],
    ['S14: RANGE_POS_21D', (s, di) => {
      let hi = -1, lo = 1e18; for (let k = Math.max(0, di - 20); k <= di; k++) { const r = perp[s][days[k]]; if (r) { if (r.h > hi) hi = r.h; if (r.l < lo) lo = r.l; } }
      const c = perp[s][days[di]]?.c; return (c > 0 && hi > lo) ? (c - lo) / (hi - lo) : NaN;
    }]
  ];

  const stats = (rets) => {
    const sr = std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
    let eq = 1, pk = 1, dd = 0; for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
    return { sr, dd: dd * 100 };
  };
  const b25Idx = days.slice(startIdx, -1).findIndex((d) => d >= '2025-01-01');
  const printRow = (r, isRef = false) => {
    const h = Math.floor(r.rets.length / 2);
    const sAll = stats(r.rets), s1 = stats(r.rets.slice(0, h)), s2 = stats(r.rets.slice(h)), s25 = stats(r.rets.slice(b25Idx));
    const cRef = isRef ? 1.0 : corr(ref.rets, r.rets);
    let bTxt = '—';
    if (!isRef) {
      const bl = ref.rets.map((x, i) => 0.8 * x + 0.2 * r.rets[i]);
      const sb = stats(bl), sr0 = stats(ref.rets);
      bTxt = `SR ${sb.sr.toFixed(2)}(${sb.sr-sr0.sr>=0?'+':''}${(sb.sr-sr0.sr).toFixed(2)}) DD ${sb.dd.toFixed(1)}%`;
    }
    const yrs = Object.entries(r.byYr).map(([y, g]) => `${y.slice(2)}:${((g - 1) * 100 >= 0 ? '+' : '')}${((g - 1) * 100).toFixed(0)}`).join(' ');
    console.log(`  ${r.name.padEnd(22)} | $${Math.round(r.eq).toLocaleString().padStart(8)} | DD ${(r.maxDd*100).toFixed(1).padStart(4)}% | SR ${sAll.sr.toFixed(2)} (${s1.sr.toFixed(2)}/${s2.sr.toFixed(2)}) 25+:${s25.sr.toFixed(2)} | c:${cRef.toFixed(2).padStart(5)} | 80/20:${bTxt.padEnd(22)} | ${yrs}`);
  };

  console.log('=== PHASE 39A: 14 ORTHOGONAL 7Y SLEEVES (mega_7y 760 perps, real funding, exact pre-fee eqB!) ===');
  printRow(ref, true);
  for (const [nm, fn] of defs) printRow(runFactor(nm, fn));

  // PHASE 39B: Macro overlays (`defillama_stables` Δ30d, `dvol_BTC`, `fng`) on BTC & REF!
  const stables = JSON.parse(await fs.readFile(path.join(FRONTIER, 'defillama_stables.json'), 'utf8'));
  const dvol = JSON.parse(await fs.readFile(path.join(FRONTIER, 'dvol_BTC.json'), 'utf8'));
  const fng = JSON.parse(await fs.readFile(path.join(FRONTIER, 'fng.json'), 'utf8'));
  const stMap = new Map(stables.map(([ts, v]) => [new Date(ts).toISOString().slice(0, 10), Number(v)]));
  const dvMap = new Map(dvol.map((r) => [new Date(r[0]).toISOString().slice(0, 10), Number(r[4])]));
  const fnMap = new Map(fng.map(([ts, v]) => [new Date(ts).toISOString().slice(0, 10), Number(v)]));

  console.log('\n=== PHASE 39B: MACRO TIMING OVERLAYS ON REF (7Y, scale=0.5x when risk-off) ===');
  const testOverlay = (nm, gateFn) => {
    const out = ref.rets.map((r, i) => r * (gateFn(startIdx + i) ? 0.5 : 1.0));
    const s = stats(out);
    let eq = 10_000; for (const r of out) eq *= 1 + r;
    console.log(`  ${nm.padEnd(28)} | $${Math.round(eq).toLocaleString().padStart(8)} | DD ${s.dd.toFixed(1)}% | SR ${s.sr.toFixed(2)}`);
  };
  testOverlay('REF unscaled (1.0x)', () => false);
  testOverlay('STABLES Δ30d < 0 (0.5x)', (di) => { const a = stMap.get(days[Math.max(0, di - 30)]), b = stMap.get(days[di]); return a > 0 && b > 0 && b < a; });
  testOverlay('DVOL > 80 (0.5x)', (di) => (dvMap.get(days[di]) || 0) > 80);
  testOverlay('DVOL > 65 (0.5x)', (di) => (dvMap.get(days[di]) || 0) > 65);
  testOverlay('FNG < 25 fear (0.5x)', (di) => { const v = fnMap.get(days[di]); return v != null && v < 25; });
  testOverlay('FNG > 75 greed (0.5x)', (di) => { const v = fnMap.get(days[di]); return v != null && v > 75; });
  console.log('=== PHASE 39 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
