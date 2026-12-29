/**
 * ZERO-LAG MULTI-EXCHANGE `PCVD_RANK_DAILY` BACKTEST
 *
 * Directly tests whether our NEW live zero-lag public exchange feeds:
 *   - OKX USDT-SWAP `rubik/stat/taker-volume-contract` (1D, paginated ~300d)
 *   - Gate.io USDT Futures `contract_stats` `long_taker_size`/`short_taker_size` (1D, 300d)
 *   - Binance Spot Vision `data-api.binance.vision/api/v3/klines` `takerBuyQuoteVolume` (1D)
 * recover the `lag+2d -> lag+0d` performance gap on `q10% 3T`, `q15% 7T`, and `q20% 7T`
 * — and verifies exact cross-exchange CVD correlation & timestamp alignment vs Binance Perp!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const H2_VAULTS = [`${BASE}/token_scanner_2025_h2`, `${BASE}/token_scanner_2026_h1`, `${BASE}/token_scanner_90d_oos`, `${BASE}/token_scanner_90d`];
const MV_DIR = `${BASE}/frontier_data/multivenue_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function pearson(x, y) {
  if (x.length < 10) return NaN;
  const mx = mean(x), my = mean(y);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i] - mx, b = y[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
}

function spearman(x, y) {
  if (x.length < 10) return NaN;
  const rank = (arr) => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const out = new Float64Array(arr.length);
    for (let i = 0; i < idx.length; i++) out[idx[i][1]] = i;
    return out;
  };
  return pearson(Array.from(rank(x)), Array.from(rank(y)));
}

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

async function loadOrFetch(filePath, fetcher) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    const data = await fetcher();
    await fs.writeFile(filePath, JSON.stringify(data));
    return data;
  }
}

async function main() {
  await fs.mkdir(MV_DIR, { recursive: true });
  const days = [];
  for (let ms = Date.UTC(2026, 2, 1); ms <= Date.UTC(2026, 11, 26); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
  const iStart = dayIdx.get('2026-04-01');
  const iHO = dayIdx.get('2026-07-01');
  const i30 = dayIdx.get('2026-11-26');
  const iEnd = dayIdx.get('2026-12-25');

  // 1. Load cached Binance Perp 1d + funding
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const dir of H2_VAULTS) {
    let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; }
    for (const f of fsL) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', '');
      try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'))) addF(s, x.time, Number(x.rate)); } catch {}
    }
  }

  const panelMap = new Map();
  const advScores = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    const po = new Float64Array(D).fill(NaN), pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D);
    const cvdBin = new Float64Array(D).fill(NaN), fund = new Float64Array(D);
    let qvMar = 0, nMar = 0, qvAll = 0, nAll = 0;
    for (const r of arr) {
      const dk = dayKey(r[0]);
      const i = dayIdx.get(dk);
      if (i === undefined) continue;
      po[i] = r[1]; ph[i] = r[2]; pc[i] = r[4]; pqv[i] = r[5];
      if (r[5] > 0) cvdBin[i] = (2 * r[7] - r[5]) / r[5];
      qvAll += r[5]; nAll++;
      if (dk < '2026-04-01') { qvMar += r[5]; nMar++; }
    }
    const fm = bySymF.get(s);
    if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    if (nAll >= 20) {
      panelMap.set(s, {
        sym: s, po, pc, ph, pqv, fund,
        cvdBin,
        cvdOkx: new Float64Array(D).fill(NaN),
        cvdGate: new Float64Array(D).fill(NaN),
        cvdSpot: new Float64Array(D).fill(NaN)
      });
      // Rank primarily by March 2026 ADV (plus fallback for newer coins)
      advScores.push([nMar >= 10 ? qvMar / nMar : (qvAll / nAll) * 0.5, s]);
    }
  }

  // Extend 2026-11-26..2026-12-25 via c3 1m chunks
  const c3Dir = `${BASE}/token_scanner_90d/chunks_v2/c3`;
  for (const f of (await fs.readdir(c3Dir)).filter(x => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); const obj = panelMap.get(s); if (!obj) continue;
    const arr = JSON.parse(await fs.readFile(path.join(c3Dir, f), 'utf8'));
    const agg = new Map();
    for (const b of arr) {
      const i = dayIdx.get(dayKey(b[0])); if (i === undefined || i < i30) continue;
      let a = agg.get(i); const qv = b[4] * (b[5] || 0);
      if (!a) agg.set(i, { o: b[1], h: b[2], c: b[4], v: b[5] || 0, tb: b[6] || 0, qv, n: 1 });
      else { if (b[2] > a.h) a.h = b[2]; a.c = b[4]; a.v += b[5] || 0; a.tb += b[6] || 0; a.qv += qv; a.n++; }
    }
    for (const [i, a] of agg) if (a.n >= 1200) {
      obj.po[i] = a.o; obj.ph[i] = a.h; obj.pc[i] = a.c; obj.pqv[i] = a.qv;
      obj.cvdBin[i] = a.v > 0 ? (2 * a.tb - a.v) / a.v : NaN;
    }
  }

  // Select Top-120 universe (ensures full Top-75 active coverage throughout 2026-04..12)
  advScores.sort((a, b) => b[0] - a[0]);
  const targetSyms = advScores.slice(0, 120).map(x => x[1]);
  console.log(`Target universe: ${targetSyms.length} alts | Window: ${days[iStart]}..${days[iEnd]} (${iEnd - iStart + 1}d)`);

  // 2. Fetch live ticker lists on OKX, Gate, Binance Spot Vision so we only query listed coins
  const [okxTick, gateTick, spotTick] = await Promise.all([
    fetchJson('https://www.okx.com/api/v5/market/tickers?instType=SWAP'),
    fetchJson('https://api.gateio.ws/api/v4/futures/usdt/tickers'),
    fetchJson('https://data-api.binance.vision/api/v3/ticker/24hr')
  ]);
  const okxSet = new Set((okxTick?.data || []).filter(x => x.instId.endsWith('-USDT-SWAP')).map(x => x.instId.replace('-USDT-SWAP', 'USDT')));
  const gateSet = new Set((Array.isArray(gateTick) ? gateTick : []).map(x => x.contract.replace('_', '')));
  const spotSet = new Set((Array.isArray(spotTick) ? spotTick : []).filter(x => x.symbol.endsWith('USDT')).map(x => x.symbol));
  console.log(`Coverage in Top-120: OKX=${targetSyms.filter(s => okxSet.has(s)).length} GATE=${targetSyms.filter(s => gateSet.has(s)).length} BSPOT=${targetSyms.filter(s => spotSet.has(s)).length}`);

  // 3. Download & cache OKX (paginated 3 pages ~300d), Gate (300d), Binance Spot Vision (305d)
  const t0 = Date.now();
  let okxHits = 0, gateHits = 0, spotHits = 0;
  await mapConc(targetSyms, 8, async (sym) => {
    const obj = panelMap.get(sym);
    const base = sym.replace(/USDT$/, '');
    // OKX
    if (okxSet.has(sym)) {
      const okxRows = await loadOrFetch(path.join(MV_DIR, `okx_${sym}.json`), async () => {
        const instId = `${base}-USDT-SWAP`;
        const out = [];
        let end = '';
        for (let pg = 0; pg < 3; pg++) {
          const url = `https://www.okx.com/api/v5/rubik/stat/taker-volume-contract?instId=${instId}&period=1D&limit=100${end ? `&end=${end}` : ''}`;
          const j = await fetchJson(url);
          const rows = j?.data || [];
          if (!rows.length) break;
          for (const r of rows) out.push([Number(r[0]), Number(r[1]), Number(r[2])]);
          end = rows.at(-1)[0];
        }
        return out;
      });
      if (okxRows?.length) {
        okxHits++;
        for (const [ts, sellV, buyV] of okxRows) {
          // STRICTLY CAUSAL: OKX 1D bar opens at 16:00Z (UTC+8 midnight) and closes 24h later at ts+86400s
          // So bar opening at 2026-12-26T16:00Z closes at 2026-12-27T16:00Z -> only knowable at 2026-12-27 close!
          const closeDay = dayKey(ts + DAY_MS - 1);
          const i = dayIdx.get(closeDay);
          if (i !== undefined && buyV + sellV > 0) obj.cvdOkx[i] = (buyV - sellV) / (buyV + sellV);
        }
      }
    }
    // Gate.io
    if (gateSet.has(sym)) {
      const gateRows = await loadOrFetch(path.join(MV_DIR, `gate_${sym}.json`), async () => {
        const contract = `${base}_USDT`;
        const j = await fetchJson(`https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=${contract}&interval=1d&limit=300`);
        if (!Array.isArray(j)) return [];
        return j.map(r => [Number(r.time) * 1000, Number(r.short_taker_size || 0), Number(r.long_taker_size || 0)]);
      });
      if (gateRows?.length) {
        gateHits++;
        for (const [ts, shortT, longT] of gateRows) {
          const i = dayIdx.get(dayKey(ts));
          if (i !== undefined && longT + shortT > 0) obj.cvdGate[i] = (longT - shortT) / (longT + shortT);
        }
      }
    }
    // Binance Spot Vision
    if (spotSet.has(sym)) {
      const spotRows = await loadOrFetch(path.join(MV_DIR, `bspot_${sym}.json`), async () => {
        const startMs = Date.UTC(2026, 2, 1);
        const j = await fetchJson(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=1d&startTime=${startMs}&limit=320`);
        if (!Array.isArray(j)) return [];
        return j.map(k => [Number(k[0]), Number(k[7] || 0), Number(k[10] || 0)]);
      });
      if (spotRows?.length) {
        spotHits++;
        for (const [ts, qv, tbq] of spotRows) {
          const i = dayIdx.get(dayKey(ts));
          if (i !== undefined && qv > 0) obj.cvdSpot[i] = (2 * tbq - qv) / qv;
        }
      }
    }
  });
  console.log(`Fetched/loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s | Non-empty: OKX=${okxHits} GATE=${gateHits} BSPOT=${spotHits}`);

  // 4. Verify EXACT cross-exchange daily CVD correlation & timestamp shift (-1d, 0d, +1d) vs Binance Perp!
  const alts = targetSyms.map(s => panelMap.get(s));
  console.log('\n=== A. EXACT DAILY CVD CORRELATION & TIMESTAMP CHECK vs BINANCE PERP (2026-03..2026-11) ===');
  for (const [label, key] of [['OKX taker', 'cvdOkx'], ['Gate taker', 'cvdGate'], ['Binance Spot', 'cvdSpot']]) {
    for (const shift of [-1, 0, 1]) {
      const xs = [], ys = [], rets = [];
      for (const a of alts) {
        for (let i = 1; i < i30; i++) {
          const j = i + shift; if (j < 0 || j >= D) continue;
          const b = a.cvdBin[i], v = a[key][j];
          if (Number.isFinite(b) && Number.isFinite(v)) {
            xs.push(b); ys.push(v);
            if (shift === 0 && a.po[i] > 0 && a.pc[i] > 0) rets.push((a.pc[i] - a.po[i]) / a.po[i]);
          }
        }
      }
      const rP = pearson(xs, ys), rS = spearman(xs, ys);
      const rRet = shift === 0 ? ` | corr(same-day ret)=${pearson(ys, rets).toFixed(3)}` : '';
      console.log(`  ${label.padEnd(13)} shift=${shift >= 0 ? '+' + shift : shift}d | n=${String(xs.length).padStart(5)} | Pearson=${rP.toFixed(3)} Spearman=${rS.toFixed(3)}${rRet}`);
    }
  }
  // Same-day return vs Binance Perp CVD sanity check
  {
    const bs = [], rs = [];
    for (const a of alts) for (let i = 1; i < i30; i++) if (Number.isFinite(a.cvdBin[i]) && a.po[i] > 0 && a.pc[i] > 0) { bs.push(a.cvdBin[i]); rs.push((a.pc[i] - a.po[i]) / a.po[i]); }
    console.log(`  Binance Perp  shift= 0d | n=${String(bs.length).padStart(5)} | corr(same-day ret)=${pearson(bs, rs).toFixed(3)}`);
  }

  // 5. Build daily cross-sectional ranks [0..1] for each signal source!
  function buildDailyRank(getVal) {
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
  }
  const altIdx = new Map(alts.map((a, k) => [a.sym, k]));
  const rBin = buildDailyRank((a, i) => a.cvdBin[i]);
  const rOkx = buildDailyRank((a, i) => a.cvdOkx[i]);
  const rGate = buildDailyRank((a, i) => a.cvdGate[i]);
  const rSpot = buildDailyRank((a, i) => a.cvdSpot[i]);

  const multiFromRank = (rm, k, i, lag = 0) => {
    const t = i - lag; if (t < 0) return null;
    const vs = [7, 14, 21, 28].map(n => {
      let sm = 0, c = 0;
      for (let u = t - n + 1; u <= t; u++) if (u >= 0 && Number.isFinite(rm[k][u])) { sm += rm[k][u]; c++; }
      return c >= Math.ceil(n * 0.65) ? sm / c : null;
    }).filter(x => x != null);
    return vs.length >= 2 ? mean(vs) : null;
  };

  // Hybrid rank: for days <= t-2 use exact S3 Binance Perp rank; for recent 2 days (t-1, t) use LIVE zero-lag OKX + Gate (+ Spot fallback)!
  function liveDayRank(k, u, mode) {
    const vs = [];
    if (mode.includes('okx') && Number.isFinite(rOkx[k][u])) vs.push(rOkx[k][u]);
    if (mode.includes('gate') && Number.isFinite(rGate[k][u])) vs.push(rGate[k][u]);
    if (mode.includes('spot') && Number.isFinite(rSpot[k][u])) vs.push(rSpot[k][u]);
    return vs.length ? mean(vs) : NaN;
  }
  function makeSignalFn(kind) {
    return (k, i) => {
      if (kind === 'BIN_LAG0') return multiFromRank(rBin, k, i, 0);
      if (kind === 'BIN_LAG1') return multiFromRank(rBin, k, i, 1);
      if (kind === 'BIN_LAG2') return multiFromRank(rBin, k, i, 2);
      if (kind === 'OKX_LAG0') return multiFromRank(rOkx, k, i, 0);
      if (kind === 'GATE_LAG0') return multiFromRank(rGate, k, i, 0);
      if (kind === 'SPOT_LAG0') return multiFromRank(rSpot, k, i, 0);
      if (kind === 'NONBIN_COMP') {
        const vs = [7, 14, 21, 28].map(n => {
          let sm = 0, c = 0;
          for (let u = i - n + 1; u <= i; u++) {
            if (u < 0) continue;
            const lv = liveDayRank(k, u, ['okx', 'gate']);
            if (Number.isFinite(lv)) { sm += lv; c++; }
          }
          return c >= Math.ceil(n * 0.65) ? sm / c : null;
        }).filter(x => x != null);
        return vs.length >= 2 ? mean(vs) : null;
      }
      if (kind === 'ALL_LIVE_NO_BIN_PERP') {
        const vs = [7, 14, 21, 28].map(n => {
          let sm = 0, c = 0;
          for (let u = i - n + 1; u <= i; u++) {
            if (u < 0) continue;
            const lv = liveDayRank(k, u, ['okx', 'gate', 'spot']);
            if (Number.isFinite(lv)) { sm += lv; c++; }
          }
          return c >= Math.ceil(n * 0.65) ? sm / c : null;
        }).filter(x => x != null);
        return vs.length >= 2 ? mean(vs) : null;
      }
      if (kind === 'HYBRID_S3_OKXGATE') {
        // S3 Binance Perp for u <= i-2, Live OKX+Gate for u = i-1, i (ZERO LAG!)
        const vs = [7, 14, 21, 28].map(n => {
          let sm = 0, c = 0;
          for (let u = i - n + 1; u <= i; u++) {
            if (u < 0) continue;
            const v = u <= i - 2 ? rBin[k][u] : liveDayRank(k, u, ['okx', 'gate']);
            if (Number.isFinite(v)) { sm += v; c++; }
          }
          return c >= Math.ceil(n * 0.65) ? sm / c : null;
        }).filter(x => x != null);
        return vs.length >= 2 ? mean(vs) : null;
      }
      if (kind === 'HYBRID_S3_ALL3') {
        // S3 Binance Perp for u <= i-2, Live OKX+Gate+Spot for u = i-1, i (ZERO LAG!)
        const vs = [7, 14, 21, 28].map(n => {
          let sm = 0, c = 0;
          for (let u = i - n + 1; u <= i; u++) {
            if (u < 0) continue;
            const v = u <= i - 2 ? rBin[k][u] : liveDayRank(k, u, ['okx', 'gate', 'spot']);
            if (Number.isFinite(v)) { sm += v; c++; }
          }
          return c >= Math.ceil(n * 0.65) ? sm / c : null;
        }).filter(x => x != null);
        return vs.length >= 2 ? mean(vs) : null;
      }
      return null;
    };
  }

  // Signal rank agreement vs BIN_LAG0 across 2026-04..2026-11
  console.log('\n=== B. COMPOSITE SIGNAL RANK CORRELATION vs BIN_LAG0 (GROUND TRUTH) ===');
  // Add Gate+Spot zero-lag exact-UTC hybrid too!
  const makeGateSpotHybrid = (k, i) => {
    const vs = [7, 14, 21, 28].map(n => {
      let sm = 0, c = 0;
      for (let u = i - n + 1; u <= i; u++) {
        if (u < 0) continue;
        const v = u <= i - 2 ? rBin[k][u] : liveDayRank(k, u, ['gate', 'spot']);
        if (Number.isFinite(v)) { sm += v; c++; }
      }
      return c >= Math.ceil(n * 0.65) ? sm / c : null;
    }).filter(x => x != null);
    return vs.length >= 2 ? mean(vs) : null;
  };
  const makeSigWrap = (kind) => kind === 'HYBRID_S3_GATESPOT' ? makeGateSpotHybrid : makeSignalFn(kind);
  const fTruth = makeSigWrap('BIN_LAG0');
  const MODELS = ['BIN_LAG0', 'BIN_LAG1', 'BIN_LAG2', 'HYBRID_S3_ALL3', 'HYBRID_S3_GATESPOT', 'HYBRID_S3_OKXGATE', 'ALL_LIVE_NO_BIN_PERP', 'NONBIN_COMP', 'OKX_LAG0', 'GATE_LAG0', 'SPOT_LAG0'];
  for (const m of MODELS) {
    const fm = makeSigWrap(m);
    const corrs = [];
    for (let i = iStart; i < i30; i++) {
      const xs = [], ys = [];
      for (let k = 0; k < alts.length; k++) {
        if (alts[k].pqv[i] < 5_000_000) continue;
        const a = fTruth(k, i), b = fm(k, i);
        if (a != null && b != null) { xs.push(a); ys.push(b); }
      }
      if (xs.length >= 20) corrs.push(spearman(xs, ys));
    }
    console.log(`  ${m.padEnd(22)} | avg daily Spearman vs BIN_LAG0 = ${mean(corrs).toFixed(3)} (min ${Math.min(...corrs).toFixed(3)})`);
  }

  // 6. Backtest helper (identical SL+60%+5gap, 14bp RT, daily-staggered tranches)
  function sim(kind, { qFrac = 0.10, holdD = 3, topN = 75, useFund = true, slPct = 0.60, gap = 0.05, oneWayFee = 0.0007 } = {}) {
    const sigFn = makeSigWrap(kind);
    const tranches = Array.from({ length: holdD }, () => []);
    const rets = [];
    for (let i = iStart; i <= iEnd; i++) {
      let dayPnl = 0;
      // 1. Mark active legs today (from close i-1 to close i)
      for (const tr of tranches) {
        for (const p of tr) {
          if (!p.open) continue;
          const s = p.s;
          const c0 = s.pc[i - 1], c1 = s.pc[i], h1 = s.ph[i];
          if (!(c0 > 0 && c1 > 0)) continue;
          let r = p.dir * (c1 - c0) / c0;
          if (p.dir === -1 && h1 >= p.entry * (1 + slPct)) {
            const fill = p.entry * (1 + slPct + gap);
            r = Math.max(-1, -(fill - c0) / c0);
            p.open = false;
          }
          const fr = useFund ? (p.dir === 1 ? -s.fund[i] : s.fund[i]) : 0;
          dayPnl += p.wt * (r + fr);
        }
      }
      // 2. Rotate slot (i % holdD) at close i using ONLY info <= i (NO lookahead!)
      const slot = i % holdD;
      const prevW = new Map();
      for (const p of tranches[slot]) if (p.open) prevW.set(p.s.sym, (prevW.get(p.s.sym) || 0) + p.dir * p.wt);
      const elig = [];
      for (let k = 0; k < alts.length; k++) {
        const s = alts[k];
        if (!(s.pc[i] > 0 && s.pqv[i] >= 5_000_000)) continue;
        // 20d avg volume
        let vSm = 0, vN = 0; for (let u = i - 19; u <= i; u++) if (u >= 0 && s.pqv[u] > 0) { vSm += s.pqv[u]; vN++; }
        if (vN < 10) continue;
        const sc = sigFn(k, i);
        if (sc != null) elig.push({ s, sc, adv: vSm / vN });
      }
      elig.sort((a, b) => b.adv - a.adv);
      const top = elig.slice(0, topN);
      top.sort((a, b) => a.sc - b.sc);
      const nSide = Math.max(3, Math.floor(top.length * qFrac));
      const newTr = [];
      const newW = new Map();
      if (top.length >= nSide * 2) {
        const wt = 0.5 / (nSide * holdD);
        for (const x of top.slice(0, nSide)) { newTr.push({ s: x.s, dir: -1, wt, entry: x.s.pc[i], open: true }); newW.set(x.s.sym, (newW.get(x.s.sym) || 0) - wt); }
        for (const x of top.slice(-nSide)) { newTr.push({ s: x.s, dir: 1, wt, entry: x.s.pc[i], open: true }); newW.set(x.s.sym, (newW.get(x.s.sym) || 0) + wt); }
      }
      let turn = 0;
      const allS = new Set([...prevW.keys(), ...newW.keys()]);
      for (const sy of allS) turn += Math.abs((newW.get(sy) || 0) - (prevW.get(sy) || 0));
      dayPnl -= turn * oneWayFee;
      tranches[slot] = newTr;
      rets.push(dayPnl);
    }
    const stat = (a) => {
      let eq = 10_000, pk = 10_000, dd = 0;
      for (const r of a) { eq *= Math.max(0.001, 1 + r); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
      return { eq, ret: (eq / 10_000 - 1) * 100, dd, sr: computeDeflatedSharpeRatio(a, { numTrials: 1 }).srAnn };
    };
    const full = stat(rets);
    const ho5 = stat(rets.slice(iHO - iStart, i30 - iStart));
    const b30 = stat(rets.slice(i30 - iStart));
    return { full, ho5, b30 };
  }

  for (const cfg of [
    { name: 'q10% 3T (7L/7S, 3d hold)', qFrac: 0.10, holdD: 3 },
    { name: 'q15% 7T (11L/11S, 7d hold)', qFrac: 0.15, holdD: 7 },
    { name: 'q20% 7T (15L/15S, 7d hold)', qFrac: 0.20, holdD: 7 },
  ]) {
    console.log(`\n=== C. ${cfg.name} — 9M (${days[iStart]}..${days[iEnd]}) | 5M HO | 30D BLIND ===`);
    for (const m of MODELS) {
      const r = sim(m, cfg);
      const po = sim(m, { ...cfg, useFund: false });
      const tag = m.includes('LAG0') ? '' : m === 'BIN_LAG2' ? ' [S3]' : '';
      console.log(`  ${(m + tag).padEnd(23)} | 9M: $${r.full.eq.toFixed(0).padStart(6)} (${(r.full.ret>=0?'+':'')+r.full.ret.toFixed(1).padStart(5)}%, DD${r.full.dd.toFixed(1).padStart(4)}%, SR${r.full.sr.toFixed(2).padStart(5)}) | PO: ${(po.full.ret>=0?'+':'')+po.full.ret.toFixed(1).padStart(5)}% | 5M: ${(r.ho5.ret>=0?'+':'')+r.ho5.ret.toFixed(1).padStart(5)}% | 30D: ${(r.b30.ret>=0?'+':'')+r.b30.ret.toFixed(1).padStart(5)}%`);
    }
  }
  console.log('\n=== DONE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
