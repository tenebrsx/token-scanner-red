/**
 * 01_verify_329c_1m_cliff_and_spot.mjs — INDEPENDENT Out-of-Sample 1-MINUTE Verification
 * of R16's Ex-Funding Settlement Cliff Across ALL 329 Coins (`token_scanner_30d_1m_coins`
 * + `token_scanner_30d_enriched` fundingArr)!
 *
 * Also checks THE $1M MICROSTRUCTURE QUESTION:
 *   When perp1m drops inside [ft, ft+1m], does spot1m ALSO drop, OR stay flat (creating a
 *   real post-settlement perp-below-spot discount snapback)?
 *
 * Strictly streams 1 coin at a time (low RAM), checks exact data cracks (equity filter,
 * zero-vol, 2x wicks, spot1m overlap %, funding conflicts, settlement interval 1/2/4/8h,
 * Nov26-Dec10 vs Dec11-Dec26 split, day-clustered t-stats, coin breadth!).
 *
 * Zero edits outside R17, zero network, zero post-cutoff reads.
 * Trial status: OUT-OF-SAMPLE VERIFICATION of R16's discovery (+0 new strategy trials).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const D1M = path.join(C, 'token_scanner_30d_1m_coins');
const DENR = path.join(C, 'token_scanner_30d_enriched');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/verify_329c_1m_cliff.json';
const SPLIT_TS = Date.UTC(2026, 11, 11, 0, 0, 0); // Nov 26-Dec 10 vs Dec 11-Dec 26

const files = fs.readdirSync(D1M).filter((f) => f.endsWith('.json')).sort();
const audit = { files: files.length, excluded: [], noEnriched: 0, postCut: 0, zeroVolPerp: 0, wick2xPerp: 0, totalPerpRows: 0, totalSpotRows: 0, fundConflicts: 0, spotOverlapEvents: 0 };

const mkBkt = () => ({
  n: 0, coins: new Set(), perCoin: {}, days: new Map(),
  p_m30_m10: [], p_m10_m5: [], p_m5_m1: [], p_m1_0: [], p_0_p1: [], p_p1_p2: [], p_p2_p5: [], p_p5_p15: [], p_p15_p30: [],
  p_m30_p1: [], p_m5_p1: [], fundProxy: [],
  half1_0_p1: [], half2_0_p1: [],
  iv1_0_p1: [], iv4_0_p1: [], iv8_0_p1: [],
  // Spot-paired subset!
  sn: 0, s_m1_0: [], s_0_p1: [], s_p1_p5: [], s_p1_p15: [], p_s_0_p1: [], p_s_p1_p5: [], p_s_p1_p15: [], p_s_p1_p60: [],
});
const bk = {
  NEG_EXTREME_20bp: mkBkt(),
  NEG_MOD_5_20bp: mkBkt(),
  NEG_MILD_1_5bp: mkBkt(),
  NEUTRAL_1bp: mkBkt(),
  POS_3bp: mkBkt(),
};

for (const f of files) {
  const sym = f.replace('.json', '');
  if (isExcludedLongSym(sym)) { audit.excluded.push(sym); continue; }
  const ep = path.join(DENR, f);
  if (!fs.existsSync(ep)) { audit.noEnriched++; continue; }

  const raw1m = JSON.parse(fs.readFileSync(path.join(D1M, f), 'utf8'));
  const perp = raw1m.perp1m || [];
  const spot = raw1m.spot1m || [];
  if (!perp.length) continue;

  const pMap = new Map();
  for (const r of perp) {
    const [t, o, h, l, c, qv] = r;
    audit.totalPerpRows++;
    if (t >= CUTOFF_MS) { audit.postCut++; continue; }
    if (!(qv > 0)) audit.zeroVolPerp++;
    if (l > 0 && h / l >= 2.0) audit.wick2xPerp++;
    if (o > 0 && c > 0 && l > 0 && h >= l && h / l < 2.0) pMap.set(t, [o, c, qv]);
  }
  const sMap = new Map();
  for (const r of spot) {
    const [t, o, h, l, c] = r;
    audit.totalSpotRows++;
    if (t < CUTOFF_MS && o > 0 && c > 0 && l > 0 && h >= l && h / l < 2.0) sMap.set(t, [o, c]);
  }

  const enr = JSON.parse(fs.readFileSync(ep, 'utf8'));
  const fRaw = enr.fundingArr || [];
  const fMap = new Map(), bad = new Set();
  for (const e of fRaw) {
    const rt = Number(e?.time ?? e?.[0]), rr = Number(e?.rate ?? e?.[1]);
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bkTs = Math.round(rt / M1) * M1;
    if (fMap.has(bkTs)) { if (Math.abs(fMap.get(bkTs) - rr) > 1e-8) { bad.add(bkTs); audit.fundConflicts++; } }
    else fMap.set(bkTs, rr);
  }
  for (const ck of bad) fMap.delete(ck);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

  for (let j = 1; j < fArr.length; j++) {
    const [ft, frNow] = fArr[j];
    const [pt, prPrev] = fArr[j - 1];
    const ivH = Math.round((ft - pt) / HOUR);
    if (!(ivH >= 1 && ivH <= 8)) continue;

    // Strictly causal bucket by PREVIOUS settlement rate (never peeking at frNow!)
    const key = prPrev <= -0.0020 ? 'NEG_EXTREME_20bp'
      : prPrev <= -0.0005 ? 'NEG_MOD_5_20bp'
      : prPrev <= -0.0001 ? 'NEG_MILD_1_5bp'
      : Math.abs(prPrev) < 0.0001 ? 'NEUTRAL_1bp'
      : prPrev >= 0.0003 ? 'POS_3bp' : null;
    if (!key) continue;

    const offs = [-30, -10, -5, -1, 0, 1, 2, 5, 15, 30];
    if (offs.some((m) => !pMap.has(ft + m * M1))) continue;
    const pRet = (a, b) => ((pMap.get(ft + b * M1)[0] - pMap.get(ft + a * M1)[0]) / pMap.get(ft + a * M1)[0]) * 100;
    const b = bk[key];
    const r01 = pRet(0, 1);
    const rM5P1 = pRet(-5, 1);
    b.n++; b.coins.add(sym);
    (b.perCoin[sym] ||= []).push(r01);
    const dy = Math.floor(ft / DAY);
    let dv = b.days.get(dy); if (!dv) { dv = [0, 0]; b.days.set(dy, dv); } dv[0] += r01; dv[1]++;
    b.p_m30_m10.push(pRet(-30, -10)); b.p_m10_m5.push(pRet(-10, -5)); b.p_m5_m1.push(pRet(-5, -1));
    b.p_m1_0.push(pRet(-1, 0)); b.p_0_p1.push(r01); b.p_p1_p2.push(pRet(1, 2));
    b.p_p2_p5.push(pRet(2, 5)); b.p_p5_p15.push(pRet(5, 15)); b.p_p15_p30.push(pRet(15, 30));
    b.p_m30_p1.push(pRet(-30, 1)); b.p_m5_p1.push(rM5P1);
    // Approximate funding cash (mark1m unavailable in 30d_enriched, using ft open as proxy — explicitly labeled!)
    b.fundProxy.push(-frNow * 100);
    (ft < SPLIT_TS ? b.half1_0_p1 : b.half2_0_p1).push(r01);
    if (ivH === 1) b.iv1_0_p1.push(r01);
    else if (ivH === 4) b.iv4_0_p1.push(r01);
    else if (ivH === 8) b.iv8_0_p1.push(r01);

    // Spot-vs-Perp exact 1m paired check!
    const sOffs = [-1, 0, 1, 5, 15];
    if (sOffs.every((m) => sMap.has(ft + m * M1))) {
      audit.spotOverlapEvents++;
      const sRet = (a, z) => ((sMap.get(ft + z * M1)[0] - sMap.get(ft + a * M1)[0]) / sMap.get(ft + a * M1)[0]) * 100;
      b.sn++;
      b.s_m1_0.push(sRet(-1, 0));
      b.s_0_p1.push(sRet(0, 1));
      b.s_p1_p5.push(sRet(1, 5));
      b.s_p1_p15.push(sRet(1, 15));
      b.p_s_0_p1.push(r01);
      b.p_s_p1_p5.push(pRet(1, 5));
      b.p_s_p1_p15.push(pRet(1, 15));
      if (pMap.has(ft + 60 * M1)) b.p_s_p1_p60.push(pRet(1, 60));
    }
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const outBkt = {};
for (const [k, b] of Object.entries(bk)) {
  const dArr = [...b.days.values()].map(([s, c]) => s / c);
  const coinMeans = Object.entries(b.perCoin).map(([s, a]) => ({ sym: s, n: a.length, r01: r3(mean(a)) })).sort((x, y) => x.r01 - y.r01);
  const negCoins = coinMeans.filter((x) => x.r01 < 0).length;
  const top5Drop = new Set(coinMeans.slice(0, 5).map((x) => x.sym));
  const exT5Vals = Object.entries(b.perCoin).filter(([s]) => !top5Drop.has(s)).flatMap(([, a]) => a);
  outBkt[k] = {
    n: b.n, coins: b.coins.size, days: b.days.size, negCoins,
    perp1m: {
      m30_m10: r3(mean(b.p_m30_m10)), m10_m5: r3(mean(b.p_m10_m5)), m5_m1: r3(mean(b.p_m5_m1)),
      m1_0: r3(mean(b.p_m1_0)), p0_p1: r3(mean(b.p_0_p1)), p1_p2: r3(mean(b.p_p1_p2)),
      p2_p5: r3(mean(b.p_p2_p5)), p5_p15: r3(mean(b.p_p5_p15)), p15_p30: r3(mean(b.p_p15_p30)),
      m30_p1: r3(mean(b.p_m30_p1)), m5_p1: r3(mean(b.p_m5_p1)),
      fundProxyLong: r3(mean(b.fundProxy)),
      net0_p1_afterFundProxy: r3(mean(b.p_0_p1) + mean(b.fundProxy)),
      dayT_0_p1: r2(tOf(dArr)),
      exTop5WorstCoins_0_p1: exT5Vals.length ? r3(mean(exT5Vals)) : null,
      half1_Nov26_Dec10: b.half1_0_p1.length ? { n: b.half1_0_p1.length, r01: r3(mean(b.half1_0_p1)) } : null,
      half2_Dec11_Dec26: b.half2_0_p1.length ? { n: b.half2_0_p1.length, r01: r3(mean(b.half2_0_p1)) } : null,
      byInterval: {
        h1: b.iv1_0_p1.length ? { n: b.iv1_0_p1.length, r01: r3(mean(b.iv1_0_p1)) } : null,
        h4: b.iv4_0_p1.length ? { n: b.iv4_0_p1.length, r01: r3(mean(b.iv4_0_p1)) } : null,
        h8: b.iv8_0_p1.length ? { n: b.iv8_0_p1.length, r01: r3(mean(b.iv8_0_p1)) } : null,
      },
    },
    spotPaired: b.sn ? {
      sn: b.sn,
      spot_m1_0: r3(mean(b.s_m1_0)),
      spot_0_p1: r3(mean(b.s_0_p1)),
      perp_0_p1_same: r3(mean(b.p_s_0_p1)),
      perpMinusSpot_0_p1: r3(mean(b.p_s_0_p1) - mean(b.s_0_p1)),
      spot_p1_p5: r3(mean(b.s_p1_p5)),
      perp_p1_p5_same: r3(mean(b.p_s_p1_p5)),
      spot_p1_p15: r3(mean(b.s_p1_p15)),
      perp_p1_p15_same: r3(mean(b.p_s_p1_p15)),
      perp_p1_p60_same: b.p_s_p1_p60.length ? r3(mean(b.p_s_p1_p60)) : null,
    } : null,
    worst5Coins: coinMeans.slice(0, 5),
  };
}

fs.writeFileSync(OUT, JSON.stringify({ audit, buckets: outBkt }, null, 2) + '\n');

console.log('=== R17 OUT-OF-SAMPLE 329-COIN 1-MINUTE EX-FUNDING CLIFF + SPOT VS PERP ===');
console.log('AUDIT:', JSON.stringify(audit));
for (const [k, v] of Object.entries(outBkt)) {
  const p = v.perp1m, sp = v.spotPaired;
  console.log(`${k.padEnd(17)} | n=${String(v.n).padStart(5)} c=${String(v.coins).padStart(3)}(${v.negCoins} neg) d=${v.days} | [-5,-1]=${p.m5_m1}% [-1,0]=${p.m1_0}% [0,+1]=${p.p0_p1}%(t=${p.dayT_0_p1},exT5=${p.exTop5WorstCoins_0_p1}%) [+1,+2]=${p.p1_p2}% [+2,+5]=${p.p2_p5}% | fund=${p.fundProxyLong}% | H1=${p.half1_Nov26_Dec10?.r01}% H2=${p.half2_Dec11_Dec26?.r01}% | iv1/4/8=${p.byInterval.h1?.r01}/${p.byInterval.h4?.r01}/${p.byInterval.h8?.r01}%`);
  if (sp) console.log(`   SPOT_PAIRED(sn=${sp.sn}): spot[-1,0]=${sp.spot_m1_0}% spot[0,+1]=${sp.spot_0_p1}% vs perp[0,+1]=${sp.perp_0_p1_same}% (perp-spot=${sp.perpMinusSpot_0_p1}%) | post[+1,+5] s=${sp.spot_p1_p5}% p=${sp.perp_p1_p5_same}% | [+1,+15] s=${sp.spot_p1_p15}% p=${sp.perp_p1_p15_same}% | p[+1,+60]=${sp.perp_p1_p60_same}%`);
}
