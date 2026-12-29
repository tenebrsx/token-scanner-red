/**
 * Builds the permanent, queryable Research Master Sheet from verified report data:
 *   - docs/RESEARCH_MASTER_SHEET.csv   (opens cleanly in Excel / Numbers / Google Sheets)
 *   - docs/research_ledger.jsonl       (1:1 machine-queryable JSONL mirror)
 *   - docs/RESEARCH_SECTION_MAP.csv    (auto-parsed map of ALL §§1–87 + archived scripts)
 *
 * Run: node scripts/build_research_ledger.mjs
 * Validate: node scripts/validate_research_ledger.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const REPORT_PATH = path.join(DOCS, 'frontier_non_ohlcv_alpha_report.md');
const ARCHIVE_DIR = path.join(ROOT, 'research', 'archive_scripts');

const COLUMNS = [
  'id',
  'section',
  'phase',
  'family',
  'status',
  'hypothesis',
  'universe',
  'horizon',
  'fill_model',
  'equity_10k',
  'cagr_pct',
  'dd_pct',
  'sharpe',
  'calmar',
  'h1_sr',
  'h2_sr',
  'ex_t10_sr',
  'blind_2020_ret',
  'ac_1m_eq',
  'verdict_reason',
  'key_caveat',
  'script_path',
];

// Curated, 100%-verified entries drawn directly from docs/frontier_non_ohlcv_alpha_report.md (§1–§87).
// Status enum: WINNER | KILLED | BUG_CAUGHT | SUPERSEDED | WATCH
const LEDGER = [
  // ── Winners & Current Champions (§84–§87) ──
  {
    id: 'W-152-QV65-PART', section: '§87', phase: '151-152b', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M10 DUAL F=1.0 C(.60,.40) minQv=$65M + 50@10/50@15 partial SHORT TP + SL40/CD48 + rv<=18% + lR7>=-35% + lKill(-25%&f<-.5%)',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (W3: wick 3bp)',
    equity_10k: 4879929, cagr_pct: 185, dd_pct: 23.0, sharpe: 3.27, calmar: 8.04, h1_sr: 2.93, h2_sr: 3.64,
    ex_t10_sr: 2.24, blind_2020_ret: '+19%', ac_1m_eq: 1260000,
    verdict_reason: 'Top capacity/EX-T10/EX-T15 M10 carry preset; W3 $8.76M/SR 3.51; 2xFEE+3%SL $2.60M/SR 2.95 (6/6 green); 15m parity TP=526/SL=21; jitter SR min=2.88',
    key_caveat: '2020 only +19% (SR 0.80) because few perps cleared $65M/d; pre-settlement 23:55/07:55/15:55Z orders required',
    script_path: 'research/archive_scripts/phase152_final_champion_stress_and_fusion.mjs',
  },
  {
    id: 'W-152-QV65-STBL', section: '§87', phase: '151-152b', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M10 DUAL C(.60,.40) qv65 PART + STABLES 30d<0 = 0.75x scale',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (W3: wick 3bp)',
    equity_10k: 3816050, cagr_pct: 173, dd_pct: 18.0, sharpe: 3.35, calmar: 9.61, h1_sr: 3.03, h2_sr: 3.68,
    ex_t10_sr: 2.29, blind_2020_ret: '', ac_1m_eq: 1165000,
    verdict_reason: 'Lowest DD (18.0%) & highest SR/Calmar standalone carry; W3 $6.72M/SR 3.60; AC $1M SR 2.71; EX-T15 SR 1.89',
    key_caveat: 'Inherits $65M liquidity caveat in pre-2021 eras; requires daily t-1 DefiLlama stables feed',
    script_path: 'research/archive_scripts/phase152b_full_quad_audit.mjs',
  },
  {
    id: 'W-152-QV50-C75', section: '§87', phase: '152', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M10 DUAL F=1.0 C(.75,.25) qv50 S-TP12/S-SL40/CD48',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 4136405, cagr_pct: 177, dd_pct: 20.1, sharpe: 3.28, calmar: 8.81, h1_sr: 3.14, h2_sr: 3.42,
    ex_t10_sr: 2.23, blind_2020_ret: '+62%', ac_1m_eq: 968000,
    verdict_reason: 'Strongest universal $50M preset across blind 2020 (+62%, SR 1.85), H1/H2 balance, EX-T10/15 (SR 2.23/1.89), and DD 20.1%; W3 $7.56M/SR 3.53',
    key_caveat: 'Slightly lower AC $1M capacity than qv65 ($968k vs $1.26M)',
    script_path: 'research/archive_scripts/phase152_final_champion_stress_and_fusion.mjs',
  },
  {
    id: 'W-150-QV50-C60', section: '§87', phase: '150-151', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M10 DUAL F=1.0 C(.60,.40) qv50 S-TP12/S-SL40/CD48',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (15m parity)',
    equity_10k: 4318371, cagr_pct: 179, dd_pct: 22.3, sharpe: 3.22, calmar: 8.01, h1_sr: 2.95, h2_sr: 3.49,
    ex_t10_sr: 2.17, blind_2020_ret: '+64%', ac_1m_eq: 938000,
    verdict_reason: 'Inverted-U CVD peak; t-2 lag $3.64M/SR 3.22 & t-3 $2.21M/SR 3.03; 15m==60m exact TP=614/SL=37; 5k boot P(SR>REF)=95.0%; jitter min SR=2.87',
    key_caveat: 'MISS 25% funding drops eq to $2.32M (SR 2.92); ρBTC=-0.03, ρETH=-0.06',
    script_path: 'research/archive_scripts/phase150_cvd_peak_and_monte_carlo.mjs',
  },
  {
    id: 'W-152-OCCAM-CVD14', section: '§87', phase: '151-152', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M10 DUAL Occam 2-feature F=1.0 cvd14=1.0 cvd3=0.0 qv50',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 3372855, cagr_pct: 167, dd_pct: 21.5, sharpe: 3.22, calmar: 7.80, h1_sr: 3.19, h2_sr: 3.26,
    ex_t10_sr: 2.21, blind_2020_ret: '+62%', ac_1m_eq: 874000,
    verdict_reason: 'Simplest 2-feature model (drops cvd3); near-identical H1/H2 stability (3.19/3.26), 22:+28%, EX-T15 SR 1.85',
    key_caveat: 'Lower raw equity than C(.60,.40) (boot P(Eq)=19.5%, P(SR)=53.4%)',
    script_path: 'research/archive_scripts/phase152_final_champion_stress_and_fusion.mjs',
  },
  {
    id: 'W-152B-A20-STBL65', section: '§87', phase: '152b', family: 'WALLET_A_FUSION', status: 'WINNER',
    hypothesis: 'Standalone Wallet A(FIX40) + M10 qv65+STBL0.75 PART (buf=10/u=40, 0% V5)',
    universe: '686c + WA 3-era', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (maxExp=1.0000x)',
    equity_10k: 5680939, cagr_pct: 192, dd_pct: 18.6, sharpe: 3.72, calmar: 10.32, h1_sr: 3.10, h2_sr: 4.35,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Best risk-adjusted unlevered unified portfolio; W3 $9.42M (218%, DD 20.2%, SR 3.95, Cal 10.82); leakD=0, wD -7.4%',
    key_caveat: 'Capacity wall above ~$250k-$1M; requires live forward paper SPRT gate',
    script_path: 'research/archive_scripts/phase152b_full_quad_audit.mjs',
  },
  {
    id: 'W-152B-FULL-QUAD', section: '§87', phase: '152b', family: 'WALLET_A_FUSION', status: 'WINNER',
    hypothesis: 'A20 + M10 qv65 PART under TRUE FULL QUAD (2x fee + 3% SL on core AND G20+5s+50bp on WA)',
    universe: '686c + WA 3-era', horizon: '5.9Y (21-26)', fill_model: 'FULL QUAD torture 1.00x',
    equity_10k: 2118897, cagr_pct: 147, dd_pct: 26.6, sharpe: 2.97, calmar: 5.53, h1_sr: 2.47, h2_sr: 3.50,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: '6/6 calendar years green incl. 2022:+2% and 2026:+259%; 2.48x better than §86 QUAD ($856k, SR 2.44)',
    key_caveat: '1.50x FULL QUAD turns 2022 slightly red (-3%, DD 37.8%)',
    script_path: 'research/archive_scripts/phase152b_full_quad_audit.mjs',
  },
  {
    id: 'W-150-M5-C60', section: '§87', phase: '150', family: 'CARRY_CVD_8H', status: 'WINNER',
    hypothesis: 'M5 DUAL (q=0.15, b=0.25) C(.60,.40) qv50 S-TP12/S-SL40/CD48',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (W3: wick 3bp)',
    equity_10k: 1298409, cagr_pct: 128, dd_pct: 21.1, sharpe: 3.12, calmar: 6.06, h1_sr: 2.99, h2_sr: 3.26,
    ex_t10_sr: 2.52, blind_2020_ret: '', ac_1m_eq: 545410,
    verdict_reason: 'Diversified 15%-decile sibling; W3 $2.29M/SR 3.40; W3 EX-T10 SR 2.52 beats M10 on concentration resilience',
    key_caveat: 'ac_1m_eq reflects qv65 run ($545k, SR 2.55)',
    script_path: 'research/archive_scripts/phase150_cvd_peak_and_monte_carlo.mjs',
  },
  {
    id: 'W-148-DUAL-REF', section: '§86', phase: '148', family: 'CARRY_CVD_8H', status: 'SUPERSEDED',
    hypothesis: 'M10 DUAL C(.25,.20) qv50 rv18 lR7-35 lKill(-25%&f<-.5%) S-TP12/S-SL40',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 2974208, cagr_pct: 162, dd_pct: 29.0, sharpe: 3.00, calmar: 5.59, h1_sr: 2.98, h2_sr: 3.01,
    ex_t10_sr: 2.07, blind_2020_ret: '+47%', ac_1m_eq: 602000,
    verdict_reason: 'Superseded by §87 elevated CVD weights (P(SR>ref)=92.3-95.0%)',
    key_caveat: 'Baseline reference kept in APEX_CARRY_PRESETS.M10_DUAL_RV18_LR7 for parity checks',
    script_path: 'research/archive_scripts/phase148_dual_defense_ladder_and_buf.mjs',
  },
  {
    id: 'W-147-FNG75', section: '§85', phase: '133,147', family: 'REGIME_FILTER', status: 'WINNER',
    hypothesis: 'Fear & Greed > 75 (t-1 causal) bubble regime amplifier',
    universe: '686c / mega_7y', horizon: '5.9Y (21-26)', fill_model: 'daily t-1 causal',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: 5.98, calmar: '', h1_sr: 5.94, h2_sr: 6.02,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Only frontier_data macro signal passing strict split-half monotonicity (21-23 +410%/yr SR 5.94 | 24-26 +189%/yr SR 6.02)',
    key_caveat: 'Fires only on rare euphoria days; cap lev <= 1.5x-2.0x to avoid fat-tail shock',
    script_path: 'research/archive_scripts/phase147_kelly_leverage_and_wallet_a_fusion.mjs',
  },
  {
    id: 'W-143-WA-FIX40', section: '§84', phase: '140b,143', family: 'WALLET_A_TPSL', status: 'WINNER',
    hypothesis: 'Wallet A capSoftOff (disable slL/slDist<0.35 on CAP) + CAP TP +40% + SS TP +40%',
    universe: 'WA 3-era (2,560 CAP / 203 SS)', horizon: '21-26', fill_model: '1h + 18M 1m exact',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'CAP +2.23% -> +3.06%/trade (CAP TP40 improved 3/3 eras); SS +3.12% -> +3.87%/trade',
    key_caveat: 'Not yet wired into live shadowWalletALab.js books #27-#30',
    script_path: 'research/archive_scripts/phase143_wa_tpsl_fix_and_1m_cap_autopsy.mjs',
  },
  {
    id: 'W-142-STP12', section: '§84', phase: '140-142', family: 'TP_SL_PHYSICS', status: 'WINNER',
    hypothesis: 'Asymmetric SHORT TP +12% / SL -40% / CD 48h (leave LONG uncapped)',
    universe: '686c (79,900 legs)', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp / wick 3bp',
    equity_10k: 2508546, cagr_pct: 154, dd_pct: 46.2, sharpe: 2.37, calmar: '', h1_sr: 2.74, h2_sr: 2.06,
    ex_t10_sr: '', blind_2020_ret: '+45%', ac_1m_eq: '',
    verdict_reason: '2.56x vs NO TP ($980k, SR 2.03); W3 $4.82M (SR 2.58); post-TP15 hold lost -199..-233 bp (57-60% WR)',
    key_caveat: 'Must pair with maxRv<=18% + lR7>=-35% to cut LONG death-spiral DD from 46% -> 22%',
    script_path: 'research/archive_scripts/phase142_asymmetric_tp_sl_and_wick_proof.mjs',
  },
  {
    id: 'W-144-RV18', section: '§84', phase: '144-145', family: 'RISK_GATE', status: 'WINNER',
    hypothesis: 'maxRv <= 18% anti-death-spiral volatility cap (both legs)',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 2550000, cagr_pct: '', dd_pct: 34.3, sharpe: 2.74, calmar: '', h1_sr: 2.71, h2_sr: 2.77,
    ex_t10_sr: 1.78, blind_2020_ret: '', ac_1m_eq: 545000,
    verdict_reason: 'Eliminated 7/8 worst LONG death-spiral days; wide plateau 12-25%; boot P(SR > no cap) = 97.2%',
    key_caveat: 'rv20 lags sudden day-1 collapses (solved partially by lR7-35 & intraday LONG_KILL)',
    script_path: 'research/archive_scripts/phase144_maxrv_plateau_and_dd_autopsy.mjs',
  },
  {
    id: 'W-138-8H-TR2', section: '§83', phase: '138-139', family: 'CADENCE', status: 'SUPERSEDED',
    hypothesis: '8h settlement cadence (00Z/08Z/16Z) tr=2d + spreadScale<=1x (pre-qv50/TP12/rv18)',
    universe: '542c (5.5Y)', horizon: '5.5Y', fill_model: '8h close 7bp',
    equity_10k: 501650, cagr_pct: 104, dd_pct: 23.3, sharpe: 2.48, calmar: 4.45, h1_sr: '', h2_sr: '',
    ex_t10_sr: 1.54, blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Beat 24h at identical turnover (DD 24.6->20.1%, P(SR>24h)=81.0%); later upgraded by §84-§87',
    key_caveat: 'Missed 224 unseen_2025_2026_listings which actually exposed DD 69.9% until §84 fixed it',
    script_path: 'research/archive_scripts/phase138_8h_continuous_5_5y.mjs',
  },
  // ── Critical Bugs Caught (Never Repeat!) ──
  {
    id: 'B-140-MISSING-224', section: '§84', phase: '140', family: 'DATA_INTEGRITY', status: 'BUG_CAUGHT',
    hypothesis: 'Omitting unseen_2025_2026_listings (224 coins) hid naked M10 DD 69.9% blowup',
    universe: '686c vs 542c', horizon: '5.9Y (21-26)', fill_model: '1h OHLC audit',
    equity_10k: 332556, cagr_pct: 81, dd_pct: 69.9, sharpe: 1.55, calmar: '', h1_sr: '', h2_sr: 1.09,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Added MYX/AIA/GIGGLE/BLESS/POWER/SLX; naked M10 26:-35% (M5 DD 69.3%, 26:-50%) — forced qv50+SL40+TP12+rv18 fixes',
    key_caveat: 'ALWAYS include unseen_2025_2026_listings/klines1h in every future backtest',
    script_path: 'research/archive_scripts/phase140_sl_tp_full_autopsy.mjs',
  },
  {
    id: 'B-115-OVL-LEAK', section: '§77', phase: '115-118', family: 'PORTFOLIO_ACCOUNTING', status: 'BUG_CAUGHT',
    hypothesis: '§76 OVL 30% allowed intraday ARMOR trades to stack on top of V5 (maxExp=1.30x, 481 leak days)',
    universe: '6.0Y WA+V5', horizon: '6.0Y (2,184d)', fill_model: 'TRUE daily MTM',
    equity_10k: 795000, cagr_pct: 108, dd_pct: 18.8, sharpe: 2.88, calmar: 5.75, h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Fixed via single-balance HARD_BUF allocator (maxExp===1.0000x, leakD===0); eq dropped $1.54M -> $787k-$803k (still beat V5 $373k)',
    key_caveat: 'Every fusion script MUST assert maxExp<=1.0001 and leakD===0',
    script_path: 'research/archive_scripts/phase115_destroy_ovl30.mjs',
  },
  {
    id: 'B-126-FUND-DBL', section: '§79', phase: '126', family: 'DATA_INTEGRITY', status: 'BUG_CAUGHT',
    hypothesis: 'phase123-125 double-counted funding when merging archives onto mega_7y',
    universe: 'mega_7y', horizon: '6.0Y', fill_model: 'audit',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Exposed pure FC1_7_Q20 failing blind 18M (SR -1.20); led to CVD+funding combo',
    key_caveat: 'Deduplicate funding timestamps in Set before summing per 1h/8h/1d bucket',
    script_path: 'research/archive_scripts/phase126_pure_mega7y_fix.mjs',
  },
  {
    id: 'B-132-CLAMP', section: '§82', phase: '132', family: 'BACKTEST_BIAS', status: 'BUG_CAUGHT',
    hypothesis: 'clamp(-0.5, 1.5) daily return cap suppressed 264 extreme coin-day losses',
    universe: 'mega_7y', horizon: '7.0Y', fill_model: 'UNCAPPED audit',
    equity_10k: 519390, cagr_pct: 77, dd_pct: 24.2, sharpe: 2.28, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Removed clamp -> FC_M5 dropped $612k->519k (FC_M10 DD 37.2%); all §82+ tests strictly UNCAPPED',
    key_caveat: 'Never clamp daily coin returns above -100% liq floor',
    script_path: 'research/archive_scripts/phase132_uncapped_destroy_and_ac.mjs',
  },
  {
    id: 'B-97-EXIT-DRIFT', section: '§73', phase: '97', family: 'ML_DRIFT', status: 'BUG_CAUGHT',
    hypothesis: 'wallet_a_exit_logit.json non-scale-free slLeftPct/atrPct fired 45% false exits on 18M 1m',
    universe: '18M 1m', horizon: '18M', fill_model: '1m MTM',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Cut CAP +7.39% -> +5.47%; replaced by scale-free wallet_a_monitor_v2.json',
    key_caveat: 'Always normalize ML distance features by slDist before training',
    script_path: 'research/archive_scripts/phase97_monitor_v2_and_audit.mjs',
  },
  {
    id: 'B-93-LIVE70-CVD', section: '§72', phase: '93', family: 'MICROSTRUCTURE', status: 'BUG_CAUGHT',
    hypothesis: 'LIVE70 (aggregator.js) CVD dropped 41% of CAPITULATION_FLIP hammers vs local PROXY CVD',
    universe: '113.94M 1m bars', horizon: '18M 1m', fill_model: 'exact 1m',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: '596->354 signals (-30% PnL: $7,691->$5,375); pure takerBuy collapsed to $995',
    key_caveat: 'Wallet A-Lab uses local computeCandleCVDProxy (do not touch global aggregator.js)',
    script_path: 'research/archive_scripts/phase93_cvd_mode_parity_1m.mjs',
  },
  {
    id: 'B-47-LIVE-BUGS', section: '§45', phase: '46-47', family: 'EXECUTION_SIM', status: 'BUG_CAUGHT',
    hypothesis: '7 silent live bugs + 3 FIFO bugs caught during Round 1-2 executioner audits',
    universe: 'P1 / U1 / Q-10K', horizon: '5.12M 1m', fill_model: 'FIFO L2',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Hardened limitExecutionSim.js, spreadBps anti-leak, and shadowWalletU1.js before locking P1/V5',
    key_caveat: 'Check §44-§45 before modifying any execution sim',
    script_path: 'research/archive_scripts/phase47_round2_executioner.mjs',
  },
  {
    id: 'B-146-FNG-PATH', section: '§85', phase: '146', family: 'SCRIPT_BUG', status: 'BUG_CAUGHT',
    hypothesis: 'phase146 read wrong filename fear_greed.json (0 entries loaded)',
    universe: 'frontier_data', horizon: '7Y', fill_model: 'n/a',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Fixed to frontier_data/fng.json (3,249 days) in phase147-148',
    key_caveat: 'Documented in RESEARCH_INDEX.md schema table',
    script_path: 'research/archive_scripts/phase147_kelly_leverage_and_wallet_a_fusion.mjs',
  },
  // ── Prior Flagships & Live Reference Books ──
  {
    id: 'W-1-PCVD-EQ75', section: '§1', phase: '1', family: 'PCVD_24H', status: 'SUPERSEDED',
    hypothesis: 'PCVD_EQ75_MULTI (L={7,14,21,28}d equal-day mean taker imbalance, 15L/15S, tr=7d)',
    universe: '694c zero-surv', horizon: '5.6Y (21-26)', fill_model: '1d SL+60%+5gap 14bp',
    equity_10k: 135224, cagr_pct: 58.5, dd_pct: 20.0, sharpe: 1.87, calmar: 2.93, h1_sr: 1.98, h2_sr: 1.87,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'First non-OHLCV breakout ($60.3k SR 1.33 price-only); equal-day mean beat volume-weighted CVD (SR 1.87 vs 1.18)',
    key_caveat: 'Loses 2026 (-10%) ex-top-10 coins; superseded by 8h funding+CVD carry engine (§87)',
    script_path: 'research/archive_scripts/phase128_pure_mega7y_fc_series.mjs',
  },
  {
    id: 'W-77-V5-SOLO', section: '§77', phase: '54-118', family: 'P1_V5_LIVE', status: 'WATCH',
    hypothesis: 'Live P1 V5 baseline (frozen live paper sleeve, untouched)',
    universe: 'mega_7y', horizon: '6.0Y (2,184d)', fill_model: '1d true MTM',
    equity_10k: 373042, cagr_pct: 83, dd_pct: 25.8, sharpe: 2.38, calmar: 3.21, h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Frozen live control flagship; still beats HB10 in blind H1_25 ($17,134/SR 3.69 vs $15,800)',
    key_caveat: 'Keep 100% untouched for live forward comparison',
    script_path: 'research/archive_scripts/phase115_destroy_ovl30.mjs',
  },
  {
    id: 'W-76-HB10-ARMOR', section: '§77', phase: '111-118', family: 'WALLET_A_LAB', status: 'WATCH',
    hypothesis: 'V5 + HARD_BUF 10% ARMOR_TR50 (live Wallet A-Lab books #25-#26, zero-leak 1.0000x)',
    universe: 'mega_7y + WA 3-era', horizon: '6.0Y (2,184d)', fill_model: 'TRUE MTM 14bp swFee',
    equity_10k: 803060, cagr_pct: 108, dd_pct: 18.8, sharpe: 2.89, calmar: 5.75, h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Boot P(Eq>V5)=99.7%, P(SR>V5)=100.0%; EX-OCT-25 $723k; currently running live forward',
    key_caveat: '2022 CAP lost -$1,523 (Luna); 21-24 QUAD $38.7k < V5 2x $50.8k',
    script_path: 'research/archive_scripts/phase118_zero_leak_verify.mjs',
  },
  // ── Cleanly KILLED Hypotheses (Do Not Re-Test!) ──
  {
    id: 'K-149-PURE-FUND', section: '§87', phase: '149-150', family: 'CARRY_8H', status: 'KILLED',
    hypothesis: 'Pure funding carry (wC14=0, wC3=0) without taker-flow CVD',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 253712, cagr_pct: 73, dd_pct: 38.8, sharpe: 1.72, calmar: 1.88, h1_sr: 2.57, h2_sr: 0.96,
    ex_t10_sr: '', blind_2020_ret: '+53%', ac_1m_eq: '',
    verdict_reason: 'Post-2023 funding alpha collapsed (H2 SR 0.96, 2026: -29%); CVD required for live regime',
    key_caveat: 'Still positive in blind 2020 (+53%), showing crowding happened 2024-2026',
    script_path: 'research/archive_scripts/phase150_cvd_peak_and_monte_carlo.mjs',
  },
  {
    id: 'K-151-VWCVD', section: '§87', phase: '1,151', family: 'CARRY_CVD_8H', status: 'KILLED',
    hypothesis: 'Volume-weighted CVD (sum(2*tbq-qv)/sum(qv)) instead of equal-day mean',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 3678763, cagr_pct: 171, dd_pct: 25.0, sharpe: 2.94, calmar: 6.84, h1_sr: 2.69, h2_sr: 3.20,
    ex_t10_sr: 1.77, blind_2020_ret: '+58%', ac_1m_eq: '',
    verdict_reason: 'Single blow-off volume spikes hijack multi-week signal; qv65 EX-T10 collapsed to SR 1.77',
    key_caveat: 'Failed independently in both §1 (SR 1.18 vs 1.87) and §87',
    script_path: 'research/archive_scripts/phase151_cvd_autopsy_minqv_and_15m_parity.mjs',
  },
  {
    id: 'K-151-RANK-SCORE', section: '§87', phase: '151', family: 'CARRY_CVD_8H', status: 'KILLED',
    hypothesis: 'Cross-sectional uniform rank normalization instead of ±3σ clipped z-score',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 1328514, cagr_pct: 128, dd_pct: 22.1, sharpe: 2.95, calmar: 5.82, h1_sr: 2.99, h2_sr: 2.91,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Destroys extreme funding/flow magnitude information ($4.32M -> $1.33M, 26: 120%->29%)',
    key_caveat: 'Magnitude-preserving clipped z-scores earn their place',
    script_path: 'research/archive_scripts/phase151_cvd_autopsy_minqv_and_15m_parity.mjs',
  },
  {
    id: 'K-151-SEP-5050', section: '§87', phase: '151', family: 'CARRY_CVD_8H', status: 'KILLED',
    hypothesis: 'Running PURE FUND and PURE CVD as two separate 50/50 capital books',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 596422, cagr_pct: 100, dd_pct: 19.6, sharpe: 2.70, calmar: 5.07, h1_sr: 2.75, h2_sr: 2.65,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Joint z-score interaction ($4.32M, SR 3.22) dominates separate books by 7.2x equity',
    key_caveat: 'ρ(PURE_FUND, PURE_CVD) = 0.292',
    script_path: 'research/archive_scripts/phase151_cvd_autopsy_minqv_and_15m_parity.mjs',
  },
  {
    id: 'K-149-R28', section: '§87', phase: '149', family: 'CARRY_FACTOR', status: 'KILLED',
    hypothesis: 'Adding 28-day return (+z_r28 * 0.20) to M10 DUAL score',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 4090000, cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: 1.87, blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Looked good raw ($4.09M) but failed EX-TOP-10 (DD 36.7%, SR 1.87, 26:-1%)',
    key_caveat: 'Classic top-10 concentration illusion',
    script_path: 'research/archive_scripts/phase149_deep_signal_and_exit_iterations.mjs',
  },
  {
    id: 'K-149-MICRO-ADDONS', section: '§87', phase: '149', family: 'CARRY_FACTOR', status: 'KILLED',
    hypothesis: 'Adding z_clv3, z_fAcc, z_qvRatio, consec2xFlipExit, or SHORT sR7 pump veto',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 1690000, cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'All degraded SR/equity vs baseline (consec2xFlipExit fell to $1.69M)',
    key_caveat: 'Do not re-test micro add-ons on 8h carry',
    script_path: 'research/archive_scripts/phase149_deep_signal_and_exit_iterations.mjs',
  },
  {
    id: 'K-135-EQ6-RIDGE', section: '§83', phase: '135-136', family: 'ML_PANEL', status: 'KILLED',
    hypothesis: 'EQ6 blend & 6-feat / 16-feat walk-forward Ridge panel models',
    universe: '542c', horizon: '5.5Y', fill_model: 'daily',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: 1.85, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: 1.13, blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'SR 1.76-1.87 dominated by simple M10; EQ6 EX-T10 SR collapsed to 1.13',
    key_caveat: 'Linear/Ridge panel weights overfit noise vs simple z-score blend',
    script_path: 'research/archive_scripts/phase135_twohead_ridge_6y.mjs',
  },
  {
    id: 'K-139-SKIP-ACCEL', section: '§83', phase: '139', family: 'FUNDING_CADENCE', status: 'KILLED',
    hypothesis: 'Skipping 4h/1h accelerated-settlement coins to reduce volatility',
    universe: '542c', horizon: '5.5Y', fill_model: '8h',
    equity_10k: 73700, cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Accelerated coins averaged f8=-4.79 bp/8h in 2025-26 — skipping cut M5 from $110.8k -> $73.7k',
    key_caveat: 'Track 4h/1h settlements live, never exclude them',
    script_path: 'research/archive_scripts/phase139_accelerated_funding_audit.mjs',
  },
  {
    id: 'K-140-TIGHT-SL-LONG-TP', section: '§84', phase: '140-142', family: 'TP_SL_PHYSICS', status: 'KILLED',
    hypothesis: 'Tight symmetric SL -25%, LONG SL -40/-55%, LONG TP +15/25/40%, vol-scaled SHORT TP, SHORT trail',
    universe: '686c (79,900 legs)', horizon: '5.9Y (21-26)', fill_model: '1h OHLC',
    equity_10k: 112000, cagr_pct: '', dd_pct: '', sharpe: 1.29, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'LONGs are U-shaped (r16>+25% continues +628 bp, r16<-15% bounces +242 bp); LONG TP+15 cut $980k->$135k; SHORT trail $434k-$536k vs fixed TP12 $2.51M',
    key_caveat: 'Asymmetry (SHORT TP12/SL40, LONG uncapped+kill) is physics, not curve-fitting',
    script_path: 'research/archive_scripts/phase142_asymmetric_tp_sl_and_wick_proof.mjs',
  },
  {
    id: 'K-144-PORT-VOLTGT', section: '§84', phase: '144', family: 'RISK_GATE', status: 'KILLED',
    hypothesis: 'Portfolio-level VOL-TGT 30-40% instead of coin-level maxRv<=18%',
    universe: '686c', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 1250000, cagr_pct: '', dd_pct: 42.5, sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'DD 42-43% ($1.00M-$1.50M) strictly dominated by coin-level maxRv<=18% ($2.55M, DD 34.3%)',
    key_caveat: 'Scaling whole book does not excise toxic single-coin death spirals',
    script_path: 'research/archive_scripts/phase144_maxrv_plateau_and_dd_autopsy.mjs',
  },
  {
    id: 'K-146-TP-RECYCLE', section: '§85', phase: '146', family: 'TP_SL_PHYSICS', status: 'KILLED',
    hypothesis: 'Recycling cash immediately into next-ranked coin after SHORT TP12 hit',
    universe: '686c', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Holding cash post-TP automatically de-risks mean-reversion bursts; recycling degraded risk-adjusted return',
    key_caveat: 'Keep recycleAfterTp=false',
    script_path: 'research/archive_scripts/phase146_first_principles_math_engine.mjs',
  },
  {
    id: 'K-132-FRONTIER-SOLO', section: '§82', phase: '132-133', family: 'NON_OHLCV_FACTOR', status: 'KILLED',
    hypothesis: 'Solo SPOT_CVD, SPOT-PERP_CVD, SPOT_SHARE, PREM_CARRY, WHALE/RETAIL, TAKER_RATIO, OI_CHG',
    universe: 'frontier_data', horizon: '3-5Y', fill_model: 'daily',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: -0.30, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Every single non-OHLCV factor failed solo (-24% to +5% CAGR, SR -0.60 to +0.36)',
    key_caveat: 'Only perp taker-buy CVD + funding + FNG>75 survived',
    script_path: 'research/archive_scripts/phase133_frontier_data_hunt.mjs',
  },
  {
    id: 'K-102-GBDT-DN', section: '§74', phase: '102-108', family: 'SIGNAL_ENGINE_ML', status: 'KILLED',
    hypothesis: 'Raw UP->SHORT, NO-CHoCH, depth-2 GBDT on 37k DN events, FS_V2 relaxed CHoCH, SC25 overlay',
    universe: '123k raw events', horizon: '21-26', fill_model: '1h/1m',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'GBDT IS +7.64% -> blind H1_25 -0.35% / New223 +0.37%; UP->SHORT 0/6 yrs; stateMachine.js CHoCH is load-bearing',
    key_caveat: 'Pure physics + original 3 states beat raw ML trees',
    script_path: 'research/archive_scripts/phase103_alpha_discovery.mjs',
  },
  {
    id: 'K-140-MAX-SLOTS-COIN', section: '§84', phase: '140-141', family: 'PORTFOLIO_RULE', status: 'KILLED',
    hypothesis: 'maxSlotsPerCoin = 2 or 3 cap across overlapping tranches',
    universe: '686c', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen',
    equity_10k: 72000, cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Evicting top-3 persistent carry coins slashed equity $333k -> $69k-$75k',
    key_caveat: 'Persistence across tranches IS the carry edge',
    script_path: 'research/archive_scripts/phase140_sl_tp_full_autopsy.mjs',
  },
  {
    id: 'K-151-ONLY-CVD1', section: '§87', phase: '151', family: 'CARRY_CVD_8H', status: 'KILLED',
    hypothesis: 'Replacing cvd14+cvd3 with 1-day taker impulse (cvd1)',
    universe: '686c', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp',
    equity_10k: 914320, cagr_pct: 114, dd_pct: 27.2, sharpe: 2.57, calmar: 4.20, h1_sr: 2.55, h2_sr: 2.59,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Too noisy (SR 2.57, DD 27.2%) vs cvd14 ($3.40M, SR 3.23, DD 21.5%)',
    key_caveat: 'Edge requires ~14d persistent accumulation, not 1-day spike',
    script_path: 'research/archive_scripts/phase151_cvd_autopsy_minqv_and_15m_parity.mjs',
  },
  {
    id: 'K-86-FS-CHG0', section: '§71', phase: '85-91b', family: 'WALLET_A_RULE', status: 'KILLED',
    hypothesis: 'Wallet A FS chg24h>0%, FS fundBps>=-10/-15bp, Cd72h, BE@+15%, WAIT_CONFIRM 1m, RIDGE_CAP_PHYS',
    universe: 'WA 3-era', horizon: '21-26', fill_model: '1m/1h',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'FS chg>0 collapsed 21-24 ($1,050->$989) & New223; WAIT_CONFIRM 1m cost -13.66 bp; RIDGE_CAP_PHYS overfit IS',
    key_caveat: 'FS_ALL Ridge watch-only (passed H1_25 p=0.033/0.013)',
    script_path: 'research/archive_scripts/phase85_wa_autopsy.mjs',
  },
  {
    id: 'K-147-KELLY-FULL', section: '§85', phase: '147', family: 'LEVERAGE', status: 'KILLED',
    hypothesis: 'Deploying Gaussian full-Kelly leverage (10-12x) on live crypto perps',
    universe: '686c', horizon: '5.9Y (21-26)', fill_model: 'EVT / fat-tail',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Fat tails & liquidation gaps guarantee ruin at Gaussian Kelly; cap live leverage at 1.00x-1.50x',
    key_caveat: 'Never deploy >1.50x unhedged on altcoin perps',
    script_path: 'research/archive_scripts/phase147_kelly_leverage_and_wallet_a_fusion.mjs',
  },
  // ── Watch-List (Pending Live Forward Paper Data) ──
  {
    id: 'WATCH-152-Q08', section: '§87-§88', phase: '151-153', family: 'CARRY_CVD_8H', status: 'WATCH',
    hypothesis: 'UNION-A: M10 DUAL C(.60,.40) q=0.08/b=0.18 qv65 + STBL0.75 + PART 50@10/50@15',
    universe: '686c zero-surv', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (W3: wick 3bp)',
    equity_10k: 6514811, cagr_pct: 199, dd_pct: 22.2, sharpe: 3.35, calmar: 8.95, h1_sr: 3.11, h2_sr: 3.60,
    ex_t10_sr: 2.38, blind_2020_ret: '+19%', ac_1m_eq: 1482000,
    verdict_reason: 'EX-T15 SR 2.09 ($404k); jitter SR min=3.05 (p10=3.07, H2min=3.03); W3 $11.37M/SR 3.60; A20 fusion $9.26M (W3 $15.23M) boot P(Eq)=99.8% P(SR)=49.3%',
    key_caveat: 'No Sharpe lift over #28 (49.3% coin flip); FULL QUAD DD 26.1% & 2022:-2% (vs #28 DD 22.0%, 22:+5%); blind 2020 qv65 +19% (qv50 +64%)',
    script_path: 'research/archive_scripts/phase153_all_winners_union_honest.mjs',
  },
  {
    id: 'K-153-STACK-CP1-FNG', section: '§88', phase: '153', family: 'CARRY_STACKING', status: 'KILLED',
    hypothesis: 'Stacking convPow=1.0 (UNION-B), FNG>75=1.5x (UNION-C), or A_10S on top of UNION-A',
    universe: '686c + WA 3-era', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp (boot 5k)',
    equity_10k: 12768795, cagr_pct: 235, dd_pct: 23.1, sharpe: 3.57, calmar: 10.16, h1_sr: 3.10, h2_sr: 4.02,
    ex_t10_sr: 2.15, blind_2020_ret: '+18%', ac_1m_eq: 1675000,
    verdict_reason: 'Raw equity illusions KILLED by paired bootstrap vs #28: cp=1.0 P(SR)=5.2%, FNG1.5x P(SR)=10.6%, A10 SR 3.44-3.51 < A20 3.72',
    key_caveat: 'Over-stacking winners adds concentration/leverage variance without Sharpe gain',
    script_path: 'research/archive_scripts/phase153_all_winners_union_honest.mjs',
  },
  {
    id: 'K-154-PARANOID-MON', section: '§89', phase: '154', family: 'TRADE_MONITOR', status: 'KILLED',
    hypothesis: 'Paranoid early-cut monitors (Carry L-SL -10/-15/-20%, S-SL +15/+20%, S-flip; WA CAP_SOFT35, MonV2>=0.35/0.45 ALL, cut red@12h/24h)',
    universe: '686c + WA 3,070 trades', horizon: '5.9Y (21-26)', fill_model: '1h nextOpen 7bp / WA exact',
    equity_10k: 502956, cagr_pct: 94, dd_pct: 28.0, sharpe: 2.55, calmar: '', h1_sr: 2.77, h2_sr: 2.31,
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'SL% illusion: drops SL% 18.9%->3.3% while cutting bounce winners (-87% wealth & +10pt DD on Carry; -56% sumR on WA)',
    key_caveat: 'Only structural/asymmetric exits (+40% S-SL, 50@10/15 S-TP, rare LONG_KILL K=120) and WA RED72 (+2,327% sumR) earned their place',
    script_path: 'research/archive_scripts/phase154_pure_vs_paranoid_monitor.mjs',
  },
  {
    id: 'W-154-RED72-ONLY', section: '§89', phase: '154', family: 'TRADE_MONITOR', status: 'SUPERSEDED',
    hypothesis: 'Wallet A FIX40 + RED72 (patience extension on underwater FS/CAP) without MonV2 SS or TRAIL50/20',
    universe: 'WA 3-era (n=3,070)', horizon: '21-26', fill_model: '1h + 18M 1m exact',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Unconstrained per-trade looked best (+3.22%, +9,894%) — REVERSED in phase155 portfolio/MTM/QUAD test (dropping MonV2 SS lost P(SR)=1.3-2.8%, QUAD 0.0-0.2%)',
    key_caveat: 'Textbook warning: never remove a tail-risk monitor from unweighted per-trade sums alone',
    script_path: 'research/archive_scripts/phase154_pure_vs_paranoid_monitor.mjs',
  },
  {
    id: 'W-155-PORTFOLIO-MON', section: '§90', phase: '155', family: 'TRADE_MONITOR', status: 'WINNER',
    hypothesis: 'Live #27/#28/#29 surgical monitor stack (LONG_KILL + MonV2 SS>=0.55 + FS_SOFT35 + RED72 + TRAIL50/20) under portfolio MTM + FULL QUAD + 5k bootstrap',
    universe: '686c + WA 20-slot fusion', horizon: '5.9Y (21-26)', fill_model: 'nextOpen 7bp + FULL 0..72h MTM + QUAD',
    equity_10k: 5684467, cagr_pct: 192, dd_pct: 18.6, sharpe: 3.72, calmar: 10.32, h1_sr: 3.10, h2_sr: 4.35,
    ex_t10_sr: 2.29, blind_2020_ret: '', ac_1m_eq: 1165000,
    verdict_reason: 'LONG_KILL won SR in 67-80% of boots (q10/q08, #28/#29); MonV2 SS>=0.55 crushed RED72-only on SA (DD 13.5->9.3%, SR 1.75->1.93, Q2x $13.0k->$15.7k) & #28 (Q2x $1.76M vs $1.23M, P(SR)=97-100%)',
    key_caveat: 'MonV2 SS win concentrated in blind 18M 1m (DD 13.5->7.1%, SR 3.28->3.74); TRAIL50/20 only fired 2-3x (no live change justified)',
    script_path: 'research/archive_scripts/phase155_portfolio_monitor_ablation.mjs',
  },
  {
    id: 'K-156-VANILLA-WA', section: '§91', phase: '156', family: 'WALLET_A_VANILLA', status: 'KILLED',
    hypothesis: 'Exact vanilla Wallet A (FS+CAP+SS, 8h, TP1->BE, 3x comp 10%, exact evaluateToken tradePlan) as high-leverage profit engine',
    universe: '4 eras incl. UNSEEN_224', horizon: '5.9Y (21-26)', fill_model: '1h SL-before-TP + real funding + 0.12% RT',
    equity_10k: 1490, cagr_pct: '', dd_pct: 92.6, sharpe: -0.49, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: '$1k->$149 (DD 92.6%, SR -0.49, PF 0.93, 2x torture $96 ruin); 1x also lost ($626); STRONG_SHORT PF 0.46 (-2.51%/trade, -$721); Mon8/Mon24>=0.55 fired 0 cuts; Logit P(SL) worsened EV',
    key_caveat: 'STRONG_LONG fired n=0 in OHLC-only archive (needs live OI/on-chain data; 51% of live trades are STRONG_LONG)',
    script_path: 'research/archive_scripts/phase156_vanilla_wallet_a_brain.mjs',
  },
  {
    id: 'WATCH-156-ONLINE-RIDGE', section: '§91', phase: '156', family: 'WALLET_A_ML', status: 'WATCH',
    hypothesis: 'Causal online Ridge-SGD entry brain (exitTs<=t) + 24h NO-BE on vanilla Wallet A (3x) and CAP-only 24h NO-BE',
    universe: '4 eras incl. UNSEEN_224', horizon: '5.9Y (21-26)', fill_model: '1h SL-before-TP + real funding',
    equity_10k: 15150, cagr_pct: '', dd_pct: 25.6, sharpe: 0.30, calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Lifted vanilla 3x from $149->$1,515 (E4+Ridge gate>0, PF 1.32, +1.13%/tr, 3/4 eras green incl. UNSEEN_224) & CAP 24h NO-BE hit $4,473 (PF 1.29, SR 0.56); 5x lev < 3x lev (DD 57.4%)',
    key_caveat: 'Required cutting 85-93% of trades (0.1/d) & max SR 0.30 (vastly below #28 SR 3.72); 25H2_26H1 slightly negative (SR -1.03); STRONG_LONG untested historically',
    script_path: 'research/archive_scripts/phase156_vanilla_wallet_a_brain.mjs',
  },
  {
    id: 'WATCH-87-RIDGE-FS', section: '§71', phase: '87-91', family: 'WALLET_A_ML', status: 'WATCH',
    hypothesis: 'RIDGE FS_ALL pure-physics entry sizer (n=277)',
    universe: 'WA 3-era', horizon: '21-26', fill_model: '1h/1m',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'Beat STATIC on 18/18 cells & passed H1_25 null (p=0.033/0.013)',
    key_caveat: 'Held back pending larger forward live FS sample',
    script_path: 'research/archive_scripts/phase90_fs_ridge_check.mjs',
  },
  {
    id: 'WATCH-44-ADAPT-V3', section: '§43-44', phase: '45-46', family: 'EXECUTION_SIM', status: 'WATCH',
    hypothesis: 'ADAPT v3 patient wide-spread SOR + symmetric child re-peg (Q-10K live shadow)',
    universe: '5.12M 1m bookDepth', horizon: '6M', fill_model: 'FIFO L2',
    equity_10k: '', cagr_pct: '', dd_pct: '', sharpe: '', calmar: '', h1_sr: '', h2_sr: '',
    ex_t10_sr: '', blind_2020_ret: '', ac_1m_eq: '',
    verdict_reason: 'BASE 20.29 bp vs TWAP30 33.02 bp & TAKER 54.17 bp; +$448k savings @ $10M',
    key_caveat: 'Waiting on live Q-10K FIFO fills to confirm queue-priority assumptions',
    script_path: 'research/archive_scripts/phase46_destroy_adapt_v3.mjs',
  },
];

// Verify any referenced script_path; if a historical name differs slightly, resolve via exact phase prefix so 0 dangling paths slip in.
const archivedFiles = fs.existsSync(ARCHIVE_DIR)
  ? fs.readdirSync(ARCHIVE_DIR).filter((f) => f.endsWith('.mjs')).sort()
  : [];

for (const row of LEDGER) {
  const full = path.join(ROOT, row.script_path);
  if (!fs.existsSync(full)) {
    const base = path.basename(row.script_path);
    const m = /^(phase\d+[a-z]?)/.exec(base);
    const match = m ? archivedFiles.find((f) => f.startsWith(m[1])) : null;
    if (match) row.script_path = `research/archive_scripts/${match}`;
  }
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// 1. Write RESEARCH_MASTER_SHEET.csv
const csvLines = [COLUMNS.join(',')];
for (const row of LEDGER) csvLines.push(COLUMNS.map((c) => csvCell(row[c])).join(','));
fs.writeFileSync(path.join(DOCS, 'RESEARCH_MASTER_SHEET.csv'), csvLines.join('\n') + '\n');

// 2. Write research_ledger.jsonl
const jsonlLines = LEDGER.map((row) => JSON.stringify(row));
fs.writeFileSync(path.join(DOCS, 'research_ledger.jsonl'), jsonlLines.join('\n') + '\n');

// 3. Auto-parse ALL §§1–87 section headers + matching archived scripts into RESEARCH_SECTION_MAP.csv
const reportLines = fs.readFileSync(REPORT_PATH, 'utf8').split('\n');
const secRows = ['section_num,line_start,title,phases_mentioned,matched_scripts_count,matched_scripts'];
const extractPhases = (txt) => {
  const out = new Set();
  for (const m of txt.matchAll(/phases?\s*(\d+)[a-z]?(?:\s*[–\-]\s*(\d+)[a-z]?)?/gi)) {
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a <= 30) {
      for (let p = a; p <= b; p++) out.add(p);
    } else if (Number.isFinite(a)) {
      out.add(a);
    }
  }
  return [...out].sort((x, y) => x - y);
};

let secIdx = 0;
for (let i = 0; i < reportLines.length; i++) {
  const ln = reportLines[i];
  if (!ln.startsWith('## ')) continue;
  secIdx++;
  const title = ln.replace(/^##\s+/, '').trim();
  const numM = /^§?(\d+)\b/.exec(title);
  const secNum = numM ? `§${numM[1]}` : `§${secIdx}`;
  const phases = extractPhases(title);
  const matched = archivedFiles.filter((f) => {
    const fm = /^phase(\d+)/i.exec(f);
    return fm && phases.includes(Number(fm[1]));
  });
  secRows.push([
    csvCell(secNum),
    csvCell(i + 1),
    csvCell(title),
    csvCell(phases.join(' ')),
    csvCell(matched.length),
    csvCell(matched.slice(0, 8).join('; ') + (matched.length > 8 ? `; (+${matched.length - 8} more)` : '')),
  ].join(','));
}
fs.writeFileSync(path.join(DOCS, 'RESEARCH_SECTION_MAP.csv'), secRows.join('\n') + '\n');

const counts = LEDGER.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});
console.log(`Built master sheet (${LEDGER.length} rows):`, counts);
console.log(`Built section map (${secRows.length - 1} sections, ${archivedFiles.length} archived scripts indexed).`);
