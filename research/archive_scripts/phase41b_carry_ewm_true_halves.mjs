/**
 * PHASE 41B — TRUE 6-HALF UNSEEN-COIN + `MULTI-EWM` vs `L=45` KILL-OR-KEEP GATE ON `CARRY_ACCEL`!
 * Also checks top-5 contributing coins (concentration risk!) so one `TRB`/`MYX` outlier cannot fool us.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeRv20Pct } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/mega_7y/1d`;
const FUND_DIR = `${BASE}/mega_7y/funding`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function stats(rets) {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const r of rets) { eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
  return { eq, dd: dd * 100, sr: std(rets) > 1e-9 ? (mean(rets) / std(rets)) * Math.sqrt(365) : 0 };
}

function seededShuffle(arr, seed) {
  const a = [...arr]; let x = seed >>> 0;
  const rnd = () => { x = (Math.imul(1664525, x) + 1013904223) >>> 0; return x / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {};
  const daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', '');
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue;
    const dm = {};
    for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); dm[dk] = { h: r[2], l: r[3], c: r[4], qv: r[5] }; daySet.add(dk); }
    perp[s] = dm;
    try {
      const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8'));
      const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); }
      fund[s] = fm;
    } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort();
  const symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const buildPools = (allowedSet) => {
    const pools = new Array(days.length).fill(null);
    for (let di = startIdx; di < days.length - 1; di++) {
      const dk = days[di], cands = [];
      for (const s of symsAll) {
        if (allowedSet && !allowedSet.has(s)) continue;
        const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
        let qSum = 0, qN = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { qSum += rk.qv; qN++; } }
        if (qN < 5) continue; cands.push([qSum / qN, s]);
      }
      cands.sort((a, b) => b[0] - a[0]); pools[di] = cands.slice(0, 75);
    }
    return pools;
  };
  const mainPools = buildPools(null);

  const runCarry = (sw, lw, { pools = mainPools, feeBps = 7, fundMult = 1.0, trackCoin = false, lag = 0, trCount = 7, qFrac = 0.15, fromDk = '2020-03-01' } = {}) => {
    const si = Math.max(startIdx, days.findIndex((d) => d >= fromDk));
    const mWin = (s, di, w) => { let sm = 0, cn = 0; for (let k = Math.max(0, di - w + 1); k <= di; k++) { const v = fund[s]?.[days[k]]; if (v != null) { sm += v; cn++; } } return cn >= Math.min(2, w) ? sm / cn : NaN; };
    let eq = 10_000; const rets = [], coinPnl = new Map();
    const slots = Array.from({ length: trCount }, () => []);
    for (let di = si; di < days.length - 1; di++) {
      const sigDi = Math.max(0, di - lag), dk = days[di], nextDk = days[di + 1];
      const top = pools[sigDi] || [];
      const eqStart = eq;
      const scored = [];
      for (const [qv7, s] of top) {
        const a = mWin(s, sigDi, sw), b = mWin(s, sigDi, lw);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const val = -(a - b);
        const cs = []; for (let k = Math.max(0, sigDi - 20); k <= sigDi; k++) { const c = perp[s][days[k]]?.c; if (c > 0) cs.push(c); }
        scored.push({ s, val, rv: computeRv20Pct(cs, 3.0), qv7 });
      }
      if (scored.length >= 12) {
        const med = medOf(scored.map((x) => x.val));
        const mad = Math.max(1e-7, medOf(scored.map((x) => Math.abs(x.val - med))) * 1.4826);
        for (const x of scored) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
        scored.sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(scored.length * qFrac));
        const shorts = scored.slice(0, k), longs = scored.slice(-k).reverse();
        const slot = di % trCount, prev = slots[slot], cap = eq / trCount;
        const assign = (arr, sign) => {
          const rw = arr.map((x) => (1 / x.rv) * Math.pow(Math.max(5e6, x.qv7) / 1e7, 0.25));
          const tot = rw.reduce((p, q) => p + q, 0);
          return arr.map((x, idx) => ({ s: x.s, sign, notional: cap * 0.5 * (rw[idx] / tot) }));
        };
        const nxt = [...assign(longs, 1), ...assign(shorts, -1)];
        const pMap = new Map(prev.map((l) => [l.s, l.sign * l.notional]));
        const nMap = new Map(nxt.map((l) => [l.s, l.sign * l.notional]));
        let turn = 0; for (const sy of new Set([...pMap.keys(), ...nMap.keys()])) turn += Math.abs((nMap.get(sy) || 0) - (pMap.get(sy) || 0));
        eq -= turn * (feeBps / 10_000);
        slots[slot] = nxt;
      }
      let pnl = 0;
      for (const sl of slots) {
        const keep = [];
        for (const l of sl) {
          const d0 = perp[l.s][dk], d1 = perp[l.s][nextDk];
          if (!d0 || !d1 || !(d0.c > 0)) { keep.push(l); continue; }
          let ret = l.sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
          let stopped = false;
          if (l.sign < 0 && d1.h >= d0.c * 2.0) { ret = -1.0; stopped = true; }
          else if (l.sign > 0 && d1.c <= d0.c * 0.5) { ret = -0.5; stopped = true; }
          const dp = l.notional * ret - l.sign * l.notional * ((fund[l.s]?.[nextDk] || 0) * fundMult);
          pnl += dp;
          if (trackCoin) coinPnl.set(l.s, (coinPnl.get(l.s) || 0) + dp / eqStart);
          if (!stopped) keep.push(l);
        }
        sl.length = 0; sl.push(...keep);
      }
      eq = Math.max(1, eq + pnl);
      rets.push(eq / eqStart - 1);
    }
    return { rets, coinPnl };
  };

  // [1] Full-coin + concentration check on (1,45) and (7,45)
  for (const [sw, lw] of [[1, 45], [3, 45], [7, 45], [3, 21]]) {
    const r = runCarry(sw, lw, { trackCoin: true });
    const s = stats(r.rets);
    const p0 = stats(runCarry(sw, lw, { fundMult: 0 }).rets);
    const f50 = stats(runCarry(sw, lw, { feeBps: 50 }).rets);
    const top5 = [...r.coinPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k.replace('USDT','')}:+${(v*100).toFixed(0)}%`).join(' ');
    const bot3 = [...r.coinPnl.entries()].sort((a, b) => a[1] - b[1]).slice(0, 3).map(([k, v]) => `${k.replace('USDT','')}:${(v*100).toFixed(0)}%`).join(' ');
    console.log(`CARRY(${sw}/${lw}) | $${Math.round(s.eq).toLocaleString().padStart(7)} DD ${s.dd.toFixed(1)}% SR ${s.sr.toFixed(2)} | PO:${p0.sr.toFixed(2)} 50bp:${f50.sr.toFixed(2)} | TOP5: ${top5} | BOT3: ${bot3}`);
  }

  // [2] 6 TRUE disjoint shuffled 50/50 coin splits (A vs B) for CARRY(7/45) and CARRY(1/45)!
  console.log('\n=== 6 TRUE RANDOM DISJOINT COIN HALVES (3 pairs A/B = 380 coins each) ===');
  for (const [sw, lw] of [[1, 45], [7, 45], [3, 21]]) {
    const srs = [];
    for (let pair = 1; pair <= 3; pair++) {
      const sh = seededShuffle(symsAll, pair * 104729 + 17);
      const A = new Set(sh.slice(0, Math.floor(sh.length / 2)));
      const B = new Set(sh.slice(Math.floor(sh.length / 2)));
      const sa = stats(runCarry(sw, lw, { pools: buildPools(A) }).rets).sr;
      const sb = stats(runCarry(sw, lw, { pools: buildPools(B) }).rets).sr;
      srs.push(sa, sb);
    }
    console.log(`  CARRY(${sw}/${lw}) 6 halves: ${srs.map((v) => v.toFixed(2)).join(' / ')} | mean=${mean(srs).toFixed(2)} | pos=${srs.filter((v)=>v>0).length}/6`);
  }
  console.log('=== PHASE 41B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
