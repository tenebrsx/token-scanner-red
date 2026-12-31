# Long Trigger Lab R24 — Native Live `Control A` (`stateMachine.js`) Exact `1m` Replay & Autopsy

**Date:** 2026-12-29 (pre-`2026-12-29T12:28:00Z` cutoff; zero live/pilot outcome reads)
**Isolation:** Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/` (`5.3 MB`, `7/7` protected hashes unchanged, `mismatches = 0`).
**Engine Parity:** Imports the **actual, unmodified `evaluateToken()`** from `src/engine/stateMachine.js` (read-only) — zero proxy state machine!
**Total Compute:** **`114,409,157` exact `1m` perp bars** (+ **`5,670,303` real `spot1m` bars**), **`12,066,649` real `evaluateToken()` calls**, `0` swaps on 8GB Mac.
**Trial Ledger:** `706 / 575` (post-R23) → **`714` global / `583` Long** (`+3` Cycle 1: `A1, A2, A3`; `+2` Cycle 3 parity: `L1/L2, L3/L4`; `+3` Cycle 4: `INV_SHORT_FADE_12H`, `CAP_FLIP_BASIS_M25BP`, `HYBRID_V2_COMBO`).

---

## Executive Verdict (Plain Language)

1. **We finally solved why live `Control A` does `~50 trades / 2 days` and looks "surprisingly accurate" (`58–66% WR`) on paper:**
   - **Frequency mystery solved:** In `src/exchanges/binance.js:126-152`, live `Control A` feeds `0.7 * realTakerCVD + 0.3 * candleCVD` using **real `spot1m`** data when available. Turning that exact blend ON across `329` coins (`2026-11-26..12-26`, `L1_LIVE_PARITY_8H`) caused `STRONG_LONG` to explode **`100×` (`5 → 502` fills)** and total fills to hit **`813` (`54.2 / 2d`)** — matching the owner's observed `~50/2d` almost exactly.
   - **Accuracy mirage solved (`BE`-stop slip trap):** On `paperLogger.js` fees (`P12`: `0.12%` RT, `0%` stop slip), `A0_NATIVE_CTRL_A` (`3,990` fills, `17.58/2d`) displays **`57.77% WR`** (`STRONG_LONG: 66.34%`, `FLIP_SHORT: 60.65%`) because **`24.86%` (`992`) of exits are `BE` stops that score `99.9% WR` (`+1.827%`)** when stop slippage is zero. Under realistic **`R40+SL2` (`0.40%` RT + `2.0%` stop overshoot)**, `BE` collapses to **`52.52% WR (+0.547%)`**, `SL` (`35.06%`) widens `-6.219% → -8.565%`, and **`A0_NATIVE_CTRL_A` dies in every dataset** (`15m`: `-1.398%, t=-10.28, $848.62 K`; blind `30d L1`: `-1.153%, t=-4.16, $847.76 K`).
   - **Score calibration is inverted:** `65–74` (`n=2,871`, `R40=-1.453%`), `75–84` (`n=1,099`, `R40=-1.158%`), **`85–94` (`n=20`, `R40=-6.659%`, `40.0% WR`)**, `95+` (`n=0`).
   - **Proxy fallback destroys quality:** On blind `30d` (`L2_LIVE_PARITY_12H`), coins with **real `spot1m` (`n=438`)** beat coins on the **`0.72 * perpCvd` fallback (`n=129`)** by **`+2.65% / trade`** (`+0.034%` vs `-2.615%`).

2. **State-by-state forensic verdict across all 3 independent datasets (`15m` proxy, `hires_s3` `May15–Nov25` `index1m`, blind `30d` real `spot1m`):**
   - **`STRONG_LONG` (`KILLED` as-is):** `15m` `12h` headline `+2.025%` (`n=191`) was **lottery skew** (`BLESSUSDT +320.1%`, `AKEUSDT +150.9%` = `113%` of total profit; `med=-0.547%`, `exTop3=-0.434%`, `dayT=+0.94`). Blind `30d` real `spot1m`: **`L2 -0.583% (n=312)`, `L4 -0.453% (n=440)`**. `hires_s3` pre-Nov26: **`-0.592% (n=95)`**. Only `3/191` (`1.6%`) overlapped with `C6_12H_FNG_LT40`.
   - **`STRONG_SHORT` (`KILLED`):** Negative in **all 3** datasets (`15m: -1.380%, n=650`; `hires_s3: -0.115%, n=55`; `30d L2: -2.318%, n=55`; `30d L4: -1.295%, n=110`).
   - **`FLIP_SHORT` (`WATCH` ONLY on real-spot taker blend; `KILLED` on proxy):** Proxy `15m` (`-1.421%, n=1,760`), `hires_s3` (`-1.370%, n=90`), and `30d noSpot` (`-2.852%, n=99`) all fail badly. **Unexpected clue:** `L2_LIVE_PARITY_12H` `FLIP_SHORT` with **real `spot1m` + `0.7*taker + 0.3*candle`** (`n=53`) returned **`+1.593%` (`p12=+2.131%, d40=+1.683%, exT1=+0.590%`)** across multiple days (`12-11: 6, 12-04: 3, 12-07: 3, 12-01: 3, 12-24: 3`). Small sample — needs multi-month real `spot1m` tape (do not trust `L4` pure candle which returned `-1.119%..-3.126%`).
   - **Honest `INV_SHORT_TO_LONG_12H` (`KILLED`):** Re-simulating going `LONG` on `A1` Short entries (`12h`, `15%` SL, real funding, `R40+SL2`) **lost on both sides** (`15m n=2,410: -0.289%, t=-1.76, exT10=-0.806%, $918.66 K`; `30d L2 n=207: -0.587%, realSpot=-0.673%, noSpot=-0.528%`). Raw Control A Shorts are chop/friction losses, not an inverted oracle.
   - **`CAPITULATION_FLIP` + `perpSpotBasisPct <= -0.25%` (`WATCH — strongest native state!`):** Positive net in **all 3** independent datasets on `12h` wide (`15%` SL):
     - `15m` proxy (`n=662`): `P12=+0.571%`, `R40=+0.027%` (`d=-0.115%, f=+0.142%`; `H1_26=+0.740%, Q3_26=+0.608%, H2_25=-1.032%`).
     - `hires_s3` pre-Nov26 `index1m` diagnostic (`n=47`, `b<=-0.25%`): `R40=+0.598%` (**funding-driven**: `d=-1.682%, f=+2.280%`!).
     - Blind `30d` real `spot1m` **`L2`** (`b<=-0.25%, n=34`): **`R40=+5.281%` (`WR=58.8%, med=+1.677%`)**; even excl. `2026-12-05` & `INIT 12-19 (-23.7% basis)`: `n=16, R40=+6.963% (d=+6.328%, f=+0.636%, WR=41.2%, med=-2.218%)`. `L4` (`n=58`): **`R40=+2.843%` (`WR=63.8%, med=+2.239%`)**. Meanwhile `basis > -0.25%` lost (`L2: -0.770%`, `L4: -2.003%`).

3. **Reality check on `V4` / `V5` upgraded hybrid vs unmodified live `Control A`:**
   - Across identical `2025-07-01..2026-09-27` (`178c`, `93.52M` `1m` bars, `$1,000`, `$30/slot`, max 18 open, `15%` kill, **exit-time `pfSim`**): `V0_CTRL_A_LIVE_8H` lost `-1.398%/tr` (`$848.62 K`), whereas `V5_R21_C6_LIQ25K_PLUS_R20C_FV` earned `+3.547%/tr` (`$1,655.87`, `12/15` green, `d10=$1,116.19`).
   - **Critical honesty disclosure:** `V5` is the **in-sample `15m` slice** of R21 (`21m` `DSR(N=701) = 0.391 < 0.95`). On **blind `Q4 2026` (R22/R23)**, `C6_12H_FNG_LT40_LIQ25K` was **`+0.133%`** (raw `-0.063%`) and `R20C_12H_FV` was **`-2.274%`** (`DYN_M20BP: -1.97%`). **Zero live promotion.**

---

## Cycle 1 — `15m` Vault Exact Native `stateMachine.js` (`178c`, `93.52M` `1m` Bars, `2025-07-01..2026-09-27`)

- `8,774,439` real `evaluateToken()` calls (`10,859,795` hot mins, `426.06s`, `304 MB` max RSS).

| Arm | Fills (`/2d`) | `P12` (`WR / PF / avg / $Eq`) | `M20+SL0.5` (`WR / avg / $Eq`) | `R40+SL2` (`WR / PF / avg / dayT / $Eq`) |
|---|---:|---|---|---|
| `A0_NATIVE_CTRL_A` (live `8h`) | `3,990` (`17.58`) | `57.77% / 0.94 / -0.146% / $877.30 (K)` | `57.02% / -0.469% / $865.07 (K)` | `45.59% / 0.57 / -1.398% / -10.28 / $848.62 (K)` |
| `A1_NATIVE_WIDE_12H` (`15%` SL) | `3,263` (`14.37`) | `47.62% / 0.93 / -0.273% / $894.17 (K)` | `47.10% / -0.444% / $870.10 (K)` | `45.79% / 0.79 / -0.918% / -3.16 / $876.56 (K)` |
| `A2_NATIVE_TAKER_CVD` (`8h`) | `459` (`2.02`) | `59.04% / 0.93 / -0.114% / $983.91` | `56.64% / -0.434% / $939.86` | `37.91% / 0.46 / -1.355% / -5.13 / $848.45 (K)` |
| `A3_NATIVE_SQZ_SHIELD` (`8h`) | `3,628` (`15.98`) | `57.06% / 0.95 / -0.118% / $866.96 (K)` | `56.34% / -0.442% / $860.52 (K)` | `45.37% / 0.58 / -1.372% / -9.75 / $850.59 (K)` |

### Cycle 2 — `A0` Exit & Score Autopsy (`n=3,990`)

| Exit Reason | `n` (`%`) | `P12` `WR / avg` | `R40+SL2` `WR / avg` |
|---|---:|---|---|
| `TP2` | `823` (`20.63%`) | `100.0% / +5.763%` | `100.0% / +5.487%` |
| **`BE`** | **`992` (`24.86%`)** | **`99.9% / +1.827%`** | **`52.52% / +0.547%`** |
| `SL` | `1,399` (`35.06%`) | `0.0% / -6.219%` | `0.0% / -8.565%` |
| `TIME` | `776` (`19.45%`) | `63.27% / +2.014%` | `61.21% / +1.736%` |

- `convictionScore`: `65–74` (`n=2,871`): `WR12=56.57%, R40=-1.453%` | `75–84` (`n=1,099`): `WR12=61.24%, R40=-1.158%` | `85–94` (`n=20`): `WR12=40.0%, R40=-6.659%` | `95+`: `0`.
- `A1_STRONG_LONG` (`n=191`, `112c`): `R40=+2.025%` (`d=+1.864%, f=+0.161%`), `med=-0.547%`, `trm5=-0.579%`, `dayT=+0.94`, `exT1=+0.351%`, `exT3=-0.434%`, `exT5=-0.729%`, `exT10=-1.278%`. Top winners: `BLESSUSDT +320.06%` (verified real Binance bars: `0.04335 → 0.17759`), `AKEUSDT +150.95%`. Overlap w/ `C6_12H_FNG_LT40` (`±6h`): `3 / 191`.

---

## Cycle 3 — Blind `30d` Real-`spot1m` Live Parity (`329c`, `196` w/ Spot, `2026-11-26..12-26`)

- `14,262,148` perp1m + `5,670,303` real spot1m bars, `2,678,828` `evaluateToken()` calls, **`22,662` exact `markByTime` settlements (`0` fallbacks)**, `113.64s`, max RSS `163 MB`.

| Arm | Fills | `P12` (`WR / avg / $Eq`) | `R40+SL2` (`WR / avg / t / $Eq`) | `REAL_SPOT` `R40` | `NO_SPOT` `R40` |
|---|---:|---|---|---|---|
| `L0_PROXY_8H` (`0.72` fallback) | `520` | `58.46% / +0.045% / $1,007.02` | `47.88% / -1.253% / -2.74 / $857.36 (K)` | — | — |
| `L0_PROXY_WIDE_12H` | `414` | `44.69% / -1.090% / $874.74` | `43.24% / -1.865% / -2.49 / $877.62 (K)` | — | — |
| **`L1_LIVE_PARITY_8H`** (`0.7*taker+0.3*cndl`) | **`813`** (`54.2/2d`) | **`63.10% / +0.040% / $1,007.87`** | **`46.74% / -1.153% / -4.16 / $847.76 (K)`** | `-1.064% (669)` | `-1.569% (144)` |
| `L2_LIVE_PARITY_12H` | `567` | `44.62% / -0.080% / $962.92` | `42.15% / -0.569% / -0.84 / $885.64` | `+0.034% (438)` | `-2.615% (129)` |
| `L3_REAL_SPOT_CNDL_8H` (pure candle) | `1,381` | `62.06% / +0.139% / $1,048.67` | `47.14% / -1.039% / -2.42 / $854.38 (K)` | `-0.914% (1,047)` | `-1.432% (334)` |
| `L4_REAL_SPOT_CNDL_12H` | `898` | `44.32% / -0.432% / $871.43` | `42.54% / -0.979% / -1.95 / $854.96 (K)` | `-0.356% (636)` | `-2.492% (262)` |

### `L2_LIVE_PARITY_12H` (`REAL_SPOT` Only) by State × Real `perpSpotBasisPct`

| State | `basis <= -0.25%` (`n / R40 / WR / med`) | `-0.25 < b < 0.15` (`n / R40`) | `b >= +0.15%` (`n / R40`) |
|---|---|---|---|
| `STRONG_LONG` | `86 / -1.617% / 29.1% / -2.780%` | `222 / -0.339%` | `2 / +19.794%` |
| **`CAPITULATION_FLIP`** | **`34 / +5.281% / 58.8% / +1.677%`** | `10 / -0.770%` | `0 / —` |
| `STRONG_SHORT` | `2 / -8.808%` | `8 / -1.192%` | `21 / -1.886%` |
| `FLIP_SHORT` | `20 / +0.642% / 50.0% / +2.105%` | `29 / +2.065%` | `4 / +2.931%` |

*(Top `L2` `CAP_FLIP` contributors: `INITUSDT +$80.09`, `EDENUSDT +$58.72`, `CKBUSDT +$36.69`.)*

---

## Cycle 4 — Honest `INV_SHORT`, `hires_s3` Pre-Nov26 OOS & Matched `15m` Portfolio Table

### Honest `INV_SHORT_TO_LONG_12H` (simulated as `LONG`, `12h`, `15%` SL, real funding, `R40+SL2`)

- `15m` vault (`n=2,410`): `P12=+0.218% ($1,118.87)` vs **`R40=-0.289%` (`d=-0.352%, f=+0.063%`, `t=-1.76`, `exT10=-0.806%`, `$918.66 K`)**. `H2_25: -0.551%`, `H1_26: -0.115%`, `Q3_26: -0.175%`. `ORIG_STRONG_SHORT→LONG`: `-0.767%`; `ORIG_FLIP_SHORT→LONG`: `-0.112%`.
- Blind `30d L2` (`n=207`): **`R40=-0.587%`** (`REAL_SPOT→LONG: -0.673%`, `NO_SPOT→LONG: -0.528%`, `ORIG_STRONG_SHORT→LONG: -1.130%`, `ORIG_FLIP_SHORT→LONG: -0.390%`).

### `hires_s3` Pre-Nov26 OOS (`25c`, `6,626,428` `1m` bars, `613,382` calls, `metrics5m`, `index1m` diagnostic — NOT tradable spot!)

- `CAP_FLIP` (`n=91`): `R40=+0.169% (d=-1.013%, f=+1.182%, $1,004.61, 5/7 mo)` | `b<=-0.25%` (`n=47`): **`R40=+0.598% (d=-1.682%, f=+2.280%)`**.
- `STRONG_LONG` (`n=95`): `R40=-0.592% (t=-1.47, exT10=-3.784%)`.
- `STRONG_SHORT` (`n=55`): `R40=-0.115%`. `FLIP_SHORT` (`n=90`): `R40=-1.370%`.

### Matched `15m` (`2025-07-01..2026-09-27`) Portfolio Comparison (`$1,000`, `$30/slot`, max 18, `15%` kill — exit-time `pfSim`*)

| Variant | Fills (`/2d`) | `P12` (`WR / avg / $Eq`) | `R40+SL2` (`WR / PF / avg / dayT / exT10 / $Eq / d10`) |
|---|---:|---|---|
| `V0_CTRL_A_LIVE_8H` | `3,990` (`17.58`) | `57.77% / -0.146% / $877.30 (K)` | `45.59% / 0.57 / -1.398% / -10.28 / -1.481% / $848.62 (K, 0/3) / $847.50` |
| `V1_CTRL_A_LONG_ONLY_12H` | `853` (`3.76`) | `48.77% / +0.994% / $1,213.96` | `47.13% / 1.12 / +0.474% / +1.54 / -0.732% / $1,083.54 (7/15) / $867.87` |
| `V2_LONG_PLUS_INV_SHORT_12H` | `3,263` (`14.37`) | `47.01% / +0.421% / $1,327.06` | `45.48% / 0.98 / -0.090% / -0.35 / -0.524% / $905.62 (K, 1/4) / $872.47` |
| `V4_HYBRID_C6_R20C_CAPFLIP` | `1,559` (`6.87`) | `57.54% / +2.444% / $1,635.83` | `56.06% / 1.49 / +2.052% / +1.81 / +0.970% / $1,488.41 (10/15) / $980.24` |
| `V5_R21_C6_LIQ25K_PLUS_R20C_FV`† | `897` (`3.95`) | `63.99% / +3.827% / $1,719.54` | `62.54% / 1.86 / +3.547% / +2.24 / +2.001% / $1,655.87 (12/15) / $1,116.19` |

\* `pfSim` uses closed-trade exit equity (disclosed vs exact `1m` synchronized MTM kill verified in R21/R22/R23).
† `V5` is the **in-sample `15m` slice** of R21 (`R21` `P12`/`M20` columns add exact fee delta `0.28%`/`0.20%` since `noSL` has `0` stop slip); R21 `21m` `DSR(N=701)=0.391`, blind `Q4 2026` was `+0.133%` (`C6_LIQ25K`) and `-2.274%` (`R20C`, `-1.97%` w/ `DYN_M20BP`).

---

## Artifacts & Protected Integrity

- Scripts: [01_r24_native_control_a_15m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/01_r24_native_control_a_15m.mjs), [02_r24_cycle2_autopsy_and_long_ctrl_a.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/02_r24_cycle2_autopsy_and_long_ctrl_a.mjs), [03_r24_329c_real_spot_and_upgraded_ctrl_a.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/03_r24_329c_real_spot_and_upgraded_ctrl_a.mjs), [04_r24_cycle4_inv_short_and_hires_basis.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/04_r24_cycle4_inv_short_and_hires_basis.mjs)
- Outputs: `r24_cycle1_native_ctrl_a_15m.json` (+ `_trades.jsonl`), `r24_cycle2_autopsy.json`, `r24_cycle3_329c_live_parity.json` (+ `_trades.jsonl`), `r24_cycle4_inv_short_and_hires_basis.json`, `protected_hashes_before.json`, `protected_hashes_after.json` (**`7/7` matched, `mismatches = 0`**).

## Next Recommended Prospective Steps (Read-Only / Owner Decision Required)

1. **Test `CAPITULATION_FLIP` + `hasRealSpot` + `basis <= -0.25%` (`12h`, `15%` SL) prospectively** on recorded **real `spot1m` + perp1m** (separating directional vs funding P&L — note `hires_s3` was funding-driven while `30d L2` was directional!).
2. **Test `FLIP_SHORT` with real `spot1m` + `0.7*taker + 0.3*candle` (`12h`, `15%` SL) prospectively** — do NOT rely on `0.72` perp-only fallback or pure candle CVD.
3. **Never disable/edit live `Control A`** without owner approval; this confirms its `58–66%` WR is largely the `BE`-stop slip artifact under `0.12%` paper assumptions.
