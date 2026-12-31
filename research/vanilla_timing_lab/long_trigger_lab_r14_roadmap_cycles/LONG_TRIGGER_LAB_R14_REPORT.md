# Strong Long Trigger Lab R14 — Roadmap & 3 Executed Destroy/Autopsy/Fix/Torture Cycles

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r14_roadmap_cycles/` (strictly additive; `0` edits to R1–R13, production, wallets, `docs/`, `v4_3`, or Git)
- **Roadmap:** `ROADMAP_R14_TO_PROMOTION.md`
- **Status:** `3_OF_3_R14_CYCLES_EXECUTED` · `NO_MARKET_EDGE_CLAIMED` · `NO_LIVE_PROMOTION`
- **Cutoff respected:** `2026-12-29T12:28:00Z` exclusive (`08:28 AST`). Zero reads of live tape, daily audits, ML dataset, `data/paper_trades*`, or the 6 saved blocks of the uncleanly ended 24h pilot. Zero network calls.
- **Trial ledger:** Cycle 1 adds `+1` distinct real-data probe (`COIL_6H_SPOT_LED_ACCUM`, plus matched controls). Conservative global count moves **`667 -> 668`** (**`536 -> 537` Long**). Cycle 2 logs `+2` synthetic detector lag configs (`R14A_NW8`, `R14B_NW12`) separately from market trials.
- **Protected hashes:** **`11/11` matched, `mismatches = 0`** (`protected_hashes_before.json` -> `protected_hashes_after.json`).
- **Owner target status:** `$1,000 -> $2,000` every 30 days for 18 consecutive months compounding without reset (`$262,144,000`) remains **`UNPROVEN`**.

---

## Cycle 1 — 6Y Real Spot-vs-Perp Autopsy & `6h` Persistent Coil (`cycle1_l10_controls_and_coil.mjs`)

- **Data:** `frontier_data/{l10_spot_flow_1h, l10_perp_flow_1h, l10_premium_1h}`, `9` non-BTC majors (`BTCUSDT` benchmark loaded separately), `2021-01-01 .. 2026-11-30T23Z`. `40 bps` RT fee, `funding` omitted explicitly (`NO oiBase / 1m / book1m / settlement markPrice`).
- **Footprint:** typed `Float64Array`s cut peak footprint `141.5 -> 115.6 MB` (`3.97s`, `185.5 MB` max RSS transiently during `JSON.parse`, `0` swaps — noted honestly).

| Arm (`48h`, `24h` CD, gap-free `24h` prem) | `n` (`days`) | Net (`gross`) | `exBTC` | `naiveT` | **`dayT`** | **`dayExT`** | `2021–23` | `2024–26` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`OPP_SPOT_WEAK_PERP_BUY`** (`qPerp>0`, `r1h ∈ [-0.5,+1.5]%`, `div<=-0.10`) | `11,760` (`2,125`) | **`-0.334%`** (`+0.066%`) | **`-0.415%`** | `-5.82` | **`-2.24`** | **`-4.14`** | `-0.153%` | `-0.477%` |
| `RAW_PERP_BUY_POS` (matched `r1h`, NO spot filter) | `17,593` (`2,148`) | `-0.154%` (`+0.246%`) | `-0.265%` | `-2.64` | `-1.15` | `-3.11` | `+0.055%` | `-0.359%` |
| `SYM_FLAT_DIV_NEG` (`r1h ∈ [-0.5,+0.5]%`, `div<=-0.10`) | `12,482` (`2,122`) | `-0.339%` (`+0.061%`) | `-0.413%` | `-6.16` | `-1.51` | `-3.20` | `-0.150%` | `-0.487%` |
| `SYM_FLAT_DIV_POS` (`r1h ∈ [-0.5,+0.5]%`, `div>=+0.10`) | `13,559` (`2,142`) | `-0.170%` (`+0.230%`) | `-0.251%` | `-2.14` | `-1.32` | `-2.63` | `+0.115%` | `-0.433%` |
| **`COIL_6H_SPOT_LED_ACCUM`** (new `6h` coil) | `3,817` (`1,682`) | **`-0.190%`** (`+0.210%`) | `-0.229%` | `-1.04` | **`+0.07`** | **`+0.06`** | **`+0.387%`** | **`-0.528%`** |
| `COIL_6H_PERP_ONLY_SELL` | `17,251` (`2,148`) | `-0.123%` (`+0.277%`) | `-0.242%` | `-1.94` | `-0.51` | `-2.87` | `+0.142%` | `-0.389%` |
| `COIL_6H_PLAIN` | `18,343` (`2,148`) | `-0.095%` (`+0.305%`) | `-0.231%` | `-1.56` | `-0.77` | `-2.98` | `+0.165%` | `-0.356%` |

### Autopsy Verdict
1. **R13's `OPP_SPOT_WEAK_PERP_BUY` was NOT just green-bar mean reversion** — adding `div <= -0.10` hurt `RAW_PERP_BUY_POS` by **`-0.180%` net / `-0.150%` `exBTC`** (`-0.208%` in `21–23`, `-0.118%` in `24–26`), and the symmetric flat-bar `div` spread (`POS - NEG`) was `+0.169%` at `48h` (vs only `+0.017%` at `24h`!).
2. **HOWEVER, two brutal qualifiers killed any mirage:**
   - Clustering by UTC day slashed naive `t = -5.82 -> dayT = -2.24` (`SYM_FLAT_DIV_NEG`: `-6.16 -> -1.51`).
   - The symmetric `48h` flat-bar spread decayed **`4.9×`** from **`+0.265%` (`2021–23`)** down to **`+0.054%` (`2024–26`)** (~1/7th of `40 bps` fee!). Classify **`WATCH_VETO_DECAYING`**, NOT standalone edge or miracle filter.
3. **`COIL_6H_SPOT_LED_ACCUM` suffered a severe era reversal (`+0.387% -> -0.528%`, `dayT = +0.07`):** institutional/delta-neutral cash-and-carry hedging in `2024–26` breaks the 2021–23 intuition that spot-buy + perp-sell in a coil = bullish accumulation on liquid majors. **Abandoned for majors (`RAW_MISS_REGIME_FLIP_2024_2026`).**

---

## Cycle 2 — Matched-`ARL₀` Pathway A Detector Showdown (`cycle2_pathway_a_showdown.mjs`)

Calibrated on `AR1_075` targeting `ARL₀ ≈ 1,000` (seed `5000`), evaluated on held-out seeds (`9000` nulls `28×360` bars; `30000` signals `50` streams), `winSize=48, guardGap=6, warmup=10`. Footprint: `17.0s`, **`73.9 MB` max RSS**, `45.7 MB` peak footprint, `0` swaps.

| Detector | `h` | `IID` | `AR75` | **`AR85`** | `t(3)` | `HELL` | `FAST` | `MED` | **`SLOW`** | **`DEC8`** | `1BAR` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `R9D_MSSD_SR_NW4` (frozen R9) | `8.39` | `9,632` | `1,605` | `876` | `9,632` | `9,632` | `100%/16.48` | `100%/26.72` | `10%/23.2` | `10%` | `0%` |
| `R11A_NW4` (R12/R13) | `5.47` | `4,816` | `1,070` | **`567`** | `9,632` | `4,816` | **`100%/12.28`** | **`100%/20.50`** | `64%/34.53` | `32%` | `0%` |
| **`R14A_NW8` (Winner)** | **`4.44`** | `2,408` | **`1,070`** | **`1,070`** | **`9,632`** | **`4,816`** | `100%/13.40` | `98%/21.80` | **`68%/33.38`** | **`44%`** | **`0%`** |
| `R14B_NW12` (over-lagged) | `4.09` | `2,408` | `1,376` | `1,376` | `9,632` | `4,816` | `100%/19.16` | `92%/27.89` | `56%/36.82` | `36%` | `0%` |

- `nwLag = 4` truncated `AR(1) 0.85` autocorrelation (`AR85 ARL₀ = 567`).
- `nwLag = 12` over-smoothed `winSize=48`, hurting every signal.
- **`R14A_NW8` (`h = 4.44`)** hit the exact Pareto sweet spot: **`1.89×` higher `AR85 ARL₀` (`567 -> 1,070`)**, **`+12 pp` on `DEC8` (`32% -> 44%`)**, **`+4 pp` & faster on `SLOW` (`68%/33.38`)**, and **`6.8×` `SLOW` / `4.4×` `DEC8` recall over frozen `R9D_MSSD_SR`!** *(Note: `engine_r14_multicoin.mjs` still calls `createPathwayATrappedShortV3R12` [`nwLag=4, h=4.5`] for Cycle 3 regression isolation; wiring `R14A_NW8` directly into Pathway A belongs in R15 alongside Phase 4.)*

---

## Cycle 3 — Destroy Own R13 Engine, Rebuild `engine_r14_multicoin.mjs`, & 40-Coin Torture (`test_r14_torture.mjs`)

Footprint: **`5/5` passed** in **`0.36s`**, **`95.3 MB` max RSS**, `63.0 MB` peak footprint, `0` swaps.

| Test | R13 Crack Reproduced | R14 Fix Verified |
| :--- | :--- | :--- |
| **Test 1 (`scaleSlotToEquity`)** | Left `t1=$100` & `t2=$50` completely unscaled! | `rescaleTrade()` scales qty, notional, gross, fees, funding, and every mark cash field: `t1=$50`, `t2=$62.49` (`5%` of `$1,249.80`), `eq=$1,262.05`, `err=2.3e-13` |
| **Test 2 (`clsConsEq` & expiry P&L)** | Ignored `unknownLossRes` in `clsConsEq` AND dropped `-$40` reconciled external loss (`eq=$1,014.60`!) | Deducts `unknownLossRes` from `clsConsEq` (`nextSlot=$47.50`), logs `resolvedRealizedNetUsd` (`ext=1`), `eq=$974.01`, `err=1.1e-13` |
| **Test 3 (Explicit `killPolicy`)** | Ambiguous halt vs flatten behavior | `HALT=$698` (`flat=0`) vs `FLATTEN_IMMEDIATE_AT_KILL_MARK=$838.16` (`flat=1`), `err=0.0e+0` |
| **Test 4 (`+115s` OI lag under `T1_BAYES_V2`)** | Untested race | `EXECUTED`, `fillTs = +3m > maxRx` strictly |
| **Test 5 (`40c` `60d` storm + `1->4->8h` funding + `50` shuffles)** | Untested at scale | `nExec=208`, `locked=7`, `extRec=6`, `flat=7`, `eqCons=$880.77`, `eqOpt=$936.62`, `killed=true`, `dd=15.14%`, `maxGross=$575.64`, `stale=0`, `err=1.1e-13` — **bit-exact across all `50/50` random permutations!** |

---

## Remaining Roadmap (Next Steps)
1. **R15 (Phase 4 — Offline Cross-Venue + Macro Hygiene):** wire `R14A_NW8 (h=4.44)` into a fresh Pathway A R15 wrapper (closing the R14 note above), inspect `metrics_5y_weekly` column schema in its builder script, and run **one** preregistered slow-regime diagnostic combining `multivenue_1d` (`normalizeMultivenueSeries`), lagged `fred_VIXCLS` (`pubLagMs >= 2d`), and `unseen_2025_2026_listings` (`223` coins) with day-clustered `t`-stats and `exTop10`.
2. **Phase 5 (Owner Gate Only):** approve `long_r5_forward_tape_v1` (exchange-native `underlyingType`/`contractType`, settlement `markPrice` + interval, `1m` cumulative `±0.2%/±1%` depth bands with `receiptWallMs`, same-venue quote size) to test on genuinely fresh episodes (`>=150`, `>=40` coins, `>=6m`).
