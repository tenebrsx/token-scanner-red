/**
 * PHASE 57B — FORENSIC CHECK ON `CAPITULATION_FLIP 72h NO-SL` (AUC 0.690):
 * Real alpha or clustered crash-day / volatility-proxy / bull-beta illusion?
 *
 * Also checks the exact `NO-SL` risk (worst single trade, MAE, concurrent exposure!)
 * and single-feature AUCs across H2_25 | H1_26 | H2_26.
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

function aucScore(preds, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < preds.length; i++) (labels[i] > 0 ? pos : neg).push(preds[i]);
  if (!pos.length || !neg.length) return 0.5;
  let w = 0;
  for (const p of pos) for (const n of neg) w += p > n ? 1 : (p === n ? 0.5 : 0);
  return w / (pos.length * neg.length);
}

const caps = events.filter((e) => e.code === 'CAPITULATION_FLIP' && e.nextOpen > 0 && e.fwd?.length).map((e) => {
  const entry = e.nextOpen;
  const lim = Math.min(288, e.fwd.length);
  let cumFund = 0, minLo = entry;
  for (let f = 0; f < lim; f++) { cumFund += e.fwd[f][4]; if (e.fwd[f][2] < minLo) minLo = e.fwd[f][2]; }
  const exit = e.fwd[lim - 1][3];
  const retPct = ((exit - entry) / entry) * 100 - cumFund * 100 - 0.12;
  const maePct = ((minLo - entry) / entry) * 100;
  const day = new Date(e.ts).toISOString().slice(0, 10);
  return { ...e, retPct, maePct, day };
});

// Check date clustering!
const byDay = new Map();
for (const c of caps) {
  if (!byDay.has(c.day)) byDay.set(c.day, []);
  byDay.get(c.day).push(c);
}
const topDays = [...byDay.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8);
console.log(`Total CAPITULATION_FLIP: ${caps.length} events across ${byDay.size} unique days!`);
console.log('Top 8 clustered days:', topDays.map(([d, arr]) => `${d}:${arr.length}(avg ${mean(arr.map((x)=>x.retPct)).toFixed(1)}%)`).join(' | '));
const worst = [...caps].sort((a, b) => a.retPct - b.retPct).slice(0, 5);
const worstMae = [...caps].sort((a, b) => a.maePct - b.maePct).slice(0, 5);
console.log('Worst 5 trades (72h NO-SL):', worst.map((x) => `${x.sym}@${x.day}:${x.retPct.toFixed(1)}%`).join(', '));
console.log('Worst 5 MAE dips:', worstMae.map((x) => `${x.sym}@${x.day}:${x.maePct.toFixed(1)}%`).join(', '));

// Equal-weight per-DAY average (removes cluster duplication!)
console.log('\n=== UNCLUSTERED (1 EQUAL-WEIGHT BASKET PER DAY) ===');
for (const h of HALVES) {
  const daysH = [...byDay.entries()].filter(([, arr]) => arr[0].half === h);
  const dRets = daysH.map(([, arr]) => mean(arr.map((x) => x.retPct)));
  console.log(`  ${h}: ${daysH.length} days | avg/day ${(mean(dRets) >= 0 ? '+' : '') + mean(dRets).toFixed(2)}% | WR ${(dRets.filter((r) => r > 0).length / dRets.length * 100).toFixed(1)}%`);
}
// Exclude top 3 biggest cluster days!
const big3Days = new Set(topDays.slice(0, 3).map(([d]) => d));
const nonBig3 = caps.filter((c) => !big3Days.has(c.day));
console.log(`Ex-top-3 cluster days (${[...big3Days].join(', ')}): n=${nonBig3.length}, avg=${mean(nonBig3.map((x)=>x.retPct)).toFixed(2)}%, WR=${(nonBig3.filter((x)=>x.retPct>0).length/nonBig3.length*100).toFixed(1)}%`);
const big3Only = caps.filter((c) => big3Days.has(c.day));
console.log(`TOP-3 cluster days ONLY: n=${big3Only.length} (${(big3Only.length/caps.length*100).toFixed(1)}% of all trades!), avg=${mean(big3Only.map((x)=>x.retPct)).toFixed(2)}%, sum=${big3Only.reduce((s,x)=>s+x.retPct,0).toFixed(0)}%`);

// Single-feature AUC breakdown across H2_25 | H1_26 | H2_26!
console.log('\n=== SINGLE-FEATURE AUC ON CAPITULATION_FLIP (72h NO-SL) ===');
const fList = [
  ['slDistPct', (e) => e.slDistPct], ['chg24h', (e) => e.chg24h], ['chg72h', (e) => e.chg72h],
  ['oiChg4h', (e) => e.oiChg4h], ['fundRate', (e) => e.fundRate], ['breadth', (e) => e.breadth],
  ['btcChg24', (e) => e.btcChg24], ['btcChg7d', (e) => e.btcChg7d], ['btcAboveSma50', (e) => e.btcAboveSma50 ? 1 : 0],
  ['distLowAtr', (e) => e.distLowAtr], ['distHighAtr', (e) => e.distHighAtr], ['score', (e) => e.score],
  ['whale', (e) => e.whale], ['retail', (e) => e.retail], ['v5_rv20Pct', (e) => e.v5?.rv20Pct],
  ['v5_ret7Z', (e) => e.v5?.ret7Z], ['v5_clvZ', (e) => e.v5?.clvZ]
];
const rows = fList.map(([name, fn]) => {
  const byH = HALVES.map((h) => {
    const s = caps.filter((c) => c.half === h && Number.isFinite(Number(fn(c))));
    return aucScore(s.map((c) => Number(fn(c))), s.map((c) => c.retPct));
  });
  return { name, avg: mean(byH), byH };
}).sort((a, b) => Math.abs(b.avg - 0.5) - Math.abs(a.avg - 0.5));
for (const r of rows.slice(0, 10)) {
  console.log(`  ${r.name.padEnd(16)} AUC=${r.avg.toFixed(3)} [${r.byH.map((v)=>v.toFixed(3)).join(' / ')}]`);
}
