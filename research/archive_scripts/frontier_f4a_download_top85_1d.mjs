/**
 * FRONTIER F4A: Download Binance S3 `premiumIndexKlines (1d)` + `spot/um klines (1d, takerBuyQuoteVol!)`
 * for the TOP 80 liquid historical crypto symbols (2021-01 -> 2026-11) — super tiny, super fast!
 * Purpose: Test `SPOT_CVD (+)` & `PERP_BASIS (-)` (our 2 F1B survivors!) across the FULL cross-section!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const BASE = '/Users/tenebrisx/token_scanner_cache/frontier_data';
const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const H2_K = '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/klines15m';
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);

async function ensureDir(d) { await fs.mkdir(d, { recursive: true }); }
async function exists(p) { try { return (await fs.stat(p)).size > 20; } catch { return false; } }

async function pickTop80() {
  // Rank by total historical quote volume in 2021-2024 + 2026 H1, including delisted high-vol legends (LUNA, FTT, MATIC, EOS, etc.)
  const score = new Map();
  const add = async (dir, files) => {
    for (const f of files) {
      const s = f.replace('.json', '');
      if (STABLES.has(s) || !s.endsWith('USDT')) continue;
      if (/[^\x00-\x7F]/.test(s)) continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
        let sumQv = 0; for (let i = 0; i < arr.length; i++) sumQv += arr[i][6] || 0;
        const avg = arr.length ? sumQv / arr.length : 0;
        score.set(s, Math.max(score.get(s) || 0, avg * Math.sqrt(Math.min(20000, arr.length) / 5000)));
      } catch {}
    }
  };
  const a1 = (await fs.readdir(ARCH_K1H)).filter(x => x.endsWith('.json'));
  await add(ARCH_K1H, a1);
  // Also ensure major 2024-2026 liquid leaders are included
  const a2 = (await fs.readdir(H2_K)).filter(x => x.endsWith('.json'));
  await add(H2_K, a2);
  const a3 = (await fs.readdir(UNSEEN_K)).filter(x => x.endsWith('.json'));
  await add(UNSEEN_K, a3);
  const sorted = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 85).map(x => x[0]);
  return sorted;
}

function months() {
  const out = [];
  for (let y = 2021; y <= 2026; y++) for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
}

async function parseZip(buf, mode) {
  const tmp = path.join('/tmp', `f4_${process.pid}_${Math.random().toString(36).slice(2)}.zip`);
  await fs.writeFile(tmp, buf);
  try {
    const { stdout } = await execFileP('unzip', ['-p', tmp], { maxBuffer: 4 * 1024 * 1024 });
    const rows = [];
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const p = line.split(',');
      let ts = Number(p[0]);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      if (ts > 1e14) ts = Math.floor(ts / 1000);
      if (mode === 'prem') rows.push([ts, +p[4]]); // [ts, close]
      else rows.push([ts, +p[1], +p[2], +p[3], +p[4], +p[7], +p[8], +p[10]]); // [ts,o,h,l,c,qv,trades,tbQuote]
    }
    return rows;
  } finally { await fs.unlink(tmp).catch(() => {}); }
}

async function downloadKind(syms, kind, urlFn, mode) {
  const dir = path.join(BASE, kind);
  await ensureDir(dir);
  const ms = months();
  let done = 0;
  const idxRef = { i: 0 };
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (idxRef.i < syms.length) {
      const s = syms[idxRef.i++];
      const outP = path.join(dir, `${s}.json`);
      if (await exists(outP)) { done++; continue; }
      const map = new Map();
      // 12 months in parallel per coin
      for (let k = 0; k < ms.length; k += 12) {
        const batch = ms.slice(k, k + 12);
        await Promise.all(batch.map(async ym => {
          try {
            const r = await fetch(urlFn(s, ym), { signal: AbortSignal.timeout(15000) });
            if (!r.ok) return;
            const buf = Buffer.from(await r.arrayBuffer());
            for (const row of await parseZip(buf, mode)) map.set(row[0], row);
          } catch {}
        }));
      }
      if (map.size > 0) {
        await fs.writeFile(outP, JSON.stringify([...map.values()].sort((a, b) => a[0] - b[0])));
      }
      done++;
      if (done % 15 === 0 || done === syms.length) console.log(`[${kind}] ${done}/${syms.length} (last ${s}: ${map.size}d)`);
    }
  }));
}

async function main() {
  await ensureDir(BASE);
  const syms = await pickTop80();
  await fs.writeFile(path.join(BASE, 'top85_syms.json'), JSON.stringify(syms));
  console.log(`Selected ${syms.length} liquid symbols (sample: ${syms.slice(0, 12).join(', ')})`);
  await downloadKind(syms, 't85_spot_1d', (s, ym) => `https://data.binance.vision/data/spot/monthly/klines/${s}/1d/${s}-1d-${ym}.zip`, 'flow');
  await downloadKind(syms, 't85_perp_1d', (s, ym) => `https://data.binance.vision/data/futures/um/monthly/klines/${s}/1d/${s}-1d-${ym}.zip`, 'flow');
  await downloadKind(syms, 't85_prem_1d', (s, ym) => `https://data.binance.vision/data/futures/um/monthly/premiumIndexKlines/${s}/1d/${s}-1d-${ym}.zip`, 'prem');
  console.log('=== FRONTIER F4A COMPLETE ===');
}
main().catch(e => { console.error(e); process.exit(1); });
