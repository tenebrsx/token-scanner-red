/**
 * PHASE 137 — `8-HOUR` (`00Z / 08Z / 16Z`) SETTLEMENT REBALANCING vs `24-HOUR` DAILY
 *             + `EVENT-TRIGGERED 8H` + `FUNDING-INTERVAL COMPRESSION` (4h / 1h switches!)
 *             + `EXACT` `1h` (`2021–2024`, 4.0Y) & `15m→8h` (`2025-07 → 2026-06`, 1.0Y) = `5.0Y`!
 *
 * ZERO lookahead:
 *   - All funding features (`f8`, `f24`, `f7d`, `fChg`, `fAccel`, `intH`) use ONLY `ts < t0`.
 *   - All `mega_7y/1d` features (`cvd3`, `cvd7`, `cvd14`, `qv7`, `rv20`, `r28`, `r1`, `clv3`)
 *     use ONLY completed UTC days strictly BEFORE `floor(t0 / DAY) * DAY`.
 *   - `1h` / `15m` returns use `next block open` (fallback last bar close) with exact fees.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, H8 = 8 * 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

function metrics(rs, periodsPerYr = 1095) {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (periodsPerYr / rs.length) - 1) * 100;
  const mu = mean(rs), sd = std(rs), sr = sd > 0 ? (mu / sd) * Math.sqrt(periodsPerYr) : 0;
  return { e, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0 };
}

// 1. Load pure mega_7y 1d (for strictly causal prior-day CVD, qv7, rv20, r28, r1, clv3) + mega_7y funding (exact timestamps!)
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(); // sym -> Map(dayMs -> {o,h,l,c,qv,tbq})
const fundRaw = new Map(); // sym -> sorted [{ts, r}]
const fundDay = new Map(); // sym -> Map(dayMs -> sum)
const fund8h = new Map();  // sym -> Map(h8Ms -> sum in [h8Ms, h8Ms+H8))
const fundCntDay = new Map(); // sym -> Map(dayMs -> count of settlements!)

for (const f of p1Files) {
  const sym = f.replace('.json', '');
  const arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map();
  for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f));
  const f8 = new Map(), fd = new Map(), fc = new Map(), seen = new Set(), clean = [];
  if (Array.isArray(rf)) {
    for (const e of rf) {
      const ts = +e[0], r = +e[1];
      if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue;
      seen.add(ts);
      clean.push({ ts, r });
      // Bucket to exact 8h window [b, b+H8)
      const b8 = Math.floor(ts / H8) * H8;
      f8.set(b8, (f8.get(b8) || 0) + r);
      const bd = Math.floor(ts / DAY) * DAY;
      fd.set(bd, (fd.get(bd) || 0) + r);
      fc.set(bd, (fc.get(bd) || 0) + 1);
    }
  }
  fundRaw.set(sym, clean);
  fund8h.set(sym, f8);
  fundDay.set(sym, fd);
  fundCntDay.set(sym, fc);
}

// 2. Load 8h price blocks from archive_2021_2024_1h (2021–2024) and token_scanner_2025_h2 + 2026_h1 (2025-07 → 2026-06)
function aggTo8h(bars, bMap) {
  for (const r of bars) {
    const ts = +r[0], o = +r[1], c = +r[4];
    if (!(ts > 0 && o > 0 && c > 0)) continue;
    const bk = Math.floor(ts / H8) * H8;
    const ex = bMap.get(bk);
    if (!ex) bMap.set(bk, { o, c, t0: ts, t1: ts });
    else {
      if (ts < ex.t0) { ex.t0 = ts; ex.o = o; }
      if (ts >= ex.t1) { ex.t1 = ts; ex.c = c; }
    }
  }
}

async function loadBlocks(label, loader) {
  const b8BySym = new Map();
  const timeSet = new Set();
  await loader(b8BySym, timeSet);
  const times = [...timeSet].sort((a, b) => a - b);
  return { label, b8BySym, times };
}

const era21 = await loadBlocks('2021-2024 (1h->8h)', async (b8BySym, timeSet) => {
  const dir = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json') && dayMap.has(f.replace('.json', '')));
  for (const f of files) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dir, f));
    if (!Array.isArray(kl) || kl.length < 180) continue;
    const mp = new Map(); aggTo8h(kl, mp);
    for (const t of mp.keys()) if (t >= Date.UTC(2021, 0, 1) && t <= Date.UTC(2024, 11, 31, 16)) timeSet.add(t);
    b8BySym.set(sym, mp);
  }
});

const era25 = await loadBlocks('2025-07->2026-06 (15m->8h)', async (b8BySym, timeSet) => {
  const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m');
  const d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m');
  const s1 = new Set((await fs.readdir(d1)).filter((f) => f.endsWith('.json')));
  const s2 = new Set((await fs.readdir(d2)).filter((f) => f.endsWith('.json')));
  const all = [...new Set([...s1, ...s2])].filter((f) => dayMap.has(f.replace('.json', '')));
  for (const f of all) {
    const sym = f.replace('.json', ''), mp = new Map();
    if (s1.has(f)) { const kl = await readJson(path.join(d1, f)); if (Array.isArray(kl)) aggTo8h(kl, mp); }
    if (s2.has(f)) { const kl = await readJson(path.join(d2, f)); if (Array.isArray(kl)) aggTo8h(kl, mp); }
    if (mp.size < 90) continue;
    for (const t of mp.keys()) if (t >= Date.UTC(2025, 6, 1) && t <= Date.UTC(2026, 5, 29, 8)) timeSet.add(t);
    b8BySym.set(sym, mp);
  }
});

console.log(`Loaded 8h eras: [${era21.label}: ${era21.b8BySym.size} syms, ${era21.times.length} 8h bars], [${era25.label}: ${era25.b8BySym.size} syms, ${era25.times.length} 8h bars]`);

// Cache strictly causal daily features by (sym, dayMs) so 8h blocks share day stats cleanly!
const dailyFeatCache = new Map();
function getDailyFeat(sym, dayMs) {
  const k = `${sym}|${dayMs}`;
  if (dailyFeatCache.has(k)) return dailyFeatCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), fc = fundCntDay.get(sym);
  if (!dm) { dailyFeatCache.set(k, null); return null; }
  const yb = dm.get(dayMs - DAY);
  if (!yb || yb.qv < 3e6) { dailyFeatCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0, f7 = 0, nf7 = 0, clv3 = 0, cnt1 = fc?.get(dayMs - DAY) || 3;
  const cs = [];
  for (let i = 28; i >= 1; i--) {
    const hd = dayMs - i * DAY, b = dm.get(hd); if (!b) continue;
    cs.push(b.c);
    const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
    const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
    const fv = fd?.get(hd);
    if (i <= 3) { c3 += cv; n3++; clv3 += cl; }
    if (i <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; if (fv !== undefined) { f7 += fv; nf7++; } }
    if (i <= 14) { c14 += cv; n14++; }
  }
  const f1d = fd?.get(dayMs - DAY);
  if (cs.length < 18 || f1d === undefined) { dailyFeatCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn);
  if (qAvg < 25e6) { dailyFeatCache.set(k, null); return null; }
  const n = cs.length, rets = [];
  for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const f7a = nf7 ? f7 / nf7 : f1d;
  const out = {
    qv7: qAvg, rv20: Math.max(0.03, std(rets)),
    f1d, f7a, fChgD: f1d - f7a,
    c3: c3 / Math.max(1, n3), c7: c7 / Math.max(1, n7), c14: c14 / Math.max(1, n14),
    r28: (cs[n - 1] - cs[0]) / Math.max(1e-12, cs[0]),
    r1: (cs[n - 1] - cs[Math.max(0, n - 2)]) / Math.max(1e-12, cs[Math.max(0, n - 2)]),
    clv3: clv3 / 3,
    isAccelInt: cnt1 > 3 ? 1 : 0, // strictly prior day settlement frequency > 3/d (4h or 1h)!
  };
  dailyFeatCache.set(k, out);
  return out;
}

function buildEraUnivs(era) {
  const syms = [...era.b8BySym.keys()];
  const univs = [];
  for (let ti = 0; ti < era.times.length; ti++) {
    const t0 = era.times[ti], dayMs = Math.floor(t0 / DAY) * DAY, pool = [];
    for (const sym of syms) {
      const df = getDailyFeat(sym, dayMs); if (!df) continue;
      const bMap = era.b8BySym.get(sym), curB = bMap.get(t0), nxtB = bMap.get(t0 + H8);
      if (!curB || !(curB.o > 0)) continue;
      const exPx = nxtB && nxtB.o > 0 ? nxtB.o : curB.c;
      const ret8 = clamp((exPx - curB.o) / curB.o, -0.35, 0.60);
      const fNow = fund8h.get(sym)?.get(t0) || 0; // paid during [t0, t0+H8)
      // Strictly causal funding PRIOR to t0!
      const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
      const f8p2 = fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3;
      const f8p3 = fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3;
      const f24Roll = f8p1 + f8p2 + f8p3;
      const prevB = bMap.get(t0 - H8);
      const r8p = prevB && prevB.o > 0 ? clamp((curB.o - prevB.o) / prevB.o, -0.35, 0.60) : 0;
      pool.push({ sym, ...df, ret8, fNow, f8p1, f24Roll, fAccel8: f8p1 - f24Roll / 3, r8p });
    }
    pool.sort((a, b) => b.qv7 - a.qv7);
    const top = pool.slice(0, 75);
    const zArr = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
    const zf1d = zArr(top.map((x) => x.f1d)), zf24 = zArr(top.map((x) => x.f24Roll)), zf8 = zArr(top.map((x) => x.f8p1));
    const zf7 = zArr(top.map((x) => x.f7a)), zfChgD = zArr(top.map((x) => x.fChgD)), zfChgR = zArr(top.map((x) => x.f24Roll - x.f7a));
    const zc3 = zArr(top.map((x) => x.c3)), zc7 = zArr(top.map((x) => x.c7)), zc14 = zArr(top.map((x) => x.c14));
    const zr28 = zArr(top.map((x) => x.r28)), zr1 = zArr(top.map((x) => x.r1)), zclv = zArr(top.map((x) => x.clv3));
    const zfAcc = zArr(top.map((x) => x.fAccel8)), zr8 = zArr(top.map((x) => x.r8p));
    for (let i = 0; i < top.length; i++) {
      // 24h-anchored scores (compare 24h rebal vs 8h rolling!)
      top[i].m5_d = -(zf1d[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      top[i].m5_roll24 = -(zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      top[i].m5_f8 = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      top[i].m5_f8only = -(zf8[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      top[i].eq6_d = -zf7[i] - zfChgD[i] + 0.5 * zc7[i] + 0.5 * zr28[i] - 0.25 * zr1[i] + 0.25 * zclv[i];
      top[i].eq6_r = -zf7[i] - zfChgR[i] + 0.5 * zc7[i] + 0.5 * zr28[i] - 0.25 * zr1[i] + 0.25 * zclv[i];
      top[i].eq6_f8 = -zf7[i] - zfChgR[i] - 0.35 * zfAcc[i] + 0.5 * zc7[i] + 0.5 * zr28[i] - 0.25 * zr8[i] + 0.25 * zclv[i];
      top[i].eq6_d_noInt = top[i].isAccelInt ? top[i].eq6_d * 0.5 : top[i].eq6_d;
    }
    const hour = new Date(t0).getUTCHours();
    univs.push({ t0, hour, map: new Map(top.map((x) => [x.sym, x])), top });
  }
  return univs;
}

function run8hSim(univs, scoreKey, { mode = '24h', trDays = 5, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5, skip4h1h = false, eventJump = 0, missFirst8h = false } = {}) {
  const nSlots = mode === '24h' ? trDays : trDays * 3;
  const slots = Array.from({ length: nSlots }, () => new Map());
  const rs = [];
  let sumTo = 0, rebalCnt = 0;
  for (let ti = 0; ti < univs.length; ti++) {
    const { hour, top, map } = univs[ti];
    const shouldRebal = mode === '24h' ? hour === 0 : true;
    let to = 0;
    if (shouldRebal) {
      const slot = mode === '24h' ? (Math.floor(ti / 3) % nSlots) : (ti % nSlots);
      const prev = slots[slot], nxt = new Map();
      const cand = skip4h1h ? top.filter((x) => !x.isAccelInt) : top;
      const allowUpdate = eventJump <= 0 || hour === 0;
      if (allowUpdate && cand.length >= 10) {
        const ranked = [...cand].sort((a, b) => b[scoreKey] - a[scoreKey]);
        const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
        const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
        const longs = [], shorts = [];
        for (const p of prev.values()) { const o = cand.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
        for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
        for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
        const wtOf = (x) => (convPow > 0 ? Math.max(0.1, Math.abs(x[scoreKey])) ** convPow : 1) / x.rv20;
        const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
        for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / nSlots) * (wtOf(x) / lS) });
        for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / nSlots) * (wtOf(x) / sS) });
        for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0));
        for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
        slots[slot] = nxt; rebalCnt++;
      } else if (eventJump > 0 && hour !== 0) {
        // Event-triggered intradaily flip ONLY if a held position's funding reverses strongly past eventJump!
        let changed = false;
        for (let s = 0; s < nSlots; s++) {
          const cur = slots[s];
          for (const [k2, v] of [...cur.entries()]) {
            const x = map.get(v.sym); if (!x) continue;
            if ((v.side === 1 && x.f8p1 > eventJump) || (v.side === -1 && x.f8p1 < -eventJump)) {
              to += v.w; cur.delete(k2); changed = true;
            }
          }
        }
        if (changed) rebalCnt++;
      }
    }
    sumTo += to;
    let r8 = -to * fee;
    for (let s = 0; s < nSlots; s++) {
      for (const p of slots[s].values()) {
        const x = map.get(p.sym); if (!x) continue;
        // Miss 00Z funding test (realistic if bot fires 1 minute late at 00:01Z)
        const fPay = (missFirst8h && hour === 0) ? 0 : x.fNow;
        r8 += p.w * (p.side * x.ret8 - p.side * fPay);
      }
    }
    rs.push(r8);
  }
  return { rs, toPerDay: (sumTo / univs.length) * 3 };
}

function showRow(lbl, r21, r25) {
  const m21 = metrics(r21.rs, 1095), m25 = metrics(r25.rs, 1095), mAll = metrics([...r21.rs, ...r25.rs], 1095);
  console.log(`  ${lbl.padEnd(34)} | TO:${(r21.toPerDay * 100).toFixed(0).padStart(3)}%/d | 21-24: $${m21.e.toFixed(0).padStart(6)} ${m21.cagr.toFixed(0).padStart(3)}% DD${m21.dd.toFixed(1).padStart(4)}% SR${m21.sr.toFixed(2).padStart(5)} | 25-26: $${m25.e.toFixed(0).padStart(6)} ${m25.cagr.toFixed(0).padStart(3)}% DD${m25.dd.toFixed(1).padStart(4)}% SR${m25.sr.toFixed(2).padStart(5)} | 5Y: $${mAll.e.toFixed(0).padStart(7)} SR${mAll.sr.toFixed(2).padStart(5)}`);
}

const u21 = buildEraUnivs(era21), u25 = buildEraUnivs(era25);

console.log('\n=== PHASE 137A: `24h` vs `8h` SETTLEMENT REBALANCING (`7 bp` taker, **100% UNCAPPED**, `$25M` FLOOR!) ===');
showRow('M5  24h tr=5  (7bp)', run8hSim(u21, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007 }));
showRow('M5  24h tr=5  (miss 00Z!)', run8hSim(u21, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007, missFirst8h: true }), run8hSim(u25, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007, missFirst8h: true }));
showRow('M5  8h tr=5d  (roll24, 7bp)', run8hSim(u21, 'm5_roll24', { mode: '8h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'm5_roll24', { mode: '8h', trDays: 5, fee: 0.0007 }));
showRow('M5  8h tr=5d  (f8+f24, 7bp)', run8hSim(u21, 'm5_f8', { mode: '8h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'm5_f8', { mode: '8h', trDays: 5, fee: 0.0007 }));
showRow('M5  8h tr=5d  (f8 only, 7bp)', run8hSim(u21, 'm5_f8only', { mode: '8h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'm5_f8only', { mode: '8h', trDays: 5, fee: 0.0007 }));
showRow('M5  8h tr=2d  (f8+f24, 7bp)', run8hSim(u21, 'm5_f8', { mode: '8h', trDays: 2, fee: 0.0007 }), run8hSim(u25, 'm5_f8', { mode: '8h', trDays: 2, fee: 0.0007 }));
showRow('M5  8h tr=1d  (f8+f24, 7bp)', run8hSim(u21, 'm5_f8', { mode: '8h', trDays: 1, fee: 0.0007 }), run8hSim(u25, 'm5_f8', { mode: '8h', trDays: 1, fee: 0.0007 }));
showRow('M5  8h tr=5d  (f8+f24, 3bp MKR)', run8hSim(u21, 'm5_f8', { mode: '8h', trDays: 5, fee: 0.0003 }), run8hSim(u25, 'm5_f8', { mode: '8h', trDays: 5, fee: 0.0003 }));
showRow('M5  8h tr=2d  (f8+f24, 3bp MKR)', run8hSim(u21, 'm5_f8', { mode: '8h', trDays: 2, fee: 0.0003 }), run8hSim(u25, 'm5_f8', { mode: '8h', trDays: 2, fee: 0.0003 }));
showRow('M5  24h tr=5  (3bp MKR!)', run8hSim(u21, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0003 }), run8hSim(u25, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0003 }));
showRow('M5  24h tr=5  + 8h EV(0.05%)', run8hSim(u21, 'm5_d', { mode: '8h', trDays: 5, fee: 0.0007, eventJump: 0.0005 }), run8hSim(u25, 'm5_d', { mode: '8h', trDays: 5, fee: 0.0007, eventJump: 0.0005 }));
showRow('M5  24h tr=5  SKIP 4h/1h coins', run8hSim(u21, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007, skip4h1h: true }), run8hSim(u25, 'm5_d', { mode: '24h', trDays: 5, fee: 0.0007, skip4h1h: true }));

console.log('\n=== PHASE 137B: `EQ6` `24h` vs `8h` SETTLEMENT REBALANCING ===');
showRow('EQ6 24h tr=5  (7bp)', run8hSim(u21, 'eq6_d', { mode: '24h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'eq6_d', { mode: '24h', trDays: 5, fee: 0.0007 }));
showRow('EQ6 8h tr=5d  (roll24, 7bp)', run8hSim(u21, 'eq6_r', { mode: '8h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'eq6_r', { mode: '8h', trDays: 5, fee: 0.0007 }));
showRow('EQ6 8h tr=5d  (f8+r8, 7bp)', run8hSim(u21, 'eq6_f8', { mode: '8h', trDays: 5, fee: 0.0007 }), run8hSim(u25, 'eq6_f8', { mode: '8h', trDays: 5, fee: 0.0007 }));
showRow('EQ6 8h tr=2d  (f8+r8, 3bp MKR)', run8hSim(u21, 'eq6_f8', { mode: '8h', trDays: 2, fee: 0.0003 }), run8hSim(u25, 'eq6_f8', { mode: '8h', trDays: 2, fee: 0.0003 }));
showRow('EQ6 8h tr=5d  (f8+r8, 3bp MKR)', run8hSim(u21, 'eq6_f8', { mode: '8h', trDays: 5, fee: 0.0003 }), run8hSim(u25, 'eq6_f8', { mode: '8h', trDays: 5, fee: 0.0003 }));
showRow('EQ6 24h tr=5  SKIP 4h/1h coins', run8hSim(u21, 'eq6_d', { mode: '24h', trDays: 5, fee: 0.0007, skip4h1h: true }), run8hSim(u25, 'eq6_d', { mode: '24h', trDays: 5, fee: 0.0007, skip4h1h: true }));

// Settlement-interval compression diagnostic (strictly causal t-1 cnt1 > 3 vs == 3!)
console.log('\n=== PHASE 137C: `4h / 1h` ACCELERATED SETTLEMENT DIAGNOSTIC (strictly causal `t-1`!) ===');
for (const era of [['2021-2024', u21], ['2025-26', u25]]) {
  let accN = 0, accR = 0, accF = 0, nrmN = 0, nrmR = 0, nrmF = 0;
  for (const { top } of era[1]) for (const x of top) {
    if (x.isAccelInt) { accN++; accR += x.ret8; accF += x.fNow; } else { nrmN++; nrmR += x.ret8; nrmF += x.fNow; }
  }
  console.log(`  ${era[0]}: NORMAL 8h (n=${nrmN}) avg ret8=${(nrmR / Math.max(1, nrmN) * 10000).toFixed(2)}bp, f8=${(nrmF / Math.max(1, nrmN) * 10000).toFixed(2)}bp | ACCEL 4h/1h (n=${accN}) avg ret8=${(accR / Math.max(1, accN) * 10000).toFixed(2)}bp, f8=${(accF / Math.max(1, accN) * 10000).toFixed(2)}bp`);
}
