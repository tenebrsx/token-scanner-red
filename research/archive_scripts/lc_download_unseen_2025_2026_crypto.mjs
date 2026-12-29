/**
 * Downloads 2025-01 -> 2026-11 monthly 1h klines + exact 8h fundingRate zips from
 * data.binance.vision for the UNSEEN 2025-2026 crypto USDT-M perp listings
 * (strictly excluding US/HK/KR equities, ETFs, FX, commodities, pre-IPO stock perps!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const OUT_DIR = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings';
const K_DIR = path.join(OUT_DIR, 'klines1h');
const F_DIR = path.join(OUT_DIR, 'funding');

const NON_CRYPTO = new Set([
  'AAOIUSDT','AAPLUSDT','ABBVUSDT','ACNUSDT','ADBEUSDT','AGPUUSDT','AKAMUSDT','ALABUSDT','AMATUSDT','AMCUSDT',
  'AMDLUSDT','AMDUSDT','AMGNUSDT','AMZNUSDT','ANETUSDT','ANTHROPICUSDT','APLDUSDT','APPUSDT','ARMUSDT','ASMLUSDT',
  'ASTSUSDT','AVGOUSDT','AXTIUSDT','BABAUSDT','BACUSDT','BEUSDT','BITOUSDT','BMNRUSDT','BNCUSDT','BRKBUSDT',
  'BXUSDT','BYDUSDT','CATUSDT','CBRSUSDT','CCJUSDT','CEGUSDT','CIENUSDT','CLUSDT','COHRUSDT','COINUSDT',
  'COPPERUSDT','COSTUSDT','CRCLUSDT','CRDOUSDT','CRMLUSDT','CRMUSDT','CRWDUSDT','CRWVUSDT','CSCOUSDT',
  'CSOPSAMSUNG2LUSDT','CSOPSKHYNIX2LUSDT','CVNAUSDT','CXMTUSDT','CYPHUSDT','DDOGUSDT','DELLUSDT','DISUSDT',
  'DJTUSDT','DKNGUSDT','DRAMUSDT','EBAYUSDT','EIDOUSDT','EQTUSDT','ETNUSDT','EWJUSDT','EWTUSDT','EWYUSDT',
  'EWZSUSDT','EWZUSDT','FLEXUSDT','FLNCUSDT','FRHCUSDT','FWDIUSDT','GDXUSDT','GEVUSDT','GIGADEVUSDT','GLWUSDT',
  'GMEUSDT','GOOGLUSDT','GPROUSDT','GSUSDT','HANMIUSDT','HDUSDT','HIMSUSDT','HK0625USDT','HK0700USDT','HK0992USDT',
  'HK1810USDT','HK1888USDT','HOODUSDT','HPEUSDT','HUTUSDT','HYUNDAIUSDT','IBITUSDT','IBKRUSDT','IBMUSDT','IGVUSDT',
  'INTCUSDT','INTWUSDT','IONQUSDT','IRENUSDT','IWMUSDT','JNJUSDT','JPMUSDT','KLACUSDT','KODEX200USDT','KORUUSDT',
  'KOUSDT','KSTRUSDT','KUAISHOUUSDT','LGELECTRONICSUSDT','LITEUSDT','LLYUSDT','LRCXUSDT','MARAUSDT','MCDUSDT',
  'MDBUSDT','MEITUANUSDT','METAUSDT','MINIMAXUSDT','MPUSDT','MRKUSDT','MRNAUSDT','MRVLUSDT','MSFTUSDT','MSTRUSDT',
  'MSTUUSDT','MUUSDT','MUUUSDT','MVLLUSDT','NATGASUSDT','NAVERUSDT','NBISUSDT','NETUSDT','NFLXUSDT','NIOUSDT',
  'NKEUSDT','NOKUSDT','NOWUSDT','NVDAUSDT','NVDLUSDT','NVOUSDT','OKLOUSDT','ONDSUSDT','OPENAIUSDT','ORCLUSDT',
  'OURAUSDT','OXYUSDT','PANWUSDT','PATHUSDT','PAYPUSDT','PDDUSDT','PFEUSDT','PLTRUSDT','POPMARTUSDT','PYPLUSDT',
  'QCOMUSDT','QQQUSDT','RDDTUSDT','RDWUSDT','RIVNUSDT','RKLBUSDT','RUMUSDT','SAMSUNGEMUSDT','SAMSUNGUSDT',
  'SECZUSDT','SHOPUSDT','SKDDUSDT','SKHYNIXUSDT','SKHYUSDT','SKUUUSDT','SMCIUSDT','SMHUSDT','SMRUSDT','SNDKUSDT',
  'SNOWUSDT','SNPSUSDT','SNXXUSDT','SOFIUSDT','SONYUSDT','SOXLUSDT','SOXSUSDT','SOXXUSDT','SPCXUSDT','SPYUSDT',
  'SQQQUSDT','STRCUSDT','STXXUSDT','TBTUSDT','TEAMUSDT','TEMUSDT','TENCENTUSDT','TERUSDT','TMFUSDT','TQQQUSDT',
  'TSLAUSDT','TSLLUSDT','TSMUSDT','TTWOUSDT','TWSTUSDT','TXNUSDT','TZAUSDT','UBERUSDT','UNHUSDT','UNITREEUSDT',
  'URNMUSDT','USARUSDT','USDBRLUSDT','UVXYUSDT','VKTXUSDT','VRTUSDT','VSTUSDT','VUSDT','WDCUSDT','WMTUSDT',
  'XAGUSDT','XAUTUSDT','XAUUSDT','XBIUSDT','XIAOMIUSDT','XLEUSDT','XOMUSDT','XPDUSDT','XPTUSDT','ZHIPUUSDT',
  'ZHONGJIUSDT','ZMUSDT','ZSUSDT'
]);

const MONTHS = [];
for (let y = 2025; y <= 2026; y++) {
  for (let m = 1; m <= 12; m++) {
    if (y === 2026 && m > 11) break;
    MONTHS.push(`${y}-${String(m).padStart(2, '0')}`);
  }
}

async function fetchUnzipCsv(url, tmpPrefix) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100) return null;
  const zp = `${tmpPrefix}.zip`;
  await fs.writeFile(zp, buf);
  try {
    const { stdout } = await execFileP('unzip', ['-p', zp], { maxBuffer: 12 * 1024 * 1024 });
    return stdout;
  } catch { return null; } finally { await fs.rm(zp, { force: true }).catch(() => {}); }
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(K_DIR, { recursive: true });
  await fs.mkdir(F_DIR, { recursive: true });
  const { missingFromBoth } = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/binance_all_um_symbols_2026.json', 'utf8'));
  // Keep ASCII crypto candidates only, skipping known stocks/ETFs/metals/FX
  const targets = missingFromBoth.filter((s) => /^[A-Z0-9]+USDT$/.test(s) && !NON_CRYPTO.has(s));
  console.log(`Downloading 2025-01 -> 2026-11 1h + fundingRate for ${targets.length} UNSEEN crypto candidates (${MONTHS.length} months)...`);

  let done = 0, saved = 0, kZips = 0, fZips = 0;
  let idx = 0;
  const workers = Array.from({ length: 18 }, async (_, wid) => {
    while (idx < targets.length) {
      const sym = targets[idx++];
      const kOut = path.join(K_DIR, `${sym}.json`);
      const fOut = path.join(F_DIR, `${sym}.json`);
      try { await fs.access(kOut); done++; saved++; continue; } catch {}

      const barsMap = new Map();
      const fundMap = new Map();
      await Promise.all(MONTHS.map(async (ym, mi) => {
        const kUrl = `https://data.binance.vision/data/futures/um/monthly/klines/${sym}/1h/${sym}-1h-${ym}.zip`;
        const csvK = await fetchUnzipCsv(kUrl, `/tmp/lc_k_${wid}_${mi}_${sym}`);
        if (csvK) {
          kZips++;
          for (const line of csvK.split('\n')) {
            if (!line || line[0] < '0' || line[0] > '9') continue;
            const c = line.split(','); if (c.length < 8) continue;
            const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
            barsMap.set(ts, [ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
          }
          const fUrl = `https://data.binance.vision/data/futures/um/monthly/fundingRate/${sym}/${sym}-fundingRate-${ym}.zip`;
          const csvF = await fetchUnzipCsv(fUrl, `/tmp/lc_f_${wid}_${mi}_${sym}`);
          if (csvF) {
            fZips++;
            for (const line of csvF.split('\n')) {
              if (!line || line[0] < '0' || line[0] > '9') continue;
              const c = line.split(','); if (c.length < 3) continue;
              const ts = Number(c[0]), rate = Number(c[2]);
              if (Number.isFinite(ts) && Number.isFinite(rate)) fundMap.set(ts, rate);
            }
          }
        }
      }));
      if (barsMap.size >= 200) {
        const bars = [...barsMap.values()].sort((a, b) => a[0] - b[0]);
        const funds = [...fundMap.entries()].sort((a, b) => a[0] - b[0]);
        await fs.writeFile(kOut, JSON.stringify(bars));
        await fs.writeFile(fOut, JSON.stringify(funds));
        saved++;
      }
      done++;
      if (done % 40 === 0 || done === targets.length) {
        console.log(`  [${done}/${targets.length}] saved=${saved} kZips=${kZips} fZips=${fZips} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
      }
    }
  });
  await Promise.all(workers);
  console.log(`DONE! Saved ${saved} unseen 2025-2026 crypto perp histories in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
