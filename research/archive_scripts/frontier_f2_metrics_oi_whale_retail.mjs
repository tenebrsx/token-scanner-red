/**
 * FRONTIER F2: 18-MONTH OPEN INTEREST + WHALE/RETAIL POSITIONING FACTOR AUDIT
 *              (185 Coins, 2025-07 -> 2026-12, Already Cached Locally!)
 *
 * Tests genuinely NON-OHLCV positioning signals across 18 months:
 *   - dOI_24h, dOI_72h, dOI_168h (open interest expansion / flush)
 *   - whale_LS level & delta (top-trader long/short ratio)
 *   - retail_long% level & delta (retail crowd positioning)
 *   - smartMoneyDiv = z(whale_LS) - z(retail_long%)
 *   - oiToVol_24h (crowded sticky leverage vs turnover)
 *   - 4 Classic OI Quadrants (Price↑/↓ × OI↑/↓) at 24h/48h/168h
 *   - Cross-sectional L/S backtests (14bp RT + exact funding, split H1 vs H2!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];
const BASE = '/Users/tenebrisx/token_scanner_cache';
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function spearman(x, y) {
  const n = x.length; if (n < 10) return 0;
  const rank = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n);
    for (let i = 0; i < n; ) {
      let j = i; while (j < n && idx[j][0] === idx[i][0]) j++;
      const rv = (i + j + 1) / 2; for (let k = i; k < j; k++) r[idx[k][1]] = rv; i = j;
    }
    return r;
  };
  const rx = rank(x), ry = rank(y), mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}

async function main() {
  console.log('=== FRONTIER F2: Loading 18M OI + Whale/Retail Positioning (185 coins) ===');
  const kMap = new Map(); // sym -> Map(hTs -> [o,h,l,c,qv])
  const mMap = new Map(); // sym -> { oi: Map, wh: Map, rt: Map }
  const fMap = new Map(); // sym -> Map(hTs -> rate)

  for (const [v, mDir] of VAULTS) {
    const kd = path.join(BASE, v, 'klines15m');
    const md = path.join(BASE, v, mDir);
    const fd = path.join(BASE, v, 'funding');
    const mFiles = (await fs.readdir(md)).filter(f => f.endsWith('.json'));
    for (const f of mFiles) {
      const sym = f.replace('.json', '');
      if (!mMap.has(sym)) mMap.set(sym, { oi: new Map(), wh: new Map(), rt: new Map() });
      const mm = mMap.get(sym);
      const dm = JSON.parse(await fs.readFile(path.join(md, f), 'utf8'));
      for (const [k, v] of Object.entries(dm.oi1h || {})) if (v > 0) mm.oi.set(Number(k), Number(v));
      for (const [k, v] of Object.entries(dm.whale1h || {})) if (v > 0) mm.wh.set(Number(k), Number(v));
      for (const [k, v] of Object.entries(dm.retail1h || {})) if (Number.isFinite(v)) mm.rt.set(Number(k), Number(v));

      try {
        const k15 = JSON.parse(await fs.readFile(path.join(kd, f), 'utf8'));
        if (!kMap.has(sym)) kMap.set(sym, new Map());
        const km = kMap.get(sym);
        for (const b of k15) {
          const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
          const prev = km.get(hh);
          const qv = b[6] || b[4] * (b[5] || 0);
          if (!prev) km.set(hh, [b[1], b[2], b[3], b[4], qv]);
          else { if (b[2] > prev[1]) prev[1] = b[2]; if (b[3] < prev[2]) prev[2] = b[3]; prev[3] = b[4]; prev[4] += qv; }
        }
      } catch {}

      try {
        const fa = JSON.parse(await fs.readFile(path.join(fd, f), 'utf8'));
        if (!fMap.has(sym)) fMap.set(sym, new Map());
        const fm = fMap.get(sym);
        for (const item of fa) {
          const ts = Array.isArray(item) ? item[0] : (item.fundingTime ?? item.t ?? item.time);
          const r = Array.isArray(item) ? item[1] : Number(item.fundingRate ?? item.r ?? 0);
          if (ts > 0 && Number.isFinite(r)) fm.set(Math.floor(ts / HOUR_MS) * HOUR_MS, r);
        }
      } catch {}
    }
  }

  const syms = [...mMap.keys()].filter(s => kMap.has(s) && s !== 'BTCUSDT');
  console.log(`Loaded ${syms.length} alt perps with OI/Whale/Retail + 1h OHLCV + Funding`);

  const tsSet = new Set();
  for (const s of syms) for (const t of mMap.get(s).oi.keys()) if (new Date(t).getUTCHours() === 0) tsSet.add(t);
  const days = [...tsSet].sort((a, b) => a - b);
  const splitTs = Date.UTC(2026, 3, 1); // Split 2025-07..2026-03 vs 2026-04..2026-12
  console.log(`Daily dates: ${days.length} (${new Date(days[0]).toISOString().slice(0,10)} .. ${new Date(days[days.length-1]).toISOString().slice(0,10)})`);

  function fwdRet(s, t0, hours) {
    const km = kMap.get(s), fm = fMap.get(s);
    const b0 = km.get(t0 + HOUR_MS), b1 = km.get(t0 + hours * HOUR_MS);
    if (!b0 || !b1 || !(b0[0] > 0 && b1[3] > 0)) return null;
    let fund = 0;
    if (fm) for (let h = 1; h <= hours; h++) fund += fm.get(t0 + h * HOUR_MS) || 0;
    return (b1[3] / b0[0] - 1) - fund; // exact long return net of funding!
  }
  function qv24(s, t) {
    const km = kMap.get(s); let q = 0, c = 0;
    for (let h = 0; h < 24; h++) { const b = km.get(t - h * HOUR_MS); if (b) { q += b[4]; c++; } }
    return c >= 18 ? q : 0;
  }

  // Build daily feature table
  const featDefs = {
    dOI_24h: (s, t) => { const m = mMap.get(s).oi; const a = m.get(t), b = m.get(t - 24 * HOUR_MS); return (a > 0 && b > 0) ? a / b - 1 : null; },
    dOI_72h: (s, t) => { const m = mMap.get(s).oi; const a = m.get(t), b = m.get(t - 72 * HOUR_MS); return (a > 0 && b > 0) ? a / b - 1 : null; },
    dOI_168h: (s, t) => { const m = mMap.get(s).oi; const a = m.get(t), b = m.get(t - 168 * HOUR_MS); return (a > 0 && b > 0) ? a / b - 1 : null; },
    oiValToVol24: (s, t) => { const oi = mMap.get(s).oi.get(t), b = kMap.get(s).get(t), q = qv24(s, t); return (oi > 0 && b && q > 0) ? (oi * b[3]) / q : null; },
    whale_LS: (s, t) => mMap.get(s).wh.get(t) ?? null,
    dWhale_24h: (s, t) => { const m = mMap.get(s).wh; const a = m.get(t), b = m.get(t - 24 * HOUR_MS); return (a > 0 && b > 0) ? Math.log(a / b) : null; },
    dWhale_168h: (s, t) => { const m = mMap.get(s).wh; const a = m.get(t), b = m.get(t - 168 * HOUR_MS); return (a > 0 && b > 0) ? Math.log(a / b) : null; },
    retail_pct: (s, t) => mMap.get(s).rt.get(t) ?? null,
    dRetail_24h: (s, t) => { const m = mMap.get(s).rt; const a = m.get(t), b = m.get(t - 24 * HOUR_MS); return (a != null && b != null) ? a - b : null; },
    dRetail_168h: (s, t) => { const m = mMap.get(s).rt; const a = m.get(t), b = m.get(t - 168 * HOUR_MS); return (a != null && b != null) ? a - b : null; },
    whaleMinusRetail: (s, t) => { const w = mMap.get(s).wh.get(t), r = mMap.get(s).rt.get(t); return (w > 0 && r > 0) ? Math.log(w) - Math.log(r / Math.max(1, 100 - r)) : null; },
    dSmartDiv_7d: (s, t) => {
      const wm = mMap.get(s).wh, rm = mMap.get(s).rt;
      const w0 = wm.get(t - 168 * HOUR_MS), w1 = wm.get(t), r0 = rm.get(t - 168 * HOUR_MS), r1 = rm.get(t);
      if (!(w0 > 0 && w1 > 0 && r0 > 0 && r1 > 0)) return null;
      return (Math.log(w1 / w0)) - (Math.log(r1 / Math.max(1, 100 - r1)) - Math.log(r0 / Math.max(1, 100 - r0)));
    },
    oiUsdChg24: (s, t) => {
      const oi0 = mMap.get(s).oi.get(t - 24 * HOUR_MS), oi1 = mMap.get(s).oi.get(t);
      const b0 = kMap.get(s).get(t - 24 * HOUR_MS), b1 = kMap.get(s).get(t);
      return (oi0 > 0 && oi1 > 0 && b0 && b1) ? ((oi1 * b1[3]) / (oi0 * b0[3]) - 1) : null;
    },
    priceMinusOI_7d: (s, t) => {
      const oi0 = mMap.get(s).oi.get(t - 168 * HOUR_MS), oi1 = mMap.get(s).oi.get(t);
      const b0 = kMap.get(s).get(t - 168 * HOUR_MS), b1 = kMap.get(s).get(t);
      if (!(oi0 > 0 && oi1 > 0 && b0 && b1)) return null;
      return (b1[3] / b0[3] - 1) - (oi1 / oi0 - 1);
    },
  };

  console.log('\n--- PART 1: DAILY-CLUSTERED RANK IC (qv24 >= $5M, exact funding, H1 vs H2!) ---');
  for (const [name, fn] of Object.entries(featDefs)) {
    const out = [];
    for (const h of [24, 48, 168]) {
      const ics = [], h1 = [], h2 = [], dDiffs = [];
      for (const t of days) {
        const rows = [];
        for (const s of syms) {
          if (qv24(s, t) < 5_000_000) continue;
          const x = fn(s, t), y = fwdRet(s, t, h);
          if (x !== null && Number.isFinite(x) && y !== null && Number.isFinite(y)) rows.push({ x, y });
        }
        if (rows.length >= 40) {
          const ic = spearman(rows.map(r => r.x), rows.map(r => r.y));
          ics.push(ic);
          if (t < splitTs) h1.push(ic); else h2.push(ic);
          rows.sort((a, b) => a.x - b.x);
          const q = Math.floor(rows.length * 0.2);
          dDiffs.push(mean(rows.slice(-q).map(r => r.y)) - mean(rows.slice(0, q).map(r => r.y)));
        }
      }
      const m = mean(ics), tstat = std(ics) > 0 ? m / (std(ics) / Math.sqrt(ics.length)) : 0;
      out.push(`${h}h:${m >= 0 ? '+' : ''}${m.toFixed(3)}(t${tstat.toFixed(1)}, ${mean(h1).toFixed(2)}/${mean(h2).toFixed(2)}, Q5-Q1:${(mean(dDiffs) * 100).toFixed(2)}%)`);
    }
    console.log(`${name.padEnd(18)} ${out.join(' | ')}`);
  }

  // 2. Classic 4 OI Quadrants (24h move vs 24h OI change, >= $5M)
  console.log('\n--- PART 2: 4 CLASSIC OI QUADRANTS (24h ΔP × 24h ΔOI -> 48h & 168h fwd incl funding!) ---');
  const quads = { 'P+ OI+ (New Longs)': [], 'P+ OI- (Short Cover)': [], 'P- OI+ (New Shorts)': [], 'P- OI- (Long Flush)': [] };
  for (const t of days) {
    for (const s of syms) {
      if (qv24(s, t) < 5_000_000) continue;
      const b0 = kMap.get(s).get(t - 24 * HOUR_MS), b1 = kMap.get(s).get(t);
      const o0 = mMap.get(s).oi.get(t - 24 * HOUR_MS), o1 = mMap.get(s).oi.get(t);
      if (!(b0 && b1 && o0 > 0 && o1 > 0)) continue;
      const dp = b1[3] / b0[3] - 1, doi = o1 / o0 - 1;
      const r48 = fwdRet(s, t, 48), r168 = fwdRet(s, t, 168);
      if (r48 === null || r168 === null) continue;
      const key = dp >= 0 ? (doi >= 0 ? 'P+ OI+ (New Longs)' : 'P+ OI- (Short Cover)') : (doi >= 0 ? 'P- OI+ (New Shorts)' : 'P- OI- (Long Flush)');
      quads[key].push({ r48, r168, h2: t >= splitTs });
    }
  }
  for (const [k, arr] of Object.entries(quads)) {
    const a1 = arr.filter(x => !x.h2), a2 = arr.filter(x => x.h2);
    console.log(`${k.padEnd(22)} n=${String(arr.length).padStart(5)} | 48h mean ${(mean(arr.map(x=>x.r48))*100).toFixed(2)}% (H1 ${(mean(a1.map(x=>x.r48))*100).toFixed(2)} / H2 ${(mean(a2.map(x=>x.r48))*100).toFixed(2)}) | 168h mean ${(mean(arr.map(x=>x.r168))*100).toFixed(2)}% (H1 ${(mean(a1.map(x=>x.r168))*100).toFixed(2)} / H2 ${(mean(a2.map(x=>x.r168))*100).toFixed(2)})`);
  }

  // 3. Real fee-charged Top-50 Cross-Sectional L/S backtests (weekly rebal, 14bp RT, SL+60%!)
  console.log('\n--- PART 3: TOP-50 WEEKLY L/S BACKTEST (20% quantiles, 14bp RT, SL+60%, exact funding!) ---');
  function runXS(label, fn, sign = 1, rebalD = 7) {
    let eq = 1, peak = 1, maxDD = 0; const rets = [];
    for (let i = 7; i + rebalD < days.length; i += rebalD) {
      const t = days[i];
      const pool = [];
      for (const s of syms) {
        const q = qv24(s, t);
        if (q < 5_000_000) continue;
        const v = fn(s, t);
        if (v !== null && Number.isFinite(v)) pool.push({ s, q, v: v * sign });
      }
      pool.sort((a, b) => b.q - a.q);
      const top = pool.slice(0, 50);
      if (top.length < 20) continue;
      top.sort((a, b) => a.v - b.v);
      const k = Math.max(4, Math.floor(top.length * 0.2));
      let pnl = 0;
      for (let j = 0; j < k; j++) {
        // Short leg (SL+60% intra-hour!)
        const s = top[j].s, km = kMap.get(s), fm = fMap.get(s);
        const e = km.get(t + HOUR_MS)?.[0];
        let leg = 0;
        if (e > 0) {
          let stopped = false, fSum = 0;
          for (let h = 1; h <= rebalD * 24; h++) {
            const b = km.get(t + h * HOUR_MS);
            fSum += fm?.get(t + h * HOUR_MS) || 0;
            if (b && b[1] >= e * 1.60) { leg = -0.65 + fSum; stopped = true; break; }
          }
          if (!stopped) {
            const x = km.get(t + rebalD * 24 * HOUR_MS)?.[3] ?? e;
            leg = -(x / e - 1) + fSum;
          }
        }
        pnl += (0.5 / k) * (leg - 0.0014);
      }
      for (let j = top.length - k; j < top.length; j++) {
        const s = top[j].s, r = fwdRet(s, t, rebalD * 24);
        pnl += (0.5 / k) * ((r ?? 0) - 0.0014);
      }
      eq *= (1 + pnl); if (eq > peak) peak = eq; maxDD = Math.max(maxDD, (peak - eq) / peak);
      rets.push({ t, r: pnl });
    }
    const vals = rets.map(x => x.r);
    const sr = std(vals) > 0 ? mean(vals) / std(vals) * Math.sqrt(365 / rebalD) : 0;
    const h1 = rets.filter(x => x.t < splitTs).map(x => x.r), h2 = rets.filter(x => x.t >= splitTs).map(x => x.r);
    const sr1 = std(h1) > 0 ? mean(h1) / std(h1) * Math.sqrt(365 / rebalD) : 0;
    const sr2 = std(h2) > 0 ? mean(h2) / std(h2) * Math.sqrt(365 / rebalD) : 0;
    console.log(`${label.padEnd(32)} $${String(Math.round(10000*eq)).padStart(6)} | DD ${(maxDD*100).toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} (${sr1.toFixed(2)}/${sr2.toFixed(2)}) | n=${rets.length}`);
  }
  runXS('dOI_7d (+)', featDefs.dOI_168h, 1, 7);
  runXS('dOI_7d (-)', featDefs.dOI_168h, -1, 7);
  runXS('oiValToVol24 (+)', featDefs.oiValToVol24, 1, 7);
  runXS('oiValToVol24 (-)', featDefs.oiValToVol24, -1, 7);
  runXS('whale_LS (+)', featDefs.whale_LS, 1, 7);
  runXS('whale_LS (-)', featDefs.whale_LS, -1, 7);
  runXS('retail_pct (-, fade crowd)', featDefs.retail_pct, -1, 7);
  runXS('retail_pct (+)', featDefs.retail_pct, 1, 7);
  runXS('whaleMinusRetail (+)', featDefs.whaleMinusRetail, 1, 7);
  runXS('dSmartDiv_7d (+)', featDefs.dSmartDiv_7d, 1, 7);
  runXS('dSmartDiv_7d (-)', featDefs.dSmartDiv_7d, -1, 7);
  runXS('priceMinusOI_7d (+, spot-led!)', featDefs.priceMinusOI_7d, 1, 7);
  runXS('priceMinusOI_7d (-)', featDefs.priceMinusOI_7d, -1, 7);
  console.log('=== FRONTIER F2 COMPLETE ===');
}

main().catch(e => { console.error(e); process.exit(1); });
