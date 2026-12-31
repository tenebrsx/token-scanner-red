# Short Lab R5 — Feasibility Audit & Pre-Registration (QUEUED, NOT EXECUTED)

- **Status:** **Lightweight prep COMPLETE; heavy replay QUEUED** (Strong Long R3 `PID 45019` was actively running at `17:13 AST`). Zero edits outside `short_lab_r5/`, zero network calls, zero post-`08:28 AST Dec 29` pilot outcomes.
- **Data Label:** `DIAGNOSTIC_LOWER_RESOLUTION_MINED_NOT_FRESH_NOT_LIVE_CANDIDATE`.
- **Multiplicity:** `345` prior + `6` R5 arms = **`351` cumulative trials** (`z_adj = 3.80`).

## Audit Findings Summary
| Dataset | Files / Non-Empty | Coverage & Gaps | Exact Schema & Gotchas | Verdict |
|---|---:|---|---|---|
| `l10_premium_1h` | `10 / 10` | `2021-01..2026-11-30` (`4–5` gaps/sym, `10/10` funding) | `[ts, o, h, l, c]` premium; paired `1h` perp flow `l10_perp_flow_1h` (no `1m` pre-`2025-07`) | **TESTABLE (`DIAGNOSTIC_1H`)** |
| `t85_prem_1d` | `85 / 85` | `2021-01..2026-11-30` (`233` day gaps, `84/85` funding, `73/85` spot) | `[ts_utc00, premClose]`; paired `1d` perp `t85_perp_1d` | **TESTABLE (`DIAGNOSTIC_1D`)** |
| `multivenue_1d` | `284 / 282` (`69` common w/ `all697_perp_1d`) | `2026-03..2026-12-28` (`all697` stops **`2026-11-30`**!) | **NOT basis/funding!** Taker flow only. **`okx` is REVERSE-CHRONOLOGICAL & `UTC+8` (`16:00Z`, last row `08:00Z`)!** Raw contract units NOT comparable; dimensionless `[-1,+1]` imbalance only. No OKX/Gate execution OHLC cached. | **PARTIAL (`CROSS_VENUE_FLOW_ON_BINANCE_1D`)**; basis/funding/same-venue **BLOCKED** |
| Liquidation cascades | **`0`** | None | `estimateLiquidationMagnets()` is a synthetic `±4.5%` price band, NOT forced orders | **`BLOCKED_NO_LIQUIDATION_DATA`** |

## Prior Overlap (Zero Duplication)
- `frontier_f1b`, `frontier_f4b`, `phase202` tested **cross-sectional raw basis ranks** (`t85` `14d` basis price-only collapsed to `SR 0.14`, mostly funding carry). R5 tests **self-normalized vs coin's own lagged `30d` distribution (`z >= +2.0`) + confirmed collapse/reversal**, separating funding carry from directional price P&L!
- `test_multivenue_zerolag_pcvd` tested unidirectional `PCVD_RANK_DAILY` L/S across venues. R5 tests **cross-venue taker-flow divergence short** (`OKX+Gate` selling vs `Binance` buying, OR perp buying vs spot selling) with strict causal `nextUtc00 >= openTs + 24h` OKX mapping!

## Locked Queued Arms (Run ONLY After Strong Long R3 Exits!)
1. `H1A_L10_PREM_COLLAPSE_1H` + matched `C1A_L10_MATCHED_RAND` (`48h` hold, `SL 15%`, `1h` bars)
2. `H1B_T85_PREM_COLLAPSE_1D` + matched `C1B_T85_MATCHED_RAND` (`5d` hold, `SL 15%`, next-day open)
3. `H2_MV_FLOW_DIV_1D` + matched `C2_MV_MATCHED_RAND` (`2026-04-01..2026-11-29`, `5d` hold, `SL 15%`, Binance `1d` next-day open)
4. `H3_LIQUIDATION_CASCADES` — **`BLOCKED_NO_LIQUIDATION_DATA`**

## Queued Command (DO NOT RUN While PID 45019 Runs)
```bash
nice -n 15 node --max-old-space-size=512 research/vanilla_timing_lab/short_lab_r5/sl5_run_queued.mjs --headroom-verified
```
