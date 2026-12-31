# Strong Long Trigger Lab R13 — Multi-Coin Engine Hardening, Pathway A Calibration & 6Y Real Spot-vs-Perp Flow Diagnostic

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r13_multicoin_and_real_flow/` (strictly additive; `0` edits to R1–R12, production, wallets, `docs/`, `v4_3`, or Git)
- **Status:** `ENGINE_HARDENED_FIXTURE_VERIFIED` · `L10_DIAGNOSTIC_RAW_MISS_NO_STANDALONE_EDGE` · `NO_LIVE_PROMOTION`
- **Cutoff respected:** `2026-12-29T12:28:00Z` exclusive (`08:28 AST`). Zero reads of live tape, daily audits, ML dataset, `data/paper_trades*`, or the 6 saved blocks of the uncleanly ended 24h pilot. Zero network calls.
- **Trial ledger:** R13 adds **`+1`** preregistered diagnostic mechanism probe (`SPOT_ABSORP_POS` on `l10`). Conservative global count moves **`666 -> 667`** (**`535 -> 536` Long**).
- **Protected hashes:** **`10/10` matched, `mismatches = 0`** (`protected_hashes_before.json` -> `protected_hashes_after.json`).
- **Owner target status:** `$1,000 -> $2,000` every 30 days for 18 consecutive months compounding without reset (`$262,144,000`) remains **`UNPROVEN`**.

## 1. Cracks Exposed (Including Our Own R12 Code) & Verified Fixes

| # | Crack & Exact Location | Reproduced Evidence | R13 Fix (`engine_r13_multicoin.mjs`) | Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **Our own R12 `T1_BAYES_V2` wiring bug** (`r12_crack_fixes.mjs:238-256`) | Armed with off-grid `exec.readyTs` (`+1000ms`), missed `1m` lookup (`T1_ABORT_GAP_1M`), failed `trig.arm()` silently, fabricated `bar.receiptWallMs \|\| ts + 1000`, and missed `DISARMED_*`/`INVALIDATED_*`/`EXPIRED_*` | `createUnifiedSymbolEngineR13`: arms strictly on `decisionCloseTsMs`, checks `armRes.armed`, steps exact contiguous `m=1..t1MaxWaitMin`, rejects missing `receiptWallMs`, sets `readyRx = max(pathwayMaxRx, maxArmRx, bar.receiptWallMs)` | **PASS (Test 1):** R12 aborted `T1_ABORT_GAP_1M`; R13 `EXECUTED` (`barsSeen=2`, `fill=+3m`), `noRx -> T1_DISARMED_MISSING_RECEIPT` |
| 2 | **`simulatePortfolioR7` alphabetical tie-break** (`research_r7.mjs:185`) | Explicitly sorted tied `entryTs` by `a.sym < b.sym`, so `ALPHAUSDT` (`score=1.0`, `+$10`) stole slot from `ZETAUSDT` (`score=2.0`, `-$10`) | Deterministic non-alphabetical sort: `(entryTs ASC, signalScore DESC, fnv1a32(sym\|entryTs) ASC)` | **PASS (Test 2):** R7 picked `ALPHAUSDT` (`$1009.80`); R13 picked `ZETAUSDT` (`$989.80`), equal-score hash tie `AUSDT` |
| 3 | **Missing capital-reserving `UNKNOWN_OPEN_LOCK`** (R7/R11/R12) | Dropping a `CENSORED` `$50` position silently freed its slot/notional, allowing hidden `>1.0x` leverage (`$1,050` on `$1,000`) | `simulatePortfolioR13` keeps `CENSORED`/`BLOCKED_UNVERIFIED*` in `unknownLocks` (counts toward `maxConc`, reserves `slotNotionalUsd` against `grossCap`, reserves `unknownReserveLossFrac * slot` [default `1.0`] in conservative MTM kill) | **PASS (Test 2):** `capOn=18` executed (`$950` gross <= `$996.40` fee-dragged equity), `capOff=19` executed (`$1000` gross = 1.0x exact) |
| 4 | **Stale `curMarkTs` jump after empty `open`** (`research_r7.mjs:242-259`, and caught in R13 draft too!) | Draft R13 produced `staleEvalCount = 2,875` across a `30d` gap when `EARLY` closed during `LATE`'s advance loop | Reset `curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15` whenever `!open.length && !unknownLocks.length` after `closeThrough(ev.entryTs)` | **PASS (Test 2):** `staleEvalCount = 0` |
| 5 | **Single-line funding hides ±15s settlement ambiguity + unordered simultaneous exits** | If conservative funding breaches `$850` while optimistic stays `$859.80`, single-line sims miss kill risk | Dual-bound tracking (`finalEqCons`/`finalEqOpt`, `killedCons`/`killedOpt`, `maxEntryGrossUsd`/`maxMarkedGrossUsd`) + exact `exitTs` batch closing + accounting invariant `< 1e-9` | **PASS (Tests 3 & 5):** `eqCons=$849.9` (`killed=true`), `eqOpt=$859.8` (`killed=false`), `gap=$9.9`, `err=0.0e+0`; batch exit `fwd=rev=$869.8` (`killed=false`) |

**Test suite footprint (`test_r13_multicoin_and_cracks.mjs`):** **`5/5` passed** in `1.05s` wall, `66.1 MB` max RSS (`< 128 MB`), `35.7 MB` peak footprint (`< 64 MB`), `0` swaps.

## 2. First-Ever Pathway A Detector Calibration (`winSize=48, guardGap=6, warmup=10, nwLag=4, h=4.5`)

`24` streams × `300` bars each (bounded synthetic null check — **not** delay-matched yet):

| Detector | `IID` `ARL₀` (FAs) | `AR(1) 0.75` `ARL₀` (FAs) | `CRYPTO_HELL` `ARL₀` (FAs) |
| :--- | :---: | :---: | :---: |
| `R9D_MSSD_SR` (frozen R9 `lab_r9.mjs:148`) | `524` (`13`) | `148` (`46`) | `401` (`17`) |
| `R11A_MAD_GARCH_2SCALE_CUSUM_2BAR` (R12/R13) | **`2,272` (`3`)** (`4.3×` fewer) | **`682` (`10`)** (`4.6×` fewer) | **`1,704` (`4`)** (`4.25×` fewer) |

**Caveat:** Raw `h=4.5` comparison only; pair with matched `SLOW/MED/FAST` detection delay before claiming strict Pareto dominance.

## 3. Bounded 6-Year Real Spot-vs-Perp Flow Diagnostic (`l10`, Zero `0.72` Proxy)

- **Script:** `run_l10_real_flow_diagnostic_r13.mjs` · **Output:** `l10_real_flow_diagnostic_r13.json`
- **Data:** `frontier_data/{l10_spot_flow_1h, l10_perp_flow_1h, l10_premium_1h}` (`9` non-BTC majors: `ADA, AVAX, BNB, DOGE, ETH, LINK, LTC, SOL, XRP`; `BTCUSDT` loaded separately as benchmark; `2021-01-01 .. 2026-11-30T23Z`, `< CUTOFF_MS`).
- **Caveat:** `DIAGNOSTIC_ONLY_FLOW_MECHANISM_CHECK_NOT_FULL_EXECUTION` — `1h` bars only, `NO oiBase`, `NO 1m/book1m`, `NO settlement markPrice`. Pure price return net of `40 bps` RT fee (`funding` omitted explicitly).
- **Footprint:** `4.65s` wall, `184.4 MB` max RSS (`141.5 MB` peak footprint, `0` swaps) — exceeded our `128 MB` target briefly during `JSON.parse` + `Map` creation on `51.8k` hourly rows per coin; disclosed honestly.

| Arm (`24h` CD, gap-free `24h` prem) | `24h` `n` | `24h` Net (`exBTC`) | `24h` `t` | `48h` `n` | `48h` Net (`exBTC`) | `48h` `exTop5` | `48h` `t` | `2021–23` | `2024–26` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`SPOT_ABSORP_POS`** (`div>=+0.10`, `qPerp<0`, `r1h ∈ [-1.5,+0.5]%`) | `13,359` | `-0.296%` (`-0.336%`) | `-5.99` | `13,349` | **`-0.189%`** (`-0.242%`) | `-1.158%` | `-2.66` | `+0.072%` | **`-0.435%`** |
| `RAW_PERP_SELL_NEG` (`qPerp<0`, `r1h ∈ [-1.5,+0.5]%`) | `18,458` | `-0.238%` (`-0.300%`) | `-6.21` | `18,443` | `-0.081%` (`-0.193%`) | `-1.095%` | `-1.43` | `+0.154%` | `-0.320%` |
| `OPP_SPOT_WEAK_PERP_BUY` (`div<=-0.10`, `qPerp>0`, `r1h ∈ [-0.5,+1.5]%`) | `11,769` | `-0.376%` (`-0.408%`) | `-9.29` | `11,760` | **`-0.334%`** (`-0.415%`) | `-1.167%` | **`-5.82`** | `-0.153%` | **`-0.477%`** |
| `MATCHED_RANDOM_100SEED` | matched | `-0.240%` (`-0.256%`) | — | matched | `-0.195%` (`-0.251%`) | — | — | — | — |

- **Per-coin `48h` `SPOT_ABSORP_POS`:** only `2/9` positive (`DOGE +0.231%`, `SOL +0.047%`); `7/9` negative (`LINK -0.418%`, `LTC -0.360%`, `ADA -0.297%`, `XRP -0.286%`, `AVAX -0.242%`, `ETH -0.201%`, `BNB -0.153%`). Beats matched random only **`55%`** of draws (`+0.006%` net / `+0.009%` `exBTC` over random — essentially zero!).
- **Verdict:** `SPOT_ABSORP_POS` at `1h` on liquid majors is a **`RAW_MISS` (no standalone Long edge)**; adding `div >= +0.10` actually *hurt* `RAW_PERP_SELL_NEG` by `-0.108%` at `48h`.
- **Interesting lead (NOT proven — `r1h` asymmetry caveat!):** `OPP_SPOT_WEAK_PERP_BUY` trailed random by `-0.164%` (`exBTC`) at `48h` and lost in both eras (`2021–23: -0.153%`, `2024–26: -0.477%`). **Critical caveat:** `OPP` used `r1h ∈ [-0.5%, +1.5%]` (mild green) vs `[-1.5%, +0.5%]` (mild red), so without a `RAW_PERP_BUY_POS` control (`qPerp > 0`, same `r1h` band, no spot divergence), this cannot yet be separated from plain `1h` green-bar mean reversion. Do **not** treat as a proven veto until tested with `RAW_PERP_BUY_POS`!

## 4. Next Highest-Value Steps
1. **Quick `l10` control test (`+0` strategy changes):** add `RAW_PERP_BUY_POS` (`qPerp > 0`, `r1h ∈ [-0.5%, +1.5%]`) + exact `r1h`-symmetric `div` check + `24h` funding rate context (still labeled rate-only) to prove/kill whether `OPP_SPOT_WEAK_PERP_BUY` carries real spot-vs-perp veto value beyond `1h` mean reversion.
2. **Delay-matched Pathway A recall check:** pair Test 4's `ARL₀` (`1,704` vs `401`) with `SLOW/MED/FAST` detection delay at matched `ARL₀` on `winSize=48`.
3. **Only with explicit owner approval:** approve `long_r5_forward_tape_v1` collector (with exchange-native `underlyingType`/`contractType`, settlement-instant `markPrice`, and `1m` `±0.2%/±1%` cumulative depth bands + `receiptWallMs`) so `R13`'s engine can be evaluated on genuinely fresh data (`>=150` episodes, `>=40` verified crypto coins, `6m+`).
