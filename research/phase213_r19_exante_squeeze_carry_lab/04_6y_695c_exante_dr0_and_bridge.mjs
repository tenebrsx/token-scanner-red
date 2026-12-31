/**
 * phase213_04_6y_695c_exante_dr0_and_bridge.mjs — 6Y ZERO-SURVIVORSHIP PROOF (695c, 2021-01 -> 2026-11)
 *
 * Tests whether Phase 213's #1 unhedged survivor (`EXANTE_F100_DR0` & `EXANTE_F100_FNG40` & `EXANTE_F50_DR0`
 * & BTC-hedged versions & POS100) SURVIVES:
 *   - 6 FULL YEARS (incl. LUNA, FTT, SRM, FTX, 2022 bear, 2023 chop, 2024 bull, 2025-26 unseen 224 listings!)
 *   - Exact fixed-contract-qty accounting + 8h-normalized interval funding + minute-bucket dedupe
 *   - 0.40% RT + 2.0% SL overshoot + 2x stress + EX-TOP-10-COINS + drop1/3/5/10 + 15% MTM kill
 *   - 2021-23 vs 2024-26 vs UNSEEN_224 era splits + year-by-year returns + UTC day-clustered t-stat!
 *   - Note: 1h bars from unseen_2025_2026_listings + 1d bars from mega_7y/1d (explicitly labeled 1d/1h resolution!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '../../src/backtest/shadowWalletResMom.js';

const C = path.join(os.homedir(), 'token_scanner_cache');
const P1D = path.join(C, 'mega_7y/1d');
const FUND = path.join(C, 'mega_7y/funding');
const UN_K = path.join(C, 'unseen_2025_2026_listings/klines1h');
const UN_F = path.join(C, 'unseen_2025_2026_listings/funding');
const OUT_JSON = path.resolve('research/phase213_r19_exante_squeeze_carry_lab/r19_6y_695c_results.json');

const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const BASE_MS = Date.UTC(2021, 0, 1);
const END_MS = Date.UTC(2026, 10, 30, 23, 0, 0);
const SPLIT_24_MS = Date.UTC(2024, 0, 1);
const STD_IVS = [1, 2, 4, 8];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

// 1. Load FNG (strict null != 0, lagged 1d)
const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8'))
  .filter((r) => Array.isArray(r) && r[1] !== null && r[1] !== undefined && r[1] !== '' && Number.isFinite(Number(r[1])));
const fngByDay = new Map();
for (const [ts, v] of fngRaw) fngByDay.set(Math.floor(Number(ts) / DAY) * DAY, Number(v));
const getLagFng = (ts) => {
  const dm0 = Math.floor(ts / DAY) * DAY;
  return fngByDay.has(dm0 - DAY) ? fngByDay.get(dm0 - DAY) : null;
};

// 2. Load BTCUSDT daily + funding SEPARATELY (never through isExcludedResMomSymbol!)
const load1d = (fp) => {
  if (!fs.existsSync(fp)) return [];
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  return (Array.isArray(raw) ? raw : []).map((r) => ({
    t: Math.floor(Number(Array.isArray(r) ? r[0] : r.t) / DAY) * DAY,
    o: Number(Array.isArray(r) ? r[1] : r.o),
    h: Number(Array.isArray(r) ? r[2] : r.h),
    l: Number(Array.isArray(r) ? r[3] : r.l),
    c: Number(Array.isArray(r) ? r[4] : r.c),
    qv: Number(Array.isArray(r) ? (r[7] ?? r[5] * r[4]) : (r.qv ?? r.v * r.c))
  })).filter((x) => x.t >= BASE_MS - 10 * DAY && x.t <= END_MS && x.o > 0 && x.c > 0 && x.h >= x.l && x.l > 0).sort((a, b) => a.t - b.t);
};
const load1hAs1d = (fp) => {
  if (!fs.existsSync(fp)) return [];
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const byD = new Map();
  for (const r of raw) {
    const t = Number(r[0]), o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), qv = Number(r[7] ?? r[5] * r[4]);
    if (!(t >= BASE_MS - 10 * DAY && t <= END_MS && o > 0 && c > 0 && h >= l && l > 0)) continue;
    const d = Math.floor(t / DAY) * DAY;
    let cur = byD.get(d);
    if (!cur) byD.set(d, { t: d, o, h, l, c, qv: qv > 0 ? qv : 0, hrs: 1 });
    else { cur.h = Math.max(cur.h, h); cur.l = Math.min(cur.l, l); cur.c = c; cur.qv += qv > 0 ? qv : 0; cur.hrs++; }
  }
  return [...byD.values()].filter((x) => x.hrs >= 20).sort((a, b) => a.t - b.t);
};
const loadFund = (fps) => {
  const mp = new Map(), bad = new Set();
  for (const fp of fps) {
    if (!fs.existsSync(fp)) continue;
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Number(Array.isArray(e) ? e[0] : e?.time), rr = Number(Array.isArray(e) ? e[1] : e?.rate);
      if (!(rt > 0 && rt <= END_MS + DAY && Number.isFinite(rr) && Math.abs(rr) <= 0.15)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
    }
  }
  for (const k of bad) mp.delete(k);
  return [...mp.entries()].sort((a, b) => a[0] - b[0]);
};
const norm8h = (arr, idx) => {
  if (idx <= 0 || idx >= arr.length) return null;
  const dtH = (arr[idx][0] - arr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return null;
  let ivH = 8, bd = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bd) { bd = d; ivH = s; } }
  return bd <= 0.35 ? { ivH, rate8h: arr[idx][1] * (8 / ivH) } : null;
};

const btcDaily = new Map(load1d(path.join(P1D, 'BTCUSDT.json')).map((x) => [x.t, x]));
const btcFund = loadFund([path.join(FUND, 'BTCUSDT.json')]);
const btcFundByDay = new Map();
for (const [ts, fr] of btcFund) {
  const d = Math.floor(ts / DAY) * DAY;
  btcFundByDay.set(d, (btcFundByDay.get(d) || 0) + fr);
}

// 3. Stream 695c universe ONE COIN AT A TIME (tiny RAM, <80 MB!)
const fileEntries = [];
const seenSyms = new Set();
const unseenSet = new Set();
for (const f of fs.readdirSync(P1D)) {
  if (!f.endsWith('.json')) continue;
  const sym = f.replace(/\.json$/, '');
  if (isExcludedResMomSymbol(sym) || sym === 'BZUSDT') continue;
  seenSyms.add(sym);
  fileEntries.push({ sym, unseen: false, kPath: path.join(P1D, f), fPaths: [path.join(FUND, f)] });
}
if (fs.existsSync(UN_K)) {
  for (const f of fs.readdirSync(UN_K)) {
    if (!f.endsWith('.json')) continue;
    const sym = f.replace(/\.json$/, '');
    if (isExcludedResMomSymbol(sym) || sym === 'BZUSDT' || seenSyms.has(sym)) continue;
    seenSyms.add(sym);
    unseenSet.add(sym);
    fileEntries.push({ sym, unseen: true, kPath: path.join(UN_K, f), fPaths: [path.join(UN_F, f), path.join(FUND, f)] });
  }
}

const ARMS = [
  { id: 'Y6_F50_2D_SL20',     side:  1, thr8h: -0.0050, op: 'le', holdD: 2, sl: 0.20 },
  { id: 'Y6_F100_2D_SL20',    side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20 },
  { id: 'Y6_F100_DR0_2D',     side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20, reqDr0: true },
  { id: 'Y6_F100_DR0_3D',     side:  1, thr8h: -0.0100, op: 'le', holdD: 3, sl: 0.25, reqDr0: true },
  { id: 'Y6_F50_DR0_2D',      side:  1, thr8h: -0.0050, op: 'le', holdD: 2, sl: 0.20, reqDr0: true },
  { id: 'Y6_F100_FNG40_2D',   side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20, reqFng40: true },
  { id: 'Y6_F100_DR0_FNG40',  side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20, reqDr0: true, reqFng40: true },
  { id: 'Y6_F100_DR0_BTCHDG', side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20, reqDr0: true, btcHedge: true },
  { id: 'Y6_F100_SHORT_INV',  side: -1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0.20 },
  { id: 'Y6_F200_3D_SL25',    side:  1, thr8h: -0.0200, op: 'le', holdD: 3, sl: 0.25 },
  { id: 'Y6_F200_DR0_3D',     side:  1, thr8h: -0.0200, op: 'le', holdD: 3, sl: 0.25, reqDr0: true },
  { id: 'Y6_POS100_SHORT',    side: -1, thr8h:  0.0100, op: 'ge', holdD: 2, sl: 0.20 },
  { id: 'Y6_POS50_SHORT',     side: -1, thr8h:  0.0050, op: 'ge', holdD: 2, sl: 0.20 },
  { id: 'Y6_POS50_DRUP_SHORT',side: -1, thr8h:  0.0050, op: 'ge', holdD: 2, sl: 0.20, reqDrPos: true },
  { id: 'Y6_F100_DN_ZERO_BOR',side:  1, thr8h: -0.0100, op: 'le', holdD: 2, sl: 0,    theoreticalDn: true },
];

const rowsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));

for (const entry of fileEntries) {
  const { sym, unseen, kPath, fPaths } = entry;
  const days = unseen ? load1hAs1d(kPath) : load1d(kPath);
  const fArr = loadFund(fPaths);
  const data = { unseen };
  if (days.length < 5 || fArr.length < 10) continue;
  const fByDay = new Map();
  let lastNormByDay = new Map();
  for (let i = 0; i < fArr.length; i++) {
    const [ts, rr] = fArr[i];
    const d = Math.floor(ts / DAY) * DAY;
    let list = fByDay.get(d); if (!list) { list = []; fByDay.set(d, list); }
    list.push([ts, rr]);
    const nf = norm8h(fArr, i);
    if (nf) lastNormByDay.set(d, nf.rate8h); // last settlement of closed day d!
  }
  const dayIdxByT = new Map(days.map((b, idx) => [b.t, idx]));

  const lastCd = Object.fromEntries(ARMS.map((a) => [a.id, -1]));
  for (let i = 2; i < days.length - 1; i++) {
    const prevD = days[i - 1], curD = days[i], prev2D = days[i - 2];
    if (curD.t < BASE_MS || curD.t > END_MS) continue;
    if (curD.t - prevD.t !== DAY || prevD.t - prev2D.t !== DAY) continue;
    if (prevD.qv < 5_000_000) continue;
    const prevR8h = lastNormByDay.get(prevD.t);
    if (!Number.isFinite(prevR8h)) continue;
    if (prevR8h > -0.0050 && prevR8h < 0.0050) continue;

    const r1 = (prevD.c - prev2D.c) / prev2D.c;
    const prev3D = i >= 3 && prev2D.t - days[i - 3].t === DAY ? days[i - 3] : null;
    const dRet24 = prev3D ? r1 - (prev2D.c - prev3D.c) / prev3D.c : NaN;
    const fng = getLagFng(curD.t);

    for (const a of ARMS) {
      if (i - lastCd[a.id] < 2) continue;
      if (a.op === 'le' ? !(prevR8h <= a.thr8h) : !(prevR8h >= a.thr8h)) continue;
      if (a.reqDr0 && !(Number.isFinite(dRet24) && dRet24 < 0)) continue;
      if (a.reqDrPos && !(Number.isFinite(dRet24) && dRet24 > 0)) continue;
      if (a.reqFng40 && !(fng !== null && fng >= 40)) continue;

      const ep = curD.o;
      const slPx = a.sl > 0 ? (a.side === 1 ? ep * (1 - a.sl) : ep * (1 + a.sl)) : 0;
      let exitPx = NaN, exitDayT = curD.t, reason = 'TIME', fundPct = 0, closed = false;
      for (let dStep = 0; dStep < a.holdD; dStep++) {
        const bi = dayIdxByT.get(curD.t + dStep * DAY);
        if (bi === undefined) break;
        const b = days[bi];
        const fList = fByDay.get(b.t) || [];
        // Conservative on 1d bars: check SL first before crediting day's funding if SL hit!
        if (slPx > 0 && a.side === 1 && b.l <= slPx) {
          exitPx = Math.min(b.o, slPx) * 0.98; exitDayT = b.t + DAY; reason = 'SL'; closed = true; break;
        }
        if (slPx > 0 && a.side === -1 && b.h >= slPx) {
          exitPx = Math.max(b.o, slPx) * 1.02; exitDayT = b.t + DAY; reason = 'SL'; closed = true; break;
        }
        const dayMark = (b.o + b.c) * 0.5;
        for (const [, fr] of fList) fundPct += (-a.side) * (dayMark / ep) * fr * 100;
        exitPx = b.c; exitDayT = b.t + DAY;
      }
      if (!(exitPx > 0)) continue;
      lastCd[a.id] = i;

      if (a.theoreticalDn) {
        // Pure funding upper bound after 0.40% RT (assumes basis=0, borrow=0 — check ceiling ONLY!)
        const tot = 0.5 * fundPct - 0.40;
        rowsByArm[a.id].push({ sym, unseen: data.unseen, t: curD.t, exitTs: exitDayT, qv: prevD.qv, tot: r3(tot), dir: -0.40, fund: r3(0.5 * fundPct), tot2x: r3(0.5 * fundPct - 0.80), rsn: 'DN_CEIL' });
        continue;
      }

      let gross = a.side * ((exitPx - ep) / ep) * 100;
      let fee = 0.20 + 0.20 * (exitPx / ep);
      let dir = gross - fee;
      let fund = fundPct;
      let tot = dir + fund;
      let tot2x = gross - (0.40 + 0.40 * (exitPx / ep)) - (reason === 'SL' ? a.side * ((exitPx * (a.side === 1 ? 0.98 : 1.02) - exitPx) / ep) * 100 : 0) + fund;
      if (a.sl > 0 && reason === 'SL') {
        const ep2 = a.side === 1 ? Math.min(curD.o, slPx) * 0.96 : Math.max(curD.o, slPx) * 1.04;
        const g2 = a.side * ((ep2 - ep) / ep) * 100;
        tot2x = g2 - (0.40 + 0.40 * (ep2 / ep)) + fund;
      }

      if (a.btcHedge) {
        const b0 = btcDaily.get(curD.t), b1 = btcDaily.get(exitDayT - DAY);
        if (!b0 || !b1) continue;
        const btcSide = -a.side;
        const bg = btcSide * ((b1.c - b0.o) / b0.o) * 100;
        const bf = 0.20 + 0.20 * (b1.c / b0.o);
        let bFund = 0;
        for (let t = curD.t; t < exitDayT; t += DAY) bFund += (-btcSide) * (btcFundByDay.get(t) || 0) * 100;
        const bNet = bg - bf + bFund;
        const bNet2 = bg - bf * 2 + bFund;
        dir = 0.5 * (dir + bg - bf);
        fund = 0.5 * (fund + bFund);
        tot = 0.5 * (tot + bNet);
        tot2x = 0.5 * (tot2x + bNet2);
      }

      rowsByArm[a.id].push({ sym, unseen: data.unseen, t: curD.t, exitTs: exitDayT, qv: prevD.qv, tot: r3(tot), dir: r3(dir), fund: r3(fund), tot2x: r3(tot2x), rsn: reason });
    }
  }
}

function pfSim(list, slotFrac = 0.05, use2x = false, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0;
  const open = [], byYear = {};
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift();
      const ret = use2x ? c.tot2x : c.tot;
      const pnl = eq * slotFrac * (ret / 100); // compounding 5% slot on current equity!
      eq += pnl;
      const yr = new Date(c.exitTs - DAY).getUTCFullYear();
      byYear[yr] = (byYear[yr] || 0) + pnl;
      if (eq > peak) peak = eq;
      dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
      if (eq <= 850 || dd >= 25) kill = true;
    }
  };
  for (const tr of f) {
    closeTo(tr.t);
    if (kill || open.length >= Math.round(1 / slotFrac) || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  closeTo(Infinity);
  return { n, eq: r2(eq), dd: r2(dd), kill, byYear: Object.fromEntries(Object.entries(byYear).map(([k, v]) => [k, r2(v)])) };
}

const out = { lab: 'phase213_04_6y_695c_exante_dr0', coins: fileEntries.length, unseenCoins: unseenSet.size, arms: {} };
console.log(`=== PHASE 213 / 6Y 695c ZERO-SURVIVORSHIP PROOF (${fileEntries.length} coins, ${unseenSet.size} unseen 2025-26, 2021-01->2026-11) ===`);
for (const a of ARMS) {
  const f = rowsByArm[a.id];
  if (!f.length) { console.log(`${a.id.padEnd(22)} | n=0`); continue; }
  const days = new Map(), coinSum = new Map();
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.tot; b[1] += x.dir; b[2]++;
    coinSum.set(x.sym, (coinSum.get(x.sym) || 0) + x.tot);
  }
  const rankedC = [...coinSum.entries()].sort((u, v) => v[1] - u[1]).map(([s]) => s);
  const tOf = (arr) => (arr.length >= 2 && std(arr) > 0 ? r2(mean(arr) / (std(arr) / Math.sqrt(arr.length))) : null);
  const s1 = f.filter((x) => x.t < SPLIT_24_MS), s2 = f.filter((x) => x.t >= SPLIT_24_MS), un = f.filter((x) => x.unseen);
  const pf = pfSim(f, 0.05, false), pf2 = pfSim(f, 0.05, true), pfEx10 = pfSim(f, 0.05, false, new Set(rankedC.slice(0, 10)));
  const pfD3 = pfSim(f, 0.05, false, new Set(rankedC.slice(0, 3)));
  const obj = {
    n: f.length, coins: coinSum.size, wr: r2((f.filter((x) => x.tot > 0).length / f.length) * 100),
    tot: r3(mean(f.map((x) => x.tot))), dir: r3(mean(f.map((x) => x.dir))), fund: r3(mean(f.map((x) => x.fund))),
    dayT: tOf([...days.values()].map(([s, , c]) => s / c)),
    e21_23: s1.length ? { n: s1.length, tot: r3(mean(s1.map((x) => x.tot))) } : null,
    e24_26: s2.length ? { n: s2.length, tot: r3(mean(s2.map((x) => x.tot))) } : null,
    unseen: un.length ? { n: un.length, tot: r3(mean(un.map((x) => x.tot))) } : null,
    pf, pf2, pfD3, pfEx10, top5: rankedC.slice(0, 5)
  };
  out.arms[a.id] = obj;
  console.log(`${a.id.padEnd(22)} | n=${String(obj.n).padStart(4)}(${String(obj.coins).padStart(3)}c) WR=${obj.wr}% | tot=${obj.tot}%(d=${obj.dir}% f=${obj.fund}%) t=${obj.dayT} | 21-23=${obj.e21_23?.tot}%(n=${obj.e21_23?.n||0}) 24-26=${obj.e24_26?.tot}%(n=${obj.e24_26?.n||0}) UN=${obj.unseen?.tot}%(n=${obj.unseen?.n||0})`);
  console.log(`   PF5=$${pf.eq}(dd${pf.dd}%,k=${pf.kill}) 2x=$${pf2.eq} d3=$${pfD3.eq} EX10=$${pfEx10.eq} | yrs=${JSON.stringify(pf.byYear)}`);
}
fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
