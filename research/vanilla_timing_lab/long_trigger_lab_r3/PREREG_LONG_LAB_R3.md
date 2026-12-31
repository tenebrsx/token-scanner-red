# Strong Long Trigger Lab R3 — Preregistration (Frozen Before Outcomes)

- **Frozen at:** `2026-12-29T21:08:00Z` · **Cutoff:** `< 2026-12-29T12:28:00Z` (`08:28 AST`)
- **Label:** `DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH` — zero post-08:28 AST pilot outcome reads, zero network calls, zero live changes.
- **Isolation:** Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r3/`. `23/23` protected baseline SHA-256 hashes recorded in `protected_hashes_before.json`.

## Cumulative Trial Budget (Transparent Ledger)
- Round 3 (`v2_1` `totalTrialsForDsr`): `247`
- Long Trigger Lab R1 (`69` core + `12` post-hoc): `81`
- Long Squeeze Lab R1 (`54` `hires_s3` + `36` `18M` arm×exit): `90`
- Long Trigger Lab R2 (`19` arms × `2` views): `38`
- **Prior Long-track subtotal:** `456` (+ `98` Short R1–R4 = `554` all-labs prior)
- **R3 new bounded arm evaluations:** `26`
- **Cumulative Long (`482`):** Bonferroni `z_adj = 3.88` · **Global all-labs (`580`):** Bonferroni `z_adj = 3.93`

## Three Orthogonal Mechanisms (Zero A4 Tweaking / Zero Retuning)
1. **`M1_REL_DISLOC_STAB_RECLAIM` (`18M`, `184` non-equity coins):** Bottom `20%` skip-4h beta-adjusted 72h return (`res_72s4`) or localized dislocation (`dd72h <= -12% && exBtc24h <= -6%`) inside prior `1..8` bars, followed by causal stabilization & reclaim (`ret4h >= 0%`, `c > prevLow`, green `c > ema16`, `c > prior4High`, `l >= prior8Low * 0.995`, `clv >= 0.65`, exact `perpImb15m >= +8%`). Controls: `C1_RAW_CONTRARIAN_RANK`, `C1_DISLOC_NO_STAB` (falling knives), `C1_EXACT_TS_LIQ_REG_RAND` (`200`-draw MC null).
2. **`M2_REAL_FLOW_AND_OI_ABSORPTION`:**
   - **`M2A_REAL_SPOT_PERP_ACCUM` (`30d`, `329` coins, single-month diagnostic inside `HOLDOUT_INT`):** Real `spotCompact` (`15m` exact Binance spot, bit-for-bit matched vs `spot1m` on `0GUSDT`: `1,718/1,718` bars, `maxRelDiff = 0.000000`) + `perp1m` divergence (missing real spot → `BLOCKED_NO_REAL_SPOT`; merged `mega_7y` + `30d_enriched` funding, missing → `BLOCKED_UNVERIFIED_FUNDING`). Setup: `ret4h ∈ [-6%, +2%]`, real spot buying while perp sells; trigger: green reclaim above `prior4High`, `spotImb15m >= +2%`, `perpImb15m >= +3%`. Control: `C2A_SPOT_VERIF_RAND`.
   - **`M2B_PRICE_OI_ABSORP_BREAK` (`18M`, `184` coins):** Causal `oiBaseProxy` (`causal18mHourKey`, NO funding-sign filter; missing OI → `BLOCKED_NO_OI`, missing funding → `BLOCKED_UNVERIFIED_FUNDING`). Setup: flat/compressed price (`|ret4h| <= 2.5%`, `chg24 ∈ [-10%, +8%]`), `oiBaseChg4h ∈ [+2%, +15%]`, coiled (`bbPct7d <= 0.60 || atrRatio4v24 <= 1.05`), holding `>= prior24hLow * 1.005`; trigger: green breakout `> prior8High`, `perpImb15m >= +8%`, `volRatio15m >= 1.3`. Control: `C2B_OI_VERIF_RAND`.
3. **`M3_BARRIER_LOGREG_LONG` (`18M`, purged 3-fold expanding walk-forward, `48h` purge):** Target `y = 1` iff **`+12%` hits strictly before `-6%` within `24h`** (`1m` contiguous OHLC, `-6%` checked first). Train-only `z`-scaling & top-`6/10` feature selection by `|corr(z, y)|`, L2 logistic regression (`λ = 10`, `lr = 0.1`, `250` steps). Frozen rules: `p >= 0.40` and train-frozen top `10%`. Controls: `C3_SIMPLE_RULE_BASE`, `C3_EXACT_TS_LIQ_REG_RAND`, `C3_ALL_CANDIDATES`, plus unchanged `V0_VANILLA_A4_REF`.

## Common Execution, Sizing & Torture Gates
- `$1,000` start equity, `5%` slot (`$50`), max `20` concurrent, **`1.0x` gross**, no averaging down, tie-break `qv24 DESC, sym ASC`.
- **Permanent `15%` synchronized `15m` adverse-low MTM kill** (checked vs `$850` initial and trailing close-MTM peak).
- Exact next same-venue `1m` open, contiguous `1m` path (`CENSORED_GAP_1M`), `SL`-first, adverse gap fill, `0.40%` RT + `2.0%` SL overshoot (`2×` stress = `0.80%` RT + `4.0%` SL overshoot).
- Price (no slip), SL slippage, fee, funding (`LONG` pays `+rate`, receives `-rate`), and pure directional net (`price - fee`) reported **separately**.
- Exits: `E1_48H_SL15_NOTP` (`48h`, `SL 15%`, no TP) & `E2_24H_SL8_TP16` (`24h`, `SL 8%`, `TP 16%`).
- `removeTop5Pct`, `exTop10Coins` portfolio re-sim, UTC day-block 95% CI + Bonferroni `z_adj` (`482` / `580`), `OPP_12_6_24H` precision, episode recall & lead time vs `V0_VANILLA_A4_REF`.
