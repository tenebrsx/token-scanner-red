/**
 * PHASE 50D — UNSEEN 226-COIN `2025–2026` `1h`-RESOLUTION INDEPENDENT VERIFICATION
 *
 * Completely independent blind universe (`unseen_2025_2026_listings`, `226` new listings,
 * real `1h` OHLCV + real `funding` rates — hourly SL-vs-TP ordering, ZERO daily-bar ambiguity!).
 *
 * Tests BOTH structural laws discovered on `mega_7y/1d`:
 *   1. `SHORT_WATERFALL_DEFERRAL` (`ret7 < -35%`): cuts capitulation squeezes?
 *   2. `SHORT_TP` resting limit buy-to-cover (`-25% / -30% / -35% / -45%`):
 *      checked HOUR-BY-HOUR (SL `+100%` checked FIRST in every hour!) across BOTH:
 *        (a) ALL eligible weekly short entries (unconditional — zero signal fitting!)
 *        (b) Cross-sectional `CLV` bottom-`15%` short picks (signal-matched!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(os.homedir(), 'token_scanner_cache', 'unseen_2025_2026_listings');
const KDIR = path.join(DIR, 'klines1h');
const FDIR = path.join(DIR, 'funding');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

async function main() {
  const files = (await fs.readdir(KDIR)).filter((f) => f.endsWith('.json'));
  const coins = [];
  const dayVolByDay = new Map();
  const dailyByCoin = new Map();

  for (const f of files) {
    const sym = f.replace('.json', '');
    const bars = JSON.parse(await fs.readFile(path.join(KDIR, f), 'utf8'));
    if (bars.length < 24 * 20) continue;
    let fArr = [];
    try { fArr = JSON.parse(await fs.readFile(path.join(FDIR, f), 'utf8')); } catch {}
    const fMap = new Map();
    for (const [ts, rt] of fArr) {
      const hr = Math.floor(Number(ts) / 3_600_000) * 3_600_000;
      fMap.set(hr, (fMap.get(hr) || 0) + Number(rt || 0));
    }
    // Aggregate daily OHLC + CLV + qv strictly per UTC day for signal selection
    const dMap = new Map();
    for (const [ts, o, h, l, c, , qv] of bars) {
      const dk = new Date(ts).toISOString().slice(0, 10);
      const cur = dMap.get(dk);
      if (!cur) dMap.set(dk, { ts, o, h, l, c, qv: qv || 0 });
      else { cur.h = Math.max(cur.h, h); cur.l = Math.min(cur.l, l); cur.c = c; cur.qv += (qv || 0); }
    }
    coins.push({ sym, bars, fMap, dMap });
    dailyByCoin.set(sym, dMap);
  }
  console.log(`Loaded ${coins.length} unseen 2025–2026 perp listings (1h OHLCV + real funding).`);

  // Evaluate 168-hour (7d) short episodes stepping non-overlapping every 7d (strictly causal!)
  const allEp = [], wfEp = [], clvBottomEp = [];
  const simHour = (bars, fMap, startIdx, tpFrac, slFrac = 1.0, slipBps = 0, feeBps = 14) => {
    const entry = bars[startIdx][4]; // entry at close of signal hour
    if (!(entry > 0)) return null;
    const endIdx = Math.min(bars.length - 1, startIdx + 168);
    let fSum = 0, exitPx = bars[endIdx][4], hit = 'HOLD', hitHr = endIdx - startIdx, bothSameHr = false;
    for (let j = startIdx + 1; j <= endIdx; j++) {
      const [ts, , h, l] = bars[j];
      const hrTs = Math.floor(Number(ts) / 3_600_000) * 3_600_000;
      const slHit = slFrac != null && h >= entry * (1 + slFrac);
      const tpHit = tpFrac != null && l <= entry * (1 - tpFrac);
      if (slHit && tpHit) bothSameHr = true;
      if (slHit) {
        exitPx = entry * (1 + slFrac); hit = 'SL'; hitHr = j - startIdx; fSum += (fMap.get(hrTs) || 0) * 0.5; break;
      }
      if (tpHit) {
        exitPx = entry * (1 - tpFrac) * (1 + slipBps / 10_000); hit = 'TP'; hitHr = j - startIdx; fSum += (fMap.get(hrTs) || 0) * 0.5; break;
      }
      fSum += fMap.get(hrTs) || 0;
    }
    const netRet = (1 - exitPx / entry) + fSum - (feeBps / 10_000);
    return { netRet, hit, hitHr, bothSameHr, holdPxEnd: bars[endIdx][4], entry };
  };

  for (const c of coins) {
    const { sym, bars, fMap } = c;
    // Start at day 10 to allow 7d lookback
    for (let i = 24 * 10; i < bars.length - 168; i += 24 * 7) {
      const cNow = bars[i][4], c7 = bars[i - 168][4];
      if (!(cNow > 0) || !(c7 > 0)) continue;
      // 24h qv liquidity filter >= $3M
      let qv24 = 0; for (let k = i - 23; k <= i; k++) qv24 += bars[k][6] || 0;
      if (qv24 < 3e6) continue;
      const ret7 = cNow / c7 - 1;
      // 7d avg CLV (strictly causal)
      let clvSum = 0, clvN = 0;
      for (let d = 0; d < 7; d++) {
        let hi = -Infinity, lo = Infinity;
        for (let k = i - d * 24 - 23; k <= i - d * 24; k++) { if (bars[k][2] > hi) hi = bars[k][2]; if (bars[k][3] < lo) lo = bars[k][3]; }
        const cl = bars[i - d * 24][4];
        if (hi > lo) { clvSum += (2 * cl - hi - lo) / (hi - lo); clvN++; }
      }
      const clv7 = clvN ? clvSum / clvN : 0;
      const item = { sym, bars, fMap, i, ret7, clv7 };
      allEp.push(item);
      if (ret7 < -0.35) wfEp.push(item);
      if (clv7 < -0.25 && ret7 >= -0.35) clvBottomEp.push(item);
    }
  }

  const runSet = (nm, eps) => {
    console.log(`\n-- ${nm} (n=${eps.length} non-overlapping 7d episodes, real 1h SL-first!) --`);
    for (const [lbl, tp, slip] of [
      ['HOLD 7d (SL+100%)', null, 0],
      ['sTP 25% (0bp slip)', 0.25, 0],
      ['sTP 30% (0bp slip)', 0.30, 0],
      ['sTP 30% (+200bp slip)', 0.30, 200],
      ['sTP 35% (0bp slip)', 0.35, 0],
      ['sTP 35% (+200bp slip)', 0.35, 200],
      ['sTP 45% (0bp slip)', 0.45, 0]
    ]) {
      const rs = [], tps = [], sls = []; let both = 0, bounceSum = 0;
      for (const e of eps) {
        const o = simHour(e.bars, e.fMap, e.i, tp, 1.0, slip);
        if (!o) continue;
        rs.push(o.netRet);
        if (o.hit === 'TP') { tps.push(o); bounceSum += (o.holdPxEnd / (o.entry * (1 - tp)) - 1); }
        if (o.hit === 'SL') sls.push(o);
        if (o.bothSameHr) both++;
      }
      const wr = (rs.filter((x) => x > 0).length / rs.length) * 100;
      const sqz50 = (eps.filter((e) => e.bars[Math.min(e.bars.length - 1, e.i + 168)][4] / e.bars[e.i][4] - 1 >= 0.50).length / eps.length) * 100;
      const tpExtra = tps.length ? ` | avg bounce after TP=${(bounceSum / tps.length * 100) >= 0 ? '+' : ''}${(bounceSum / tps.length * 100).toFixed(2)}% sameHr=${both}` : ` | rawSqz>+50%=${sqz50.toFixed(1)}%`;
      console.log(`  ${lbl.padEnd(22)} | avg7d=${(mean(rs)*100 >= 0 ? '+' : '')}${(mean(rs)*100).toFixed(2)}% WR=${wr.toFixed(1)}% SL=${sls.length} TP=${tps.length}${tpExtra}`);
    }
  };

  runSet('ALL KEPT SHORTS (ret7 >= -35%)', allEp.filter((e) => e.ret7 >= -0.35));
  runSet('WATERFALL SHORTS (ret7 < -35%)', wfEp);
  runSet('WEAK-CLV NON-WF (clv<-0.25 & r7>=-35%)', clvBottomEp);
  console.log('\n=== PHASE 50D DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
