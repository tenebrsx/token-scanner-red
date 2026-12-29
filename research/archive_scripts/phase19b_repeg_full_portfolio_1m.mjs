/**
 * PHASE 19B — FULL `V2G` PORTFOLIO TEST: `MARKET` vs `LIM 30m` vs `REPEG 30+30m` vs `REPEG 30+30+60m`
 * ON `5.12M` REAL `1m` `bookDepth` AT `00:00Z` ACTUAL REBALANCE SPIKES (`$10k`, `$100k`, `$1M`)!
 *
 * Also runs strict anti-cheat future-poisoning proof on `REPEG 30+30+60m` (corrupt > 2026-10-01)!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const S3_FUND = `${BASE}/hires_s3/_funding_monthly`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, MIN_MS = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5*(s[m-1]+s[m]); };

async function pickSyms() {
  const adv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let q = 0, n = 0;
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { q += r[5]; n++; } }
    if (n >= 20 && q / n >= 5e6) adv.push([q / n, s]);
  }
  adv.sort((a, b) => b[0] - a[0]);
  return [...adv.slice(0, 10).map(x => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter(i => i < adv.length).map(i => adv[i][1])];
}
async function loadFunding(syms) {
  const out = new Map();
  for (const sym of syms) {
    const m = new Map();
    for (const mo of ['2026-07','2026-08','2026-09','2026-10','2026-11']) {
      try { for (const [ts, rt] of JSON.parse(await fs.readFile(path.join(S3_FUND, `${sym}-${mo}.json`), 'utf8'))) if (Number.isFinite(ts) && Number.isFinite(rt)) m.set(Math.round(ts / HOUR_MS) * HOUR_MS, rt); } catch {}
    }
    out.set(sym, m);
  }
  return out;
}
function pack(frames) {
  const n = frames.length;
  const ts = new Float64Array(n), o = new Float32Array(n), h = new Float32Array(n), l = new Float32Array(n), c = new Float32Array(n);
  const mkC = new Float32Array(n), mkH = new Float32Array(n), qv = new Float32Array(n), tbq = new Float32Array(n);
  const bid02 = new Float32Array(n), ask02 = new Float32Array(n), bid1 = new Float32Array(n), ask1 = new Float32Array(n), bid5 = new Float32Array(n), ask5 = new Float32Array(n), hasBook = new Uint8Array(n);
  const idx = new Map();
  for (let i = 0; i < n; i++) {
    const f = frames[i]; ts[i] = f.ts; o[i] = f.o; h[i] = f.h; l[i] = f.l; c[i] = f.c; mkC[i] = f.markC || f.c; mkH[i] = f.markH || f.h; qv[i] = f.qv || 0; tbq[i] = f.tbq || 0;
    if (f.hasBook) { hasBook[i] = 1; bid02[i] = f.bid02Usd || 0; ask02[i] = f.ask02Usd || 0; bid1[i] = f.bid1Usd || 0; ask1[i] = f.ask1Usd || 0; bid5[i] = f.bid5Usd || 0; ask5[i] = f.ask5Usd || 0; }
    idx.set(f.ts, i);
  }
  const pfQv = new Float64Array(n + 1), pfTbq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { pfQv[i + 1] = pfQv[i] + qv[i]; pfTbq[i + 1] = pfTbq[i] + tbq[i]; }
  return { n, ts, o, h, l, c, mkC, mkH, qv, tbq, pfQv, pfTbq, bid02, ask02, bid1, ask1, bid5, ask5, hasBook, idx };
}

function runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity = 10_000, segs = [], topK = 3, holdD = 7, recordBefore = null } = {}) {
  let cash = initialEquity; const pos = new Map();
  let totalFees = 0, totalSlip = 0, grossUsd = 0, stops = 0, peakEq = initialEquity, maxDd = 0, prevDayEq = initialEquity, mF = 0, tF = 0;
  const dayRets = [], fills = [];
  const dailyCvd = new Map(syms.map(s => [s, []])), dailyClv = new Map(syms.map(s => [s, []]));
  const dailyC = new Map(syms.map(s => [s, []])), dailyH = new Map(syms.map(s => [s, []])), dailyQv = new Map(syms.map(s => [s, []]));
  const tranches = Array.from({ length: holdD }, () => new Map());

  const markEq = (t) => { let eq = cash; for (const [s, p] of pos) { const tl = data.get(s), i = tl.idx.get(t); eq += p.qty * ((i !== undefined ? tl.mkC[i] : p.entry) - p.entry); } return eq; };
  const exec = (sym, dQ, tExec) => {
    const tl = data.get(sym), i0 = tl.idx.get(tExec); if (i0 === undefined || Math.abs(dQ) < 1e-10) return;
    const side = dQ > 0 ? 'BUY' : 'SELL';
    const apply = (px, bps, feeBps, isM) => {
      const not = Math.abs(dQ) * px, spx = dQ > 0 ? px * (1 + bps / 10_000) : px * (1 - bps / 10_000);
      cash -= not * (feeBps / 10_000); totalFees += not * (feeBps / 10_000); totalSlip += not * (bps / 10_000); grossUsd += not; if (isM) mF++; else tF++;
      if (recordBefore && tExec <= recordBefore) fills.push(`${tExec}|${sym}|${dQ.toFixed(6)}|${spx.toFixed(6)}|${feeBps}`);
      const cur = pos.get(sym) || { qty: 0, entry: spx }, nq = cur.qty + dQ;
      if (cur.qty !== 0 && Math.sign(cur.qty) !== Math.sign(dQ)) cash += Math.min(Math.abs(cur.qty), Math.abs(dQ)) * Math.sign(cur.qty) * (spx - cur.entry);
      if (Math.abs(nq) < 1e-10) pos.delete(sym);
      else { const e = (cur.qty === 0 || Math.sign(cur.qty) !== Math.sign(nq)) ? spx : (Math.abs(nq) > Math.abs(cur.qty) ? (cur.entry * Math.abs(cur.qty) + spx * Math.abs(dQ)) / Math.abs(nq) : cur.entry); pos.set(sym, { qty: nq, entry: e }); }
    };
    const mkt = (k) => { const px = tl.o[k]; if (!(px > 0)) return; const bk = Math.max(0, k - 1); const imp = estimateBookImpactBps(Math.abs(dQ) * px, side, { hasBook: Boolean(tl.hasBook[bk]), bid02Usd: tl.bid02[bk], ask02Usd: tl.ask02[bk], bid1Usd: tl.bid1[bk], ask1Usd: tl.ask1[bk], bid5Usd: tl.bid5[bk], ask5Usd: tl.ask5[bk] }); apply(px, imp.totalBps, 5, false); };
    if (!segs.length) { mkt(i0); return; }
    let cur = i0;
    for (const dur of segs) {
      const lim = tl.o[cur], thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      const end = Math.min(tl.n - 1, cur + dur);
      for (let k = cur; k < end; k++) if ((side === 'BUY' && tl.l[k] <= thr) || (side === 'SELL' && tl.h[k] >= thr)) { apply(lim, 0, 2, true); return; }
      cur = end;
    }
    mkt(cur);
  };
  const robz = (pool, key) => {
    const L = pool[0][key].length, hls = [[3, 0.25], [7, 0.50], [21, 0.25]];
    const acc = new Map(pool.map(x => [x.s, [0, 0, 0]])), den = new Map(pool.map(x => [x.s, [0, 0, 0]]));
    for (let d = 0; d < Math.min(28, L); d++) {
      const vs = []; for (const x of pool) { const v = x[key][L - 1 - d]; if (Number.isFinite(v)) vs.push([v, x.s]); }
      if (vs.length < 6) continue; const vals = vs.map(x => x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map(v => Math.abs(v - med))) * 1.4826);
      for (const [raw, sym] of vs) { const z = Math.max(-4, Math.min(4, (raw - med) / mad)); for (let hi = 0; hi < 3; hi++) { const w = Math.pow(Math.exp(-Math.LN2 / hls[hi][0]), d); acc.get(sym)[hi] += w * z; den.get(sym)[hi] += w; } }
    }
    return new Map(pool.map(x => { let s = 0, ws = 0; for (let hi = 0; hi < 3; hi++) { const dv = den.get(x.s)[hi]; if (dv > 0) { s += hls[hi][1] * (acc.get(x.s)[hi] / dv); ws += hls[hi][1]; } } return [x.s, ws > 0 ? s / ws : 0]; }));
  };

  for (let dayT = Date.UTC(2026, 6, 1); dayT <= endTs; dayT += DAY_MS) {
    for (const s of syms) {
      const tl = data.get(s), iA = tl.idx.get(dayT - DAY_MS), iB = tl.idx.get(dayT - MIN_MS);
      if (iA !== undefined && iB !== undefined && iB > iA) {
        const qv = tl.pfQv[iB + 1] - tl.pfQv[iA], tb = tl.pfTbq[iB + 1] - tl.pfTbq[iA];
        let hi = 0, lo = Infinity; for (let k = iA; k <= iB; k++) { if (tl.h[k] > hi) hi = tl.h[k]; if (tl.l[k] > 0 && tl.l[k] < lo) lo = tl.l[k]; }
        const cl = tl.c[iB];
        dailyCvd.get(s).push(qv > 0 ? (2 * tb - qv) / qv : NaN);
        dailyClv.get(s).push(hi > lo && lo < Infinity ? (2 * cl - hi - lo) / (hi - lo) : NaN);
        dailyC.get(s).push(cl); dailyH.get(s).push(hi); dailyQv.get(s).push(qv);
      } else { dailyCvd.get(s).push(NaN); dailyClv.get(s).push(NaN); dailyC.get(s).push(NaN); dailyH.get(s).push(0); dailyQv.get(s).push(0); }
    }
    if (dayT < startTs) continue;
    for (let hT = dayT - DAY_MS; hT < dayT; hT += HOUR_MS) for (const [s, p] of pos) { const rt = fundMap.get(s)?.get(hT); if (rt !== undefined) { const tl = data.get(s), ix = tl.idx.get(hT); cash += -p.qty * (ix !== undefined ? tl.mkC[ix] : p.entry) * rt; } }
    for (const [s, p] of [...pos.entries()]) {
      if (p.qty >= 0) continue; const tl = data.get(s), iA = tl.idx.get(dayT - DAY_MS), iB = tl.idx.get(dayT - MIN_MS); if (iA === undefined || iB === undefined) continue;
      for (let k = iA; k <= iB; k++) if (tl.mkH[k] >= p.entry * 2.0) { stops++; exec(s, -p.qty, tl.ts[Math.min(tl.n - 1, k + 1)]); break; }
    }
    const pool = [];
    for (const s of syms) {
      const cv = dailyCvd.get(s), lv = dailyClv.get(s), cl = dailyC.get(s), hi = dailyH.get(s), qv = dailyQv.get(s), L = cv.length;
      if (L < 10 || !(cl[L - 1] > 0)) continue;
      const rs = []; for (let u = Math.max(1, L - 14); u < L; u++) if (cl[u - 1] > 0 && cl[u] > 0) rs.push(Math.log(cl[u] / cl[u - 1]));
      const rv = rs.length >= 6 ? Math.max(0.03, std(rs)) : 0.05;
      const pk21 = Math.max(...hi.slice(-21));
      pool.push({ s, cv, lv, cNow: cl[L - 1], q7: mean(qv.slice(-7)), rv, huggingPeak: pk21 > 0 && cl[L - 1] >= pk21 * 0.95 });
    }
    const zC = robz(pool, 'cv'), zL = robz(pool, 'lv');
    const sc = pool.map(x => ({ ...x, score: 0.85 * zC.get(x.s) + 0.15 * zL.get(x.s) })).sort((a, b) => a.score - b.score);
    const slot = Math.floor(dayT / DAY_MS) % holdD, prevSlot = tranches[slot];
    const pS = new Set([...prevSlot.entries()].filter(([, w]) => w < 0).map(([s]) => s)), pL = new Set([...prevSlot.entries()].filter(([, w]) => w > 0).map(([s]) => s));
    const sPool = sc.filter(x => !x.huggingPeak), bufK = Math.max(topK + 1, 5);
    const kS = sPool.filter((x, i) => pS.has(x.s) && i < bufK), kL = [...sc].reverse().filter((x, i) => pL.has(x.s) && i < bufK);
    const ss = new Set(kS.map(x => x.s)), ls = new Set(kL.map(x => x.s));
    const sh = [...kS, ...sPool.filter(x => !ss.has(x.s)).slice(0, Math.max(0, topK - kS.length))].slice(0, topK);
    const lo = [...kL, ...[...sc].reverse().filter(x => !ls.has(x.s)).slice(0, Math.max(0, topK - kL.length))].slice(0, topK);
    const eq = markEq(dayT - MIN_MS), ns = new Map();
    const asg = (l, sg) => { const r = l.map(x => Math.pow(Math.max(0.1, Math.abs(x.score)), 0.5) * (1 / x.rv) * Math.pow(Math.max(5e6, x.q7) / 1e7, 0.25)); const sm = r.reduce((a, b) => a + b, 0); if (sm > 0) l.forEach((x, i) => ns.set(x.s, sg * 0.5 * (1 / holdD) * (r[i] / sm))); };
    asg(sh, -1); asg(lo, 1); tranches[slot] = ns;
    const tgt = new Map(); for (const tr of tranches) for (const [s, w] of tr) tgt.set(s, (tgt.get(s) || 0) + w * eq);
    const ords = [];
    for (const s of new Set([...pos.keys(), ...tgt.keys()])) {
      const tl = data.get(s), ix = tl.idx.get(dayT - MIN_MS), px = ix !== undefined ? tl.c[ix] : 0; if (!(px > 0)) continue;
      const curN = (pos.get(s)?.qty || 0) * px, tgtN = tgt.get(s) || 0;
      if (curN !== 0 && tgtN !== 0 && Math.abs(tgtN - curN) < 0.005 * eq) continue;
      const dq = tgtN / px - (pos.get(s)?.qty || 0);
      if (Math.abs(dq * px) >= 10) ords.push([s, dq, Math.abs(tgtN / px) < Math.abs(pos.get(s)?.qty || 0)]);
    }
    ords.sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
    for (const [s, dq] of ords) exec(s, dq, dayT + MIN_MS);
    const eod = markEq(dayT); if (eod > peakEq) peakEq = eod; maxDd = Math.max(maxDd, (peakEq - eod) / peakEq * 100); dayRets.push(eod / prevDayEq - 1); prevDayEq = eod;
  }
  return { rets: dayRets, fills, eq: prevDayEq, dd: maxDd, slipBps: grossUsd ? totalSlip / grossUsd * 1e4 : 0, feeBps: grossUsd ? totalFees / grossUsd * 1e4 : 0, mPct: (mF + tF) ? mF / (mF + tF) * 100 : 0, mF, tF, stops };
}

async function main() {
  const syms = await pickSyms();
  const data = new Map();
  for (const s of syms) data.set(s, pack(await loadHighFidelitySymbol(s, '2026-07-01', '2026-12-25', { includeBook: true })));
  const fundMap = await loadFunding(syms);
  const startTs = Date.UTC(2026, 6, 15), endTs = Date.UTC(2026, 11, 25);

  console.log('=== PHASE 19B: FULL `V2G` PORTFOLIO EXECUTION SHOWDOWN (`00:00Z` REAL REBALANCES, 5.12M 1m) ===');
  const modes = [
    ['MARKET (+1m)', []],
    ['LIM 30m (LIVE)', [30]],
    ['REPEG 30+30m', [30, 30]],
    ['REPEG 30+30+60m', [30, 30, 60]]
  ];
  for (const init of [10_000, 100_000, 1_000_000]) {
    console.log(`\n  --- $${init.toLocaleString()} ---`);
    let mktEq = 0, l30Eq = 0;
    for (const [nm, segs] of modes) {
      const a = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: init, segs, topK: 3, holdD: 7 });
      const b = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: init, segs, topK: 2, holdD: 3 });
      const rets = a.rets.map((x, i) => 0.5 * x + 0.5 * b.rets[i]);
      let eq = 1, pk = 1, dd = 0; for (const r of rets) { eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
      const endEq = eq * init, sr = std(rets) > 0 ? mean(rets) / std(rets) * Math.sqrt(365) : 0;
      if (nm.startsWith('MARKET')) mktEq = endEq;
      if (nm.startsWith('LIM 30m')) l30Eq = endEq;
      const vsL = l30Eq > 0 ? ` | vsL30: ${endEq - l30Eq >= 0 ? '+' : ''}$${Math.round(endEq - l30Eq).toLocaleString()}` : '';
      console.log(`  ${nm.padEnd(18)} | $${endEq.toFixed(0).padStart(9)} (${((eq - 1) * 100).toFixed(1)}%) DD:${dd.toFixed(1)}% SR:${sr.toFixed(2)} slip:${(0.5*(a.slipBps+b.slipBps)).toFixed(1)}bp fee:${(0.5*(a.feeBps+b.feeBps)).toFixed(1)}bp mkr:${(0.5*(a.mPct+b.mPct)).toFixed(1)}% (+$${Math.round(endEq - mktEq).toLocaleString()} vsMkt)${vsL}`);
    }
  }

  // Future-poisoning proof on REPEG 30+30+60m
  const cut = Date.UTC(2026, 9, 1);
  const c1 = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: 100_000, segs: [30, 30, 60], recordBefore: cut - 2 * DAY_MS });
  const pois = new Map();
  for (const [s, tl] of data) {
    const o = new Float32Array(tl.o), h = new Float32Array(tl.h), l = new Float32Array(tl.l), c = new Float32Array(tl.c), mkC = new Float32Array(tl.mkC), mkH = new Float32Array(tl.mkH);
    for (let i = 0; i < tl.n; i++) if (tl.ts[i] > cut) { o[i] *= 7; h[i] *= 7; l[i] *= 7; c[i] *= 7; mkC[i] *= 7; mkH[i] *= 7; }
    pois.set(s, { ...tl, o, h, l, c, mkC, mkH });
  }
  const c2 = runV2G1m(pois, syms, fundMap, startTs, endTs, { initialEquity: 100_000, segs: [30, 30, 60], recordBefore: cut - 2 * DAY_MS });
  console.log(`\n  REPEG 30+30+60m Poison check: ${c1.fills.length === c2.fills.length && c1.fills.every((f, i) => f === c2.fills[i]) ? 'PASS' : 'FAIL'} (${c1.fills.length}/${c2.fills.length} fills byte-identical)`);
  console.log('=== PHASE 19B DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
