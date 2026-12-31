# Strong Long Research Roadmap — R14 Execution Loop to Fresh Promotion Gate

Goal: genuinely stronger, broader, earlier, and brutally honest Strong Long detection + execution — never mirages, never threshold-sweeping mined archives. Every phase runs **`BUILD -> DESTROY -> AUTOPSY -> FIX -> TORTURE`**.

## Hard Constraints (All Phases)
- Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r14_roadmap_cycles/`.
- Zero edits to production, wallets, `docs/`, prior labs (`R1–R13`), `v4_3`, or Git.
- Zero network calls, collectors, restarts, live/paper activation, or post-`2026-12-29T12:28:00Z` pilot reads.
- Target `$1,000 -> $2,000` every 30 days for 18 consecutive months (`$262,144,000`) stays labeled **`UNPROVEN`** unless proven on fresh data.

## Phases

| Phase | Objective | Status | Pass/Kill Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1 (R14 Cycle 1)** | **Autopsy R13's `l10` `OPP_SPOT_WEAK_PERP_BUY` lead & test `6h` persistent spot-led coil** (`9` non-BTC majors, `6Y`, real spot/perp flow, typed arrays `< 100 MB` RSS) | `EXECUTING_IN_R14` | Day-clustered `t`-stat (not naive cross-sectionally correlated `t`!), matched `r1h` controls (`RAW_PERP_BUY_POS`, symmetric flat-bar `div` spread), `2021–23` vs `2024–26` sign consistency. If `OPP ≈ RAW_PERP_BUY_POS`, **kill** spot-divergence veto claim! |
| **Phase 2 (R14 Cycle 2)** | **Destroy & delay-match Pathway A detectors (`winSize=48`)** under harder nulls (`AR1_085`, `CRYPTO_HELL`, `VOL_JUMP_2X`, `STUDENT_T3`) | `EXECUTING_IN_R14` | Matched-`ARL₀` showdown comparing `R9D_MSSD_SR`, `R11A_nw4`, and adaptive/longer-lag `R14A_nw8` across `FAST/MED/SLOW/DEC8/SPIKE_1BAR`. Pick strictly on Pareto frontier (recall & delay vs worst-case null `ARL₀`). |
| **Phase 3 (R14 Cycle 3)** | **Destroy our own R13 `engine_r13_multicoin.mjs` & rebuild `engine_r14_multicoin.mjs`** | `EXECUTING_IN_R14` | Fix: (A) `scaleSlotToEquity` mismatch (`ev.slotNotionalUsd` vs scaled `desiredNotional`), (B) `clsConsEq` ignoring `unknownLossRes` & unlogged external lock expiry, (C) explicit `killPolicy` (`HALT_NEW_ENTRIES` vs `FLATTEN_NEXT_OPEN`), (D) `+115s` `oiNow` late-receipt race under `T1_BAYES_V2`, (E) equity-floor DD guard. Torture with `40`-coin `60d` synthetic storm, dynamic `1->4->8h` funding, `±15s` ambiguity, `50` random input shuffles, `accountingErr < 1e-9`. |
| **Phase 4 (Queued Next)** | **Cross-venue + macro slow-regime diagnostic** on `multivenue_1d` (`normalizeMultivenueSeries`) + lagged `fred_VIXCLS` (`pubLagMs >= 2d`) + `unseen_2025_2026_listings` (`223` coins) | `QUEUED_AFTER_R14` | First audit `metrics_5y_weekly` column schema in its builder script. Separate era splits, `exTop10`, zero threshold fishing. |
| **Phase 5 (Owner Gate)** | **Fresh prospective tape (`long_r5_forward_tape_v1`)** | `BLOCKED_NEEDS_OWNER_APPROVAL` | Requires exchange-native `underlyingType`/`contractType`, settlement-instant `markPrice` + interval, `1m` cumulative `±0.2%/±1%` depth bands with `receiptWallMs`, same-venue quote size. Gate: `>=150` fresh episodes, `>=40` verified crypto coins, `>=6m`, `2x` costs, `exTop5/10`, `15%` kill. |
