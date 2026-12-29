# Research Index & Dataset Registry (`token-scanner`)

Single entry point for finding every experiment, killed hypothesis, caught bug, live model, archived backtest script, and cached dataset schema — built so nothing slips between phases.

---

## 1. Queryable Master Ledgers (`docs/`)
- **[PROJECT_DIARY.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/PROJECT_DIARY.md)** — Complete chronological project diary (`Era 1 → Era 5`, `§1–§88`, live `#27/#28`, graveyard, and open gates).
- **[RESEARCH_MASTER_SHEET.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_MASTER_SHEET.csv)** — Open in Excel / Numbers / Google Sheets to filter/sort by `status` (`WINNER`, `KILLED`, `BUG_CAUGHT`, `SUPERSEDED`, `WATCH`), `family`, `sharpe`, `dd_pct`, `ex_t10_sr`, `blind_2020_ret`, and `ac_1m_eq`.
- **[research_ledger.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/docs/research_ledger.jsonl)** — Exact 1:1 machine-queryable JSONL mirror (use `jq` / Node).
- **[RESEARCH_SECTION_MAP.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_SECTION_MAP.csv)** — Auto-generated map of ALL `§1–§87` report headers + line numbers + matching archived `phase*.mjs` scripts.
- **Rebuild / validate:**
  - `node scripts/build_research_ledger.mjs`
  - `node scripts/validate_research_ledger.mjs`

## 2. Full Narrative Reports & Roadmaps (`docs/`)
| File | Scope |
|---|---|
| [frontier_non_ohlcv_alpha_report.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/frontier_non_ohlcv_alpha_report.md) | Primary chronological log (`§1–§87`, `2,975` lines) — every winner, kill, stress test, and bug catch |
| [wallet_a_math_frontier_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/wallet_a_math_frontier_roadmap.md) | `P1–P26` + `§71–§87` math proofs, live `Wallet A-Lab` books, and `SPRT` promotion gate |
| [tp_sl_profit_engine_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/tp_sl_profit_engine_roadmap.md) | 5-stage asymmetric `TP/SL` & profit-engine roadmap (`686c` `5.9Y`) |
| [wallet_a_transformation_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/wallet_a_transformation_roadmap.md) | Earlier `Wallet A` isolation & transformation roadmap |
| [quant_deep_analysis_and_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/quant_deep_analysis_and_roadmap.md) | Deep quantitative analysis & earlier phases |
| [alpha_hunt_750_trials_report.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/alpha_hunt_750_trials_report.md) | Early `750`-trial alpha hunt |
| [low_cap_binance_deep_analysis.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/low_cap_binance_deep_analysis.md) | Low-cap Binance perp liquidity & squeeze analysis |
| [mean_reversion_v3_plan.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/mean_reversion_v3_plan.md) | Mean-reversion v3 design plan |
| [intelligent_bot_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/intelligent_bot_roadmap.md) | Scanner/intelligence architecture roadmap |
| [ml_execution_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/ml_execution_roadmap.md) | Execution ML (`Q-10K`, `ADAPT v3`, FIFO) roadmap |
| [RESEARCH_PAPER_V1.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_PAPER_V1.md) | Initial research paper baseline |

## 3. Standalone Engines, Models, & Archived Scripts
- **Standalone Carry-Alpha Engine (isolated, not yet wired to live books):**
  - [carryAlphaEngine.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/carryAlphaEngine.js) (`APEX_CARRY_PRESETS`: `M10_APEX_CVD_QV65_PART`, `M10_APEX_STBL_QV65`, `M10_APEX_CVD_QV50`, `M10_OCCAM_CVD14`, `M5_DUAL_RV18_LR7`, `M10_DUAL_RV18_LR7`, `M10_DUAL_LADDER_STBL`)
  - [carryAlphaEngine.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/carryAlphaEngine.test.js) (`155/155` suite passing)
- **ML Model Artifacts (`models/`):**
  - `wallet_a_ml_shadow.json` — shadow entry model
  - `wallet_a_exit_logit.json` — legacy exit logit *(drift warning: see `§73`, superseded by `monitor_v2`)*
  - `wallet_a_monitor_v2.json` — scale-free `1h` exit monitor (`slDist`-normalized)
- **Archived Research Scripts (`research/`):**
  - `research/archive_scripts/` — **`356` `.mjs` scripts (`6.8 MB`)** across the full research campaign
  - `research/archive_summaries/` — **`13` compact `.json` summaries (`3.7 MB`, `<= 1 MB` each)**
  - *(Note: 3 large intermediate event dumps > 1 MB remain only in conversation scratch: `phase54_events_18m.json` [24M], `phase97_1m_monitor_data.json` [4.2M], `phase93b_18m_1m_cvd_modes.json` [1.4M].)*

## 4. External Historical Cache Schema (`~/token_scanner_cache`, NOT in Git)
> **ANTI-BLIND-SPOT RULE:** Every `5.9Y` carry backtest MUST merge **`unseen_2025_2026_listings/klines1h`** (`224` coins) with `archive_2021_2024_1h`, `blind_q1/q2_2025`, and `2025_h2/2026_h1` (`686` total syms, `51,840` `1h` bars `2021-01-01 → 2026-11-30`). Omitting it hid a `-70%` naked DD (`§84`, `B-140-MISSING-224`).

| Directory | Size | Exact Schema / Critical Note |
|---|---|---|
| `mega_7y/1d` | `112M` (w/ funding) | `[t, o, h, l, c, qv, trades, tbq]` (`len=8`, `2020-01-01 → 2026-12-26`, `761` coins; **only cache with daily `tbq` for `CVD`**) |
| `mega_7y/funding` | incl. above | `[[tsMs, rate], ...]` (true variable `8h/4h/1h` intervals; **dedupe timestamps in `Set` before summing!**) |
| `archive_2021_2024_1h/klines1h` | `410M` (`395` files) | `[t, o, h, l, c, v, qv]` (`len=7`, **no `tbq`**) |
| `blind_q1_2025` / `blind_q2_2025` | `828M` / `804M` | Binance `.zip` CSVs (`15m` + funding) |
| `token_scanner_2025_h2` / `2026_h1` | `739M` / `830M` | `klines15m`: `[t, o, h, l, c, v, qv]` (`len=7`, **no `tbq`**) |
| **`unseen_2025_2026_listings`** | `167M` (`448` files) | **`klines1h` (`len=7`) + `funding` — MANDATORY!** |
| `frontier_data/fng.json` | — | `[[tsMs, value], ...]` (`3,249d`, through `2026-12-28`, **NOT `fear_greed.json`**) |
| `frontier_data/defillama_stables.json` | — | `[[tsMs, mcap], ...]` (`3,317d`, `t-1` causal) |
| `frontier_data/dvol_BTC.json` | — | `[[tsMs, o, h, l, c], ...]` (`2,106d`) |
| `hires_s3` | `2.2G` (`4,749` files) | High-res `1m` mark/index/premium + `5m` OI/whale/retail + `bookDepth` |
| `token_scanner_30d_1m_coins` | `1.2G` (`329` files) | Blind `30d` `1m` verification universe (`14.26M` bars) |

## 5. Rules for Catching Future Slips & Cracks
1. Every new phase gets appended to `docs/frontier_non_ohlcv_alpha_report.md` **and** gets a row in `scripts/build_research_ledger.mjs` → regenerate & run `node scripts/validate_research_ledger.mjs`.
2. **Never trust a raw equity number** without: `H1/H2`, `EX-T10`, `EX-T15`, `AC $1M`, `2× fee + 3% SL`, `t-2` lag (for daily features), `15m` parity (for TP/SL), `blind 2020`, and `maxExp <= 1.0001 / leakD === 0` (for fusion books).
3. Copy new scratch `.mjs` scripts into `research/archive_scripts/` immediately after finalizing each section.
