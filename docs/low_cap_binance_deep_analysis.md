# Binance Low-Cap Perpetuals — Deep Quantitative Research & Alpha Roadmap (`2021–2026`)

> **Scope & Standards:** `565` merged Binance USDT-M perp histories (**`473` new listings**, **`386` stopped/delisted**, zero survivorship across `2021–2025`), exact `8h` historical funding, realistic low-cap round-trip costs (`0.40%–0.50%` base, stressed to **`3.00%`**), strict **intra-hour `HIGH` `+90%` `1×` short liquidations**, **`+5%` gap-through stop penalty (`SL+75% → +80%`)**, **exact daily mark-to-market** (zero exit-day smoothing), daily-clustered `t`-stats, and cumulative multiple-testing counter updated honestly to **`M_total = 500`**.
>
> **Important Limitations Flagged Up Front:**
> 1. *Cap proxy:* Historical circulating-supply market caps are absent from exchange klines, so low-cap tiers use **strictly point-in-time trailing 24h USDT quote volume** (`T3_LOW: $5M–$25M`, `T4_MICRO: $1M–$5M`).
> 2. *`2026` new-listing coverage:* The `2026` archive vaults came from our top-`184` universe, leaving only **`13`** new listings in `2026` (vs. `129` in `2024` and `132` in `2025`). `2021–2025` (`429` listings) is full point-in-time; `2026` leans slightly toward survivors (making shorting *harder*, not easier).
> 3. *Frozen live wallets untouched:* `A–E`, `M`, `S`, `S2`, `K`, `C1/C3`, and `T1` were **not** modified during this research.

---

## 1. Executive Verdict

> [!WARNING]
> **Critical LC-6 / LC-7 Zero-Survivorship Update (`697` unique perps, `575` unique listings, `M_total = 600`):** After downloading the missing `2025–2026` Binance S3 USDT-M crypto perps (`129` strictly unseen after deduplicating `95` overlapping H1-2025 zips), **plain unfiltered `L1B` degraded sharply during the `2025-Q3 → 2026-Q2` squeeze regime** (`$20,928 → $18,344–$18,513`, **`DD 23.4% → 35.4%–35.9%`**, `SR 0.72 → 0.57–0.58`, `DSR600 = 4.4%–4.6%`, `P(Loss) 12.46%`). At equal `1/3` weight, plain `L1B` **slightly underperformed** `DUAL C3+0.5×T1`. See **§9–§10** for the complete forensic autopsy, **`C3` zero-survivorship certification (`$46,958`, `6/6` green years!)**, and the economically grounded **`L1_BASE` (`f7d <= +0.21%` default funding cap)** paper-only challenger (`TRI 1/3`: `DD 12.2%, Calm 2.76, SR 1.65, DSR600 84.9%`). **`C3 + 0.5× T1` remains the undisputed #1 zero-caveat champion today.**

**Initial `442`-listing verdict (superseded by §10 below):** There is one genuine, structurally robust low-cap alpha family that survived kill-tests across 6 years, realistic fees, delistings, and intra-hour short liquidations: **`L1` — New Binance Perp Listing Decay Short (`BTC`-hedged, `SL+75%` catastrophe stop, `14d→60d` window)** — *with* the critical caveat discovered in **LC-7** that it clusters into multi-quarter squeeze regimes unless gated away from excess-positive-funding hype launches.

Meanwhile, **8 out of 10 popular retail low-cap strategies failed brutally** — including *Dormant Awakening Long*, *Post-Pump Watchlist Fade Short (`-8.23%/trade`!)*, *High-Vol Junk Short (`PF 0.34`)*, *`30d`-Low Breakdown Short (`PF 0.46`)*, and *Extreme Positive-Funding Short (`PF 0.38`)*.

- **Standalone `L1B` (`D14→60d BTCH SL+75%`, gap-filled at `+80%`, `0.5×` equity budget, `0.50%` RT):** `357` taken trades (`71%` WR, **`0` liquidations**), **`+12.70%/trade` (`PF 1.90`, `dT = +4.73`)** per trade; daily mark-to-market **`$10k → $20,928` (`+13.1%` CAGR, `DD 23.4%`, `SR 0.72`)**. Not a solo lottery ticket — **`2026` was `-5%`** and standalone `DSR450 = 10.3%`.
- **Where `L1` Becomes Extraordinary — True 3-Sleeve Orthogonality (`|ρ| <= 0.02` with *both* `C3` and `T1`!):**
  - **`TRI <= 1.0×` equity budget (`C3 + T1 + L1B` unfiltered):** `$10k → $64,272` (`+36.5%` CAGR, **`DD 18.2%`**, **`SR 1.62`**, **`DSR450 = 84.4%`**, bootstrap **`P(Loss) = 0.00%`**).
  - **`TRI <= 1.0×` equity budget (`C3 + T1 + L1C LaunchFund<=0%`):** **`$10k → $58,887` (`+34.5%` CAGR, `MaxDD 13.1%`, `Calmar 2.63`, `MaxUW 211d`, `SR 1.77`, `DSR450 = 92.8% / DSR500 = 92.3%`, `P(Loss) = 0.00%`!)** *(Flagged: `LaunchFund <= 0%` was observed inside LC-3, so track both `L1B` unfiltered and `L1C` forward in paper mode.)*

```mermaid
flowchart TD
    A["565 Binance USDT-M Perps (2021-2026, exact 8h funding)"] --> B{"Point-in-Time Low-Cap Research (10 Families)"}
    B -->|"8 Families"| C["GRAVEYARD: PF 0.34 - 1.11 (Squeeze Skew / Fees Kill Edge)"]
    B -->|"F10 (SMA30 Long)"| D["Bull Beta Only: 21-24 PF 1.62 -> 25-26 PF 1.12 (Med -0.14%)"]
    B -->|"F3 (New-Listing Decay Short)"| E["SURVIVOR L1: 442 Real Listings, BTCH + SL+75%, 0 Liqs, PF 1.76-1.90"]
    E --> F["Grand 3-Sleeve Trinity: C3 + T1 + L1 (|rho| <= 0.02!)"]
    F --> G["MaxDD 13.1%-18.2% · Calmar 2.00-2.63 · DSR450 84.4%-92.8% · P(Loss) 0.00%"]
```

---

## 2. Point-in-Time Low-Cap Anatomy (`2021–2026`)

### 2.1 Return Geometry by 24h Quote-Volume Tier (`48h` Forward, Incl. Exact Funding)

| Volume Tier (Point-in-Time `qv24`) | `n` (daily) | Mean | Median | LogMean | Vol Drag | Std | Skew | ExKurt | `CVaR5` | `>+50% / <-50%` | `Fund48` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|
| **`T1_MEGA`** (`>= $150M`) | `60,141` | `+0.106%` | `-0.638%` | `-0.533%` | `0.639%` | `12.4%` | `7.4` | `241` | `-21.9%` | `0.50% / 0.09%` | `+0.031%` |
| **`T2_MID`** (`$25M–$150M`) | `132,247` | `+0.018%` | `-0.386%` | `-0.436%` | `0.454%` | `10.0%` | `3.9` | `95` | `-19.7%` | `0.25% / 0.02%` | `-0.031%` |
| **`T3_LOW`** (`$5M–$25M`) | `141,183` | `+0.074%` | `-0.122%` | `-0.273%` | `0.347%` | `8.7%` | `4.2` | `135` | `-17.4%` | `0.19% / 0.01%` | `-0.016%` |
| **`T4_MICRO`** (`$1M–$5M`) | `55,139` | `-0.035%` | `-0.245%` | `-0.355%` | `0.320%` | `8.6%` | `6.5` | `173` | `-16.3%` | `0.18% / 0.01%` | `-0.009%` |
| **`T5_DEAD`** (`< $1M`) | `5,238` | `+0.466%` | `-0.361%` | `+0.051%` | `0.416%` | `12.8%` | **`24.5`** | **`979`** | `-12.9%` | `0.48% / 0.00%` | `-0.020%` |

- **7-Day (`168h`) Low-Cap Skew Explosion:** `T3_LOW` Mean `+0.279%` vs. **Med `-1.029%`** (`P(win) = 46.2%`); `T4_MICRO` Mean `+0.388%` vs. **Med `-1.307%`** (`P(win) = 44.8%`, `>+50%: 1.17%` vs `<-50%: 0.10%` — **`11.7×` upside-to-downside lottery asymmetry!**).

### 2.2 What Is Broken in Standard Low-Cap Math (Endogenous Volume & Regime Drift)
1. **Endogenous Volume Trap:** Naive traders assume `T4_MICRO` is the wildest tier. In reality, **`T1_MEGA` (`Std 12.4%`) is *more* volatile than `T3/T4` (`8.6%–8.7%`)** because when a low-cap meme explodes, its volume spikes past `$150M` and graduates into `T1_MEGA` *during* the pump!
2. **Yearly Low-Cap (`T3+T4`) `48h` Base-Rate Drift:**

| Year | `n` | Mean `48h` | Median `48h` | LogMean | `P(>0)` | Skew | `>+50%` Events |
|---|---:|---:|---:|---:|---:|---:|---:|
| `2021` | `5,178` | `+1.338%` | `+0.592%` | `+0.728%` | `52.9%` | `2.5` | `0.41%` |
| `2022` | `19,149` | `-0.347%` | `-0.441%` | `-0.614%` | `46.5%` | `2.0` | `0.11%` |
| `2023` | `32,912` | `+0.527%` | `+0.311%` | `+0.355%` | `53.0%` | `2.3` | `0.09%` |
| `2024` | `49,604` | `+0.212%` | `+0.181%` | `-0.088%` | `51.2%` | `1.2` | `0.10%` |
| **`2025`** | `53,538` | **`-0.475%`** | **`-0.500%`** | **`-0.891%`** | `46.6%` | **`5.6`** | `0.21%` |
| **`2026`** | `35,941` | **`+0.162%`** | **`-0.546%`** | `-0.264%` | **`45.4%`** | **`7.1`** | **`0.38%`** |

*(Notice `2026`: majority of low-caps bleed (`45.4%` green, Med `-0.546%`), yet arithmetic mean is **positive `+0.162%`** due to `Skew = 7.1` squeezes!)*

---

## 3. Complete 24-Factor Low-Cap IC Scan (`T3+T4: $1M–$25M`, Daily-Clustered `t`-Stat)

### 3.1 Four Real, Consistent Signals (NO Skew-Paradox Contradiction!)

| Feature | `IC 24h (t)` | `IC 48h (t)` | **`IC 168h (t)`** | `21–24` `IC48` | `25–26` `IC48` | `D10−D1` Mean / Med (`48h`) | Structural Meaning |
|---|---:|---:|---:|---:|---:|---|---|
| **`coinAgeDays`** | `+0.028 (+7.4)` | `+0.031 (+7.9)` | **`+0.040 (+9.9)`** | `+0.030` | **`+0.031`** | `-0.02% / +0.10%` | **New listings systematically bleed** vs. older coins |
| **`trailFund24`** | `-0.006 (-1.6)` | `-0.024 (-7.2)` | **`-0.042 (-12.8)`** | `-0.030` | **`-0.016`** | **`-0.10% / -0.09%`** | High positive funding decays over 7d |
| **`qvLog`** | `-0.028 (-8.4)` | `-0.028 (-8.6)` | **`-0.034 (-10.1)`** | `-0.029` | **`-0.028`** | **`-0.10% / -0.36%`** | Attention-spike exhaustion inside low-caps |
| **`amihud24`** | `+0.011 (+3.1)` | `+0.013 (+3.7)` | **`+0.021 (+6.2)`** | `+0.014` | **`+0.010`** | **`+0.44% / +0.30%`** | Textbook illiquidity premium |

### 3.2 Four Deadly Low-Cap Skew-Paradox Traps (Why Most Bots Blow Up)

| Feature | `IC 168h (t)` | `D10−D1` **Median** | `D10−D1` **Mean (Actual PnL!)** | Trap |
|---|---:|---:|---:|---|
| **`parkinson24`** | `-0.043 (-8.3)` | `-0.33%` | **`+0.58%`** | High-vol low-caps drop more often, **but squeeze harder!** |
| **`atrPct24`** | `-0.044 (-8.4)` | `-0.28%` | **`+0.61%`** | Same lethal trap as `parkinson24` |
| **`ret24h`** | `-0.009 (-2.4)` | `-0.11%` | **`+0.20%`** | Shorting 24h gainers wins median, loses money |
| **`dist30dLo`** | `-0.030 (-7.9)` | `-0.21%` | **`+0.54%`** | Same pump-squeeze asymmetry |

- **Regime-Flip Warning:** `volRatio1v7d` (dormant volume surge) flipped from **`+0.017` (`2021–24`) → `-0.010` (`2025–26`)**. `ret1h` has `IC24 = -0.042 (t=-11.6)` (`D10−D1` `-0.18% / -0.35%`) — real reversal, **too small** to clear `0.40%` RT low-cap slippage alone.

---

## 4. The Low-Cap Strategy Graveyard (`8` Failed Families, `2021–2026`, `0.40%` RT, Exact Funding)

| Family | Variant | `n` (`W%`) | Mean / Med | PF (`dT`) | `2021–24` | `2025–26` | Verdict |
|---|---|---:|---:|---:|---|---|---|
| **F1: Dormant Wake LONG** | `vol>=3×/5×/10×`, `48h` | `44–411` (`34–37%`) | `-0.85%..-2.02%` | `0.72–0.83` (`-1.18`) | `+1.5%..+7.2%` *(tiny `n`)* | **`-1.38%..-2.24% / PF 0.71–0.76`** | **KILLED** |
| **F2: Dormant Spike FADE** | `vol>=5×`, `SHORT 72h BTCH` | `151` (`63%`) | `+0.34% / +4.73%` | `1.06` (`+0.03`) | `-6.17% / PF 0.18` | `+1.06% / PF 1.20` | **NOISE** |
| **F4: Post-Pump Watchlist** | `+30%/+50% → -10%/-15%` | `69–641` (`51–58%`) | **`-2.06%..-8.23%`** / `+0.02..+2.49%` | **`0.42–0.72`** (`-1.94`) | `-3.0%..-18.5%` | **`-1.78%..-8.85% / PF 0.38–0.76`** | **KILLED** *(lethal squeezes!)* |
| **F5: High-Vol Junk SHORT** | `ATR24 >= 4.5%`, `48h/168h` | `457` (`33–42%`) | **`-4.92%..-6.44%`** | **`0.34–0.52`** (`-2.14`) | `-6.4%..-13.2%` | `-3.78%..-6.45%` | **KILLED** |
| **F6: `30d`-Low BrkDn SHORT** | `vol>=1.5×`, Bear `120h` | `888–1,525` (`39–44%`) | **`-2.54%..-4.18%`** | **`0.46–0.61`** (`-2.44`) | `-1.56%..-4.32%` | `-1.51%..-4.34%` | **KILLED** |
| **F6 Mirror: Brk30dLow LONG** | `vol>=1.5×`, `120h` | `879` (`52%`) | `+1.36% / +0.8%` | `1.30` (`+0.75`) | `+3.6% / PF 2.08` | **`-0.1% / PF 0.98`** | **KILLED** *(beta)* |
| **F7: Solo Crash LONG** | Breadth `<10%`, `<=-25%/-35%` | `17–110` (`50–53%`) | `+0.47%..+1.82%` | `1.08–1.49` (`-0.21..+0.37`) | `n=1` | `PF 1.07–1.43` | **NOISE** *(needs systemic breadth!)* |
| **F8/F9: Extreme Funding** | `PosFund >=+55/110%` S / `Neg<=-100%` L | `320–1,608` | `-2.05%..-6.54%` S / `+0.47%` L | `0.38–0.70` S / `1.11` L | `S: -1.9..-6.7%` | `S: -2.8..-5.9%` / `L: -0.13%` | **KILLED** |
| **F10: LowCap `>SMA30` L** | `r24>3%`, `168h` | `6,789` (`50%`) | `+2.07% / -0.14%` | `1.39` (`+3.21`) | `+2.91% / PF 1.62` | `+0.76% / PF 1.12` | **BULL BETA** *(median negative!)* |

> **Critical Insight:** Notice **`F4` (Post-Pump Watchlist Fade)** had a **57%–58% win rate and `+1.89%` to `+2.49%` median profit** — yet **averaged `-7.87%` to `-8.23%` LOSS per trade**! That single table should stop anyone from blindly shorting pumped low-caps on `-10%` dips.

---

## 5. Deep Audit of the Winner: `L1` — New Binance Perp Listing Decay Short (`n = 442`)

### 5.1 Timestamp Hygiene Verification
- Excluded pre-`2021-03-01` coins and all archive-seam dates (`±2d` of `2025-01-01`, `2025-04-01`, `2025-06-01`, `2025-07-01`, `2026-01-01`, `2026-07-01`, `2026-09-25`).
- Verified listing counts by year: `2021: 45`, `2022: 26`, `2023: 97`, `2024: 129`, `2025: 132`, `2026: 13`.
- Verified real Binance perp listing dates (samples): `XEMUSDT (2021-03-03)`, `ALICEUSDT (2021-03-16)`, `DOGSUSDT (2024-08-26)`, `PRLUSDT (2026-04-01)`, `BTWUSDT (2026-06-04)`, `CAPUSDT (2026-06-27)`.

### 5.2 TP/SL Engine Refactor (Strict Intra-Hour `HIGH` `+90%` `1×` Liquidation Check, `0.50%` RT)

| Variant (`n = 442` unless Watchlist) | `W%` | Liqs / SLs | Mean / Med | **PF** | **`dT`** | `2021–24` | `2025–26` |
|---|---:|---:|---:|---:|---:|---|---|
| `D7→30d` Unhedged `NO-SL` (`liq90`) | `69%` | `60 / 0` | `+3.33% / +16.0%` | `1.20` | `+1.85` | `+0.3% / PF 1.02` | `+9.5% / PF 1.53` |
| `D7→30d BTCH NO-SL` (`liq90`) | `74%` | `60 / 0` | `+5.87% / +19.2%` | `1.38` | `+2.86` | `+4.7% / PF 1.33` | `+8.3% / PF 1.47` |
| `D7→30d BTCH SL+50%` | `66%` | `0 / 124` | `+5.69% / +16.6%` | `1.43` | `+3.29` | `+5.2% / PF 1.42` | `+6.7% / PF 1.43` |
| **`D7→30d BTCH SL+75%`** | `73%` | **`0 / 74`** | **`+7.73% / +19.2%`** | **`1.58`** | **`+3.91`** | `+6.0% / PF 1.47` | `+11.3% / PF 1.77` |
| `D7→30d BTCH NO-SL TP-55%` | `74%` | `58 / 0` | `+6.76% / +19.4%` | `1.45` | `+3.49` | `+5.2% / PF 1.37` | `+10.0% / PF 1.61` |
| **`D7→60d BTCH SL+75%`** | `70%` | **`0 / 102`** | **`+12.19% / +28.1%`** | **`1.76`** | **`+4.81`** | **`+11.7% / PF 1.76`** | **`+13.2% / PF 1.75`** |
| **`D14→60d BTCH SL+75%`** | **`71%`** | **`0 / 91`** | **`+12.70% / +27.4%`** | **`1.90`** | **`+4.73`** | **`+13.2% / PF 2.02`** | **`+11.8% / PF 1.71`** |
| `D14→90d BTCH NO-SL` (`liq90`) | `70%` | `101 / 0` | `+10.86% / +31.0%` | `1.53` | `+2.85` | `+13.1% / PF 1.70` | `+6.6% / PF 1.27` |
| `WATCH -25% (d1–14)→60d BTCH NO-SL` | `73%` | `73 / 0` | `+10.46% / +32.2%` | `1.52` | `+3.47` | `+10.9% / PF 1.58` | `+9.7% / PF 1.44` |

- **Why `SL+75%` works on `L1` (opposite of `C3`!):** Shorting VC/airdrop hype faces **uncapped** right-tail outliers (`CFGUSDT -117%`, `LAYERUSDT -115%`, `VIRTUALUSDT -111%`, `MOVEUSDT -109%`, `EVAAUSDT -109%`, `SPXUSDT -108%`). Cutting at **`SL+75%`** eliminates **`100%` of liquidations** and preserves `+2.3%` extra mean return per trade! *(Tighter `SL+50%` gets stopped `124` times and cuts return.)*
- **Slippage Stress (`D7→30d BTCH liq90`):** Profitable even at **`3.00%` RT** (`+3.37%, med +16.7%, PF 1.21, 72% WR`)!

### 5.3 Counter-Intuitive Launch-Week Signal Filter (Coin Selection Refactor)

| Launch-Week Cohort (inside `D7→30d BTCH liq90`) | `n` (`W%`) | Mean / Med | **PF** | `dT` | `2021–24` | `2025–26` |
|---|---:|---:|---:|---:|---|---|
| `Low-Cap Launch (qv < $50M/d)` | `112` (`71%`) | `+4.61% / +16.8%` | `1.38` | `+1.25` | `+2.5% / PF 1.22` | `+10.9% / PF 1.81` |
| `Mega Hype Launch (qv >= $50M/d)` | `330` (`75%`) | `+6.29% / +21.8%` | `1.38` | `+2.26` | `+5.5% / PF 1.36` | `+7.7% / PF 1.41` |
| `First 7d Pumped (r7 > 0%)` | `155` (`72%`) | `+3.56% / +19.8%` | `1.20` | `+1.17` | `+0.5% / PF 1.02` | `+9.7% / PF 1.59` |
| **`First 7d Dumped (r7 <= 0%)`** | `287` (`75%`) | **`+7.11% / +19.0%`** | **`1.51`** | **`+2.60`** | `+6.9% / PF 1.58` | `+7.5% / PF 1.41` |
| `Launch Fund > 0%` *(crowded longs)* | `212` (`69%`) | `+0.79% / +16.8%` | `1.04` | `+0.72` | `+2.8% / PF 1.18` | **`-12.7% / PF 0.59`** |
| **`Launch Fund <= 0%`** *(perps < spot)* | **`230` (`78%`)** | **`+10.55% / +22.2%`** | **`1.79`** | **`+2.73`** | **`+7.8% / PF 1.66`** | **`+13.1% / PF 1.90`** |

> **Economic Explanation:** Positive funding in launch week signals **genuine aggressive spot/perp demand** (`VIRTUAL`, `SPX`). Negative/zero funding signals **structural perpetual hedging & airdrop/VC selling pressure** — the exact coins that bleed for 60 days! *(Because this filter was observed in LC-3, track **both** unfiltered `L1B` and filtered `L1C` forward in paper mode.)*

---

## 6. Exact Daily Mark-to-Market Equity Curves & The Grand 3-Sleeve Trinity (`2021–2026`)

> **Zero smoothing:** Every open `L1` short + `BTC` hedge leg marked daily at `00:00 UTC`. `SL+75%` modeled with a conservative **`+5%` gap-through slippage penalty (`+80%` fill loss)**. `maxOpen = 20` strict concurrency cap.

### 6.1 Standalone `L1` Portfolios (Exact Daily MTM)

| Config (`0.5×` = max `20 × 2.5%` equity budget) | Taken / Skip / Stops | `$10k` → End | CAGR | MaxDD | `MaxUW` | `SR` | `DSR450` | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `L1A: D7→60d SL80gap (0.5×)` | `361 / 81 / 80` | `$21,011` | `13.2%` | `20.9%` | `374d` | `0.71` | `10.1%` | `+2/+5/+16/+26/+40/-4%` |
| `L1B: D14→60d SL80gap (0.5×)` | `357 / 85 / 70` | `$20,928` | `13.1%` | `23.4%` | `551d` | `0.72` | `10.3%` | `+3/+6/+16/+25/+40/-5%` |
| `L1B: D14→60d SL80gap (1.0×)` | `357 / 85 / 70` | `$34,460` | `23.0%` | `42.3%` | `551d` | `0.72` | `10.3%` | `+1/+12/+30/+47/+77/-10%` |
| **`L1C: D14→60d Fund<=0% (0.5×)`** | `196 / 34 / 36` | `$18,704` | `11.0%` | **`20.4%`** | **`332d`** | **`0.87`** | `18.9%` | **`+4/+4/+3/+12/+45/+4%`** |
| `L1B STRESS RT=2.00% (0.5×)` | `357 / 85 / 70` | `$18,306` | `10.6%` | `24.3%` | `551d` | `0.61` | `6.2%` | `+1/+5/+12/+21/+35/-6%` |
| `L1W: WATCH-25%→60d (0.5×)` | `313 / 43 / 82` | `$16,489` | `8.7%` | `23.1%` | `657d` | `0.53` | `4.2%` | `+4/+0/+18/+10/+18/+2%` |

### 6.2 Pairwise Daily Correlations — Near-Exact Zero!
- `ρ(C3 Cascade, T1 Trend)` = **`-0.0207`**
- `ρ(C3 Cascade, L1B NewList)` = **`+0.0197`**
- `ρ(T1 Trend, L1B NewList)` = **`+0.0019`**
- `ρ(C3 Cascade, L1C Fund<=0%)` = **`+0.0096`**

### 6.3 Grand 3-Sleeve Portfolio (`C3` + `T1` + `L1`, `2021–2026`)
*(Note on gross notional: `TRI <= 1.0×` allocates `1/3` equity budget each — `0.333× C3 + 0.333× T1 + 0.333× L1`. Because `L1` pairs each short with a `1:1` long `BTC` hedge, peak **equity margin budget = `1.00×`** and peak **gross notional = `1.33×`**.)*

| Portfolio | `$10k` → End | CAGR | **MaxDD** | **Calmar** | `MaxUW` | **`SR`** | **`DSR450 / 500`** | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `DUAL: C3(0.5×) + 0.5× T1` | `$71,377` | `38.9%` | `19.2%` | `2.02` | `219d` | `1.54` | `80.2% / 79.2%` | `+111/+4/+32/+64/+39/+10%` |
| **`TRI 1/3 EqBudget (L1B unfilt.)`** | `$64,272` | `36.5%` | **`18.2%`** | `2.00` | `372d` | **`1.62`** | **`84.4% / 83.6%`** | **`+70/+8/+33/+63/+57/+3%`** |
| **`TRI 1/3 EqBudget (L1C F<=0%)`** | **`$58,887`** | **`34.5%`** | **`13.1%`** | **`2.63`** | **`211d`** | **`1.77`** | **`92.8% / 92.3%`** | **`+70/+6/+22/+51/+61/+9%`** |
| `TRI Balanced (<=1.16×, L1B)` | `$106,000` | `48.3%` | `22.1%` | `2.19` | `372d` | `1.63` | `86.3% / 85.5%` | `+105/+11/+38/+86/+72/+5%` |
| `TRI Stacked (<=1.50×, L1B)` | `$148,714` | `57.0%` | `26.5%` | `2.15` | `372d` | `1.62` | `84.4% / 83.6%` | `+116/+10/+52/+104/+93/+4%` |

### 6.4 `10,000`-Iteration Circular Block Bootstrap (`block = 7d`)

| Portfolio | `6Y Ret P5 / Med / P95` | **`P(Loss)`** | `DD Med / P95` | `SR P5 / Med` |
|---|---|---:|---|---|
| `L1B D14→60d (0.5×)` alone | `-5.6% / +109.7% / +358.0%` | `6.41%` | `29.2% / 48.0%` | `0.05 / 0.72` |
| `DUAL C3 + 0.5× T1` | `+189.7% / +616.4% / +1,680.6%` | `0.01%` | `20.8% / 34.1%` | `0.93 / 1.56` |
| **`TRI 1/3 EqBudget (L1B)`** | **`+213.1% / +544.8% / +1,250.9%`** | **`0.00%`** | **`17.6% / 27.6%`** | **`1.05 / 1.63`** |
| **`TRI 1/3 EqBudget (L1C F<=0%)`** | **`+206.0% / +491.2% / +1,062.3%`** | **`0.00%`** | **`14.7% / 23.3%`** | **`1.19 / 1.78`** |

---

## 7. Engineering Blueprint & Roadmap (`shadowWalletNewList.js` — Ready to Build on Approval)

> **Not yet built in production** — waiting for your sign-off so we keep live wallets strictly clean.

1. **New Isolated Module (`src/backtest/shadowWalletNewList.js`, store: `data/paper_trades_wallet_newlist.json`):**
   - **Auto-discovery:** Poll Binance `exchangeInfo` (`onboardDate`, fallback to `MEXC` listing metadata when `HTTP 451` geo-blocks Binance!). Track any perp with `coinAgeDays ∈ [1, 14]` in a `watchlist`.
   - **Three isolated paper sub-books (`$10,000` each, `max 20` open, `2.5%` equity/coin = `0.5×` max):**
     - **`L1B` (Primary, zero extra filters):** Enter SHORT at **Day `14`**, pair with `1:1` long `BTC` hedge, **`SL+75%`** catastrophe stop (exchange-native stop-market order in live), **`60d`** time exit.
     - **`L1C` (Challenger, launch-funding gated):** Identical to `L1B`, **only** enters if `avgFunding(day 0..14) <= 0%`.
     - **`L1W` (Watchlist challenger):** Arms during Day `1..14`, enters only when `close <= postListPeak * 0.75` (`-25%` breakdown), `60d` hold, `SL+75%`.
   - **API & UI:** `GET /api/paper/newlist`, minimal `Wallet L1 (NewList)` tab showing watchlist countdown (`Day X / 14`), launch funding %, live `SL+75%` buffer, and `Grand Trinity (C3 + T1 + L1B)` combined preview KPI.
2. **Pre-Registered Live Kill-Switches (Stage 0 → Stage 1):**
   - Accumulate **`>= 20` live forward closed `L1` listings** (`~2–3` months during active Binance launch cycles) before risking any real capital.
   - Verify realized SL gap-fill `<= +85%` (vs. modeled `+80%`) and RT slip `<= 0.75%`.
   - **Hard pause:** If `L1` standalone DD exceeds `25%`, or `>= 4` consecutive listings stop out at `+75%`, or Binance changes perp listing margin/borrow rules.
3. **Why This Completes `token-scanner`:**
   - **Sleeve 1 (`C3`):** Panic Liquidity Buyer (`77.9%` alt-vs-`BTC` dislocation rebound, all-weather).
   - **Sleeve 2 (`T1`):** Cash-Gated Major Trend (`Liquid-10 > SMA(50) Vol25%`, zero winter bleed).
   - **Sleeve 3 (`L1`):** Low-Cap New-Listing Decay Short (`BTC`-hedged, `SL+75%`, harvests VC/airdrop unlock dilution).
   - **All three have `|ρ| <= 0.02`, zero cross-redundancy, and zero reliance on broken intraday oscillators!**

---

## 8. Reproducible Script Index
- **LC-1 (Anatomy, Tiers, 24-Factor IC):** [lc_phase1_anatomy_and_ic.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase1_anatomy_and_ic.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2097.log))
- **LC-2 (10 Low-Cap Strategy Families):** [lc_phase2_strategy_families.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase2_strategy_families.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2105.log))
- **LC-3 (Intra-Hour `liq90`, TP/SL, Filters, `F6` Mirror):** [lc_phase3_newlist_audit_and_tpsl.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase3_newlist_audit_and_tpsl.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2112.log))
- **LC-4 (Initial `442`-Listing Daily MTM, Grand Trinity, Bootstrap):** [lc_phase4_portfolio_grand_trinity_6y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase4_portfolio_grand_trinity_6y.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2119.log))
- **LC-5 (Age-Decay Term Structure, 2D Plateau, Hedge Sweep, TP/SL Refactor, Age Factor):** [lc_phase5_killer_audit_and_new_alphas.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase5_killer_audit_and_new_alphas.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2136.log))
- **LC-6 (S3 Discovery & Unseen `2025–2026` Blind Reality Check):** [lc_discover_all_s3_listings.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_discover_all_s3_listings.mjs), [lc_download_unseen_2025_2026_crypto.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_download_unseen_2025_2026_crypto.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2145.log)), [lc_phase6_blind_224_unseen_test.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase6_blind_224_unseen_test.mjs)
- **LC-7 (`697`-Symbol Zero-Survivorship Unified Audit, `575` Unique Listings, `M=600`):** [lc_phase7_true_789_symbol_zero_survivorship.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase7_true_789_symbol_zero_survivorship.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2186.log))
- **LC-7B (Quarter-Controlled `ORIG` vs `UNSEEN` Autopsy, `2021-Q1..2026-Q3`, `C3` Diff):** [lc_phase7b_forensic_autopsy.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase7b_forensic_autopsy.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2194.log))
- **LC-7C (`TACUSDT` Real-Crash Verification, `L1_BASE`, Pre-Registered `Kill4/30d`):** [lc_phase7c_tac_and_l1_base.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/lc_phase7c_tac_and_l1_base.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2201.log))

---

## 9. Addendum — LC-5: `L1` Plateau, Hedge-Ratio Sweep, TP/SL Refactor & Age-Factor Kill-Test (Initial `442` Listings)

*(Recorded before the LC-6/LC-7 zero-survivorship expansion; confirms structural mechanics while flagging why `2025–2026` required full S3 coverage.)*

- **2D Plateau (`entryDay ∈ {1,3,7,14,21,30} × holdDays ∈ {14,30,45,60,90,120}`, `BTCH SL+75%+5gap`):** **`31/36` cells `PF >= 1.30`** (peak `D14→60d: PF 1.77 / +11.7%`; neighbors `D7→60d: 1.64`, `D14→45d: 1.67`, `D14→90d: 1.60`). Not a razor-thin spike.
- **BTC Hedge Ratio Sweep (`D14→60d SL+75%+5gap`):** `0.0×: +7.87% / PF 1.43 (dT=+2.37)` · `0.5×: +9.77% / PF 1.60 (+3.28)` · `1.0×: +11.67% / PF 1.77 (+4.10)` · `1.6×: +13.96% / PF 1.94 (+4.71)` · `2.0×: +15.48% / PF 2.01 (+4.87)` *(over-hedging turns `L1` into a leveraged long `BTC` bet — keep `1.0×` max).*
- **Advanced TP/SL Engine Refactor (`D14→60d BTCH +5gap`):** `SL+60%: +8.40%/PF 1.51` · `SL+75%: +11.67%/PF 1.77` · `SL+90%: +12.02%/PF 1.78` · `TRAIL 30%: +4.47%/PF 1.45` · `TRAIL 45%: +5.61%/PF 1.49` · `PARTIAL -30%→BE: +8.90%/PF 1.70` · `PARTIAL -45%→BE: +10.90%/PF 1.76`. **Trailing/partial TPs cut winners and underperformed simple catastrophe `SL+75%`.**
- **`LaunchFund > 0%` Flip (`D7→30d`):** `SHORT: +2.05%/PF 1.13 (25–26: -9.8%/PF 0.65)` · **`LONG: -7.78%/PF 0.62 (28%W, dT=-3.29)`** — **NOT** longable!
- **Weekly Cross-Sectional `Coin Age` Factor (`LONG >365d Mature − SHORT 7–90d Young`, `227` wks):** **`$10k → $8,969`, `DD 55.9%`, `SR 0.04`, `DSR530 0.1%` (`2026: -30%`)** — **KILLED**.

---

## 10. Addendum — LC-6 & LC-7: Full `697`-Symbol Zero-Survivorship Audit & Regime Autopsy (`2021–2026`, `M_total = 600`)

### 10.1 Exact Dataset Hygiene & S3 Reconciliation
- Discovered **`935`** USDT-M perp prefixes on `data.binance.vision` S3 (`232` non-crypto stocks/ETFs/metals/FX excluded; `4` non-ASCII tickers skipped). Downloaded **`224`** missing crypto perp `1h` + dynamic `fundingRate` histories (`3,424` kline zips + `3,112` funding zips).
- Deduplicating against `H1 2025` zips revealed **`95` overlapping symbols**, yielding **`697` strictly unique symbols** (`ORIG = 568`, **`UNSEEN = 129`**; mid-year active: `2021: 115`, `2022: 141`, `2023: 194`, `2024: 279`, `2025: 217`, **`2026: 382`**), **`702`** funding histories (`1` conflicting same-hour overwrite), and **`575` unique real listings** (`2021: 45, 2022: 26, 2023: 97, 2024: 129, 2025: 226, 2026: 52`).
- **Real-data check on all `4` `>5×` single-hour jumps in `UNSEEN`:** Verified **100% genuine high-volume Binance crashes/rebounds**, zero corrupt prints (`TACUSDT 2026-07-07`: `$75.13M/hr` `0.0503→0.0057`; `MUSDT 2026-06-25`: `$17.75M/hr` `2.67→0.46`; `CUDISUSDT 2025-11-04`: `$104.95M/hr` `0.333→0.059`; `ARIAUSDT 2026-04-09`: `$177.95M/hr` `0.706→0.124`).

### 10.2 `C1` & `C3` Zero-Survivorship Certification (`568` → `697` Symbols!)

| Book | `568 ORIG` | **`697 ALL` (Zero `2025–26` Survivorship)** | `696` excl. `TACUSDT` |
|---|---|---|---|
| `C1 DROP50 h48` | `84 ep, PF 2.17, $30,851, DD 25.7%, SR 1.04` | `84 ep, PF 2.16, $30,244, DD 25.7%, SR 1.02` (`25:+22%, 26:+11%`) | — |
| **`C3 LIQ20 h96`** | `72 ep, PF 2.80, $46,808, DD 15.4%, SR 1.27` | **`72 ep, PF 2.76, $46,958, DD 15.4%, SR 1.28` (`25:+21%, 26:+11%`)** | **`$43,441, DD 15.4%, SR 1.22` (`26:+3%`)** |

- `gapCheck=true` and `gapCheck=false` were **bit-for-bit identical** (`$46,958 / PF 2.76 / 72 ep`).
- `TACUSDT` (`+225.8%` real rebound `2026-08-23..27` on `$22.6M/hr` volume) drove `+6.67%` of `2026`'s `+11%` episode return — even removing it entirely leaves **`C3` green `6/6` years (`2026: +3%`, `DD 15.4%`, `Calm 1.80`)**.

### 10.3 `LC-6` Reality Check & `LC-7B` Forensic Autopsy — Why `L1B` Fell in `2025–2026`
- Initial `LC-6` test on the `220` downloaded `2025–26` listings immediately flagged trouble: `L1B` fell to **`+1.69% / PF 1.08 / dT=+0.11`** (`MTM 0.5×: $11,071, DD 31.5%, SR 0.34`), while `L1W` collapsed to `-0.84%/PF 0.97` (**KILLED**).
- **Unified `575`-Listing Zero-Survivorship Results (`0.50%` RT, `SL+75%+5gap`):**

| Rule (`n = 575` unless noted) | `W%` | SLs / Liqs | Mean / Med | **PF** | `dT` | `2021–24` | `2025` | `2026` |
|---|---:|---:|---:|---:|---:|---|---|---|
| `D7→30d Unhedged NO-SL` | `66%` | `0 / 89` | `+0.96% / +14.6%` | `1.05` | `+0.66` | `+0.3%` | `+3.8%` | `-7.4%` |
| `D7→30d BTCH SL+75%+5gap` | `69%` | `108 / 0` | `+3.66% / +17.1%` | `1.23` | `+1.93` | `+5.2%` | `+5.0%` | `-10.6%` |
| `L1A: D7→60d BTCH SL+75%+5gap` | `67%` | `147 / 0` | `+6.20% / +24.5%` | `1.31` | `+2.68` | `+10.5%` | `+2.7%` | `-3.2%` |
| **`L1B: D14→60d BTCH SL+75%+5gap`** | `67%` | `138 / 0` | `+6.26% / +23.6%` | `1.34` | `+2.55` | **`+12.1% / PF 1.87`** | **`+1.2% / PF 1.05`** | **`-3.3% / PF 0.87`** |
| `L1C: D14→60d f7d<=0%` (`n=272`) | `69%` | `59 / 0` | `+7.58% / +25.9%` | `1.44` | `+2.04` | `+11.4% / PF 1.84` | **`+7.1% / PF 1.39`** | `-3.3% / PF 0.87` |
| `L1W: WATCH -25%→60d` (`n=475`) | `64%` | `142 / 0` | `+2.93% / +22.7%` | `1.12` | `+1.05` | `+11.0%` | `-5.2%` | `+1.5%` |

- **Quarter-Controlled Autopsy — *NOT* Survivorship Bias, It Was the `2025-Q3 → 2026-Q2` Perp-Squeeze Regime!**
  - `2025-Q3`: `ORIG (n=20): SL=50%, mu=-24.4%` vs `UNSEEN (n=39): SL=46%, mu=-19.1%` (**identical!**)
  - `2025-Q4`: `ORIG (n=30): SL=23%, mu=+0.2%` vs `UNSEEN (n=35): SL=31%, mu=-9.1%`
  - `2026-Q1`: `ORIG (n=8): -1.1%` vs `UNSEEN (n=18): -11.6%` · `2026-Q2`: `ORIG (n=4): -40.7%` vs `UNSEEN (n=13): -8.5%`
  - **`2026-Q3` rebound:** `ALL (n=13): SL=15%, mu=+23.6%` (`f7d<=+0.21%: +33.5%`, `UNSEEN n=11: +32.1%`!).
  - **`SL+75%` was NOT wick-hunted:** Of `138` stopped listings (`24.0%`), **`90/138` (`65.2%`) stayed above entry at Day 60** (mean D60 alt-only return **`-68.5%`**: `MUSDT -477%`, `VELVET -238%`, `NAORIS -192%`). `SL+75%` beat `NO-SL` (`PF 1.34` vs `1.28`) with `0` liquidations vs `89`.
- **Age-Decay Term Structure (`ALL 575`):** `1→7d: +2.07% (PF 1.18, 3/3 periods green)` · `7→14d: +1.09% (1.12)` · `14→30d: +0.55% (1.05, 26:-9.2%)` · `30→60d: +2.51% (1.17, 3/3 periods green)` · `60→90d: +1.23% (1.09)` · **`90→180d: -4.95% (PF 0.80, 25:-10.8%, 26:-12.5%)`**.
- **Failed Sub-Hypotheses (Killed Honestly):**
  - `H1` Negative-funding exit (`rolling24h <= -0.5% / -1.0%`): `PF 1.26 / 1.34` (zero edge over plain `L1B`).
  - `H5` Dynamic `BTC > SMA(50)` hedge: `$15,857, SR 0.44` (worse than static `1.0×`: `$18,513, SR 0.58`).
  - Extreme Negative-Funding Squeeze **LONG** (`697` syms, `7d` CD, `0.40%` RT): `NegF24 <= -2.0% h=48h` → `n=1,019, 38%W, avgF=+4.69%, mu=+1.31%, med=-3.43%, PF 1.17, dT=+0.66` (noise).

### 10.4 The Inverted-U Funding Discovery (`f7d <= +0.21%` Default Rate) & Final Showdown (`M = 600`)
- **`L1B` by Launch `7d` Cumulative Funding (`n = 575`):**
  - `< -2.0%` *(extreme neg squeeze)*: `n=120, mu=+4.13%, PF 1.22 (25:-0.5%)`
  - `-2.0% .. 0%` *(mild neg)*: `n=152, mu=+10.31%, PF 1.63 (25:+13.4%)`
  - **`0% .. +0.25%` *(Binance default `+0.01%/8h × 21 = +0.21%`!)*:** `n=101, mu=+14.18%, PF 2.11 (25:+15.6%)`
  - **`> +0.25%` *(excess crowded longs = real demand!)*:** `n=202, 61%W, mu=+0.50%, PF 1.02 (25:-14.9%, 26:-5.8%)`
- **Strict `<= 1.0×` Equity Budget Daily MTM Showdown (`697` syms, `2021–2026`, `SL+80%` gap fill, `M = 600`):**

| Portfolio | `$10k` → End | CAGR | **MaxDD** | **Calmar** | **`SR`** | **`DSR600`** | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---:|---:|---|
| `L1B unfilt` alone (`0.5×`) | `$18,344` | `10.7%` | `35.4%` | `0.30` | `0.57` | `4.4%` | `+3/+6/+16/+25/+24/-6%` |
| `L1B + Kill4/30d` alone (`0.5×`) | `$19,350` | `11.7%` | `28.3%` | `0.41` | `0.64` | `6.1%` | `+3/+6/+16/+19/+31/-2%` |
| `L1_BASE (f7d<=+0.21%)` alone (`0.5×`) | `$18,881` | `11.2%` | `18.1%` | `0.62` | `0.76` | `10.7%` | `+5/+5/+3/+16/+43/-0%` |
| `L1_BASE + Kill4/30d` alone (`0.5×`) | `$18,916` | `11.2%` | `18.1%` | `0.62` | `0.77` | `11.0%` | `+5/+5/+3/+15/+43/+1%` |
| **`DUAL: C3 + 0.5× T1` (Benchmark)** | **`$66,645`** | **`37.3%`** | `19.2%` | `1.94` | `1.48` | `72.3%` | `+111/+4/+32/+64/+26/+13%` |
| `TRI 1/3 (L1B unfilt)` | `$56,571` | `33.6%` | `19.7%` | `1.70` | `1.46` | `69.2%` | `+70/+8/+33/+63/+37/+4%` |
| `TRI 1/3 (L1B + Kill4/30d)` | `$58,398` | `34.3%` | `18.2%` | `1.88` | `1.51` | `74.0%` | `+70/+8/+33/+58/+42/+7%` |
| `TRI 1/3 (L1C f7d<=0%)*` | `$55,581` | `33.2%` | `13.1%` | `2.53` | `1.67` | `86.5%` | `+70/+6/+22/+51/+55/+7%` |
| **`TRI 1/3 (L1_BASE f7d<=+0.21%)*`** | `$56,790` | `33.7%` | **`12.2%`** | **`2.76`** | **`1.65`** | **`84.9%`** | **`+71/+7/+23/+55/+50/+9%`** |
| `TRI 1/3 (L1_BASE, excl. TACUSDT)*` | `$53,888` | `32.5%` | `13.0%` | `2.49` | `1.61` | `82.0%` | `+71/+7/+23/+55/+50/+3%` |

- *(`*` Post-hoc funding filter discovered inside `2021–2026` — **MUST** be validated forward in isolated paper mode before risking capital! Pairwise correlations remain near-zero: `ρ(C3,T1)=-0.0156`, `ρ(C3,L1B)=+0.0119`, `ρ(T1,L1B)=+0.0124`, `ρ(C3,L1C)=+0.0315`, `ρ(T1,L1C)=-0.0311`.)*
- **`10,000`-iter Block Bootstrap (`block=7d`, `LC-7`):** `L1B` alone `P(Loss)=12.46%` (`DD Med 34.0% / P95 55.1%`); `L1C` alone `P(Loss)=3.75%` (`DD Med 20.5%`); **`DUAL C3+0.5×T1`: `P(Loss)=0.01%`, `DD Med 21.6% / P95 35.7%`, `SR P5=0.84`**; **`TRI 1/3 (L1C)`: `P(Loss)=0.00%`, `DD Med 15.7% / P95 24.9%`, `SR P5=1.06`**.

### 10.5 Updated Final Verdict & Recommended Action
1. **Production Champion (No Caveats):** **`DUAL (C3 + 0.5× T1)`** — already live in `shadowWalletCascade.js` (`C3`) and `shadowWalletTrend.js` (`T1`), certified on `697` symbols with zero `2025–2026` survivorship and **`6/6` green years even excluding `TACUSDT` (`$61,652, DD 19.2%, SR 1.44`)**.
2. **Low-Cap Verdict:** **Do NOT trade plain unfiltered `L1B` with real money** (`4` straight red quarters `2025-Q3..2026-Q2`, `DD 35.4%`, `P(Loss) 12.5%`). Instead, if you want to keep testing low-caps honestly, build the **isolated paper-only** `shadowWalletNewList.js` running **`L1B + Kill4/30d`**, **`L1_BASE` (`f7d <= +0.21%`)**, and **`L1C` (`f7d <= 0%`)** side-by-side (`L1W` permanently dropped) and require **`>= 20–30` live closed listings** (`2026-Q3` rebound onward) before allocating a single dollar!
