/**
 * Shadow Wallet A-Lab — Isolated Control-Group-A Challenger Suite (Paper-Only)
 *
 * COMPLETELY SEPARATE from frozen `Wallet A` (`data/paper_trades.json`), `P1`, `U1`, `V1-V5`,
 * `Q-10K`, `ml_dataset/`, `execMlShadow.js`, and `riskEngine.js`!
 *
 * Tracks 26 isolated research books head-to-head on live scans (`data/paper_trades_wallet_a_lab.json`),
 * ALL with TradFi exclusion (`isExcludedResMomSymbol` + local `CRMLUSDT`, allowing `BTCUSDT`), 1 open/symbol,
 * real funding rollover settlement, `20 bp` stop-slip on SL, `2 bp` maker / `5 bp` taker fees:
 *   1-9.  Existing `A_REBORN`, `A_REBORN_PRO`, `A_REBORN_PRO_1_5X`, `A_REBORN_PRO_10S`,
 *         `A_REBORN_10S_SL8`, `A_REBORN_PHYS_10S`, `A_MON_1`, `A_ML_NOUTC`, `SS_INV_WATCH`
 *   10.   `A_REBORN_SAFE_7Y`       (<=1.0x): SL8/50, skip CAP br>=55%, max 3 CAP/UTC day, DD-Brake 15/7.5->0.5x
 *   11.   `A_REBORN_SAFE_CAP5`     (<=1.0x): SL8/50, skip CAP br>=55%, CAP 0.5x (5%), DD-Brake 15/7.5->0.5x
 *   12.   `A_REBORN_SAFE_20S_C5`   (<=1.0x): 20s x 5% FS / 2.5% CAP, SL8/50, skip br>=55%, DD-Brake 15/7.5->0.5x
 *   13.   `A_REBORN_SAFE_20S_F50`  (<=1.0x, P18): same bunker + require systemic `flushRatePct >= 50%`
 *   14.   `A_REBORN_APEX_20S_F50D20` (<=1.0x, P18+P25): F50 + CAP `chg24h <= -20%` + rank `chg24h ASC`
 *   15.   `A_REBORN_APEX_V2`         (<=1.0x): fixes upside-down sizing (5% FS / 5% CAP!) + FS `cumFundBleedCut 5%`
 *   16.   `A_REBORN_APEX_ML_EXIT`    (<=1.0x): APEX_V2 + isolated pure-physics `LOGIT_PHYS` CAP SL-hazard exit (>=35%)
 *   17.   `A_REBORN_SAFE20_ML_EXIT`  (<=1.0x): SAFE_20S_C5 + FS `fCut5` + `LOGIT_PHYS` CAP SL-hazard exit (>=35%)
 *   18.   `A_REBORN_APEX_V3`         (<=1.0x): 5/5/5 PROXY CVD, skipFS fl>=50%, SS_INV>=+1bp 48h, PASS25, fCut5
 *   19.   `A_REBORN_MON_V2_10S`      (<=1.0x): ALL 3 states (0 trade limit!), Conviction Tilt + scale-free `wallet_a_monitor_v2` (P(SL)>=0.55, 1m ping telemetry / 1h exit gate) + `RED72` (FS+CAP)
 *   20.   `A_REBORN_MON_V2_20S`      (<=1.0x): Ultra-low-DD 20s x 5% sister of `MON_V2_10S`
 *   21.   `A_REBORN_HYB_V4_10S`      (<=1.0x): ALL 3 states (0 trade limit!), Tilt + HYBRID exit (`SOFT<0.30` on FS/CAP + `MON_V2>=0.55` on SS_INV, 1m ping telemetry / 1h exit gate) + `RED72` (FS+CAP)
 *   22.   `A_REBORN_HYB_V4_20S`      (<=1.0x): Ultra-low-DD 20s x 5% sister of `HYB_V4_10S`
 *   23.   `A_REBORN_ARMOR_V5_10S`    (<=1.0x): Hardened 10s (`ATR_TILT + CLUSTER_DECAY + BR_SOFT + SOFT35 + MonV2 SS + R72`, 0 skipped!)
 *   24.   `A_REBORN_ARMOR_V5_20S`    (<=1.0x): Hardened 20s GAP+20% 4Y survivor (`21-24 G20 $1,001, G35 $914, New223 DD 4.6%`!)
 *   25.   `A_REBORN_ARMOR_V5_20S_TR50` (<=1.0x): ARMOR V5 20s + `TRAIL MFE>=50%->+20%` (overlay core: 5.5Y V5+OVL30 $794,541 / 122% CAGR / SR 2.81 / Cal 5.05!)
 *   26.   `A_REBORN_ARMOR_V5_10S_TR50` (<=1.0x): ARMOR V5 10s + `TRAIL MFE>=50%->+20%` (high-torque overlay: 5.5Y V5+OVL30 $1.71M / 155% CAGR / SR 2.79 / Cal 6.08!)
 *
 * Executioner-hardened (Phase 76-77):
 *   - True all-market crypto-perp breadth (`fetchMarketBreadthPct`, 5m TTL, Binance->OKX->Gate, TradFi excluded)
 *   - Venue-scoped `oiHistoryBySym` (`VENUE:SYMBOL`) + exact same-venue OI backfill + fail-closed `oi4h` requirement
 *   - Predictable lagged-sigma winsorized ±4σ SPRT + Waudby-Smith–Ramdas anytime-valid Betting E-Process
 *   - Stub-margin guard (`>= max($10, 50% rawMargin)`) + realistic 85% isolated maintenance-margin liquidation
 *
 * Zero mutations to any existing wallet or ML store.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';
import { evaluateToken } from '../engine/stateMachine.js';
import { computeCandleCVDProxy } from '../engine/microstructure.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_a_lab.json');
const DEFAULT_MODEL_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_ml_shadow.json');
const DEFAULT_EXIT_MODEL_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_exit_logit.json');
const DEFAULT_MON_V2_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_monitor_v2.json');
const A_LAB_EXTRA_EXCLUDED = new Set(['CRMLUSDT']); // OKX equity perp (Critical Metals Corp.) kept local for isolation

const HOUR_MS = 3_600_000;
const LIM_CAP_MS = 10 * 60_000;
const LIM_PASS25_MS = 15 * 60_000;
const MAX_OPEN = 10;
const FIXED_MARGIN_USD = 100;
const START_BALANCE_USD = 1000;
const MIN_QV24_USD = 5_000_000;
const TAKER_FEE_PCT = 0.05;
const MAKER_FEE_PCT = 0.02;
const STOP_SLIP_PCT = 0.20;
const MAX_SL_CAP_FRAC = 0.35;
const MAX_FUND_ABS_PCT = 2.5;
const STALE_EXIT_GRACE_MS = 15 * 60_000;
const OI_MAX_SYMS = 400;
const OI_KEEP_HOURS = 12;
const OI_4H_MIN_AGE_MS = 3 * HOUR_MS;
const OI_4H_MAX_AGE_MS = 6 * HOUR_MS;
const FALLBACK_PRICE_TIMEOUT_MS = 4_000;
const OI_BACKFILL_TIMEOUT_MS = 3_000;
const OI_BACKFILL_RETRY_MS = 30 * 60_000;
const OI_BACKFILL_MAX_PER_SCAN = 5;

const DAILY_EQ_KEEP_DAYS = 730;
const SPRT_MIN_DAYS = 20;
const SPRT_MIN_ACTIVE_DAYS = 5;
const SPRT_H1_SR = 2.5;
const SPRT_ALPHA = 0.05;
const SPRT_BETA = 0.10;
const SPRT_UPPER = Number(Math.log((1 - SPRT_BETA) / SPRT_ALPHA).toFixed(2)); // +2.89
const SPRT_LOWER = Number(Math.log(SPRT_BETA / (1 - SPRT_ALPHA)).toFixed(2)); // -2.25
const EPROC_BOUND_CAP = 0.05; // 5% daily return clip for bounded betting martingale
const EPROC_THRESH = Number((1 / SPRT_ALPHA).toFixed(2)); // 20.0 (Ville inequality <= 5%)
const BREADTH_CACHE_TTL_MS = 5 * 60_000;
const BREADTH_TIMEOUT_MS = 4_000;
const ISOLATED_LIQ_LOSS_FRAC = 0.85; // ~85% margin loss approximates exchange maintenance margin + liq fee

let writeChain = Promise.resolve();
const oiBackfillAttemptMs = new Map();
let breadthCache = { atMs: 0, breadthPct: null, flushRatePct: null, universeSize: 0, source: 'none' };

export const A_LAB_BOOKS = Object.freeze([
  'A_REBORN',
  'A_REBORN_PRO',
  'A_REBORN_PRO_1_5X',
  'A_REBORN_PRO_10S',
  'A_REBORN_10S_SL8',
  'A_REBORN_PHYS_10S',
  'A_REBORN_SAFE_7Y',
  'A_REBORN_SAFE_CAP5',
  'A_REBORN_SAFE_20S_C5',
  'A_REBORN_SAFE_20S_F50',
  'A_REBORN_APEX_20S_F50D20',
  'A_REBORN_APEX_V2',
  'A_REBORN_APEX_V3',
  'A_REBORN_MON_V2_10S',
  'A_REBORN_MON_V2_20S',
  'A_REBORN_HYB_V4_10S',
  'A_REBORN_HYB_V4_20S',
  'A_REBORN_ARMOR_V5_10S',
  'A_REBORN_ARMOR_V5_20S',
  'A_REBORN_ARMOR_V5_20S_TR50',
  'A_REBORN_ARMOR_V5_10S_TR50',
  'A_REBORN_APEX_ML_EXIT',
  'A_REBORN_SAFE20_ML_EXIT',
  'A_MON_1',
  'A_ML_NOUTC',
  'SS_INV_WATCH'
]);

const BOOK_CFG = Object.freeze({
  A_REBORN:                 { maxOpen: 10, pctEq: 0,    cdHrs: 0,  leverage: 1.0, tpLongCapPct: 0,   slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_PRO:             { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_PRO_1_5X:        { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.5, tpLongCapPct: 1.0, slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_PRO_10S:         { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_10S_SL8:         { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_PHYS_10S:        { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 6, slCapFrac: 0.35, physSized: true,  skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_SAFE_7Y:         { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 3, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_SAFE_CAP5:       { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 0.5, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_SAFE_20S_C5:     { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 0.5, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_SAFE_20S_F50:    { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 50, maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 0.5, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_APEX_20S_F50D20: { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 50, maxCapChg24Pct: -20,  rankMode: 'chg_asc', maxCapPerDay: 0, capWeight: 0.5, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_REBORN_APEX_V2:         { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 50, maxCapChg24Pct: -20,  rankMode: 'chg_asc', maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: false, skipFsFlushPct: 0,  ssInvLong48: false, ssInvMinFundBps: 0, pass25Atr: false },
  A_REBORN_APEX_V3:         { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 50, maxCapChg24Pct: -20,  rankMode: 'chg_asc', maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 50, ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: false, useMonV2: false, red72Extend: false },
  A_REBORN_MON_V2_10S:      { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: true,  useMonV2: true,  red72Extend: true  },
  A_REBORN_MON_V2_20S:      { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: true,  useMonV2: true,  red72Extend: true,  softSlFrac: 0,    hybridMonV2: false },
  A_REBORN_HYB_V4_10S:      { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: true,  useMonV2: true,  red72Extend: true,  softSlFrac: 0.30, hybridMonV2: true  },
  A_REBORN_HYB_V4_20S:      { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: true,  useMonV2: true,  red72Extend: true,  softSlFrac: 0.30, hybridMonV2: true,  armorSizing: false },
  A_REBORN_ARMOR_V5_10S:    { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: false, useMonV2: true,  red72Extend: true,  softSlFrac: 0.35, hybridMonV2: true,  armorSizing: true  },
  A_REBORN_ARMOR_V5_20S:      { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: false, useMonV2: true,  red72Extend: true,  softSlFrac: 0.35, hybridMonV2: true,  armorSizing: true, trailArmPct: 0,  trailLockPct: 0  },
  A_REBORN_ARMOR_V5_20S_TR50: { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: false, useMonV2: true,  red72Extend: true,  softSlFrac: 0.35, hybridMonV2: true,  armorSizing: true, trailArmPct: 50, trailLockPct: 20 },
  A_REBORN_ARMOR_V5_10S_TR50: { maxOpen: 10, pctEq: 0.10, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: false, useProxyCvd: true,  skipFsFlushPct: 0,  ssInvLong48: true,  ssInvMinFundBps: 1, pass25Atr: true,  convictionTilt: false, useMonV2: true,  red72Extend: true,  softSlFrac: 0.35, hybridMonV2: true,  armorSizing: true, trailArmPct: 50, trailLockPct: 20 },
  A_REBORN_APEX_ML_EXIT:    { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 50, maxCapChg24Pct: -20,  rankMode: 'chg_asc', maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: true  },
  A_REBORN_SAFE20_ML_EXIT:  { maxOpen: 20, pctEq: 0.05, cdHrs: 24, leverage: 1.0, tpLongCapPct: 1.0, slAtr: 8, slCapFrac: 0.50, physSized: false, skipBrPct: 55, minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 0.5, ddBrakeHigh: 15, ddBrakeLow: 7.5, ddBrakeMult: 0.5, fundBleedCutPct: 5, mlExitCapLogit: true  },
  A_MON_1:                  { maxOpen: 10, pctEq: 0,    cdHrs: 0,  leverage: 1.0, tpLongCapPct: 0,   slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  A_ML_NOUTC:               { maxOpen: 10, pctEq: 0,    cdHrs: 0,  leverage: 1.0, tpLongCapPct: 0,   slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false },
  SS_INV_WATCH:             { maxOpen: 10, pctEq: 0,    cdHrs: 0,  leverage: 1.0, tpLongCapPct: 0,   slAtr: 6, slCapFrac: 0.35, physSized: false, skipBrPct: 0,  minFlushPct: 0,  maxCapChg24Pct: null, rankMode: 'qv',      maxCapPerDay: 0, capWeight: 1.0, ddBrakeHigh: 0,  ddBrakeLow: 0,   ddBrakeMult: 1.0, fundBleedCutPct: 0, mlExitCapLogit: false }
});

const BOOK_META = Object.freeze({
  A_REBORN: {
    label: 'A-Reborn (10s $100 · 48h NO-TP)',
    rules: 'FLIP_SHORT (fund<0, TAKER) + CAP_FLIP (oi<0, LIM 10m FB) · 48h NO-TP · SL min(35%, 6×ATR) · 1× $100'
  },
  A_REBORN_PRO: {
    label: 'A-Reborn Pro (20s 5% comp · Cd24h · TP+100%)',
    rules: 'A-Reborn core · 20 slots · 5% compounding equity · 24h symbol cooldown · +100% maker cap on LONG CAP · 1.0×'
  },
  A_REBORN_PRO_1_5X: {
    label: 'A-Reborn Pro 1.5× (20s 5% comp · Cd24h)',
    rules: 'A-Reborn Pro at 1.5× isolated margin (hard SL cap -54.5% worst leg in 18M, 0 liqs) · +100% LONG CAP TP'
  },
  A_REBORN_PRO_10S: {
    label: 'A-Reborn Pro 10s (10s 10% comp · SL6/35%)',
    rules: '10×10% comp, Cd24h, TP+100%, SL6/35 · 18M $5,451 (SR 3.21) · WARN: 21-24 GAP+20% $85 (-91.5%)'
  },
  A_REBORN_10S_SL8: {
    label: 'A-Reborn 10s SL8 (10s 10% comp · SL8/50%)',
    rules: 'Shadow SL comparison: min(50%, 8×ATR) · strict <=1.0× · 18M $6,799 / SR 3.60 (30d1m $979 vs $986)'
  },
  A_REBORN_PHYS_10S: {
    label: 'A-Reborn Phys 10s (FS atr% + CAP breadth)',
    rules: 'Physics sizer (<=1.0×): 18M $7,101 (SR 3.45), H1_25 $1,463, 30d1m +0.9% · WARN: 21-24 GAP+20% $66 (-93.4%)'
  },
  A_REBORN_SAFE_7Y: {
    label: 'A-Reborn Safe 7Y (SL8 · br<55 · 3C/d · Brk)',
    rules: '6Y survivor (<=1.0×): 21-24 $1,122 (G20 $577), H1_25 $1,180, New223 $1,859 (G20 $971), 18M $3,444 (SR 3.27, DSR60 97%)'
  },
  A_REBORN_SAFE_CAP5: {
    label: 'A-Reborn Safe CAP5 (SL8 · br<55 · CAP.5 · Brk)',
    rules: 'Low-DD 6Y survivor (<=1.0×): 21-24 $1,042 (G20 $564), H1_25 $1,255 (SR 1.68), New223 $1,651 (G20 $984), 18M $2,764 (8.6% DD)'
  },
  A_REBORN_SAFE_20S_C5: {
    label: 'A-Reborn Safe 20s CAP5 (Bunker · GAP+20%)',
    rules: 'Nuclear-bunker 6Y survivor (<=1.0×): 20s×5% FS / 2.5% CAP, SL8/50, br<55, Brk · 21-24 $1,098 (G20 $785, DD 12%), New223 $1,416 (G20 $1,139, DD 4%), 18M $1,862 (SR 3.38, DSR60 99%)'
  },
  A_REBORN_SAFE_20S_F50: {
    label: 'A-Reborn Safe 20s F50 (P18 flush≥50% · Bunker)',
    rules: 'P18 Hawkes/systemic-flush bunker (<=1.0×): CAP only when >=50% of all-market crypto perps <= -8% 24h · beats C5 on 3/3 GAP+20% ($791/$836/$1,179) & 30d1m ($996, DD 1.3% vs 1.7%)'
  },
  A_REBORN_APEX_20S_F50D20: {
    label: 'A-Reborn Apex 20s F50D20 (fl≥50 · chg≤-20% · chg↑)',
    rules: 'P18+P25 6/6-year-green apex bunker (<=1.0×): 20s×5% FS / 2.5% CAP, SL8/50, fl≥50%, CAP chg24h≤-20%, chg↑ rank · 21-24 $1,285 (2022:+$5, DD 3.7%, G20 $1,143!), H1_25 $1,124 (G20 $845), New223 $1,189 (DD 2.7%, G20 $1,103)'
  },
  A_REBORN_APEX_V2: {
    label: 'A-Reborn Apex V2 (5% FS / 5% CAP · fCut5)',
    rules: 'Autopsy-fixed Apex (<=1.0×): fixes upside-down sizing (CAP=5% vs 2.5%, PF 2.8-9.4!) + FS 5% funding-bleed cut · 21-24 $1,514 (G20 $1,282, ex5 +$405), H1_25 $1,260 (G20 $909), New223 $1,320 (G20 $1,216)'
  },
  A_REBORN_APEX_V3: {
    label: 'A-Reborn Apex V3 (PROXY · skipFS50 · SS_INV48 · P25)',
    rules: '113.94M real 1m leader (<=1.0×): 20s×5% FS/CAP/SS, local candle-proxy CVD (+41% CAP hammers), skip FS fl≥50%, SS_INV→LONG 48h (fund≥+1bp), fCut5, -0.25×ATR 15m maker · 18M 1m $2,344 (G20 $1,159, DD 4%), 21-24 $1,667 (G20 $1,390), H1_25 $1,264, New223 $1,384 (G20 $1,226)'
  },
  A_REBORN_MON_V2_10S: {
    label: 'A-Reborn MonV2 10s (ALL 3 · Tilt · SF≥0.55 · RED72)',
    rules: 'Zero trade limit (<=1.0×): 10s×10% FS/CAP/SS_INV48, PROXY CVD, P25, fCut5, physics Conviction Tilt [0.60–1.45×], scale-free wallet_a_monitor_v2 (1m ping telemetry / 1h exit ≥0.55, p=0.005 G20 & SL null), RED72 (FS+CAP only) · 18M 1m $10,547 (G20 $3,833, DD 11%, SL 6%), 21-24 $1,230/$509, H1_25 $1,627/$913, New223 $2,180/$1,165'
  },
  A_REBORN_MON_V2_20S: {
    label: 'A-Reborn MonV2 20s (ALL 3 · Ultra-Low DD · RED72)',
    rules: 'Zero trade limit ultra-low-DD sister (<=1.0×): 20s×5% FS/CAP/SS_INV48, PROXY CVD, P25, fCut5, Tilt, MonV2 (1m ping / 1h ≥0.55), RED72 (FS+CAP only) · 18M 1m $3,816 (G20 $2,494, DD 6%, SL 6%), 21-24 $1,321/$647, H1_25 $1,535/$1,129, New223 $1,826/$1,391'
  },
  A_REBORN_HYB_V4_10S: {
    label: 'A-Reborn HYB V4 10s (ALL 3 · Soft<.30 + MonV2 SS · R72)',
    rules: 'Zero trade limit champion (<=1.0×): 10s×10% FS/CAP/SS_INV48, PROXY CVD, P25, fCut5, Tilt, 1h HYBRID exit (SOFT slLeft<0.30 on FS/CAP + MonV2≥0.55 on SS_INV, 1m telemetry), RED72 (FS+CAP) · 18M 1m $14,976 (G20 $4,156, DD 12%, EX5 $6,458, CoinHash $4,745/$4,701), New223 $2,885/$1,539, H1_25 $1,196/$1,070, 21-24 $1,178/$558'
  },
  A_REBORN_HYB_V4_20S: {
    label: 'A-Reborn HYB V4 20s (ALL 3 · Ultra-Low DD · HYB)',
    rules: 'Zero trade limit ultra-low-DD champion (<=1.0×): 20s×5% FS/CAP/SS_INV48, PROXY CVD, P25, fCut5, Tilt, 1h HYBRID exit (SOFT<0.30 FS/CAP + MonV2≥0.55 SS_INV), RED72 · 18M 1m $4,937 (G20 $2,854, DD 6%), New223 $2,111/$1,617 (DD 8%), H1_25 $1,206/$1,144 (DD 5%), 21-24 $1,210/$710'
  },
  A_REBORN_ARMOR_V5_10S: {
    label: 'A-Reborn ARMOR V5 10s (ATR+Clust+BR · S35 · Hyb)',
    rules: 'Torture-hardened 10s (<=1.0×, 0 skipped): slDist tilt (<15→0.35×, ≥25→1.45×), BR soft CAP (fl≥50&chg≤-20→1.45×, fl<50→0.4×), 12h CAP cluster decay, [0.25–1.80×], SOFT<0.35 FS/CAP + MonV2≥0.55 SS_INV + R72 · 18M $11,747 (G20 $5,750, G35 $3,222), 21-24 $1,340/$927/$712, New223 $2,764/$2,318 (DD 9.1%)'
  },
  A_REBORN_ARMOR_V5_20S: {
    label: 'A-Reborn ARMOR V5 20s (4Y G20>$1k · Fortress)',
    rules: 'Torture-hardened 20s fortress (<=1.0×, 0 skipped): ATR_TILT + BR_SOFT + 12h CAP cluster decay + SOFT<0.35 FS/CAP + MonV2≥0.55 SS_INV + R72 · 18M $4,023 (G20 $3,029, G35 $2,444, DD 8%), 21-24 $1,295 (G20 $1,001, G35 $914, P(DD≥30%) 2%!), New223 $1,889/$1,731 (DD 4.6%)'
  },
  A_REBORN_ARMOR_V5_20S_TR50: {
    label: 'A-Reborn ARMOR 20s TR50 (OVL30 V5 King · 122% CAGR)',
    rules: 'ARMOR V5 20s + 1h trail (MFE≥50%→lock+20%, 3/3 zero-downside!) · 18M $4,337 (G20 $3,299), 21-24 $1,297/$1,004 · ★ 5.5Y STRICT <=1.0× V5+OVL30: $794,541 (122% CAGR, DD 24.1%, SR 2.81, Cal 5.05, ρ=+0.004, 0 ghost days) · EX-5C beats V5 on BOTH eras!'
  },
  A_REBORN_ARMOR_V5_10S_TR50: {
    label: 'A-Reborn ARMOR 10s TR50 (OVL30 V5 Turbo · 155% CAGR)',
    rules: 'ARMOR V5 10s + 1h trail (MFE≥50%→lock+20%) · ★ 5.5Y STRICT <=1.0× V5+OVL30: $1,707,629 (155% CAGR, DD 25.5%, SR 2.79, Cal 6.08, ρ=+0.010) · G20+2×V5: $439,071 (99% CAGR, Cal 3.20)'
  },
  A_REBORN_APEX_ML_EXIT: {
    label: 'A-Reborn Apex ML Exit (V2 + LogitSL≥35%)',
    rules: 'APEX_V2 + isolated pure-physics CAP SL-hazard logit (models/wallet_a_exit_logit.json, 2021-24 only, p=0.007 vs random-exit null 3/3 sets) · 21-24 $1,521 (G20 $1,347, SL 4%), H1_25 $1,272 (G20 $925), New223 $1,335 (G20 $1,227)'
  },
  A_REBORN_SAFE20_ML_EXIT: {
    label: 'A-Reborn Safe20 ML Exit (br<55 + fCut5 + LogitSL≥35%)',
    rules: 'High-sample live ML-exit shadow (<=1.0×): SAFE_20S_C5 + FS fCut5 + LOGIT_PHYS CAP P(SL)≥35% · cuts SL% 30-67% (19→10, 25→17, 15→5%) · H1_25 $1,228 (G20 $850), New223 G20 $1,226 (note: 30d1m $985 vs $993 base)'
  },
  A_MON_1: {
    label: 'A-Mon-1 (FS[-10,0)bp 8h + CAP48 oi<0)',
    rules: 'FLIP_SHORT (-10≤fund<0bp, 8h TP1/TP2, TAKER) + CAP_FLIP (oi<0, 48h NO-TP, LIM 10m FB) · 1× $100'
  },
  A_ML_NOUTC: {
    label: 'A-ML noUTC (MoE GBDT noBigLoss p65)',
    rules: 'NON-CAP 8h TP1/TP2 filtered by models/wallet_a_ml_shadow.json (10-seed noUTC p65) · TAKER · 1× $100'
  },
  SS_INV_WATCH: {
    label: 'SS-Inv Watch (STRONG_SHORT inverted BUY 8h)',
    rules: 'Watch-only hypothesis: invert STRONG_SHORT → LONG 8h · SL min(35%, 6×ATR) · 1× $100'
  }
});

let cachedModel = null;
let cachedModelPath = null;
let cachedExitModel = null;
let cachedExitModelPath = null;
let cachedMonV2 = null;
let cachedMonV2Path = null;

async function loadModelOnce(modelPath = DEFAULT_MODEL_PATH) {
  if (cachedModel && cachedModelPath === modelPath) return cachedModel;
  try {
    const raw = JSON.parse(await fs.readFile(modelPath, 'utf8'));
    if (raw?.schema === 'wallet_a_ml_shadow_v1' && raw?.states && Array.isArray(raw?.features)) {
      cachedModel = raw;
      cachedModelPath = modelPath;
      return cachedModel;
    }
  } catch {}
  return null;
}

async function loadExitModelOnce(exitModelPath = DEFAULT_EXIT_MODEL_PATH) {
  if (cachedExitModel && cachedExitModelPath === exitModelPath) return cachedExitModel;
  try {
    const raw = JSON.parse(await fs.readFile(exitModelPath, 'utf8'));
    if (raw?.schema === 'wallet_a_exit_logit_v1' && raw?.capSlHazardLogit?.w && Array.isArray(raw?.checkpointsHours)) {
      cachedExitModel = raw;
      cachedExitModelPath = exitModelPath;
      return cachedExitModel;
    }
  } catch {}
  return null;
}

async function loadMonV2Once(monV2Path = DEFAULT_MON_V2_PATH) {
  if (cachedMonV2 && cachedMonV2Path === monV2Path) return cachedMonV2;
  try {
    const raw = JSON.parse(await fs.readFile(monV2Path, 'utf8'));
    if (raw?.schema === 'wallet_a_monitor_v2' && Array.isArray(raw?.w) && Array.isArray(raw?.mu) && Array.isArray(raw?.sd)) {
      cachedMonV2 = raw;
      cachedMonV2Path = monV2Path;
      return cachedMonV2;
    }
  } catch {}
  return null;
}

/**
 * Pure deterministic scorer for scale-free `models/wallet_a_monitor_v2.json` (universal SL-hazard).
 * Normalizes remaining stop distance, curR, and MFE by `slDistPct` so 1m and 1h regimes share exact parity.
 */
export function scoreMonitorV2(monModel, featObj) {
  if (!monModel || !Array.isArray(monModel.features) || !Array.isArray(monModel.w) || !Array.isArray(monModel.mu) || !Array.isArray(monModel.sd)) {
    return { available: false, prob: null, threshold: null, shouldExit: false };
  }
  const slDistPct = Number(featObj?.slDistPct);
  if (!(Number.isFinite(slDistPct) && slDistPct > 0)) {
    return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55), shouldExit: false };
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rawVec = {
    fracTime: Number(featObj?.fracTime),
    slLeftFrac: clamp(Number(featObj?.slLeftPct) / slDistPct, 0, 1.5),
    curR_atr: clamp(Number(featObj?.curR) / slDistPct, -1.5, 3),
    mfe_atr: clamp(Number(featObj?.mfe) / slDistPct, 0, 4),
    flNow: Number(featObj?.flNow),
    brNow: Number(featObj?.brNow)
  };
  let z = Number(monModel.b0 || 0);
  for (let i = 0; i < monModel.features.length; i++) {
    const v = rawVec[monModel.features[i]];
    if (!Number.isFinite(v)) {
      return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55), shouldExit: false };
    }
    const sd = Math.max(1e-6, Number(monModel.sd[i] || 1));
    const zi = clamp((v - Number(monModel.mu[i] || 0)) / sd, -4, 4);
    z += zi * Number(monModel.w[i] || 0);
  }
  const prob = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
  const threshold = Number(monModel.threshold ?? 0.55);
  return { available: true, prob: Number(prob.toFixed(4)), threshold, shouldExit: prob >= threshold };
}

/**
 * Pure physics Conviction Tilt `[0.60x..1.45x]` keeping ALL trades active (zero trade-count limit!).
 * Trained-sign verified across 4/4 datasets: FS favors high-ATR exhaustion; CAP favors systemic flush+deep drop.
 */
export function computeConvictionTilt(code, atrPct, breadthPct, flushRatePct, chg24hPct) {
  if (code === 'FLIP_SHORT') {
    if (!Number.isFinite(atrPct) || atrPct <= 0) return 1.0;
    return atrPct >= 3.0 ? 1.4 : (atrPct < 1.5 ? 0.65 : 1.0);
  }
  if (code === 'CAPITULATION_FLIP') {
    if (flushRatePct !== null && Number.isFinite(flushRatePct) && flushRatePct >= 50 && Number.isFinite(chg24hPct) && chg24hPct <= -20) return 1.45;
    if (Number.isFinite(breadthPct) && breadthPct >= 55) return 0.6;
    return 1.0;
  }
  return 1.0;
}

/**
 * Pure torture-hardened ARMOR V5 continuous sizing `[0.25x..1.80x]` (ZERO skipped trades!).
 * Plugs the 3 holes found by phase109:
 *   1) Low-vol (`slDist < 15%`) leak (-0.76% 21-24 vs +4..+10.4% >=15% SL on 3/3 sets)
 *   2) Non-systemic calm-market CAP dips (`fl < 50% -> 0.40x` vs `fl>=50 & chg<=-20 -> 1.45x`)
 *   3) Same-12h correlated crash clustering (`0-1: 1.0x | 2-3: 0.70x | 4-5: 0.50x | 6+: 0.35x`)
 */
export function computeArmorSizeMult(code, slDistPct, flushRatePct, chg24hPct, recentCapCount12h = 0) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let mult = 1.0;
  if (Number.isFinite(slDistPct) && slDistPct > 0) {
    mult *= slDistPct < 15 ? 0.35 : (slDistPct >= 25 ? 1.45 : 1.0);
  }
  if (code === 'CAPITULATION_FLIP') {
    if (flushRatePct !== null && Number.isFinite(flushRatePct)) {
      if (flushRatePct >= 50 && Number.isFinite(chg24hPct) && chg24hPct <= -20) mult *= 1.45;
      else if (flushRatePct < 50) mult *= 0.40;
    }
    const rc = Number(recentCapCount12h || 0);
    mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
  }
  return Number(clamp(mult, 0.25, 1.80).toFixed(4));
}

/**
 * Pure deterministic scorer for isolated `models/wallet_a_exit_logit.json` (`CAPITULATION_FLIP` SL-hazard).
 */
export function scoreCapSlHazard(exitModel, featObj) {
  const m = exitModel?.capSlHazardLogit;
  if (!m || !Array.isArray(m.features) || !Array.isArray(m.w) || !Array.isArray(m.mu) || !Array.isArray(m.sd)) {
    return { available: false, prob: null, threshold: null, shouldExit: false };
  }
  let z = Number(m.b0 || 0);
  for (let i = 0; i < m.features.length; i++) {
    const v = Number(featObj?.[m.features[i]]);
    if (!Number.isFinite(v)) return { available: false, prob: null, threshold: exitModel.threshold ?? 0.35, shouldExit: false };
    const sd = Math.max(1e-6, Number(m.sd[i] || 1));
    const zi = Math.max(-5, Math.min(5, (v - Number(m.mu[i] || 0)) / sd));
    z += zi * Number(m.w[i] || 0);
  }
  const prob = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
  const threshold = Number(exitModel.threshold ?? 0.35);
  return { available: true, prob: Number(prob.toFixed(4)), threshold, shouldExit: prob >= threshold };
}

function emptyBook(id) {
  return {
    id,
    label: BOOK_META[id]?.label || id,
    rules: BOOK_META[id]?.rules || '',
    startBalance: START_BALANCE_USD,
    equity: START_BALANCE_USD,
    realizedUsd: 0,
    peakEquity: START_BALANCE_USD,
    peakMtmEquity: START_BALANCE_USD,
    realizedMaxDrawdownPct: 0,
    maxDrawdownPct: 0,
    openTrades: [],
    pendingLimits: [],
    closedTrades: [],
    cooldowns: {},
    capOpenedByDay: {},
    dailyEquity: [],
    braking: false,
    capSkippedBr: 0,
    capSkippedFlush: 0,
    capSkippedDrop: 0,
    capSkippedDay: 0,
    fsSkippedFlush: 0,
    mlExits: 0,
    monV2Exits: 0,
    softSlExits: 0,
    trailLockExits: 0,
    red72Extensions: 0,
    fundBleedExits: 0,
    liquidations: 0,
    staleExits: 0,
    pendingCancelledMissing: 0
  };
}

function emptyStore() {
  const books = {};
  for (const id of A_LAB_BOOKS) books[id] = emptyBook(id);
  return {
    name: 'Wallet A-Lab (Isolated Control-Group-A Challengers)',
    startedAt: new Date().toISOString(),
    isolatedFrom: ['Wallet A', 'P1', 'U1', 'ml_dataset', 'execMlShadow', 'riskEngine'],
    books,
    oiHistoryBySym: {},
    lastUpdatedAt: null,
    lastModelSchema: null,
    lastExitModelSchema: null,
    lastMonV2Schema: null,
    lastSkippedTradFi: 0,
    lastSkippedIlliquid: 0,
    lastOiBackfills: 0,
    lastBreadthPct: null,
    lastFlushRatePct: null,
    lastBreadthSource: 'none',
    lastBreadthUniverse: 0,
    lastCapWaitingOi4h: 0
  };
}

export async function loadWalletALabStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed || typeof parsed !== 'object') return emptyStore();
  const base = emptyStore();
  base.startedAt = parsed.startedAt || base.startedAt;
  base.lastUpdatedAt = parsed.lastUpdatedAt || null;
  base.lastModelSchema = parsed.lastModelSchema || null;
  base.lastExitModelSchema = parsed.lastExitModelSchema || null;
  base.lastMonV2Schema = parsed.lastMonV2Schema || null;
  base.lastSkippedTradFi = Number(parsed.lastSkippedTradFi || 0);
  base.lastSkippedIlliquid = Number(parsed.lastSkippedIlliquid || 0);
  base.lastOiBackfills = Number(parsed.lastOiBackfills || 0);
  base.lastBreadthPct = parsed.lastBreadthPct !== null && parsed.lastBreadthPct !== undefined && Number.isFinite(Number(parsed.lastBreadthPct))
    ? Number(parsed.lastBreadthPct)
    : null;
  base.lastFlushRatePct = parsed.lastFlushRatePct !== null && parsed.lastFlushRatePct !== undefined && Number.isFinite(Number(parsed.lastFlushRatePct))
    ? Number(parsed.lastFlushRatePct)
    : null;
  base.lastBreadthSource = typeof parsed.lastBreadthSource === 'string' ? parsed.lastBreadthSource : 'none';
  base.lastBreadthUniverse = Number(parsed.lastBreadthUniverse || 0);
  base.lastCapWaitingOi4h = Number(parsed.lastCapWaitingOi4h || 0);
  // Drop legacy un-prefixed keys (must be `VENUE:SYMBOL` to prevent cross-venue OI corruption!)
  const rawOi = parsed.oiHistoryBySym && typeof parsed.oiHistoryBySym === 'object' ? parsed.oiHistoryBySym : {};
  base.oiHistoryBySym = {};
  for (const [k, v] of Object.entries(rawOi)) {
    if (k.includes(':') && Array.isArray(v)) base.oiHistoryBySym[k] = v;
  }
  for (const id of A_LAB_BOOKS) {
    const b = parsed.books?.[id];
    if (!b) continue;
    const eq = Number.isFinite(Number(b.equity)) ? Number(b.equity) : START_BALANCE_USD;
    const pkR = Number.isFinite(Number(b.peakEquity)) ? Number(b.peakEquity) : eq;
    const pkM = Number.isFinite(Number(b.peakMtmEquity)) ? Math.max(pkR, Number(b.peakMtmEquity)) : pkR;
    base.books[id] = {
      ...emptyBook(id),
      ...b,
      peakEquity: pkR,
      peakMtmEquity: pkM,
      realizedMaxDrawdownPct: Number(b.realizedMaxDrawdownPct ?? b.maxDrawdownPct ?? 0),
      maxDrawdownPct: Number(b.maxDrawdownPct ?? 0),
      openTrades: Array.isArray(b.openTrades) ? b.openTrades : [],
      pendingLimits: Array.isArray(b.pendingLimits) ? b.pendingLimits : [],
      closedTrades: Array.isArray(b.closedTrades) ? b.closedTrades : [],
      cooldowns: b.cooldowns && typeof b.cooldowns === 'object' ? b.cooldowns : {},
      capOpenedByDay: b.capOpenedByDay && typeof b.capOpenedByDay === 'object' ? b.capOpenedByDay : {},
      dailyEquity: Array.isArray(b.dailyEquity) ? b.dailyEquity : [],
      braking: Boolean(b.braking),
      capSkippedBr: Number(b.capSkippedBr || 0),
      capSkippedFlush: Number(b.capSkippedFlush || 0),
      capSkippedDrop: Number(b.capSkippedDrop || 0),
      capSkippedDay: Number(b.capSkippedDay || 0),
      fsSkippedFlush: Number(b.fsSkippedFlush || 0),
      mlExits: Number(b.mlExits || 0),
      monV2Exits: Number(b.monV2Exits || 0),
      softSlExits: Number(b.softSlExits || 0),
      trailLockExits: Number(b.trailLockExits || 0),
      red72Extensions: Number(b.red72Extensions || 0),
      fundBleedExits: Number(b.fundBleedExits || 0),
      liquidations: Number(b.liquidations || 0),
      staleExits: Number(b.staleExits || 0),
      pendingCancelledMissing: Number(b.pendingCancelledMissing || 0)
    };
  }
  return base;
}

export async function saveWalletALabStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

/**
 * Extract the 18 strictly causal live-scanner features matching `models/wallet_a_ml_shadow.json`.
 */
export function extractWalletAMlFeatures(token, snap = null) {
  const price = Number(token?.price || 0);
  const m = token?.metrics || {};
  const atr = Number(m?.volRegime?.atr || (price > 0 ? price * 0.015 : 0));
  const sl = Number(token?.tradePlan?.stopLoss || 0);
  const dir = token?.tradePlan?.direction === 'SHORT' ? -1 : 1;
  const chg24h = Number(token?.change24hPct);
  const btcRel = Number(m?.btcRelativeStrengthPct);
  const btcChg24 = Number.isFinite(chg24h) && Number.isFinite(btcRel) ? chg24h - btcRel : NaN;
  const fundPct = Number(m?.fundingRatePct);
  const fundBps = Number.isFinite(fundPct) ? fundPct * 100 : NaN; // fundingRatePct is already %!
  const oiChg4h = Number(m?.oiChangePct);
  const qv24 = Number(token?.quoteVolume24h || 0);
  const slDistPct = price > 0 && sl > 0 ? (Math.abs(sl - price) / price) * 100 : NaN;
  const c48 = Array.isArray(snap?.candles) ? snap.candles.slice(-48) : [];
  let distLowAtr = NaN, distHighAtr = NaN;
  if (c48.length && atr > 0 && price > 0) {
    const lo = Math.min(...c48.map((c) => Number(c.low || price)));
    const hi = Math.max(...c48.map((c) => Number(c.high || price)));
    distLowAtr = (price - lo) / atr;
    distHighAtr = (hi - price) / atr;
  }
  return {
    score: Number(token?.convictionScore || 0),
    slDistPct,
    chg24h,
    chg72h: NaN, // imputed with training median inside model scorer
    logQv24: qv24 > 0 ? Math.log10(qv24) : NaN,
    distLowAtr,
    distHighAtr,
    fundBps,
    oiChg4h,
    btc1hPct: NaN, // imputed with training median inside model scorer
    btcChg24,
    isShort: dir < 0 ? 1 : 0,
    dirChg24: Number.isFinite(chg24h) ? dir * chg24h : NaN,
    dirChg72: NaN,
    dirFundBps: Number.isFinite(fundBps) ? dir * fundBps : NaN,
    dirBtc24: Number.isFinite(btcChg24) ? dir * btcChg24 : NaN,
    chg24xOi: Number.isFinite(chg24h) && Number.isFinite(oiChg4h) ? chg24h * oiChg4h : NaN,
    atrPosRatio: Number.isFinite(distLowAtr) && Number.isFinite(distHighAtr)
      ? distLowAtr / (distLowAtr + distHighAtr + 0.1)
      : NaN
  };
}

/**
 * Pure deterministic scorer for `models/wallet_a_ml_shadow.json`.
 */
export function scoreWalletAMl(model, stateCode, featObj) {
  const st = model?.states?.[stateCode];
  if (!st || !Array.isArray(st.models) || !st.models.length) {
    return { available: false, score: null, threshold: null, pass65: false };
  }
  const keys = model.features || [];
  const x = keys.map((k, j) => (Number.isFinite(Number(featObj?.[k])) ? Number(featObj[k]) : (st.medians?.[j] ?? 0)));
  let sum = 0;
  for (const treeSet of st.models) {
    let z = Number(treeSet.base || 0);
    for (const [j, thr, vL, vR] of treeSet.trees || []) {
      z += x[j] <= thr ? vL : vR;
    }
    sum += z;
  }
  const score = sum / st.models.length;
  return {
    available: true,
    score: Number(score.toFixed(6)),
    threshold: st.p65,
    pass65: score >= st.p65
  };
}

function isTradFiExcluded(symbol) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s || s === 'BTCUSDT') return false;
  if (A_LAB_EXTRA_EXCLUDED.has(s)) return true;
  return isExcludedResMomSymbol(s);
}

function buildSlWide(direction, entryPrice, atr, slAtr = 6, slCapFrac = MAX_SL_CAP_FRAC) {
  const rawDist = Math.min(entryPrice * slCapFrac, Math.max(entryPrice * 0.02, (atr || entryPrice * 0.015) * slAtr));
  return direction === 'SHORT'
    ? Number((entryPrice + rawDist).toPrecision(6))
    : Number((entryPrice - rawDist).toPrecision(6));
}

export function computePhysicsSizeMult(code, atrPct, breadthPct) {
  if (code === 'FLIP_SHORT') {
    if (!Number.isFinite(atrPct) || atrPct <= 0) return 1.0;
    return atrPct >= 3.5 ? 1.5 : (atrPct < 2.0 ? 0.5 : 1.0);
  }
  if (code === 'CAPITULATION_FLIP') {
    if (!Number.isFinite(breadthPct)) return 1.0;
    return breadthPct < 30 ? 1.5 : (breadthPct >= 55 ? 0.5 : 1.0);
  }
  return 1.0;
}

export function normalizeOiVenue(venue) {
  const u = String(venue || '').toUpperCase();
  if (u.includes('BINANCE')) return 'BINANCE';
  if (u.includes('OKX')) return 'OKX';
  if (u.includes('GATE')) return 'GATE';
  if (u.includes('MEXC')) return 'MEXC';
  if (u.includes('BITGET')) return 'BITGET';
  if (u.includes('HYPER')) return 'HL';
  return u ? u.replace(/[^A-Z0-9]/g, '').slice(0, 10) : 'UNKNOWN';
}

export function oiStoreKey(venue, symbol) {
  return `${normalizeOiVenue(venue)}:${String(symbol || '').toUpperCase()}`;
}

/**
 * Pure P17 v2 Predictable Lagged-Sigma Winsorized (±4σ) SPRT on daily MTM equity.
 * Eliminates retrospective-sigma peeking AND 1-cent flat-day artifacts (requires activeDays >= 5).
 */
export function computeWaldSprt(dailyEquity = [], { minDays = SPRT_MIN_DAYS, h1Sr = SPRT_H1_SR } = {}) {
  const pts = Array.isArray(dailyEquity) ? dailyEquity.filter((p) => Number(p?.eq) > 0) : [];
  const rets = [];
  for (let i = 1; i < pts.length; i++) {
    const prev = Number(pts[i - 1].eq);
    const cur = Number(pts[i].eq);
    if (prev > 0 && Number.isFinite(cur)) rets.push((cur - prev) / prev);
  }
  const nDays = rets.length;
  const activeDays = rets.filter((r) => Math.abs(r) >= 1e-4).length;
  if (nDays < minDays || activeDays < SPRT_MIN_ACTIVE_DAYS) {
    return { status: 'WARMING_UP', llr: 0, nDays, activeDays, minDays, upperBound: SPRT_UPPER, lowerBound: SPRT_LOWER, annualizedSr: null, method: 'lagged_winsor_4s' };
  }
  const k = h1Sr / Math.sqrt(365);
  let llrRaw = 0;
  let s1 = 0, s2 = 0;
  for (let t = 0; t < nDays; t++) {
    const r = rets[t];
    if (t >= SPRT_MIN_ACTIVE_DAYS) {
      const varPrev = Math.max(1e-8, (s2 - (s1 * s1) / t) / Math.max(1, t - 1));
      const sdPrev = Math.sqrt(varPrev);
      if (sdPrev > 1e-6) {
        const z = Math.max(-4, Math.min(4, r / sdPrev));
        llrRaw += k * z - (k * k) / 2;
      }
    }
    s1 += r;
    s2 += r * r;
  }
  const mu = s1 / nDays;
  const variance = Math.max(0, (s2 - (s1 * s1) / nDays) / Math.max(1, nDays - 1));
  const sigma = Math.sqrt(variance);
  const llr = Number(llrRaw.toFixed(2));
  const annualizedSr = sigma > 1e-6 ? Number(((mu / sigma) * Math.sqrt(365)).toFixed(2)) : 0;
  const status = llrRaw >= SPRT_UPPER ? 'PROMOTE' : (llrRaw <= SPRT_LOWER ? 'KILL' : 'CONTINUE');
  return { status, llr, nDays, activeDays, minDays, upperBound: SPRT_UPPER, lowerBound: SPRT_LOWER, annualizedSr, method: 'lagged_winsor_4s' };
}

/**
 * Pure P17 Distribution-Free Anytime-Valid Betting E-Process (Waudby-Smith & Ramdas / Ville).
 * Empirical Type-I false-promote on +3.35-skew fat-tailed PRO_10S: 0.04% (vs target <= 5%).
 */
export function computeBettingEProcess(dailyEquity = [], { minDays = SPRT_MIN_DAYS, clip = EPROC_BOUND_CAP, thresh = EPROC_THRESH } = {}) {
  const pts = Array.isArray(dailyEquity) ? dailyEquity.filter((p) => Number(p?.eq) > 0) : [];
  const rets = [];
  for (let i = 1; i < pts.length; i++) {
    const prev = Number(pts[i - 1].eq);
    const cur = Number(pts[i].eq);
    if (prev > 0 && Number.isFinite(cur)) rets.push((cur - prev) / prev);
  }
  const nDays = rets.length;
  const activeDays = rets.filter((r) => Math.abs(r) >= 1e-4).length;
  if (nDays < minDays || activeDays < SPRT_MIN_ACTIVE_DAYS) {
    return { status: 'WARMING_UP', value: 1, logE: 0, thresh, nDays };
  }
  let logE = 0, sumX = 0, sumX2 = 0;
  for (let t = 0; t < nDays; t++) {
    const x = Math.max(-1, Math.min(1, rets[t] / clip));
    if (t >= minDays) {
      const mHat = sumX / t;
      const vHat = Math.max(0.02, sumX2 / t - mHat * mHat);
      const lam = Math.max(0, Math.min(0.5, Math.max(0, mHat) / vHat));
      logE += Math.log(Math.max(1e-9, 1 + lam * x));
    }
    sumX += x;
    sumX2 += x * x;
  }
  const value = Number(Math.exp(Math.min(20, logE)).toFixed(2));
  const status = logE >= Math.log(thresh) ? 'PROMOTE' : 'CONTINUE';
  return { status, value, logE: Number(logE.toFixed(2)), thresh, nDays };
}

function recordDailyEquitySnapshot(book, mtmEq, nowMs) {
  if (!Array.isArray(book.dailyEquity)) book.dailyEquity = [];
  const d = new Date(nowMs).toISOString().slice(0, 10);
  const last = book.dailyEquity.at(-1);
  if (last && last.d === d) last.eq = mtmEq;
  else book.dailyEquity.push({ d, eq: mtmEq });
  if (book.dailyEquity.length > DAILY_EQ_KEEP_DAYS) {
    book.dailyEquity = book.dailyEquity.slice(-DAILY_EQ_KEEP_DAYS);
  }
}

function pruneCapOpenedByDay(book, nowMs) {
  if (!book.capOpenedByDay || typeof book.capOpenedByDay !== 'object') { book.capOpenedByDay = {}; return; }
  const cutoff = new Date(nowMs - 7 * 24 * HOUR_MS).toISOString().slice(0, 10);
  for (const k of Object.keys(book.capOpenedByDay)) {
    if (k < cutoff) delete book.capOpenedByDay[k];
  }
}

export function parseBinanceBreadthTickers(rows) {
  if (!Array.isArray(rows)) return null;
  let up = 0, flush = 0, tot = 0;
  for (const r of rows) {
    const sym = String(r?.symbol || '').toUpperCase();
    if (!sym.endsWith('USDT') || isTradFiExcluded(sym)) continue;
    const qv = Number(r?.quoteVolume || 0);
    const chg = Number(r?.priceChangePercent);
    if (!(qv >= MIN_QV24_USD) || !Number.isFinite(chg)) continue;
    tot++;
    if (chg > 0) up++;
    if (chg <= -8) flush++;
  }
  return tot >= 30 ? { breadthPct: Number(((up / tot) * 100).toFixed(1)), flushRatePct: Number(((flush / tot) * 100).toFixed(1)), universeSize: tot, source: 'binance_all' } : null;
}

export function parseOkxBreadthTickers(json) {
  const rows = json?.data;
  if (!Array.isArray(rows)) return null;
  let up = 0, flush = 0, tot = 0;
  for (const r of rows) {
    const m = /^([A-Z0-9]+)-USDT-SWAP$/i.exec(r?.instId || '');
    if (!m) continue;
    const sym = `${m[1].toUpperCase()}USDT`;
    if (isTradFiExcluded(sym)) continue;
    const last = Number(r?.last || 0), open24 = Number(r?.open24h || 0), volCcy = Number(r?.volCcy24h || 0);
    if (!(last > 0 && open24 > 0 && volCcy * last >= MIN_QV24_USD)) continue;
    const chg = ((last - open24) / open24) * 100;
    tot++;
    if (chg > 0) up++;
    if (chg <= -8) flush++;
  }
  return tot >= 30 ? { breadthPct: Number(((up / tot) * 100).toFixed(1)), flushRatePct: Number(((flush / tot) * 100).toFixed(1)), universeSize: tot, source: 'okx_all' } : null;
}

export function parseGateBreadthTickers(rows) {
  if (!Array.isArray(rows)) return null;
  let up = 0, flush = 0, tot = 0;
  for (const r of rows) {
    const raw = String(r?.contract || '').toUpperCase();
    if (!raw.endsWith('_USDT')) continue;
    const sym = raw.replace('_USDT', 'USDT');
    if (isTradFiExcluded(sym)) continue;
    const qv = Number(r?.volume_24h_quote || 0);
    const chg = Number(r?.change_percentage);
    if (!(qv >= MIN_QV24_USD) || !Number.isFinite(chg)) continue;
    tot++;
    if (chg > 0) up++;
    if (chg <= -8) flush++;
  }
  return tot >= 30 ? { breadthPct: Number(((up / tot) * 100).toFixed(1)), flushRatePct: Number(((flush / tot) * 100).toFixed(1)), universeSize: tot, source: 'gate_all' } : null;
}

async function fetchMarketBreadthPct(nowMs) {
  if (breadthCache.breadthPct !== null && nowMs - breadthCache.atMs < BREADTH_CACHE_TTL_MS) {
    return breadthCache;
  }
  const getJson = async (url) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), BREADTH_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: ac.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  let parsed = parseBinanceBreadthTickers(await getJson('https://fapi.binance.com/fapi/v1/ticker/24hr'));
  if (!parsed) parsed = parseOkxBreadthTickers(await getJson('https://www.okx.com/api/v5/market/tickers?instType=SWAP'));
  if (!parsed) parsed = parseGateBreadthTickers(await getJson('https://api.gateio.ws/api/v4/futures/usdt/tickers'));
  if (parsed) {
    breadthCache = { atMs: nowMs, ...parsed };
    return breadthCache;
  }
  return { breadthPct: null, flushRatePct: null, universeSize: 0, source: 'none' };
}

function estimateLiveBreadthPct(snapshots, tokens) {
  const cleanSnap = (snapshots || []).filter((s) => s?.symbol && !isTradFiExcluded(s.symbol));
  const snapChgs = cleanSnap.map((s) => Number(s?.change24hPct)).filter(Number.isFinite);
  if (snapChgs.length >= 10) return { breadthPct: Number(((snapChgs.filter((x) => x > 0).length / snapChgs.length) * 100).toFixed(1)), flushRatePct: null, universeSize: snapChgs.length, source: 'movers_fallback' };
  const cleanTok = (tokens || []).filter((t) => t?.symbol && !isTradFiExcluded(t.symbol));
  const tokChgs = cleanTok.map((t) => Number(t?.change24hPct)).filter(Number.isFinite);
  if (tokChgs.length >= 5) return { breadthPct: Number(((tokChgs.filter((x) => x > 0).length / tokChgs.length) * 100).toFixed(1)), flushRatePct: null, universeSize: tokChgs.length, source: 'movers_fallback' };
  return { breadthPct: 50, flushRatePct: null, universeSize: 0, source: 'neutral_50' };
}

function legPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

function resolveNextFundingMs(token, snapMeta) {
  const metaMs = Number(snapMeta?.nextFundingTimeMs || 0);
  if (metaMs > 0) return metaMs;
  const legacyMs = Number(token?.metrics?.fundingClock?.nextFundingTimeMs || 0);
  if (legacyMs > 0) return legacyMs;
  const iso = token?.metrics?.fundingClock?.nextSettlementIso;
  const parsed = iso ? Date.parse(iso) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function recordOiSample(store, venue, symbol, oiUsd, nowMs) {
  if (!symbol || isTradFiExcluded(symbol) || !(Number.isFinite(oiUsd) && oiUsd > 0)) return;
  if (!store.oiHistoryBySym || typeof store.oiHistoryBySym !== 'object') store.oiHistoryBySym = {};
  const key = oiStoreKey(venue, symbol);
  const bucketMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const cutoffMs = bucketMs - OI_KEEP_HOURS * HOUR_MS;
  let arr = Array.isArray(store.oiHistoryBySym[key]) ? store.oiHistoryBySym[key] : [];
  arr = arr.filter((pair) => Array.isArray(pair) && pair[0] >= cutoffMs && pair[1] > 0);
  const last = arr.at(-1);
  if (last && last[0] === bucketMs) last[1] = Math.round(oiUsd);
  else arr.push([bucketMs, Math.round(oiUsd)]);
  store.oiHistoryBySym[key] = arr;
}

function pruneOiHistory(store, nowMs) {
  const map = store.oiHistoryBySym;
  if (!map || typeof map !== 'object') return;
  const cutoffMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS - OI_KEEP_HOURS * HOUR_MS;
  const kept = [];
  for (const [sym, arr] of Object.entries(map)) {
    const clean = Array.isArray(arr) ? arr.filter((p) => Array.isArray(p) && p[0] >= cutoffMs && p[1] > 0) : [];
    if (!clean.length) { delete map[sym]; continue; }
    map[sym] = clean;
    kept.push([sym, clean.at(-1)[0]]);
  }
  if (kept.length > OI_MAX_SYMS) {
    kept.sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < kept.length - OI_MAX_SYMS; i++) delete map[kept[i][0]];
  }
}

export function parseBinanceOiHist(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => [Math.floor(Number(r?.timestamp || 0) / HOUR_MS) * HOUR_MS, Math.round(Number(r?.sumOpenInterestValue || 0))])
    .filter(([ts, v]) => ts > 0 && Number.isFinite(v) && v > 0)
    .sort((a, b) => a[0] - b[0]);
}

export function parseOkxOiHist(json) {
  const rows = json?.data;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => [Math.floor(Number(r?.[0] || 0) / HOUR_MS) * HOUR_MS, Math.round(Number(r?.[3] || 0))])
    .filter(([ts, v]) => ts > 0 && Number.isFinite(v) && v > 0)
    .sort((a, b) => a[0] - b[0]);
}

async function backfillOi4hForCandidates(store, tokens, source, nowMs) {
  const cands = [];
  for (const t of tokens || []) {
    const sym = String(t?.symbol || '').toUpperCase();
    const venue = normalizeOiVenue(t?.exchange || source);
    if (!sym || t?.state?.code !== 'CAPITULATION_FLIP') continue;
    if (venue !== 'BINANCE' && venue !== 'OKX') continue; // strictly same-venue backfill!
    if (isTradFiExcluded(sym) || Number(t?.quoteVolume24h || 0) < MIN_QV24_USD) continue;
    if (computeOiChg4hPct(store, sym, Number(t?.metrics?.oiUsd || 0), nowMs, venue).source === 'oi4h') continue;
    const key = `${venue}:${sym}`;
    if (nowMs - (oiBackfillAttemptMs.get(key) || 0) < OI_BACKFILL_RETRY_MS) continue;
    cands.push({ sym, venue, key });
    if (cands.length >= OI_BACKFILL_MAX_PER_SCAN) break;
  }
  if (!cands.length) return 0;

  let filled = 0;
  const fetchJson = async (url) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), OI_BACKFILL_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: ac.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  await Promise.all(cands.map(async ({ sym, venue, key }) => {
    oiBackfillAttemptMs.set(key, nowMs);
    let pairs = [];
    if (venue === 'BINANCE') {
      pairs = parseBinanceOiHist(await fetchJson(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(sym)}&period=1h&limit=6`));
    } else if (venue === 'OKX' && sym.endsWith('USDT')) {
      const base = sym.slice(0, -4);
      pairs = parseOkxOiHist(await fetchJson(`https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${encodeURIComponent(`${base}-USDT-SWAP`)}&period=1H&limit=6`));
    }
    if (!pairs.length) return;
    if (!store.oiHistoryBySym || typeof store.oiHistoryBySym !== 'object') store.oiHistoryBySym = {};
    const merged = new Map((store.oiHistoryBySym[key] || []).map(([ts, v]) => [ts, v]));
    for (const [ts, v] of pairs) merged.set(ts, v);
    store.oiHistoryBySym[key] = [...merged.entries()].sort((a, b) => a[0] - b[0]).slice(-OI_KEEP_HOURS);
    filled++;
  }));
  store.lastOiBackfills = Number(store.lastOiBackfills || 0) + filled;
  return filled;
}

export function computeOiChg4hPct(store, symbol, oiNow, nowMs, venue = '') {
  const key = venue ? oiStoreKey(venue, symbol) : symbol;
  const arr = store?.oiHistoryBySym?.[key];
  if (Array.isArray(arr) && arr.length && Number.isFinite(oiNow) && oiNow > 0) {
    // Pick the bucket closest to nowMs - 4h within [3h, 6h] old
    let best = null;
    let bestDist = Infinity;
    for (const [ts, val] of arr) {
      const age = nowMs - ts;
      if (age >= OI_4H_MIN_AGE_MS && age <= OI_4H_MAX_AGE_MS && val > 0) {
        const dist = Math.abs(age - 4 * HOUR_MS);
        if (dist < bestDist) { bestDist = dist; best = val; }
      }
    }
    if (best > 0) {
      return { value: Number((((oiNow - best) / best) * 100).toFixed(2)), source: 'oi4h' };
    }
  }
  return { value: NaN, source: 'missing' };
}

function applyFundingRollover(trade, token, snapMeta, nowMs) {
  const m = token?.metrics || {};
  const nextMs = resolveNextFundingMs(token, snapMeta);
  const ratePct = Number(m?.fundingRatePct);
  if (nextMs > 0) {
    const prevMs = Number(trade.lastNextFundingTimeMs || 0);
    // Settle using the PRE-rollover locked rate (`lastFundingRatePct`), NOT the new upcoming period's rate!
    if (prevMs > 0 && nextMs > prevMs && nowMs >= prevMs) {
      const settledRate = Number(trade.lastFundingRatePct);
      if (Number.isFinite(settledRate) && Math.abs(settledRate) <= MAX_FUND_ABS_PCT) {
        const signedPct = trade.direction === 'SHORT' ? settledRate : -settledRate;
        trade.fundingPnlUsd = Number((Number(trade.fundingPnlUsd || 0) + (trade.notionalUsd * signedPct) / 100).toFixed(4));
        trade.fundingEvents = Number(trade.fundingEvents || 0) + 1;
      }
    }
    trade.lastNextFundingTimeMs = nextMs;
  }
  if (Number.isFinite(ratePct) && Math.abs(ratePct) <= MAX_FUND_ABS_PCT) {
    trade.lastFundingRatePct = ratePct;
  }
}

function closeTrade(book, trade, exitPrice, exitReason, exitFeePct, nowMs, cfg = {}) {
  const cdHrs = Number(cfg.cdHrs || 0);
  const grossPct = trade.tp1Filled && trade.tp1 > 0
    ? 0.5 * legPnlPct(trade.direction, trade.entryPrice, trade.tp1) + 0.5 * legPnlPct(trade.direction, trade.entryPrice, exitPrice)
    : legPnlPct(trade.direction, trade.entryPrice, exitPrice);
  const entryFeePct = Number(trade.entryFeePct ?? TAKER_FEE_PCT);
  const totalFeePct = entryFeePct + (trade.tp1Filled && trade.tp1 > 0 ? 0.5 * MAKER_FEE_PCT + 0.5 * exitFeePct : exitFeePct);
  const priceNetPct = grossPct - totalFeePct;
  const rawPnlUsd = (trade.notionalUsd * priceNetPct) / 100 + Number(trade.fundingPnlUsd || 0);
  const liqThresh = Number(trade.leverage || 1) > 1.0 ? -trade.marginUsd * ISOLATED_LIQ_LOSS_FRAC : -trade.marginUsd;
  const isLiq = rawPnlUsd <= liqThresh;
  const pnlUsd = Number(Math.max(-trade.marginUsd, isLiq ? -trade.marginUsd : rawPnlUsd).toFixed(2));
  const finalReason = isLiq ? 'LIQUIDATED' : exitReason;
  if (isLiq) book.liquidations = Number(book.liquidations || 0) + 1;
  if (finalReason === 'TIME_EXIT_STALE') book.staleExits = Number(book.staleExits || 0) + 1;
  if (cdHrs > 0) {
    if (!book.cooldowns || typeof book.cooldowns !== 'object') book.cooldowns = {};
    book.cooldowns[trade.symbol] = nowMs + cdHrs * HOUR_MS;
  }
  book.realizedUsd = Number((book.realizedUsd + pnlUsd).toFixed(2));
  book.equity = Number((book.startBalance + book.realizedUsd).toFixed(2));
  if (book.equity > book.peakEquity) book.peakEquity = book.equity;
  if (book.peakEquity > 0) {
    const rDd = ((book.peakEquity - book.equity) / book.peakEquity) * 100;
    book.realizedMaxDrawdownPct = Number(Math.max(book.realizedMaxDrawdownPct || 0, rDd).toFixed(2));
    book.maxDrawdownPct = Number(Math.max(book.maxDrawdownPct || 0, rDd).toFixed(2));
    if (Number(cfg.ddBrakeHigh || 0) > 0) {
      if (rDd >= Number(cfg.ddBrakeHigh)) book.braking = true;
      else if (rDd <= Number(cfg.ddBrakeLow || 0)) book.braking = false;
    }
  }
  book.closedTrades.push({
    ...trade,
    exitPrice,
    exitReason: finalReason,
    exitTime: new Date(nowMs).toISOString(),
    netPnlPct: Number(((pnlUsd / trade.marginUsd) * 100).toFixed(2)),
    pnlUsd
  });
  if (book.closedTrades.length > 500) book.closedTrades = book.closedTrades.slice(-500);
}

/**
 * Resolve a live ticker price for symbols currently absent from the top-mover scan.
 * Prefers the trade's originating venue; falls back to alternate venues only within ±40% of lastPrice
 * to guard against cross-venue ticker collisions.
 */
async function fetchMissingPricesMultiVenue(neededEntries = []) {
  const out = new Map();
  if (!neededEntries.length) return out;
  const want = new Set(neededEntries.map((e) => e.symbol));
  const byVenue = { OKX: new Map(), BINANCE: new Map(), GATE: new Map() };
  const getJson = async (url) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), FALLBACK_PRICE_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: ac.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  await Promise.all([
    (async () => {
      const j = await getJson('https://www.okx.com/api/v5/market/tickers?instType=SWAP');
      for (const row of j?.data || []) {
        const m = /^([A-Z0-9]+)-USDT-SWAP$/i.exec(row?.instId || '');
        if (!m) continue;
        const sym = `${m[1].toUpperCase()}USDT`;
        const px = Number(row?.last || 0);
        if (want.has(sym) && px > 0) byVenue.OKX.set(sym, px);
      }
    })(),
    (async () => {
      const j = await getJson('https://fapi.binance.com/fapi/v1/ticker/price');
      if (!Array.isArray(j)) return;
      for (const row of j) {
        const sym = String(row?.symbol || '').toUpperCase();
        const px = Number(row?.price || 0);
        if (want.has(sym) && px > 0) byVenue.BINANCE.set(sym, px);
      }
    })(),
    (async () => {
      const j = await getJson('https://api.gateio.ws/api/v4/futures/usdt/tickers');
      if (!Array.isArray(j)) return;
      for (const row of j) {
        const sym = String(row?.contract || '').replace('_USDT', 'USDT').toUpperCase();
        const px = Number(row?.last || 0);
        if (want.has(sym) && px > 0) byVenue.GATE.set(sym, px);
      }
    })()
  ]);

  for (const { symbol, venue, lastPrice } of neededEntries) {
    const vKey = String(venue || '').toUpperCase().includes('OKX') ? 'OKX'
      : String(venue || '').toUpperCase().includes('GATE') ? 'GATE'
        : String(venue || '').toUpperCase().includes('BINANCE') ? 'BINANCE' : '';
    const same = vKey ? byVenue[vKey].get(symbol) : 0;
    if (same > 0) { out.set(symbol, same); continue; }
    for (const k of ['OKX', 'BINANCE', 'GATE']) {
      const cand = byVenue[k].get(symbol);
      if (cand > 0 && (!(lastPrice > 0) || Math.abs(cand - lastPrice) / lastPrice <= 0.40)) {
        out.set(symbol, cand);
        break;
      }
    }
  }
  return out;
}

/**
 * Pure step function over live scan tokens for all 4 isolated A-Lab books.
 */
export function processScanIntoWalletALab(store, tokens = [], {
  snapshots = [],
  snapMetaBySymbol = null,
  extraPricesBySymbol = null,
  model = null,
  exitModel = null,
  monV2Model = null,
  source = 'auto',
  nowMs = Date.now(),
  minQv24Usd = MIN_QV24_USD,
  breadthPct = null,
  flushRatePct = null,
  breadthMeta = null,
  requireOi4h = false
} = {}) {
  const brEst = Number.isFinite(breadthPct)
    ? { breadthPct: Number(breadthPct), flushRatePct: Number.isFinite(flushRatePct) ? Number(flushRatePct) : (breadthMeta?.flushRatePct ?? null), universeSize: Number(breadthMeta?.universeSize || 0), source: breadthMeta?.source || 'override' }
    : (breadthMeta?.breadthPct != null ? breadthMeta : estimateLiveBreadthPct(snapshots, tokens));
  const liveBreadthPct = brEst.breadthPct;
  const liveFlushRatePct = Number.isFinite(Number(brEst.flushRatePct)) && brEst.flushRatePct !== null ? Number(brEst.flushRatePct) : null;
  const tokenBySym = new Map();
  const snapBySym = new Map();
  for (const s of snapshots || []) if (s?.symbol) snapBySym.set(String(s.symbol).toUpperCase(), s);
  for (const t of tokens || []) {
    const sym = String(t?.symbol || '').toUpperCase();
    if (!sym || !(Number(t.price) > 0)) continue;
    tokenBySym.set(sym, t);
    recordOiSample(store, t?.exchange || source, sym, Number(t?.metrics?.oiUsd || 0), nowMs);
  }
  pruneOiHistory(store, nowMs);

  const resolvePx = (sym) => {
    const t = tokenBySym.get(sym);
    if (t && Number(t.price) > 0) return Number(t.price);
    const fb = Number(extraPricesBySymbol?.get?.(sym) ?? extraPricesBySymbol?.[sym] ?? 0);
    return fb > 0 ? fb : 0;
  };

  // Deterministic liquid-first entry ordering so crash-day slot caps keep the deepest books!
  const sortedTokens = [...(tokens || [])]
    .filter((t) => t?.symbol && Number(t.price) > 0)
    .sort((a, b) => Number(b.quoteVolume24h || 0) - Number(a.quoteVolume24h || 0));

  let opened = 0, closed = 0, pendingAdded = 0, skippedTradFi = 0, skippedIlliquid = 0, cancelledMissing = 0, capWaitingOi4h = 0;

  for (const bookId of A_LAB_BOOKS) {
    const book = store.books[bookId];
    if (!book) continue;
    const cfg = BOOK_CFG[bookId] || { maxOpen: MAX_OPEN, pctEq: 0, cdHrs: 0, leverage: 1.0, tpLongCapPct: 0, slAtr: 6, slCapFrac: MAX_SL_CAP_FRAC };

    // Prune expired cooldowns & old UTC day CAP counters
    pruneCapOpenedByDay(book, nowMs);
    const utcDayKey = new Date(nowMs).toISOString().slice(0, 10);
    if (book.cooldowns && typeof book.cooldowns === 'object') {
      for (const [k, exp] of Object.entries(book.cooldowns)) {
        if (!(Number(exp) > nowMs)) delete book.cooldowns[k];
      }
    } else {
      book.cooldowns = {};
    }

    // 1. Tick pending LIM 10m FB entries (strict trade-through fill; CANCEL if missing at expiry — zero ghost fills!)
    const stillPending = [];
    for (const p of book.pendingLimits) {
      const tok = tokenBySym.get(p.symbol);
      const lp = resolvePx(p.symbol);
      const tradedThrough = lp > 0 && (p.direction === 'LONG' ? lp < p.limitPrice : lp > p.limitPrice);
      const expired = nowMs >= p.expiresAtMs;
      if (expired && !tradedThrough && !(lp > 0)) {
        book.pendingCancelledMissing = Number(book.pendingCancelledMissing || 0) + 1;
        cancelledMissing++;
        continue;
      }
      if (tradedThrough || expired) {
        const fillPx = tradedThrough ? p.limitPrice : lp;
        const fillMode = p.fillPrefix === 'pass25'
          ? (tradedThrough ? 'pass25_maker' : 'pass25_fb_taker')
          : (tradedThrough ? 'lim10_maker' : 'lim10_fb_taker');
        const entryFeePct = tradedThrough ? MAKER_FEE_PCT : TAKER_FEE_PCT;
        const driftBps = p.direction === 'LONG'
          ? ((fillPx - p.limitPrice) / p.limitPrice) * 10_000
          : ((p.limitPrice - fillPx) / p.limitPrice) * 10_000;
        const sl = buildSlWide(p.direction, fillPx, p.atr, cfg.slAtr, cfg.slCapFrac);
        const tpFullPx = Number(p.tpFullPct || 0) > 0 && p.direction === 'LONG'
          ? Number((fillPx * (1 + Number(p.tpFullPct))).toPrecision(6))
          : 0;
        const mUsd = Number(p.marginUsd || FIXED_MARGIN_USD);
        const nUsd = Number(p.notionalUsd || (mUsd * cfg.leverage));
        const meta = snapMetaBySymbol?.get(p.symbol) || null;
        const lockedFund = Number(tok?.metrics?.fundingRatePct);
        book.openTrades.push({
          symbol: p.symbol,
          source: p.source,
          stateCode: p.stateCode,
          oiSource: p.oiSource || 'rolling_short',
          direction: p.direction,
          entryPrice: fillPx,
          lastPrice: lp > 0 ? lp : fillPx,
          lastSeenMs: nowMs,
          missingScans: 0,
          stopLoss: sl,
          tp1: 0,
          tp2: 0,
          tpFullPx,
          tp1Filled: false,
          marginUsd: mUsd,
          notionalUsd: nUsd,
          leverage: cfg.leverage,
          maxHoldMs: p.maxHoldMs,
          entryTime: new Date(nowMs).toISOString(),
          fillMode,
          entryFeePct,
          entryDriftBps: Number(driftBps.toFixed(2)),
          fundingPnlUsd: 0,
          fundingEvents: 0,
          lastNextFundingTimeMs: resolveNextFundingMs(tok, meta),
          lastFundingRatePct: Number.isFinite(lockedFund) && Math.abs(lockedFund) <= MAX_FUND_ABS_PCT ? lockedFund : 0,
          atrPct: fillPx > 0 && Number(p.atr) > 0 ? Number(((Number(p.atr) / fillPx) * 100).toFixed(4)) : null,
          mfePct: 0,
          priceHist: [[Math.floor(nowMs / HOUR_MS) * HOUR_MS, fillPx]],
          lastMlCheckH: 0,
          lastMlSlProb: null,
          lastMonV2CheckH: 0,
          lastMonV2Prob: null,
          lastMonV2PingAt: null,
          red72Extended: false,
          unrealizedUsd: 0,
          unrealizedPct: 0
        });
        opened++;
      } else {
        stillPending.push(p);
      }
    }
    book.pendingLimits = stillPending;

    // 2. Grade open trades (strict SL-first ordering; anti-zombie stale exit guard!)
    const stillOpen = [];
    for (const tr of book.openTrades) {
      const tok = tokenBySym.get(tr.symbol);
      const lp = resolvePx(tr.symbol);
      const ageMs = nowMs - Date.parse(tr.entryTime);
      if (!(lp > 0)) {
        tr.missingScans = Number(tr.missingScans || 0) + 1;
        if (ageMs >= tr.maxHoldMs + STALE_EXIT_GRACE_MS) {
          closeTrade(book, tr, tr.lastPrice || tr.entryPrice, 'TIME_EXIT_STALE', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else {
          stillOpen.push(tr);
        }
        continue;
      }
      tr.lastPrice = lp;
      tr.lastSeenMs = nowMs;
      tr.missingScans = 0;
      if (tok) applyFundingRollover(tr, tok, snapMetaBySymbol?.get(tr.symbol) || null, nowMs);

      const isShort = tr.direction === 'SHORT';
      const slHit = isShort ? lp >= tr.stopLoss : lp <= tr.stopLoss;
      const tpFullPx = Number(tr.tpFullPx || 0);
      const tpFullHit = tpFullPx > 0 && (isShort ? lp <= tpFullPx : lp >= tpFullPx);
      const tp1Hit = !tr.tp1Filled && tr.tp1 > 0 && (isShort ? lp <= tr.tp1 : lp >= tr.tp1);
      const tp2Hit = tr.tp2 > 0 && (isShort ? lp <= tr.tp2 : lp >= tr.tp2);

      if (slHit) {
        const slipPx = isShort ? lp * (1 + STOP_SLIP_PCT / 100) : lp * (1 - STOP_SLIP_PCT / 100);
        closeTrade(book, tr, slipPx, tr.tp1Filled ? 'BE_STOP' : 'HARD_SL', TAKER_FEE_PCT, nowMs, cfg);
        closed++;
      } else if (tpFullHit) {
        closeTrade(book, tr, tpFullPx, 'TP100_MAKER', MAKER_FEE_PCT, nowMs, cfg);
        closed++;
      } else if (tp2Hit) {
        closeTrade(book, tr, tr.tp2, 'TP2_HIT', MAKER_FEE_PCT, nowMs, cfg);
        closed++;
      } else {
        if (tp1Hit) {
          tr.tp1Filled = true;
          tr.stopLoss = tr.entryPrice;
        }
        const curR = legPnlPct(tr.direction, tr.entryPrice, lp);
        tr.mfePct = Number(Math.max(Number(tr.mfePct || 0), curR).toFixed(3));
        const hrBucket = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
        if (!Array.isArray(tr.priceHist)) tr.priceHist = [[hrBucket, lp]];
        else {
          const lastPt = tr.priceHist.at(-1);
          if (lastPt && lastPt[0] === hrBucket) lastPt[1] = lp;
          else tr.priceHist.push([hrBucket, lp]);
          if (tr.priceHist.length > 14) tr.priceHist = tr.priceHist.slice(-14);
        }

        const cumFundPct = Number(tr.notionalUsd || 0) > 0 ? (Number(tr.fundingPnlUsd || 0) / Number(tr.notionalUsd)) * 100 : 0;
        const fundBleedHit = Number(cfg.fundBleedCutPct || 0) > 0 && tr.stateCode === 'FLIP_SHORT' && cumFundPct <= -Number(cfg.fundBleedCutPct);

        let mlSlHit = false;
        if (!fundBleedHit && cfg.mlExitCapLogit && tr.stateCode === 'CAPITULATION_FLIP' && exitModel && liveFlushRatePct !== null && Number.isFinite(liveBreadthPct)) {
          const ageH = Math.floor(ageMs / HOUR_MS);
          const dueH = (exitModel.checkpointsHours || []).filter((h) => h <= ageH && h > Number(tr.lastMlCheckH || 0));
          if (dueH.length) {
            const chkH = Math.max(...dueH);
            tr.lastMlCheckH = chkH;
            let p4 = tr.entryPrice;
            const targetMs = nowMs - 4 * HOUR_MS;
            let bestDist = Infinity;
            for (const [pts, px] of tr.priceHist) {
              if (pts <= targetMs && px > 0) {
                const dist = targetMs - pts;
                if (dist < bestDist) { bestDist = dist; p4 = px; }
              }
            }
            const sc = scoreCapSlHazard(exitModel, {
              curR,
              mfe: tr.mfePct,
              giveback: tr.mfePct - curR,
              mom4h: p4 > 0 ? ((lp - p4) / p4) * 100 : 0,
              slLeftPct: tr.entryPrice > 0 ? ((lp - tr.stopLoss) / tr.entryPrice) * 100 : 0,
              atrPct: Number(tr.atrPct),
              flushNow: liveFlushRatePct,
              brNow: liveBreadthPct,
              fracTime: tr.maxHoldMs > 0 ? ageMs / tr.maxHoldMs : 0
            });
            if (sc.available) {
              tr.lastMlSlProb = sc.prob;
              mlSlHit = sc.shouldExit;
            }
          }
        }

        let monV2Hit = false;
        let softSlHit = false;
        let trailLockHit = false;
        const slDistPctV2 = tr.entryPrice > 0 ? (Math.abs(tr.entryPrice - tr.stopLoss) / tr.entryPrice) * 100 : NaN;
        const slLeftPctV2 = tr.entryPrice > 0 ? (isShort ? (tr.stopLoss - lp) : (lp - tr.stopLoss)) / tr.entryPrice * 100 : NaN;
        const ageHV2 = Math.floor(ageMs / HOUR_MS);
        const minAgeHV2 = Number(monV2Model?.minAgeHours ?? 1);
        const dueCheckHV2 = !tr.red72Extended && ageHV2 >= minAgeHV2 && ageHV2 <= 46 && ageHV2 > Number(tr.lastMonV2CheckH || 0);

        if (!fundBleedHit && !mlSlHit && (cfg.useMonV2 || Number(cfg.softSlFrac || 0) > 0 || Number(cfg.trailArmPct || 0) > 0) && !tr.red72Extended) {
          let scV2 = null;
          if (cfg.useMonV2 && monV2Model && liveFlushRatePct !== null && Number.isFinite(liveBreadthPct)) {
            scV2 = scoreMonitorV2(monV2Model, {
              fracTime: ageMs / (48 * HOUR_MS),
              slLeftPct: slLeftPctV2,
              curR,
              mfe: tr.mfePct,
              flNow: liveFlushRatePct,
              brNow: liveBreadthPct,
              slDistPct: slDistPctV2
            });
            if (scV2.available) {
              tr.lastMonV2Prob = scV2.prob;
              tr.lastMonV2PingAt = new Date(nowMs).toISOString();
            }
          }
          if (dueCheckHV2) {
            if (Number(cfg.trailArmPct || 0) > 0 && tr.mfePct >= Number(cfg.trailArmPct) && curR <= Number(cfg.trailLockPct || 0)) {
              tr.lastMonV2CheckH = ageHV2;
              trailLockHit = true;
            }
            const useSoftThisState = Number(cfg.softSlFrac || 0) > 0 && (!cfg.hybridMonV2 || tr.stateCode !== 'STRONG_SHORT');
            const useMonThisState = cfg.useMonV2 && (!cfg.hybridMonV2 || tr.stateCode === 'STRONG_SHORT');
            if (!trailLockHit && useSoftThisState && Number.isFinite(slDistPctV2) && slDistPctV2 > 0 && Number.isFinite(slLeftPctV2)) {
              tr.lastMonV2CheckH = ageHV2;
              if (slLeftPctV2 / slDistPctV2 < Number(cfg.softSlFrac)) softSlHit = true;
            }
            if (!trailLockHit && !softSlHit && useMonThisState && scV2?.available) {
              tr.lastMonV2CheckH = ageHV2;
              monV2Hit = scV2.shouldExit;
            }
          }
        }

        // RED72: extend ONLY red FS/CAP from 48h -> 72h (NEVER STRONG_SHORT / SS_INV!)
        let red72Triggered = false;
        if (!fundBleedHit && !mlSlHit && !trailLockHit && !softSlHit && !monV2Hit && ageMs >= tr.maxHoldMs && cfg.red72Extend && !tr.red72Extended && tr.stateCode !== 'STRONG_SHORT' && curR <= 0) {
          tr.maxHoldMs = 72 * HOUR_MS;
          tr.red72Extended = true;
          book.red72Extensions = Number(book.red72Extensions || 0) + 1;
          red72Triggered = true;
        }

        if (fundBleedHit) {
          book.fundBleedExits = Number(book.fundBleedExits || 0) + 1;
          closeTrade(book, tr, lp, 'FUND_BLEED_CUT', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else if (mlSlHit) {
          book.mlExits = Number(book.mlExits || 0) + 1;
          closeTrade(book, tr, lp, 'ML_SL_EXIT', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else if (trailLockHit) {
          book.trailLockExits = Number(book.trailLockExits || 0) + 1;
          closeTrade(book, tr, lp, 'TRAIL_LOCK_50_20', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else if (softSlHit) {
          book.softSlExits = Number(book.softSlExits || 0) + 1;
          closeTrade(book, tr, lp, 'SOFT_CLOSE_SL', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else if (monV2Hit) {
          book.monV2Exits = Number(book.monV2Exits || 0) + 1;
          closeTrade(book, tr, lp, 'MON_V2_SL_EXIT', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else if (!red72Triggered && ageMs >= tr.maxHoldMs) {
          closeTrade(book, tr, lp, 'TIME_EXIT', TAKER_FEE_PCT, nowMs, cfg);
          closed++;
        } else {
          tr.unrealizedPct = Number(curR.toFixed(2));
          tr.unrealizedUsd = Number(Math.max(-tr.marginUsd, (tr.notionalUsd * curR) / 100 + Number(tr.fundingPnlUsd || 0)).toFixed(2));
          stillOpen.push(tr);
        }
      }
    }
    book.openTrades = stillOpen;

    // Live mark-to-market max drawdown tracking (NOT realized-only!)
    const unrealSum = book.openTrades.reduce((s, t) => s + Number(t.unrealizedUsd || 0), 0);
    const mtmEq = Number((book.equity + unrealSum).toFixed(2));
    if (mtmEq > Number(book.peakMtmEquity || 0)) book.peakMtmEquity = mtmEq;
    if (book.peakMtmEquity > 0) {
      book.maxDrawdownPct = Number(Math.max(book.maxDrawdownPct || 0, ((book.peakMtmEquity - mtmEq) / book.peakMtmEquity) * 100).toFixed(2));
    }
    recordDailyEquitySnapshot(book, mtmEq, nowMs);

    // 3. Evaluate new entries (liquid-first ordering, $5M qv24 floor, true 4h OI when warmed up!)
    const activeSyms = new Set([
      ...book.openTrades.map((t) => t.symbol),
      ...book.pendingLimits.map((p) => p.symbol)
    ]);
    const isRebornFamily = bookId.startsWith('A_REBORN');
    const bookTokens = cfg.rankMode === 'chg_asc'
      ? [...sortedTokens].sort((a, b) => Number(a.change24hPct ?? 0) - Number(b.change24hPct ?? 0))
      : sortedTokens;
    for (const tok of bookTokens) {
      const sym = String(tok?.symbol || '').toUpperCase();
      const price = Number(tok?.price || 0);
      const qv24 = Number(tok?.quoteVolume24h || 0);
      let code = tok?.state?.code;
      if (!sym || !(price > 0) || activeSyms.has(sym)) continue;
      if (cfg.useProxyCvd) {
        const snap = snapBySym.get(sym);
        if (Array.isArray(snap?.candles) && snap.candles.length >= 12) {
          const proxyCvd = computeCandleCVDProxy(snap.candles, 10).normalizedSlope;
          const mTok = tok?.metrics || {};
          const chgVal = Number(tok?.change24hPct || 0);
          const rawF = mTok?.fundingRatePct != null ? Number(mTok.fundingRatePct) / 100 : 0;
          const slc = snap.candles.slice(-49);
          const rv = slc.slice(-6).reduce((s, c) => s + Number(c.volume || 0), 0);
          const pv = slc.slice(-18, -6).reduce((s, c) => s + Number(c.volume || 0), 0) / 2;
          const vr = pv > 0 ? (rv - pv) / pv : 0;
          const re = evaluateToken({
            symbol: sym,
            exchange: tok.exchange || source,
            price,
            change24hPct: chgVal,
            quoteVolume24h: qv24,
            candles: slc,
            fundingRate: Number.isFinite(rawF) ? rawF : 0,
            oiChangePct: Number(mTok?.oiChangePct || 0),
            oiDivergenceBearish: slc.length >= 12 && Math.max(...slc.slice(-6).map((c) => Number(c.high || 0))) > Math.max(...slc.slice(-12, -6).map((c) => Number(c.high || 0))) && vr < -0.15,
            spotCvdSlope: proxyCvd,
            perpCvdSlope: proxyCvd,
            liqFlushDetected: chgVal <= -14 && vr > 1.0,
            hasOnChainData: false,
            btcRelativeStrengthPct: Number(mTok?.btcRelativeStrengthPct || 0),
            pumpAgeLegs: chgVal > 55 ? 3 : chgVal > 25 ? 2 : 1
          });
          if (re?.state?.code) code = re.state.code;
        }
      }
      if (!code) continue;
      if (isTradFiExcluded(sym)) {
        if (bookId === 'A_REBORN') skippedTradFi++;
        continue;
      }
      if (minQv24Usd > 0 && qv24 < minQv24Usd) {
        if (bookId === 'A_REBORN') skippedIlliquid++;
        continue;
      }
      if (cfg.cdHrs > 0 && Number(book.cooldowns[sym] || 0) > nowMs) continue;
      if (book.openTrades.length + book.pendingLimits.length >= cfg.maxOpen) break;

      const isCapCode = code === 'CAPITULATION_FLIP';
      if (code === 'FLIP_SHORT' && Number(cfg.skipFsFlushPct || 0) > 0 && liveFlushRatePct !== null && liveFlushRatePct >= Number(cfg.skipFsFlushPct)) {
        book.fsSkippedFlush = Number(book.fsSkippedFlush || 0) + 1;
        continue;
      }
      if (isCapCode && Number(cfg.skipBrPct || 0) > 0 && liveBreadthPct >= Number(cfg.skipBrPct)) {
        book.capSkippedBr = Number(book.capSkippedBr || 0) + 1;
        continue;
      }
      if (isCapCode && Number(cfg.minFlushPct || 0) > 0 && (liveFlushRatePct === null || liveFlushRatePct < Number(cfg.minFlushPct))) {
        book.capSkippedFlush = Number(book.capSkippedFlush || 0) + 1;
        continue;
      }
      if (isCapCode && cfg.maxCapChg24Pct !== null && cfg.maxCapChg24Pct !== undefined) {
        const chg24 = Number(tok?.change24hPct);
        if (!Number.isFinite(chg24) || chg24 > Number(cfg.maxCapChg24Pct)) {
          book.capSkippedDrop = Number(book.capSkippedDrop || 0) + 1;
          continue;
        }
      }
      if (isCapCode && Number(cfg.maxCapPerDay || 0) > 0 && Number(book.capOpenedByDay[utcDayKey] || 0) >= Number(cfg.maxCapPerDay)) {
        book.capSkippedDay = Number(book.capSkippedDay || 0) + 1;
        continue;
      }

      const m = tok?.metrics || {};
      const atr = Number(m?.volRegime?.atr);
      if (!Number.isFinite(atr) || atr <= 0) continue;
      const atrPct = (atr / price) * 100;
      const physMult = cfg.physSized ? computePhysicsSizeMult(code, atrPct, liveBreadthPct) : 1.0;
      const tiltMult = cfg.convictionTilt ? computeConvictionTilt(code, atrPct, liveBreadthPct, liveFlushRatePct, Number(tok?.change24hPct)) : 1.0;
      const slDistForArmor = Math.min(Number(cfg.slCapFrac || MAX_SL_CAP_FRAC) * 100, Math.max(2, atrPct * Number(cfg.slAtr || 6)));
      const recentCaps12h = cfg.armorSizing
        ? book.openTrades.filter((t) => t.stateCode === 'CAPITULATION_FLIP' && nowMs - Date.parse(t.entryTime) <= 12 * HOUR_MS).length
          + book.pendingLimits.filter((p) => p.stateCode === 'CAPITULATION_FLIP' && nowMs - Number(p.placedAtMs || nowMs) <= 12 * HOUR_MS).length
        : 0;
      const armorMult = cfg.armorSizing ? computeArmorSizeMult(code, slDistForArmor, liveFlushRatePct, Number(tok?.change24hPct), recentCaps12h) : 1.0;
      const capWtMult = isCapCode ? Number(cfg.capWeight ?? 1.0) : 1.0;
      const brkMult = Number(cfg.ddBrakeHigh || 0) > 0 && book.braking ? Number(cfg.ddBrakeMult ?? 0.5) : 1.0;
      const sizeMult = physMult * tiltMult * armorMult * capWtMult * brkMult;
      const usedMargin = book.openTrades.reduce((s, t) => s + Number(t.marginUsd || FIXED_MARGIN_USD), 0)
        + book.pendingLimits.reduce((s, p) => s + Number(p.marginUsd || FIXED_MARGIN_USD), 0);
      const rawMargin = cfg.pctEq > 0 ? book.equity * cfg.pctEq * sizeMult : FIXED_MARGIN_USD;
      const availMargin = Math.max(0, book.equity - usedMargin);
      const capToAvail = cfg.physSized || cfg.convictionTilt || cfg.armorSizing;
      if (!capToAvail && availMargin < rawMargin) break;
      const marginUsd = Number((capToAvail ? Math.min(availMargin, rawMargin) : rawMargin).toFixed(2));
      const minMarginFloor = cfg.armorSizing ? Math.max(8, rawMargin * 0.5) : Math.max(10, rawMargin * 0.5);
      if (marginUsd < minMarginFloor) break;
      const notionalUsd = Number((marginUsd * cfg.leverage).toFixed(2));
      const rawFund = m?.fundingRatePct;
      const fundBps = rawFund == null ? NaN : Number(rawFund) * 100;
      const tokVenue = tok.exchange || source;
      const oi4h = computeOiChg4hPct(store, sym, Number(m?.oiUsd || 0), nowMs, tokVenue);
      const rawOiRoll = m?.oiChangePct;
      const oiChg = oi4h.source === 'oi4h' ? oi4h.value : (requireOi4h ? NaN : (rawOiRoll == null ? NaN : Number(rawOiRoll)));
      const oiSource = oi4h.source === 'oi4h' ? 'oi4h' : (requireOi4h ? 'waiting_oi4h' : 'rolling_short');
      if (isCapCode && requireOi4h && oi4h.source !== 'oi4h' && bookId === 'A_REBORN') capWaitingOi4h++;
      const tp = tok?.tradePlan || {};
      const meta = snapMetaBySymbol?.get(sym) || null;
      let order = null;

      if (isRebornFamily) {
        const capMode = cfg.pass25Atr ? 'pass25_fb' : 'lim10_fb';
        const fsMode = cfg.pass25Atr ? 'pass25_fb' : 'taker';
        if (code === 'FLIP_SHORT' && Number.isFinite(fundBps) && fundBps < 0) {
          order = { direction: 'SHORT', maxHoldMs: 48 * HOUR_MS, stopLoss: buildSlWide('SHORT', price, atr, cfg.slAtr, cfg.slCapFrac), tp1: 0, tp2: 0, tpFullPct: 0, mode: fsMode, oiSource: 'n/a' };
        } else if (code === 'CAPITULATION_FLIP' && Number.isFinite(oiChg) && oiChg < 0) {
          order = { direction: 'LONG', maxHoldMs: 48 * HOUR_MS, tpFullPct: cfg.tpLongCapPct, mode: capMode, oiSource };
        } else if (cfg.ssInvLong48 && code === 'STRONG_SHORT' && Number.isFinite(fundBps) && fundBps >= Number(cfg.ssInvMinFundBps || 0)) {
          order = { direction: 'LONG', maxHoldMs: 48 * HOUR_MS, stopLoss: buildSlWide('LONG', price, atr, cfg.slAtr, cfg.slCapFrac), tp1: 0, tp2: 0, tpFullPct: 0, mode: 'taker', oiSource: 'n/a' };
        }
      } else if (bookId === 'A_MON_1') {
        if (code === 'FLIP_SHORT' && Number.isFinite(fundBps) && fundBps >= -10 && fundBps < 0 && tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0) {
          order = { direction: 'SHORT', maxHoldMs: 8 * HOUR_MS, stopLoss: Number(tp.stopLoss), tp1: Number(tp.tp1), tp2: Number(tp.tp2), tpFullPct: 0, mode: 'taker', oiSource: 'n/a' };
        } else if (code === 'CAPITULATION_FLIP' && Number.isFinite(oiChg) && oiChg < 0) {
          order = { direction: 'LONG', maxHoldMs: 48 * HOUR_MS, tpFullPct: 0, mode: 'lim10_fb', oiSource };
        }
      } else if (bookId === 'A_ML_NOUTC') {
        if ((code === 'FLIP_SHORT' || code === 'STRONG_SHORT' || code === 'STRONG_LONG') && tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0) {
          const feats = extractWalletAMlFeatures(tok, snapBySym.get(sym) || null);
          const sc = scoreWalletAMl(model, code, feats);
          if (sc.available && sc.pass65) {
            order = { direction: tp.direction || (code === 'STRONG_LONG' ? 'LONG' : 'SHORT'), maxHoldMs: 8 * HOUR_MS, stopLoss: Number(tp.stopLoss), tp1: Number(tp.tp1), tp2: Number(tp.tp2), tpFullPct: 0, mode: 'taker', mlScore: sc.score, oiSource: 'n/a' };
          }
        }
      } else if (bookId === 'SS_INV_WATCH') {
        if (code === 'STRONG_SHORT') {
          order = { direction: 'LONG', maxHoldMs: 8 * HOUR_MS, stopLoss: buildSlWide('LONG', price, atr), tp1: 0, tp2: 0, tpFullPct: 0, mode: 'taker', oiSource: 'n/a' };
        }
      }

      if (!order) continue;
      if (order.mode === 'lim10_fb' || order.mode === 'pass25_fb') {
        const isPass = order.mode === 'pass25_fb';
        const limitPrice = isPass
          ? Number((order.direction === 'LONG' ? price - atr * 0.25 : price + atr * 0.25).toPrecision(6))
          : price;
        book.pendingLimits.push({
          symbol: sym,
          source: tok.exchange || source,
          stateCode: code,
          oiSource: order.oiSource,
          direction: order.direction,
          limitPrice,
          fillPrefix: isPass ? 'pass25' : 'lim10',
          atr,
          marginUsd,
          notionalUsd,
          tpFullPct: Number(order.tpFullPct || 0),
          maxHoldMs: order.maxHoldMs,
          placedAtMs: nowMs,
          expiresAtMs: nowMs + (isPass ? LIM_PASS25_MS : LIM_CAP_MS)
        });
        activeSyms.add(sym);
        if (code === 'CAPITULATION_FLIP') {
          book.capOpenedByDay[utcDayKey] = Number(book.capOpenedByDay[utcDayKey] || 0) + 1;
        }
        pendingAdded++;
      } else {
        const lockedFund = Number(rawFund);
        book.openTrades.push({
          symbol: sym,
          source: tok.exchange || source,
          stateCode: code,
          oiSource: order.oiSource,
          direction: order.direction,
          entryPrice: price,
          lastPrice: price,
          lastSeenMs: nowMs,
          missingScans: 0,
          stopLoss: order.stopLoss,
          tp1: order.tp1,
          tp2: order.tp2,
          tpFullPx: 0,
          tp1Filled: false,
          marginUsd,
          notionalUsd,
          leverage: cfg.leverage,
          maxHoldMs: order.maxHoldMs,
          entryTime: new Date(nowMs).toISOString(),
          fillMode: 'taker',
          entryFeePct: TAKER_FEE_PCT,
          entryDriftBps: 0,
          mlScore: order.mlScore ?? null,
          fundingPnlUsd: 0,
          fundingEvents: 0,
          lastNextFundingTimeMs: resolveNextFundingMs(tok, meta),
          lastFundingRatePct: Number.isFinite(lockedFund) && Math.abs(lockedFund) <= MAX_FUND_ABS_PCT ? lockedFund : 0,
          atrPct: price > 0 && Number(atr) > 0 ? Number(((Number(atr) / price) * 100).toFixed(4)) : null,
          mfePct: 0,
          priceHist: [[Math.floor(nowMs / HOUR_MS) * HOUR_MS, price]],
          lastMlCheckH: 0,
          lastMlSlProb: null,
          lastMonV2CheckH: 0,
          lastMonV2Prob: null,
          lastMonV2PingAt: null,
          red72Extended: false,
          unrealizedUsd: 0,
          unrealizedPct: 0
        });
        activeSyms.add(sym);
        opened++;
      }
    }
  }

  store.lastUpdatedAt = new Date(nowMs).toISOString();
  store.lastModelSchema = model?.schema || null;
  store.lastExitModelSchema = exitModel?.schema || null;
  store.lastMonV2Schema = monV2Model?.schema || null;
  store.lastSkippedTradFi = skippedTradFi;
  store.lastSkippedIlliquid = skippedIlliquid;
  store.lastBreadthPct = Number(liveBreadthPct.toFixed(1));
  store.lastFlushRatePct = liveFlushRatePct !== null ? Number(liveFlushRatePct.toFixed(1)) : null;
  store.lastBreadthSource = brEst.source;
  store.lastBreadthUniverse = Number(brEst.universeSize || 0);
  store.lastCapWaitingOi4h = capWaitingOi4h;
  return { opened, closed, pendingAdded, skippedTradFi, skippedIlliquid, cancelledMissing, capWaitingOi4h };
}

export function buildWalletALabScorecard(store) {
  const books = {};
  const nowMs = Date.now();
  let oi4hReadyCount = 0;
  for (const sym of Object.keys(store.oiHistoryBySym || {})) {
    if (computeOiChg4hPct(store, sym, 1, nowMs).source === 'oi4h') oi4hReadyCount++;
  }
  for (const id of A_LAB_BOOKS) {
    const b = store.books[id];
    const cfg = BOOK_CFG[id] || { maxOpen: MAX_OPEN, pctEq: 0, cdHrs: 0, leverage: 1.0, tpLongCapPct: 0 };
    const ct = b.closedTrades || [];
    const wins = ct.filter((t) => t.pnlUsd > 0).length;
    const gPos = ct.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
    const gNeg = Math.abs(ct.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + t.pnlUsd, 0));
    const unreal = b.openTrades.reduce((s, t) => s + Number(t.unrealizedUsd || 0), 0);
    const mtmEq = Number((b.equity + unreal).toFixed(2));
    const grossNotional = b.openTrades.reduce((s, t) => s + Number(t.notionalUsd || FIXED_MARGIN_USD), 0);
    const capAll = [...b.openTrades, ...ct].filter((t) => String(t.fillMode || '').startsWith('lim10_') || String(t.fillMode || '').startsWith('pass25_'));
    const capMakers = capAll.filter((t) => String(t.fillMode || '').endsWith('_maker')).length;
    const capFallbacks = capAll.filter((t) => String(t.fillMode || '').endsWith('_fb_taker'));
    const capAvgDriftBps = capAll.length
      ? Number((capAll.reduce((s, t) => s + Number(t.entryDriftBps || 0), 0) / capAll.length).toFixed(2))
      : null;
    const capFallbackAvgDriftBps = capFallbacks.length
      ? Number((capFallbacks.reduce((s, t) => s + Number(t.entryDriftBps || 0), 0) / capFallbacks.length).toFixed(2))
      : null;
    const sprt = computeWaldSprt(b.dailyEquity);
    const eProcess = computeBettingEProcess(b.dailyEquity);
    books[id] = {
      id,
      label: b.label,
      rules: b.rules,
      maxOpen: cfg.maxOpen,
      leverage: cfg.leverage,
      compPct: cfg.pctEq > 0 ? Number((cfg.pctEq * 100).toFixed(1)) : 0,
      cdHrs: cfg.cdHrs,
      slAtr: cfg.slAtr || 6,
      slCapPct: Math.round((cfg.slCapFrac || MAX_SL_CAP_FRAC) * 100),
      physSized: Boolean(cfg.physSized),
      skipBrPct: Number(cfg.skipBrPct || 0),
      minFlushPct: Number(cfg.minFlushPct || 0),
      maxCapChg24Pct: cfg.maxCapChg24Pct ?? null,
      rankMode: cfg.rankMode || 'qv',
      maxCapPerDay: Number(cfg.maxCapPerDay || 0),
      capWeight: Number(cfg.capWeight ?? 1.0),
      ddBrakeHigh: Number(cfg.ddBrakeHigh || 0),
      fundBleedCutPct: Number(cfg.fundBleedCutPct || 0),
      mlExitCapLogit: Boolean(cfg.mlExitCapLogit),
      useProxyCvd: Boolean(cfg.useProxyCvd),
      skipFsFlushPct: Number(cfg.skipFsFlushPct || 0),
      ssInvLong48: Boolean(cfg.ssInvLong48),
      ssInvMinFundBps: Number(cfg.ssInvMinFundBps || 0),
      pass25Atr: Boolean(cfg.pass25Atr),
      convictionTilt: Boolean(cfg.convictionTilt),
      armorSizing: Boolean(cfg.armorSizing),
      useMonV2: Boolean(cfg.useMonV2),
      red72Extend: Boolean(cfg.red72Extend),
      softSlFrac: Number(cfg.softSlFrac || 0),
      hybridMonV2: Boolean(cfg.hybridMonV2),
      trailArmPct: Number(cfg.trailArmPct || 0),
      trailLockPct: Number(cfg.trailLockPct || 0),
      fsSkippedFlush: Number(b.fsSkippedFlush || 0),
      mlExits: Number(b.mlExits || 0),
      monV2Exits: Number(b.monV2Exits || 0),
      softSlExits: Number(b.softSlExits || 0),
      trailLockExits: Number(b.trailLockExits || 0),
      red72Extensions: Number(b.red72Extensions || 0),
      fundBleedExits: Number(b.fundBleedExits || 0),
      braking: Boolean(b.braking),
      capSkippedBr: Number(b.capSkippedBr || 0),
      capSkippedFlush: Number(b.capSkippedFlush || 0),
      capSkippedDrop: Number(b.capSkippedDrop || 0),
      capSkippedDay: Number(b.capSkippedDay || 0),
      tpLongCapPct: cfg.tpLongCapPct > 0 ? Math.round(cfg.tpLongCapPct * 100) : 0,
      equity: mtmEq,
      realizedEquity: b.equity,
      unrealizedUsd: Number(unreal.toFixed(2)),
      roiPct: Number((((mtmEq - b.startBalance) / b.startBalance) * 100).toFixed(2)),
      maxDrawdownPct: b.maxDrawdownPct,
      realizedMaxDrawdownPct: Number(b.realizedMaxDrawdownPct ?? b.maxDrawdownPct ?? 0),
      grossExposureFrac: mtmEq > 0 ? Number((grossNotional / mtmEq).toFixed(2)) : 0,
      openMarginFrac: mtmEq > 0 ? Number((b.openTrades.reduce((s, t) => s + Number(t.marginUsd || FIXED_MARGIN_USD), 0) / mtmEq).toFixed(3)) : 0,
      liquidations: Number(b.liquidations || 0),
      staleExits: Number(b.staleExits || 0),
      pendingCancelledMissing: Number(b.pendingCancelledMissing || 0),
      capMakerCount: capMakers,
      capFallbackCount: capFallbacks.length,
      capMakerFillRatePct: capAll.length ? Number(((capMakers / capAll.length) * 100).toFixed(1)) : null,
      capAvgDriftBps,
      capFallbackAvgDriftBps,
      sprt,
      eProcess,
      cooldownCount: b.cooldowns ? Object.keys(b.cooldowns).length : 0,
      openCount: b.openTrades.length,
      pendingLimitCount: b.pendingLimits.length,
      closedCount: ct.length,
      winRatePct: ct.length ? Number(((wins / ct.length) * 100).toFixed(1)) : 0,
      profitFactor: gNeg > 0 ? Number((gPos / gNeg).toFixed(2)) : (gPos > 0 ? 99 : 0),
      openTrades: b.openTrades,
      pendingLimits: b.pendingLimits,
      recentClosedTrades: ct.slice(-30).reverse()
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    lastUpdatedAt: store.lastUpdatedAt,
    lastModelSchema: store.lastModelSchema,
    lastExitModelSchema: store.lastExitModelSchema || null,
    lastMonV2Schema: store.lastMonV2Schema || null,
    lastSkippedTradFi: store.lastSkippedTradFi,
    lastSkippedIlliquid: Number(store.lastSkippedIlliquid || 0),
    oi4hReadyCount,
    oiTrackedSymbols: Object.keys(store.oiHistoryBySym || {}).length,
    totalOiBackfills: Number(store.lastOiBackfills || 0),
    lastBreadthPct: Number.isFinite(Number(store.lastBreadthPct)) && store.lastBreadthPct !== null ? Number(store.lastBreadthPct) : null,
    lastFlushRatePct: Number.isFinite(Number(store.lastFlushRatePct)) && store.lastFlushRatePct !== null ? Number(store.lastFlushRatePct) : null,
    lastBreadthSource: store.lastBreadthSource || 'none',
    lastBreadthUniverse: Number(store.lastBreadthUniverse || 0),
    lastCapWaitingOi4h: Number(store.lastCapWaitingOi4h || 0),
    isolatedFrom: store.isolatedFrom,
    books
  };
}

export async function recordShadowWalletALabScan(source, tokens, {
  snapshots = [],
  snapMetaBySymbol = null,
  extraPricesBySymbol = null,
  storePath = DEFAULT_STORE_PATH,
  modelPath = DEFAULT_MODEL_PATH,
  exitModelPath = DEFAULT_EXIT_MODEL_PATH,
  monV2Path = DEFAULT_MON_V2_PATH,
  nowMs = Date.now(),
  fetchMissing = true,
  backfillOi = true,
  fetchBreadth = true,
  requireOi4h = true
} = {}) {
  if (!source || source === 'sim' || !Array.isArray(tokens) || !tokens.length) return { skipped: true };
  const run = async () => {
    const [store, model, exitModel, monV2Model, breadthMeta] = await Promise.all([
      loadWalletALabStore(storePath),
      loadModelOnce(modelPath),
      loadExitModelOnce(exitModelPath),
      loadMonV2Once(monV2Path),
      fetchBreadth ? fetchMarketBreadthPct(nowMs) : Promise.resolve(null)
    ]);
    if (backfillOi) await backfillOi4hForCandidates(store, tokens, source, nowMs);
    let resolvedExtras = extraPricesBySymbol;
    if (fetchMissing && !resolvedExtras) {
      const present = new Set(tokens.filter((t) => t?.symbol && Number(t.price) > 0).map((t) => String(t.symbol).toUpperCase()));
      const neededMap = new Map();
      for (const id of A_LAB_BOOKS) {
        const b = store.books[id];
        if (!b) continue;
        for (const t of b.openTrades) if (!present.has(t.symbol)) neededMap.set(t.symbol, { symbol: t.symbol, venue: t.source, lastPrice: t.lastPrice || t.entryPrice });
        for (const p of b.pendingLimits) if (!present.has(p.symbol)) neededMap.set(p.symbol, { symbol: p.symbol, venue: p.source, lastPrice: p.limitPrice });
      }
      if (neededMap.size > 0) resolvedExtras = await fetchMissingPricesMultiVenue([...neededMap.values()]);
    }
    const delta = processScanIntoWalletALab(store, tokens, {
      snapshots,
      snapMetaBySymbol,
      extraPricesBySymbol: resolvedExtras,
      model,
      exitModel,
      monV2Model,
      source,
      nowMs,
      breadthMeta,
      requireOi4h
    });
    await saveWalletALabStore(store, storePath);
    return { skipped: false, ...delta };
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

export async function getWalletALabScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletALabStore(storePath);
  return buildWalletALabScorecard(store);
}
