/**
 * 6-YEAR ZERO-SURVIVORSHIP HYBRID (`S3 d-2 + LIVE BINANCE SPOT VISION d-1..d-0`)
 * + `1-MINUTE` STOP-WICK & SLIPPAGE AUDIT FOR `N75 q10% 3T`!
 *
 * Tests directly whether bridging the 2-day S3 lag with live zero-lag public
 * `data-api.binance.vision` Spot `takerBuyQuoteVolume` recovers `$351k -> $793k`
 * over the FULL 6 years (2021-04..2026-11-25), AND verifies `q10% 3T` on real
 * `1m` bars (2025-07..2026-11).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const gunzipP = promisify(zlib.gunzip);
const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const T85_SPOT = `${BASE}/frontier_data/t85_spot_1d`;
const ALL_SPOT = `${BASE}/frontier_data/all_spot_1d`;
const ARCH_FUND = `${BASE}/archive_2021_2025h1_funding`;
const UNSEEN_F = `${BASE}/unseen_2025_2026_listings/funding`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const CHUNK_DIRS = [
  ...['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'].map(m => `${BASE}/token_scanner_2025_h2/chunks_1m/${m}`),
  ...['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map(m => `${BASE}/token_scanner_2026_h1/chunks_1m/${m}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d_oos/chunks_1m/${c}`),
  ...['c1','c2','c3'].map(c => `${BASE}/token_scanner_90d/chunks_v2/${c}`),
];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const qtile = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

async function fetchJson(url, retries = 2) {
  for (let a = 0; a <= retries; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (r.status === 429 && a < retries) { await new Promise(w => setTimeout(w, 800 * (a + 1))); continue; }
      if (!r.ok) return null;
      return await r.json();
    } catch {
      if (a >= retries) return null;
      await new Promise(w => setTimeout(w, 300));
    }
  }
  return null;
}

async function mapConc(items, conc, fn) {
  const out = new Array(items.length);
  let c = 0;
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (c < items.length) {
      const i = c++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

function bsearchGE(arr, ts) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid][0] < ts) lo = mid + 1; else hi = mid; }
  return lo;
}

async function loadSym1m(sym, dirIndex) {
  const files = dirIndex.get(sym);
  if (!files?.length) return [];
  const merged = [];
  for (const fp of files) {
    try {
      const buf = await fs.readFile(fp);
      const txt = fp.endsWith('.gz') ? (await gunzipP(buf)).toString('utf8') : buf.toString('utf8');
      const arr = JSON.parse(txt);
      for (const b of arr) merged.push(b);
    } catch {}
  }
  merged.sort((a, b) => a[0] - b[0]);
  return merged;
}

async function main() {
  await fs.mkdir(ALL_SPOT, { recursive: true });
  const days = [];
  for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const s0 = dayIdx.get('2021-04-01');

  // 1. Load funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', '');
    try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, f), 'utf8'))) addF(s, ts, Number(r)); } catch {}
  }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', '');
    try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'))) addF(s, ts, Number(r)); } catch {}
  }
  for (const dir of H2_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', '');
      try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) addF(s, x.time, Number(x.rate)); } catch {}
    }
  }

  // 2. Load ALL 694 zero-survivorship Binance perps (2021-01..2026-11-25)
  const panelMap = new Map();
  const seenEver = new Map(); // sym -> peak 20d qv
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (arr.length < 20) continue;
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D);
    const cvdBin = new Float64Array(D).fill(NaN), cvdSpot = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let maxQv = 0;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvdBin[i] = (2 * r[7] - r[5]) / r[5];
      if (r[5] > maxQv) maxQv = r[5];
    }
    const fm = bySymF.get(s);
    if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panelMap.set(s, { sym: s, po, pc, ph, pqv, cvdBin, cvdSpot, fund });
    seenEver.set(s, maxQv);
  }
  const alts = [...panelMap.values()];
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));

  // 3. Identify which spot pairs exist on Binance Spot Vision & fetch missing 2021..2026 1d files
  const spotTick = await fetchJson('https://data-api.binance.vision/api/v3/ticker/24hr');
  const liveSpotSet = new Set((Array.isArray(spotTick) ? spotTick : []).filter(x => x.symbol.endsWith('USDT')).map(x => x.symbol));
  const t85Files = new Set((await fs.readdir(T85_SPOT)).filter(x => x.endsWith('.json')).map(x => x.replace('.json', '')));
  // Download spot 1d for all perp symbols matching either `1000X` -> `X` or exact match if on live Binance Spot
  const toFetch = alts.map(a => a.sym).filter(s => liveSpotSet.has(s) && !t85Files.has(s));
  console.log(`Perps=${alts.length} | Spot already cached=${t85Files.size} | New Spot to fetch via data-api.binance.vision=${toFetch.length}`);

  const t0 = Date.now();
  await mapConc(toFetch, 10, async (sym) => {
    const fp = path.join(ALL_SPOT, `${sym}.json`);
    try { await fs.access(fp); return; } catch {}
    const out = [];
    let start = Date.UTC(2021, 0, 1);
    const end = Date.UTC(2026, 10, 26);
    while (start < end) {
      const k = await fetchJson(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=1d&startTime=${start}&limit=1000`);
      if (!Array.isArray(k) || !k.length) break;
      for (const r of k) {
        if (Number(r[0]) >= end) break;
        out.push([Number(r[0]), Number(r[7] || 0), Number(r[10] || 0)]);
      }
      const lastTs = Number(k.at(-1)[0]);
      if (k.length < 1000 || lastTs >= end) break;
      start = lastTs + DAY_MS;
    }
    await fs.writeFile(fp, JSON.stringify(out));
  });
  console.log(`Spot fetch/cache ready in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Load Spot CVD into panel
  let spotLoaded = 0;
  for (const a of alts) {
    let rows = null;
    try {
      const raw = JSON.parse(await fs.readFile(path.join(T85_SPOT, `${a.sym}.json`), 'utf8'));
      rows = raw.map(r => [r[0], r[5], r[7]]);
    } catch {
      try { rows = JSON.parse(await fs.readFile(path.join(ALL_SPOT, `${a.sym}.json`), 'utf8')); } catch {}
    }
    if (!rows?.length) continue;
    spotLoaded++;
    for (const [ts, qv, tbq] of rows) {
      const i = dayIdx.get(dayKey(ts));
      if (i !== undefined && qv > 0) a.cvdSpot[i] = (2 * tbq - qv) / qv;
    }
  }
  console.log(`Loaded Spot taker-buy CVD for ${spotLoaded}/${alts.length} perps`);

  // 4. Daily cross-sectional rank matrices
  const buildRank = (getVal) => {
    const rm = alts.map(() => new Float32Array(D).fill(NaN));
    for (let i = 0; i < D; i++) {
      const vals = [];
      for (let k = 0; k < alts.length; k++) {
        if (alts[k].pqv[i] < 5_000_000) continue;
        const v = getVal(alts[k], i);
        if (Number.isFinite(v)) vals.push([v, k]);
      }
      if (vals.length < 10) continue;
      vals.sort((a, b) => a[0] - b[0]);
      for (let j = 0; j < vals.length; j++) rm[vals[j][1]][i] = j / (vals.length - 1);
    }
    return rm;
  };
  const rBin = buildRank((a, i) => a.cvdBin[i]);
  const rSpot = buildRank((a, i) => a.cvdSpot[i]);

  const multi = (kind) => (k, i) => {
    const lag = kind === 'BIN_LAG2' ? 2 : kind === 'BIN_LAG1' ? 1 : 0;
    const t = i - lag; if (t < 0) return null;
    const vs = [7, 14, 21, 28].map(n => {
      let sm = 0, c = 0;
      for (let u = t - n + 1; u <= t; u++) {
        if (u < 0) continue;
        let v = NaN;
        if (kind === 'BIN_LAG0' || kind === 'BIN_LAG1' || kind === 'BIN_LAG2') v = rBin[k][u];
        else if (kind === 'SPOT_ONLY_6Y') v = rSpot[k][u];
        else if (kind === 'HYBRID_S3_SPOT') v = u <= i - 2 ? rBin[k][u] : rSpot[k][u];
        if (Number.isFinite(v)) { sm += v; c++; }
      }
      return c >= Math.ceil(n * 0.8) ? sm / c : null;
    }).filter(x => x != null);
    return vs.length >= 3 ? mean(vs) : null;
  };

  function runBacktest(kind, { qFrac = 0.10, holdD = 3, topN = 75, useFund = true, slPct = 0.60, gap = 0.05, oneWayFee = 0.0007, recordLegsFrom = null } = {}) {
    const sigFn = multi(kind);
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [], dsOut = [], legs = [];
    for (let i = s0; i < D; i++) {
      let dayPnl = 0;
      for (const tr of tranches) {
        for (const p of tr) {
          if (!p.open) continue;
          const s = p.s, c0 = s.pc[i - 1], c1 = s.pc[i], h1 = s.ph[i];
          if (!(c0 > 0 && c1 > 0)) continue;
          let r = p.dir * (c1 - c0) / c0;
          if (p.dir === -1 && h1 >= p.entry * (1 + slPct)) {
            const fill = p.entry * (1 + slPct + gap);
            r = Math.max(-1, -(fill - c0) / c0);
            p.open = false;
            if (p.legRec) { p.legRec.modStopped = true; p.legRec.modRet = -(slPct + gap); p.legRec.exitDayIdx = i; }
          }
          const fr = useFund ? (p.dir === 1 ? -s.fund[i] : s.fund[i]) : 0;
          dayPnl += p.wt * (r + fr);
          if (p.legRec) p.legRec.fundSum += fr;
        }
      }
      const slot = i % holdD;
      const prevW = new Map();
      for (const p of tranches[slot]) {
        if (p.open) {
          prevW.set(p.s.sym, (prevW.get(p.s.sym) || 0) + p.dir * p.wt);
          if (p.legRec && p.legRec.modRet == null) {
            p.legRec.modRet = p.dir * (p.s.pc[i] - p.entry) / p.entry;
            p.legRec.exitDayIdx = i;
          }
        }
      }
      const elig = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k];
        if (!(s.pc[i] > 0 && s.pqv[i] >= 5_000_000)) continue;
        let vSm = 0, vN = 0; for (let u = i - 19; u <= i; u++) if (u >= 0 && s.pqv[u] > 0) { vSm += s.pqv[u]; vN++; }
        if (vN < 10) continue;
        const sc = sigFn(k, i);
        if (sc != null) elig.push({ s, sc, adv: vSm / vN });
      }
      elig.sort((a, b) => b.adv - a.adv);
      const top = elig.slice(0, topN);
      top.sort((a, b) => a.sc - b.sc);
      const nSide = Math.max(3, Math.floor(top.length * qFrac));
      const newTr = [], newW = new Map();
      if (top.length >= nSide * 2) {
        const wt = 0.5 / (nSide * holdD);
        for (const x of top.slice(0, nSide)) {
          const rec = (recordLegsFrom != null && i >= recordLegsFrom && i + holdD < D) ? { sym: x.s.sym, dir: -1, entryDay: days[i], entryMs: Date.parse(days[i] + 'T23:59:59Z') + 1000, exitMs: Date.parse(days[Math.min(D - 1, i + holdD)] + 'T23:59:59Z') + 1000, entryPx: x.s.pc[i], modStopped: false, modRet: null, fundSum: 0 } : null;
          if (rec) legs.push(rec);
          newTr.push({ s: x.s, dir: -1, wt, entry: x.s.pc[i], open: true, legRec: rec });
          newW.set(x.s.sym, (newW.get(x.s.sym) || 0) - wt);
        }
        for (const x of top.slice(-nSide)) {
          const rec = (recordLegsFrom != null && i >= recordLegsFrom && i + holdD < D) ? { sym: x.s.sym, dir: 1, entryDay: days[i], entryMs: Date.parse(days[i] + 'T23:59:59Z') + 1000, exitMs: Date.parse(days[Math.min(D - 1, i + holdD)] + 'T23:59:59Z') + 1000, entryPx: x.s.pc[i], modStopped: false, modRet: null, fundSum: 0 } : null;
          if (rec) legs.push(rec);
          newTr.push({ s: x.s, dir: 1, wt, entry: x.s.pc[i], open: true, legRec: rec });
          newW.set(x.s.sym, (newW.get(x.s.sym) || 0) + wt);
        }
      }
      let turn = 0;
      for (const sy of new Set([...prevW.keys(), ...newW.keys()])) turn += Math.abs((newW.get(sy) || 0) - (prevW.get(sy) || 0));
      dayPnl -= turn * oneWayFee;
      tranches[slot] = newTr;
      rets.push(dayPnl); dsOut.push(days[i]);
    }
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < rets.length; i++) { eq *= Math.max(0.001, 1 + rets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = dsOut[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + rets[i])); }
    const cagr = (Math.pow(eq / 10_000, 365 / rets.length) - 1) * 100;
    const d = computeDeflatedSharpeRatio(rets, { numTrials: 1080 });
    const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
    return { eq, cagr, dd, sr: d.srAnn, dsr: d.dsr * 100, yrs, legs };
  }

  for (const cfg of [
    { name: 'q10% 3T (7L/7S, 3d)', qFrac: 0.10, holdD: 3 },
    { name: 'q15% 7T (11L/11S, 7d)', qFrac: 0.15, holdD: 7 },
    { name: 'q20% 7T (15L/15S, 7d)', qFrac: 0.20, holdD: 7 },
  ]) {
    console.log(`\n=== 6Y ZERO-SURVIVORSHIP (2021-04..2026-11-25, ${alts.length} perps) — ${cfg.name} ===`);
    for (const m of ['BIN_LAG0', 'BIN_LAG1', 'BIN_LAG2', 'HYBRID_S3_SPOT', 'SPOT_ONLY_6Y']) {
      const r = runBacktest(m, cfg);
      const po = runBacktest(m, { ...cfg, useFund: false });
      console.log(`  ${m.padEnd(16)} | $${r.eq.toFixed(0).padStart(7)} (${r.cagr.toFixed(1).padStart(5)}%) DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2)} DSR:${r.dsr.toFixed(1).padStart(4)}% | PO:$${po.eq.toFixed(0).padStart(6)}(SR${po.sr.toFixed(2)}) | ${r.yrs}`);
    }
  }

  // 5. Overdue 1-MINUTE BAR-BY-BAR STOP-WICK & SLIPPAGE AUDIT on `q10% 3T` (2025-07..2026-11)
  console.log('\n=== 1-MINUTE BAR-BY-BAR EXECUTION AUDIT: q10% 3T (2025-07..2026-11) ===');
  const dirIndex = new Map();
  for (const cd of CHUNK_DIRS) {
    let files = []; try { files = await fs.readdir(cd); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json') && !f.endsWith('.json.gz')) continue;
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!dirIndex.has(sym)) dirIndex.set(sym, []);
      dirIndex.get(sym).push(path.join(cd, f));
    }
  }
  const i1mStart = dayIdx.get('2025-07-01');
  for (const mode of ['BIN_LAG0', 'HYBRID_S3_SPOT', 'BIN_LAG2']) {
    const bt = runBacktest(mode, { qFrac: 0.10, holdD: 3, recordLegsFrom: i1mStart });
    const bySym = new Map();
    for (const l of bt.legs) {
      if (l.modRet == null) continue;
      if (!bySym.has(l.sym)) bySym.set(l.sym, []);
      bySym.get(l.sym).push(l);
    }
    let covered = 0, modSum = 0, realSum = 0, modSL = 0, realSL = 0, extraSL = 0;
    const slips = [], maes = [], delays = { p1: [], p5: [], p15: [], p60: [] };
    let noSlLiqs = 0;
    for (const [sym, sLegs] of bySym) {
      const bars = await loadSym1m(sym, dirIndex);
      if (bars.length < 100) continue;
      for (const l of sLegs) {
        const i0 = bsearchGE(bars, l.entryMs);
        const i1 = bsearchGE(bars, l.exitMs);
        if (i0 >= bars.length || Math.abs(bars[i0][0] - l.entryMs) > 5 * 60_000) continue;
        if (i1 >= bars.length || Math.abs(bars[i1][0] - l.exitMs) > 10 * 60_000) continue;
        const entry = bars[i0][1], exit = bars[i1][1];
        if (!(entry > 0 && exit > 0)) continue;
        covered++;
        let hitSL = false, fillPx = exit, maxAdv = 0;
        const slPx = entry * 1.60;
        for (let u = i0; u <= i1; u++) {
          const adv = l.dir === -1 ? (bars[u][2] - entry) / entry : (entry - bars[u][3]) / entry;
          if (adv > maxAdv) maxAdv = adv;
          if (!hitSL && l.dir === -1 && bars[u][2] >= slPx) {
            hitSL = true;
            const nxt = Math.min(bars.length - 1, u + 1);
            fillPx = bars[nxt][1]; // exact next-minute-open stop market fill!
            slips.push(((fillPx - slPx) / slPx) * 10_000);
          }
        }
        if (maxAdv >= 0.90) noSlLiqs++;
        maes.push(maxAdv * 100);
        const realRet = hitSL ? Math.max(-1, -(fillPx - entry) / entry) : l.dir * (exit - entry) / entry;
        modSum += l.modRet; realSum += realRet;
        if (l.modStopped) modSL++;
        if (hitSL) { realSL++; if (!l.modStopped) extraSL++; }
        for (const [k, off] of [['p1', 1], ['p5', 5], ['p15', 15], ['p60', 60]]) {
          const j = Math.min(bars.length - 1, i0 + off);
          const ep = bars[j][1];
          const dr = hitSL ? Math.max(-1, -(fillPx - ep) / ep) : l.dir * (exit - ep) / ep;
          delays[k].push(dr);
        }
      }
    }
    const tot = bt.legs.filter(l => l.modRet != null).length;
    console.log(`  [${mode}] cov=${covered}/${tot} (${(covered/tot*100).toFixed(0)}%) | mod=${(modSum/covered*100).toFixed(3)}% 1m@0m=${(realSum/covered*100).toFixed(3)}% (Δ=${((realSum-modSum)/covered*100>=0?'+':'')+((realSum-modSum)/covered*100).toFixed(3)}%)`);
    console.log(`    delays +1/+5/+15/+60m: ${['p1','p5','p15','p60'].map(k => (mean(delays[k])*100).toFixed(3)+'%').join(' / ')}`);
    console.log(`    SL mod=${modSL} 1m=${realSL} extra=${extraSL} | slip(bp) med=${qtile(slips,0.5).toFixed(0)} P95=${qtile(slips,0.95).toFixed(0)} max=${qtile(slips,1).toFixed(0)} | MAE P95=${qtile(maes,0.95).toFixed(1)}% max=${qtile(maes,1).toFixed(1)}% noSlLiq>=90%=${noSlLiqs}`);
  }
  console.log('\n=== DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
