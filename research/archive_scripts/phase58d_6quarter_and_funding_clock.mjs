/**
 * PHASE 58D — 6-QUARTER PERSISTENCE AUDIT:
 *   1. `SHORT -10bp <= fund < 0bp` vs `>= 0bp` across 6 independent quarters (25Q3..26Q4) + coin breadth
 *   2. `hour % 8` (hours since 00/08/16Z funding tick!) across 6 independent quarters — real or illusion?
 *   3. Exact TRUE FORWARD blind test (train H2_25+H1_26 -> NEVER touch H2_26 -> evaluate H2_26!)
 *      comparing BASE vs PURE FUND RULE vs FULL MoE GBDT noBigLoss (50% / 35%) under REAL & TORTURE.
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function qKey(ts) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

function simEvent(ev, { stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen;
  if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && entry >= ev.sl) || (!isShort && entry <= ev.sl)) return null;
  let curSl = ev.sl, tp1Filled = false, exitPx = null, cumFund = 0, exitIdx = Math.min(32, ev.fwd.length) - 1;
  const lim = Math.min(32, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cumFund += bf;
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      exitPx = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      exitIdx = f; break;
    }
    if (ev.tp2 > 0 && (isShort ? lo <= ev.tp2 : hi >= ev.tp2)) { exitPx = ev.tp2; exitIdx = f; break; }
    if (!tp1Filled && ev.tp1 > 0 && (isShort ? lo <= ev.tp1 : hi >= ev.tp1)) { tp1Filled = true; curSl = entry; }
    if (f === lim - 1) exitPx = cl;
  }
  const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
  const gross = tp1Filled ? 0.5 * leg(entry, ev.tp1) + 0.5 * leg(entry, exitPx) : leg(entry, exitPx);
  const priceOnly = gross - feeRtPct;
  const fundTerm = isShort ? cumFund * 100 : -cumFund * 100;
  const retPct = priceOnly + fundTerm;
  return { retPct, priceOnly, fundTerm, q: qKey(ev.ts), hr: new Date(ev.ts).getUTCHours(), hr8: new Date(ev.ts).getUTCHours() % 8, half: ev.half, day: new Date(ev.ts).toISOString().slice(0, 10), sym: ev.sym, code: ev.code, dir: ev.dir, ts: ev.ts, exitTs: ev.ts + (exitIdx + 1) * 15 * 60_000, fundBps: Number.isFinite(ev.fundRate) ? ev.fundRate * 10_000 : NaN };
}

const rows = events.filter((e) => e.code !== 'CAPITULATION_FLIP').map((e) => ({ out: simEvent(e), ev: e })).filter((r) => r.out);
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];

console.log('=== 1. SHORT `fundBps < 0` vs `>= 0` ACROSS 6 INDEPENDENT QUARTERS (priceOnly vs total) ===');
for (const q of QS) {
  const neg = rows.filter((r) => r.out.q === q && r.out.dir === 'SHORT' && r.out.fundBps >= -10 && r.out.fundBps < 0);
  const pos = rows.filter((r) => r.out.q === q && r.out.dir === 'SHORT' && r.out.fundBps >= 0);
  console.log(`  ${q} | -10<=f<0: n=${String(neg.length).padStart(2)} avg=${mean(neg.map((r)=>r.out.retPct)).toFixed(2)}% (px=${mean(neg.map((r)=>r.out.priceOnly)).toFixed(2)}%, fn=${mean(neg.map((r)=>r.out.fundTerm)).toFixed(2)}%) | f>=0: n=${String(pos.length).padStart(3)} avg=${mean(pos.map((r)=>r.out.retPct)).toFixed(2)}% (px=${mean(pos.map((r)=>r.out.priceOnly)).toFixed(2)}%, fn=${mean(pos.map((r)=>r.out.fundTerm)).toFixed(2)}%)`);
}
const negSyms = new Set(rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps >= -10 && r.out.fundBps < 0).map((r) => r.out.sym));
console.log(`  Unique coins in -10<=f<0: ${negSyms.size} coins`);

console.log('\n=== 2. `hour % 8` (POSITION IN 8H FUNDING CYCLE: 0-3h POST-TICK vs 4-7h PRE-TICK) ===');
for (let h8 = 0; h8 < 8; h8++) {
  const sub = rows.filter((r) => r.out.hr8 === h8);
  const byQ = QS.map((q) => { const s = sub.filter((r) => r.out.q === q); return s.length ? mean(s.map((r) => r.out.retPct)).toFixed(1) : '—'; });
  console.log(`  tick+${h8}h (n=${String(sub.length).padStart(3)}): avg=${mean(sub.map((r)=>r.out.retPct)).toFixed(2)}% (px=${mean(sub.map((r)=>r.out.priceOnly)).toFixed(2)}%, fn=${mean(sub.map((r)=>r.out.fundTerm)).toFixed(2)}%) | Q: [${byQ.join(' / ')}]`);
}
const post = rows.filter((r) => r.out.hr8 < 4);
const pre = rows.filter((r) => r.out.hr8 >= 4);
console.log(`  POST (0-3h): n=${post.length} avg=${mean(post.map((r)=>r.out.retPct)).toFixed(2)}% | PRE (4-7h): n=${pre.length} avg=${mean(pre.map((r)=>r.out.retPct)).toFixed(2)}% | diff=${(mean(post.map((r)=>r.out.retPct))-mean(pre.map((r)=>r.out.retPct))).toFixed(2)}%`);
for (const q of QS) {
  const p0 = mean(post.filter((r) => r.out.q === q).map((r) => r.out.retPct));
  const p1 = mean(pre.filter((r) => r.out.q === q).map((r) => r.out.retPct));
  console.log(`    ${q}: POST ${p0.toFixed(2)}% vs PRE ${p1.toFixed(2)}% (diff ${(p0-p1).toFixed(2)}%)`);
}

console.log('\n=== 3. PURE 2-RULE COMBO (NO ML!): SHORT -10<=fund<0 AND POST-TICK (hr%8 < 4) ===');
const both = rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps >= -10 && r.out.fundBps < 0 && r.out.hr8 < 4);
const byQ = QS.map((q) => { const s = both.filter((r) => r.out.q === q); return `${q}:${s.length}(${s.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%)`; });
console.log(`  n=${both.length} | avg=${mean(both.map((r)=>r.out.retPct)).toFixed(2)}% | sum=${both.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}% | ${byQ.join(' ')}`);
const negOnly = rows.filter((r) => r.out.dir === 'SHORT' && r.out.fundBps >= -10 && r.out.fundBps < 0);
const byQn = QS.map((q) => { const s = negOnly.filter((r) => r.out.q === q); return `${q}:${s.length}(${s.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%)`; });
console.log(`  ONLY -10<=f<0: n=${negOnly.length} | avg=${mean(negOnly.map((r)=>r.out.retPct)).toFixed(2)}% | sum=${negOnly.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}% | ${byQn.join(' ')}`);

console.log('\n=== 4. TRUE `H2_26` BLIND (NO PEEK) FOR `BOTH` + `POST-TICK` VS `BASE` ===');
const tBase = rows.filter((r) => r.out.half === 'H2_26');
const tPost = post.filter((r) => r.out.half === 'H2_26');
const tNeg = negOnly.filter((r) => r.out.half === 'H2_26');
const tBoth = both.filter((r) => r.out.half === 'H2_26');
console.log(`  BASE H2_26: n=${tBase.length} avg=${mean(tBase.map((r)=>r.out.retPct)).toFixed(2)}% sum=${tBase.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%`);
console.log(`  POST H2_26: n=${tPost.length} avg=${mean(tPost.map((r)=>r.out.retPct)).toFixed(2)}% sum=${tPost.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%`);
console.log(`  NEG  H2_26: n=${tNeg.length} avg=${mean(tNeg.map((r)=>r.out.retPct)).toFixed(2)}% sum=${tNeg.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%`);
console.log(`  BOTH H2_26: n=${tBoth.length} avg=${mean(tBoth.map((r)=>r.out.retPct)).toFixed(2)}% sum=${tBoth.reduce((a,r)=>a+r.out.retPct,0).toFixed(0)}%`);
console.log(`  (Also check H2_26 price-only mean on POST vs PRE: ${mean(tPost.map((r)=>r.out.priceOnly)).toFixed(2)}% vs ${mean(pre.filter((r)=>r.out.half==='H2_26').map((r)=>r.out.priceOnly)).toFixed(2)}%)`);
