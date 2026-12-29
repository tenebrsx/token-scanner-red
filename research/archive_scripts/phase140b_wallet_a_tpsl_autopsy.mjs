/**
 * PHASE 140B — STANDALONE `WALLET A` (`FS / CAP / SS_INV`) `5.5Y` TP/SL FOUNDATION AUTOPSY
 * (Zero OOM: loads one era at a time, frees raw klines immediately!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const DAY = 86_400_000, HOUR = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, mae = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const adv = isS ? (ePx - h) / ePx * 100 : (l - ePx) / ePx * 100; if (adv < mae) mae = adv;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, re: 'S', mfe, mae, h: f }; ex72 = { pxR, fAcc, re: 'S', mfe, mae, h: f }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, re: 'T', mfe, mae, h: f }; ex72 = { pxR: 100, fAcc, re: 'T', mfe, mae, h: f }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
        if (f === 6 || f === 12 || f === 18 || f === 24 || f === 36 || f === 48) snaps.push([f, curR, mfe, mae, fAcc, (isS ? (sl - c) : (c - sl)) / ePx * 100]);
        if (f === 48) ex48 = { pxR: curR, fAcc, re: 'E', mfe, mae, h: f };
        if (f === 72) ex72 = { pxR: curR, fAcc, re: 'E', mfe, mae, h: f };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, slDist: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg, frBps: fr * 10000, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs;
}

const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
const syms21 = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
const ld21 = []; for (let i = 0; i < syms21.length; i += 25) { const ch = await Promise.all(syms21.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld21.push(c); }
const wa21 = await extractFromLd(ld21, new Map((ld21.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])));
ld21.length = 0;

console.log(`=== AUTOPSY 3A: \`2021–2024\` \`1h\` \`WALLET A\` (n=${wa21.length}) ===`);
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = wa21.filter((t) => t.code === code);
  const net48 = sub.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12);
  const mfes = sub.map((t) => t.ex48.mfe), maes = sub.map((t) => t.ex48.mae);
  const gb = sub.map((t) => t.ex48.mfe - (t.ex48.pxR + t.ex48.fAcc));
  console.log(`\n  ${code} n=${sub.length} | avg=${mean(net48).toFixed(2)}% (px=${mean(sub.map((t) => t.ex48.pxR)).toFixed(2)}%, fd=${mean(sub.map((t) => t.ex48.fAcc)).toFixed(2)}%) | WR=${(net48.filter((x) => x > 0).length / sub.length * 100).toFixed(1)}% | SL=${(sub.filter((t) => t.ex48.re === 'S').length / sub.length * 100).toFixed(1)}% TP=${(sub.filter((t) => t.ex48.re === 'T').length / sub.length * 100).toFixed(1)}% | MFE med/p90=${pct(mfes, 0.5).toFixed(1)}/${pct(mfes, 0.9).toFixed(1)}% | Giveback med/avg=${pct(gb, 0.5).toFixed(1)}/${mean(gb).toFixed(1)}% | MAE p10=${pct(maes, 0.1).toFixed(1)}%`);
  for (const [bl, lo, hi] of [['sl<10%', 0, 10], ['10-15%', 10, 15], ['15-25%', 15, 25], ['25-35%', 25, 35], ['>=35%', 35, 100]]) {
    const b = sub.filter((t) => t.slDist >= lo && t.slDist < hi); if (b.length < 10) continue;
    const bn = b.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12);
    console.log(`    slDist ${bl.padEnd(7)} n=${String(b.length).padStart(4)} | avg=${mean(bn).toFixed(2)}% | WR=${(bn.filter((x) => x > 0).length / b.length * 100).toFixed(0)}% | SL=${(b.filter((t) => t.ex48.re === 'S').length / b.length * 100).toFixed(1)}% | MFE_p90=${pct(b.map((t) => t.ex48.mfe), 0.9).toFixed(1)}%`);
  }
  for (const hr of [6, 12, 18, 24, 36]) {
    const b = sub.map((t) => ({ t, s: t.snaps.find((x) => x[0] === hr) })).filter((x) => x.s);
    const rem = b.map(({ t, s }) => (t.ex48.pxR + t.ex48.fAcc) - (s[1] + s[4]));
    const win = b.filter(({ s }) => s[1] > 0).map(({ t, s }) => (t.ex48.pxR + t.ex48.fAcc) - (s[1] + s[4]));
    const los = b.filter(({ s }) => s[1] <= 0).map(({ t, s }) => (t.ex48.pxR + t.ex48.fAcc) - (s[1] + s[4]));
    const mfe20 = b.filter(({ s }) => s[2] >= 20).map(({ t, s }) => (t.ex48.pxR + t.ex48.fAcc) - (s[1] + s[4]));
    const slNear = b.filter(({ t, s }) => s[5] / t.slDist < 0.35).map(({ t, s }) => (t.ex48.pxR + t.ex48.fAcc) - (s[1] + s[4]));
    console.log(`    h=${String(hr).padStart(2)}->48h (n=${String(b.length).padStart(4)}): ALL=${mean(rem).toFixed(2)}% | win=${mean(win).toFixed(2)}% | los=${mean(los).toFixed(2)}% | mfe>=20=${mfe20.length >= 10 ? mean(mfe20).toFixed(2) + '%(n=' + mfe20.length + ')' : '-'} | slL<.35=${slNear.length >= 5 ? mean(slNear).toFixed(2) + '%(n=' + slNear.length + ')' : '-'}`);
  }
  const e48 = sub.filter((t) => t.ex48.re === 'E');
  console.log(`    48->72h (n=${e48.length}): ALL=${mean(e48.map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}% | r48>0: ${mean(e48.filter((t) => t.ex48.pxR > 0).map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}% | r48<=0: ${mean(e48.filter((t) => t.ex48.pxR <= 0).map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}%`);
}

console.log(`\n=== AUTOPSY 3B: \`18M 1m\` REAL DATA (` + raw18.length + ` trades, exact 1m intrabar!) ===`);
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = raw18.filter((t) => t.code === code);
  const net48 = sub.map((t) => t.ex48[0]);
  const fLast = sub.map((t) => t.snaps.length ? t.snaps[t.snaps.length - 1][14] : 0);
  const mfes = sub.map((t) => t.snaps.length ? Math.max(...t.snaps.map((s) => s[2])) : 0);
  const slPct = sub.filter((t) => t.ex48[2] === 'S').length / Math.max(1, sub.length) * 100;
  console.log(`  18M 1m ${code.padEnd(18)} n=${String(sub.length).padStart(4)} | net48=${mean(net48).toFixed(2)}% | avg fAcc=${mean(fLast).toFixed(3)}% | WR=${(net48.filter((x) => x > 0).length / sub.length * 100).toFixed(1)}% | SL=${slPct.toFixed(1)}% | MFE med/p90=${pct(mfes, 0.5).toFixed(1)}/${pct(mfes, 0.9).toFixed(1)}%`);
  const e48 = sub.filter((t) => t.ex48[2] === 'E' && t.ex72);
  console.log(`    48->72h (n=${e48.length}): ALL=${mean(e48.map((t) => t.ex72[0] - t.ex48[0])).toFixed(2)}% | r48>0: ${mean(e48.filter((t) => t.ex48[0] > 0).map((t) => t.ex72[0] - t.ex48[0])).toFixed(2)}% | r48<=0: ${mean(e48.filter((t) => t.ex48[0] <= 0).map((t) => t.ex72[0] - t.ex48[0])).toFixed(2)}%`);
  const slL = sub.map((t) => { const slD = Math.min(50, Math.max(2, t.e.atrPct * 8)); const hit = t.snaps.find((s) => s[0] >= 60 && s[0] % 60 === 0 && s[13] / slD < 0.35); return hit ? { t, hit } : null; }).filter(Boolean);
  if (slL.length >= 5) {
    const saved = slL.map(({ t, hit }) => (hit[1] + hit[14] - 0.12) - t.ex48[0]);
    console.log(`    slL/slDist < 0.35 trigger (n=${slL.length}): avg GAIN vs holding=${mean(saved).toFixed(2)}% | WR_saved=${(saved.filter((x) => x > 0).length / saved.length * 100).toFixed(0)}%`);
  }
}
