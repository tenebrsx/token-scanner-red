# Strong Long Trigger Lab R19 — Ex-Ante Carry Equilibrium, `1m` MTM Kill & Paired `perp+spot` Delta-Neutral Carry

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3/`, wallets, prior labs `R1–R18`, or Git)
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/protected_hashes_after.json)) — `stateMachine.js`, `liveTape.js`, `paperLogger.js`, `shadowWalletResMom.js`, `engine_r15_limit.mjs`, `engine_r17_exact_1m.mjs`, `LONG_TRIGGER_LAB_R18_REPORT.md`, and `r18_15m_archive_results.json` all verified byte-identical.
- **Data fidelity:** **Exact chronological `1-MINUTE` candles + `1-MINUTE` decisions + exact `1-MINUTE` synchronized portfolio MTM kill** across:
  1. `15`-month vault (`178` non-equity coins, `2025-07-01 .. 2026-09-27`, **`93,520,581` `1m` bars**, `92,167,438` eval min/arm, `0` funding conflicts).
  2. `30d` paired vault (`329` non-equity coins, `196` with `spot1m`, `2026-11-26 .. 2026-12-26`, **`14,262,150` `perp1m` + `8,448,050` `spot1m` bars**, **`0` missing `markByTime`**, **`0` filled spot MTM bars**, **`0` funding conflicts**).
- **Trial ledger:** `684 / 553` (post-R18) + `6` (`C1–C6` in Cycle 1; `CTRL_NEUTRAL_FLOW_1M` is `+0`) + `2` (`DN_CARRY_30BP`, `DN_CARRY_80BP` in Cycle 2; `02b` and `04` are bugfix/torture re-runs `+0`) = **`692` global / `561` Long** conservative count.
- **Resource telemetry & disk:** `01`: `142.64s` (`408 MB` max RSS, `217.9 MB` footprint, `0` swaps, `74.7 MB` `mtmBin` auto-deleted). `02`: `34.77s` (`211 MB` RSS, `0` swaps). `02b`: `23.88s` (`234 MB` RSS, `0` swaps). `04`: `20.28s` (`228 MB` RSS, `0` swaps). Total lab dir: **`11.9 MB`** (`12,196 KB`, incl. `10 MB` trade ledger).
- **Verdict:**
  - **Standalone directional Strong Long:** **`NO_LIVE_PROMOTION`** — R18's `fund > 2%` tail is **proven to be an ex-post mirage**; ex-ante negative funding is a **textbook no-arbitrage equilibrium** (`dir = -6.526%`, `fund = +6.530%`, `tot = +0.004%` at `<= -2%/8h`!).
  - **`C6_LIQ_FLUSH_RECLAIM_LONG`:** **`WATCH_CLUSTER_CONVEXITY_ONLY`** (fails `LOW` MTM kill on `2025-10-10`, fails `d1`, fails trimmed-5%-both-sides `-0.851%`, `dayT=-0.49`).
  - **NEW STRUCTURAL CANDIDATE (`DN_CARRY`, `LONG perp1m + SHORT spot1m`):** **`PROMISING_BLOCKED_ON_BORROW_DATA`** — **NOT** a standalone Strong Long trigger; it's a **cash-and-carry basis-arb**. Prints **`+21.87% / +22.76%` in 30d (`DD <= 2.11%`, `94.2% / 97.9%` WR when `entryBasis < -1%`)**, survives `drop3`, `160–300 bps` fees, `+1m` delay, and `500–1,000%` APR — **BUT** is only **`30` days** and is **BLOCKED from live claims until real-time Binance Margin spot-borrow inventory, live borrow APR, delisting/halt checks, and `1×` perp-leg margin liquidation buffers are verified!**

---

## 1. All 4 Dot QA Fixes Applied in R19 (`01_run_r19_exante_carry_1m_15m.mjs`)
1. `rawSignalsPreGate` and `epPreGate` counted **strictly before** cooldown and occupancy (`occBlocked`, `cdBlocked`, `censoredMissingOutcome`, `fills` reported separately).
2. Missing future `sim` outcome **never** clears cooldown or occupancy — locks CD and counts `censoredMissingOutcome`.
3. `sim2x` **never** falls back to `sim.tot` (returns `null` + `censored2x`).
4. **Zero peeking at future `nextFt`** — causal `estNextFt = prevFt + round(prevIntervalHrs) * HOUR` (and `scheduleSwitchMisses = 0` across all triggered cliff checks).
5. **Exact `1-MINUTE` synchronized portfolio MTM kill (`15%` permanent)** evaluated every single minute for **both** `mtmClose1m` and conservative `mtmWorstLow1m` (simultaneous `1m` lows measured against the `close` peak!).
6. Deterministic FNV-1a tie-breaking (never alphabetical).
- *Disclosed Cycle 1 limitations:* `chunks_1m` lacks `mark1m` (uses `1m` close at settlement min), `BTCUSDT` `1m` (`klines15m` closed used for telemetry only), and `spot1m` (`Cycle 2` uses real `spot1m` + real `markByTime` with `0` missing marks!). `pf3_2xClosed` uses closed-trade exits (explicitly labeled).

---

## 2. Cycle 1 Results: `178` Coins, `93.5M` `1m` Bars (`2025-07 .. 2026-09`)

| Arm (`48h/-15%` except `C6` `12h/-10%`) | `raw` / `ep` / `fills` (`fills/2d`, `c`, `cens`) | `WR%` / `SL%` | `tot%` (`dir%` / `fund%`) | `med%` | `dayT` (`tot/dir`) | `PF3 CLOSE` (`DD%`, `kill`) | `PF3 LOW` (`kill`) | `2×` / `d1` / `d3` / `d10` / `PF5` | `H2_25 / H1_26 / Q3_26` | `INV` (`tot%`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `C1_EXANTE_RAW_30BP` | `1.30M` / `1,815` / `1,128` (`4.97/2d`, `118`, `3`) | `35.3%` / `29.1%` | `-0.788%` (`-3.191%` / `+2.403%`) | `-4.13%` | `-1.32 / -4.31` | `$1,047.65` (`15.01%`, **K**) | `$1,047.82` (**K**) | `$864` / `$882` / `$883` / `$865` / `$904` | `+0.66% / -0.89% / -3.40%` | `-0.343%` |
| `C2_EXANTE_RAW_80BP` | `519k` / `926` / `566` (`2.49/2d`, `93`, `0`) | `33.9%` / `39.1%` | `+0.364%` (`-3.558%` / `+3.922%`) | `-5.63%` | `+0.83 / -0.59` | `$1,095.98` (`15.00%`, **K**) | `$1,096.12` (**K**) | `$996` / `$896` / `$896` / `$863` / `$1,260`(K) | `+3.52% / -0.32% / -2.84%` | `-0.054%` |
| `C3_EXANTE_SQUEEZE_FLOW` | `29.8k` / `25.2k` / `1,006` (`4.43/2d`, `106`, `3`) | `36.6%` / `31.5%` | `-0.535%` (`-3.279%` / `+2.744%`) | `-3.80%` | `+0.28 / -2.81` | `$1,039.35` (`15.10%`, **K**) | `$1,041.42` (**K**) | `$912` / `$906` / `$909` / `$863` / `$942` | `+1.49% / -0.73% / -3.51%` | `-0.531%` |
| `C4_EXANTE_PERSIST2_40BP` | `591k` / `1,305` / `558` (`2.46/2d`, `81`, `2`) | `35.8%` / `36.7%` | **`-1.793%`** (`-5.153%` / `+3.360%`) | — | **`-2.68 / -7.58`** | `$878.17` (`15.01%`, **K**) | `$878.38` (**K**) | `$889` / `$878` / `$858` / `$856` / `$897` | `-2.80% / -0.35% / -4.45%` | `-0.391%` |
| `C5_EXANTE_FADE_SHORT_40BP` | `11.4k` / `8,923` / `506` (`2.23/2d`, `95`, `1`) | `48.4%` / `42.9%` | `-1.465%` (**`+0.855%`** / `-2.320%`) | — | `-0.96 / +1.50` | `$852.66` (`15.01%`, **K**) | `$852.88` (**K**) | `$829` / `$853` / `$853` / `$850` / `$853` | `-1.23% / -2.11% / +0.55%` | `-0.180%` |
| **`C6_LIQ_FLUSH_RECLAIM_LONG`** | `1,839` / `1,643` / `1,396` (`6.15/2d`, `174`, `2`) | `50.6%` / `27.0%` | **`+0.541%`** (`+0.469%` / `+0.072%`) | `+0.14%` | `-0.49 / -0.70` | `$1,055.25` (`14.51%`, alive) | **`$864.65` (K)** | `$831` / `$857` / `$858` / `$857` / `$857` | `-0.42% / +1.35% / +0.65%` | **`-2.769%`** |
| `CTRL_NEUTRAL_FLOW_1M` | `3.17M` / `2.66M` / `30,085` (`132.5/2d`, `178`, `241`) | `43.6%` / `7.0%` | `-0.330%` (`-0.341%` / `+0.012%`) | `-0.88%` | `-1.60 / -1.67` | skipped (`0` MTM) | skipped | `$1,012` (K) | `-0.64% / -0.61% / +0.80%` | `-0.925%` |

*(Single-coin concentration killed `C1/C2/C3` too: **`TNSRUSDT`** alone produced `+$219.26` on `C1`, `+$226.44` on `C2`, and `+$136.56` on `C3`! Causal inferred cliff deferral triggered `3` times on `C3` [`+0.478%`], `2` times on `C6` [`+0.742%`], `0` schedule-switch misses, `0` missed fills.)*

### 2.1 Textbook No-Arbitrage Proof (`C1` Ex-Ante `prevNorm8h` Buckets — Cycle 3)

| Ex-Ante `prevNorm8h` | `n` | `WR%` | `dir%` | `fund%` | **`tot%`** | `med%` | `dayT` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `-0.5% .. -0.3% / 8h` | `545` | `36.70%` | `-3.197%` | `+1.386%` | `-1.811%` | `-3.472%` | `-4.15` |
| `-1.0% .. -0.5% / 8h` | `303` | `34.98%` | `-2.991%` | `+2.134%` | `-0.857%` | `-3.730%` | `-1.32` |
| `-2.0% .. -1.0% / 8h` | `184` | `30.98%` | `-1.762%` | `+3.707%` | `+1.945%` | `-5.385%` | `+0.63` |
| **`<= -2.0% / 8h`** | `96` | `36.46%` | **`-6.526%`** | **`+6.530%`** | **`+0.004%`** | **`-9.257%`** | `+0.17` |

**Both sides confirm it:** `C2` Long (`<= -0.8%/8h`) makes `-3.558%` dir + `+3.922%` fund = `+0.364%`; `C2` Short (`INV`) makes **`+2.994%` dir** + **`-3.048%` fund** = **`-0.054%`**. Unhedged negative-funding Longs are **priced to zero net expectation** — Shorts win on price and pay funding to Longs!

### 2.2 `C6_LIQ_FLUSH_RECLAIM_LONG` Autopsy (Cycle 3)
- **Not a daily edge — ~15 correlated flash-crash cluster events:** `worst day 2025-10-10` (`72` trades, `-11.58%`, **`-$250.07`** — killed `PF3 LOW` at `2025-10-10T21:31Z`!); `best days 2026-02-06` (`91` trades, `+10.69%`, **`+$291.83`**) & `2025-10-15` (`4` trades, `+133.73%`, **`+$160.47`**, `BLESSUSDT = +$138.86`!).
- **Concentration / trim fails:** `exTop5%` trades (`n=1,327`) = `-1.443%` (`dayT=-9.56`); **trimmed 5% each side** (`n=1,258`) = **`-0.851%` (`dayT=-7.01`)**.
- **Cluster & regime splits:** `isolated_0` (`n=728`): `-0.026%` (`med=-2.34%`, `d1=$863.14` killed). `cascade_4plus` (`n=570`): `+1.314%` (`WR=60.18%`, `med=+1.10%`, `H2_25 cluster_1+ = -1.97%`, `H1_26 = +4.51%`, `Q3_26 = +2.32%`). `FNG < 40`: **`+2.060%`** (`n=776`) vs `FNG >= 40`: **`-1.360%`** (`n=620`). `BTC 24h < -3%`: `+1.387%` vs `BTC >= 0%`: `-0.129%`.

---

## 3. Cycle 2B & Cycle 4: Real Paired `perp1m + spot1m` Delta-Neutral Carry (`329` Coins, `30d`)

Once Cycle 1 proved **price crashes `-5%..-7%` while funding pays `+3.4%..+5.2%`**, Cycle 2B ([02b_run_r19_329c_hedged_basis_fixed_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/02b_run_r19_329c_hedged_basis_fixed_1m.mjs)) hedged out the crash with **real paired `SHORT spot1m`** (fixing `02`'s silent zero-vol spot bug that had shrunk `n=133/73` down to `n=7/5`, while still strictly requiring `vol > 0` at BOTH entry and exit!). Cycle 4 ([04_torture_r19_dn_carry_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/04_torture_r19_dn_carry_1m.mjs)) switched to **exact equal-coin-quantity** (`1` unit perp + `1` unit spot, `%` of **total 2-leg cash** `epP + epS`!), added `1m` synchronized portfolio MTM kill, entry `spotQv1m` liquidity check, cost/APR sweeps, and `+1m` delayed-fill sensitivity.

| Metric (`48h` hold, `80 bps` 2-leg RT, `0` missing marks) | **`DN_CARRY_30BP`** (`<= -0.3%/8h`) | **`DN_CARRY_80BP`** (`<= -0.8%/8h`) |
| :--- | :---: | :---: |
| Paired fills (`coins`, `days`, `noSpot` / `noVol` / `cens`) | **`133`** (`70c`, `29d`, `9 / 21 / 11`) | **`73`** (`45c`, `24d`, `5 / 16 / 11`) |
| **Same entries UNHEDGED LONG** (`tot` / `dir` / `SL` / `dayT`) | `-1.747%` / `-5.162%` / `32.3%` / `-1.15` | `-2.330%` / `-7.533%` / `43.8%` / `-1.46` |
| **Equal-$ notional `02b`** (`net%` / `WR` / `dayT` / `H1` / `H2`) | `+3.837%` / `78.2%` / **`+4.96`** / `+4.11%` / `+3.42%` | `+6.523%` / `87.7%` / **`+4.79`** / `+6.69%` / `+6.25%` |
| **Equal-coin-qty `04` (`%` of total 2-leg cash!)** | **`+1.658%`** (`med +0.14%`, `WR 54.9%`, **`dayT +3.62`**) | **`+3.118%`** (`med +1.21%`, `WR 75.3%`, **`dayT +4.12`**) |
| Decomposition (`capFund` / `capBasis` / `capFee`) | `+1.643%` / `+0.791%` / `-0.776%` | `+2.482%` / `+1.395%` / `-0.759%` |
| **`entryBasis < -1%` (perp discount!)** | `n=52`: **`WR 94.23%`**, **`+4.299%`** (`med +1.93%`) | `n=47`: **`WR 97.87%` (`46/47`!)**, **`+4.867%`** (`med +2.16%`) |
| **`entryBasis >= -1%` (near parity)** | `n=81`: `WR 29.63%`, **`-0.037%`** | `n=26`: `WR 34.62%`, **`-0.042%`** |
| **Liquid only (`sQv24 >= $1M` & `sQv1m >= $1k` at in/out)**\* | `n=50`: `WR 56.0%`, **`+3.148%`** (`med +0.48%`) | `n=36`: `WR 80.6%`, **`+4.850%`** (`med +1.89%`) |
| `exTop1` / `exTop3` / `exTop5` (`capNet%`) | `+1.358%` / `+0.980%` / `+0.712%` (`WR 49.6%`) | **`+2.605%` / `+1.940%` / `+1.518%`** (`WR 72.1%`) |
| `byPrevInterval`: `1h` / `4h` / `8h` (`capNet%`, `WR`) | `+1.74%(89%)` / `+1.75%(51%)` / `+0.99%(44%)` | **`+2.39%(93%)` / `+3.34%(72%)` / `+2.81%(60%)`** |
| Cost stress (`80 / 160 / 300 / 500 bps` 2-leg RT) | `+1.66 / +0.88 / -0.57 / -2.57%` | **`+3.12 / +2.36 / +0.88 / -1.12%`** |
| Borrow APR on spot leg (`0 / 50 / 100 / 300 / 500 / 1000%`) | `+1.66 / +1.52 / +1.38 / +0.84 / +0.29 / -1.08%` | **`+3.12 / +2.98 / +2.84 / +2.30 / +1.75 / +0.38%`** |
| **Breakeven borrow APR on spot leg** | **`605.32%` APR** | **`1,138.21%` APR** |
| **`1m` MTM Portfolio (`$100` pair / `$1k` cash, `15%` kill)** | **`$1,218.70` (`+21.87%`, DD `1.66%` / wick `2.11%`)** | **`$1,227.64` (`+22.76%`, DD `1.45%` / wick `1.99%`)** |
| `pf10pctCash_drop3` (top 3 coins removed) | `$1,122.50` (`+12.25%`, DD `1.74%`, alive) | `$1,130.01` (`+13.00%`, DD `1.53%`, alive) |
| `+1m` delayed entry delta | `+0.215%` | `+0.339%` |
| **Worst intrabar basis wick blowout** | **`-46.28%` (`CFGUSDT`, still closed `+4.378%`!)** | **`-46.28%` (`CFGUSDT`, still closed `+4.378%`!)** |

\*`04` label note: `illiquid_sQvEnLt1k` actually filters `sQvEn < 1k || sQvEx < 1k` (`n=35`), leaving `2` trades (`sQv24 < $1M`, `sQv1m >= $1k`) uncounted (`36 + 35 + 2 = 73`).

### Why `DN_CARRY` Is **NOT** Ready to Call "Free Money" (Honest Real-World Blockers)
1. **Why does `-3%` perp discount + `1,138%` APR breakeven even exist?** Because on low-cap alts (`ARKUSDT`, `EULUSDT`, `MEMEUSDT`, `BARDUSDT`, `IOTXUSDT`), **Binance Margin spot borrow is frequently unavailable (`0` inventory), dynamically repriced to `300–1,000%+ APR`, or withdrawals/deposits are halted!** Without verified point-in-time borrow availability & live borrow-APR quotes, historical `spot1m` shorting represents an **unverified upper bound** — **NOT** executable profit!
2. **`30`-day window only (`2026-11-26 .. 2026-12-26`).** Cannot be extrapolated to `18` months until tested across multiple regimes/months (requires paired `spot1m + perp1m` history or approved live read-only margin/borrow telemetry!).
3. **Basis-blowout liquidation hazard (`-46.28%` wick on `CFGUSDT`, `-32.11%` on `EULUSDT`, `-31.16%` on `EDENUSDT`).** Unlevered `1×` cross-capital survives (`wick DD = 1.99%` at `10%` pair sizing), but any `>= 2–3×` perp leverage risks single-leg liquidation leaving you naked!
4. **Equal-dollar (`02b`) vs equal-coin-qty (`04`) discrepancy:** When perp is at `-3%` discount, shorting equal dollar notional shorts `3%` fewer coins (creating a small net-long tilt that helped `02b`'s `+6.52%` / `87.7%` WR vs `04`'s `+3.12%` cap / `+6.24%`-equiv? Actually `eq-qty` is the true delta-neutral leg, giving `WR=75.3%` overall and **`97.87%` when `entryBasis < -1%`**!).

---

## 4. Reproducible Artifacts & Next Step
- Scripts: [01_run_r19_exante_carry_1m_15m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/01_run_r19_exante_carry_1m_15m.mjs), [02_run_r19_329c_hedged_basis_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/02_run_r19_329c_hedged_basis_1m.mjs), [02b_run_r19_329c_hedged_basis_fixed_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/02b_run_r19_329c_hedged_basis_fixed_1m.mjs), [03_cycle3_autopsy_r19.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/03_cycle3_autopsy_r19.mjs), [04_torture_r19_dn_carry_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/04_torture_r19_dn_carry_1m.mjs).
- Results: [r19_cycle1_15m_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle1_15m_results.json), [r19_cycle1_15m_results_trades.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle1_15m_results_trades.jsonl), [r19_cycle2_329c_hedged_basis.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle2_329c_hedged_basis.json), [r19_cycle2b_329c_hedged_basis_fixed.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle2b_329c_hedged_basis_fixed.json), [r19_cycle3_autopsy.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle3_autopsy.json), [r19_cycle4_dn_carry_torture.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle4_dn_carry_torture.json).
- Log & integrity: [CUMULATIVE_RESEARCH_LOG_R19.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/CUMULATIVE_RESEARCH_LOG_R19.md), [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/protected_hashes_after.json) (`8/8` matched).
- **Highest-EV next steps (`R20`):**
  1. **Check `DN_CARRY` feasibility:** with explicit owner approval for read-only public/margin endpoints, log actual **Binance Margin borrow availability + live hourly borrow APR + perp/spot bid-ask spread** whenever `prevNorm8h <= -0.3%` AND `entryBasis < -1%` (the exact `46/47` mechanism!). **Zero trades until proven borrowable!**
  2. **Pure unhedged directional Strong Long:** pivot away from raw negative-funding carry (proven dead equilibrium across `15` months!). Test genuinely **new `1m` market-structure mechanisms** (e.g., cross-venue/BTC lead-lag shock, **finished-cascade** second-leg reclaim avoiding `Oct 10` knife-catching with per-cluster risk caps, and `C5`-style **positive-funding-gated** Short/Long asymmetries where you *collect* rather than pay carry — plus check if we already hold cached `spot1m` in `hires_s3` / other folders for a multi-month `DN_CARRY` check!).
