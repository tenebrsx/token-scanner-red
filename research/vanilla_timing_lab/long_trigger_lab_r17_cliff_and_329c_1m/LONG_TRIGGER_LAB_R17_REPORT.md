# Strong Long Trigger Lab R17 — `329`-Coin Independent `1-MINUTE` Verification & Tightened Execution Engine

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/` (strictly additive; `0` edits to R1–R16, production, wallets, `docs/`, `v4_3`, or Git)
- **Data fidelity:** **100% exact `1-MINUTE` data** — independent **`329`-coin** dataset `token_scanner_30d_1m_coins/` + `token_scanner_30d_enriched/` (`14,262,150` `perp1m` bars, `8,448,050` `spot1m` bars, **`30,999` spot-paired settlements**, `2026-11-26 .. 2026-12-26`, `0` post-cutoff, `0` funding conflicts, `0` exclusions) + paired check on `hires_s3` (`mark1m`).
- **Status:** `EX_FUNDING_1M_CLIFF_OUT_OF_SAMPLE_CONFIRMED` · `GATE_TIGHTENED_TO_1M_HAZARD_ZONE` · `S1_AND_POS1H_KILLED` · `NO_LIVE_PROMOTION`
- **Trial ledger:** `+1` new strategy (`S1_PERP_POST_SETTLE_DISCOUNT`). Conservative global count moves **`678 -> 679`** (**`547 -> 548` Long**).
- **Protected hashes:** **`6/6` matched, `mismatches = 0`** (`protected_hashes_before.json` -> `protected_hashes_after.json`).
- **Resource disclosure:** `01`: `21.76s`, `237.9 MB` max RSS (`185.9 MB` footprint, `0` swaps). `02`: `42.90s`, `182.3 MB` max RSS (`0` swaps). `03`: `17.26s`, `188.3 MB` max RSS (`0` swaps).

---

## 1. Independent `329`-Coin `1-MINUTE` Verification (`01_verify_329c_1m_cliff_and_spot.mjs`)

Bucketed strictly by **previous** settlement rate (`prevRate`). `zeroVolPerp=131,890`, `wick2xPerp=2`, `postCut=0`, `fundConflicts=0`.

| Bucket | `n` (`coins`, `neg`) | `[-1, 0]` | **`[0, +1]` (60s!)** | `dayT` | `exT5Worst` | `H1 / H2` | `iv 1h / 4h / 8h` | `fundProxy` | **`spot[0,+1]` vs `perp[0,+1]`** (`sn`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`NEG_EXTREME_20bp`** | `1,054` (`97`, `77`) | `-0.105%` | **`-0.417%`** | **`-10.76`** | **`-0.377%`** | `-0.40% / -0.44%` | `-0.47% / -0.38% / -0.23%` | `+0.467%` | **`+0.003%` vs `-0.379%`** (`907`) |
| **`NEG_MOD_5_20bp`** | `1,960` (`162`, `103`) | `-0.033%` | **`-0.081%`** | **`-4.63`** | **`-0.075%`** | `-0.07% / -0.10%` | `-0.12% / -0.05% / -0.08%` | `+0.102%` | **`+0.003%` vs `-0.073%`** (`1,640`) |
| `NEG_MILD_1_5bp` | `4,173` (`245`, `125`) | `-0.010%` | `+0.005%` | `+0.98` | `+0.008%` | `-0.01% / +0.02%` | `-0.02% / +0.01% / +0.01%` | `+0.023%` | `+0.021%` vs `0.000%` (`3,491`) |
| `NEUTRAL_1bp` | `40,683` (`326`, `85`) | `-0.013%` | `+0.012%` | `+1.37` | `+0.013%` | `+0.01% / +0.02%` | `0.00% / +0.01% / +0.02%` | `-0.003%` | `+0.016%` vs `+0.010%` (`24,757`) |
| `POS_3bp` | `3,168` (`140`, `45`) | `-0.020%` | **`+0.046%`** | **`+2.90`** | `+0.052%` | `+0.07% / +0.03%` | `+0.62% / +0.03% / +0.04%` | `-0.046%` | `+0.020%` vs `+0.038%` (`204`) |

- **Confirmed law:** At exact settlement `[ft, ft+1m]`, **`spot1m` is dead flat (`+0.003%`!)** while **`perp1m` steps cleanly ex-dividend** (`-0.417%`, `t=-10.76` on `97` coins; `-0.081%`, `t=-4.63` on `162` coins; symmetric `+0.046%`, `t=+2.90` on `140` coins), matching magnitude and sign across both halves (`Nov26–Dec10` vs `Dec11–Dec26`) and across `1h`/`4h`/`8h` intervals.

---

## 2. Crucial Self-Correction: `hires_s3` vs `329`-Coin Paired Deferral (`02` & `03`)

*(Honest label fix: in `02_test_deferral_and_329c_edge.mjs`, JSON keys `h4_dayT_*` actually hold paired **trade-level** `t`-stats on `10` coins; `03_check_pos_1h_and_329c_deferral.mjs` computes true **UTC day-clustered** `t`-stats across `165` coins!)*

| Comparison (`ft+1m` deferred minus baseline, `4h` hold) | `hires_s3` (`n=1,139`, `10c`, `mark1m`) | **`329c` (`n=3,014`, `165c`, `ft`-open proxy)** | Verdict |
| :--- | :---: | :---: | :--- |
| `ft+1m` vs `ft-5m` (**WITH funding**) | `+0.177%` | **`-0.042%` (`dayT=-1.71`)** | **DO NOT defer at `ft-5m..ft-2m`!** Hurts `-4.2 bps` broadly! |
| `ft+1m` vs `ft-1m` (**WITH funding**) | `+0.176%` | **`+0.015%` (`dayT=+1.60`, `H1:+0.001%`, `H2:+0.033%`)** | Slightly positive in both halves! |
| `ft+1m` vs `ft` (**WITH funding**) | `+0.129%` (`tradeT=+4.65`) | **`-0.038%` (`dayT=-1.57`; ext20 `-0.071%`, `dayT=-2.66`)** | `hires_s3` had deeper `-69.7 bps` over-drop than `329c`'s `-41.7 bps`! |
| **`ft+1m` vs `ft` (NO funding — late/missed settlement!)** | **`+0.394%` (`tradeT=+13.50`)** | **`+0.191%` (`dayT=+11.51`; ext20 `+0.396%`!)** | **MASSIVE `+19.1` to `+39.6 bps` protection!** |

### Engine Upgrade Applied (`engine_r17_exact_1m.mjs`)
- **Tightened `applySettlementCliffDeferralR17` default `blackoutPreMs` from `5 * M1` down to `M1` (`[ft - 1m, ft + 1m)`)** — protects against the **`-19.1` to `-39.6 bps` (`dayT=+11.51`)** latency-hazard cliff without throwing away `+4.2` to `+7.1 bps` of guaranteed funding carry at `ft - 5m .. ft - 2m`!
- `test_r17_cliff_gate.mjs`: **tightened boundary tests re-run and passing** (`ft-3m` NOT deferred, `ft-1m` & `ft` deferred to `ft+1m`, `ft+1m` cleared, missing rate flagged `UNKNOWN_FUNDING_STATE`, dynamic `1h` schedule supported).

---

## 3. Two More Ideas Cleanly Killed in Cycle 2/3
1. **`S1_PERP_POST_SETTLE_DISCOUNT` (`329c`, `n=578`, `67` coins, `perp` dropped `>=30 bps` below `spot` in `[ft, ft+1m]`):** `gross5m=+0.041%`, `gross15m=-0.038%`, **`gross60m=-0.161%`**, `net40bp_15m=-0.438%`, `dayT=-0.88`, `H2=-0.150%`. **KILLED** — the `[ft, ft+1m]` perp step is fair-value ex-dividend adjustment, NOT a mispriced bounce!
2. **`POS_3bp` at `1h` interval (`n=85`, `+0.617%`):** **KILLED** — only **`2` coins** (`BULLAUSDT n=43`, `EVAAUSDT n=42`), **`0` occurrences in `H2` (`h2: null`)**!

---

## 4. Honest Bottom Line & Next Step
- **What we now have that is genuinely proven & battle-hardened:**
  1. Complete `1m`-exact multi-coin offline execution engine (`engine_r17_exact_1m.mjs` -> `engine_r15_limit.mjs` -> `engine_r14_multicoin.mjs` + `r12_crack_fixes.mjs`): `R14A_NW8` Pathway A V4, Pathway B (`oi4hObs` checked), Pathway C3 (robust down-beta), grid-aligned `T1_BAYES_V2`, fail-closed `UNKNOWN_OPEN_LOCK`/`UNKNOWN_FLATTEN_LOCK`, dual-bound `±15s` settlement ambiguity kill, **tightened `[ft - 1m, ft + 1m)` ex-funding cliff gate (`+19.1..+39.6 bps` hazard shield)**, and Almgren-Chriss square-root capacity math.
  2. **Zero live-promotable standalone Long alpha signal yet** across `679` conservative global trials (`548` Long).
- **Next strongest offline move (`R18`, pure `1m`):** exploit the **only** large unused `1m` archive we haven't scanned yet — **`token_scanner_2025_h2/chunks_1m/` + `token_scanner_2026_h1/chunks_1m/` + `token_scanner_90d_oos/chunks_1m/`** (`~158` coins × `15` months of `1m`!), testing **zero-tuning cross-sectional `1m` execution** with our tightened `engine_r17_exact_1m.mjs` (plus finally settling **`M2_VOL_COMPRESS_RS_BREAK + lagged fng >= 40`** at exact **`1-MINUTE`** resolution!). No live/collector changes without owner approval.
