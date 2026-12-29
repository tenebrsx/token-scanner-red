/**
 * 100% TRUE UNSEEN BLIND TEST: `DipLong` on Q1 + Q2 2025 (`2025-01 -> 2025-06`)
 * Zero prior exposure! ~400+ real active Binance USDT-M alt perps from archive zips
 * (includes low-liquidity/dying coins -> tests survivorship bias directly!).
 *
 * ZERO parameter tuning — tests EXACT same rules that crushed H2'25–Q4'26:
 *   1. DipLong 24h <= -15% | 1st green 1h | h48 SL15 TP30
 *   2. DipLong 48h <= -20% | 1st green 1h | h24 SL12 TP25
 *   3. DipLong 48h <= -25% | 1st green 1h | h48 SL15 TP30
 *   4. DipLong 24h <= -20% | 1st green 1h | h48 SL15 TP30
 *
 * Conservative: funding = 0 (ignores funding received on dumped alts!),
 * exact 15m intrabar SL-before-TP, real taker friction (0.10% fee + 0.05% entry + 0.15% stop slip).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const MARGIN = 100;
const LEV = 3;
const NOTIONAL = MARGIN * LEV;
const LIQ_PCT = (100 / LEV) - 0.5;

const ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips'
];

function build1hBarsWithIdx(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; endIdx15 = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; endIdx15 = i;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
  return out;
}

async function loadZips() {
  const symFiles = new Map();
  for (const dir of ZIP_DIRS) {
    let files = [];
    try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0];
      if (sym === 'BTCUSDT') continue;
      if (!symFiles.has(sym)) symFiles.set(sym, []);
      symFiles.get(sym).push(path.join(dir, f));
    }
  }

  const syms = [...symFiles.entries()];
  const out = [];
  let done = 0;
  const concurrency = 12;
  let idx = 0;

  async function worker() {
    while (idx < syms.length) {
      const [sym, paths] = syms[idx++];
      paths.sort();
      const map = new Map();
      for (const p of paths) {
        try {
          const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
          const lines = stdout.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!line || line[0] < '0' || line[0] > '9') continue;
            const c = line.split(',');
            if (c.length < 6) continue;
            const ts = Number(c[0]);
            if (!Number.isFinite(ts)) continue;
            map.set(ts, [ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5])]);
          }
        } catch {}
      }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 200) {
        const hBars = build1hBarsWithIdx(k15);
        if (hBars.length >= 60) out.push({ sym, k15, hBars });
      }
      done++;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}

function runDip(symbols, { lbH, dropPct, holdH, slPct, tpPct, cdH = 24 }) {
  const trades = [];
  for (const s of symbols) {
    const { k15, hBars } = s;
    let lockTs = -1;
    for (let i = lbH + 1; i < hBars.length - 2; i++) {
      const b = hBars[i];
      const startIdx = b.endIdx15 + 1;
      if (startIdx >= k15.length || k15[startIdx][0] < lockTs) continue;
      const ret = ((b.close - hBars[i - lbH].close) / hBars[i - lbH].close) * 100;
      if (ret > -dropPct) continue;
      if (!(b.close > b.open)) continue;

      const entry = k15[startIdx][1];
      if (!(entry > 0)) continue;
      const endIdx = Math.min(k15.length - 1, startIdx + holdH * 4);
      let exit = k15[endIdx][4], exitTs = k15[endIdx][0], stopHit = false, liq = false;
      const effSl = Math.min(slPct, LIQ_PCT);
      for (let j = startIdx; j <= endIdx; j++) {
        const bj = k15[j];
        if (bj[3] <= entry * (1 - LIQ_PCT / 100)) { liq = true; exitTs = bj[0]; break; }
        if (bj[3] <= entry * (1 - effSl / 100)) {
          exit = Math.min(entry * (1 - effSl / 100), bj[1]);
          stopHit = true; exitTs = bj[0]; break;
        }
        if (tpPct && bj[2] >= entry * (1 + tpPct / 100)) {
          exit = entry * (1 + tpPct / 100);
          exitTs = bj[0]; break;
        }
      }
      const grossPct = ((exit - entry) / entry) * 100;
      const pnlT = liq ? -MARGIN : NOTIONAL * ((grossPct - 0.10 - 0.05 - (stopHit ? 0.15 : 0.05)) / 100);
      const pnlM = liq ? -MARGIN : NOTIONAL * ((grossPct - 0.04 - (stopHit ? 0.15 : 0.02)) / 100);
      trades.push({ sym: s.sym, entryTs: k15[startIdx][0], exitTs, pnlT, pnlM, liq });
      lockTs = exitTs + cdH * HOUR_MS;
    }
  }
  return trades;
}

function fU(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function report(label, trades) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  const sum = sorted.reduce((a, t) => a + t.pnlT, 0);
  const sumM = sorted.reduce((a, t) => a + t.pnlM, 0);
  const gw = sorted.filter((t) => t.pnlT > 0).reduce((a, t) => a + t.pnlT, 0);
  const gl = Math.abs(sorted.filter((t) => t.pnlT <= 0).reduce((a, t) => a + t.pnlT, 0));
  const wr = sorted.length ? (sorted.filter((t) => t.pnlT > 0).length / sorted.length) * 100 : 0;

  const byDay = new Map();
  for (const t of sorted) {
    const d = new Date(t.entryTs).toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) || 0) + t.pnlT);
  }
  const dayVals = [...byDay.values()];
  const dMean = dayVals.reduce((a, v) => a + v, 0) / Math.max(1, dayVals.length);
  const dVar = dayVals.reduce((a, v) => a + (v - dMean) ** 2, 0) / Math.max(1, dayVals.length - 1);
  const dT = dVar > 0 ? dMean / Math.sqrt(dVar / dayVals.length) : 0;
  const daysSorted = [...byDay.entries()].sort((a, b) => b[1] - a[1]);
  const top3 = daysSorted.slice(0, 3).reduce((a, x) => a + x[1], 0);

  console.log(`\n=== ${label} ===`);
  console.log(`  ALL: n=${sorted.length} | WR:${wr.toFixed(1)}% | Taker PF:${(gl ? gw / gl : 99).toFixed(2)} ${fU(sum)} | Maker:${fU(sumM)} | Liq:${sorted.filter((t) => t.liq).length}`);
  console.log(`  Days: ${dayVals.length} | Daily t=${dT >= 0 ? '+' : ''}${dT.toFixed(2)} | Ex-best-3 days: ${fU(sum - top3)} | Top 3: ${daysSorted.slice(0, 3).map(([d, v]) => `${d}:${fU(v)}`).join(' ')}`);

  for (const maxOpen of [5, 10, 20]) {
    let eq = 10000, peak = 10000, dd = 0, n = 0, gwC = 0, glC = 0, open = [];
    for (const t of sorted) {
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].exitTs <= t.entryTs) {
          eq += open[i].pnlT; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq;
          open.splice(i, 1);
        }
      }
      if (open.length >= maxOpen) continue;
      open.push(t); n++; if (t.pnlT > 0) gwC += t.pnlT; else glC += Math.abs(t.pnlT);
    }
    for (const o of open) { eq += o.pnlT; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; }
    console.log(`  Cap maxOpen=${String(maxOpen).padStart(2)}: n=${String(n).padStart(4)} | PF:${(glC ? gwC / glC : 99).toFixed(2)} | Net:${fU(eq - 10000).padStart(7)} | MaxDD:$${dd.toFixed(0)}`);
  }

  const byM = new Map();
  for (const t of sorted) {
    const m = new Date(t.entryTs).toISOString().slice(0, 7);
    const r = byM.get(m) || { n: 0, pnl: 0, w: 0 };
    r.n++; r.pnl += t.pnlT; if (t.pnlT > 0) r.w++;
    byM.set(m, r);
  }
  console.log('  Monthly: ' + [...byM.entries()].sort().map(([m, r]) => `${m}: ${fU(r.pnl)} (n=${r.n},${((r.w/r.n)*100).toFixed(0)}%)`).join(' | '));
}

async function main() {
  const t0 = Date.now();
  console.log('Loading 100% unseen Q1+Q2 2025 Binance archive zips (funding=0 conservative)...');
  const symbols = await loadZips();
  console.log(`Loaded ${symbols.length} active Q1+Q2 2025 alt perps in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  report('BLIND 2025 H1 | DipLong 24h<=-15% h48 SL15 TP30', runDip(symbols, { lbH: 24, dropPct: 15, holdH: 48, slPct: 15, tpPct: 30 }));
  report('BLIND 2025 H1 | DipLong 48h<=-20% h24 SL12 TP25', runDip(symbols, { lbH: 48, dropPct: 20, holdH: 24, slPct: 12, tpPct: 25 }));
  report('BLIND 2025 H1 | DipLong 48h<=-25% h48 SL15 TP30', runDip(symbols, { lbH: 48, dropPct: 25, holdH: 48, slPct: 15, tpPct: 30 }));
  report('BLIND 2025 H1 | DipLong 24h<=-20% h48 SL15 TP30', runDip(symbols, { lbH: 24, dropPct: 20, holdH: 48, slPct: 15, tpPct: 30 }));
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
