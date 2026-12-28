# ML Execution Engine Roadmap (`token-scanner`)

> [!IMPORTANT]
> **Guiding Rule:** Every ML model stays **shadow-only** until it beats the best simple non-ML execution baseline (`SOR + REPEG 30+30`) out-of-sample with zero lookahead. Execution ML focuses on **venue selection, passive offset (`0 / +2 / +5 bp`), and tail-drift prediction** — NOT overriding `LIMIT` into `MARKET` on `3–7d` holds (already disproven across `39,360` real `1m` `bookDepth` orders).

---

## Verified Starting Point (2026-12-28 — Stage 1 LIVE!)
- **Live 4-Way Shadow Execution Arena:** `Lim30` (`39/44`, `[uniq 30/33 = 90.9%, med +5.04 bp]`, `avg -18.22 bp` from one duplicated `OKX` `BTWUSDT` `+495.66 bp` tail miss) · `REPEG 30+30` (`15/15 = 100%, +6.08 bp`) · **`SOR-Rpg` (`8/8` settled, `7p`, `+12.51 bp` initial seed, `100%` ticker-vs-mid verified `<= 6 bp`)** · **`P5+5bp` (`6/6` settled, `9p`, `+19.57 bp` initial seed, monotonic subset `6 ⊂ 8`!)** — all 4 running on the exact same `V2G` legs in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js).
- **Smart Order Router (`SOR`):** [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js) (`15/18 = 83.3%` persistent over `10s`; `4v 13/18 sw`, `$10k 17.13→6.49 bp`, `$100k 90.36→19.56 bp`, `safe20 8.0×`; `exMEXC $10k 17.13→10.36 bp`, `safe20 3.7×`).
- **Microstructure Logger:** [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) + [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) writing `executions.jsonl`, `repeg_executions.jsonl`, **`sor_repeg_executions.jsonl`**, and **`passive5_executions.jsonl`** (`quoteAgeMs`, `venueMidSpreadPct`, `change24hPct`, `sorExMexcVenue`, `sorSaved10kBps`, `liqGrade`, `touchCount`, `repegWindowsMs: [30m, 30m, 60m]`, `obi1`, `depth1PctUsd`, `rv20Pct`, `fundingRateBps`).
- **Purged Offline Trainer v4 (`exec_ml_v4`):** [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs) upgraded with training-median imputation (zero fake `0 bp` legacy spread leak), **Huber IRLS (`δ=15 bp`)**, L2 Logistic `P(fill)` + 10-bin ECE, Pinball `Q90` tail risk (`0.82–0.96` calibration gate), seeded order-weighted day-block bootstrap (`seed=42`, `P5 > 0`), `vol10PctDays >= 3`, `exMEXC >= 0`, and `--compare-file` paired passive A/B audit.
- **Phase 45–45C Verified `ADAPT v3` Physics (`156,480` real `1m` orders):** Every binary `{P5, SL5}` ML architecture failed `H2→H1` and `LOCO-20c`; adding symmetric **`[30, 30, 60]m` child re-peg windows** + `ADAPT_WIDE_SPREAD_MIN_USD = $5k` beat `ADAPT v2` in **all 3 queue regimes** (`BASE: -2.85 bp, mk 94%`; `HARSH: -1.81 bp`; `EXTREME: -3.05 bp`) and lifted `$10M` `SUPER-X2` `164d` equity **`$14.675M (SR 2.10, 51.5 bp) → $15.123M (SR 2.25, 33.3 bp, +$448k saved vs v2; +$3.01M vs TAKER!)`**.
- **Progress Toward Gate (`7`-Ledger Arena LIVE!):** `exec` `39 unique / 500` (`50` raw, `med +4.89 bp`) · `repeg` `21 (+6.24 bp)` · `sorRpg` `35 (med +7.23, exMAG +8.78)` · `p5` `35 (med +13.49, exMAG +13.72)` · `qSor` `35 (+6.81 bp, med +8.70)` · `qExM` `13 (+4.61 bp)` · **`q10k` `13p` (`$10k` scaled FIFO probe, zero extra API calls!)** · `vol10PctDays 1/3` · `live_tape` `93.29 MB` · **`125/125` tests passing** · `READINESS: OK` · `FC:48/48 (100%)`.
- **Stage 3/4 Shadow Scorer & Anti-Leak Hardening (LIVE-READY):** [execMlShadow.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/execMlShadow.js) tested (strictly rejects unpromoted artifacts). Fixed `spreadBps` future-drift leakage on re-pegged rows (`initLimitPrice` / `initSpreadBps` preserved in [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) & [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js), legacy-row guard in [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs)).
- **Phase 46–48B Round 3 Rebuild (`2026-12-28`):** `ADAPT_v3_120m ([30,30,60]m)` confirmed over `[30,30]m` & `[20,20,20]m` (`BASE 20.29` vs `21.29/21.19/TWAP30_1m 33.03`, `HALF_APOC 26.77` vs `27.46/27.73/33.03`, `APOC 33.81` vs `33.03`). Fixed `phase46b`/`47`'s bogus `2-leg` `C1` bug → real `C1 DROP50 (<=2.5%/c)`: `SUPER-X2` **`$2.13M, DD 24.3%, SR 2.92, P(DD>=30%) 3.1%`**, `SUPER-X3` **`$1.21M, DD 20.3%, SR 3.14, P(DD>=30%) 1.1%`** (incl. real terminal delists `4 / 7`). Killed `CARRY_HUG`, `CARRY_SL60`, & shortened `ADAPT` windows; hardened `train_meta_labeler.mjs` → `meta_labeler_v2` (`promoted: false`). All `10+` live bugs fixed (`124/124` tests, `READINESS: OK`, `git HEAD = b1f9a92`).

---

## Architecture & Stage Progression

```mermaid
flowchart LR
    S0["Stage 0 (Live)\n10-Feature Capture\nLim30 + REPEG"] --> S1["Stage 1 (Next)\n4-Way Shadow Arena\n+ SOR & +5bp Passive"]
    S1 --> S2["Stage 2\nQueue & Volume\nRealism + Slicer"]
    S2 --> S3["Stage 3 (500+ uniq)\nOffset / Venue ML\n& P90 Drift Model"]
    S3 --> S4["Stage 4 (1500+ uniq)\nWalk-Forward Refit\n& Reconcile Hook"]
    S4 --> S5["Stage 5 (30-90D)\nCanary Real Fills\n& Kill-Switches"]
```

---

## Stage 1 — 4-Way Shadow Execution Arena *(DONE & LIVE — 2026-12-28!)*
**Goal:** Measure real live `bps` differences across execution **mechanics** before fitting any model.

| Shadow Ledger | Venue Rule | Window Plan | Offset | Purpose |
|---|---|---|---|---|
| `limitShadow` *(live)* | Pinned (`l.source`) | `30m` single | `0 bp` | Control baseline |
| `limitRepegShadow` *(live)* | Pinned (`l.source`) | `30+30m` (`repegMax: 1`) | `0 bp` | Proven best non-ML pinned rule |
| **`limitSorRepegShadow` *(new)*** | **`SOR` best clean venue** (`4v` + log `exMEXC` alt) | `30+30m` (`repegMax: 1`) | `0 bp` | Isolates pure live `SOR` routing lift |
| **`limitPassive5Shadow` *(new)*** | `SOR` best clean venue | `30+30+60m` (`repegMax: 2`, 3rd `60m`) | **`+5 bp`** | Tests Phase 27B `-0.98 / -1.10 bp` passive gain live |

- **Additional telemetry to log on every order:**
  - `sorBestVenue`, `sorExMexcVenue`, `sorSaved10kBps`, `quoteAgeMs`, `venueMidSpreadPct` (audits `MEXC` staleness vs genuine depth!).
  - `btcRv24hPct`, `change24hPct`, `liqGrade` (`DEEP..ILLIQUID_WARN`).
- **Files touched (isolated, zero wallet PnL impact):** `limitExecutionSim.js`, `shadowWalletPerpCvd.js`, `mlDatasetLogger.js`, `dailyAudit.js`, `tests/`.
- **Exit gate:** All `4` ledgers run cleanly through `>= 7` daily `00:00Z` rotations with `0` stuck pending orders and `0` `NaN` rows.

---

## Stage 2 — Queue-Position & Trade-Through Volume Realism *(DONE & LIVE — 2026-12-28!)*
**Goal:** Fix the single biggest optimistic blind spot of `1m` OHLC / touch-price paper execution.

- **Real public trade-through volume (`Q-SOR` 5th ledger):** [venueTrades.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/venueTrades.js) + `tickLimitShadowOrdersWithTrades` in [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) polls real prints across `Gate` (signed `size × quantoMultiplier`, float-seconds `create_time_ms` fix), `OKX`, `Bitget`, and `MEXC` **only when pending > 0**, burning down `qAhead = 0.04 × band02Usd` with `tradeId` dedup & `tsMs >= placedAtMs` and settling exact **`PARTIAL_MAKER_FALLBACK`** blended cost into `queue_executions.jsonl` (`--table queue`).
- **Deterministic `ADAPT` execution planner:** [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js) wired into [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js) + `/api/paper/reconcile` (`PASS5_TO_TWAP30` if `clip <= 0.05 * band02`, else `SLICED_P5_TWAP` `clamp(ceil(clip/(0.05*b02)), 4, 12) × 5m`, `waitMin=25`, `+5 bp`; `SOR` multi-venue split when `clip > 0.25 * safe20` with `<5%`/`<$250` dust-shard pruning; `MARKETABLE_LIMIT_URGENT` for `C1`; `DEGRADED_TWAP_PINNED` if book missing).
- **Phase 34B `SUPER-X2` `164d` Portfolio Proof (`q=0.04`, `perm=0.35×` walk-only):** `$1M`: `TAKER $1.498M (SR 2.25)` → `REPEG $1.520M (2.33)` → **`ADAPT $1.575M (SR 2.50, 5.9 bp)`**; `$10M`: `TAKER $12.111M (SR 1.21, 172.3 bp)` → `TWAP30 $13.797M (1.85, 91.0 bp)` → **`ADAPT $14.612M (SR 2.13, 54.6 bp, +$2.50M saved!)`**.
- **Exit gate:** `112/112` tests pass · `[Audit PASS] 7 PASS · 0 WARN · 0 FAIL` · `READINESS: OK` · `Q-SOR 3/3` real FIFO fills verified (`OKX TRUMPUSDT $1,414.59`, `Gate AIOTUSDT $297.12`, `MEXC SKYAIUSDT $577.59`) with `12` orders honestly waiting in queue.

---

## Stage 3 — First Real Microstructure ML Run *(`>= 500` Unique Orders)*
**Goal:** Train models to pick **HOW** to execute (venue + passive offset + slice urgency), NOT "limit vs skip."

- **Data requirement (strict):** `>= 500` **deduplicated** (`symbol|side|minute`) settled orders spanning **both calm days AND volatile days** (`>= 10` orders on `|24h move| >= 10%` or `BTC >= 3%`).
- **3 focused ML targets (zero deep learning yet — regularized linear + shallow decision tree):**
  1. **Calibrated Fill Probability `P(fill | venue, offset, features)`:** L2 Logistic + reliability curve (check calibration error / ECE `< 0.05` and Brier `< Brier_const`).
  2. **Tail Drift Risk Model `Q90(adverseDriftBps)`:** Quantile/Huber regression identifying `BTWUSDT`-style runaway risk (`rv20Pct`, `|fundingRateBps|`, `|change24hPct|`, `obi1`) — used for **slice sizing / passive caution**, NOT `CHASE-CAP`.
  3. **Contextual Action Policy (`offset ∈ {0, +2, +5 bp}`, `venue ∈ cleanPool`):** Choose the `(venue, offset)` maximizing `E[savedBps]` minus a tail-risk penalty (`λ * Q90_drift`), trained strictly with chronological `24h`-purged CV + expanding walk-forward.
- **Promotion Gate (ALL must pass):**
  - Strictly beats **`SOR + REPEG 30+30 (0 bp)`** on purged OOS holdout by **`> +0.25 bp/order`**.
  - Stationary-block bootstrap `P5(delta_bps) > 0`.
  - No worse `P95` worst-order cost than `SOR + REPEG 30+30`.
  - Survives `exMEXC` sensitivity check (gains don't come purely from unfillable `MEXC` quotes).

---

## Stage 4 — Shadow Live-Scoring, Drift Monitoring & Reconcile Integration *(`1,500–2,000+` Unique Orders)*
- **Shadow recommendation hook:** Score every new live order in real time and log `mlRecommendedOffset`, `mlPredictedFillPct`, `mlPredictedQ90DriftBps` into `executions.jsonl` alongside what the simple baseline actually got.
- **Drift alarms in `dailyAudit.js`:**
  - Flag `ML_EXEC_DRIFT` if rolling 100-order realized maker% deviates `> 10 pts` from mean predicted `P(fill)` or Brier degrades `> 20%` vs baseline.
  - Hard fallback to **`SOR + REPEG 30+30 (0 bp)`** on any `NaN`, missing L2 book, stale quote (`> 5s`), or `>= 15%` perp dislocation.
- **Monthly expanding refit:** `node scripts/train_exec_ml.mjs --table sor_repeg` writes versioned JSON artifacts + promotes only via manual sign-off.
- **Integration point:** [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js) emits `execPlan: { venue, offsetBps, repegMax, slices, clipUsd, fallback }`.

---

## Stage 5 — Real-Capital Canary Gate *(After `30–90D` Paper Parity)*
- Start with tiny real post-only canary clips (`$100–$500` on `OKX`/`Gate`/`Bitget` — test `MEXC` separately before trusting!).
- Measure **real vs shadow deltas**: post-only reject rate, actual maker fill%, queue-time distribution, real exchange fee tier/rebate, and `fundingClock` settlement accuracy.
- **Hard Kill-Switches:** reject rate `> 20%`, venue dislocation `>= 15%`, API error burst (`> 3` consecutive), or realized slippage `> 1.5×` modeled `P95`.

---

## Explicit Anti-Goals (Do NOT Re-Try)
- **No `CHASE-CAP` (`cancel & cross` after `25–200 bp` drift):** proved monotonically worse across `39,360` real `1m` `bookDepth` orders (Phase 26).
- **No crossing offsets (`passiveOffsetBps < 0`):** permanently clamped `>= 0` in `limitExecutionSim.js`.
- **No binary `P(fill)` skip-limit router on `3–7d` holds:** gave `+0.000 bp` vs `LIM 30m` (Phase 18B).
- **No deep learning / RL / transformers** until regularized Logistic + Ridge + shallow tree clearly clear Stage 3 gates on `500+` real unique orders.
- **No touching frozen wallets (`A–E`, `M`, `S`, `S2`, `K`, `C1/C3`, `T1`, `R1`) or `V1`/`V2G` track records.**

---

## Suggested Next Action
Let all **5 live shadow ledgers** (`Lim30`, `REPEG`, `SOR-Rpg`, `P5+5bp`, `Q-SOR`) accumulate `>= 7` daily `00:00Z` rotations and `>= 500` unique settled orders across calm and volatile regimes (especially auditing the live `SOR-Rpg` vs `Q-SOR` touch-vs-FIFO gap!), then run **Stage 3** (`train_exec_ml.mjs --table sor_repeg` and `--table queue`, purged `24h`, strict beat-baseline promotion gate).
