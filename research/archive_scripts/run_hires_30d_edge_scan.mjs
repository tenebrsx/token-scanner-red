/**
 * HIGH-FIDELITY 30D TRUE-BLIND MICROSTRUCTURE & ORDER-BOOK EDGE SCAN
 * (`2026-11-26 -> 2026-12-25`, 12 coins = 360 coin-days x 1,440 1m frames = ~518k frames!)
 *
 * Uses REAL:
 *   - 1m klines (OHLCV, tradeCount, takerBuyBase/Quote)
 *   - 1m markPrice, indexPrice, premiumIndex
 *   - 5m metrics (OI USD, whale acct/pos L/S, retail L/S, taker L/S)
 *   - 30s->1m bookDepth (±0.2%, ±1%, ±2%, ±5% cumulative bid/ask USD & OBI)
 */
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';

const SYMS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT', 'XRPUSDT', 'LINKUSDT',
  'TRBUSDT', 'ZECUSDT', 'SIRENUSDT', 'PIPPINUSDT', 'LABUSDT', 'BTWUSDT'
];
const START = '2026-11-26';
const END = '2026-12-25';

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
function spearman(x, y) {
  const n = x.length;
  if (n < 30) return NaN;
  const rk = (arr) => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[idx[i][1]] = i;
    return out;
  };
  const rx = rk(x), ry = rk(y);
  const mx = (n - 1) / 2, my = (n - 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : NaN;
}

async function main() {
  const t0 = Date.now();
  console.log(`=== HIGH-FIDELITY S3 SYNC & AUDIT (${START}..${END}, ${SYMS.length} coins) ===`);
  const timelines = new Map();
  let symIdx = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (symIdx < SYMS.length) {
        const s = SYMS[symIdx++];
        try {
          const tl = await loadHighFidelitySymbol(s, START, END, { concurrency: 5, includeBook: true });
          timelines.set(s, tl);
          const metPct = tl.length ? (tl.filter((f) => f.hasMetrics).length / tl.length * 100).toFixed(1) : '0';
          const bkPct = tl.length ? (tl.filter((f) => f.hasBook).length / tl.length * 100).toFixed(1) : '0';
          const b02Med = tl.filter((f) => f.hasBook).map((f) => (f.bid02Usd + f.ask02Usd) / 2).sort((a, b) => a - b);
          const b1Med = tl.filter((f) => f.hasBook).map((f) => (f.bid1Usd + f.ask1Usd) / 2).sort((a, b) => a - b);
          const med02 = b02Med.length ? b02Med[Math.floor(b02Med.length / 2)] : 0;
          const med1 = b1Med.length ? b1Med[Math.floor(b1Med.length / 2)] : 0;
          console.log(`  ${s.padEnd(11)} | bars=${String(tl.length).padStart(5)} | met=${metPct.padStart(5)}% bk=${bkPct.padStart(5)}% | med ±0.2%=$${(med02/1e3).toFixed(0).padStart(6)}k | med ±1%=$${(med1/1e6).toFixed(2).padStart(6)}M`);
        } catch (err) {
          console.log(`  ${s.padEnd(11)} | ERR: ${err.message}`);
        }
      }
    })
  );
  console.log(`Sync complete in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // 2. Last-Price vs Mark-Price 1m Stop-Wick Divergence Check (real execution check!)
  let lastOnlyWick = 0, markOnlyWick = 0, bothWick = 0, totalWins = 0;
  const basisAbs = [];
  for (const [, tl] of timelines) {
    for (let i = 0; i + 60 < tl.length; i += 60) {
      totalWins++;
      const entry = tl[i].c;
      if (!(entry > 0)) continue;
      let hitL = false, hitM = false;
      const stop = entry * 1.05; // 5% tight intraday stop check
      for (let u = i + 1; u <= i + 60; u++) {
        if (tl[u].h >= stop) hitL = true;
        if (tl[u].markH >= stop) hitM = true;
      }
      if (hitL && hitM) bothWick++;
      else if (hitL && !hitM) lastOnlyWick++;
      else if (hitM && !hitL) markOnlyWick++;
      basisAbs.push(Math.abs(tl[i].basisBps));
    }
  }
  basisAbs.sort((a, b) => a - b);
  console.log(`\n=== MARK vs LAST STOP-TRIGGER PARITY (5% 1h short stop across ${totalWins} windows) ===`);
  console.log(`  Both hit=${bothWick} | LAST-only phantom wick=${lastOnlyWick} (${((lastOnlyWick / Math.max(1, bothWick + lastOnlyWick)) * 100).toFixed(1)}% of last stops!) | MARK-only=${markOnlyWick}`);
  console.log(`  |Mark - Index| basis (bps): med=${basisAbs[Math.floor(basisAbs.length * 0.5)].toFixed(1)} | P95=${basisAbs[Math.floor(basisAbs.length * 0.95)].toFixed(1)} | P99=${basisAbs[Math.floor(basisAbs.length * 0.99)].toFixed(1)}`);

  // 3. Real High-Fidelity Feature Rank IC across horizons (sampled every 15m to cut autocorrelation)
  const FEATURES = [
    ['obi02 (±0.2%)',      (f) => (f.hasBook ? f.obi02 : NaN)],
    ['obi1 (±1%)',         (f) => (f.hasBook ? f.obi1 : NaN)],
    ['obi2 (±2%)',         (f) => (f.hasBook ? f.obi2 : NaN)],
    ['obi5 (±5% wall)',    (f) => (f.hasBook ? f.obi5 : NaN)],
    ['bookSkew 0.2-5%',    (f) => (f.hasBook ? f.obi02 - f.obi5 : NaN)],
    ['pullImb5m (B-A)',    (f) => (f.hasBook ? f.bidPull5mPct - f.askPull5mPct : NaN)],
    ['basisBps (mk-ix)',   (f) => f.basisBps],
    ['premium1m',          (f) => f.premiumC],
    ['oiChg5m%',           (f) => (f.hasMetrics ? f.oiChg5mPct : NaN)],
    ['oiChg15m%',          (f) => (f.hasMetrics ? f.oiChg15mPct : NaN)],
    ['oiChg1h%',           (f) => (f.hasMetrics ? f.oiChg1hPct : NaN)],
    ['topPosLS (whale)',   (f) => (f.hasMetrics ? f.topPosLS : NaN)],
    ['globalAcctLS',       (f) => (f.hasMetrics ? f.globalAcctLS : NaN)],
    ['whale/retailDiv',    (f) => (f.hasMetrics && f.globalAcctLS > 0 ? f.topPosLS / f.globalAcctLS : NaN)],
    ['takerImb1m',         (f) => f.takerImb1m],
    ['takerLS5m',          (f) => (f.hasMetrics ? f.takerLS5m : NaN)],
    ['tradeCount1m',       (f) => f.trades],
  ];
  const HORIZONS = [['15m', 15], ['1h', 60], ['4h', 240], ['24h', 1440], ['72h', 4320]];

  console.log('\n=== HIGH-FIDELITY FEATURE RANK IC (Spearman, sampled every 15m, 30D TRUE BLIND!) ===');
  console.log(`  ${'Feature'.padEnd(19)} | ${HORIZONS.map(([l]) => l.padStart(7)).join(' | ')} | 4h Q5-Q1 bps (gross)`);
  for (const [name, fn] of FEATURES) {
    const icStr = [];
    let qSpread4h = '   —  ';
    for (const [hl, h] of HORIZONS) {
      const xs = [], ys = [];
      for (const [, tl] of timelines) {
        const step = h >= 1440 ? 60 : 15;
        for (let i = 60; i + h < tl.length; i += step) {
          const x = fn(tl[i]);
          if (!Number.isFinite(x) || !(tl[i].c > 0 && tl[i + h].c > 0)) continue;
          const ret = (tl[i + h].c - tl[i].c) / tl[i].c;
          xs.push(x); ys.push(ret);
        }
      }
      const ic = spearman(xs, ys);
      icStr.push((Number.isFinite(ic) ? (ic >= 0 ? '+' : '') + ic.toFixed(3) : '  n/a ').padStart(7));
      if (hl === '4h' && xs.length >= 200) {
        const pairs = xs.map((x, i) => [x, ys[i]]).sort((a, b) => a[0] - b[0]);
        const k = Math.floor(pairs.length * 0.2);
        const q1 = mean(pairs.slice(0, k).map((p) => p[1]));
        const q5 = mean(pairs.slice(-k).map((p) => p[1]));
        qSpread4h = `${((q5 - q1) * 10_000 >= 0 ? '+' : '')}${((q5 - q1) * 10_000).toFixed(1)}bp`;
      }
    }
    console.log(`  ${name.padEnd(19)} | ${icStr.join(' | ')} | ${qSpread4h}`);
  }

  // 4. Rolling 24h & 72h aggregated `obi1` + `basisBps` + `takerImb` + `oiChg` (noise-averaged!)
  console.log('\n=== NOISE-AVERAGED 24H ROLLING SIGNALS -> 24H / 72H FWD RET (vs 14bp RT FEE!) ===');
  const roll = (arr, idx, win, fn) => {
    let sm = 0, c = 0;
    for (let j = idx - win + 1; j <= idx; j++) { const v = fn(arr[j]); if (Number.isFinite(v)) { sm += v; c++; } }
    return c >= win * 0.8 ? sm / c : NaN;
  };
  for (const [label, winMin, fn] of [
    ['OBI ±0.2% (24h)',  1440, (f) => (f.hasBook ? f.obi02 : NaN)],
    ['OBI ±1%   (24h)',  1440, (f) => (f.hasBook ? f.obi1 : NaN)],
    ['OBI ±5%   (24h)',  1440, (f) => (f.hasBook ? f.obi5 : NaN)],
    ['Basis bps (24h)',  1440, (f) => f.basisBps],
    ['TakerImb  (24h)',  1440, (f) => f.takerImb1m],
    ['WhalePos  (24h)',  1440, (f) => (f.hasMetrics ? f.topPosLS : NaN)],
    ['Whale/Ret (24h)',  1440, (f) => (f.hasMetrics && f.globalAcctLS > 0 ? f.topPosLS / f.globalAcctLS : NaN)],
    ['OI Δ24h%  (raw)',  1440, (f) => (f.hasMetrics ? f.oiChg1hPct : NaN)],
    ['TakerImb  (72h)',  4320, (f) => f.takerImb1m],
    ['OBI ±1%   (72h)',  4320, (f) => (f.hasBook ? f.obi1 : NaN)],
  ]) {
    const out = [];
    for (const [hl, h] of [['24h', 1440], ['72h', 4320]]) {
      const xs = [], ys = [];
      for (const [, tl] of timelines) {
        for (let i = winMin; i + h < tl.length; i += 240) {
          const x = roll(tl, i, winMin, fn);
          if (!Number.isFinite(x) || !(tl[i].c > 0 && tl[i + h].c > 0)) continue;
          xs.push(x); ys.push((tl[i + h].c - tl[i].c) / tl[i].c);
        }
      }
      const ic = spearman(xs, ys);
      const pairs = xs.map((x, i) => [x, ys[i]]).sort((a, b) => a[0] - b[0]);
      const k = Math.max(10, Math.floor(pairs.length * 0.2));
      const sp = (mean(pairs.slice(-k).map((p) => p[1])) - mean(pairs.slice(0, k).map((p) => p[1]))) * 10_000;
      out.push(`${hl}: IC=${(ic >= 0 ? '+' : '') + ic.toFixed(3)} Q5-Q1=${(sp >= 0 ? '+' : '') + sp.toFixed(0)}bp`);
    }
    console.log(`  ${label.padEnd(18)} | ${out.join('  |  ')}`);
  }
  console.log('\n=== DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
