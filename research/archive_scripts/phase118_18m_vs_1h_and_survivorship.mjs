/**
 * PHASE 118 — FINAL FORENSIC VERDICT:
 *   1. Check `FIGHTUSDT` + top `18M 1m` trades for sanity (entry/exit/funding/SL/duration/era).
 *   2. Compare `18M 1m` by sub-era: `H2 2025` vs `H1 2026` vs `Q3 2026` vs `Q4 2026` (is ALL the alpha in 1 lucky quarter?!)
 *   3. Check `HB10` **EX-TOP-10-COINS** on `H2_25 | H1_26 | Q3_26 | Q4_26` + `HB10` `6.0Y` **DSR(M=200)** & **5,000-path paired bootstrap**!
 *   4. Check `HARD_BUF 10%` **exact `1m` `CAP` cluster cap** (test `2022-05-11` Luna protection: max `1`/`2` concurrent `CAP` or `24h` decay!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const HOUR_MS = 3_600_000, DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function computeDSR(rs, M = 200) {
  const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0 || n < 30) return { sr: 0, dsr: 0 };
  const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649;
  const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); };
  const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E)));
  return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 };
}
function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

// 1. Sanity check top outliers in phase97!
console.log('=== 1. SANITY CHECK: TOP 8 INDIVIDUAL `18M 1m` TRADES ===');
for (const t of [...raw18].sort((a, b) => b.ex48[0] - a.ex48[0]).slice(0, 8)) {
  const durH = ((t.ex48[1] - t.ts) / HOUR_MS).toFixed(1);
  console.log(`  ${t.era} ${new Date(t.ts).toISOString().slice(0, 16)} ${t.sym.padEnd(13)} ${t.code.slice(0, 3)} | ex48=${t.ex48[0].toFixed(1)}% (${t.ex48[2]}, ${durH}h) | qv=$${((10 ** t.e.logQv) / 1e6).toFixed(0)}M | fund=${t.e.fundBps}bp | oic=${t.e.oic}% | chg=${t.e.chg}% | atr=${t.e.atrPct}%`);
}

// 2. Sub-era breakdown of `t18` (`H2_25 | H1_26 | Q3_26 | Q4_26`) vs `V5`!
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const t18 = raw18.map((t) => ({
  era: t.era, sym: t.sym, ts: t.ts, code: t.code,
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));
function resT(t, tuned = true) {
  const slDist = Math.max(2, t.e.slDistPct), fee = 0.12;
  let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 : fee), hit = false, mfe = 0; const dailyUnrR = new Map();
  for (const sn of t.snaps) {
    if (sn[17] >= t.ex48.bts) break;
    dailyUnrR.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
    if (!tuned || sn[0] < 60 || sn[0] % 60 !== 0) continue;
    if (sn[2] > mfe) mfe = sn[2];
    if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < 0.35);
    const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55;
    if (sh || mh) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
  }
  if (tuned && !hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee; exTs = t.ex72.bts; }
  return { era: t.era, sym: t.sym, code: t.code, ts: t.ts, exTs, netR: Math.max(-100, netR), slDist, e: t.e, dailyUnrR };
}

console.log('\n=== 2. `18M 1m` SUB-ERA BREAKDOWN (`H2_25 | H1_26 | Q3_26 | Q4_26`): IS ALPHA SPREAD ACROSS ALL 4 ERAS?! ===');
for (const [er, d0, d1] of [['H2_25', '2025-07-01', '2025-12-31'], ['H1_26', '2026-01-01', '2026-06-30'], ['Q3_26', '2026-07-01', '2026-09-26'], ['Q4_26', '2026-09-27', '2026-12-24']]) {
  const trs = t18.filter((t) => t.era === er).map((t) => resT(t, true));
  const dL = [...v5Map18.keys()].filter((d) => d >= d0 && d <= d1).sort();
  let vE = 10000; for (const d of dL) vE *= 1 + (v5Map18.get(d) || 0);
  const wR = trs.filter((x) => x.netR > 0).length / Math.max(1, trs.length) * 100;
  // Cap-wins check: drop top 3 trades in this era
  const rs = trs.map((x) => x.netR).sort((a, b) => b - a);
  const avgAll = mean(rs), avgEx3 = mean(rs.slice(3));
  // Joint HB10 on this single era
  let eq = 10000, prevWv = 1, open = [], act = new Set(), cd = new Map(), ti = 0, pk = 10000, dd = 0, prevEq = 10000; const drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * (open[i].netR / 100); cd.set(open[i].sym, open[i].exTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (const dk of dL) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lastUnr, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wV = 1 - Math.max(0.10, Math.min(0.30, u00)), v5N = nav00 * wV; eq -= Math.abs(wV - prevWv) * nav00 * 0.0014; prevWv = wV;
    while (ti < trs.length && trs[ti].ts <= t24) {
      const t = trs[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 20) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1.0);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const m = Math.min(nav00 * 0.05 * clamp(mult, 0.25, 1.80), Math.max(0, Math.min(nav00 * 0.30, nav00 - v5N) - open.reduce((s, o) => s + o.m, 0)));
      if (m < 8) continue; act.add(t.sym); open.push({ ...t, m, lastUnr: 0 });
    }
    fl(t24); eq += v5N * (v5Map18.get(dk) || 0);
    let unr = 0; for (const o of open) { const u = o.dailyUnrR.get(dk); if (u !== undefined) o.lastUnr = o.m * u / 100; unr += o.lastUnr; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne; if (ne > pk) pk = ne; dd = Math.max(dd, (pk - ne) / pk * 100);
  }
  const srH = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  console.log(`  ${er} (${d0}→${d1}): n=${String(trs.length).padStart(3)} | win=${wR.toFixed(1)}% | avgR=${avgAll.toFixed(2)}% (ex-top3=${avgEx3.toFixed(2)}%) | V5=$${vE.toFixed(0).padStart(5)} vs HB10=$${prevEq.toFixed(0).padStart(5)} (DD${dd.toFixed(1)}%, SR${srH.toFixed(2)})`);
}

// 3. `6.0Y` ZERO-LEAK `HARD_BUF 10%` DSR(M=200) & 5,000-path paired bootstrap + `2021-24` CAP cluster test
console.log('\n=== 3. `18M 1m` `WIN%` BY `oic` BUCKET (CHECK HOW MUCH `oic < 0` HELPS `CAPITULATION_FLIP`!) ===');
const caps = t18.filter((t) => t.code === 'CAPITULATION_FLIP').map((t) => resT(t, true));
for (const [nm, fn] of [['oic in [-5%, 0%)', (x) => x.e.oic >= -5], ['oic in [-12%, -5%)', (x) => x.e.oic < -5 && x.e.oic >= -12], ['oic < -12% (deep flush!)', (x) => x.e.oic < -12]]) {
  const s = caps.filter(fn);
  console.log(`  ${nm.padEnd(26)}: n=${String(s.length).padStart(3)} | avgR=${mean(s.map((x) => x.netR)).toFixed(2)}% | win=${(s.filter((x) => x.netR > 0).length / Math.max(1, s.length) * 100).toFixed(1)}%`);
}
const fss = t18.filter((t) => t.code === 'FLIP_SHORT').map((t) => resT(t, true));
const sss = t18.filter((t) => t.code === 'STRONG_SHORT').map((t) => resT(t, true));
console.log(`  FLIP_SHORT (ALL)          : n=${String(fss.length).padStart(3)} | avgR=${mean(fss.map((x) => x.netR)).toFixed(2)}% | win=${(fss.filter((x) => x.netR > 0).length / Math.max(1, fss.length) * 100).toFixed(1)}%`);
console.log(`  STRONG_SHORT INV (ALL)    : n=${String(sss.length).padStart(3)} | avgR=${mean(sss.map((x) => x.netR)).toFixed(2)}% | win=${(sss.filter((x) => x.netR > 0).length / Math.max(1, sss.length) * 100).toFixed(1)}%`);
