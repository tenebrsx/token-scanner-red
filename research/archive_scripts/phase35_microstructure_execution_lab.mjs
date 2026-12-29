/**
 * PHASE 35 — MICROSTRUCTURE URGENCY, QUOTE-PULL & ADVERSE-FLOW EXECUTION LAB (`5.12M` `1m` BARS!)
 *
 * Tests causal HFT-style execution controls using S3 `30s bookDepth`, `5m metrics`, `1m takerImb`:
 *   - Control: `TAKER`, `TWAP30`, `ADAPT` (`r=0.05, w25, +5bp`)
 *   - Pre-trade (`t = i0-1`):
 *       `URG_OBI02`   : if directional `obi02 >= thr` (book pushing away!) -> cross immediately / TWAP
 *       `URG_TAKER`   : if directional `takerImb >= thr` (buyers/sellers sweeping away!) -> cross
 *       `URG_OI`      : if `|oiChg15mPct| >= 1.5%` (squeeze/cascade!) -> cross / TWAP
 *       `BACK_PULL`   : if same-side `pull5mPct <= -15%` (wall pulling into us!) -> quote `+12bp` deeper
 *       `VOL_OFFSET`  : scale passive offset dynamically by `rv30m` (`clamp(rv30m_bps * k, 0, 20)`)
 *   - In-flight (inspect bar `k`, act at bar `k+1` open — ZERO lookahead!):
 *       `FADE_CROSS`  : while waiting passive, if opposing sweep (`takerImb >= 0.65` & `obi02 >= 0.35`) -> cross `k+1`!
 *       `KNIFE_DODGE` : while waiting passive, if knife-dump (`takerImb <= -0.60` & `samePull <= -15%`) -> step limit `+12bp` deeper!
 *       `BOTH_DYN`    : `FADE_CROSS + KNIFE_DODGE`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [
    ...juneAdv.slice(0, 10).map((x) => x[1]),
    ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  ];
}

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35, slices = 6, stepMin = 5, cumPerm = 0) {
  const part = rem / slices;
  let cost = 0, perm = cumPerm;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * (drift + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function rv30Bps(fr, i0) {
  const rets = [];
  for (let k = Math.max(1, i0 - 30); k < i0; k++) {
    const a = fr[k - 1].c, b = fr[k].c;
    if (a > 0 && b > 0) rets.push(Math.log(b / a) * 10_000);
  }
  return rets.length >= 10 ? std(rets) : 12;
}

function simChild(fr, refPx, start, end, sd, sz, offBps, qFrac, cumPerm, { fadeCross = false, knifeDodge = false, pf = 0.35 } = {}) {
  const basePx = fr[start].o; if (!(basePx > 0)) return { cost: 0, maker: 0, addPerm: 0 };
  let lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
  let thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
  const bk0 = fr[Math.max(0, start - 1)];
  let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk0.bid02Usd || 10_000) : (bk0.ask02Usd || 10_000));
  let rem = sz, cost = 0, maker = 0, dodged = false, crossIdx = end;
  const dSign = sd === 'BUY' ? 1 : -1;

  for (let k = start; k < end && rem > 1; k++) {
    const f = fr[k];
    const hit = (sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr);
    if (hit) {
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) {
        const take = Math.min(rem, avail);
        const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
        cost += take * (ld + cumPerm + 2.0);
        maker += take; rem -= take;
        if (rem <= 1) break;
      }
    }
    // Strictly causal reaction for k+1 open!
    const dirTaker = dSign * (f.takerImb1m || 0);
    const dirObi02 = dSign * (f.obi02 || 0);
    const samePull = sd === 'BUY' ? (f.bidPull5mPct || 0) : (f.askPull5mPct || 0);
    if (fadeCross && k + 1 < end && dirTaker >= 0.65 && dirObi02 >= 0.35) {
      crossIdx = k + 1;
      break;
    }
    if (knifeDodge && !dodged && k + 1 < end && dirTaker <= -0.60 && samePull <= -15) {
      const np = fr[k + 1].o;
      if (np > 0) {
        lim = sd === 'BUY' ? np * (1 - 12 / 10_000) : np * (1 + 12 / 10_000);
        thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
        qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (f.bid02Usd || 10_000) : (f.ask02Usd || 10_000));
        dodged = true;
      }
    }
  }
  let addPerm = 0;
  if (rem > 1) {
    const px = fr[crossIdx].o, bk = fr[Math.max(0, crossIdx - 1)];
    const imp = estimateBookImpactBps(rem, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += rem * (drift + cumPerm + imp.totalBps + 5.0);
    addPerm = pf * imp.impactBps;
  }
  return { cost, maker, addPerm };
}

function runAdapt(fr, i0, sd, sz, { qFrac = 0.04, pf = 0.35, offBps = 5, fadeCross = false, knifeDodge = false, urgObi = 0, urgTaker = 0, urgOi = 0, backPull = false, volOffK = 0, useTwapOnUrg = false, passCapBps = 20 } = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0) || i0 + 170 >= fr.length) return null;
  const fPrev = fr[Math.max(0, i0 - 1)];
  const dSign = sd === 'BUY' ? 1 : -1;
  const dirObi02 = dSign * (fPrev.obi02 || 0);
  const dirTaker = dSign * (fPrev.takerImb1m || 0);
  const samePull = sd === 'BUY' ? (fPrev.bidPull5mPct || 0) : (fPrev.askPull5mPct || 0);

  if ((urgObi > 0 && dirObi02 >= urgObi) || (urgTaker > 0 && dirTaker >= urgTaker) || (urgOi > 0 && Math.abs(fPrev.oiChg15mPct || 0) >= urgOi)) {
    if (useTwapOnUrg) return { costBps: twapCost(fr, refPx, i0, sz, sd, pf, 6, 5, 0) / sz, makerFrac: 0 };
    const imp = estimateBookImpactBps(sz, sd, fPrev);
    return { costBps: imp.totalBps + 5.0, makerFrac: 0 };
  }

  let effOff = offBps;
  if (volOffK > 0) effOff = Math.max(0, Math.min(passCapBps, rv30Bps(fr, i0) * volOffK));
  if (backPull && samePull <= -15) effOff = Math.min(passCapBps, Math.max(effOff, 12));

  const b02 = Math.max(1000, sd === 'BUY' ? (fPrev.bid02Usd || 10_000) : (fPrev.ask02Usd || 10_000));
  if (sz <= 0.05 * b02) {
    // PASS5 -> TWAP30 (30+30+60m)
    let rem = sz, cost = 0, maker = 0, cur = i0;
    for (const w of [30, 30, 60]) {
      if (rem <= 1) break;
      const basePx = fr[cur].o; if (!(basePx > 0)) break;
      let lim = sd === 'BUY' ? basePx * (1 - effOff / 10_000) : basePx * (1 + effOff / 10_000);
      let thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      const bk = fr[Math.max(0, cur - 1)];
      let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
      const end = Math.min(fr.length - 35, cur + w);
      let crossed = false, dodged = false;
      for (let k = cur; k < end && rem > 1; k++) {
        const f = fr[k];
        if ((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr)) {
          const qv = f.qv || 0, tbq = f.tbq || 0;
          let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
          if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
          if (avail > 0) {
            const t = Math.min(rem, avail);
            const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
            cost += t * (ld + 2.0); maker += t; rem -= t;
          }
        }
        const dt = dSign * (f.takerImb1m || 0), do2 = dSign * (f.obi02 || 0);
        const sp = sd === 'BUY' ? (f.bidPull5mPct || 0) : (f.askPull5mPct || 0);
        if (fadeCross && rem > 1 && k + 1 < end && dt >= 0.65 && do2 >= 0.35) { cur = k + 1; crossed = true; break; }
        if (knifeDodge && !dodged && rem > 1 && k + 1 < end && dt <= -0.60 && sp <= -15) {
          const np = fr[k + 1].o;
          if (np > 0) {
            lim = sd === 'BUY' ? np * (1 - 12 / 10_000) : np * (1 + 12 / 10_000);
            thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
            qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (f.bid02Usd || 10_000) : (f.ask02Usd || 10_000));
            dodged = true;
          }
        }
      }
      if (crossed) break;
      cur = end;
    }
    if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, pf, 6, 5, 0);
    return { costBps: cost / sz, makerFrac: maker / sz };
  }

  const slices = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / slices;
  let cost = 0, maker = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const r = simChild(fr, refPx, start, Math.min(fr.length - 2, start + 25), sd, part, effOff, qFrac, cumPerm, { fadeCross, knifeDodge, pf });
    cost += r.cost; maker += r.maker; cumPerm += r.addPerm;
  }
  return { costBps: cost / sz, makerFrac: maker / sz };
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15);
  const splitTs = Date.UTC(2026, 9, 5);
  const tests = [
    ['TAKER',          (fr, i, sd, sz) => ({ costBps: estimateBookImpactBps(sz, sd, fr[Math.max(0, i - 1)]).totalBps + 5.0, makerFrac: 0 })],
    ['ADAPT (Stage2)', (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, {})],
    ['URG_OBI>=0.35',  (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgObi: 0.35 })],
    ['URG_OBI>=0.50',  (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgObi: 0.50 })],
    ['URG_OBI>=0.35TW',(fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgObi: 0.35, useTwapOnUrg: true })],
    ['URG_TKR>=0.50',  (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgTaker: 0.50 })],
    ['URG_OI>=1.5%TW', (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgOi: 1.5, useTwapOnUrg: true })],
    ['BACK_PULL15+12', (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { backPull: true })],
    ['VOL_OFF k=0.4',  (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { volOffK: 0.4 })],
    ['VOL_OFF k=0.8',  (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { volOffK: 0.8 })],
    ['OFF=+10bp',      (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { offBps: 10 })],
    ['OFF=+15bp',      (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { offBps: 15 })],
    ['FADE_CROSS',     (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { fadeCross: true })],
    ['KNIFE_DODGE',    (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { knifeDodge: true })],
    ['FADE+DODGE',     (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { fadeCross: true, knifeDodge: true })],
    ['ALL_MICRO',      (fr, i, sd, sz) => runAdapt(fr, i, sd, sz, { urgObi: 0.50, urgTaker: 0.60, useTwapOnUrg: true, backPull: true, volOffK: 0.4, fadeCross: true, knifeDodge: true })]
  ];
  const sizes = [1_000, 10_000, 50_000];
  const store = new Map();
  const add = (k, c, mk) => { let v = store.get(k); if (!v) { v = { c: [], mk: 0, n: 0 }; store.set(k, v); } v.c.push(c); v.mk += mk; v.n++; };

  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true, includeMetrics: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 8 !== 0) continue;
      const h = f.ts < splitTs ? 'H1' : 'H2';
      for (const sz of sizes) {
        for (const sd of ['BUY', 'SELL']) {
          for (let ti = 0; ti < tests.length; ti++) {
            const r = tests[ti][1](fr, i, sd, sz);
            if (!r || !Number.isFinite(r.costBps)) continue;
            add(`ALL|${sz}|${ti}`, r.costBps, r.makerFrac);
            add(`${h}|${sz}|${ti}`, r.costBps, r.makerFrac);
          }
        }
      }
    }
  }

  console.log('=== PHASE 35 MICROSTRUCTURE EXECUTION LAB (q=0.04, perm=0.35x walk-only, H1 vs BLIND H2) ===');
  console.log('Rule            | $1k ALL(H1/H2) p95   | $10k ALL(H1/H2) p95  | $50k ALL(H1/H2) p95  | $10k mk% / p99');
  for (let ti = 0; ti < tests.length; ti++) {
    const nm = tests[ti][0].padEnd(15);
    const cols = sizes.map((sz) => {
      const st = store.get(`ALL|${sz}|${ti}`);
      const h1 = mean(store.get(`H1|${sz}|${ti}`).c).toFixed(1);
      const h2 = mean(store.get(`H2|${sz}|${ti}`).c).toFixed(1);
      const p95 = pctile([...st.c].sort((a, b) => a - b), 0.95).toFixed(0);
      return `${mean(st.c).toFixed(1)}(${h1}/${h2})p${p95}`.padEnd(20);
    });
    const s10 = store.get(`ALL|10000|${ti}`);
    const p99 = pctile([...s10.c].sort((a, b) => a - b), 0.99).toFixed(0);
    const mk = ((s10.mk / s10.n) * 100).toFixed(0);
    console.log(`${nm} | ${cols.join(' | ')} | ${mk}% / p99:${p99}`);
  }
  console.log('=== PHASE 35 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
