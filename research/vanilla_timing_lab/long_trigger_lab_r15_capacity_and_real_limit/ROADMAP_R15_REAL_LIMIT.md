# Strong Long R15 Roadmap — Finding the REAL Limit (No `$200M` Fantasy)

We explicitly drop the liquidity-impossible `$1,000 -> $262,144,000` (18-month doubling) target and ask the **only question that matters in real trading**:

> **After zero-survivorship data hygiene, real dynamic `1/2/4/8h` funding, realistic SL overshoot, `2×` costs, `EX-TOP-10-COINS` portfolio re-sim, `15%` permanent MTM kill, and square-root Almgren-Chriss market impact — *how strong can a Strong Long trigger genuinely be, and at what AUM/liquidity does it break?***

## Execution Loop (`BUILD -> DESTROY -> AUTOPSY -> FIX -> TORTURE`)

| Cycle | Objective | Core Torture Gate |
| :--- | :--- | :--- |
| **Cycle 1 (Complete)** | Full data-crack scan across `multivenue_1d` (`284`), macro (`dvol`, `stables`, `fng`), & `unseen_2025_2026_listings` (`224`, `2.41M` `1h` bars, `566k` funding rows) | Caught `gate_` `33.7%` / `okx_` `10.5%` `c2>c1` (NOT `[ts,qv,tbq]`!), `okx_` `100%` DESC, `unseen` `10.03%` zero-vol bars (`242,082`), `38` `>=5×` wicks, `1` funding conflict, `91.7%` `4h` / `7.1%` `1h` / `1.2%` `8h` intervals, `fng` `4d` gap! |
| **Cycle 2 (Now)** | Build **`engine_r15_limit.mjs`**: wire Cycle 2's winning **`R14A_NW8 (h=4.44)`** into Pathway A, destroy & fix R14's `flattenOpenAtKill` empty-mark lie + `resolvedAtTs` late kill stamp, & compute exact **square-root market-impact capacity frontier** | Prove `UNKNOWN_FLATTEN_LOCK` blocks silent `$0`-loss flattening; quantify exact max monthly `$` profit & peak deployable AUM by ADV bucket (`$500k .. $200M/day`). |
| **Cycle 3 (Now)** | Real-data evaluation of **3 orthogonal preregistered mechanisms** on `223` non-equity `unseen_2025_2026_listings` (`k=48`, zero-vol/5x-wick guarded, BTC separate, dynamic `1/2/4/8h` rate-only funding, lagged `dvol_BTC` + `fred_VIXCLS`) | `M1_NEG_FUND_FLUSH_RECLAIM`, `M2_VOL_COMPRESS_RS_BREAK`, `M3_POST_LISTING_BASE_BREAK` vs `RAW_NEG_FUND`, `SIMPLE_MOM_24H`, `AGE_3_45_ALL`, & same-hour matched random; **inverted SHORT sign check**, **`2×` costs**, **`EX-TOP-10-COINS` portfolio re-sim**, **`15%` kill**, **`H2_25`/`H1_26`/`H2_26`**, **day-clustered `t`-stats**, **`k=48` vs `k=336`**, **ADV liquidity buckets**! |
| **Cycle 4 (After Cycle 3)** | **Destroy any Cycle 3 survivor!** (No mercy: leave-top-10-out, fee-breakeven, funding-stripped pure direction, macro Simpson's paradox, SL sweep check, and capacity cap!) | If **0** survive -> kill cleanly, learn *why*, and design the next genuinely distinct mechanism (or confirm fresh-data dependency). If **>=1** survives -> flag **`DIAGNOSTIC_SURVIVOR_NEEDS_1M_AND_FRESH_TAPE`** (never live promotion!). |

## Hard Safety Rules
- Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r15_capacity_and_real_limit/`.
- Zero edits to production, wallets, `docs/`, prior labs (`R1–R14`), `v4_3`, or Git.
- Zero network calls, collectors, restarts, live/paper activation, or post-`2026-12-29T12:28:00Z` pilot outcome reads.
