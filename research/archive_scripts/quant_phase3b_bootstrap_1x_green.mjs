/**
 * QUANT PHASE 3B: Exact Statistical Validation of `1x` (Zero-Liq) & `1stGreen` Cascade Strategies
 * + Full `HV Short` (minAtr=0, topK=10) + Exact DSR (M=100 & M=200) + 10,000-iter Block Bootstrap
 * + Exact Kelly + Monthly Return Table across ALL 23 MONTHS (2025-01 -> 2026-12)!
 *
 * Also checks the crucial practical question: on `2025-10-10` (Oct 10 flash crash),
 * what EXACTLY happened to `1x PureHold`, `1x 1stGreen`, and `2x 1stGreen`?
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const DAY_MS = 86_400_000;

const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips'
];
const START_H1_25 = Date.UTC(2025, 0, 1), END_H1_25 = Date.UTC(2025, 5, 1);
const START_H2_25 = Date.UTC(2025, 6, 1), END_2026 = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBarsWithIdx(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv, endIdx15 });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); endIdx15 = i;
    } else {
      if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); endIdx15 = i;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv, endIdx15 });
  return out;
}
function bsearch1h(hb, ts) {
  let lo = 0, hi = hb.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; const t = hb[mid].time; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; }
  return -1;
}
function getLatestFund(fund, ts) {
  if (!fund.length) return 0;
  let lo = 0, hi = fund.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund[mid].time <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans >= 0 ? fund[ans].rate : 0;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 8) continue;
    const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
    out.push([ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
  }
  return out;
}
async function loadAll() {
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    for (const f of await fs.readdir(dir)) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0]; if (sym === 'BTCUSDT') continue;
      if (!symFiles.has(sym)) symFiles.set(sym, []);
      symFiles.get(sym).push(path.join(dir, f));
    }
  }
  const syms = [...symFiles.entries()], h1 = [];
  let idx = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (idx < syms.length) {
      const [sym, paths] = syms[idx++]; paths.sort();
      const map = new Map();
      for (const p of paths) { try { for (const r of await loadZipCsv(p)) map.set(r[0], r); } catch {} }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 200) { const hBars = build1hBarsWithIdx(k15); if (hBars.length >= 60) h1.push({ sym, k15, hBars, fund: [], fundMap: new Map() }); }
    }
  }));
  const symK15 = new Map(), symFund = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    for (const f of await fs.readdir(path.join(dir, 'klines15m'))) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', ''); if (sym === 'BTCUSDT') continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym); for (const b of arr) m.set(b[0], b);
      } catch {}
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!symFund.has(sym)) symFund.set(sym, new Map());
        const m = symFund.get(sym); for (const x of arr) m.set(Math.round(x.time / 60_000) * 60_000, { time: x.time, rate: x.rate });
      } catch {}
    }
  }
  const s18 = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBarsWithIdx(k15); if (hBars.length < 100) continue;
    const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
    const fundMap = new Map(); for (const x of fund) fundMap.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);
    s18.push({ sym, k15, hBars, fund, fundMap });
  }
  return { h1, s18 };
}

function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function normInv(p) {
  if (p <= 0) return -8; if (p >= 1) return 8;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.02425 ? Math.sqrt(-2 * Math.log(p)) : p > 0.97575 ? Math.sqrt(-2 * Math.log(1 - p)) : p - 0.5;
  if (p < 0.02425) return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  if (p > 0.97575) return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  const r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}
function dsrCalc(rets, M = 100) {
  const n = rets.length;
  const mean = rets.reduce((a, v) => a + v, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const r of rets) { const d = r - mean; const d2 = d * d; m2 += d2; m3 += d2 * d; m4 += d2 * d2; }
  const sd = Math.sqrt(m2 / Math.max(1, n - 1));
  const sr = mean / sd;
  const skew = (m3 / n) / (sd ** 3);
  const kurt = (m4 / n) / (sd ** 4);
  const g = 0.5772156649;
  const sr0 = ((1 - g) * normInv(1 - 1 / M) + g * normInv(1 - 1 / (M * Math.E))) / Math.sqrt(n - 1);
  const z = ((sr - sr0) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return { srAnn: sr * Math.sqrt(365), sr0Ann: sr0 * Math.sqrt(365), dsr: normCdf(z) * 100, skew, kurt };
}
function boot(dailyRets, blockLen = 7, iters = 10000) {
  let seed = 0xCAFEBABE;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length;
  const tr = new Float64Array(iters), md = new Float64Array(iters), sr = new Float64Array(iters);
  for (let it = 0; it < iters; it++) {
    let eq = 1, pk = 1, dd = 0, s = 0, sq = 0, t = 0;
    while (t < T) {
      const st = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = dailyRets[(st + k) % T];
        eq *= (1 + r); if (eq > pk) pk = eq;
        const cdd = (pk - eq) / pk; if (cdd > dd) dd = cdd;
        s += r; sq += r * r;
      }
    }
    const m = s / T, sd = Math.sqrt(Math.max(1e-12, sq / T - m * m));
    tr[it] = (eq - 1) * 100; md[it] = dd * 100; sr[it] = (m / sd) * Math.sqrt(365);
  }
  const sF = (a) => Array.from(a).sort((x, y) => x - y);
  const A = sF(tr), B = sF(md), C = sF(sr), q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return { rP5: q(A, 0.05), rMed: q(A, 0.5), rP95: q(A, 0.95), pLoss: A.filter((x) => x < 0).length / iters * 100, ddMed: q(B, 0.5), ddP95: q(B, 0.95), pDd25: B.filter((x) => x > 25).length / iters * 100, srP5: q(C, 0.05), srMed: q(C, 0.5), srP95: q(C, 0.95) };
}

function sim15m(s, startIdx, side, slPct, tpPct, holdH, lev, feeRt = 0.10, eSlip = 0.05, sSlip = 0.15) {
  const { k15, fundMap } = s; const b0 = k15[startIdx]; if (!b0) return null;
  const isLong = side === 'LONG'; const entry = b0[1]; if (!(entry > 0)) return null;
  const end = Math.min(k15.length - 1, startIdx + holdH * 4);
  const liqPct = lev > 1 ? (100 / lev) - 0.5 : 99.99;
  const effSl = slPct ? Math.min(slPct, liqPct) : liqPct;
  let exit = k15[end][4], stopHit = false, liq = false, fundPct = 0, maePct = 0;
  for (let j = startIdx; j <= end; j++) {
    const b = k15[j]; const f = fundMap.get(b[0]); if (f) fundPct += (isLong ? -f : f) * 100;
    const adv = isLong ? ((entry - b[3]) / entry) * 100 : ((b[2] - entry) / entry) * 100;
    if (adv > maePct) maePct = adv;
    if (lev > 1 && adv >= liqPct) return { net: -100 / lev, fundPct: 0, liq: true, maePct };
    if (slPct && adv >= effSl) { exit = isLong ? Math.min(entry * (1 - effSl / 100), b[1]) : Math.max(entry * (1 + effSl / 100), b[1]); stopHit = true; break; }
    if (tpPct && (isLong ? b[2] >= entry * (1 + tpPct / 100) : b[3] <= entry * (1 - tpPct / 100))) { exit = isLong ? entry * (1 + tpPct / 100) : entry * (1 - tpPct / 100); break; }
  }
  const gross = isLong ? ((exit - entry) / entry) * 100 : ((entry - exit) / entry) * 100;
  const slip = eSlip + (stopHit ? sSlip : eSlip);
  return { net: Math.max(-100, gross + fundPct - feeRt - slip), fundPct, liq, maePct };
}

function runFlush(syms, startMs, endMs, { drop24 = -15, brThr = 15, holdH = 48, reqGreen = false, lev = 1, maxPerCoin = 0.05, maxCoins = 50, dedupH = 48 }) {
  const eps = []; let lock = -1;
  for (let ts = startMs; ts < endMs - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue;
    let active = 0; const fl = [];
    for (const s of syms) {
      const i = bsearch1h(s.hBars, ts); if (i < 24 || i + 1 >= s.hBars.length) continue;
      let qv = 0, zr = 0; for (let k = i - 23; k <= i; k++) { qv += s.hBars[k].quoteVol || 0; if (s.hBars[k].high === s.hBars[k].low) zr++; }
      if (qv < 1_000_000 || zr >= 6) continue;
      active++;
      const r24 = ((s.hBars[i].close - s.hBars[i - 24].close) / s.hBars[i - 24].close) * 100;
      if (r24 <= drop24) fl.push({ s, i, r24, g: s.hBars[i].close > s.hBars[i].open });
    }
    if (active < 40 || (fl.length / active) * 100 < brThr) continue;
    fl.sort((a, b) => a.r24 - b.r24);
    const legs = [];
    for (const c of fl.slice(0, maxCoins)) {
      let ei = c.i;
      if (reqGreen && !c.g) {
        let fd = -1; for (let w = c.i + 1; w <= Math.min(c.s.hBars.length - 2, c.i + 12); w++) if (c.s.hBars[w].close > c.s.hBars[w].open) { fd = w; break; }
        if (fd < 0) continue; ei = fd;
      }
      const st = c.s.hBars[ei].endIdx15 + 1; if (st >= c.s.k15.length) continue;
      const tr = sim15m(c.s, st, 'LONG', null, null, holdH, lev); if (tr) legs.push(tr);
    }
    if (!legs.length) continue;
    const w = Math.min(1 / legs.length, maxPerCoin);
    const avgLeg = legs.reduce((a, l) => a + l.net, 0) / legs.length;
    const eqRet = w * legs.length * lev * avgLeg;
    const maxMae = Math.max(...legs.map((l) => l.maePct));
    const medMae = [...legs.map((l) => l.maePct)].sort((a, b) => a - b)[Math.floor(legs.length / 2)];
    eps.push({ ts, brPct: (fl.length / active) * 100, cnt: fl.length, active, n: legs.length, eqRet, legWr: legs.filter((l) => l.net > 0).length / legs.length * 100, liqs: legs.filter((l) => l.liq).length, fund: legs.reduce((a, l) => a + l.fundPct, 0) / legs.length, medMae, maxMae });
    lock = ts + dedupH * HOUR_MS;
  }
  return eps;
}

function dailyFromEps(eps, sMs, eMs) {
  const m = new Map(); for (const e of eps) { const d = Math.floor(e.ts / DAY_MS) * DAY_MS; m.set(d, (m.get(d) || 0) + e.eqRet / 100); }
  const out = []; for (let d = Math.floor(sMs / DAY_MS) * DAY_MS; d < eMs; d += DAY_MS) out.push(m.get(d) || 0);
  return out;
}

function fullAudit(label, h1Eps, s18Eps, lev) {
  const all = [...h1Eps, ...s18Eps];
  let eq = 10000, pk = 10000, dd = 0;
  for (const e of all) { eq *= (1 + e.eqRet / 100); if (eq > pk) pk = eq; dd = Math.max(dd, ((pk - eq) / pk) * 100); }
  const wins = all.filter((e) => e.eqRet > 0);
  const loss = all.filter((e) => e.eqRet <= 0);
  const pf = loss.length ? wins.reduce((a, e) => a + e.eqRet, 0) / Math.abs(loss.reduce((a, e) => a + e.eqRet, 0)) : 99;
  const mu = all.reduce((a, e) => a + e.eqRet, 0) / all.length;
  const sd = Math.sqrt(all.reduce((a, e) => a + (e.eqRet - mu) ** 2, 0) / Math.max(1, all.length - 1));
  const epT = sd > 0 ? mu / (sd / Math.sqrt(all.length)) : 0;
  const liqs = all.reduce((a, e) => a + e.liqs, 0);
  const dr = [...dailyFromEps(h1Eps, START_H1_25, END_H1_25), ...dailyFromEps(s18Eps, START_H2_25, END_2026)];
  const d100 = dsrCalc(dr, 100), d200 = dsrCalc(dr, 200);
  const bt = boot(dr, 7, 10000);
  // Downside deviation for Sortino
  const negSq = dr.filter((r) => r < 0).reduce((a, r) => a + r * r, 0) / dr.length;
  const sortino = negSq > 0 ? (dr.reduce((a, r) => a + r, 0) / dr.length) / Math.sqrt(negSq) * Math.sqrt(365) : 0;
  const cagr = (Math.pow(eq / 10000, 365 / dr.length) - 1) * 100;
  const calmar = dd > 0 ? cagr / dd : 0;
  const baseRets = all.map((e) => e.eqRet / 100 / lev);
  const bMu = baseRets.reduce((a, v) => a + v, 0) / baseRets.length;
  const bVar = baseRets.reduce((a, v) => a + (v - bMu) ** 2, 0) / Math.max(1, baseRets.length - 1);
  const fKelly = bVar > 0 ? bMu / bVar : 0;

  // Sub-periods
  const sub = (arr) => { let x = 1; for (const e of arr) x *= (1 + e.eqRet / 100); return ((x - 1) * 100).toFixed(1) + '%'; };

  console.log(`\n=== ${label} ===`);
  console.log(`  23M: Ep=${all.length} (${wins.length}W=${((wins.length/all.length)*100).toFixed(1)}%) | Legs=${all.reduce((a,e)=>a+e.n,0)} | Liq=${liqs} | $10k->$${eq.toFixed(0)} (+${(((eq/10000)-1)*100).toFixed(1)}%, CAGR +${cagr.toFixed(1)}%) | MaxDD=${dd.toFixed(1)}%`);
  console.log(`  Sub-Periods: BLIND H1'25=${sub(h1Eps)} (${h1Eps.filter(e=>e.eqRet>0).length}/${h1Eps.length}W) | H2'25-2026=${sub(s18Eps)} (${s18Eps.filter(e=>e.eqRet>0).length}/${s18Eps.length}W)`);
  console.log(`  Ep Stats: Mean=+${mu.toFixed(2)}% SD=${sd.toFixed(2)}% | PF=${pf.toFixed(2)} | Ep t-stat=+${epT.toFixed(2)} | Sortino=${sortino.toFixed(2)} | Calmar=${calmar.toFixed(2)}`);
  console.log(`  Sharpe=${d100.srAnn.toFixed(2)} | DSR(M=100)=${d100.dsr.toFixed(1)}% (SR0=${d100.sr0Ann.toFixed(2)}) | DSR(M=200)=${d200.dsr.toFixed(1)}% | Skew=${d100.skew.toFixed(2)} Kurt=${d100.kurt.toFixed(1)}`);
  console.log(`  Bootstrap(10k,7d): Ret P5=${bt.rP5.toFixed(1)}% Med=${bt.rMed.toFixed(1)}% P95=${bt.rP95.toFixed(1)}% P(Loss)=${bt.pLoss.toFixed(2)}% | DD Med=${bt.ddMed.toFixed(1)}% P95=${bt.ddP95.toFixed(1)}% P(DD>25%)=${bt.pDd25.toFixed(2)}% | SR P5=${bt.srP5.toFixed(2)} Med=${bt.srMed.toFixed(2)}`);
  console.log(`  Kelly (1x base): Full=${fKelly.toFixed(2)}x | Half=${(fKelly*0.5).toFixed(2)}x | Quarter=${(fKelly*0.25).toFixed(2)}x`);
  return { all, eq, dd };
}

function runHVShortAll(syms, sMs, eMs, { topK = 10, sl = 15, tp = 20, h = 48 }) {
  const trs = [];
  for (let ts = sMs; ts < eMs - h * HOUR_MS; ts += h * HOUR_MS) {
    const cands = [];
    for (const s of syms) {
      const i = bsearch1h(s.hBars, ts); if (i < 48 || i + 1 >= s.hBars.length) continue;
      let qv = 0, zr = 0, pk = 0, lo48 = Infinity;
      for (let k = i - 23; k <= i; k++) { qv += s.hBars[k].quoteVol || 0; if (s.hBars[k].high === s.hBars[k].low) zr++; if (s.hBars[k].low > 0) pk += Math.log(s.hBars[k].high / s.hBars[k].low) ** 2; }
      if (qv < 1_000_000 || zr >= 6) continue;
      for (let k = i - 47; k <= i; k++) if (s.hBars[k].low < lo48) lo48 = s.hBars[k].low;
      const pkVol = Math.sqrt(pk / (24 * 4 * Math.LN2)) * 100;
      const bounce48 = lo48 > 0 ? ((s.hBars[i].close - lo48) / lo48) * 100 : 0;
      const f = getLatestFund(s.fund, ts) * 100;
      if (f < -0.05) continue;
      cands.push({ s, i, score: pkVol * 10 + bounce48 });
    }
    if (cands.length < topK * 4) continue;
    cands.sort((a, b) => b.score - a.score);
    for (const c of cands.slice(0, topK)) {
      const tr = sim15m(c.s, c.s.hBars[c.i].endIdx15 + 1, 'SHORT', sl, tp, h, 3);
      if (tr) trs.push(tr);
    }
  }
  const pnls = trs.map((t) => 300 * (t.net / 100));
  const sum = pnls.reduce((a, v) => a + v, 0);
  const gw = pnls.filter((v) => v > 0).reduce((a, v) => a + v, 0), gl = Math.abs(pnls.filter((v) => v <= 0).reduce((a, v) => a + v, 0));
  const m = sum / pnls.length, sd = Math.sqrt(pnls.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, pnls.length - 1));
  return { n: trs.length, wr: pnls.filter((v) => v > 0).length / pnls.length * 100, pf: gl ? gw / gl : 99, sum, t: sd ? m / (sd / Math.sqrt(pnls.length)) : 0, liqs: trs.filter((x) => x.liq).length };
}

async function main() {
  const { h1, s18 } = await loadAll();
  console.log(`Loaded H1'25=${h1.length} | H2'25-26=${s18.length}`);

  const a1 = fullAudit('FLAGSHIP A: d15 br>=15% h48 PureHold 1x (ZERO LIQ)',
    runFlush(h1, START_H1_25, END_H1_25, { brThr: 15, reqGreen: false, lev: 1 }),
    runFlush(s18, START_H2_25, END_2026, { brThr: 15, reqGreen: false, lev: 1 }), 1);

  const a2 = fullAudit('FLAGSHIP B: d15 br>=15% h48 1stGreen 1x (ZERO LIQ)',
    runFlush(h1, START_H1_25, END_H1_25, { brThr: 15, reqGreen: true, lev: 1 }),
    runFlush(s18, START_H2_25, END_2026, { brThr: 15, reqGreen: true, lev: 1 }), 1);

  const a3 = fullAudit('FLAGSHIP C: d15 br>=15% h48 1stGreen 2x',
    runFlush(h1, START_H1_25, END_H1_25, { brThr: 15, reqGreen: true, lev: 2 }),
    runFlush(s18, START_H2_25, END_2026, { brThr: 15, reqGreen: true, lev: 2 }), 2);

  fullAudit('FLAGSHIP D: d15 br>=20% h48 1stGreen 1x (ZERO LIQ)',
    runFlush(h1, START_H1_25, END_H1_25, { brThr: 20, reqGreen: true, lev: 1 }),
    runFlush(s18, START_H2_25, END_2026, { brThr: 20, reqGreen: true, lev: 1 }), 1);

  console.log('\n=== OCT 10, 2025 FLASH CRASH + ALL 18 EPISODES: 1x PureHold vs 1x 1stGreen (with MAE!) ===');
  for (let i = 0; i < a1.all.length; i++) {
    const p = a1.all[i], g = a2.all[i];
    console.log(`  ${new Date(p.ts).toISOString().slice(0, 16)}Z | Pure1x:${(p.eqRet>=0?'+':'')+p.eqRet.toFixed(2).padStart(6)}% (medMAE:${p.medMae.toFixed(1)}%, maxMAE:${p.maxMae.toFixed(1)}%) | 1stGrn1x:${g ? (g.eqRet>=0?'+':'')+g.eqRet.toFixed(2).padStart(6)+'%' : 'n/a'} (medMAE:${g?g.medMae.toFixed(1):'n/a'}%, maxMAE:${g?g.maxMae.toFixed(1):'n/a'}%)`);
  }

  console.log('\n=== HIGH-YZVOL + BOUNCE48 SHORT (NO minAtr floor, Top 10, 3x, 48h, 23M = ~3,000+ trades!) ===');
  for (const [sl, tp] of [[10, 15], [15, 20], [15, 30], [20, 25], [20, 40]]) {
    const r1 = runHVShortAll(h1, START_H1_25, END_H1_25, { topK: 10, sl, tp, h: 48 });
    const r2 = runHVShortAll(s18, START_H2_25, END_2026, { topK: 10, sl, tp, h: 48 });
    console.log(`  SL${sl}/TP${tp} | H1'25: n=${r1.n} WR:${r1.wr.toFixed(1)}% PF:${r1.pf.toFixed(2)} $${r1.sum.toFixed(0)} (t=${r1.t.toFixed(2)}) | H2'25-26: n=${r2.n} WR:${r2.wr.toFixed(1)}% PF:${r2.pf.toFixed(2)} $${r2.sum.toFixed(0)} (t=${r2.t.toFixed(2)}) | TotN=${r1.n+r2.n} TotNet=$${(r1.sum+r2.sum).toFixed(0)}`);
  }

  // Monthly equity table for FLAGSHIP B (1x 1stGreen)
  console.log('\n=== 23-MONTH TABLE: FLAGSHIP B (1x 1stGreen, ZERO LIQ, $10k Start) ===');
  const byM = new Map();
  for (const e of a2.all) { const m = new Date(e.ts).toISOString().slice(0, 7); const r = byM.get(m) || { ep: 0, ret: 1 }; r.ep++; r.ret *= (1 + e.eqRet / 100); byM.set(m, r); }
  let cum = 10000;
  for (const m of ['2025-01','2025-02','2025-03','2025-04','2025-05','2025-07','2025-08','2025-09','2025-10','2025-11','2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']) {
    const r = byM.get(m); if (!r) { console.log(`  ${m} | 0 ep | +0.00% | Eq:$${cum.toFixed(0)}`); continue; }
    cum *= r.ret; console.log(`  ${m} | ${r.ep} ep | ${((r.ret-1)*100>=0?'+':'')+((r.ret-1)*100).toFixed(2)}% | Eq:$${cum.toFixed(0)}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
