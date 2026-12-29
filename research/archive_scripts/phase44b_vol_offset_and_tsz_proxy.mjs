/**
 * PHASE 44B — ZERO-ML `VOL_OFF` + `KD` AUDIT (`156,480` `1m` ORDERS) & `TSZ_REL` vs `ADV` PROXY CHECK (`7Y`)!
 *
 * Tests two falsifiable questions:
 *   1. Does `rv30`-scaled passive offset (`5 bp` calm -> `10 bp` volatile) beat static `+5 bp` in BOTH `H1` and `H2`?
 *      And does `KNIFE_DODGE` actually help or hurt across `156,480` `4h` bars vs `00:01Z`-only bars?
 *   2. Is `TSZ_REL` (`cvd * log(1+tsz/medTsz)`) genuine institutional clip-size alpha, or just `cvd * log(1+qv/medQv)`?
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const P1D_697 = path.join(BASE, 'frontier_data', 'all697_perp_1d');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * q)))]; };

function simExec(fr, i0, sd, sz, offBps, b02, kd = false) {
  const refPx = fr[i0].o;
  const doSlice = sz > 0.05 * b02;
  const slices = doSlice ? Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02)))) : 1;
  const wins = doSlice ? [25] : [30, 30, 60];
  const part = sz / slices; let cost = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    let cur = Math.min(fr.length - 30, i0 + s * 5), rem = part, kdDone = false;
    for (const w of wins) {
      if (rem <= 1) break;
      const basePx = fr[cur].o; if (!(basePx > 0)) break;
      const fp = fr[Math.max(0, cur - 1)], fp5 = fr[Math.max(0, cur - 6)];
      let eff = offBps;
      if (kd && !kdDone) {
        const dS = sd === 'BUY' ? 1 : -1;
        const bN = sd === 'BUY' ? (fp.bid02Usd || 0) : (fp.ask02Usd || 0);
        const bP = sd === 'BUY' ? (fp5.bid02Usd || 0) : (fp5.ask02Usd || 0);
        if (dS * (fp.takerImb1m || 0) <= -0.55 && bP > 0 && ((bN - bP) / bP) * 100 <= -15) { eff += 15; kdDone = true; }
      }
      const lim = sd === 'BUY' ? basePx * (1 - eff / 10_000) : basePx * (1 + eff / 10_000);
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const end = Math.min(fr.length - (doSlice ? 2 : 35), cur + w);
      for (let k = cur; k < end && rem > 1; k++) {
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        const qv = f.qv || 0, tbq = f.tbq || 0;
        let av = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + cumPerm + 2.0); rem -= t; }
      }
      cur = end;
    }
    if (rem > 1) {
      if (doSlice) {
        const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
        cost += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000) + cumPerm + imp.totalBps + 5.0);
        cumPerm += 0.35 * imp.impactBps;
      } else {
        const tp = rem / 6; let pm = 0;
        for (let t = 0; t < 6; t++) {
          const k = Math.min(fr.length - 2, cur + t * 5);
          const imp = estimateBookImpactBps(tp, sd, fr[Math.max(0, k - 1)]);
          cost += tp * (((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000) + pm + imp.totalBps + 5.0);
          pm += 0.35 * imp.impactBps;
        }
      }
    }
  }
  return cost / sz;
}

async function runExecCheck() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_697)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_697, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const syms = [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
  const startTs = Date.UTC(2026, 6, 15), h1End = Date.UTC(2026, 9, 4), h2Start = Date.UTC(2026, 9, 5);
  const rows = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1End && f.ts < h2Start)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)], is00 = d.getUTCHours() === 0;
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          rows.push({
            h1: f.ts < h1End, is00, sz, rv30,
            c5: simExec(fr, i, sd, sz, 5, b02, false),
            c5kd: simExec(fr, i, sd, sz, 5, b02, true),
            c10: simExec(fr, i, sd, sz, 10, b02, false),
            c15: simExec(fr, i, sd, sz, 15, b02, false),
            c0: simExec(fr, i, sd, sz, 0, b02, false)
          });
        }
      }
    }
  }
  console.log(`=== [1] EXEC OFFSET & KD AUDIT (${rows.length} orders, H1 / H2 / 00:01Z) ===`);
  const rep = (nm, fn) => {
    const a = rows.map(fn), h1 = rows.filter(r=>r.h1).map(fn), h2 = rows.filter(r=>!r.h1).map(fn), z0 = rows.filter(r=>r.is00).map(fn);
    console.log(`  ${nm.padEnd(26)} | ALL=${mean(a).toFixed(2)} (P95:${pct(a,0.95).toFixed(1)}) | H1=${mean(h1).toFixed(2)} | H2=${mean(h2).toFixed(2)} | 00Z=${mean(z0).toFixed(2)}`);
  };
  rep('ADAPT +0 bp', r => r.c0);
  rep('ADAPT +5 bp (no KD)', r => r.c5);
  rep('ADAPT +5 bp + KD (live)', r => r.c5kd);
  rep('ADAPT +10 bp', r => r.c10);
  rep('ADAPT +15 bp', r => r.c15);
  for (const T of [10, 15, 20, 30]) {
    rep(`VOL_OFF(rv>=${T}?10:5)`, r => r.rv30 >= T ? r.c10 : r.c5);
    rep(`VOL_OFF(rv>=${T}?15:5)`, r => r.rv30 >= T ? r.c15 : r.c5);
    rep(`VOL_OFF(rv>=${T}?10:0)`, r => r.rv30 >= T ? r.c10 : r.c0);
  }
  rep('VOL_3TIER(5/10/15 @15/30)', r => r.rv30 >= 30 ? r.c15 : (r.rv30 >= 15 ? r.c10 : r.c5));
  console.log('  By clip ($1k/$10k/$50k/$100k) — +5 vs +5KD vs VOL(rv>=15?10:5):');
  for (const sz of [1_000, 10_000, 50_000, 100_000]) {
    const sub = rows.filter(r=>r.sz===sz);
    console.log(`    $${String(sz/1000).padStart(3)}k | +5:${mean(sub.map(r=>r.c5)).toFixed(2)} | +5KD:${mean(sub.map(r=>r.c5kd)).toFixed(2)} | VOL15:${mean(sub.map(r=>r.rv30>=15?r.c10:r.c5)).toFixed(2)} | +10:${mean(sub.map(r=>r.c10)).toFixed(2)} | P95(+5/${'VOL15'}):${pct(sub.map(r=>r.c5),0.95).toFixed(0)}/${pct(sub.map(r=>r.rv30>=15?r.c10:r.c5),0.95).toFixed(0)}`);
  }
}

async function runTszProxyCheck() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {};
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN, tsz: r[6] > 0 ? r[5] / r[6] : NaN };
      daySet.add(dk);
    }
    perp[s] = dm;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const medTsz = days.map((dk) => { const a = symsAll.map((s) => perp[s][dk]?.tsz).filter((v) => v > 0); return a.length >= 10 ? Math.max(10, medOf(a)) : 500; });
  const medQv = days.map((dk) => { const a = symsAll.map((s) => perp[s][dk]?.qv).filter((v) => v > 0); return a.length >= 10 ? Math.max(1e5, medOf(a)) : 5e6; });
  const pools = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], cands = [];
    for (const s of symsAll) { const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue; let q = 0, n = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { q += rk.qv; n++; } } if (n >= 5) cands.push([q / n, s]); }
    cands.sort((a, b) => b[0] - a[0]); pools[di] = cands.slice(0, 75);
  }
  const buildZ = (fn) => {
    const out = new Array(days.length).fill(null);
    for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
      const top = pools[di] || pools[startIdx] || [], vals = [];
      for (const [, s] of top) { const v = fn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
      if (vals.length < 8) continue;
      const raw = vals.map((x) => x[0]), med = medOf(raw), mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      const m = new Map(); for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad))); out[di] = m;
    }
    return out;
  };
  const evalM = (zMap, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zMap[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };
  const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
  const run = (nm, fn, advPow = 0.25) => {
    const zP = buildZ(fn); let eq = 10_000, pk = 10_000, dd = 0; const rets = [], slots = Array.from({ length: 7 }, () => []);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], nextDk = days[di + 1], top = pools[di] || [], eqStart = eq, sc = [];
      for (const [qv7, s] of top) {
        let z = evalM(zP, s, di); if (!Number.isFinite(z)) continue;
        const cz = evalM(zClv, s, di); if (Number.isFinite(cz)) z = 0.85 * z + 0.15 * cz;
        const cs = []; let pk21 = 0; for (let k = Math.max(0, di - 20); k <= di; k++) { const rk = perp[s][days[k]]; if (rk?.c > 0) cs.push(rk.c); if (rk?.h > pk21) pk21 = rk.h; }
        sc.push({ s, z, rv: computeRv20Pct(cs, 3.0), qv7, hug: pk21 > 0 && (perp[s][dk]?.c || 0) >= pk21 * 0.95 });
      }
      if (sc.length >= 12) {
        sc.sort((a, b) => a.z - b.z); const k = Math.max(2, Math.floor(sc.length * 0.15)), slot = di % 7, prev = slots[slot], cap = eq / 7;
        const assign = (arr, sign) => { const rw = arr.map((x) => Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5) * (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, advPow)); const tot = rw.reduce((p, q) => p + q, 0); return arr.map((x, idx) => ({ s: x.s, sign, notional: cap * 0.5 * (rw[idx] / tot) })); };
        const nxt = [...assign(sc.slice(-k).reverse(), 1), ...assign(sc.filter((x) => !x.hug).slice(0, k), -1)];
        const pM = new Map(prev.map((l) => [l.s, l.sign * l.notional])), nM = new Map(nxt.map((l) => [l.s, l.sign * l.notional]));
        let turn = 0; for (const sy of new Set([...pM.keys(), ...nM.keys()])) turn += Math.abs((nM.get(sy) || 0) - (pM.get(sy) || 0));
        eq -= turn * (7 / 10_000); slots[slot] = nxt;
      }
      let pnl = 0;
      for (const sl of slots) { const keep = []; for (const l of sl) { const d0 = perp[l.s][dk], d1 = perp[l.s][nextDk]; if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; } let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c), st = false; if (l.sign < 0 && d1.h >= d0.c * 2.0) { ret = -1; st = true; } else if (l.sign > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; st = true; } pnl += l.notional * ret - l.sign * l.notional * (fund[l.s]?.[nextDk] || 0); if (!st) keep.push(l); } sl.length = 0; sl.push(...keep); }
      eq = Math.max(1, eq + pnl); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); rets.push(eq / eqStart - 1);
    }
    const h = Math.floor(rets.length / 2), srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
    console.log(`  ${nm.padEnd(28)} | $${Math.round(eq).toLocaleString().padStart(7)} DD ${(dd*100).toFixed(1)}% SR ${srOf(rets).toFixed(2)} (${srOf(rets.slice(0,h)).toFixed(2)}/${srOf(rets.slice(h)).toFixed(2)})`);
  };
  console.log('\n=== [2] TSZ_REL PROXY CHECK (IS IT JUST LIQUIDITY/VOLUME TILT?) ===');
  run('V2G (adv^0.25)', (s, di) => perp[s][days[di]]?.cvd ?? NaN, 0.25);
  run('V2G (adv^0.50)', (s, di) => perp[s][days[di]]?.cvd ?? NaN, 0.50);
  run('V2G (adv^0.75)', (s, di) => perp[s][days[di]]?.cvd ?? NaN, 0.75);
  run('ADV_TILT (cvd*log qv/medQv)', (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.qv > 0 ? r.cvd * Math.log(1 + r.qv / medQv[di]) : NaN; }, 0.25);
  run('TSZ_REL (cvd*log tsz/medTsz)', (s, di) => { const r = perp[s][days[di]]; return r && Number.isFinite(r.cvd) && r.tsz > 0 ? r.cvd * Math.log(1 + r.tsz / medTsz[di]) : NaN; }, 0.25);
  console.log('=== PHASE 44B DONE ===');
}

await runExecCheck();
await runTszProxyCheck();
