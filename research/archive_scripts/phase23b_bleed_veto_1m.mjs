/**
 * PHASE 23B — `FUNDING-BLEED VETO (30/40/50 bp/d)` ON `5.12M` REAL `1m` `bookDepth` + `4h/8h` FUNDING
 * + FUTURE-POISONING PROOF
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
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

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
  return [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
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

function runV2G1m(data, syms, fundMap, startTs, endTs, {
  initialEquity = 10_000, mode = 'limit30', topK = 3, holdD = 7, bleedS = 0, bleedL = 0, recordBefore = null
} = {}) {
  let cash = initialEquity; const pos = new Map();
  let totalSlip = 0, grossUsd = 0, sStops = 0, lStops = 0, peakEq = initialEquity, maxDd = 0, prevDayEq = initialEquity, mF = 0, tF = 0, vS = 0, vL = 0;
  const dayRets = [], stopSyms = [], fills = [];
  const dailyCvd = new Map(syms.map((s) => [s, []])), dailyClv = new Map(syms.map((s) => [s, []]));
  const dailyC = new Map(syms.map((s) => [s, []])), dailyH = new Map(syms.map((s) => [s, []])), dailyQv = new Map(syms.map((s) => [s, []]));
  const dailyFund = new Map(syms.map((s) => [s, []]));
  const tranches = Array.from({ length: holdD }, () => new Map());

  const markEq = (t) => { let eq = cash; for (const [s, p] of pos) { const tl = data.get(s), i = tl.idx.get(t); eq += p.qty * ((i !== undefined ? tl.mkC[i] : p.entry) - p.entry); } return eq; };
  const exec = (sym, dQ, tExec) => {
    const tl = data.get(sym), i0 = tl.idx.get(tExec); if (i0 === undefined || Math.abs(dQ) < 1e-10) return;
    const side = dQ > 0 ? 'BUY' : 'SELL';
    const apply = (px, bps, feeBps, isM) => {
      const not = Math.abs(dQ) * px, spx = dQ > 0 ? px * (1 + bps / 10_000) : px * (1 - bps / 10_000);
      cash -= not * (feeBps / 10_000); totalSlip += not * (bps / 10_000); grossUsd += not; if (isM) mF++; else tF++;
      if (recordBefore && tExec <= recordBefore) fills.push(`${tExec}|${sym}|${dQ.toFixed(6)}|${spx.toFixed(6)}|${feeBps}`);
      const cur = pos.get(sym) || { qty: 0, entry: spx }, nq = cur.qty + dQ;
      if (cur.qty !== 0 && Math.sign(cur.qty) !== Math.sign(dQ)) cash += Math.min(Math.abs(cur.qty), Math.abs(dQ)) * Math.sign(cur.qty) * (spx - cur.entry);
      if (Math.abs(nq) < 1e-10) pos.delete(sym);
      else { const e = (cur.qty === 0 || Math.sign(cur.qty) !== Math.sign(nq)) ? spx : (Math.abs(nq) > Math.abs(cur.qty) ? (cur.entry * Math.abs(cur.qty) + spx * Math.abs(dQ)) / Math.abs(nq) : cur.entry); pos.set(sym, { qty: nq, entry: e }); }
    };
    const mkt = (k) => { const px = tl.o[k]; if (!(px > 0)) return; const bk = Math.max(0, k - 1); const imp = estimateBookImpactBps(Math.abs(dQ) * px, side, { hasBook: Boolean(tl.hasBook[bk]), bid02Usd: tl.bid02[bk], ask02Usd: tl.ask02[bk], bid1Usd: tl.bid1[bk], ask1Usd: tl.ask1[bk], bid5Usd: tl.bid5[bk], ask5Usd: tl.ask5[bk] }); apply(px, imp.totalBps, 5, false); };
    if (mode === 'limit30') {
      const lim = tl.o[i0], thr = side === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      for (let k = i0; k < Math.min(tl.n, i0 + 30); k++) if ((side === 'BUY' && tl.l[k] <= thr) || (side === 'SELL' && tl.h[k] >= thr)) { apply(lim, 0, 2, true); return; }
      mkt(Math.min(tl.n - 1, i0 + 30));
    } else mkt(i0);
  };
  const computeMultiRobz = (pool, key) => {
    const L = pool[0][key].length, hls = [[3, 0.25], [7, 0.50], [21, 0.25]];
    const acc = new Map(pool.map((x) => [x.s, [0, 0, 0]])), den = new Map(pool.map((x) => [x.s, [0, 0, 0]]));
    for (let d = 0; d < Math.min(28, L); d++) {
      const vs = []; for (const x of pool) { const v = x[key][L - 1 - d]; if (Number.isFinite(v)) vs.push([v, x.s]); }
      if (vs.length < 6) continue; const vals = vs.map((x) => x[0]), med = median(vals), mad = Math.max(1e-5, median(vals.map((v) => Math.abs(v - med))) * 1.4826);
      for (const [raw, sym] of vs) {
        const z = Math.max(-4.0, Math.min(4.0, (raw - med) / mad));
        for (let hi = 0; hi < 3; hi++) { const w = Math.pow(Math.exp(-Math.LN2 / hls[hi][0]), d); acc.get(sym)[hi] += w * z; den.get(sym)[hi] += w; }
      }
    }
    return new Map(pool.map((x) => { let s = 0, ws = 0; for (let hi = 0; hi < 3; hi++) { const dv = den.get(x.s)[hi]; if (dv > 0) { s += hls[hi][1] * (acc.get(x.s)[hi] / dv); ws += hls[hi][1]; } } return [x.s, ws > 0 ? s / ws : 0]; }));
  };

  for (let dayT = Date.UTC(2026, 6, 1); dayT <= endTs; dayT += DAY_MS) {
    for (const s of syms) {
      const tl = data.get(s), iA = tl.idx.get(dayT - DAY_MS), iB = tl.idx.get(dayT - MIN_MS);
      let df = 0; for (let hT = dayT - DAY_MS; hT < dayT; hT += HOUR_MS) { const rt = fundMap.get(s)?.get(hT); if (rt !== undefined) df += rt; }
      dailyFund.get(s).push(df);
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
      const tl = data.get(s), iA = tl.idx.get(dayT - DAY_MS), iB = tl.idx.get(dayT - MIN_MS); if (iA === undefined || iB === undefined) continue;
      if (p.qty < 0) {
        const stp = p.entry * 2.00;
        for (let k = iA; k <= iB; k++) if (tl.mkH[k] >= stp) { sStops++; stopSyms.push(s.replace('USDT', '') + 'w'); exec(s, -p.qty, tl.ts[Math.min(tl.n - 1, k + 1)]); break; }
      } else if (p.qty > 0 && tl.mkC[iB] <= p.entry * 0.50) { lStops++; stopSyms.push(s.replace('USDT', '') + 'L'); exec(s, -p.qty, tl.ts[Math.min(tl.n - 1, iB + 1)]); }
    }

    const pool = [];
    for (const s of syms) {
      const cv = dailyCvd.get(s), lv = dailyClv.get(s), cl = dailyC.get(s), hi = dailyH.get(s), qv = dailyQv.get(s), fn = dailyFund.get(s), L = cv.length;
      if (L < 10 || !(cl[L - 1] > 0)) continue;
      const rs = []; for (let u = Math.max(1, L - 14); u < L; u++) if (cl[u - 1] > 0 && cl[u] > 0) rs.push(Math.log(cl[u] / cl[u - 1]));
      const rv = rs.length >= 6 ? Math.max(0.03, std(rs)) : 0.05;
      const pk21 = Math.max(...hi.slice(-21));
      const f7Bps = mean(fn.slice(-7)) * 10_000;
      pool.push({ s, cv, lv, cNow: cl[L - 1], q7: mean(qv.slice(-7)), rv, f7Bps, huggingPeak: pk21 > 0 && cl[L - 1] >= pk21 * 0.95 });
    }
    const zmC = computeMultiRobz(pool, 'cv'), zmL = computeMultiRobz(pool, 'lv');
    const sc = pool.map((x) => ({ ...x, score: 0.85 * zmC.get(x.s) + 0.15 * zmL.get(x.s) })).sort((a, b) => a.score - b.score);
    const slot = Math.floor(dayT / DAY_MS) % holdD, prevSlot = tranches[slot];
    const prevS = new Set([...prevSlot.entries()].filter(([, w]) => w < 0).map(([s]) => s));
    const prevL = new Set([...prevSlot.entries()].filter(([, w]) => w > 0).map(([s]) => s));
    const badS = (x) => { if (bleedS > 0 && x.f7Bps < -bleedS) { vS++; return true; } return false; };
    const badL = (x) => { if (bleedL > 0 && x.f7Bps > bleedL) { vL++; return true; } return false; };
    const sPool = sc.filter((x) => !x.huggingPeak && !badS(x)), lPool = [...sc].reverse().filter((x) => !badL(x));
    const bufK = Math.max(topK + 1, 5);
    let sh, lo;
    if (prevS.size || prevL.size) {
      const kS = sPool.filter((x, i) => prevS.has(x.s) && i < bufK), kL = lPool.filter((x, i) => prevL.has(x.s) && i < bufK);
      const ss = new Set(kS.map((x) => x.s)), ls = new Set(kL.map((x) => x.s));
      sh = [...kS, ...sPool.filter((x) => !ss.has(x.s)).slice(0, Math.max(0, topK - kS.length))].slice(0, topK);
      lo = [...kL, ...lPool.filter((x) => !ls.has(x.s)).slice(0, Math.max(0, topK - kL.length))].slice(0, topK);
    } else { sh = sPool.slice(0, topK); lo = lPool.slice(0, topK); }

    const eq = markEq(dayT - MIN_MS), newSlot = new Map();
    const assign = (list, sign) => {
      const raws = list.map((x) => Math.pow(Math.max(0.1, Math.abs(x.score)), 0.5) * (1 / x.rv) * Math.pow(Math.max(5e6, x.q7) / 1e7, 0.25));
      const sm = raws.reduce((a, b) => a + b, 0);
      if (sm > 0) list.forEach((x, i) => newSlot.set(x.s, sign * 0.5 * (1 / holdD) * (raws[i] / sm)));
    };
    assign(sh, -1); assign(lo, 1); tranches[slot] = newSlot;
    const tgt = new Map(); for (const tr of tranches) for (const [s, w] of tr) tgt.set(s, (tgt.get(s) || 0) + w * eq);
    const ords = [];
    for (const s of new Set([...pos.keys(), ...tgt.keys()])) {
      const tl = data.get(s), ix = tl.idx.get(dayT - MIN_MS), px = ix !== undefined ? tl.c[ix] : 0; if (!(px > 0)) continue;
      const curNot = (pos.get(s)?.qty || 0) * px, tgtNot = tgt.get(s) || 0;
      if (curNot !== 0 && tgtNot !== 0 && Math.abs(tgtNot - curNot) < 0.005 * eq) continue;
      const dq = tgtNot / px - (pos.get(s)?.qty || 0);
      if (Math.abs(dq * px) >= 10) ords.push([s, dq, Math.abs(tgtNot / px) < Math.abs(pos.get(s)?.qty || 0)]);
    }
    ords.sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
    for (const [s, dq] of ords) exec(s, dq, dayT + MIN_MS);
    const eod = markEq(dayT); if (eod > peakEq) peakEq = eod; maxDd = Math.max(maxDd, (peakEq - eod) / peakEq * 100); dayRets.push(eod / prevDayEq - 1); prevDayEq = eod;
  }
  return { rets: dayRets, fills, eq: prevDayEq, dd: maxDd, slipBps: grossUsd ? totalSlip / grossUsd * 1e4 : 0, mPct: (mF + tF) ? mF / (mF + tF) * 100 : 0, sStops, lStops, stopSyms, vS, vL };
}

async function main() {
  const syms = await pickCausalUniverse();
  const data = new Map();
  for (const s of syms) data.set(s, pack(await loadHighFidelitySymbol(s, START_DAY, END_DAY, { includeBook: true })));
  const fundMap = await loadFunding(syms);
  const startTs = Date.UTC(2026, 6, 15), endTs = Date.UTC(2026, 11, 25);

  const cases = [
    ['V2G BASE (NO VETO)',     { bleedS: 0, bleedL: 0 }],
    ['V2G + SHORT >40bp/d',    { bleedS: 40, bleedL: 0 }],
    ['V2G + BOTH  >30bp/d',    { bleedS: 30, bleedL: 30 }],
    ['V2G + BOTH  >40bp/d',    { bleedS: 40, bleedL: 40 }],
    ['V2G + BOTH  >50bp/d',    { bleedS: 50, bleedL: 50 }]
  ];

  console.log('=== PHASE 23B: `BLEED VETO` ON 5.12M REAL `1m` `bookDepth` + `4h/8h` FUNDING ===');
  for (const [init, mode] of [[10_000, 'limit30'], [1_000_000, 'limit30']]) {
    console.log(`\n  --- $${init.toLocaleString()} · ${mode.toUpperCase()} ---`);
    for (const [nm, o] of cases) {
      const a = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: init, mode, topK: 3, holdD: 7, ...o });
      const b = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: init, mode, topK: 2, holdD: 3, ...o });
      const rets = a.rets.map((x, i) => 0.5 * x + 0.5 * b.rets[i]);
      let eq = 1, pk = 1, dd = 0; for (const r of rets) { eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
      const sr = std(rets) > 0 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0;
      console.log(`  ${nm.padEnd(22)} | vS:${String(a.vS + b.vS).padStart(3)} vL:${String(a.vL + b.vL).padStart(3)} | $${(eq * init).toFixed(0).padStart(9)} (+${((eq - 1) * 100).toFixed(1)}%) DD:${dd.toFixed(1)}% SR:${sr.toFixed(2)} mkr:${(0.5 * (a.mPct + b.mPct)).toFixed(1)}% SL:${a.sStops + b.sStops}/L:${a.lStops + b.lStops} [${[...a.stopSyms, ...b.stopSyms].join(',')}]`);
    }
  }

  // Future-poisoning proof on BOTH >40bp/d
  const cut = Date.UTC(2026, 9, 1);
  const clean = runV2G1m(data, syms, fundMap, startTs, endTs, { initialEquity: 100_000, mode: 'limit30', bleedS: 40, bleedL: 40, recordBefore: cut - 2 * DAY_MS });
  const pois = new Map();
  for (const [s, tl] of data) {
    const o = new Float32Array(tl.o), h = new Float32Array(tl.h), l = new Float32Array(tl.l), c = new Float32Array(tl.c), mkC = new Float32Array(tl.mkC), mkH = new Float32Array(tl.mkH);
    for (let i = 0; i < tl.n; i++) if (tl.ts[i] > cut) { o[i] *= 7; h[i] *= 7; l[i] *= 7; c[i] *= 7; mkC[i] *= 7; mkH[i] *= 7; }
    pois.set(s, { ...tl, o, h, l, c, mkC, mkH });
  }
  const pRun = runV2G1m(pois, syms, fundMap, startTs, endTs, { initialEquity: 100_000, mode: 'limit30', bleedS: 40, bleedL: 40, recordBefore: cut - 2 * DAY_MS });
  const ok = clean.fills.length === pRun.fills.length && clean.fills.every((f, i) => f === pRun.fills[i]);
  console.log(`\n  V2G+Bleed40 Poison check: ${ok ? 'PASS' : 'FAIL'} (${clean.fills.length}/${pRun.fills.length} fills byte-identical before 2026-09-29)`);
  console.log('=== PHASE 23B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
