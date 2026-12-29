/**
 * FRONTIER M1 + M2: INSTITUTIONAL MATHEMATICAL DISSECTION OF ORDER-FLOW ALPHA
 *                   (694 Zero-Survivorship Binance USDT-M Perps, 2021-04 -> 2026-11, M_total = 1,000!)
 *
 * Answers with PURE MATH:
 *   1. Stationary Check: Yearly CVD mean / std / skew / kurtosis across 694 perps (fee-regime drift?)
 *   2. Monotonicity Proof: Exact Q1..Q5 quintile returns (Mean, Med, WR, Skew, Fund, Price, Vol, Ret21!)
 *   3. Exact Residualization Test (OLS per day): `CVD = a + b*Ret + eps` — does PURE eps (0 corr w/ price)
 *      STILL make money?! And does `RET` controlling for `CVD`?! (Separates flow vs momentum!)
 *   4. 12 Untested Order-Flow Signals (all 7T staggered, Top-75, 14bp RT, SL+60%+5gap, 21-23 / 24-26):
 *        - PCVD_EQ75_MULTI (baseline SR 1.87)
 *        - PCVD_RANK_DAILY (mean daily cross-sectional percentile rank — scale/drift-proof!)
 *        - PCVD_PERSIST (% days CVD > daily cross-sectional median — non-parametric!)
 *        - PCVD_TSTAT (mean(CVD)/std(CVD) — consistency of aggressive buyers!)
 *        - PCVD_WINSOR (daily CVD clipped at [-0.08, +0.08] — freak-day-proof!)
 *        - PCVD_EMA (exp-weighted half-life 10d)
 *        - PCVD_ACCEL (7d - 28d flow acceleration)
 *        - PCVD_RES_PURE (cross-sectional OLS residual CVD orthogonal to same-window return!)
 *        - TRADE_COUNT_MOM (log(trades_7d / trades_28d) — attention/activity surge!)
 *        - AVG_TRADE_SZ_MOM (log(avgSz_7d / avgSz_28d) — whale ticket-size growth!)
 *        - AMIHUD_ILLIQ (mean(|r|/qv) — illiquidity premium on Top-75!)
 *        - FLOW_X_MOM (rank(CVD_EQ) + rank(RM) — combined vs standalone!)
 *   5. Deep 2026 & ex-Top-10 Price-Only Autopsy
 *   6. Exact M=1,000 Causal Portfolio Frontier (Equal 1/3 vs 90d Risk Parity vs 50% Shrunk Kelly!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const P1D_DIR = '/Users/tenebrisx/token_scanner_cache/frontier_data/all697_perp_1d';
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = ['/Users/tenebrisx/token_scanner_cache/btc_2025_h1','/Users/tenebrisx/token_scanner_cache/eth_2025_h1','/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips','/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'];
const H2_VAULTS = ['/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2','/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1','/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos','/Users/tenebrisx/token_scanner_cache/token_scanner_90d'];
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const L10 = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000, M_TOTAL = 1000;
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (a, b) => { const n = a.length, ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i]-ma)*(b[i]-mb); da += (a[i]-ma)**2; db += (b[i]-mb)**2; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
async function loadJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
function bsearch(arr, ts) { let lo = 0, hi = arr.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; const t = arr[mid][0]; if (t === ts) return mid; if (t < ts) lo = mid + 1; else hi = mid - 1; } return -1; }
function build1hFrom15m(k15) {
  const out = []; let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); }
  }
  if (curH >= 0) out.push([curH, o, h, l, c, v, qv]);
  return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 8) continue;
    const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
    out.push([ts, +c[1], +c[2], +c[3], +c[4], +c[5], +c[7]]);
  }
  return out;
}

function rep(nm, arr, days, quiet = false) {
  let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
  for (let i = 0; i < arr.length; i++) { eq *= Math.max(0.001, 1 + arr[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const y = days[i].slice(0, 4); byYr.set(y, (byYr.get(y) || 1) * (1 + arr[i])); }
  const cagr = (Math.pow(eq / 10_000, 365 / arr.length) - 1) * 100;
  const d = computeDeflatedSharpeRatio(arr, { numTrials: M_TOTAL });
  const rA = arr.filter((_, i) => days[i] < '2024-01-01'), rB = arr.filter((_, i) => days[i] >= '2024-01-01');
  const srA = computeDeflatedSharpeRatio(rA, { numTrials: 1 }).srAnn, srB = computeDeflatedSharpeRatio(rB, { numTrials: 1 }).srAnn;
  const yrs = ['2021','2022','2023','2024','2025','2026'].map(y => `${y.slice(2)}:${byYr.has(y)?(((byYr.get(y)-1)*100>=0?'+':'')+((byYr.get(y)-1)*100).toFixed(0)):'-'}`).join(' ');
  if (!quiet) console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(7)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr/Math.max(0.1,dd)).toFixed(2)} | SR:${d.srAnn.toFixed(2)} (${srA.toFixed(2)}/${srB.toFixed(2)}) DSR:${(d.dsr*100).toFixed(1).padStart(4)}% | ${yrs}`);
  return { arr, eq, cagr, dd, sr: d.srAnn, srA, srB, dsr: d.dsr * 100 };
}

function solve3x3(A, b) {
  // Gaussian elimination for small positive-definite cov matrices (3x3)
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const d = M[i][i] || 1e-12;
    for (let j = i; j <= n; j++) M[i][j] /= d;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let j = i; j <= n; j++) M[r][j] -= f * M[i][j]; }
  }
  return M.map(r => r[n]);
}

async function main() {
  console.log('=== FRONTIER M1+M2: Loading 694 Zero-Survivorship Perps + Funding (M=1,000) ===');
  const bySymF = new Map();
  const addF = (s, ts, r) => { if (!Number.isFinite(ts) || !Number.isFinite(r)) return; if (!bySymF.has(s)) bySymF.set(s, new Map()); bySymF.get(s).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); };
  for (const f of (await fs.readdir(ARCH_FUND)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(ARCH_FUND, f))) addF(s, ts, Number(r)); } catch {} }
  for (const f of (await fs.readdir(UNSEEN_F)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); try { for (const [ts, r] of await loadJson(path.join(UNSEEN_F, f))) addF(s, ts, Number(r)); } catch {} }
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'funding')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); try { for (const x of await loadJson(path.join(dir, 'funding', f))) addF(s, x.time, Number(x.rate)); } catch {} } }

  const days = []; for (let ms = Date.UTC(2021, 0, 1); ms <= Date.UTC(2026, 10, 25); ms += DAY_MS) days.push(dayKey(ms));
  const D = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), s0 = dayIdx.get('2021-04-01'), dsOut = days.slice(s0);
  const files = (await fs.readdir(P1D_DIR)).filter(x => x.endsWith('.json'));
  const panel = [];
  for (const f of files) {
    const s = f.replace('.json', ''); if (STABLES.has(s)) continue;
    const arr = await loadJson(path.join(P1D_DIR, f)); if (arr.length < 20) continue;
    const pc = new Float64Array(D).fill(NaN), ph = new Float64Array(D), pqv = new Float64Array(D), ptr = new Float64Array(D), ptbq = new Float64Array(D), cvd = new Float64Array(D).fill(NaN), fund = new Float64Array(D), ret1 = new Float64Array(D).fill(NaN);
    let firstP = D;
    for (const r of arr) {
      const i = dayIdx.get(dayKey(r[0])); if (i === undefined) continue;
      pc[i] = r[4]; ph[i] = r[2]; pqv[i] = r[5]; ptr[i] = r[6]; ptbq[i] = r[7];
      if (r[5] > 0) cvd[i] = (2 * r[7] - r[5]) / r[5];
      if (i < firstP) firstP = i;
    }
    for (let i = 1; i < D; i++) if (pc[i] > 0 && pc[i-1] > 0) ret1[i] = pc[i]/pc[i-1] - 1;
    const fm = bySymF.get(s); if (fm) for (const [ts, fr] of fm) { const i = dayIdx.get(dayKey(ts)); if (i !== undefined) fund[i] += fr; }
    panel.push({ sym: s, pc, ph, pqv, ptr, ptbq, cvd, ret1, fund, firstP });
  }
  const btc = panel.find(x => x.sym === 'BTCUSDT');
  const btcR = btc.ret1;
  const alts = panel.filter(x => x.sym !== 'BTCUSDT'), bySym = new Map(alts.map(x => [x.sym, x]));

  // Precompute daily cross-sectional CVD median & percentile rank (scale/drift-proof!)
  const csMed = new Float64Array(D);
  const rankMap = alts.map(() => new Float32Array(D).fill(NaN)); // altIdx -> rank [0..1]
  const altIdx = new Map(alts.map((s, k) => [s.sym, k]));
  const yrCvd = {};
  for (let i = 0; i < D; i++) {
    const vals = [];
    for (let k = 0; k < alts.length; k++) {
      const s = alts[k];
      if (s.pqv[i] >= 5_000_000 && Number.isFinite(s.cvd[i])) vals.push([s.cvd[i], k]);
    }
    if (vals.length < 10) continue;
    vals.sort((a, b) => a[0] - b[0]);
    csMed[i] = vals[vals.length >> 1][0];
    for (let j = 0; j < vals.length; j++) rankMap[vals[j][1]][i] = j / (vals.length - 1);
    const y = days[i].slice(0, 4);
    if (!yrCvd[y]) yrCvd[y] = [];
    if (i % 3 === 0) for (const [v] of vals) yrCvd[y].push(v);
  }

  console.log('\n=== 1. STATIONARITY CHECK: YEARLY DAILY CVD DISTRIBUTION (694 alts, qv>=$5M) ===');
  for (const y of ['2021','2022','2023','2024','2025','2026']) {
    const a = yrCvd[y] || [];
    const sorted = [...a].sort((x, y) => x - y);
    console.log(`  ${y}: n=${String(a.length).padStart(5)} | mean=${mean(a).toFixed(4)} med=${median(a).toFixed(4)} std=${std(a).toFixed(4)} | P5=${sorted[Math.floor(a.length*0.05)].toFixed(4)} P95=${sorted[Math.floor(a.length*0.95)].toFixed(4)}`);
  }

  // Helper scores
  const eqCVD = (s, i, n) => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { sm += s.cvd[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; };
  const multiCVD = (s, i) => { const vs = [7,14,21,28].map(n => eqCVD(s, i, n)).filter(x => x != null); return vs.length >= 3 ? mean(vs) : null; };
  const multiRank = (s, i) => {
    const rk = rankMap[altIdx.get(s.sym)];
    const ls = [7,14,21,28].map(n => { let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(rk[k])) { sm += rk[k]; c++; } return c >= Math.ceil(n * 0.8) ? sm / c : null; }).filter(x => x != null);
    return ls.length >= 3 ? mean(ls) : null;
  };
  const persistCVD = (s, i, n = 21) => {
    let beats = 0, c = 0;
    for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { if (s.cvd[k] > csMed[k]) beats++; c++; }
    return c >= Math.ceil(n * 0.8) ? beats / c : null;
  };
  const tstatCVD = (s, i, n = 21) => {
    const vs = []; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) vs.push(s.cvd[k]);
    return vs.length >= Math.ceil(n * 0.8) && std(vs) > 1e-6 ? mean(vs) / std(vs) : null;
  };
  const winsorCVD = (s, i, n = 21, cap = 0.08) => {
    let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { sm += Math.max(-cap, Math.min(cap, s.cvd[k])); c++; }
    return c >= Math.ceil(n * 0.8) ? sm / c : null;
  };
  const emaCVD = (s, i, hl = 10) => {
    const a = 1 - Math.exp(-Math.LN2 / hl); let e = 0, w = 0, c = 0;
    for (let k = i - 45; k <= i; k++) if (k >= 0 && Number.isFinite(s.cvd[k])) { const wt = (1 - a) ** (i - k); e += wt * s.cvd[k]; w += wt; c++; }
    return c >= 20 && w > 0 ? e / w : null;
  };
  const accelCVD = (s, i) => { const a = eqCVD(s, i, 7), b = eqCVD(s, i, 28); return (a != null && b != null) ? a - b : null; };
  const tradeMom = (s, i) => {
    let a = 0, b = 0, ca = 0, cb = 0;
    for (let k = i - 6; k <= i; k++) if (k >= 0 && s.ptr[k] > 0) { a += s.ptr[k]; ca++; }
    for (let k = i - 27; k <= i - 7; k++) if (k >= 0 && s.ptr[k] > 0) { b += s.ptr[k]; cb++; }
    return (ca >= 5 && cb >= 14 && b > 0) ? Math.log((a / ca) / (b / cb)) : null;
  };
  const avgSzMom = (s, i) => {
    let qA = 0, tA = 0, qB = 0, tB = 0;
    for (let k = i - 6; k <= i; k++) if (k >= 0 && s.ptr[k] > 0) { qA += s.pqv[k]; tA += s.ptr[k]; }
    for (let k = i - 27; k <= i - 7; k++) if (k >= 0 && s.ptr[k] > 0) { qB += s.pqv[k]; tB += s.ptr[k]; }
    return (tA > 0 && tB > 0 && qB > 0) ? Math.log((qA / tA) / (qB / tB)) : null;
  };
  const amihud = (s, i, n = 21) => {
    let sm = 0, c = 0; for (let k = i - n + 1; k <= i; k++) if (k >= 0 && Number.isFinite(s.ret1[k]) && s.pqv[k] > 0) { sm += Math.abs(s.ret1[k]) / s.pqv[k]; c++; }
    return c >= 14 ? sm / c : null;
  };
  const resMom21 = (s, i, lb = 21, sk = 2) => {
    const xs = [], ys = [];
    for (let k = i - sk - 29; k <= i - sk; k++) if (k >= 1 && Number.isFinite(s.ret1[k]) && Number.isFinite(btcR[k])) { xs.push(btcR[k]); ys.push(s.ret1[k]); }
    if (xs.length < 20) return null;
    const mx = mean(xs), my = mean(ys); let cov = 0, vx = 0; for (let j = 0; j < xs.length; j++) { cov += (xs[j]-mx)*(ys[j]-my); vx += (xs[j]-mx)**2; }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
    const p0 = s.pc[i - sk - lb], p1 = s.pc[i - sk]; if (!(p0 > 0 && p1 > 0)) return null;
    let bc = 1; for (let k = i - sk - lb + 1; k <= i - sk; k++) bc *= (1 + (btcR[k] || 0));
    return (p1 / p0 - 1) - beta * (bc - 1);
  };

  // Precompute cross-sectional OLS PURE residual CVD (CVD_21 = a + b*RET_21 + eps) AND PURE residual RET (RET_21 = a + b*CVD_21 + eps)!
  const olsCvdEps = new Map(), olsRetEps = new Map();
  for (let i = s0; i < D; i++) {
    const rows = [];
    for (const s of alts) {
      if (i - s.firstP < 25 || !(s.pc[i] > 0) || !(s.pc[i-21] > 0) || s.pqv[i] < 5_000_000) continue;
      const c = eqCVD(s, i, 21), r = s.pc[i] / s.pc[i - 21] - 1;
      if (c != null && Number.isFinite(r)) rows.push({ sym: s.sym, qv: s.pqv[i], c, r: Math.max(-0.9, Math.min(3.0, r)) });
    }
    rows.sort((a, b) => b.qv - a.qv);
    const top = rows.slice(0, 75);
    if (top.length < 25) continue;
    const mc = mean(top.map(x => x.c)), mr = mean(top.map(x => x.r));
    let cov = 0, vc = 0, vr = 0;
    for (const x of top) { cov += (x.c - mc) * (x.r - mr); vc += (x.c - mc) ** 2; vr += (x.r - mr) ** 2; }
    const bCR = vr > 1e-8 ? cov / vr : 0, bRC = vc > 1e-8 ? cov / vc : 0;
    const mcMap = new Map(), mrMap = new Map();
    for (const x of top) { mcMap.set(x.sym, (x.c - mc) - bCR * (x.r - mr)); mrMap.set(x.sym, (x.r - mr) - bRC * (x.c - mc)); }
    olsCvdEps.set(i, mcMap); olsRetEps.set(i, mrMap);
  }

  // ---------- 2. EXACT Q1..Q5 MONOTONICITY PROOF (7d forward non-overlap incl. exact funding!) ----------
  console.log('\n=== 2. EXACT Q1..Q5 QUINTILE MONOTONICITY (Top-75, 7d fwd non-overlapping, n≈294 wks!) ===');
  const qStats = Array.from({ length: 5 }, () => ({ tot: [], price: [], fund: [], ret21: [], cvd: [], qv: [], tbr: [] }));
  for (let i = s0; i + 7 < D; i += 7) {
    const pool = [];
    for (const s of alts) {
      if (i - s.firstP < 14 || !(s.pc[i] > 0) || !(s.pc[i+7] > 0) || s.pqv[i] < 5_000_000) continue;
      let q7 = 0; for (let k = i - 6; k <= i; k++) q7 += s.pqv[k] || 0;
      const v = multiCVD(s, i); if (v == null) continue;
      const r21 = (s.pc[i-21] > 0) ? s.pc[i]/s.pc[i-21] - 1 : 0;
      let f7 = 0; for (let k = i + 1; k <= i + 7; k++) f7 += s.fund[k] || 0;
      const pr = s.pc[i + 7] / s.pc[i] - 1;
      pool.push({ v, tot: pr - f7, pr, fund: -f7, r21, qv: s.pqv[i] });
    }
    pool.sort((a, b) => b.qv - a.qv);
    const top = pool.slice(0, 75);
    if (top.length < 50) continue;
    top.sort((a, b) => a.v - b.v);
    const k = Math.floor(top.length / 5);
    for (let q = 0; q < 5; q++) {
      const slice = q === 4 ? top.slice(4 * k) : top.slice(q * k, (q + 1) * k);
      for (const x of slice) {
        qStats[q].tot.push(x.tot); qStats[q].price.push(x.pr); qStats[q].fund.push(x.fund);
        qStats[q].ret21.push(x.r21); qStats[q].cvd.push(x.v); qStats[q].qv.push(x.qv);
      }
    }
  }
  for (let q = 0; q < 5; q++) {
    const b = qStats[q];
    const wr = b.tot.filter(x => x > 0).length / b.tot.length * 100;
    console.log(`  Q${q+1} (n=${b.tot.length}) | CVD=${mean(b.cvd).toFixed(4)} r21=${(mean(b.ret21)*100).toFixed(1).padStart(5)}% ADV=$${(mean(b.qv)/1e6).toFixed(0).padStart(4)}M | 7d TOT=${(mean(b.tot)*100).toFixed(2).padStart(5)}% (Med ${(median(b.tot)*100).toFixed(2)}%) | PRICE=${(mean(b.price)*100).toFixed(2).padStart(5)}% FUND=${(mean(b.fund)*100).toFixed(2).padStart(5)}% | WR=${wr.toFixed(1)}%`);
  }

  // ---------- 3. RUN ALL 12+ ORDER-FLOW VARIANTS (Top-75, 7T, 14bp RT, SL+60%+5gap, M=1,000!) ----------
  function runCS(nm, fn, { topN = 75, minQv = 5_000_000, holdD = 7, qFrac = 0.2, useFund = true, oneWayFee = 0.0007, exclude = null, quiet = false, slPct = 0.60, gap = 0.05, skipNegF = null } = {}) {
    const tranches = Array.from({ length: holdD }, () => []);
    const dailyR = new Float64Array(D), prevW = new Map(), coinPnL = new Map(), yrP = {}, yrF = {};
    for (let i = 45; i < D; i++) {
      let rawDay = 0, dpD = 0, dfD = 0;
      for (const tr of tranches) for (const leg of tr) {
        if (leg.closed) continue;
        const s = bySym.get(leg.sym), p0 = s.pc[i - 1], p1 = s.pc[i], hi = s.ph[i];
        if (!(p0 > 0)) continue;
        const fr = useFund ? (s.fund[i] || 0) : 0;
        let dp = 0, df = -leg.w * fr;
        if (leg.w < 0 && slPct !== null && hi > 0 && hi >= leg.entry * (1 + slPct)) {
          dp = leg.w * (Math.max(leg.entry * (1 + slPct + gap), p0) / p0 - 1); leg.closed = true;
        } else if (p1 > 0) dp = leg.w * (p1 / p0 - 1);
        rawDay += dp + df; dpD += dp; dfD += df;
        if (i >= s0) coinPnL.set(leg.sym, (coinPnL.get(leg.sym) || 0) + dp + df);
      }
      const slot = i % holdD, pool = [];
      for (const s of alts) {
        if (exclude && exclude.has(s.sym)) continue;
        if (i - s.firstP < 14 || !(s.pc[i] > 0) || s.pqv[i] < minQv) continue;
        let q7 = 0; for (let k = i - 6; k <= i; k++) if (k >= 0) q7 += s.pqv[k] || 0;
        const v = fn(s, i); if (v === null || !Number.isFinite(v)) continue;
        pool.push({ s, q7, v });
      }
      pool.sort((a, b) => b.q7 - a.q7);
      const top = pool.slice(0, topN), nextTr = [];
      if (top.length >= 15) {
        top.sort((a, b) => a.v - b.v);
        const k = Math.max(2, Math.floor(top.length * qFrac));
        let shorts = top.slice(0, k);
        if (skipNegF !== null) shorts = top.filter(x => { let f3 = 0; for (let d = i-2; d <= i; d++) if (d >= 0) f3 += x.s.fund[d] || 0; return f3 > skipNegF; }).slice(0, k);
        const longs = top.slice(top.length - k);
        for (const x of shorts) nextTr.push({ sym: x.s.sym, w: -0.5 / shorts.length / holdD, entry: x.s.pc[i], closed: false });
        for (const x of longs) nextTr.push({ sym: x.s.sym, w: 0.5 / longs.length / holdD, entry: x.s.pc[i], closed: false });
      }
      tranches[slot] = nextTr;
      const newW = new Map(); for (const tr of tranches) for (const leg of tr) if (!leg.closed) newW.set(leg.sym, (newW.get(leg.sym) || 0) + leg.w);
      let fee = 0; for (const sym of new Set([...prevW.keys(), ...newW.keys()])) fee += Math.abs((newW.get(sym) || 0) - (prevW.get(sym) || 0)) * oneWayFee;
      prevW.clear(); for (const [k, v] of newW) prevW.set(k, v);
      dailyR[i] = rawDay - fee;
      if (i >= s0) { const y = days[i].slice(0, 4); yrP[y] = (yrP[y] || 0) + dpD; yrF[y] = (yrF[y] || 0) + dfD; }
    }
    return { ...rep(nm, Array.from(dailyR).slice(s0), dsOut, quiet), coinPnL, yrP, yrF };
  }

  console.log('\n=== 3. 12 ORDER-FLOW VARIANTS & PURE OLS DECOMPOSITION (Top-75, 7T, 14bp RT, M=1,000!) ===');
  const rBase = runCS('BASE: PCVD_EQ75_MULTI', multiCVD);
  const rRank = runCS('PCVD_RANK_DAILY (scale-free!)', multiRank);
  const rPers = runCS('PCVD_PERSIST (% > med, 21d)', (s, i) => persistCVD(s, i, 21));
  const rTst  = runCS('PCVD_TSTAT (mean/std, 21d)', (s, i) => tstatCVD(s, i, 21));
  const rWin  = runCS('PCVD_WINSOR (clip ±0.08, 21d)', (s, i) => winsorCVD(s, i, 21, 0.08));
  const rEma  = runCS('PCVD_EMA (half-life 10d)', (s, i) => emaCVD(s, i, 10));
  const rAcc  = runCS('PCVD_ACCEL (7d - 28d)', accelCVD);
  const rPureC= runCS('PURE_CVD_EPS (OLS ⊥ RET21!)', (s, i) => olsCvdEps.get(i)?.get(s.sym) ?? null);
  const rPureR= runCS('PURE_RET_EPS (OLS ⊥ CVD21!)', (s, i) => olsRetEps.get(i)?.get(s.sym) ?? null);
  const rTrM  = runCS('TRADE_COUNT_MOM (7v21d +)', tradeMom);
  const rSzM  = runCS('AVG_TRADE_SZ_MOM (7v21d +)', avgSzMom);
  const rAmi  = runCS('AMIHUD_ILLIQ (21d +)', (s, i) => amihud(s, i, 21));
  const rBlend= runCS('PCVD_MULTI + RM21 (0.5/0.5)', (s, i) => {
    const c = multiCVD(s, i), r = resMom21(s, i, 21, 2);
    return (c != null && r != null) ? (c / 0.025) + (r / 0.35) : null;
  });

  console.log('\n=== 4. PRICE-ONLY (0% FUND) & ex-TOP-10 CHECK ON TOP ORDER-FLOW VARIANTS ===');
  const rRankPO = runCS('PRICE-ONLY: PCVD_RANK_DAILY', multiRank, { useFund: false });
  const rTstPO  = runCS('PRICE-ONLY: PCVD_TSTAT_21d', (s, i) => tstatCVD(s, i, 21), { useFund: false });
  const rPersPO = runCS('PRICE-ONLY: PCVD_PERSIST_21d', (s, i) => persistCVD(s, i, 21), { useFund: false });
  const rPureCPO= runCS('PRICE-ONLY: PURE_CVD_EPS!', (s, i) => olsCvdEps.get(i)?.get(s.sym) ?? null, { useFund: false });
  const rPureRPO= runCS('PRICE-ONLY: PURE_RET_EPS!', (s, i) => olsRetEps.get(i)?.get(s.sym) ?? null, { useFund: false });
  const topR = [...rRank.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  runCS('RANK_DAILY ex-TOP-5', multiRank, { exclude: new Set(topR.slice(0,5).map(x=>x[0])) });
  runCS('RANK_DAILY ex-TOP-10', multiRank, { exclude: new Set(topR.slice(0,10).map(x=>x[0])) });
  const topT = [...rTst.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  runCS('TSTAT_21d ex-TOP-10', (s, i) => tstatCVD(s, i, 21), { exclude: new Set(topT.slice(0,10).map(x=>x[0])) });
  const topP = [...rPers.coinPnL.entries()].sort((a,b)=>b[1]-a[1]);
  runCS('PERSIST_21d ex-TOP-10', (s, i) => persistCVD(s, i, 21), { exclude: new Set(topP.slice(0,10).map(x=>x[0])) });
  console.log('  2026 Price vs Fund (MULTI):', `P=${((rBase.yrP['2026']||0)*100).toFixed(1)}% / F=${((rBase.yrF['2026']||0)*100).toFixed(1)}%`);
  const top26 = [...rBase.coinPnL.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 10);
  const bot26 = [...rBase.coinPnL.entries()].sort((a,b)=>a[1]-b[1]).slice(0, 5);
  console.log('  MULTI Top10 all-time:', top26.map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  console.log('  MULTI Bot5  all-time:', bot26.map(([k,v])=>`${k}:${(v*100).toFixed(1)}%`).join(' '));
  // Pure orthogonal test: Check correlation between PURE_CVD_EPS and PURE_RET_EPS!
  console.log(`  Corr(PURE_CVD_EPS, PURE_RET_EPS) = ${pearson(rPureC.arr, rPureR.arr).toFixed(3)}`);
  console.log(`  Corr(PCVD_RANK, PCVD_MULTI) = ${pearson(rRank.arr, rBase.arr).toFixed(3)} | Corr(PCVD_PERSIST, PCVD_MULTI) = ${pearson(rPers.arr, rBase.arr).toFixed(3)} | Corr(PCVD_TSTAT, PCVD_MULTI) = ${pearson(rTst.arr, rBase.arr).toFixed(3)}`);

  // ---------- 5. CAUSAL PORTFOLIO ALLOCATOR FRONTIER (M=1,000!) ----------
  console.log('\n=== 5. EXACT M=1,000 CAUSAL PORTFOLIO FRONTIER (C3 + T1_SPOT + BEST ORDER-FLOW!) ===');
  const symMaps = new Map();
  const addB = (sym, bars) => { if (!symMaps.has(sym)) symMaps.set(sym, new Map()); const m = symMaps.get(sym); for (const b of bars) m.set(b[0], b); };
  for (const f of (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(ARCH_K1H, f))); } catch {} }
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) { let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; } for (const f of fsL) { if (!f.includes('-15m-') || !f.endsWith('.zip')) continue; const s = f.split('-15m-')[0]; if (STABLES.has(s)) continue; if (!symFiles.has(s)) symFiles.set(s, []); symFiles.get(s).push(path.join(dir, f)); } }
  const entries = [...symFiles.entries()]; let ei = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (ei < entries.length) { const [s, ps] = entries[ei++]; ps.sort(); const m = new Map(); for (const p of ps) { try { for (const r of await loadZipCsv(p)) m.set(r[0], r); } catch {} } const k15 = [...m.values()].sort((a, b) => a[0] - b[0]); if (k15.length >= 96) addB(s, build1hFrom15m(k15)); } }));
  for (const dir of H2_VAULTS) { let fsL = []; try { fsL = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; } for (const f of fsL) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { const a = await loadJson(path.join(dir, 'klines15m', f)); if (a.length) addB(s, build1hFrom15m(a)); } catch {} } }
  for (const f of (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'))) { const s = f.replace('.json', ''); if (STABLES.has(s)) continue; try { addB(s, await loadJson(path.join(UNSEEN_K, f))); } catch {} }
  const altsH = [];
  for (const [s, m] of symMaps.entries()) { if (s === 'BTCUSDT') { symMaps.delete(s); continue; } const bars = [...m.values()].sort((a, b) => a[0] - b[0]); symMaps.delete(s); if (bars.length >= 200) altsH.push({ sym: s, bars, firstTs: bars[0][0], lastTs: bars[bars.length - 1][0], fund: bySymF.get(s) || new Map() }); }
  const c3Map = new Map(); let lock = -1;
  for (let ts = Date.UTC(2021, 0, 1); ts < Date.UTC(2026, 10, 26) - 96 * HOUR_MS; ts += HOUR_MS) {
    if (ts < lock) continue; let active = 0; const fl = [];
    for (const s of altsH) {
      if (ts < s.firstTs + 24 * HOUR_MS || ts > s.lastTs) continue;
      const idx = bsearch(s.bars, ts); if (idx < 24 || idx + 1 >= s.bars.length || s.bars[idx][0] - s.bars[idx - 24][0] !== 24 * HOUR_MS) continue;
      let qv = 0, flat = 0; for (let k = idx - 23; k <= idx; k++) { qv += s.bars[k][6] || 0; if (s.bars[k][2] === s.bars[k][3]) flat++; }
      if (qv < 1_000_000 || flat >= 6) continue; active++;
      if (((s.bars[idx][4] - s.bars[idx - 24][4]) / s.bars[idx - 24][4]) * 100 <= -15) fl.push({ s, idx, qv, g: s.bars[idx][4] > s.bars[idx][1] });
    }
    if (active < 40 || (fl.length / active) * 100 < 15) continue;
    const cand = fl.sort((a, b) => b.qv - a.qv).slice(0, 20), legs = [];
    for (const c of cand) {
      const leg = md => {
        let e = c.idx + 1;
        if (md === 'GREEN' && !c.g) { let fd = -1; for (let w = c.idx + 1; w <= Math.min(c.s.bars.length - 2, c.idx + 12); w++) if (c.s.bars[w][4] > c.s.bars[w][1]) { fd = w + 1; break; } if (fd < 0) return null; e = fd; }
        if (e >= c.s.bars.length || !(c.s.bars[e][1] > 0)) return null;
        const end = Math.min(c.s.bars.length - 1, e + 95); let f = 0; for (let j = e; j <= end; j++) f += -(c.s.fund.get(c.s.bars[j][0]) || 0) * 100;
        return Math.max(-100, ((c.s.bars[end][4] - c.s.bars[e][1]) / c.s.bars[e][1]) * 100 + f - 0.20);
      };
      const a = leg('PURE'), b = leg('GREEN');
      if (a !== null && b !== null) legs.push(0.5 * a + 0.5 * b); else if (a !== null) legs.push(0.5 * a); else if (b !== null) legs.push(0.5 * b);
    }
    const w = Math.min(0.50 / legs.length, 0.025);
    c3Map.set(dayKey(ts), w * legs.reduce((a, x) => a + x, 0) / 100);
    lock = ts + 96 * HOUR_MS;
  }
  const c3Arr = dsOut.map(d => c3Map.get(d) || 0);
  const l10D = L10.map(sym => panel.find(x => x.sym === sym)).filter(Boolean);
  const t1Full = new Float64Array(D), prevT1 = new Float64Array(l10D.length);
  for (let i = 55; i < D; i++) {
    let g = 0, f = 0;
    for (let j = 0; j < l10D.length; j++) {
      const s = l10D[j]; let w = 0;
      if (s.pc[i - 1] > 0) {
        let sm = 0, ok = 0; for (let k = i - 50; k < i; k++) if (s.pc[k] > 0) { sm += s.pc[k]; ok++; }
        const rs = []; for (let k = i - 20; k < i; k++) if (s.pc[k] > 0 && s.pc[k-1] > 0) rs.push(s.pc[k]/s.pc[k-1] - 1);
        const rv = std(rs) * Math.sqrt(365) * 100;
        if (ok === 50 && s.pc[i - 1] > sm / 50 && rv > 0) w = (1 / l10D.length) * Math.min(1, 25 / rv);
      }
      f += Math.abs(w - prevT1[j]) * 0.001; if (s.pc[i] > 0 && s.pc[i-1] > 0) g += w * (s.pc[i]/s.pc[i-1] - 1); prevT1[j] = w;
    }
    t1Full[i] = g - f;
  }
  const t1Arr = Array.from(t1Full).slice(s0);

  // Pick best robust flow variant for TRI frontier comparison
  const candidates = [['MULTI', rBase.arr], ['RANK', rRank.arr], ['TSTAT', rTst.arr], ['PERSIST', rPers.arr], ['PURE_CVD', rPureC.arr]];
  for (const [tag, arr] of candidates) {
    rep(`TRI Equal 1/3 (+${tag})`, dsOut.map((_, i) => (c3Arr[i] + t1Arr[i] + arr[i]) / 3), dsOut);
  }
  // Causal 90d Risk Parity & Expanding Shrunk Kelly on [C3, T1_SPOT, MULTI]
  const S = [c3Arr, t1Arr, rBase.arr];
  const rpOut = [], kellyOut = [];
  for (let i = 0; i < dsOut.length; i++) {
    let wRP = [1/3, 1/3, 1/3];
    if (i >= 90) {
      const iv = S.map(a => 1 / Math.max(0.003, std(a.slice(i - 90, i))));
      const sm = iv.reduce((a, b) => a + b, 0); wRP = iv.map(x => x / sm);
    }
    rpOut.push(wRP[0]*S[0][i] + wRP[1]*S[1][i] + wRP[2]*S[2][i]);
    let wK = [1/3, 1/3, 1/3];
    if (i >= 180) {
      const segs = S.map(a => a.slice(0, i));
      const mus = segs.map(a => mean(a));
      const cov = [0,1,2].map(r => [0,1,2].map(c => {
        const mr = mus[r], mc = mus[c]; let s = 0;
        for (let t = 0; t < i; t++) s += (segs[r][t] - mr) * (segs[c][t] - mc);
        return s / i + (r === c ? 1e-6 : 0);
      }));
      const raw = solve3x3(cov, mus.map(m => Math.max(1e-5, m))).map(x => Math.max(0.05, x));
      const sm = raw.reduce((a, b) => a + b, 0);
      const norm = raw.map(x => x / sm);
      wK = norm.map(x => 0.5 * x + 0.5 / 3); // 50% shrunk toward 1/3
    }
    kellyOut.push(wK[0]*S[0][i] + wK[1]*S[1][i] + wK[2]*S[2][i]);
  }
  rep('TRI Causal 90d RiskParity', rpOut, dsOut);
  rep('TRI Expanding 50% ShrunkKelly', kellyOut, dsOut);
  console.log('=== FRONTIER M1+M2 COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
