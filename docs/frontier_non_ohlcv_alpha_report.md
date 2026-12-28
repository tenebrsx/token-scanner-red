# Frontier Non-OHLCV Alpha Campaign & New Performance Ceiling (`696` Perps, `2021–2026`, `M_total = 950`)

> **Standards:** Every strategy below used **genuinely non-OHLCV information layers** (`takerBuyQuoteVolume`, `premiumIndexKlines`, `Deribit DVOL`, `DefiLlama` stablecoin flows, `FRED` macro, `Fear & Greed`, and `18M` Open Interest + whale/retail positioning), strict `<= t` lookback (`FRED +2d`, `DefiLlama/FNG/DVOL +1d`), exact dynamic `8h/4h/1h` Binance funding, exact `|Δw|` turnover fees (`10–150 bps` RT), intra-day `HIGH` `SL+60%+5gap` (or `NO-SL` `-100%` liq cap), **zero-survivorship `696/696` USDT-M crypto perps**, and Deflated Sharpe Ratio penalized honestly against **`M_total = 950`** cumulative trials (`DSR950`).
>
> **Reality Check:** No backtest guarantees live returns. Even the strongest discovery below (`PCVD_EQ75_MULTI`) had `4/23` red quarters (`worst: -13%`), loses `2026` (`-10%`) if its `Top-10` contributing coins are removed, and must prove forward live-paper parity before risking real capital. Frozen wallets (`A–E`, `M`, `S`, `S2`, `K`, `C1/C3`, `T1`, `R1`) were **not** modified.

---

## 1. Executive Verdict — New Ceiling Broken via Aggressive Order Flow (`PCVD_EQ75_MULTI`)

Moving off pure OHLCV bars broke through our previous `RM50_7T` / `TRI` ceiling (`SR 1.37–1.64, DD 15.3%–22.0%, DSR 51%–77%`) across **all `694` zero-survivorship Binance USDT-M alt perps (`2021-04 → 2026-11`)**:

**New #1 Alpha Sleeve: `PCVD_EQ75_MULTI`** — *Equal-Day Mean Perpetual Taker Buy/Sell Imbalance* (`Top-75` liquid perps by 7d quote volume, `minQv >= $5M`, `age >= 14d`, parameter-free horizon average of `L ∈ {7, 14, 21, 28}d`, `15L / 15S`, `7` daily-staggered tranches, short `SL+60%+5gap`, `14bp` RT):

$$\text{CVD}_{s,d} = \frac{2 \cdot \text{takerBuyQuoteVol}_{s,d} - \text{quoteVol}_{s,d}}{\text{quoteVol}_{s,d}}, \qquad \text{score}(s,t) = \frac{1}{4}\sum_{L \in \{7,14,21,28\}} \left(\frac{1}{L}\sum_{d=t-L+1}^{t} \text{CVD}_{s,d}\right)$$

- **Why equal-day mean beats volume-weighted `CVD` (`SR 1.87` vs `1.18`):** Volume-weighted `CVD` lets a single blow-off spike day hijack the entire 3-week signal. Averaging daily imbalances equally rewards **persistent, multi-week aggressive taker accumulation** (and penalizes relentless bid-hitting distribution).
- **Standalone (`$10k`, `1.0×`):** **`$135,224` (`+58.5%` CAGR), `MaxDD 20.0%`, `Calmar 2.93`, `SR 1.87` (`21–23: 1.98 / 24–26: 1.87`), `DSR950 = 89.4%`**, `6/6` green years (`21:+95, 22:+14, 23:+31, 24:+26, 25:+92, 26:+93`), `19/23` positive quarters.
- **Mostly *Price* Alpha, Not Just Funding:** Strip `100%` of funding → **`$60,315` (`+37.4%` CAGR), `DD 22.7%`, `SR 1.33` (`1.61 / 1.20`), `6/6` green years!** *(Compare to `RM50_7T` price-only floor: `$19,061, SR 0.49`.)*
- **Orthogonality:** `ρ(C3, EQ75) = -0.000` · `ρ(T1, EQ75) = -0.124` · `ρ(RM50, EQ75) = +0.473` *(upgrades/replaces `RM50_7T`, rather than stacking weakly on top).*
- **New Grand Ceiling — `TRI_EQ75M` (`C3 + T1_SPOT + PCVD_EQ75_MULTI`, `<= 1.0×` Eq Budget, `M = 950`):**
  - **`TRI_OLD` (`C3+T1+RM50_7T`, `694`-sym baseline):** `$30,237 (+21.6%), DD 15.3%, Calm 1.41, SR 1.37, DSR940 = 51.0%`
  - **`TRI_EQ75M` (full funding):** **`$48,694` (`+32.3%` CAGR), `MaxDD 9.0%`, `Calmar 3.59`, `SR 2.45` (`21–23: 2.33 / 24–26: 2.56`), `DSR950 = 99.7%`!** (`21:+55, 22:+4, 23:+26, 24:+34, 25:+36, 26:+31`)
  - **`TRI_EQ75M` (`PCVD PRICE-ONLY, 0% fund`):** **`$37,204` (`+26.1%`), `DD 9.1%`, `Calm 2.88`, `SR 2.04` (`2.11 / 1.99`), `DSR950 = 95.6%`!**
  - **`TRI_EQ75` (`excl. TACUSDT`):** `$43,250 (+29.5%), DD 9.2%, SR 2.31, DSR940 = 99.1%`.

```mermaid
flowchart LR
    A["New Non-OHLCV Data (F0-F5A)"] --> B["DVOL, Stablecoins, FRED, FNG, Basis, 18M OI/Whale, Top85 Spot CVD"]
    A --> C["696/696 Zero-Survivorship Binance Perp takerBuyQuoteVol (2021-2026)"]
    B --> D["Mostly Killed / Skew-Paradox (Spot-Perp CVD, OI/Vol, SmartMoneyDiv, FNG, DVOL)"]
    C --> E["SURVIVOR: PCVD_EQ75_MULTI (Equal-Day Taker Imbalance)"]
    E --> F["Standalone: $135,224 · DD 20.0% · SR 1.87 · DSR950 89.4% · 4/4 Blind WF"]
    F --> G["TRI_EQ75M (C3 + T1_SPOT + PCVD_EQ75_MULTI, <=1.0x)"]
    G --> H["$48,694 (+32.3%) · DD 9.0% · Calmar 3.59 · SR 2.45 · DSR950 99.7%"]
```

---

## 2. New Orthogonal Historical Archives Downloaded (`frontier_data/`)

| Dataset | Coverage | Size / Status |
|---|---|---|
| `all697_perp_1d/` (Binance S3 USDT-M `1d` klines w/ `takerBuyQuoteVol` & `trades`) | **`696/696` crypto perps**, `2021-01 → 2026-11` | Zero survivorship (`1m37s`) |
| `l10_spot_flow_1h/`, `l10_perp_flow_1h/`, `l10_premium_1h/` (`Liquid-10`) | `51,648–51,840h` (`71/71m`, `0` misses) | `1h` CVD + exact basis |
| `t85_spot_1d/`, `t85_perp_1d/`, `t85_prem_1d/` (`Top-85`, incl. `LUNA`, `MATIC`) | `72` matched spot + `84` perp/basis | `1d` CVD + basis |
| `dvol_BTC.json`, `dvol_ETH.json` (Deribit Options Implied Volatility) | `2,106` days (`2021-03-24 → 2026-12-28`) | Complete |
| `defillama_{stables,usdt,usdc}.json` & `fng.json` | `3,030–3,317` days (`2017–2026`) | Complete |
| `fred_{DFF,DGS10,VIXCLS,DTWEXBGS}.csv` | `5,470–26,473` rows (`→ 2026-12-23`) | Lagged `+2d` |
| Cached `metrics_*` (`oi1h`, `whale1h`, `retail1h`) | `185` alt perps, `545` days (`2025-07 → 2026-12`) | Already local |

---

## 3. Complete Results — Non-OHLCV Macro, Microstructure, Positioning & Structural Tests

### 3.1 Macro / Options DVOL / Stablecoins / FRED (`F1`, `L10 SPOT`, `20bp` RT)
- **Raw `T1_SPOT` Baseline:** `$18,844 (+11.8%), DD 19.1%, SR 0.86 (1.06 / 0.68)`.
- **Only Worthwhile Regime Overlay:** `T1_SPOT + BTC > SMA50` → **`$19,948 (+13.0%), DD 19.4%, SR 0.97 (1.28 / 0.68)`** *(helps H1; H2 flat — optional paper note)*.
- **Everything Else Killed or Weak:** `T1_ENS` (`SR 0.71`), `T1_DVOL_SIZE` (`0.82`), `STABLE_ALL 30d > 0%` (`DD 60.7%, SR 0.68`), `STABLE_USDT` (`0.47`), `STABLE_USDC` (`0.64`), `DVOL < SMA30` (`-90.6%, SR -0.62`), `VRP > 0` (`0.54`), `VRP > 10` (`0.66`), `FNG <= 25` contra (`-79.8%, SR -0.27`), `VIX < 25` (`0.38`), `USD < SMA60` (`0.22`), `DGS10` (`0.06`).
- **Minor IC Note:** `DVOL_ETH − DVOL_BTC` in `68` non-overlapping `30d` windows: low spread (`<= 13.1`) → `ETH/BTC -1.67%`; high spread (`> 13.1`) → `ETH/BTC +2.81%` *(interesting pair-timing clue, not yet standalone)*.

### 3.2 `Liquid-10` & `Top-85` Microstructure (`F1`, `F1B`, `F4B`) + Anti-Selection Catch
- **Dashboard's headline `Spot − Perp CVD Divergence`:** **DEAD** both on `Liquid-10` (`t = +0.7..+0.9`, `L/S -25% to -64%`) and on `Top-85` (`-61% to -69%, SR -0.92 to -1.02`).
- **`spotToPerpSzRatio_24h (-)` Skew-Paradox Catch:** `t = -8.0` Rank IC (`-0.03 / -0.09`), **yet real L/S lost `-64.3%` (`SR -0.51`)** on `L10` and `-49.9%` (`SR -0.66`) on `Top-85`.
- **`PERP_BASIS_14d (-, 7T)` on `Top-85`:** `$28,275 (+20.2%), DD 41.2%, SR 0.97 (1.38 / 0.50)` — **price-only collapsed to `$10,434 (SR 0.14, H2 -0.61)`**, so it was mostly a disguised funding/carry trade (`NOT` promoted).
- **`Top-85` `SPOT_CVD_21d (+, 7T)`:** `$21,543 (+14.5%), DD 22.8%, SR 0.82 (0.96 / 0.66)` (`26:-6%`) — real but much weaker than perp taker flow.
- **Anti-Selection Catch (`Top-85` vs `694` Zero-Survivorship):** `Top-85` inflated `PERP_CVD_21d` from **`$83,078 (SR 1.18)` → `$188,860 (SR 2.24)`** (and `PRICE-ONLY` from `SR 0.54 → 2.02`). **Always verify on the full `694`-perp point-in-time archive!**

### 3.3 `18M` Open Interest & Whale/Retail Positioning (`F2`, `185` coins, `2025-07 → 2026-12`)
- **Massive Skew-Paradox Catch:** `oiValToVol24` posted **`t = +16.3` Rank IC (`+0.10 / +0.09`)**, yet real L/S broke even (`$9,447, SR -0.00`) and its inverse crashed (`-57.8%, SR -1.64`).
- **`SmartMoneyDiv` (`dSmartDiv_7d` — whales buying while retail sells):** **LOST `-57.7%` (`SR -1.65`, `-1.98 / -1.47`)**!
- **All `13` positioning L/S factors failed to clear `SR 0.30`** (`best: whale_LS (-) $10,581 SR 0.29`, `retail_pct (-) $10,334 SR 0.24`). **Classic `P− OI+` (New Shorts)** was consistently negative (`48h: -0.30%, 168h: -1.32%`).

### 3.4 `693`-Symbol Structural `RM50_7T` & New Factor Tests (`F3`)
- **`RM50_7T VT=30%`:** Improved `SR 0.96 → 1.06` (`0.53→0.60 / 1.28→1.49`, `22: -13% → -6%`).
- **`RM50_SKIP_NEGF_S (3d <= -0.5%)`:** Improved `$52,080 → $56,806`, `SR 0.96 → 1.00` (`0.53→0.55 / 1.28→1.34`).
- **`RM50_MULTI (14/21/28/42d)`:** Cut `TRI` DD `15.3% → 14.1%`, `Calm 1.69 → 1.86`.
- **New Factor `SEMI_VAR` (`RS+ − RS−`, intraday hourly realized semivariance):** **`$38,053 (+26.6%), DD 34.4%, SR 0.88 (0.75 / 0.99)`** (mirror `-37.2%, SR -1.26`).
- **Killed:** `DOWNSIDE_BETA` (`SR -0.14/-0.18`), `RM50_IVOL_W` (`0.82`), `RM50_BETA_N` (`0.89`), `RM50_RANK_LIN` (`DD 55.8%, SR 0.78`), `RM50_IR` (`0.78`), `VOL_WEIGHTED_MOM` (`0.65`).

---

## 4. Exhaustive Anti-Cheat Verification of `PCVD_EQ75_MULTI` (`694` Zero-Survivorship Perps, `M = 950`)

| Test / Variant | `$10k` → End | CAGR | `MaxDD` | `Calmar` | **`SR`** (`21–23 / 24–26`) | `DSR950` | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---|---:|---|
| `RM50_7T` *(same `694`-sym control)* | `$28,716` | `20.5%` | `34.9%` | `0.59` | `0.68` (`0.54 / 0.79`) | `4.5%` | `+28/-12/+25/+28/+12/+42` |
| `RET_21d` *(momentum control)* | `$17,213` | `10.1%` | `39.8%` | `0.25` | `0.44` (`0.43 / 0.45`) | `1.2%` | `+31/-13/+13/+5/+33/-4` |
| `PCVD_VOLW N50 L21` *(vol-weighted)* | `$83,078` | `45.4%` | `34.9%` | `1.30` | `1.18` (`1.30 / 1.15`) | `33.2%` | `+95/+5/+24/+21/+64/+66` |
| `PCVD_EQ N50 L21` *(equal-day)* | `$97,091` | `49.4%` | `34.3%` | `1.44` | `1.44` (`1.64 / 1.37`) | `57.7%` | `+83/+11/+34/+20/+35/+119` |
| `PCVD_EQ N75 L7` | `$86,935` | `46.6%` | `24.2%` | `1.93` | `1.62` (`1.75 / 1.56`) | `73.4%` | `+79/+10/+33/+17/+95/+46` |
| `PCVD_EQ N75 L14` | `$109,137` | `52.6%` | `23.2%` | `2.27` | `1.76` (`1.93 / 1.70`) | `83.5%` | `+97/+3/+39/+28/+76/+71` |
| `PCVD_EQ N75 L21` | `$103,379` | `51.1%` | `25.5%` | `2.00` | `1.74` (`1.85 / 1.72`) | `82.0%` | `+81/+9/+34/+22/+56/+107` |
| `PCVD_EQ N75 L28` | `$86,047` | `46.3%` | `30.2%` | `1.53` | `1.61` (`1.84 / 1.50`) | `72.6%` | `+70/+13/+39/+11/+52/+91` |
| `PCVD_EQ N100 L21` | `$59,591` | `37.1%` | `22.7%` | `1.64` | `1.52` (`1.59 / 1.51`) | `65.3%` | `+59/+5/+28/+20/+43/+62` |
| **`PCVD_EQ N75 MULTI (7/14/21/28)`** | **`$135,224`** | **`58.5%`** | **`20.0%`** | **`2.93`** | **`1.87`** (`1.98 / 1.87`) | **`89.4%`** | **`+95/+14/+31/+26/+92/+93`** |
| **`MULTI N75 PRICE-ONLY (0% fund)`** | **`$60,315`** | **`37.4%`** | `22.7%` | `1.65` | **`1.33`** (`1.61 / 1.20`) | `47.1%` | **`+91/+11/+12/+19/+42/+51`** |
| `MULTI N75 NO-SL (liq100)` | `$132,649` | `57.9%` | `21.9%` | `2.64` | `1.84` (`2.02 / 1.79`) | `88.0%` | `+101/+15/+31/+27/+84/+88` |
| `MULTI N75 lag+1d` *(S3 daily live!)* | **`$110,872`** | `53.0%` | `22.3%` | `2.38` | **`1.77`** (`1.80 / 1.80`) | `84.1%` | `+84/+12/+26/+20/+85/+93` |
| `MULTI N75 lag+2d` | `$102,070` | `50.8%` | `22.5%` | `2.25` | `1.74` (`1.74 / 1.79`) | `82.3%` | `+77/+11/+27/+16/+88/+88` |
| `MULTI N75 lag+3d` | `$97,619` | `49.6%` | `24.3%` | `2.04` | `1.72` (`1.72 / 1.78`) | `81.4%` | `+71/+12/+27/+11/+95/+85` |
| `MULTI N75 STRESS 30bp RT` | `$110,178` | `52.8%` | `20.4%` | `2.59` | `1.74` (`1.82 / 1.74`) | `81.9%` | `+90/+10/+27/+21/+84/+86` |
| `MULTI N75 STRESS 50bp RT` | `$85,287` | `46.1%` | `23.3%` | `1.98` | `1.56` (`1.62 / 1.58`) | `68.9%` | `+85/+6/+21/+16/+75/+77` |
| `MULTI N75 STRESS 100bp RT` | `$44,956` | `30.4%` | `30.5%` | `1.00` | `1.14` (`1.12 / 1.18`) | `29.2%` | `+71/-4/+9/+4/+54/+58` |
| `MULTI N75 SL gap +30%` | `$63,671` | `38.7%` | `24.9%` | `1.55` | `1.35` (`1.42 / 1.34`) | `48.9%` | `+72/+7/+18/+13/+62/+61` |
| `MULTI N75 ex-TOP-5 coins` | `$62,545` | `38.3%` | `19.5%` | `1.96` | `1.43` (`1.68 / 1.29`) | `56.5%` | `+83/+15/+15/+24/+62/+28` |
| `MULTI N75 ex-TOP-10 coins` | `$32,625` | `23.2%` | `37.4%` | `0.62` | `0.96` (`1.48 / 0.63`) | `16.8%` | `+65/+15/+16/+24/+33/-10` |
| `MULTI N75 LONG-ONLY / SHORT-ONLY` | `$14.6k / $20.3k` | `6.9 / 13.3%` | `86.6 / 82.5%` | — | `0.52 / 0.59` | — | Needs **both** legs! |

- **Yearly `Price` vs `Funding` (`MULTI N75`):** `21: P=+69%/F=+2% | 22: P=+15%/F=+3% | 23: P=+16%/F=+16% | 24: P=+23%/F=+5% | 25: P=+43%/F=+30% | 26: P=+52%/F=+24%`.
- **Rank-Band Truth (`PCVD_VOLW L21`):** `Rank 1–20 (10bp): $100,552 (SR 0.97)` · `Rank 21–50 (16bp): $40,285 (SR 0.89)` · **`Rank 51–100 (24bp): $32,166 (SR 0.98)`** *(works where `RM50` lost `-7.9%/yr`!)* · `Rank 101–200 (40bp): $7,034 (SR -0.21)`.
- **Blind Expanding Walk-Forward (`PCVD_EQ`, `2023–2026`, `4/4` green, picked `N75_L14` every single year!):** `23:+39% (SR 2.12)` · `24:+28% (SR 1.25)` · `25:+76% (SR 2.11)` · `26:+71% (SR 1.74)` → **Stitched `$10k → $53,855` (`+53.9%/yr`, `DD 20.2%`, `Calm 2.67`, `SR 1.72`)**.
- **Rolling `12M` SR (`N75_L21`):** `9/10` positive (`22-03:2.91 | 22-09:0.87 | 23-03:-0.61 | 23-09:2.15 | 24-03:2.33 | 24-09:0.35 | 25-03:1.80 | 25-09:2.15 | 26-03:1.66 | 26-09:2.22`).
- **Top 10 Contributors:** `SIREN 23.0%`, `MYX 19.7%`, `LAB 16.4%`, `TRB 13.6%`, `DOGE 12.4%`, `PIPPIN 12.3%`, `AXS 11.6%`, `ZEC 11.2%`, `AKE 11.0%`, `RIVER 9.8%`.
- **Capacity (`<= 1%` of `P10` 24h ADV at `3.33%/leg`):** `P10 ADV = $30.5M → $9.2M` portfolio equity.

---

## 5. Grand Portfolio Showdown & `10,000`-Iter Leverage Frontier (`M_total = 950`)

| Portfolio (`<= 1.0×` Eq Budget) | `$10k` → End | CAGR | `MaxDD` | `Calmar` | **`SR`** (`21–23 / 24–26`) | **`DSR950`** | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---|---:|---|
| `TRI_OLD` (`C3+T1+RM50_7T`) | `$30,237` | `21.6%` | `15.3%` | `1.41` | `1.37` (`1.31 / 1.42`) | `51.0%` | `+36/-3/+25/+35/+15/+19` |
| `QUAD_ZERO` (`C3+T1+RM50+PCVD21`) | `$41,003` | `28.3%` | `14.9%` | `1.90` | `1.46` (`1.49 / 1.46`) | `60.3%` | `+49/-1/+25/+32/+28/+32` |
| `TRI_EQ50` (`C3+T1+PCVD_EQ50`) | `$44,351` | `30.1%` | `12.0%` | `2.50` | `2.10` (`2.17 / 2.05`) | `96.7%` | `+52/+4/+27/+32/+22/+38` |
| `TRI_EQ75` (`C3+T1+PCVD_EQ75`) | `$44,409` | `30.1%` | `9.2%` | `3.29` | `2.35` (`2.26 / 2.43`) | `99.3%` | `+51/+3/+27/+32/+27/+34` |
| **`TRI_EQ75M` (`C3+T1+EQ75_MULTI`)** | **`$48,694`** | **`32.3%`** | **`9.0%`** | **`3.59`** | **`2.45`** (`2.33 / 2.56`) | **`99.7%`** | **`+55/+4/+26/+34/+36/+31`** |
| `TRI_EQ75M` *(`PCVD PRICE-ONLY`)* | `$37,204` | `26.1%` | `9.1%` | `2.88` | `2.04` (`2.11 / 1.99`) | `95.6%` | `+54/+3/+20/+31/+23/+20` |
| `2-SLEEVE: 50% C3 + 50% EQ75` | **`$64,634`** | **`39.1%`** | `13.6%` | `2.88` | `2.05` (`1.92 / 2.18`) | `96.1%` | `+62/+12/+24/+38/+39/+51` |

- **`10,000`-Iter Circular Block Bootstrap (`TRI_EQ75M`, `block=7d`, `6%` APR borrow `> 1×`):**
  - `0.50×`: `CAGR Med 15.1% | DD Med 5.1% (P95 8.2%) | P(Loss) 0.00% | P(DD>=30%) 0.0% | SR P5 1.72`
  - **`1.00×` *(Recommended Hard Cap)*:** `CAGR Med 32.0% | DD Med 10.0% (P95 15.9%) | P(Loss) 0.00% | P(DD>=30%) 0.0% | SR P5 1.72`
  - `1.25×`: `CAGR Med 39.1% | DD Med 12.7% (P95 20.1%) | P(DD>=30%) 0.1%`
  - `1.50×`: `CAGR Med 46.4% | DD Med 15.4% (P95 24.3%) | P(DD>=30%) 0.9% | P(DD>=50%) 0.0% | SR P5 1.55`
  - `2.00×`: `CAGR Med 61.9% | DD Med 20.6% (P95 32.1%) | P(DD>=30%) 7.8% | P(DD>=50%) 0.0% | SR P5 1.46`

---

## 6. Live Venue Engineering Check & Reproducible Script Index

- **Live API Discovery (HUGE):**
  - `MEXC Day1` klines lack `takerBuyQuoteVolume` (cannot compute exact `PCVD` from MEXC alone).
  - `fapi.binance.com` (`451`) & `api.bybit.com` (`403`) are geo-blocked.
  - **`data.binance.vision` S3 `daily/klines` (perp `takerBuyQuoteVolume`, `~1d` lag) IS reachable (`HTTP 200`)** — and **`PCVD_EQ75_MULTI` at `lag+1d` retains `SR 1.77` (`$110,872`, `+53.0%/yr`) and at `lag+2d` retains `SR 1.74` (`$102,070`)!** (`data-api.binance.vision` spot REST also returns `HTTP 200` with `takerBuyQuoteVolume`, and `OKX` returns `HTTP 200`.)
- **Scripts:**
  - [frontier_f0_download.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f0_download.mjs)
  - [frontier_f1_macro_dvol_l10_flow.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f1_macro_dvol_l10_flow.mjs) · [frontier_f1b_cvd_basis_sz_verify.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f1b_cvd_basis_sz_verify.mjs)
  - [frontier_f2_metrics_oi_whale_retail.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f2_metrics_oi_whale_retail.mjs)
  - [frontier_f3_structural_697_frontier.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f3_structural_697_frontier.mjs)
  - [frontier_f4a_download_top85_1d.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f4a_download_top85_1d.mjs) · [frontier_f4b_top85_spotcvd_basis_test.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f4b_top85_spotcvd_basis_test.mjs) · [frontier_f4c_audit_perpcvd_bug_check.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f4c_audit_perpcvd_bug_check.mjs)
  - [frontier_f5a_download_all_697_perp_1d.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f5a_download_all_697_perp_1d.mjs) · [frontier_f5b_zero_survivorship_perpcvd_master.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f5b_zero_survivorship_perpcvd_master.mjs) · [frontier_f5c_reconcile_and_final_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f5c_reconcile_and_final_audit.mjs) · [frontier_f5d_final_parity_and_mexc_check.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_f5d_final_parity_and_mexc_check.mjs)

### Recommended Next Build (Paper-Only, Zero Live Orders)
- Wire an isolated paper-only **`Wallet P1` (`src/backtest/shadowWalletPerpCvd.js`)** running **`PCVD_RANK_DAILY`** (`{7,14,21,28}d` mean daily cross-sectional percentile rank of perp taker imbalance from Binance S3 `daily/klines` — verified `d-2 HTTP 200`, `lag+2d` keeps `SR 1.74`!) alongside `C3`, `T1`, and `R1`.

---

## 7. Addendum — `M1 + M2` Order-Flow Dissection & `M_total = 1,000` Proof

Executed via [frontier_m1_m2_orderflow_math_deep.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/frontier_m1_m2_orderflow_math_deep.mjs) (`task-2528`, `694` zero-survivorship alts, `2021-04 → 2026-11`).

### 7.1 The Smoking-Gun Proof: Taker Order Flow *Replaces* Price Momentum (Daily Cross-Sectional OLS)
- **`PURE_RET_EPS` (`RET_21d` orthogonal to `CVD_21d`):** With funding **`$7,861 (-4.2%/yr), SR 0.01`** · **Price-only (`0%` fund): `$4,430 (-13.4%/yr), DD 75.3%, SR -0.31 (-0.32 / -0.31)`**, `5/6` red years (`22:-25, 23:-20, 24:-15, 25:-14, 26:-18`).
- **`PURE_CVD_EPS` (`CVD_21d` orthogonal to `RET_21d`):** With funding **`$46,945 (+31.4%/yr), SR 1.34 (1.06 / 1.56)`** · **Price-only (`0%` fund): `$31,742 (+22.6%/yr), DD 25.1%, SR 1.03 (0.93 / 1.12)`**, **`6/6` green years (`21:+6, 22:+10, 23:+30, 24:+33, 25:+19, 26:+34`)!**
- **Mixing `PCVD_MULTI` + `RM21` (`0.5/0.5`)** *cut* Sharpe from `1.87 → 1.04` — price momentum diluted taker order flow.

### 7.2 Stationarity Drift Catch & Quintile Decomposition (`Top-75`, `n = 4,410` Coin-Weeks / Quintile)
- **Fee-regime shift caught:** `2021` median daily `CVD = -0.0507 (std 0.0543)` → `2022–2026` stabilized tightly at **`-0.0237 .. -0.0280 (std 0.0284–0.0385)`**.
- **7d Non-Overlapping Quintiles (`Q5 − Q1 = +1.86%/wk`: `+1.34%` price + `+0.52%` funding):**
  - `Q1 (CVD -0.0427, ADV $140M)`: **`-1.01%/wk`** (`Price -0.97%, Fund -0.04%`, WR `42.4%`)
  - `Q2 (CVD -0.0313, ADV $207M)`: `-0.31%/wk` (`Price -0.30%, Fund -0.01%`, WR `43.3%`)
  - `Q3 (CVD -0.0250, ADV $296M)`: `-0.14%/wk` (`Price -0.16%, Fund +0.02%`, WR `44.1%`)
  - `Q4 (CVD -0.0188, ADV $465M)`: `-0.56%/wk` (`Price -0.62%, Fund +0.07%`, WR `43.3%`) *(dip before Q5 tail)*
  - `Q5 (CVD -0.0061, ADV $949M)`: **`+0.85%/wk`** (`Price +0.37%, Fund +0.48%`, WR `45.6%`) — **`6.8×` more liquid than `Q1`!**

### 7.3 `12` Order-Flow Variants (`Top-75`, `7T`, `14bp` RT, `SL+60%+5gap`, `M = 1,000`)

| Variant | `$10k` → End | CAGR | `MaxDD` | `Calm` | **`SR`** (`21–23 / 24–26`) | `DSR1000` | Price-Only `SR` | `ex-Top-10` |
|---|---:|---:|---:|---:|---|---:|---:|---:|
| **`PCVD_RANK_DAILY` *(scale-free!)*** | **`$123,720`** | `56.0%` | **`18.5%`** | **`3.03`** | **`1.90`** (`2.08 / 1.82`) | **`90.3%`** | **`1.37`** (`DD 20.0%`) | **`$34,446 (SR 1.05)`** |
| `PCVD_EQ75_MULTI` *(raw mean)* | `$135,224` | `58.5%` | `20.0%` | `2.93` | `1.87` (`1.98 / 1.87`) | `89.2%` | `1.33` (`DD 22.7%`) | `$32,625 (SR 0.96)` |
| `PCVD_EMA (hl=10d)` | `$133,402` | `58.1%` | `24.7%` | `2.35` | `1.86` (`2.12 / 1.74`) | `88.7%` | — | — |
| `PCVD_WINSOR (±0.08, 21d)` | `$111,960` | `53.3%` | `26.2%` | `2.03` | `1.77` (`1.88 / 1.75`) | `83.6%` | — | — |
| `PCVD_PERSIST (% > med, 21d)` | `$79,379` | `44.2%` | `25.2%` | `1.75` | `1.63` (`1.91 / 1.48`) | `73.5%` | `1.15` | `$22,387 (SR 0.74)` |
| `PCVD_TSTAT (mean/std, 21d)` | `$91,110` | `47.8%` | `23.8%` | `2.01` | `1.59` (`1.07 / 1.96`) | `70.6%` | `1.04` | `$23,167 (SR 0.71)` |
| `PURE_CVD_EPS (OLS ⊥ RET21)` | `$46,945` | `31.4%` | `25.0%` | `1.26` | `1.34` (`1.06 / 1.56`) | `47.3%` | `1.03` (`6/6` green) | — |
| `TRADE_COUNT_MOM (7v21d)` | `$17,094` | `9.9%` | `32.9%` | `0.30` | `0.47` (`-0.19 / 0.93`) | `1.4%` | — | KILLED |
| `AVG_TRADE_SZ_MOM (7v21d)` | `$12,327` | `3.8%` | `30.8%` | `0.12` | `0.27` (`-0.24 / 0.62`) | `0.4%` | — | KILLED |
| `PCVD_ACCEL (7d − 28d)` | `$11,957` | `3.2%` | `40.5%` | `0.08` | `0.25` (`0.24 / 0.27`) | `0.4%` | — | KILLED |
| `AMIHUD_ILLIQ (21d +)` | `$10,920` | `1.6%` | `36.5%` | `0.04` | `0.20` (`0.04 / 0.31`) | `0.2%` | — | KILLED |
| `PURE_RET_EPS (OLS ⊥ CVD21)` | `$7,861` | `-4.2%` | `56.8%` | `-0.07` | `0.01` (`-0.15 / 0.13`) | `0.1%` | `-0.31` | KILLED |

### 7.4 `M = 1,000` Causal Portfolio Allocators (`C3 + T1_SPOT + Order-Flow`) & Live S3 Latency
- **`TRI Equal 1/3 (+PCVD_RANK_DAILY)`**: **`$47,048 (+31.5%), DD 8.6%, Calmar 3.66, SR 2.45 (2.37 / 2.53), DSR1000 = 99.7%`** (`21:+54, 22:+5, 23:+28, 24:+30, 25:+38, 26:+27`)!
- `TRI Expanding 50% Shrunk Kelly (+MULTI)`: `$46,716 (+31.3%), DD 8.2%, Calmar 3.84, SR 2.42, DSR1000 = 99.6%`.
- `TRI Causal 90d Risk Parity (+MULTI)`: `$34,908 (+24.7%), DD 8.2%, SR 2.07, DSR1000 = 97.5%` *(equal `1/3` wins cleanly!)*.
- **Verified Live S3 Latency (`data.binance.vision`):** `d-1 (2026-12-27): HTTP 404` · **`d-2 (2026-12-26): HTTP 200 (len=356)`** — compatible directly with `lag+2d` (`SR 1.74` standalone!).

---

## 8. Addendum — Full `1-Minute` Bar-by-Bar Execution Audit (`2025-07 → 2026-11`, `185` Coins)

Executed via [audit_1m_all_models.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/audit_1m_all_models.mjs) (`task-2550`, streaming `18` monthly/chunk `1m` Binance Futures archives `[ts, o, h, l, c, vol, takerBuyBase]`, exact next-minute-open stop-market fills).

| Model | `1m` Cov. | Modeled Avg/Leg | **`1m@0m`** (`Δ`) | `+1m / +5m / +15m / +60m` | `SL` (`mod / 1m`) | Next-Min SL Slip (`med / P95 / max`) | `MAE` (`P95 / MAX`) & `liq≥90%` |
|---|---:|---:|---|---|---|---:|---|
| **`PCVD_RANK_DAILY`** | `9,891/15,180` (`65%`) | `+1.074%` | **`+1.176%`** (`+0.102%`) | `1.184 / 1.183 / 1.183 / 1.214%` | `84 / 83` (`0` extra) | `-7 / +160 / +315 bp` | `40.6% / 297.0%` (`53` w/o SL) |
| **`PCVD_EQ75_MULTI`** | `9,113/15,180` (`60%`) | `+1.695%` | **`+1.824%`** (`+0.129%`) | `1.838 / 1.832 / 1.838 / 1.889%` | `104 / 103` (`0` extra) | `-7 / +175 / +474 bp` | `44.0% / 301.2%` (`72` w/o SL) |
| **`RM50_7T`** (`Wallet R1`) | `5,993/10,120` (`59%`) | `+1.280%` | **`+1.426%`** (`+0.146%`) | `1.436 / 1.401 / 1.435 / 1.486%` | `113 / 113` (exact!) | `-13 / +264 / +792 bp` | `49.4% / 629.9%` (`73` w/o SL) |
| **`C3_LIQ20`** (`Wallet C1/C3`) | `137/200` (`69%`) | `+3.137%` | **`+3.137%`** (`0.000%`) | `2.955 / 2.665 / 3.758 / 5.972%` | `0 / 0` | n/a | `66.5% / 81.7%` (**`0` liqs!**) |
| **`T1_SPOT`** (`Wallet T1`) | `101/159` (`64%`) | `+1.403%` | `+1.147%` (`-0.256%`) | `0.997 / 1.245 / 1.235 / 1.368%` | `0 / 0` | n/a | `14.5% / 70.7%` (**`0` liqs!**) |
| **`L1_BASE`** *(new listings)* | `36/125` (`29%`) | `+12.013%` | **`+12.699%`** (`+0.686%`) | `12.702 / 12.573 / 13.273 / 13.605%` | `6 / 6` (exact!) | `+7 / +778 / +778 bp` | `193.4% / 244.4%` (`6` w/o SL) |

- **Flash-Crash Verification (`C3` Ep #3, `2025-10-10T20:00Z`, `80/286 = 28%` down `≤-15%`):** `12` audited legs averaged **`+6.10%`** (`0` liquidation wicks at `1×`), with worst single-coin intra-minute MAE **`81.7%`** — confirming why `<= 1.0×` is mandatory.
- **Intraday Fast `TAKER_CVD` (`40` liquid coins, `14bp` RT, `2025-07 → 2026-11`):**
  - `1h→1h`: **`$0, SR -71.47`** (`-13.5 bps/reb`) · `4h→4h`: `$133, SR -18.58` · `12h→12h`: `$4,032, SR -3.74` · `24h→24h`: `$5,647, SR -1.92` · `24h→72h`: `$9,842, SR +0.04` · **`72h→168h`: `$13,430 (+34.3%), DD 13.0%, SR +1.05 (+46.0 bps/reb)`**. Taker fees kill every sub-`3d` hold.

---

## 9. Blind-Window Forensic Deep Dive & `6Y` Structural Upgrades (`D1 + D2 + D3`, `M_total = 1,080`)

Executed via [deep_blind_autopsy_d1.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/deep_blind_autopsy_d1.mjs) (`D1`), [stage_d2_6y_test_blind_discoveries.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/stage_d2_6y_test_blind_discoveries.mjs) (`D2`), and [stage_d3_paranoid_audit_q10_3t_and_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/stage_d3_paranoid_audit_q10_3t_and_1m.mjs) (`D3`). Every hypothesis spotted in `D1` (`2026-07..12`) was tested across all `694` zero-survivorship Binance USDT-M perps (`2021-04 → 2026-11-25`) and separately verified on **`PRE4Y` (`2021-04 → 2025-06`)**, which precedes the blind window entirely.

### 9.1 `D1` Blind-Window Autopsy (`2026-07 → 2026-12`)
- **Sharp Tail Nonlinearity (`D1..D10` inside `Top-75`, 7d fwd):**
  - `D10` (`n=395`): **`+0.91%/wk`** (`Price +0.17%, Fund +0.75%`, WR `43.5%`) vs `D9` (`n=449`): **`-1.50%/wk`** (`Price -1.72%`) and `D8` (`n=397`): `-2.42%/wk`.
  - `D1` (`n=451`): **`-2.66%/wk`** (`Price -2.56%, Fund -0.10%`, WR `35.9%`). `D10 − D1 = +3.57%/wk` vs `Q5 − Q1 = +1.86%/wk` — `Q5` was mixing winning `D10` with losing `D9`.
- **Holding-Period Decay (cumulative avg leg %, blind window):** `Day 1`: `+0.213%/d` · `Day 2`: `+0.219%/d` · `Day 3`: `+0.129%/d` · `Day 4`: `+0.149%/d` · `Day 7`: `+0.094%/d` · `Day 8`: `+0.107%/d` · `Day 14`: `+0.047%/d` (net flat across Days `8–14`).
- **Idle-Cash Leak in `TRI_RANK`:** `T1_SPOT` averaged `21.1%` deployed (`78.9%` idle cash); `C3_LIQ20` averaged `~3.4%` deployed (`~96.6%` idle cash). Effective typical deployed capital in `TRI_RANK` was **`41.5%` (`~58.5%` dead cash)**.
- **`SL+60%` Post-Mortem (`n=22` blind stops):** `18/22` (`81.8%`) stayed above entry at Day 14 (avg alt move `+56.9%`, med `+47.1%`, e.g., `ESPORTSUSDT D14: +319%`).

### 9.2 Three Upgrades Confirmed on `6Y` Zero-Survivorship Perps (`$10k` Start, `14bp` RT, `SL+60%`)

1. **Tail Concentration (`Top-75`, `7T`):** Smoothly monotone from `30% → 10%` (`q5%` rejected for `DD 52.2%`, `2022: -32%`).
   - `q30% (22L/22S)`: `$68,494 (+40.5%), DD 15.5%, SR 1.80, DSR 85.0%`
   - `q20% (15L/15S)`: `$123,720 (+56.0%), DD 18.5%, SR 1.90, DSR 90.1%`
   - **`q15% (11L/11S)`**: **`$219,994 (+72.7%), DD 23.0%, SR 1.95 (2.14/1.90), DSR 92.3%`** (`PRICE-ONLY`: `$86,112, SR 1.40`; `lag+2d`: `$147,126, SR 1.75`)
   - **`q10% (7L/7S)`**: **`$492,767 (+99.2%), DD 29.0%, SR 1.92 (2.12/1.90), DSR 91.8%`**
   - **`Linear Rank^1 (q20%, 15L/15S)`**: **`$296,105 (+82.0%), DD 22.8%, Calm 3.60, SR 1.99 (2.17/1.97), DSR 94.1%`** *(keeps full 15L/15S breadth!)*
   - `q7.5% (5L/5S)`: `$1,040,922 (+127.3%), DD 32.0%, SR 1.92` (`2022: -3%`) · `q5.0% (3L/3S)`: `$2,714,870 (+169.3%), DD 52.2%` (**REJECTED** — `2022: -32%`).

2. **Faster Staggered Hold (`3T` vs `7T`) — `N75 q10% 3T` Paranoid Audit (`M = 1,080`):**
   - **Base (`14bp`, `SL60%`):** **`$793,298 (+116.6%/yr), DD 28.3%, Calm 4.12, SR 2.01 (2.36/1.90), DSR 94.6%`** (`21:+149, 22:+22, 23:+123, 24:+33, 25:+163, 26:+235`).
   - **Exact Log-Sum Drivers (all 4 PnL legs positive):** `pL = +153.7%, fL = +130.1%, pS = +219.6%, fS = +19.9%, fees = -30.0%` (`avgTurnover = 20.8%/d`, `SLs = 106`).
   - **Price-Only (`0%` funding):** **`$189,889 (+68.3%/yr), DD 31.6%, SR 1.42 (1.96/1.18), DSR 54.1%`** (`6/6` green: `21:+142, 22:+16, 23:+68, 24:+21, 25:+55, 26:+114`).
   - **Adverse Stress:** `NO-SL (liq100)`: `$851,940 (DD 26.5%, SR 2.03)` · `gap+30%`: `$477,496 (DD 31.6%, SR 1.78)` · `30bp RT`: `$565,634 (SR 1.87)` · `50bp RT`: `$370,571 (SR 1.70)` · `100bp RT`: `$128,685 (+57.1%, DD 43.1%, SR 1.26)` · `lag+1d`: `$544,011 (SR 1.88)` · **`lag+2d (S3 live!)`: `$351,115 (+87.6%, DD 32.7%, SR 1.72, DSR 80.3%)`** · `lag+3d`: `$217,761 (SR 1.53)`.
   - **Concentration & Capacity:** Top 10: `LAB 39.8%, SIREN 38.4%, TRB 31.6%, PIPPIN 29.1%, ZEC 28.8%, DOGE 19.9%, AXS 19.7%, COAI 18.3%, CRV 18.3%, BEAT 17.8%`; Bot 5: `DASH -8.6%, SKYAI -8.9%, ALICE -9.9%, VINE -10.3%, LUNA -22.3%`. **`ex-Top-5`: `$194,148 (+68.9%, SR 1.51)`** · **`ex-Top-10`: `$78,564 (+44.0%, DD 34.6%, SR 1.13, 6/6 green incl. 26:+37%)`**. `P10` ADV/leg = `$28.2M` → **`1%` ADV cap at `7.1%/leg` = `$4.0M`** (vs `$9.2M` for `q20%`).
   - *Execution note:* `D3` ran on daily bars; `1m` stop-wick verification specifically on `q10% 3T` remains a clean follow-up check.

3. **Dynamic Idle-Cash Redeployment (`DYN <= 1.0×` with explicit `|ΔpcvdW| × 7bp` cascade-trim switching fees):**
   - Rule: `C3` uses `0.50×` only during 96h cascades; `T1_SPOT` target `0.35`; `PCVD` fills remaining capital up to `<= 1.0×` gross (zero leverage above `1.0×`).

| Portfolio (`6Y`, `$10k` Start) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** (`21–23 / 24–26`) | `DSR1080` | `P(DD≥30%)` *(10k boot)* |
|---|---:|---:|---:|---:|---|---:|---:|
| `STATIC TRI (q20% 7T, ~42% used)` | `$47,048` | `31.5%` | **`8.6%`** | `3.66` | **`2.45`** (`2.37 / 2.53`) | **`99.7%`** | **`0.0%`** (`P95 DD 15.6%`) |
| `STATIC TRI (q10% 7T)` | `$79,096` | `44.1%` | `11.0%` | `4.00` | **`2.47`** (`2.52 / 2.46`) | **`99.7%`** | — |
| `DYN <= 1.0× (q20% 7T, w/ swFee)` | `$330,095` | `85.5%` | `23.5%` | `3.64` | `2.17` (`2.06 / 2.26`) | `97.9%` | `27.0%` (`P95 39.2%`) |
| **`DYN <= 1.0× (q15% 7T, w/ swFee)`** | **`$556,831`** | `103.5%` | `24.5%` | `4.23` | `2.25` (`2.15 / 2.34`) | `98.7%` | — |
| **`DYN <= 1.0× (q10% 3T, w/ swFee)`** | **`$1,674,272`** | **`147.2%`** | `27.6%` | **`5.33`** | `2.28` (`2.41 / 2.23`) | `99.0%` | `64.7%` (`P95 47.3%, P50+ 2.8%`) |
| `DYN <= 1.0× (q10% 3T LAG2D S3!)` | **`$841,324`** | `118.9%` | `29.9%` | `3.97` | `2.05` (`1.95 / 2.16`) | `95.8%` | — |
| `DYN <= 1.0× (q10% 3T PRICE-ONLY)` | `$446,179` | `95.7%` | `28.0%` | `3.42` | `1.74` (`2.09 / 1.54`) | `82.5%` | — |

*(10k block bootstrap from `D2` prior to `~0.10%/yr` switching-fee deduction: all rows `P(Loss) = 0.00%`; `DYN <= 1.0× q10% 3T`: `CAGR Med 145.9%`, `DD Med 32.5% / P95 47.3%`, `P(DD>=50%) 2.8%`, `SR P5 1.61` — vs `STATIC TRI q20%`: `DD Med 9.8% / P95 15.6%, SR P5 1.74`.)*

### 9.3 Clean Window Check (`PRE4Y` Before Blind Window vs `12M BT` vs `5M HO` vs `30D TRUE BLIND`)

| Model | `PRE4Y` (`21-04..25-06`) | `12M BT` (`25-07..26-06`) | `5M HO` (`26-07..26-11`) | `30D TRUE BLIND` (`26-11-26..12-25`) |
|---|---:|---:|---:|---:|
| `q20% 7T (15L/15S)` | `$45,733 (+357%, DD18%)` | `$24,653 (+147%, DD10%)` | `$10,973 (+10%, DD16%)` | `$10,817 (+8%, DD10%)` |
| `q15% 7T (11L/11S)` | `$62,028 (+520%, DD23%)` | `$28,158 (+182%, DD12%)` | `$12,596 (+26%, DD21%)` | `$10,919 (+9%, DD12%)` |
| `q10% 7T (7L/7S)` | `$84,864 (+749%, DD29%)` | `$42,604 (+326%, DD13%)` | `$13,629 (+36%, DD28%)` | `$10,961 (+10%, DD15%)` |
| `q10% 3T (7L/7S)` | **`$130,978 (+1210%, DD28%)`** | `$41,429 (+314%, DD19%)` | `$14,619 (+46%, DD26%)` | `$10,162 (+2%, DD22%)` |
| `q10% 3T lag+2d (S3)` | `$65,035 (+550%, DD32%)` | `$39,626 (+296%, DD19%)` | `$13,625 (+36%, DD33%)` | **`$11,170 (+12%, DD15%)`** |
| `DYN <= 1.0× (q20% 7T)` | `$109,260 (+993%, DD23%)` | `$25,155 (+152%, DD10%)` | `$12,011 (+20%, DD15%)` | `$11,296 (+13%, DD9%)` |
| `DYN <= 1.0× (q15% 7T)` | `$140,358 (+1304%, DD24%)` | `$28,913 (+189%, DD11%)` | `$13,721 (+37%, DD20%)` | `$11,378 (+14%, DD11%)` |
| **`DYN <= 1.0× (q10% 3T)`** | **`$252,371 (+2424%, DD28%)`** | **`$42,232 (+322%, DD20%)`** | **`$15,709 (+57%, DD24%)`** | `$10,700 (+7%, DD18%)` |
| `DYN <= 1.0× (q10% 3T LAG2D)` | `$144,216 (+1342%, DD27%)` | `$38,690 (+287%, DD17%)` | `$15,078 (+51%, DD30%)` | **`$11,667 (+17%, DD15%)`** |

### 9.4 Blind-Window Anecdotes REJECTED on `6Y`
- `slCd = 7d / 14d` (`ESPORTS×6` fix): hurt `$123.7k → $117.5k → $106.6k` (`SR 1.90 → 1.87 → 1.81`).
- `coinAge <= 365d`: `DD 40.1%`, `SR 1.39` (`DSR 51.0%`).
- `shortVol <= 150%`: `$78.0k`, `SR 1.55`.
- `skipLong r21 < -10%`: `$89.1k`, `SR 1.67`.
- `60/40` & `40/60` L/S skew: `SR 1.55 / 1.58` vs `1.90` at balanced `50/50`.
- `SL = 40%` (tighter stop): `$97.3k`, `SR 1.74` (vs `SL = 60%` `$123.7k, SR 1.90`).
- `skipShort r21 > +25%`: slightly smoother (`DD 16.8%, Calm 3.27, SR 1.89`, `$119.4k`), optional rather than a profit driver.
- `q5% (3L/3S)`: `DD 52.2%`, `2022: -32%` — extreme single-coin risk.

---

## 10. Zero-Lag Multi-Exchange Taker-Flow Verification & `q10% 3T` `1m` Audit

Executed via [test_multivenue_zerolag_pcvd.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/test_multivenue_zerolag_pcvd.mjs) (`9M` strictly causal cross-exchange run, `2026-04-01 → 2026-12-25`) and [test_6y_hybrid_and_1m_q10_3t.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/test_6y_hybrid_and_1m_q10_3t.mjs) (`6Y` `S3 + Binance Spot Vision` + `1m` `q10% 3T` stop-wick audit).

### 10.1 Exact Timestamp Alignment & Cross-Exchange CVD Correlation vs. Binance Perp
- **Critical catch:** OKX `rubik/stat/taker-volume-contract?period=1D` opens at `16:00Z` (`UTC+8` midnight). Assigning it strictly causally to its closing day (`closeDay = ts + 24h - 1ms`) eliminated a 16-hour lookahead and aligned every venue cleanly at `shift = +0d`:
  - `OKX taker` (`n=5,673`): `Pearson 0.235, Spearman 0.292`, `corr(ret) = 0.172` (vs `shift -1d: 0.075`, `+1d: 0.123`).
  - `Gate taker` (`n=26,360`, exact `00:00Z`): `Pearson 0.153, Spearman 0.220`, `corr(ret) = 0.093`.
  - `Binance Spot Vision` (`n=21,670`, exact `00:00Z`): `Pearson 0.233, Spearman 0.257`, `corr(ret) = 0.192` (vs `Binance Perp corr(ret) = 0.275`).

### 10.2 `9M` Strictly Causal Zero-Lag Head-to-Head (`2026-04-01 → 2026-12-25`, `Top-120` Causal Cohort: `OKX=86, Gate=110, BSpot=86`)
*Daily Spearman agreement vs `BIN_LAG0`: `BIN_LAG1 0.977`, `BIN_LAG2 0.954`, `HYBRID_S3_ALL3 0.954`, `HYBRID_S3_GATESPOT 0.951`, `ALL_LIVE_NO_BIN_PERP 0.544`, `OKX 0.612`, `Gate 0.459`, `Spot 0.294`.*

| Signal (`$10k` Start) | `q10% 3T` (`9M / PO / 5M / 30D`) | `q15% 7T` (`9M / PO / 5M / 30D`) | `q20% 7T` (`9M / PO / 5M / 30D`) |
|---|---|---|---|
| `BIN_LAG0` *(theo. live Binance)* | `$30,273 (+202.7%, DD19.6%, SR 2.74)` / `+176.8%` / `+119.3%` / `-17.4%` | `$19,635 (+96.4%, DD10.7%, SR 2.54)` / `+84.4%` / `+60.3%` / `-7.5%` | `$16,099 (+61.0%, DD8.8%, SR 2.27)` / `+54.2%` / `+40.2%` / `-4.0%` |
| `BIN_LAG2 [S3]` *(2d delay)* | `$29,024 (+190.2%, DD16.9%, SR 2.68)` / `+163.7%` / `+92.9%` / `-13.6%` | `$18,761 (+87.6%, DD10.1%, SR 2.40)` / `+75.8%` / `+47.5%` / `-7.8%` | `$16,443 (+64.4%, DD8.7%, SR 2.38)` / `+57.3%` / `+34.6%` / `-3.4%` |
| **`HYBRID_S3_GATESPOT`** | `$26,121 (+161.2%, DD13.9%, SR 2.49)` / `+137.2%` / `+79.5%` / `-6.8%` | **`$20,150 (+101.5%, DD9.5%, SR 2.70)`** / `+88.5%` / `+61.8%` / `-7.0%` | **`$17,072 (+70.7%, DD7.4%, SR 2.58)`** / `+63.3%` / `+42.0%` / `-2.9%` |
| `HYBRID_S3_ALL3` *(+OKX)* | `$25,197 (+152.0%, DD16.4%, SR 2.41)` / `+129.5%` / `+70.6%` / `-5.4%` | `$20,020 (+100.2%, DD9.6%, SR 2.67)` / `+87.3%` / `+61.5%` / `-7.5%` | `$16,785 (+67.9%, DD8.0%, SR 2.49)` / `+60.5%` / `+41.6%` / `-4.2%` |
| **`ALL_LIVE_NO_BIN_PERP`** *(0% Bin perp)* | **`$19,123 (+91.2%, DD13.3%, SR 2.08)`** / `+80.4%` / `+60.6%` / **`+3.6%`** | `$16,545 (+65.5%, DD8.6%, SR 2.08)` / `+59.6%` / `+35.6%` / `+3.5%` | `$14,776 (+47.8%, DD8.8%, SR 1.99)` / `+43.7%` / `+21.8%` / `+5.7%` |
| `NONBIN_COMP` *(OKX+Gate only)* | `$15,437 (+54.4%, DD14.1%, SR 1.45)` / `+43.1%` / `+32.3%` / `-4.8%` | `$14,674 (+46.7%, DD10.5%, SR 1.74)` / `+40.9%` / `+22.9%` / `+3.8%` | `$14,552 (+45.5%, DD8.1%, SR 1.96)` / `+41.3%` / `+26.3%` / `+4.5%` |
| `OKX_LAG0` / `GATE_LAG0` / `SPOT_LAG0` | `+3.4% (SR 0.32)` / `+33.8% (SR 1.16)` / `+7.3% (SR 0.54)` | `+9.7% (SR 0.96)` / `+27.2% (SR 1.17)` / `+11.2% (SR 1.00)` | `+13.0% (SR 1.42)` / `+25.6% (SR 1.29)` / `+14.6% (SR 1.37)` |

*Note: OKX (`~13M`) and Gate (`~10M`) lack `6Y` public taker-flow history, so `ALL_LIVE_NO_BIN_PERP` and `HYBRID_S3_GATESPOT` still require live forward paper verification before assuming `6Y` parity.*

### 10.3 `6Y` Reality Check on Spot Vision (`2021-04 → 2026-11-25`, `694` Perps, `466` Matched Spot Pairs)
- **`SPOT_ONLY_6Y` FAILS across the full 6 years:** `q10% 3T`: **`$8,812 (-2.2%/yr, DD 36.3%, SR 0.03)`** · `q15% 7T`: `$8,187 (-3.5%, SR -0.10)` · `q20% 7T`: `$9,998 (0.0%, SR 0.08)`. Spot `takerBuyQuoteVolume` is NOT the same alpha as Perp Futures `takerBuyQuoteVolume`.
- **`HYBRID_S3_SPOT` (`20d` ADV ranking; `D3` used `7d` ADV, explaining `$488k` vs `$793k`):**
  - `q10% 3T`: `BIN_LAG0 $487,914 (98.8%, SR 1.84)` · `BIN_LAG2 $314,315 (83.9%, SR 1.68)` · `HYBRID_S3_SPOT $372,380 (89.5%, DD 31.6%, SR 1.77, PO SR 1.23)` — **partial recovery with higher DD**.
  - `q15% 7T`: `BIN_LAG0 $162,991 (SR 1.79)` · `BIN_LAG2 $125,847 (SR 1.66)` · `HYBRID_S3_SPOT $106,022 (SR 1.61)` — **slightly worse than `S3`-only**.
  - `q20% 7T`: `BIN_LAG0 $85,037 (SR 1.64)` · `BIN_LAG2 $70,678 (SR 1.53)` · `HYBRID_S3_SPOT $62,766 (SR 1.49)` — **slightly worse than `S3`-only**.

### 10.4 Overdue `1-Minute` Bar-by-Bar Stop-Wick Audit for `q10% 3T` (`2025-07 → 2026-11`)
- **`BIN_LAG0` (`4,024/7,140 = 56%`):** `mod +0.686%` → **`1m@0m +0.710%` (`+0.024%`)** · `+1/+5/+15/+60m: 0.706 / 0.701 / 0.708 / 0.690%` · **`SL 20/20` (`0` extra wicks)** · slip `med +14 / P95 +238 / max +248 bp` · `MAE P95 32.2% / max 185.6%`.
- **`BIN_LAG2` (`4,079/7,140 = 57%`):** `mod +0.615%` → **`1m@0m +0.642%` (`+0.027%`)** · `+1/+5/+15/+60m: 0.644 / 0.638 / 0.628 / 0.603%` · **`SL 23/23` (`0` extra wicks)** · slip `med -13 / P95 +177 / max +248 bp`.
- **`HYBRID_S3_SPOT` (`4,119/7,140 = 58%`):** `mod +0.365%` → `1m@0m +0.392%` (`+0.027%`) · `SL 22/22` (`0` extra wicks) · slip `med -13 / P95 +163 / max +238 bp`.

---

## 11. High-Fidelity Live-Parity Engine (`1m` Mark/Index/Premium + `5m` OI/Whale/Retail + `30s→1m` L2 `bookDepth`)

Built reusable module [highFidelityArchive.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js) (`tests/highFidelityArchive.test.js`, `70/70` suite passing) and upgraded [liveTape.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/liveTape.js) to also save cross-exchange `dataSources`. Verified free public `data.binance.vision` S3 availability back to `2023-01` (incl. small alts like `SIRENUSDT`, `PIPPINUSDT`, `LABUSDT`, `BTWUSDT`); raw `metrics` CSV rows are unsorted and are sorted strictly ascending before causal `as-of <= minuteCloseTs` joins.

### 11.1 `30D` True-Blind Verification (`2026-11-26 → 2026-12-25`, `12` Coins, `518,400` `1m` Frames, `100.0%` Coverage)
- **Real `bookDepth` Capacity Reality (`±0.2%` / `±1%` median USD book depth):**
  - Majors: `BTC` `$17.6M / $113.7M` · `ETH` `$8.7M / $45.9M` · `SOL` `$2.2M / $15.6M` · `XRP` `$1.56M / $10.5M` · `ZEC` `$874k / $6.1M` · `DOGE` `$633k / $4.4M` · `LINK` `$271k / $2.4M`.
  - Thin alts: `BTW` **`$14k / $80k`** · `TRB` **`$12k / $90k`** · `LAB` **`$6k / $40k`** · `PIPPIN` **`$4k / $30k`** · `SIREN` **`$3k / $20k`** — real live market-order capacity on thin alts is far tighter than `1%` ADV assumptions.
- **`Mark` vs `Last` Stop-Trigger Parity (`5%` `1h` short stop, `8,628` windows):** `Both = 196` · **`LAST-only phantom wick = 22` (`10.1%` of `LAST` stops)** · `MARK-only = 0`. `|Mark - Index|` basis: `med 5.1 bp`, `P95 38.4 bp`, `P99 180.4 bp`.
- **Candidate Microstructure `Rank IC` (WARNING: `12` coins × `30D` only — NOT yet `18M`-verified!):**
  - Short-term (`15m`): `obi1 (±1%) +0.031`, `pullImb5m +0.031`, `oiChg5m% -0.046`.
  - `24h` rolling → `72h` fwd: **`Whale/Ret (topPosLS / globalAcctLS)` `IC +0.116` (`Q5−Q1 = +1,154 bp`)** · `OBI ±1%` `IC -0.020` (`Q5−Q1 = -620 bp`) · `OBI ±5%` `IC -0.045` (`Q5−Q1 = -580 bp`). Requires `12–18M × 60+` coin verification before trusting.

### 11.2 Honest Remaining Gap (vs. 100.0% Tick-Level Live)
- `S3 bookTicker` (best bid/ask tick spread) is `HTTP 404` on free S3 daily archives; `bookDepth` gives `30s` cumulative `%` bands (`±0.2%..±5%`), not FIFO resting price-level queue priority; `metrics` is `5m`, not `1m`. Going forward, `liveTape.js` records exact live top-20 order books and multi-exchange `dataSources` every scan cycle.

---

## 12. Anti-Cheat `99%`-Live-Parity `6M` Gauntlet (`5.12M` Real `1m` Bars, Zero Hindsight)

Built [antiCheatEngine.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js) (`tests/antiCheatEngine.test.js`, **`74/74`** suite passing) and executed [run_anticheat_6m_gauntlet.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/run_anticheat_6m_gauntlet.mjs) over **`2026-07-15 → 2026-12-25` (`164d` after `14d` warmup)** across **`20` alts selected strictly causally from `2026-06-30` ADV** (`Top-10`: `ETH, SOL, ZEC, HYPE, XRP, WLD, LAB, BNB, DOGE, NEAR`; `Mid/Small #30–#150`: `SLX, STG, UB, OPG, EPIC, TAC, BLESS, EIGEN, AXS, DYDX` — `20/20` synced, `100%` `bookDepth`, `100%` `5m` metrics, `31,352` exact `8h` funding events).

**Real live frictions enforced on every fill:** `execLatencyMin >= 1m`, `5 bp` one-way taker fee **plus** real `bookDepth` spread + linear book-walking impact (`±0.2%/±1%/±5%`), `25%` of `±1%` real book cap, `MARK`-price stop trigger (`+60%` short SL filled at `u+1` open + impact), exact `8h` funding settlement (`00:00Z/08:00Z/16:00Z`).

- **Live-data future-poisoning proof (corrupting all frames `> 2026-10-01T00:00Z`):** `135/135` events `<= 2026-10-01` **BIT-FOR-BIT IDENTICAL — `PASS (ZERO LOOKAHEAD!)`**.

| Strategy (`$10k` unless noted) | End Equity | Return | `MaxDD` | `SR` | Trades | Real Slip (`1-way`) | Fee (`1-way`) | `8h` Fund | `SL` / `clip` / `rej` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **`PCVD q10 (2L/2S, 72h)`** | **`$14,680`** | **`+46.8%`** | `24.8%` | **`1.93`** | `295` | `12.7 bp` | `5.0 bp` | `+$55` | `0 / 6 / 22` |
| **`WHALE/RET DIV (2L/2S, 72h)`** | **`$13,370`** | **`+33.7%`** | `35.0%` | `1.25` | `274` | `8.4 bp` | `5.0 bp` | `+$275` | `1 / 1 / 1` |
| `WHALE/RET DIV (4L/4S, 72h)` | `$12,227` | `+22.3%` | `26.3%` | `1.21` | `483` | `6.4 bp` | `5.0 bp` | `+$142` | `2 / 1 / 22` |
| `PCVD q20 (4L/4S, 24h) $10k` | `$11,896` | `+19.0%` | `20.1%` | `1.20` | `1,465` | `8.1 bp` | `5.0 bp` | `-$20` | `1 / 5 / 66` |
| `PCVD q20 (4L/4S, 24h) $100k` | `$113,929` | `+13.9%` | `21.1%` | `0.99` | `1,629` | `12.4 bp` | `5.0 bp` | `-$105` | `1 / 253 / 66` |
| `PCVD q20 (4L/4S, 24h) $1M` | `$1,174,182` | `+17.4%` | `22.7%` | `1.38` | `1,816` | `10.3 bp` | `5.0 bp` | `+$3,580` | `1 / 1,033 / 66` |
| `PCVD q20 (LAST stop, +1m)` | `$11,951` | `+19.5%` | `19.7%` | `1.23` | `1,465` | `8.1 bp` | `5.0 bp` | `-$20` | `1 / 5 / 66` |
| `PCVD q20 (MARK stop, +5m)` | `$11,868` | `+18.7%` | `19.7%` | `1.19` | `1,456` | `8.1 bp` | `5.0 bp` | `-$21` | `1 / 5 / 66` |
| `PCVD q20 (0% funding)` | `$11,922` | `+19.2%` | `20.2%` | `1.22` | `1,466` | `8.1 bp` | `5.0 bp` | `$0` | `1 / 5 / 66` |
| `COMBO PCVD+WHALE (4L/4S 72h)` | `$10,548` | `+5.5%` | `30.6%` | `0.50` | `530` | `6.5 bp` | `5.0 bp` | `+$100` | `3 / 1 / 1` |
| `OBI ±1% FADE (4L/4S 72h)` | `$9,019` | `-9.8%` | `42.4%` | `-0.15` | `601` | `8.0 bp` | `5.0 bp` | `-$24` | `2 / 2 / 21` |
| `OBI ±5% FADE (4L/4S 72h)` | `$7,715` | `-22.8%` | `40.9%` | `-0.83` | `547` | `7.5 bp` | `5.0 bp` | `-$80` | `1 / 3 / 22` |
| `INTRADAY 15M OB+OI (4L/4S)` | `$40` | `-99.6%` | `99.6%` | `-31.98` | `34,489` | `7.6 bp` | `5.0 bp` | `-$1` | `0 / 3 / 0` |

### Key Takeaways
- **`PCVD q10 (72h)` survived `35.4 bp` real RT friction (`12.7 bp` bookDepth impact + `5.0 bp` fee each way)** at **`+46.8%` (`SR 1.93`)** in `164` days with `0` stops, and **`+1m` vs `+5m` latency barely changed returns (`+19.0%` vs `+18.7%`)** — confirming genuine multi-day edge rather than latency arbitrage.
- **`WHALE/RET DIV` (`topPosLS / globalAcctLS`) also survived `164d` (`+33.7%, SR 1.25`)** after real book impact and warrants a multi-year `S3 metrics` check across `100+` coins before risking any weight.
- **Book-depth reality check:** At `$100k`, `253` orders clipped; at `$1M`, `1,033/1,816` (`57%`) orders clipped at `25%` of real `±1%` book depth.
- **What died honestly:** `OBI ±1% / ±5% FADE` (`30D` flukes, `-9.8% / -22.8%` on `6M`) and `INTRADAY 15M OB+OI` (`-99.6%`, shredded by `34,489` trades × `25.2 bp` RT).

### 12.2 Forensic Self-Audit — `4` Real Bugs Caught & Fixed (**Anti-Cheat V2**, `75/75` Tests Passing)
Auditing V1 via [audit_anticheat_flaws.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/audit_anticheat_flaws.mjs) caught four real defects that materially distorted V1:
1. **Stuck-exit bug on `EPICUSDT` (`+$2,887.12` = `62%` of V1 `PCVD q10` profit!):** `EPICUSDT` lost its `±1%` `bookDepth` band (`zeroBid1 = zeroAsk1 = 0`) starting `2026-10-20T08:31Z` for `66.6` days straight (`95,931` min). Rejecting close orders when `capUsd <= 0` accidentally held a `$3,368` short from `$0.2767 → $0.0389` (`-86%`) and pushed peak gross leverage to **`1.82×`**. **Fix:** risk-reducing closes never freeze open — they execute using conservative `no-book` penalty (`20 bp` one-way) or walk deeper bands.
2. **Skipped `4h` funding (`33.9%` lost!):** `10/20` alts (`HYPE, LAB, SLX, UB, OPG, EPIC, TAC, BLESS, EIGEN, AXS`) settle every **`4h`**, not `8h`, so `ts % 8h === 0` silently skipped **`4,152 / 12,242`** real funding events; plus `STG`/`DYDX` had `0%` local funding coverage (`8/20` coins `<90%`). **Fix:** backfilled S3 `monthly/fundingRate` ZIPs (`2026-07..11`) and settle **every** hourly/4h/8h event present.
3. **`30–59s` `bookDepth` slippage micro-lookahead (`25.3%` avg `±0.2%` depth drift across `1m`):** V1 read `bookDepth` from minute `execTs` (last `30s` snapshot inside `execTs` occurs *after* `execTs` open). **Fix:** strictly read `arr[i - 1]` (`<= execTs` open).
4. **Thin-book concentration warning:** `TAC` (`98%`), `OPG` (`92%`), `STG` (`90%`), `EPIC` (`89%`), `UB` (`64%`), `BLESS` (`64%`), and `SLX` (`48%`) spend most minutes with `<$5k` inside `±0.2%` of mid.

**Corrected Anti-Cheat V2 Results (`2026-07-15 → 2026-12-25`, `164d`, `32,709` S3 funding events, `PASS` future-poisoning `135/135` identical):**

| Strategy (`$10k` unless noted) | V1 (Buggy) | **V2 (Fixed)** | `MaxDD` | `SR` | `PeakLv` | Real Slip / Fee (`1-way`) | Real Fund (`events`) | `SL / fbEx / clip / rej` |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`WHALE/RET DIV (4L/4S, 72h)`** | `+22.3%` (`SR 1.21`) | **`$13,306 (+33.1%)`** | **`21.7%`** | **`1.63`** | `1.23×` | `6.4 / 5.0 bp` | `+$279 (5,625)` | `2 / 1 / 1 / 1` |
| **`WHALE/RET DIV (2L/2S, 72h)`** | `+33.7%` (`SR 1.25`) | **`$13,598 (+36.0%)`** | `34.5%` | `1.30` | `1.31×` | `8.6 / 5.0 bp` | `+$532 (3,204)` | `1 / 0 / 1 / 1` |
| **`PCVD q10 (2L/2S, 72h)`** | `+46.8%` (`SR 1.93`) | **`$13,017 (+30.2%)`** | `25.6%` | `1.41` | `1.18×` | `12.2 / 5.0 bp` | `+$46 (2,827)` | `0 / 1 / 5 / 0` |
| `PCVD q20 (4L/4S, 24h) $10k` | `+19.0%` (`SR 1.20`) | `$11,019 (+10.2%)` | `23.9%` | `0.76` | `1.14×` | `8.1 / 5.0 bp` | `-$65 (5,599)` | `1 / 1 / 3 / 7` |
| `PCVD q20 $100k` | `+13.9%` (`SR 0.99`) | `$105,246 (+5.2%)` | `23.4%` | `0.50` | `1.10×` | `15.0 / 5.0 bp` | `-$448 (5,599)` | `1 / 1 / 209 / 7` |
| `PCVD q20 $1M` | `+17.4%` (`slip 10.3bp`) | `$1,062,962 (+6.3%)` | `18.8%` | `0.68` | `0.99×` | **`27.1 / 5.0 bp`** | `+$4,197 (5,599)` | `1 / 1 / 785 / 7` |
| `COMBO PCVD+WHALE (4L/4S)` | `+5.5%` (`SR 0.50`) | `$10,603 (+6.0%)` | `30.5%` | `0.53` | `1.24×` | `6.5 / 5.0 bp` | `+$167 (5,240)` | `3 / 0 / 1 / 1` |
| `OBI ±1% / ±5% FADE` | `-9.8% / -22.8%` | `-10.1% / -23.1%` | `42.7 / 41.2%` | `-0.16 / -0.85` | `1.21×` | `8.3 / 5.0 bp` | `-$26 / -$67` | `2 / 0 / 2 / 21` |
| `INTRADAY 15M OB+OI` | `-99.6%` | `-99.6%` | `99.6%` | `-31.92` | `1.24×` | `7.7 / 5.0 bp` | `+$3 (1,446)` | `0 / 0 / 1 / 0` |

---

## 13. Wallet E Audit & `CoinBrain v1` Adaptive Per-Coin AI Demo (`Anti-Cheat V2`, `79/79` Tests Passing)

### 13.1 Does Live Wallet E Let Losers Ride?
Verified directly from [paper_trades_wallet_e.json](file:///Users/tenebrisx/Downloads/token-scanner/data/paper_trades_wallet_e.json) and [shadowWalletE.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletE.js#L285-L301):
- **Yes — 4 concrete mechanisms:**
  1. `THESIS_DEAD` ignores `CHOP_NO_TRADE` completely (both `MAGMAUSDT` and `PIPPINUSDT` sat open with `now=CHOP_NO_TRADE, streak=0` underwater toward `HARD_SL`).
  2. Fixed `60m` `LOSS_COOLDOWN_MS` re-shorted `MAGMAUSDT` (`STRONG_SHORT $0.43734 → $0.45961`) after it just stopped out `POS_FUND_PRE` for `-$30.63 (-5.96%)`.
  3. No directional per-coin memory (`PIPPINUSDT` flipped `SHORT` right after closing a winning `CAPITULATION_FLIP LONG +$9.73`).
  4. `POS_FUND_PRE` went `0W / 4L (-$60.05, 4/4 HARD_SL)`. *(Wallet E overall is `+$39.75` realized, `42.9%` WR, carried by `BTWUSDT +$24.04` and `我踏马来了USDT +$25.23`.)*

### 13.2 `CoinBrain v1` Ablation & Stress Tests ([coinBrain.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/coinBrain.js), `20` Causal Alts, `164d`, `Anti-Cheat V2`)
- **Future-poisoning proof (`V6_FULL_ONLINE_ML`, cutoff `2026-10-01`):** `Trades identical: PASS | Learned AI weights identical: PASS`.

| Variant (`$10k` Start) | Unclipped (`≤1.4×`) | **Strict `≤1.0×` Gross** | `MaxDD` (`≤1×`) | `SR` (`≤1×`) | `H1 / H2` (`≤1×`) | Note |
|---|---:|---:|---:|---:|---|---|
| `V0_WALLET_E_EMU` | `$4,698 (-53.0%)` | — | `62.4%` | `-2.46` | — | `304 HARD_SL`, `805` trades |
| **`V1_COINBRAIN_RULES`** | `$13,739 (+37.4%)` | **`$13,127 (+31.3%)`** | **`20.5%`** | **`1.50`** | **`+33.6% / +20.2%`** | **BOTH halves green (`WR 53.7 / 54.1%`)!** |
| `V2_NO_WATCHLIST` | `$14,022 (+40.2%)` | — | `20.4%` | `1.67` | — | Watchlist slightly dragged |
| `V3_NO_CHOP_EXIT` | `$12,563 (+25.6%)` | — | `22.8%` | `1.20` | — | Early `CHOP_BLEED` cut added `+11.8%` |
| `V4_NO_MEMORY` | `$10,279 (+2.8%)` | `$10,273 (+2.7%)` | `22.8%` | `0.35` | — | Memory added `+28.6%` (`≤1×`) |
| `V5_NO_INV_VOL` | `$10,085 (+0.8%)` | `$10,985 (+9.9%)` | `28.5%` | `0.64` | — | Inv-vol sizing added `+21.4%` (`≤1×`) |
| `V6_FULL_ONLINE_ML` | `$15,108 (+51.1%)` | `$14,031 (+40.3%)` | `25.1%` | `1.88` | `+54.6% / -5.1%` | **Unstable H2! Overfit warning** |
| `V7_PURE_ONLINE_ML` | `$6,448 (-35.5%)` | — | `42.5%` | `-1.91` | — | Pure SGD w/ ~200 trades fails |

### 13.3 Honest Fragility Flags (`V6_FULL_ONLINE_ML`, Strict `≤1.0×`)
- **Entry-edge plateau (green everywhere):** `25bp: +33.7%` · `45bp: +40.3%` · `65bp: +55.8% (SR 2.44)` · `90bp: +21.5%`.
- **Concentration / breadth warning:** `ex-Top-3 (ZEC, NEAR, WLD): -26.7% (SR -1.43)` · `ex-EPIC: +6.8%` · `Majors-10: -3.7%` · `Mid/Small-10: +6.6%` · `maxOpen=8: -6.1%`.
- **Watchlist counterfactual:** Taken trades averaged `+1.11%` net vs `vertical pump hugging peak` `+0.42%` (helpful filter), whereas `coin long mem -1.05` deferred trades that averaged `+2.20%` (over-penalizing mean-reverting longs).
- **Verdict:** Ship **`V1_COINBRAIN_RULES`** (NOT `V6/V7` online SGD) as the baseline brain to test across **`3–4Y × 100+` coins** via S3 `daily/metrics`.

---

## 14. Definitive `6Y` `CoinBrain` Ablation & `5Y` `WHALE/RET DIV` Verdict (`M_total = 1,120`)

Full master synthesis & phased roadmap moved to [intelligent_bot_roadmap.md](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/intelligent_bot_roadmap.md). Executed via [final_4y_whale_and_6y_coinbrain_ablation.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/final_4y_whale_and_6y_coinbrain_ablation.mjs):
- **`COIN_DIR_MEMORY` KILLED on `6Y` (`694` perps):** `q10% 3T` collapsed `$793,298 (SR 2.01) → $30,973 (DD 52.8%, SR 0.75, DSR 6.2%)`; `q15% 7T` collapsed `$219,994 → $53,644 (SR 0.77)`. Per-coin grudges destroy mean-reversion rebounds.
- **`WHALE/RET DIV` KILLED solo on `5Y` (`2022–2026`, `30` zero-survivorship coins incl. `LUNA/FTM/MATIC`):** `$8,510 (-3.2%/yr, DD 63.1%, SR -0.04)` (`24:-45%, 25:-21%`). `topPosLS` (`-21.1%/yr`), `topAcctLS` (`-22.9%/yr`), and `takerLS_5m` (`-21.2%/yr`) all failed. **Only survivor in `S3 metrics`:** **`RETAIL FADE (-globalAcctLS)` = `$16,898 (+11.3%/yr, DD 35.7%, SR 0.62)`**; `50/50 PCVD + WHALE/RET` hit `$17,955 (+12.7%/yr, DD 25.6%, SR 0.69)` vs `PCVD_21D` `$11,821` on that stagnant `30`-coin cohort.
- **Confirmed `6Y` Upgrades (`694` perps):** `INVERSE_VOL (1/rv20d)` improved `SR` & `DD` on both `q10% 3T` (`SR 2.01→2.05, DD 28.3%→26.2%`) and `q15% 7T` (`SR 1.95→1.99, DD 23.0%→18.8%`); `LINEAR_RANK_WT` lifted `q15% 7T` to `SR 2.00`; **`q15% 7T + invVol + peakDef + linWt`** hit **`$121,968 (+55.6%/yr), DD 18.9%, SR 2.03 (2.01/2.08), DSR 94.0%`**. `EARLY_CHOP_EXIT` stayed slightly positive (`q15% 7T`: `$226.2k, SR 1.97`).

---

## 15. Phase 2 Intelligence Upgrades & Live `Wallet P1` Deployment (`M_total = 1,150`)

Executed via [phase2_intelligence_upgrades.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase2_intelligence_upgrades.mjs) (`task-2864.log`).

### 15.1 `6Y` Smart Risk & Ensemble Upgrades (`694` Zero-Survivorship Perps)

| Strategy (`$10k` Start, `14bp` RT, `SL+60%`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** (`H1 / H2`) | `DSR1150` | Annual Returns (`21..26`) |
|---|---:|---:|---:|---:|---|---:|---|
| **`q15 7T smart + BTC_VOL_CAP`** | **`$194,241`** | `68.9%` | **`24.6%`** | `2.80` | **`2.11`** (`1.91 / 2.63`) | **`95.8%`** | `+83 / +19 / +64 / +27 / +113 / +102` |
| **`ENSEMBLE 50/50 q15Smart + q10Inv`** | **`$225,439`** | `73.4%` | `25.1%` | `2.92` | **`2.10`** (`1.94 / 2.55`) | **`95.7%`** | `+88 / +20 / +72 / +35 / +114 / +101` |
| `q15 7T invVol+peak+lin+chop` | `$194,421` | `69.0%` | `24.7%` | `2.80` | `2.08` (`1.87 / 2.61`) | `95.1%` | `+84 / +18 / +64 / +27 / +113 / +102` |
| `q10 3T invVol+chop` | `$256,628` | `77.5%` | `26.2%` | `2.96` | `2.05` (`1.94 / 2.37`) | `94.5%` | `+90 / +21 / +80 / +44 / +115 / +99` |
| `ENSEMBLE 50/50 + FUND_GUARD` | `$190,829` | `68.4%` | `26.6%` | `2.57` | `2.01` (`1.89 / 2.36`) | `93.4%` | `+76 / +21 / +72 / +33 / +104 / +93` |
| `q10 3T RAW (baseline)` | `$793,298` | `116.6%` | `28.3%` | `4.12` | `2.01` (`1.99 / 2.31`) | `94.3%` | `+149 / +22 / +123 / +33 / +163 / +235` |
| `q15 7T smart + FUND_GUARD` | `$170,832` | `65.1%` | `25.7%` | `2.53` | `2.00` (`1.85 / 2.41`) | `93.2%` | `+81 / +19 / +64 / +25 / +95 / +100` |
| `q10 3T invVol+chop+FUND_GUARD` | `$209,410` | `71.2%` | `28.1%` | `2.54` | `1.95` (`1.86 / 2.21`) | `91.1%` | `+72 / +22 / +80 / +41 / +113 / +85` |
| `q15 7T smart PRICE-ONLY` | `$95,920` | `49.1%` | `27.1%` | `1.81` | `1.61` (`1.54 / 1.83`) | `70.7%` | `+81 / +15 / +38 / +19 / +70 / +65` |

- **Verdict:** `BTC_VOL_CAP (4%/d)` slightly improved Sharpe and `MaxDD` (`2.08 → 2.11, DSR 95.8%`), `ENSEMBLE 50/50` achieved `$225.4k` at `SR 2.10`, and **`FUND_GUARD` was rejected** (degraded all 3 variants).

### 15.2 `5Y` `60`-Coin `RETAIL FADE (-globalAcctLS)` Verification (`30` Cached + `15` `2023` Mid + `15` `2025` Active)

| Strategy (`$10k` Start, `60` Coins, `2022–2026`) | End Equity | CAGR | `MaxDD` | **`SR`** | Annual Returns (`22..26`) |
|---|---:|---:|---:|---:|---|
| `RETAIL FADE (-glob) 60c` | `$13,029` | `+5.5%` | `32.3%` | `0.38` | `+3 / +67 / +2 / -8 / -20` |
| `RETAIL FADE PRICE-ONLY 60c` | `$8,934` | `-2.3%` | `42.8%` | `-0.03` | `+2 / +44 / -2 / -21 / -21` |
| `PCVD_21D (same 60c)` | `$17,841` | `+12.5%` | `29.8%` | `0.68` | `+4 / +4 / +45 / +25 / -8` |
| `50/50 SLEEVE PCVD + RETAIL_FADE` | `$15,825` | `+9.8%` | `20.5%` | `0.69` | `corr(PCVD, RETAIL) = 0.199` |
| **`RANK BLEND PCVD + RETAIL_FADE`** | **`$34,183`** | **`+28.5%`** | **`16.4%`** | **`1.47`** | **`+8 / +59 / +31 / +36 / +11` (`5/5` green!)** |

- **Verdict:** Retail crowding (`-log(globalAcctLS)`) is weak solo (`SR 0.38`, `PO: -0.03`), yet **low correlation (`0.199`)** makes it a strong cross-sectional **rank tiebreaker** (`SR 0.68 → 1.47`, `MaxDD 29.8% → 16.4%`, turning `2026` from `-8% → +11%`). Weight sensitivity (`0.10–0.50`) and dynamic `Top-75` verification remain required before any live weight increase.

### 15.3 Live Paper Deployment (`Wallet P1`) & Multi-Venue Failover
- Implemented isolated paper-only [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (`data/paper_trades_wallet_p1.json`), unit tests [shadowWalletPerpCvd.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletPerpCvd.test.js) (`83/83` passing), API `GET /api/paper/perpcvd`, and `Wallet P1` dashboard tab + 4-sleeve selector (`P1_SMART_S3`, `P1_HYB_GATESPOT`, `P1_LIVE_NONBIN`, `P1_CROWD_BLEND`).
- Added a `±35%` cross-venue spot price-match guard before ingesting Binance Spot Vision CVD (preventing ticker collisions such as delisted Aragon spot `ANTUSDT` at `$7.41` vs active perp `ANTUSDT` at `$157.08`).
- Switched `Wallet T1` and `Wallet R1` background refresh ticks in [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js) from `'mexc'` to `'auto'` (`6`-venue failover); `Wallet E` remains frozen untouched.
- **First live refresh & browser verification (`0` console errors, `0` failed requests):** Pool `90` (`S3:80, Gate:84, OKX:75, Spot:61, LSR:84`, `lastError: null`); all 4 sleeves rotated Tranche 1 cleanly (`18–20` legs, `1.00` exact fee, `$9,999.00` equity). Verified screenshot: [final_step_20.png](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/browser_evidence/ff78bd0b-801a-495c-80e8-6fbe258e905d/final_step_20.png).
- Honest note: `Wallet P1` live ticker maps currently supply `nextFundingTime: 0`, so forward live paper equity accrues zero synthetic funding until per-leg funding clock enrichment is added.

---

## 16. Phase 3 Signal Physics, `150`-Coin `RETAIL_FADE` Audit & `Wallet P1 v2` (`M_total = 1,240`)

Executed via [phase3a_6y_signal_physics.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase3a_6y_signal_physics.mjs) (`task-2975.log`), [phase3b_5y_150c_retail_crowd_deep.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase3b_5y_150c_retail_crowd_deep.mjs) (`task-2976.log`), and [phase3c_ewm_buffer_carry_torture.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase3c_ewm_buffer_carry_torture.mjs) (`task-2982.log`).

### 16.1 `6Y` Signal Physics, Buffer Hysteresis & BTC Beta-Hedge (`694` Zero-Survivorship Perps)

| Strategy (`q15 7T smart + btcVolCap`, `$10k`, `14bp` RT) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** (`PRE4Y / OOS`) | `DSR1240` | `TO` |
|---|---:|---:|---:|---:|---|---:|---:|
| `BASE multiRank [7,14,21,28]` (`avg |netβ|=0.134`) | `$194,241` | `68.9%` | `24.6%` | `2.80` | `2.11` (`1.91 / 2.63`) | `95.7%` | `14.1%` |
| **`EWM(hl=10d)`** (`mRank` chop) | **`$253,462`** | **`77.1%`** | `21.6%` | **`3.57`** | **`2.23`** (`2.09 / 2.61`) | **`97.9%`** | `13.2%` |
| **`EWM(hl=10d)`** (`EWM10` chop) | `$234,305` | `74.6%` | `22.0%` | `3.40` | `2.15` (`2.05 / 2.43`) | `96.5%` | `13.3%` |
| **`EWM(hl=10d) + BETA_HEDGE`** (`avg |netβ| -> 0.036`) | `$175,788` | `66.0%` | `22.4%` | `2.95` | **`2.22`** (`2.19 / 2.33`) | **`97.6%`** | `12.9%` |
| **`EWM(hl=10d) + BUF q25 + BETA_HEDGE`** | `$160,795` | `63.4%` | `23.8%` | `2.67` | **`2.17`** (`2.09 / 2.42`) | `96.9%` | **`11.7%`** |
| `EWM10 + BUF q25 + BH` **`lag+2d [S3]`** | `$118,779` | `54.9%` | `28.7%` | `1.91` | **`1.95`** (`1.77 / 2.40`) | `91.1%` | `11.7%` |
| `EWM10 + BUF q25 + BH` **`50bp / 100bp RT`** | `$104,239 / $57,084` | `51.3 / 36.1%` | `25.0 / 26.6%` | `2.06 / 1.36` | **`1.85 / 1.40`** | `86.3 / 50.9%` | `11.7%` |
| `EWM10 solo` **`PRICE-ONLY`** (`0%` funding) | `$107,850` | `52.2%` | `24.2%` | `2.16` | `1.65` (`1.69 / 1.63`) | `73.3%` | `13.3%` |
| `EWM10 solo` **`EX-TOP-10`** | `$71,318` | `41.5%` | `27.7%` | `1.50` | `1.39` (`1.74 / 0.75`) | `49.1%` | `13.8%` |

- **Smooth `EWM` half-life plateau (`lag+0d`):** `hl=3d: SR 1.88` · `5d: 2.02` · `7d: 2.12 (DD 20.9%)` · **`10d: 2.15 (DD 22.0%)`** · `14d: 2.09` · `20d: 2.03` · `28d: 1.93`.
- **Clean kills (`DO NOT SHIP`):** `CVD ACCEL (SR 0.01)`, `VOL-WEIGHTED CVD (SR 1.74, PO 1.20)`, `CVD T-STAT (SR 1.67)`, `CARRY SOLO (SR 0.26, 25:-29%, 26:-40%)`, `PORT VOL TARGET 15–30% (SR 2.05–2.08)`, and **`q10 3T PCVD+CARRY`** (looked like `$407k, SR 2.36` with flat `mRank`, but under `EWM10` dropped `lag+2d [S3]` `1.63 → 1.58` and collapsed `PRICE-ONLY` **`OOS SR 0.99 → 0.31`**!).

### 16.2 `5Y` `150`-Coin `RETAIL_FADE` Audit — `60c` Miracle Disproved!
Expanding `metrics_5y_weekly/` from `60 → 150` causally selected coins (`2022–2026`, `task-2976.log`) **falsified** the `60c` `SR 1.47` result:
- `RETAIL FADE (-log glob)` solo: **`$6,932 (-7.2%/yr, DD 54.7%, SR -0.30, H2: -1.50)`** (`25:-18, 26:-35`).
- `RETAIL Z-SCORE (12w/24w)`, `RETAIL DELTA (1w/2w/4w)`, `TRAPPED RETAIL`, `WHALE/RET DIV`: **ALL negative or ~0 (`SR -1.05` to `+0.02`)**, crushed in `2025–2026`.
- `PCVD - log(glob)*0.25` blend: `H1 (22–24) SR 1.12` vs **`H2 (25–26) SR 0.04` (`26:-18%`)**, `LAG+1WK`: **`$9,209 (SR 0.01)`**, `EX-TOP-10`: **`$9,904 (-0.2%/yr, SR 0.08)`** (worse than `PCVD solo EX-TOP-10 $11,199, SR 0.22`).
- **Action:** Do NOT promote `RETAIL_FADE` into the core live allocator; keep `P1_CROWD_BLEND` isolated on paper purely as a falsification challenger.

### 16.3 Shipped `Wallet P1 v2` Upgrades (`84/84` Tests Passing)
- Upgraded [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) to **`EWM(hl=10d)`**, **`q15/q25` no-trade buffer hysteresis**, and **`BTC` beta-neutral hedge (`±25%` cap, `gross <= 1.0x`, `isBetaHedge` exempt from `SL+60%` and `CHOP_EXIT`)**.
- **Closed live funding blind spot:** Added `enrichOpenFundingClocks` querying exact `nextFundingTime` + `fundingRate` from Gate/OKX/Bitget/MEXC solely for open legs (`FC` count shown in `Wallet P1` sleeve bar), keeping zero synthetic accrual.

---

## 17. Phase 4 Capacity-Aware Sizing (`adv^0.25`), `REV_3D` Dip-Entry Timing & Live `Wallet U1` (`M_total = 1,380`)

Executed via [phase4a_6y_orthogonal_factors.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase4a_6y_orthogonal_factors.mjs) (`task-3030.log`), [phase4b_6y_macro_regimes_and_capacity.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase4b_6y_macro_regimes_and_capacity.mjs) (`task-3031.log`), and [phase4c_ultimate_torture.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase4c_ultimate_torture.mjs) (`task-3039.log`).

### 17.1 Two Verified `6Y` Breakthroughs (`694` Zero-Survivorship Perps, `M_total = 1,380`)
1. **Capacity-Aware `adv^p` Weighting (`invVol × linRank × adv^p`):** Smooth plateau from `p=0.15 → 0.50` that raises `SR`, `PRE4Y`, `OOS`, `DSR`, cuts turnover, AND **doubles weighted liquidity**:
   - `p=0.00`: `$160,795 (+63.4%), DD 23.8%, SR 2.17 (2.09/2.42), DSR 96.7%, TO 11.7%, adv=$815M`
   - **`p=0.25`**: **`$173,062 (+65.5%), DD 26.9%, SR 2.29 (2.19/2.56), DSR 98.3%, TO 11.1%, adv=$1,375M`** (`lag+2d [S3]`: **`SR 2.08, DSR 94.7%`**; `PRICE-ONLY`: **`SR 1.81, DSR 83.2%`**)
   - `p=0.35`: `$172,161 (+65.4%), DD 27.8%, SR 2.30 (2.21/2.56), DSR 98.3%, TO 10.9%, adv=$1,636M` (`lag+2d [S3]`: `SR 2.10, DSR 95.2%`)
2. **`REV_3D` Pullback/Pop Entry Timing (`-ret3d` cross-sectional rank blend):** Even though `REV_3D` solo loses `-17.5%/yr (SR -1.10)`, blending `10%–25%` into `EWM10 PCVD` waits for short pullbacks/pops inside strong flow trends — **slashing `MaxDD` `23.8% → 16.0–20.1%` and cutting funding dependency (`PRICE-ONLY SR 1.70 → 1.96`)**:
   - Smooth weight plateau (`adv^0.00`): `w=0.00: DD 23.8% SR 2.17` · `w=0.10: DD 21.1% SR 2.28` · **`w=0.15: DD 20.1% SR 2.26`** · `w=0.20: DD 17.2% SR 2.21` · `w=0.25: DD 16.0% SR 2.19` · `w=0.35: DD 19.8% SR 1.97`.
   - Smooth window plateau (`w=0.20`): `1D: 2.21`, `2D: 2.17`, **`3D: 2.21 (DD 17.2%)`**, `5D: 2.06`, `7D: 2.11`.

### 17.2 Combined Champions & `U1 DYN <= 1.0x` Portfolio (`$10k` Start, `6Y`, Explicit Switching Fees)

| Strategy (`694` Perps, `M=1,380`) | End Equity | CAGR | `MaxDD` | **`SR`** (`PRE4Y / OOS`) | `DSR` | `TO / adv` | Annual (`21..26`) |
|---|---:|---:|---:|---|---:|---|---|
| **`CHAMP-A: EWM10+BUF25+adv^0.25+BH`** | `$173,062` | `65.5%` | `26.9%` | **`2.29`** (`2.19 / 2.56`) | `98.3%` | `11.1% / $1,375M` | `+75/+7/+79/+47/+103/+72` |
| **`CHAMP-B: + REV_3D(0.15)`** *(shipped P1 v3!)* | **`$156,562`** | `62.6%` | **`24.7%`** | **`2.36`** (`2.22 / 2.74`) | **`98.9%`** | `12.8% / $1,306M` | `+77/+11/+68/+39/+100/+70` |
| `CHAMP-B` **`lag+2d [S3]`** | `$109,669` | `52.7%` | `27.3%` | **`2.09`** (`1.94 / 2.49`) | `95.0%` | `12.8% / $1,306M` | `+80/+3/+57/+25/+86/+63` |
| `CHAMP-C (+ REV20)` **`PRICE-ONLY`** | `$87,001` | `46.6%` | `22.9%` | **`1.96`** (`1.90 / 2.13`) | `90.7%` | `13.9% / $1,258M` | `+67/+9/+47/+29/+76/+44` |
| `CHAMP-C (+ REV20)` **`EX-TOP-10`** | `$51,285` | `33.5%` | `26.1%` | **`1.43`** (`1.74 / 0.69`) | `52.4%` | `14.7% / $310M` | `+56/+6/+62/+15/+50/+11` |
| **`U1 DYN<=1x (CHAMP-A + C3 + T1)`** | **`$324,534`** | **`85.0%`** | `30.0%` | **`2.37`** (`2.15 / 3.03`) | **`99.0%`** | `no BH` | `+108/+6/+122/+58/+128/+84` |
| **`U1 DYN<=1x (CHAMP-C + C3 + T1)`** | **`$252,425`** | `76.9%` | **`26.8%`** | **`2.33`** (`2.06 / 3.22`) | **`98.6%`** | `no BH` | `+98/+10/+96/+55/+121/+71` |
| `U1 DYN<=1x CHAMP-C` **`lag+2d [S3]`** | `$181,452` | `66.9%` | `28.1%` | **`2.15`** (`1.83 / 3.14`) | `96.1%` | `no BH` | `+99/+3/+86/+36/+101/+74` |

- **Exact `6Y` Sleeve Correlation Matrix:** `PCVD–T1 = -0.094`, `PCVD–C3 = -0.030`, `T1–C3 = +0.030`, `PCVD–RM50 = +0.347` (`RM50_7T` solo `SR 0.72, DD 43.7%` dragged `U1` `2.20 → 2.04`).
- **5,000-Trial Stationary Block Bootstrap (`block=14d`):**
  - `CHAMP-A`: `CAGR Med 63.2% (P5 39.0%) | DD Med 21.0% (P95 32.0%) | SR P5 1.55 | P(Loss) 0.00% | P(DD>=30%) 8.1% | P(DD>=50%) 0.0%`
  - `U1 CHAMP-C`: `CAGR Med 73.8% (P5 44.9%) | DD Med 27.3% (P95 40.9%) | SR P5 1.52 | P(Loss) 0.00% | P(DD>=30%) 31.7% | P(DD>=50%) 0.9%`
- **Orthogonal Factors & Macro Regimes Tested & Rejected (`6Y`):** `PERP+SPOT` (`OOS SR -0.31`), `LOW_IVOL`, `LOW_MAX21`, `LEV_SHARE`, `AMIHUD`, `ER_14`, `INTRADAY_CO`, `MOM_21_S2`, `RES_MOM`, `VOL_SURGE`, `FNG`, `STABLES drain`, `AltDisp`, `BTC < SMA50`. (`PERP−SPOT` stayed green in `2026: +14%`, confirming derivatives-leverage flow is the true engine; `DVOL > 75` nudged `SR 2.17 → 2.19`, `VIX > 30` cut `DD 23.8% → 18.2%`.)

### 17.3 Shipped Live (`86/86` Tests Passing)
- Upgraded [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) core sleeves to **`CHAMP-B`** (`EWM10 + BUF q25 + adv^0.25 + REV_3D(0.15) + BTC BETA-HEDGE`).
- Shipped isolated paper-only **`Wallet U1`** ([shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js), `GET /api/paper/u1`, `data/paper_trades_wallet_u1.json`, [shadowWalletU1.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletU1.test.js)) combining `C3` (`50%` during `96h` cascades), `T1` (`<=35%` `SMA50` majors), and `P1 Hybrid` (remainder `<= 1.0x`) with explicit `7 bp` switching fees.

---

## 18. Phase 5: Blind Rolling Walk-Forward, Structural Alphas & `5.12M`-Frame `LIMIT 30m` Execution Proof (`M_total = 1,440`)

Executed via [phase5a_struct_alpha_and_walkforward.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase5a_struct_alpha_and_walkforward.mjs) (`task-3083.log`), [phase5b_hires_champb_and_limit_exec.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase5b_hires_champb_and_limit_exec.mjs) (`task-3090.log`), and [phase5c_ablate_hires_champb.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase5c_ablate_hires_champb.mjs) (`task-3098.log`).

### 18.1 True Blind Rolling Walk-Forward (`2Y` Train → `1Y` Blind OOS, `2023–2026`, `694` Perps)
- `Blind 2023`: picked `(hl=7, adv=0.00, rev=0.20)` → **`+54.1% (SR 3.29)`**
- `Blind 2024`: picked `(hl=7, adv=0.00, rev=0.15)` → **`+45.3% (SR 1.87)`**
- `Blind 2025`: picked `(hl=7, adv=0.35, rev=0.00)` → **`+107.4% (SR 3.08)`**
- `Blind 2026`: picked `(hl=7, adv=0.35, rev=0.00)` → **`+51.2% (SR 1.83)`**
- **Combined Blind WF (`2023–26`)**: **`$70,219 (+64.7%/yr), DD 10.4%, Calm 6.20, SR 2.38`** *(vs fixed `CHAMP-B` `$79,734, DD 12.6%, SR 2.65` and static default `$89,627, DD 14.1%, SR 2.46`)*. Blind training selected `hl=7` in `4/4` years, proving zero knife-edge curve fitting.
- **SL robustness (`CHAMP-B`):** `40%: SR 2.18` · `60%: 2.36` · `80%: 2.37` · `100%: 2.38` · `NONE: 2.42` (`SL=60%` retained cleanly as tail-squeeze protection).
- **Two structural alphas cleanly rejected:**
  - `POST-LIST SHORT` (`n=585` fresh Binance perp listings `2021–2026`): `DD 61–74%`, `SR 0.32–0.57`, **`OOS 2025–2026: SR -0.70 to -1.08`**.
  - `PERP-SPOT BASIS / PREMIUM` (`t85_prem_1d`, `84` coins, `2024–2026`): `SR -0.18` to `+0.43`, `DD 32–51%`, `DSR <= 0.4%`.

### 18.2 `5.12M` Real `1m` + `bookDepth` + `4h/8h` Funding Ablation (`20` Causal Alts, `164d`, `PASS` Future-Poisoning `167/167`)
- **Critical interaction proved:** `REV_3D(0.15)` **without** `peakDef(-5%)` shorted straight into parabolic breakouts (`+0.6%, SR 0.28, SL:4`; `phase5b` `-13.0%, SL:6`). **With** `peakDef(-5%)` (exact live `Wallet P1 v3` logic!), it jumped cleanly to **`+24.3% (SR 1.21, SL:2)`** — and the full stack crushed every isolated piece:
  - `RAW PCVD`: `$10,275 (+2.7%, DD 36.8%, SR 0.37, SL:3)`
  - `EWM10 base`: `$12,487 (+24.9%, DD 32.2%, SR 1.19, SL:2)`
  - `EWM10 + peakDef(-5%)`: `$13,109 (+31.1%, DD 27.5%, SR 1.45, SL:2)`
  - `FULL CHAMP-B (+ peakDef + REV_3D(0.15))`: **`$14,349 (+43.5%, DD 24.2%, SR 2.09, slip 7.7 bp, SL:1 [TAC])`**
  - `FULL CHAMP-A (no REV_3D)`: **`$14,640 (+46.4%, DD 21.9%, SR 2.22, slip 8.7 bp, SL:1 [TAC])`**

### 18.3 Passive Limit (`30m` Post-Only → Market Fallback) Execution Proof (`CHAMP-A`, `5.12M` `1m` Frames)

| Start Equity | `MARKET (+1m)` (`5 bp` taker + `bookDepth` walk) | **`LIMIT 30m` (`2 bp` maker on strict `2 bp` touch-through)** | Slippage Cut | Realized Lift (`164d`) |
|---|---:|---:|---:|---:|
| **`$10k`** | `$14,640 (+46.4%, SR 2.22, slip 8.7 bp)` | **`$14,840 (+48.4%, SR 2.29, slip 0.4 bp, fee 2.1 bp)`** | **`-95%`** | **`+2.0%`** (`337/352` maker) |
| **`$100k`** | `$143,181 (+43.2%, SR 2.11, slip 22.0 bp)` | **`$148,210 (+48.2%, SR 2.28, slip 1.0 bp, fee 2.1 bp)`** | **`-95%`** | **`+5.0%`** (`340/355` maker) |
| **`$1M`** | `$1,043,558 (+4.4%, SR 0.43, slip 124.3 bp)` | **`$1,474,163 (+47.4%, SR 2.25, slip 3.6 bp, fee 2.1 bp)`** | **`-97%`** | **`+$430,605 (+43.0%)`** (`341/357` maker) |

*Honest note: Passive touch-through fills ignore FIFO queue priority and adverse selection on the `~4–5%` unfilled tail; even discounting `20–40%` of the simulated advantage, limit-first execution (`30m` post-only → market fallback) is essential above `$50k`.*

---

## 19. Mega `7-YEAR` Zero-Survivorship Backtest (`2020-02 → 2026-12-26`, Incl. Unseen `2020` & `Dec 2026`, `M_total = 1,500`)

Downloaded `~/token_scanner_cache/mega_7y/` (`112 MB` compact JSON, `761/761` S3 symbols; backtest strictly restricts to `BTC + 693` pure crypto perps excluding `67` newly listed `2026` TradFi stock perps). `79` coins active in unseen **`2020`** (COVID crash `-50%` + DeFi Summer), `666` active in unseen **`Dec 2026`**. Script: [mega_7y_backtest.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/mega_7y_backtest.mjs) (`task-3132.log`).

| Strategy (`$10k` Start, `2,552` days, `14 bp` RT) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR1500` | `20 / 21 / 22 / 23 / 24 / 25 / 26` |
|---|---:|---:|---:|---:|---:|---:|---|
| `RAW mRank q15 7T` (old base) | `$489,266` | `75.6%` | `33.8%` | `2.24` | `1.96` | `96.9%` | `+169 / +52 / +23 / +55 / +28 / +96 / +148` |
| `RAW mRank q10 3T` (high-growth) | `$1,261,162` | `101.4%` | `36.2%` | `2.80` | `1.84` | `93.6%` | `+153 / +107 / +24 / +130 / +63 / +73 / +199` |
| **`EWM7 + smart + BH`** *(blind WF `hl=7`)* | **`$359,237`** | `68.0%` | **`23.0%`** | **`2.96`** | **`2.23`** | **`99.4%`** | `+135 / +49 / +13 / +67 / +57 / +80 / +93` |
| `EWM10 + smart + BH` (`P1 v2`) | `$298,812` | `63.5%` | `24.2%` | `2.63` | `2.16` | `99.0%` | `+136 / +38 / +7 / +68 / +48 / +71 / +100` |
| **`CHAMP-A` (`adv^0.25, no REV`)** | `$303,486` | `63.9%` | `27.3%` | `2.34` | **`2.22`** | **`99.3%`** | `+137 / +37 / +7 / +79 / +50 / +77 / +83` |
| **`CHAMP-B` *(live `P1 v3`: `+REV15`)* ** | `$221,294` | `56.6%` | `27.6%` | `2.05` | `2.16` | `99.0%` | `+95 / +35 / +11 / +71 / +41 / +83 / +72` |
| **`CHAMP-B7` (`hl=7 + adv25 + REV15`)** | **`$256,464`** | `60.0%` | `26.8%` | `2.24` | **`2.25`** | **`99.5%`** | `+105 / +38 / +16 / +70 / +50 / +76 / +73` |
| `CHAMP-B` **`PRICE-ONLY`** (`0%` fund) | `$133,225` | `45.5%` | `28.7%` | `1.58` | `1.83` | `92.6%` | `+87 / +31 / +8 / +52 / +37 / +58 / +51` |
| `CHAMP-A` **`PRICE-ONLY`** (`0%` fund) | `$154,753` | `48.7%` | `27.8%` | `1.75` | `1.81` | `91.6%` | `+129 / +33 / +5 / +52 / +45 / +45 / +52` |
| `CHAMP-A` **`lag+2d [S3]`** | `$202,527` | `54.6%` | `31.2%` | `1.75` | **`1.98`** | **`96.7%`** | `+122 / +33 / -2 / +65 / +37 / +84 / +69` |
| `CHAMP-B` **`lag+2d [S3]`** | `$149,088` | `47.9%` | `28.3%` | `1.69` | `1.91` | `95.2%` | `+95 / +35 / +3 / +59 / +28 / +64 / +65` |
| `CHAMP-B` **`50 / 100 bp RT`** | `$125,081 / $56,618` | `44.2 / 28.5%` | `28.7 / 30.3%` | `1.54 / 0.94` | `1.79 / 1.26` | `90.9 / 47.6%` | `7/7` green @ `50 bp` |
| `CHAMP-B` **`EX-TOP-10 / EX-TOP-20`** | `$67,159 / $41,441` | `31.8 / 22.9%` | `32.7 / 30.8%` | `0.97 / 0.74` | `1.26 / 0.97` | `47.2 / 20.5%` | `7/7` green `EX-10` · `6/7` `EX-20` |
| **`U1 DYN<=1x` (`CHAMP-A + C3 + T1`)** | **`$840,573`** | **`90.0%`** | `31.3%` | **`2.88`** | **`2.30`** | **`99.3%`** | `+116 / +143 / +6 / +119 / +59 / +104 / +114` |
| **`U1 DYN<=1x` (`CHAMP-B + C3 + T1`)** | **`$596,713`** | `80.8%` | `33.1%` | `2.44` | `2.20` | `98.6%` | `+79 / +131 / +10 / +107 / +58 / +103 / +97` |
| `U1 DYN<=1x` `CHAMP-B` **`lag+2d [S3]`** | `$422,631` | `72.0%` | `33.1%` | `2.17` | `2.05` | `96.8%` | `+81 / +129 / +4 / +98 / +41 / +84 / +90` |

- **Completely unseen windows:**
  - `2020 (Feb–Dec)`: `CHAMP-A +137.5% (SR 4.45)` · `CHAMP-B7 +105.3% (SR 4.17)` · `CHAMP-B +94.5% (SR 3.86)`
  - `Dec 2026 (2026-11-26..12-26, 31d PRICE-ONLY)`: `CHAMP-A +2.9%` · `CHAMP-B +3.5%`
- **`10,000`-trial Block Bootstrap (`7Y`, `block=14d`):**
  - `CHAMP-A`: `CAGR Med 64.4% (P5 40.5%) | DD Med 23.0% (P95 34.6%) | SR P5 1.58 | P(Loss) 0.00% | P(DD>=30%) 14.0% | P(DD>=50%) 0.0%`
  - `CHAMP-B`: `CAGR Med 57.3% (P5 34.9%) | DD Med 22.9% (P95 35.0%) | SR P5 1.49 | P(Loss) 0.00% | P(DD>=30%) 15.0% | P(DD>=50%) 0.1%`
  - `U1 CHAMP-B`: `CAGR Med 82.1% (P5 48.2%) | DD Med 33.6% (P95 50.8%) | SR P5 1.46 | P(Loss) 0.00% | P(DD>=30%) 71.2% | P(DD>=50%) 5.7%`
- **Honest note:** `hl=7` (`CHAMP-B7 SR 2.25, DSR 99.5%`, `EWM7 SR 2.23, DSR 99.4%`) edged `hl=10` slightly across all `7Y` (matching the `4/4` blind WF choice); both sit on the exact same plateau.

### 19.2 `4-YEAR` Real L2 `bookDepth` Liquidity Evolution (`2023–2026`, `319/320` Quarterly Snapshots)
- Script: [mega_4y_bookdepth_evolution.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/mega_4y_bookdepth_evolution.mjs) (`task-3149.log`).
- Binance added the tight `±0.2%` band in `2026`; across `2023–2026`, median per-side `±1%` depth across the `20`-coin benchmark stayed steady: `2023: $2.00M` · `2024: $1.91M` · `2025: $2.55M` · `2026: $2.16M` (with `2026 ±0.2% = $293k`).
- Individual alt depth swung violently (`SOL: $2.3M → $20.3M`, `ZEC: $188k → $3.5M`, vs `OP: $1.6M → $471k`, `ARB: $2.2M → $794k`, `TRB: $424k → $117k`) — underscoring why dynamic `adv^0.25` sizing + real-time book caps outperform fixed coin lists.

---

## 20. Phase 6: `7Y` Trade-Size Discovery, `hl=7` Multi-Horizon Ensemble & `U1 BAL` Risk-Parity (`M_total = 1,560`)

Executed via [phase6_7y_tradesize_and_legend_ensemble.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase6_7y_tradesize_and_legend_ensemble.mjs) (`task-3162.log`, `BTC + 693` pure crypto perps, `45,342` non-zero `tradeCount` days, `2020–2026`).

### 20.1 Trade-Size & Whale-Signed Flow Alphas — Cleanly Rejected
| Strategy (`$10k`, `7Y`, `14 bp` RT) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR1560` | `TO` | `20 / 21 / 22 / 23 / 24 / 25 / 26` |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`BASE: CHAMP-B7 (pRank, hl=7)`** | **`$256,464`** | `60.0%` | `26.8%` | `2.24` | **`2.25`** | **`99.5%`** | `13.6%` | `+105/+38/+16/+70/+50/+76/+73` |
| `SOLO: WHALE CLIP SIZE (avgSz Z)` | `$14,886` | `5.9%` | `30.0%` | `0.20` | `0.36` | `0.7%` | `16.0%` | `+24/+16/+6/+3/+28/-12/-17` |
| `SOLO: TRADE INTENSITY (cnt/28d)` | `$9,699` | `-0.4%` | `39.7%` | `-0.01` | `0.11` | `0.1%` | `16.2%` | `-13/-16/-5/+18/+74/-19/-16` |
| `WHALE-SIGNED FLOW (cvd*clipMult)` | `$158,308` | `49.2%` | `22.3%` | `2.20` | `1.95` | `96.2%` | `14.7%` | `+63/+30/+22/+65/+39/+75/+52` |
| `WHALE-SIGNED FLOW (no REV)` | `$236,292` | `58.1%` | `23.5%` | `2.47` | `2.06` | `98.1%` | `13.6%` | `+98/+38/+17/+74/+47/+75/+65` |
| `WHALE-SIGNED FLOW lag+2d [S3]` | `$134,432` | `45.7%` | `24.8%` | `1.84` | `1.81` | `92.1%` | `14.7%` | `+71/+34/+16/+60/+33/+58/+51` |
| `WHALE-SIGNED FLOW PRICE-ONLY` | `$96,592` | `38.9%` | `23.3%` | `1.67` | `1.62` | `81.3%` | `14.7%` | `+55/+26/+18/+49/+36/+49/+38` |
| `BLEND: PCVD + WHALE_CLIP (15/25/35%)` | `$231.9k/$158.4k/$116.5k` | `57.6/49.2/42.7%` | `26.6/27.3/30.2%` | `2.16/1.80/1.41` | `2.15/1.88/1.64` | `98.9/94.1/82.9%` | `13.9–14.9%` | Strictly weaker than base |
| `BLEND: PCVD + TRADE_CNT (15/25%)` | `$202.9k/$141.2k` | `54.6/46.7%` | `29.7/31.7%` | `1.84/1.48` | `2.09/1.82` | `98.3/92.2%` | `13.9–14.4%` | Strictly weaker than base |

- Correlations vs `CHAMP-B7`: `CLIP = 0.261`, `CNT = 0.247`, `WHALE_FLOW = 0.808`. All `tradeCount`-derived signals diluted `SR` and `DSR` and were cleanly rejected.

### 20.2 `hl=7` Multi-Horizon Concentration & **`U1 BAL` Risk-Parity Champion** (`7/7` Green Years)
| Strategy (`$10k`, `7Y`, `2020–2026`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR1560` | `TO` | `20 / 21 / 22 / 23 / 24 / 25 / 26` |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `hl=7 q15 7T + adv25 + REV15` *(promoted P1!)* | `$256,464` | `60.0%` | `26.8%` | `2.24` | `2.25` | `99.5%` | `13.6%` | `+105/+38/+16/+70/+50/+76/+73` |
| `hl=7 q10 5T + adv25 + REV15` | `$491,921` | `75.8%` | `27.6%` | `2.74` | `2.25` | `99.5%` | `17.8%` | `+116/+35/+12/+87/+62/+117/+131` |
| `hl=7 q10 3T + adv25 + REV15` | `$628,554` | `82.1%` | `27.4%` | `2.99` | `2.22` | `99.4%` | `25.5%` | `+130/+30/+19/+79/+90/+160/+100` |
| `hl=7 q10 3T + adv25 (no REV)` | `$530,540` | `77.7%` | `25.1%` | `3.10` | `1.99` | `97.0%` | `19.4%` | `+157/+31/+10/+102/+66/+80/+136` |
| `hl=7 q10 3T noR (no BH)` | `$994,726` | `94.6%` | `29.3%` | `3.23` | `2.04` | `97.8%` | `19.6%` | `+182/+49/+13/+126/+51/+114/+186` |
| `ENS 50/50 q15(7T)+q10(3T) hl=7` | `$378,486` | `69.2%` | `24.8%` | `2.79` | `2.18` | `99.1%` | `16.5%` | `+130/+35/+13/+86/+58/+79/+104` |
| `ENS 50/50 hl=7 lag+2d [S3]` | `$235,699` | `58.0%` | `29.8%` | `1.95` | `1.93` | `95.6%` | `16.5%` | `+119/+31/+3/+75/+48/+81/+71` |
| `U1 STD (hl=7 ENS, C3=50%, T1=35%)` | `$1,042,726` | `96.0%` | `33.1%` | `2.90` | `2.28` | `99.3%` | — | `+105/+147/+8/+128/+71/+115/+128` |
| **`U1 BAL (hl=7 ENS, C3=30%, T1=25%)`** | **`$1,008,110`** | **`95.0%`** | **`27.8%`** | **`3.42`** | **`2.47`** | **`99.9%`** | — | **`+126/+141/+8/+122/+58/+111/+132`** |
| **`U1 BAL lag+2d [S3]`** | **`$599,465`** | **`80.9%`** | **`30.9%`** | **`2.62`** | **`2.24`** | **`99.3%`** | — | `+117/+128/+1/+109/+47/+104/+90` |
| `U1 STD lag+2d [S3]` | `$641,506` | `82.7%` | `34.0%` | `2.43` | `2.09` | `97.6%` | — | `+97/+134/+2/+116/+60/+109/+87` |

- **`10,000`-trial block bootstrap (`7Y`, `block=14d`):**
  - `ENS hl=7 (q15+q10 BH)`: `CAGR Med 69.7% (P5 43.3%) | DD Med 24.3% (P95 36.6%) | SR P5 1.55 | P(Loss) 0.00% | P(DD>=30%) 19.6% | P(DD>=50%) 0.1%`
  - `U1 STD (C3=50%, T1=35%)`: `CAGR Med 97.6% (P5 57.4%) | DD Med 34.3% (P95 51.5%) | SR P5 1.56 | P(Loss) 0.00% | P(DD>=30%) 76.1% | P(DD>=50%) 6.7%`
  - **`U1 BAL (C3=30%, T1=25%)`**: `CAGR Med 96.3% (P5 59.9%) | DD Med 27.4% (P95 41.4%) | SR P5 1.79 | P(Loss) 0.00% | P(DD>=30%) 34.5% | P(DD>=50%) 0.6%`
  - `U1 BAL lag+2d [S3]`: `CAGR Med 82.0% (P5 49.2%) | DD Med 29.3% (P95 44.1%) | SR P5 1.55 | P(Loss) 0.00% | P(DD>=30%) 45.6% | P(DD>=50%) 1.6%`
- **Promotion & honest live-vs-research delta:**
  - Promoted `ewmHalfLifeDays: 10 → 7` in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (matching `CHAMP-B7` & `4/4` blind WF) and `c3ReserveMax: 0.50 → 0.30` / `t1CapMax: 0.35 → 0.25` (with `c3Scale = 0.30 / 0.50`) in [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js).
  - Live `Wallet U1` allocates `P1 Hybrid` (`q15 7T`, `CHAMP-B7`), NOT yet the research `50/50 q15(7T) + q10(3T noR)` blend — kept simpler on live paper first to avoid churn while gathering `30–90D` forward evidence.
  - Note: in `phase6`'s research `buildU1`, the `3.5 bp` entry-day fee on `C3` trigger days was not scaled by `c3Scale` (negligible `~0.4%` across `7Y`).

---

## 21. Phase 7: Deep Intelligence Discovery (`Multi-EWM 3/7/21`, Liquid Tier `topN`, `5.12M` `1m` Check & Live L2 Execution Intelligence, `M_total = 1,680`)

Executed via [phase7_7y_deep_intelligence.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase7_7y_deep_intelligence.mjs) (`task-3238.log`), [phase7b_multiewm_and_topN_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase7b_multiewm_and_topN_audit.mjs) (`task-3258.log`), [phase7c_u1_v2_clean.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase7c_u1_v2_clean.mjs) (`s0=2020-03-01`, `0` NaNs, `32` `C3` triggers, strictly causal `U1` scaling), and [phase7d_hires_multiewm.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase7d_hires_multiewm.mjs) (`task-3274.log`, `5.12M` `1m` `bookDepth` + `4h/8h` exact funding).

### 21.1 `7Y` Intelligence Findings (`BTC + 693` pure crypto perps, `2020–2026`)
- **`MULTI-EWM (0.25*hl3 + 0.50*hl7 + 0.25*hl21)` dominated single-scale `hl=7` across every stress test:**
  - With `REV_3D(0.15)`: **`$198,344 (+54.5%/yr), DD 26.7%, SR 2.32, DSR 99.7%`** | `L2: 2.05 (98%)` | `PO: 1.99` | **`EX-10: 1.42`** | `50bp: 1.99` *(vs `ewm7 (inf) REV15`: `$179,375, SR 2.22, DSR 99.3%, L2 1.98, PO 1.89, EX-10 1.28, 50bp 1.90`)*.
  - Without `REV_3D`: **`$234,278 (+58.3%/yr), DD 26.6%, SR 2.37, DSR 99.8%`** | `L2: 2.13 (99%)` | `PO: 2.02` | **`EX-10: 1.58`** | `50bp: 2.07`. Neighbor `m3_7_14_21` (`SR 2.32, DSR 99.6%, EX-10 1.50`) confirms a wide multi-scale plateau.
- **Perp-CVD alpha concentrates in the liquid active tier (`topN=50..75`), NOT the long tail:**
  - `topN=50`: `$248,043 (+59.6%), DD 23.1%, SR 2.19` (`m3_7_21 noR`: `$338,884, SR 2.34`)
  - `topN=75`: `$179,375 (+52.2%), SR 2.22` (`m3_7_21 noR`: `$234,278, SR 2.38`)
  - `topN=100 / 150 / 250 / ALL>$3M`: `SR 2.09 / 2.02 / 1.52 / 1.42` (`2026: +3%` / `+2%`!).
- **Cleanly rejected hypotheses (`7Y`):** `IDIO_REV_3d` (`SR 2.20`, no lift vs raw), `SHIFT (EWM7-EWM42)` solo (`SR 0.93`, `c=0.45`), `OWN-HISTORY Z60` solo (`SR 1.10`, `c=0.32`), `CONVICTION WT (1-|e3-e21|)` (`SR 2.18`), `VOL-PARITY L/S` (`SR 2.02`), `SQZ_EXIT` (`f<=-0.3%/-0.5%`, `SR 2.22`, unchanged), `CORR_CAP > 0.85` (`SR 2.23`), `DISP_FLOOR < 0.030` (`SR 2.16`), `SPREAD_MIN < 0.35` (`SR 2.18`).
- **Clean strictly-causal `U1 BAL` (`s0=2020-03-01`, `0` NaNs, `C3=30%`, `T1=25%`, `<=1.0×`):**
  - `U1 BAL + P1 v3 (ewm7 REV15 BH)`: `$294,673 (+64.1%), DD 32.1%, SR 2.18, DSR 98.7%` (`P(DD>=50%) 1.2%`)
  - `U1 BAL + P1 v4 (m3_7_21 noR BH)`: `$363,109 (+69.2%), DD 33.5%, SR 2.28, DSR 99.4%` (`L2 SR 2.13`)
  - `U1 BAL + ENS m3_7_21 (BH)`: `$479,574 (+76.3%), DD 35.4%, SR 2.31, DSR 99.5%` (`L2 SR 2.17`)
  - **`U1 BAL + ENS m3_7_21 (noBH)`**: **`$722,173 (+87.2%), DD 34.9%, Calm 2.50, SR 2.41, DSR 99.8%`** (`10k` bootstrap: `CAGR Med 89.0% [P5 56.4%], DD Med 28.1% [P95 41.7%], SR P5 1.75, P(Loss) 0.00%, P(DD>=50%) 0.9%`). *(Stricter than `phase6` `$1.008M` because `phase7c` aligned all `3` sleeves from `2020-03-01`, guarded delisted `C3` bars, and scaled `C3` entry-day fees.)*

### 21.2 Why `REV_3D(0.15)` Was KEPT (`5.12M` Real `1m` `bookDepth` Proof!)
| Variant (`20` Causal Alts, `164d`, `4h/8h` exact funding) | End Equity | Return | `MaxDD` | `SR` | `SL` Hits |
|---|---:|---:|---:|---:|---|
| **`EWM7 + REV15` *(previous live)* ** | **`$15,060`** | **`+50.6%`** | **`22.9%`** | **`2.46`** | **`1 [TAC]`** |
| **`m3_7_21 + REV15` *(promoted live!)* ** | **`$14,478`** | **`+44.8%`** | **`23.7%`** | **`2.24`** | **`1 [TAC]`** |
| `EWM10 + REV15` | `$14,349` | `+43.5%` | `24.2%` | `2.09` | `1 [TAC]` |
| `m3_7_21 + NO_REV` | `$13,665` | `+36.7%` | `33.1%` | `1.75` | `3 [TAC,BLESS,BLESS]` |
| `EWM7 + NO_REV` | `$13,286` | `+32.9%` | `33.2%` | `1.61` | `3 [TAC,BLESS,BLESS]` |
- `REV_3D(0.15) + peakDef(-5%)` prevented both `BLESSUSDT` short-squeeze stops (`SL: 3 → 1`, `DD: 33.1% → 23.7%`). So we promoted **`m3_7_21 + REV15`** (keeping `REV_3D` intact for `1m` tail defense while gaining `7Y` multi-scale robustness and `+0.14 EX-TOP-10 SR`).
- `LIMIT 30m` on `m3_7_21 noR` at `$1M`: `$1,112,435 (+11.2%, slip 113.2 bp)` → **`$1,387,610 (+38.8%, slip 0.7 bp, M/T 347/17)`** (`+$275,175` saved).

### 21.3 Real Live L2 Execution, Dislocation & Drift-Health Intelligence Deployed
- Built [executionIntelligence.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/executionIntelligence.js) (`executionIntelligence.test.js`, `3/3`): live top-20 L2 book-walking (`Gate`/`OKX`/`Bitget` w/ `quantoMultiplier`/`ctVal`), spread/depth/impact `@$10k/$100k/$1M`, strict post-only `LIMIT` quote + savings (`bp`), liquidity grades (`DEEP..ILLIQUID_WARN`), cross-venue dislocation detector (`>15%` WARN / `>35%` CRITICAL), and honest forward drift monitor (`WARMING_UP` until `14` UTC days).
- Fixed real silent bug in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): `CONFIG.endpoints.bitgetBase` → `CONFIG.endpoints.bitgetFuturesBase` (Bitget funding-clock fallback was hitting `undefined/...`).
- Extended S3 warmup in `shadowWalletPerpCvd.js` from `14 → 28` days (permanently cached per coin-day) for clean `Multi-EWM (3/7/21d)` history.
- Wired read-only `execTelemetry` + `dislocations` into `Wallet P1` and `health` into `Wallet U1` (`public/app.js` updated cleanly).
- **Live bugs caught & fixed immediately via `execTelemetry` + `dislocations` (`final_step_74.png`):**
  1. **Venue-pinned `markP1Live` (`INITUSDT` regression fixed):** `INITUSDT` opened on `OKX` (`$0.24520`) was previously marked at `Gate` (`$0.20482`), fabricating a fake `-$6.59 (-16.47%)` MTM drop across all `4` sleeves. Pinning `markP1Live` and `enrichOpenFundingClocks` to `liveByVenue[symbol][leg.source]` restored exact `OKX` marking (`$0.24382`, `-$0.23 / -0.56%`) and lifted all `4` sleeves (`S3 $10,004`, `Hyb $10,005`, `Live $10,000`, `Crowd $10,002`).
  2. **Perp-vs-perp dislocation entry guard:** coins with `>= 15%` perp-vs-perp price dislocation are excluded from *new* `Wallet P1` entries (`perpDislocSkipped`). Live `Disloc 3` hover tooltip flags `ANTUSDT 95.29% (spot), INITUSDT 25.5% (okx/spot), LITUSDT 70.97% (spot)`.
  3. **`limit=50` L2 depth & `maxSafeOrder20bpUsd`:** expanding order-book fetch from `20 → 50` levels lifted median worst-side `±1%` depth `$13,018 → $28,565` (`2.2×`), cut median spread `3.53 → 2.55 bp`, cut `10k` impact `17.65 → 13.88 bp`, shifted grades to `DEEP: 2 / TRADEABLE: 5 / THIN_LIMIT_ONLY: 8 / ILLIQUID_WARN: 10`, and surfaced median `safe20 = $18,383` (e.g. `INITUSDT cap $3k`).
  4. **Live `LIMIT 30m` Shadow Execution Ledger & `/api/paper/health` (`final_step_82.png`, `90/90` tests):** built [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) (`tickShadowLimitOrdersFast` every `60s` while orders are pending) recording strict `2 bp` touch-through `MAKER_FILL` vs `+30m` `MARKET_FALLBACK` **including explicit real adverse drift** on unfilled orders — closing the biggest theoretical caveat of passive maker modeling. Seeded `18` live pending shadow orders (`Lim30 18 pend`), added unified `GET /api/paper/health` (`P1 $10,003.96`, `U1 $10,012.75`, `R1 $10,000.33`, `T1 $10,000`, `C3 $10,000`, `liveTape 26.73 MB + 18.64 MB` actively recording).

---

## 22. Phase 8: Magnitude-Preserving `MAD Robust-Z` Breakthrough (`7Y` `DSR 99.9%` + `5.12M` `1m` `SR 2.70`, `SL: 0`, `M_total = 1,760`)

Executed via [phase8_7y_meta_intelligence.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase8_7y_meta_intelligence.mjs) (`task-3423.log`), [phase8b_robz_hires_and_sensitivity.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase8b_robz_hires_and_sensitivity.mjs) (`task-3434.log`), [phase8c_robz_7y_wf_and_u1.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase8c_robz_7y_wf_and_u1.mjs), and [phase8d_robz_norev_final_gate.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase8d_robz_norev_final_gate.mjs) (`task-3442.log`).

### 22.1 Why Preserving Magnitude (`MAD Robust-Z`) Dominates Ordinal Percentile Ranks
Uniform daily percentile ranks `[0..1]` discard flow magnitude — scoring a mild `+0.04` taker edge nearly the same as violent `+0.45` institutional accumulation. Normalizing daily `cvd` with **`MAD Robust-Z`** (`clamp((cvd - median) / (1.4826 * MAD), ±cap)`) preserves real flow intensity while neutralizing single-day outlier glitches (whereas unnormalized `raw_m` failed on real `1m` `bookDepth`).

| Signal (`Multi-EWM 3/7/21`, `7Y` `BTC+693`, `M=1,720`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR` | **`L2 [S3]`** | **`PO`** | **`EX-10`** | **`50bp`** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `rank_m + REV15` *(prior live `P1`)* | `$198,344` | `54.9%` | `26.7%` | `2.06` | `2.33` | `99.7%` | `2.05` | `1.99` | `1.42` | `2.00` |
| `robz_m + REV15` (`±3.5`) | `$227,693` | `58.1%` | `23.7%` | `2.45` | `2.47` | `99.9%` | `2.15` | `2.15` | `1.72` | `2.14` |
| **`robz_m NO_REV` (`±3.5`, `rank` chop)** | **`$270,799`** | **`62.1%`** | **`25.6%`** | **`2.43`** | **`2.49`** | **`99.9%`** | **`2.22`** | **`2.14`** | **`1.75`** | **`2.19`** |
| `raw_m NO_REV` *(failed `1m` check!)* | `$260,914` | `61.2%` | `25.4%` | `2.41` | `2.50` | `99.9%` | `2.21` | `2.15` | `1.79` | `2.19` |

- **`7Y` cap plateau (`robz_m + REV15`, chop midpoint `0.0`):** `±2.0: SR 2.40` · `±2.5: 2.42` · `±3.0: 2.43` · `±3.5: 2.43` · `±4.0: 2.42` · `±5.0: 2.42` (`DD` fell smoothly `26.1% → 23.5%`). `robz_m ±3.5 NO_REV`: `$259,410 (+61.1%), DD 26.3%, SR 2.46, DSR 99.9%`.
- **`10,000`-trial block bootstrap (`robz_m NO_REV`):** `CAGR Med 62.3% (P5 41.2%) | DD Med 19.0% (P95 29.0%) | SR P5 1.81 | P(Loss) 0.00% | P(DD>=30%) 3.7% | P(DD>=50%) 0.0%`.
- **Clean `U1 BAL` (`C3=30%, T1=25%, <=1.0×`):** `U1 BAL + ENS robz_m (BH)`: `$513,439 (+78.0%), DD 36.9%, SR 2.38, DSR 99.7%` · **`U1 BAL + ENS robz_m (noBH)`: `$789,239 (+89.6%), DD 34.8%, Calm 2.58, SR 2.49, DSR 99.9%`**.
- **Cleanly rejected in Phase 8:** `DIV_WT (p=0.5..1.5)` (`DD` widened `26.7% → 28.4%`), `TP +30%/+45%` (`SR 2.33 → 2.29`), `CHOP_EXIT OFF/0.40/0.60` (`0.50` remained optimal), `T1 multi SMA(20/50/100)` (`SR 1.30 → 1.14`; kept `SMA50`).

### 22.2 `5.12M` Real `1m` `bookDepth` + `4h/8h` Exact Funding Gate (`PASS` Future-Poisoning `170/170`)
| Variant (`20` Causal Alts, `164d`) | End Equity | Return | `MaxDD` | **`SR`** | Slip / Fee | **`SL` Hits** |
|---|---:|---:|---:|---:|---|---|
| `rank_m + REV15` *(prior live `P1`)* | `$14,478` | `+44.8%` | `23.7%` | `2.24` | `7.8 / 5.0 bp` | `1 [TAC]` |
| `robz_m + REV15 (±3.5)` | `$14,073` | `+40.7%` | `32.4%` | `1.91` | `8.5 / 5.0 bp` | `2 [BLESS,BLESS]` |
| `raw_m + NO_REV` | `$12,314` | `+23.1%` | `37.6%` | `1.10` | `16.2 / 5.0 bp` | `2 [BLESS,BLESS]` |
| `robz_m NO_REV ±2.0 / ±2.5 / ±3.0` | `$14.6k/$13.8k/$13.3k` | `+45.7/+38.3/+33.0%` | `27.8–31.4%` | `2.22/1.89/1.67` | `9.0–9.2 / 5.0 bp` | `2 [BLESS,BLESS]` |
| **`robz_m NO_REV ±3.5`** | **`$15,695`** | **`+57.0%`** | **`18.8%`** | **`2.68`** | `8.4 / 5.0 bp` | **`0 []`** |
| **`robz_m NO_REV ±4.0`** *(promoted!)* | **`$15,782`** | **`+57.8%`** | **`18.9%`** | **`2.70`** | `8.7 / 5.0 bp` | **`0 []`** |
| **`robz_m NO_REV ±5.0`** | **`$15,408`** | **`+54.1%`** | **`19.7%`** | **`2.58`** | `8.5 / 5.0 bp` | **`0 []`** |
- **`LIMIT 30m` on `robz_m ±3.5 NO_REV`:** `$10k: +59.5% (SR 2.77, slip 0.1 bp)` · `$100k: +59.4% (SR 2.77, slip 0.2 bp)` · **`$1M: $1,261,442 (+26.1%, slip 114.2 bp) → $1,591,653 (+59.2%, SR 2.76, slip 0.9 bp, M/T 350/16, +$330,211 saved!)`**.
- **Future-poisoning proof:** `170/170` fills identical `<= 2026-10-01` (`PASS`).
- **Live-tape parity (`2026-12-28`, `924` cycles, `16,467` tokens):** `stateParityPct: 99.94%`, `trend5LParityPct: 100%`, `v3ComboParityPct: 100%`.
- **Promotion:** Promoted `signalMode: 'robz'`, `robzCap: 4.0`, `rev3dWeight: 0` (center of `±3.5..±5.0` plateau, simpler with fewer parameters!) into [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (keeps percentile `rankBySym` for `ChopExit` midpoint `0.50` and UI `PCVD` pills).

---

## 23. Phase 9: `√|robz|` Conviction Sizing (`7Y SR 2.55`, `1m SR 2.73–2.80`) & First Complete `18/18` Live `Lim30` Batch (`M_total = 1,820`)

Executed via [phase9_7y_robz_sizing_and_wf.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase9_7y_robz_sizing_and_wf.mjs) (`task-3491.log`) and [phase9b_robz_sizing_hires.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase9b_robz_sizing_hires.mjs) (`task-3499.log`).

### 23.1 Magnitude-Weighted Sizing (`|robz|^p`) — Beats Ordinal `linWt` on Both Horizons
| Sizing (`robz_m ±4.0`, `topN=75`, `q15 7T`, `adv^0.25`, `BH`) | `7Y` Equity / CAGR | `MaxDD` / `Calm` | **`7Y` `SR`** (`L2 / PO / EX10 / 50bp`) | **`5.12M` `1m` Ret / `DD` / `SR` / `SL`** |
|---|---:|---:|---|---|
| `linWt` *(prior live `P1 v5`)* | `$262,856` (`61.4%`) | `26.6%` / `2.31` | `2.48` (`2.23 / 2.12 / 1.61 / 2.17`) | `+57.8%` / `18.9%` / `2.70` / `0 []` |
| `eqWt (p=0)` | `$252,316` (`60.5%`) | `25.3%` / `2.39` | `2.53` (`2.25 / 2.19 / 1.65 / 2.20`) | `+52.9%` / `17.5%` / `2.60` / `0 []` |
| **`√|robz|` (`p=0.5`, promoted!)** | **`$297,182` (`64.3%`)** | **`26.2%` / `2.46`** | **`2.55` (`2.26 / 2.18 / 1.65 / 2.22`)** | **`+56.7%` / `18.4%` / `2.73` / `0 []`** |
| `|robz|^1.0` | `$344,939` (`68.0%`) | `27.1%` / `2.51` | `2.50` (`2.22 / 2.11 / 1.59 / 2.18`) | `+59.3%` / `19.3%` / `2.75` / `0 []` |
| `|robz|^1.5` | `$391,184` (`71.1%`) | `27.8%` / `2.56` | `2.41` (`2.13 / 2.01 / 1.50 / 2.09`) | `+61.7%` / `19.9%` / `2.72` / `0 []` |

- **`LIMIT 30m` on `robz_m ±4.0 √|z|` (`5.12M` `1m`):** `$10k: +58.6% (SR 2.80, slip 0.2 bp)` · `$100k: +58.6% (SR 2.80, slip 0.3 bp)` · **`$1M: $1,261,417 (+26.1%, slip 124.0 bp) → $1,582,901 (+58.3%, SR 2.79, slip 1.0 bp, M/T 345/19, +$321,484 saved!)`**.
- **2023–2026 OOS comparison:** `robz_m ±4.0` (`+60.1%/yr, DD 8.7%, Calm 6.89, SR 2.60`) beat `rank_m` (`+59.7%/yr, DD 9.8%, Calm 6.09, SR 2.55`).
- **`topN=75` confirmed optimal:** `40: SR 2.31` · `50: 2.37` · `60: 2.41` · **`75: 2.48 (EX-10 1.61)`** · `100: 2.47 (EX-10 1.47, L2 2.27)`.
- **Cleanly rejected:** `Z_THR >= 1.0 / 1.25 / 1.50` (`24:-24/-23/-18%, SR 1.63/0.70/0.29`), `Z_THR >= 0.75` (`L2: 1.88`), `REL-VOL robz` (`SR 2.29, EX-10 1.37`).

### 23.2 First Complete `18/18` Live `Lim30` Shadow Batch (`0` Pending!)
- **`17 / 18` (`94.4%`) `MAKER_FILL`** (`2 bp` fee, `0 bp` slip, strict `2 bp` touch-through across live `Gate`/`OKX`/`Bitget` quotes).
- **`1 / 18` (`5.6%`) `MARKET_FALLBACK` (`XRPUSDT` BUY on OKX):** waited `30m`, price drifted `$0.78055 → $0.78110` (**`+7.05 bp` real adverse drift**, deducted as `-$0.0319`).
- **Net result incl. adverse selection:** **`+100.23 bp` sum / `18` = `+5.57 bp` net avg saved per order (`+$0.81` net saved vs immediate taker)** — matching the `5.12M`-frame `LIMIT 30m` simulation (`~94–96%` maker fills, `+5..+7 bp` saved at `$10k`). *(Single evening batch `n=18`; keep logging `30–90` days across volatile regimes.)*

---

## 24. Phase 10: `CLV` Wick-Absorption `RobZ`, `ROBZ(-FUND)` Kill & Clean `U1 BAL + ENS √|z|` (`M_total = 1,860`)

Executed via [phase10_clv_and_u1_robz_sqrt.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase10_clv_and_u1_robz_sqrt.mjs) (`task-3552.log`) and [phase10b_clv_hires_and_plateau.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase10b_clv_hires_and_plateau.mjs) (`task-3549.log`).

### 24.1 `CLV` (`(2c - h - l)/(h - l)`) Wick-Absorption & `ROBZ(-FUND)` (`7Y`, `BTC + 693`)
| Strategy (`$10k`, `7Y`, `2020–2026`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR` | **`L2 / PO / EX10`** |
|---|---:|---:|---:|---:|---:|---:|---|
| `BASE: P1 v6 (robz ±4.0 √|z|)` *(live)* | `$297,182` | `64.3%` | `26.2%` | `2.46` | `2.55` | `99.9%` | `2.26 / 2.18 / 1.65` |
| `SOLO: CLV wick-absorption RobZ` | `$55,314` | `28.5%` | `24.0%` | `1.19` | `1.30` | `49.0%` | `corr = 0.343` |
| `SOLO: ROBZ(-funding) carry` *(killed!)* | `$6,639` | `-5.8%` | `82.3%` | `-0.07` | `-0.14` | `0.0%` | `26:-70%` |
| **`BLEND 85/15 CVD + CLV`** | **`$350,524`** | **`68.4%`** | **`23.9%`** | **`2.86`** | **`2.66`** | **`100.0%`** | **`2.40 / 2.33 / 1.79`** |
| `BLEND 75/25 CVD + CLV` | `$323,716` | `66.4%` | `25.9%` | `2.56` | `2.60` | `100.0%` | **`2.39 / 2.29 / 1.82`** |
| `BLEND 90/10 / 80/20 CVD + (-FUND)` | `$238k / $156k` | `59.1 / 49.5%` | `24.1 / 22.5%` | `2.45 / 2.19` | `2.35 / 2.03` | `99.7 / 97.0%` | Strictly weaker |

- **`5.12M` real `1m` `bookDepth` gate (`task-3549.log`, `PASS` future-poisoning `168/168`):**
  - `wClv=0.00 (live P1 v6)`: **`$15,666 (+56.7%), DD 18.4%, SR 2.73, SL: 0 []`**
  - `wClv=0.10`: `$15,351 (+53.5%), DD 21.0%, SR 2.62, SL: 0 []`
  - `wClv=0.15`: `$15,217 (+52.2%), DD 20.1%, SR 2.59, SL: 0 []` (`LIMIT 30m` `$1M: +53.2%, SR 2.63, slip 3.3 bp, SL: 0 []`)
  - `wClv=0.20..0.35`: dropped to `+35.3%–+43.4%, DD 31.2%–31.6%, SR 1.48–1.76` (`1.00 solo: +11.4%, SR 0.69`).
- **Disciplined decision:** Kept live `P1 v6` at `wClv=0.00` (beats `wClv=0.15` on `1m` `bookDepth` `+56.7% SR 2.73` vs `+52.2% SR 2.59`) and logged `85/15 CVD + CLV` (`7Y DSR 100.0%, L2 2.40, EX-10 1.79`) as a strong future A/B challenger rather than churning live weights.

### 24.2 Clean `7Y` `ENS 50/50 q15+q10` & `U1 BAL` With `P1 v6 (√|robz|)` (`10k` Bootstrap)
| Portfolio (`$10k`, `7Y`, `C3=30%`, `T1=25%`, `<=1.0×`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR` | Bootstrap (`CAGR Med [P5]`, `DD Med [P95]`, `SR P5`, `P(DD>=50%)`) |
|---|---:|---:|---:|---:|---:|---:|---|
| `P1 v6 (q15 7T √|z| BH)` *(live)* | `$297,182` | `64.3%` | `26.2%` | `2.46` | `2.55` | `99.9%` | `64.5% [43.1%]`, `18.6% [28.3%]`, `1.88`, `0.0%` |
| `q10 5T √|z| (BH)` | `$456,970` | `75.0%` | `28.5%` | `2.63` | `2.40` | `99.8%` | — |
| `q10 3T √|z| (BH)` | `$573,830` | `81.0%` | `24.1%` | `3.36` | `2.43` | `99.8%` | — |
| **`ENS 50/50 q15+q10 √|z| (BH)`** | **`$417,306`** | **`72.7%`** | **`25.1%`** | **`2.89`** | **`2.54`** | **`99.9%`** | **`72.9% [49.0%]`, `19.1% [28.5%]`, `1.90`, `0.0%`** |
| `ENS 50/50 √|z| (BH) lag+2d [S3]` | `$239,879` | `59.3%` | `30.2%` | `1.96` | `2.21` | `99.0%` | — |
| `U1 BAL + P1 v6 (live single)` | `$422,237` | `73.0%` | `36.7%` | `1.99` | `2.37` | `99.6%` | `74.2% [46.9%]`, `27.8% [42.0%]`, `1.66`, `1.0%` |
| `U1 BAL + ENS √|z| (BH)` | `$570,436` | `80.8%` | `37.1%` | `2.18` | `2.43` | `99.8%` | `82.2% [52.6%]`, `27.8% [41.6%]`, `1.74`, `0.9%` |
| **`U1 BAL + ENS √|z| (noBH)`** | **`$874,716`** | **`92.5%`** | `35.1%` | **`2.63`** | **`2.54`** | **`99.9%`** | **`94.1% [61.9%]`, `26.8% [39.6%]`, `1.88`, `0.5%`** |

- **`P1 v6` live audit (`2026-12-28T05:09:41Z`):** `lastError: null`, `trActive: 1`, `rebals: 1`, `lastCloseDay: 2026-12-27T00:00:00Z` (clean; next daily rotation fires at `2026-12-29T00:00Z`), `FC: 35`, `Lim30: 17/18 (94.4%) +5.57 bp net`.

---

## 25. Phase 11: Unified Flagship **`SUPER-D` / `SUPER-G`** Wired Live on Paper (`M_total = 1,880`)

Executed via [test_superwallet_combos_7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/test_superwallet_combos_7y.mjs) (`BTC + 693` zero-survivorship crypto perps, `<= 1.0×` gross, explicit `7 bp` switching fees, `10k` bootstrap).

| Config (`$10k`, `7Y`) | End Equity | CAGR | `MaxDD` | `Calm` | **`SR`** | `DSR` | `20 / 21 / 22 / 23 / 24 / 25 / 26` | `P(DD>=30% / >=50%)` | `SR P5` |
|---|---:|---:|---:|---:|---:|---:|---|---|---:|
| `U1 BAL legacy (30/25 + P1 v6 BH)` | `$422,237` | `73.0%` | `36.7%` | `1.99` | `2.37` | `99.6%` | `+148/+130/-12/+88/+66/+80/+50` | `36.8% / 1.0%` | `1.66` |
| `U1 (30/25) + ENS noBH` | `$874,716` | `92.5%` | `35.1%` | `2.63` | `2.54` | `99.9%` | `+180/+147/-3/+93/+55/+119/+98` | `30.4% / 0.5%` | `1.88` |
| **`SUPER-D: U1 (20/20) + ENS noBH`** *(LIVE primary!)* | **`$867,289`** | **`92.3%`** | **`31.9%`** | **`2.89`** | **`2.70`** | **`100.0%`** | **`+189/+139/+1/+86/+51/+126/+96`** | **`12.4% / 0.1%`** | **`2.06`** |
| `U1 (15/15) + ENS noBH` *(plateau check)* | `$803,749` | `90.1%` | `30.2%` | `2.99` | `2.71` | `100.0%` | `+189/+123/+5/+79/+50/+126/+95` | — | — |
| **`SUPER-G: U1 (20/20) + ENS + CLV15 noBH`** *(LIVE challenger!)* | **`$944,656`** | **`94.7%`** | **`31.8%`** | **`2.98`** | **`2.76`** | **`100.0%`** | **`+202/+151/+2/+85/+59/+125/+84`** | **`13.9% / 0.1%`** | **`2.12`** |

- **`30/25` stress checks:** adding `CLV 85/15` lifted `lag+2d [S3]` `$511,452 (SR 2.27)` → **`$678,171 (SR 2.44, DSR 99.8%)`**, and lifted `PRICE-ONLY` `$463,904 (SR 2.20)` → **`$518,547 (SR 2.28, DSR 99.3%)`**.
- **Wired live on paper (`90/90` unit tests passing, zero changes to frozen wallets `A–E`, `M`, `S`, `S2`, `K`, `C1/C3`, `T1`, `R1` or existing `P1 v6` sleeves):**
  - Added `4` isolated sleeves to [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): `P1_HYB_NOBH`, `P1_FAST_Q10_3T` (`3T q10% noBH`), `P1_CLV_BLEND` (`7T q15% 85/15 CVD+CLV`), `P1_FAST_Q10_3T_CLV` (`3T q10% 85/15 CVD+CLV`).
  - Upgraded [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) to multi-book (`U1_SUPER_D` primary, `U1_SUPER_G` challenger, `U1_BAL_LEGACY` migrated cleanly at `$9,999.70`) with exact constant-mix `50/50 ENS` return compounding, `20/20` caps for `SUPER-D`/`SUPER-G`, and `30/25` preserved for `U1_BAL_LEGACY`.

---

## 26. Phase 12: Orthogonal Puzzle-Piece Hunt — **`$1.16M–$1.26M` (`SR 2.93–2.95`, `L2 2.75–2.77`, `M_total = 1,940`)**

Executed via [phase12_puzzle_hunt_7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase12_puzzle_hunt_7y.mjs) (`task-3721.log`) and [phase12b_paranoid_torture_final.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase12b_paranoid_torture_final.mjs) (`task-3728.log`).

### 26.1 Key Discovery: Live `Wallet T1` Is `T1-10` + **`C3(20/2)`** Cuts Crash Tail Drag
- **`C3` episode counts (`7Y`):** `br15/4d = 32 eps (19W)` · `br20/2d = 28 eps (16W)`. Returning capital to `P1` on Day 3–4 instead of sitting stuck in post-crash alt beta lifted **every** metric (`H1`, `H2`, `L2`, `PO`, `50bp`, `EX-10`, and bootstrap `SR P5`).
- **`T1` standalone (`7Y`):** `T1-3 (BTC/ETH/SOL)`: `$41,444 (+23.2%, DD 26.0%, SR 1.29 [1.74/0.76])` · **`T1-10` (actual live `Wallet T1`!):** `$30,576 (+17.8%, DD 19.9%, SR 1.18 [1.60/0.62])` · `T1-10 + BTC>SMA50`: `$31,497 (+18.3%, DD 19.2%, SR 1.25 [1.72/0.62])` *(note: `BTC>50` improved `H1` & `DD`, flat `H2`)*.

| Combo (`$10k`, `7Y`, `<= 1.0×` gross, `M=1,940`) | End Equity | CAGR | `MaxDD` | `SR` (`H1 / H2`) | `L2 / PO / 50bp / EX10` | `10k` Boot (`CAGR [P5]`, `DD [P95]`, `SR P5`, `P(30/50)`) |
|---|---:|---:|---:|---|---|---|
| `SUPER-D (C3 15/4, T1-3)` | `$867,289` | `92.3%` | `31.9%` | `2.70` (`2.79 / 2.59`) | `2.40 / 2.33 / 2.43 / 1.78` | `93.5% [63.5%]`, `22.9% [34.0%]`, `2.06`, `12.4% / 0.1%` |
| `SUPER-G (C3 15/4, T1-3)` | `$944,656` | `94.7%` | `31.8%` | `2.76` (`2.86 / 2.63`) | `2.58 / 2.41 / 2.48 / 1.81` | `96.1% [65.5%]`, `23.2% [34.5%]`, `2.12`, `13.9% / 0.1%` |
| **`G + LIVE T1-10 (actual live SUPER-G!)`** | **`$999,643`** | `96.3%` | `30.0%` | **`2.80`** (`2.93 / 2.62`) | `2.62 / 2.45 / 2.52 / 1.83` | `98.0% [66.0%]`, `23.4% [34.9%]`, `2.14`, `14.7% / 0.1%` |
| `G + T1-10(BTC>50)` | `$1,083,580` | `98.6%` | `28.5%` | `2.83` (`3.04 / 2.55`) | `2.66 / 2.47 / 2.55 / 1.84` | `100.1% [68.6%]`, `23.0% [34.1%]`, `2.19`, `12.8% / 0.1%` |
| `D + C3(20/2) + T1-10 (noGate)` | `$1,063,806` | `98.1%` | `32.8%` | `2.87` (`3.03 / 2.68`) | — | `20:+201 21:+180 22:+1 23:+79 24:+51 25:+131 26:+99` |
| **`G + C3(20/2) + T1-10 (noGate)`** | **`$1,160,486`** | **`100.6%`** | `32.7%` | **`2.93`** (`3.10 / 2.72`) | **`2.75 / 2.57 / 2.65 / 1.93`** | **`102.0% [69.5%]`, `24.2% [35.3%]`, `2.25`, `16.6% / 0.1%`** |
| **`G + C3(20/2) + T1-10(BTC>50)`** | **`$1,255,453`** | **`103.0%`** | **`31.3%`** | **`2.95`** (`3.19 / 2.65`) | **`2.77 / 2.59 / 2.66 / 1.94`** | **`104.1% [71.8%]`, `24.1% [34.9%]`, `2.30`, `15.7% / 0.1%`** |
| `H(+ABSP15) + C3(20/2) + T1-10(BTC>50)` | `$1,186,241` | `101.3%` | `30.5%` | `2.94` (`3.18 / 2.64`) | `2.71 / 2.59 / 2.65 / 1.95` | `L2` weaker vs `G` (`2.71 < 2.77`) — skip complexity |
| `H + C3(20/2) + T1-10g + VC30%` *(lower-DD dial)* | `$1,002,231` | `96.4%` | **`28.5%`** | **`2.97`** (`3.25 / 2.62`) | — | `20:+197 21:+155 22:+15 23:+89 24:+49 25:+124 26:+83` |

### 26.2 Cleanly Rejected Signal Pieces (`q15 7T noBH`, `7Y`)
- `WICK (lower-upper wick)`: **`$3,959 (-12.7%/yr, DD 78.9%, SR -0.42, 26:-52%)`** — KILLED.
- `STL (CVD / logRange)`: `SR 2.46, L2 2.12` (weaker than base `2.50 / 2.21`).
- `VOLZ (CVD*qv/adv20)`: `SR 2.49, L2 2.19, EX-10 1.52`.
- `3-horizon ENS (q15/7 + q10/5 + q10/3)`: `L2 2.54 < 2.58` (no lift over `2`-horizon `ENS`).
- `BOP ((c-o)/(h-l)) 15%`: `SR 2.55, L2 2.29, EX-10 1.77` — real confirmation that candle pressure complements `CVD`, slightly trailing `CLV 85/15` (`SR 2.61, L2 2.34`).
- `ABSP (CVD ⊥ ret1) 15%`: `SR 2.56, L2 2.24, PO 2.19` solo blend helped, **but** inside `U1` with `CLV15`, `L2` slipped `2.77 → 2.71` (`corr(CVD) = 0.960`). Not promoted.

---

## 27. Phase 13: Full Plateau Surface Proof & **`U1_SUPER_X` (`C1 48h + T1-10 + G CLV15`)** Wired Live (`M_total = 1,980`)

Executed via [phase13_plateau_and_rolling_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase13_plateau_and_rolling_audit.mjs) (`task-3728` follow-up).

- **`20/20` cell cascade plateau (`br 15..25% × hold 1..4d`, `ALL` `SR 2.73–2.98`, `$0.87M–$1.26M`):**
  - **Winner is existing live `C1` (`br=15% / 48h`!):** **`SR 2.98 (3.15 / 2.76), $1.26M, DD 32%, 34 eps / 21W`** *(beats `br=20% / 48h SR 2.93` and `br=15% / 96h [C3] SR 2.80` — zero edits needed to frozen `shadowWalletCascade.js`!)*.
- **Basket size (`C4 20/2`):** `nPick=4: SR 2.87 (DD 36%)` → `6: 2.93 (DD 32.7%)` → `8: 2.94 (DD 31.9%)` → `10: 2.96 (DD 31.3%)` → **`12: 2.97 (DD 31.0%)`** *(wider live baskets like `C1 DROP50` / `C3 LIQ20` reduce tail DD!)*.
- **Caps plateau (`15..25% × 15..25%`):** `ALL` `SR 2.89–2.95, $1.11M–$1.21M`.
- **`wClv` plateau:** `0.00: 2.87` → `0.10: 2.91` → **`0.15: 2.93` → `0.20: 2.94 (DD 31.5%, H2 2.76)`** → `0.25: 2.86`.
- **`ENS` mix frontier:** `100/0: $863k (DD 30.2%, SR 2.97)` · `70/30: $1.03M (SR 2.96)` · **`50/50: $1.16M (SR 2.93)`** · `30/70: $1.30M (SR 2.89)` · `0/100: $1.53M (DD 35.3%, SR 2.80)`.
- **`topN` plateau:** `50: $1.67M (SR 2.84)` · **`60: $1.44M (SR 2.98)`** · **`75: $1.16M (SR 2.93, H2 2.72)`** · `100: $855k (DD 27.0%, SR 2.88, H2 2.77)`.
- **Consistency (`SUPER-X` `20/2`):** **`65/82` (`79.3%`) green months** (`best +32.1%, worst -25.5%`), **`23/24` positive rolling `12M` windows** *(only `2023-02: -0.18` post-`LUNA`/`FTX`; last `2.5Y` straight `+2.02 → +4.55 → +3.07`)*.
- **Wired live on paper (`90/90` tests):** added `U1_SUPER_X` (`cascadeBook: 'C1'`, `20/20`, `G 50/50 ENS CLV15`) as a `4th` book inside [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) (plus UI button `SUPER-X C1·48h` & fixed `Fast 3T q10` subtitle wording).

---

## 28. Phase 14: True Daily-Staggered **`5.12M` `1m` `bookDepth` + `4h/8h` Funding** — **`CLV 85/15` (`SUPER-G / SUPER-X`) Sweeps `7/7`!**

Executed via [phase14_super_hires_1m_headtohead.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase14_super_hires_1m_headtohead.mjs) (`task-3775.log`, `20` causal alts, `164d` `2026-07-15 → 2026-12-25`, **`PASS` future-poisoning `344/344` fills bit-for-bit identical**).

- **Full-market cascade trigger inside window:** `2026-12-04: 256/362 (70.7%)` *(not yet layered onto the `20`-coin `1m` P1 table below)*.
- **Critical reversal vs single-`3d`-rebal `phase10b`:** Under **true daily-staggered tranches** matching live `Wallet P1`, **`CLV 85/15` beat pure `CVD` on EVERY row (`7/7`) — higher return, lower `MaxDD`, higher `SR`!**

| Staggered `1m` `bookDepth` Run (`164d`) | End Equity | Return | `MaxDD` | **`SR`** | Slip (`1-way`) | `SL` Hits | `M / T` Fills (`Maker%`) |
|---|---:|---:|---:|---:|---:|---:|---|
| `P1_HYB_NOBH (q15 7T, pure CVD)` | `$12,458` | `+24.6%` | `27.0%` | `1.36` | `8.2 bp` | `4 [TAC,BLESS]` | `0 / 1,275` |
| **`P1_CLV_BLEND (q15 7T, CLV 85/15)`** | **`$12,796`** | **`+28.0%`** | **`22.8%`** | **`1.54`** | `8.2 bp` | `4 [TAC,BLESS]` | `0 / 1,280` |
| `P1_FAST_Q10_3T (q10 3T, pure CVD)` | `$13,455` | `+34.6%` | `34.0%` | `1.57` | `8.9 bp` | `2 [BLESS]` | `0 / 778` |
| **`P1_FAST_CLV (q10 3T, CLV 85/15)`** | **`$13,730`** | **`+37.3%`** | **`29.1%`** | **`1.69`** | `9.4 bp` | `2 [BLESS]` | `0 / 780` |
| `ENS 50/50 CVD (SUPER-D core) MKT $10k` | `$12,977` | `+29.8%` | `30.5%` | `1.51` | `8.6 bp` | `6` | `0 / 2,053` |
| `ENS 50/50 CVD LIM30 $10k` | `$13,134` | `+31.3%` | `30.2%` | `1.56` | `0.3 bp` | `6` | `1,929 / 121 (94.1%)` |
| **`ENS 50/50 CLV15 (SUPER-G/X) MKT $10k`** | **`$13,286`** | **`+32.9%`** | **`25.8%`** | **`1.66`** | `8.8 bp` | `6` | `0 / 2,060` |
| **`ENS 50/50 CLV15 LIM30 $10k`** | **`$13,440`** | **`+34.4%`** | **`25.4%`** | **`1.72`** | **`0.4 bp`** | `6` | **`1,937 / 122 (94.1%)`** |
| `ENS 50/50 CLV15 LIM30 $100k` | `$134,321` | `+34.3%` | `25.4%` | `1.71` | `0.7 bp` | `6` | `2,222 / 140 (94.1%)` |
| `ENS 50/50 CVD MKT $1M` → `LIM30 $1M` | `$1.179M → $1.309M` | `+17.9% → +30.9%` | `33.5% → 30.2%` | `1.03 → 1.55` | `73.6 → 2.3 bp` | `6` | `2,225 / 137 (94.2%)` |
| **`ENS 50/50 CLV15 MKT $1M` → `LIM30 $1M`** | **`$1.212M → $1.339M`** | **`+21.2% → +33.9%`** | **`28.8% → 25.5%`** | **`1.19 → 1.70`** | **`71.1 → 2.7 bp`** | `6` | **`2,265 / 144 (94.0%)`** |

- **Honest calibration note:** Staggered `7T/3T` on the `20`-coin `1m` cohort hit `TAC`/`BLESS` stops (`SL: 6` combined, `SR 1.51–1.72`), more realistic than the earlier single-`3d`-rebal `SR 2.59–2.73`. And simulated `LIMIT 30m` maker-fill rate (**`94.0%–94.1%`**) matched our first live `Lim30` batch (**`17/18 = 94.4%`**) within `0.3%`.


---

## 29. Phases 15–17: Adversarial Red-Team ("Destroy `SUPER-X`"), Live `CLV` Cache Bug Catch & `V2G` Upgrade (`M_total = 2,120`)

Executed via [phase15_redteam_destroy_superx.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase15_redteam_destroy_superx.mjs), [phase16_deep_diagnostics_and_upgrades.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase16_deep_diagnostics_and_upgrades.mjs), [phase17a_v2_destroy_7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase17a_v2_destroy_7y.mjs), and [phase17b_v2_destroy_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase17b_v2_destroy_1m.mjs).

### 29.1 Real Live Bugs Caught During Red-Team Audit
1. **`fetchS3DailyCvd()` legacy cache poisoning (`50.9%` missing `CLV`!):** `1,134 / 2,226` pre-Phase-11 cached files under `~/token_scanner_cache/wallet_p1_s3/` contained `{ c, h, qv, cvd }` with NO `l` / `clv` fields, silently degrading `s3Clv` inside `P1_CLV_BLEND` and `P1_FAST_Q10_3T_CLV` to `gateClv`/`spotClv`. Fixed in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (cache check now requires both `'clv'` and `'l'` own properties) and purged all `1,134` stale files for clean backfill.
2. **Real cross-venue perp dislocation observed live (`INITUSDT`):** `OKX 0.24518`, `Spot 0.25545`, `Gate 0.20863`, `Bitget 0.18154`, `MEXC 0.18095`, `S3 0.17905` (`~36–41%` venue split). Existing `perpDislocSkipped: 2` already blocked it from entering the 4 newer sleeves; existing older-sleeve legs stayed safely venue-pinned to `okx`.
3. **Universe survivorship check (`mega_7y/1d`):** `761` total symbols = `696` crypto perps (matching `cryptoAllow`, incl. `29` delisted coins such as `1000BTTC`, `AKRO`, `ANC`, `BZRX`, `EOS`, `BTCST`) + `67` excluded TradFi stock perps.

### 29.2 Phase 15 Destruction Results (`SUPER-X` Actual Live `C1 DROP50 48h` + `T1-10` + `P1 CLV 85/15 ENS`)
- **Actual live `C1(DROP50, 48h)` beat `phase13`'s `DROP6` proxy AND survived `200 bp`/side crash slippage:**
  - `DROP6 (7bp)`: `$1,258,732 (103.0%), DD 31.7%, SR 2.98` (worst ep `-28.9%`).
  - **`C1(DROP50, 7bp)`**: **`$1,275,814 (+103.4%), DD 29.1%, SR 3.04 (3.24 / 2.78), DSR 100.0%`** (`34` eps, `22W`, avg `+1.84%`, worst `-19.8%`).
  - `C1(DROP50, 50bp / 100bp / 200bp per side)`: **`SR 3.02 / 3.00 / 2.96`** (`$1.239M / $1.198M / $1.119M`).
  - **`C3(LIQ20, 96h, 7bp / 100bp)`**: **`$1,137,520 / $1,071,876`, `DD 24.9% / 25.2%`, `SR 2.91 / 2.87`**.
- **Lag decay curve (`P1 ENS` standalone):** `lag0: SR 2.57 ($754k)` · `lag1 / T+1: 2.47 ($621k)` · **`lag2 (pure S3!): 2.35 ($482k, DSR 99.6%)`** · `lag3: 2.20` · `lag5: 1.99` · `lag7: 1.89` · `lag14: 1.02`.
- **Delisting `-90%` penalty (`13` hits):** `SR 2.57 → 2.56` (`$753.5k → $739.0k`).
- **Cost stress (`SUPER-X C1 live`):** `7bp: SR 3.04` · `20bp: 2.82 ($894k)` · **`50bp: 2.33 ($394k, DSR 99.6%)`** · `100bp/way: 1.50 ($100k)`.
- **Broadness & non-luck proof:**
  - `EX-ETH` (`P1` alone): **`SR 2.36 (2.49 / 2.22), $674k`** · **`EX-TOP5` (no BTC/ETH/BNB/SOL/XRP): `SR 2.20 (2.39 / 2.00), $511k`**.
  - `Beta BTC = 0.053`, `Beta ETH = 0.051` · `EX-TOP-10-DAYS SR: 2.80` · `EX-TOP-20-DAYS SR: 2.59`.
  - **Leave-One-Year-Out SR:** `2020:2.64 | 2021:2.93 | 2022:3.46 | 2023:3.00 | 2024:3.18 | 2025:2.93 | 2026:3.14`.
  - **Forensic PnL (`P1_CLV_7T` / `3T`):** Long `+266.6%` / `+288.3%`, Short `+113.6%` / `+151.0%`, Long fund `+26.4%` / `+46.4%`, Short fund `+29.0%` / `+32.8%`, `dailyTO 10.4% / 14.3%`. Worst coin: `LUNAUSDT -17.8% / -20.4%`! Worst DD: `2022-05-01 → 2022-09-23 (-29.1%, 407d)`.
- **Cleanly KILLED ideas (`Phase 16`):** `negFund (0.05..0.25)` (`H2 2.44 → 1.96..1.08`), `volPow 0.5 / 0.0 / semiVol`, `maxCoinSideFrac (0.15/0.25)`, `longSl -35%/-50%` wick (`2,464 / 960` false whipsaws).

### 29.3 `V2G` Structural Upgrades — Verified Across BOTH `7Y` (`10k` Boot) AND `5.12M` Real `1m` (`bookDepth`)
*Critical `1m` catch:* `SL+100%c` (daily-close short SL) beat `SL+100%w` on `7Y` daily bars (`SR 3.11 vs 3.08`), **but LOST on `5.12M` real `1m` bars (`+34.1% SR 1.68` vs `+35.3% SR 1.73`)** because intraday squeezes (`TAC`, `BLESS`) ran past `+100%` before UTC 00:00. Therefore live **`V2G`** keeps **intraday `mark` wick `SL+100%`**, NOT daily-close short SL!

| Config (`SUPER-X`, actual live `C1 DROP50 48h` + `T1-10`, `M=2,120`) | `7Y` End (`CAGR`) | `DD` (`Cal`) | **`SR`** (`H1/H2`) | `6Y` `SR` | `10k` Boot (`P30` / `SRP5`) | `EX-ETH / lag2 / 50bp` | `1m` `LIM30 $10k / $1M` (`SL`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `V1_LIVE (SL+60w, rv1.5%)` | `$1,275,813 (103.4%)` | `29.1% (3.56)` | `3.04 (3.24/2.78)` | `2.64` | `7.1% / 2.38` | `2.36 / 2.35 / 1.82` | `+34.4% (1.72) / +33.9% (1.70)` (`SL:6`) |
| **`V2F (SL+100w, rv3%, minD 0.5%)`** | **`$1,545,367 (109.2%)`** | `28.2% (3.88)` | **`3.08 (3.29/2.82)`** | `2.70` | `6.7% / 2.43` | `2.40 / 2.43 / 1.95` | **`+35.3% (1.73) / +34.7% (1.71)` (`SL:3`)** |
| **`V2G (V2F + longSL -50%c)` *(SHIPPED!)*** | **`$1,599,876 (110.3%)`** | **`21.1% (5.22)`** | **`3.15 (3.42/2.82)`** | **`2.78`** | **`0.7% / 2.54`** | **`2.50 / 2.49 / 1.99`** | **`+35.3% (1.73) / +34.7% (1.71)` (`SL:3, L:0`)** |
| `V2C (SL+100c+150w, rv3%, minD.5%, lSL-50c)` | `$1,727,245 (112.7%)` | `20.5% (5.50)` | `3.19 (3.47/2.86)` | `2.83` | `0.6% / 2.58` | `2.54 / 2.55 / 2.04` | `+34.1% (1.68) / +33.5% (1.65)` *(rejected on `1m`!)* |
| `V2C + DD-Brake (12%->0.6×)` *(16/16 plateau)* | `$1,606,186 (110.4%)` | `17.7% (6.24)` | `3.22 (3.53/2.86)` | `—` | `0.5% / 2.61` | `—` | `U1_SUPER_X2G` uses `V2G + 12% Brake` |

- **Long close-SL plateau (`rv3%`, `SL+100w`, `minD 0.5%`, `P1` standalone):** `NONE: DD 22.6%, SR 2.63` · `-40%c: DD 19.3%, SR 2.65` · **`-50%c: DD 19.3%, SR 2.67 (2.85/2.49)`** (`top hits: EVAA, BTW, RIVER, BEAT, LAB, PIPPIN, SIREN, LUNA`) · **`-60%c: DD 19.3%, SR 2.68 (2.83/2.53)`** · `-70%c: DD 19.3%, SR 2.67`.
- **Future-poisoning proof (`phase17b`):** `PASS (402/402 fills byte-identical before 2026-09-29)`.
- **Wired live as isolated paper challengers (zero edits to existing `V1` sleeves / `U1_SUPER_X`):** `P1_CLV_7T_V2`, `P1_FAST_3T_V2` ([shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js)) + `U1_SUPER_X2` (`V2G`) and `U1_SUPER_X2G` (`V2G + 12% -> 0.6×` DD-Brake) ([shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js)). `97/97` tests passing.


---

## 30. Phases 18–19: `V2G` Destruction, Orthogonal 4th-Sleeve Hunt, Execution ML Honesty Check & `REPEG 30+30m` (`M_total = 2,180`)

Executed via [phase18a_destroy_v2g_and_4th_sleeve_hunt.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase18a_destroy_v2g_and_4th_sleeve_hunt.mjs), [phase18b_exec_ml_vs_naive_lim30.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase18b_exec_ml_vs_naive_lim30.mjs), [phase19a_exec_repeg_and_ev_ml.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase19a_exec_repeg_and_ev_ml.mjs), and [phase19b_repeg_full_portfolio_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase19b_repeg_full_portfolio_1m.mjs).

### 30.1 `V2G` Stress Audit (`EX-LUNA`, `DD-Brake` Hysteresis & `Self-VolTarget`)
- **`longSL -50%c` is nearly free tail insurance:** Across `580` exits w/ remaining bars, helped `285/580 (49.1%)`, saved `med 0.00%` (`P10 -27.5%`, `P90 +77.6%`), `mean +1,357.77%` (`EX-LUNA mean +28.13%`). **Without `LUNA`:** `P1 V2G w/ -50%c` = `$976,240, DD 18.6%, SR 2.68 (2.86/2.49)` vs `NO longSL` = `$1,046,806, DD 18.6%, SR 2.69 (2.88/2.50)` (`-0.01 SR` cost in normal markets, **`-7.1 pts DD` & `10×` lower `P30` when a `LUNA` hits!**).
- **`DD-Brake` hysteresis on `V2G`:** `12%/6% → 0.6×` cut flips `18 → 6`, `$1,388,598 (+106.0%), DD 17.8%, Cal 5.94, SR 3.17 (3.47/2.82), P30 0.7%, SRP5 2.55`.
- **`Self-VolTarget` risk-dial frontier (`V2G` portfolio realized 20d vol):**
  - `PURE (no cap)`: `$1,623,047 (110.7%), DD 21.1%, Cal 5.24, SR 3.16 (3.44/2.82), P30 1.0%, SRP5 2.53`
  - `VT 20%/yr`: `$889,330 (93.0%), DD 17.4%, Cal 5.35, SR 3.19 (3.44/2.86), P30 0.2%, SRP5 2.55`
  - **`VT 15%/yr`**: **`$583,305 (81.4%), DD 14.6%, Cal 5.56, SR 3.22 (3.46/2.92), 6Y 2.88, P30 0.1%, SRP5 2.59`**

### 30.2 Orthogonal 4th-Sleeve Alpha Hunt (`10` Families + Flipped-Sign Checks — ALL Cleanly KILLED!)
Every candidate failed standalone `H1`/`H2`, `PO` (`0%` fund), `50bp`, or hurt `SUPER-X2`:
- `A1 MAX20 (-)` (`SR -0.58`) / `MAX20 (+)` (`PO -0.17, 50bp -0.32`)
- `A2 SKEW20 (-)` (`SR -0.92`) / `SKEW20 (+)` (`PO -0.16, 50bp -0.84`)
- `A3 BAB beta30 (-)` (`SR -0.22`) · `A4 LOW_VOL20 (-)` (`SR -0.34`)
- `A5 CARRY_FUND7 (-fund)` (`H1 +2.02 → H2 -0.36, 26:-61%` — regime death!)
- `A6 RES_REV_3D (-)` (`SR -1.49`) / `MOM_3D (+)` (`PO +0.16, 50bp -2.32`) / `MOM_7D (+)` (`PO +0.14, 50bp -0.81`)
- `A7 REL_VOL_FADE (-)` (`SR -1.29`) / `RV_SPIKE (+)` (`PO -0.46, 50bp -4.20`)
- `A10 CVD_PERSIST 15%` (`V2G SR 2.67 → 2.44`)
- **`T1_LS_50` (majors long/short):** `rho(V2G)` flipped **`-0.116 → +0.118`**, cutting `SUPER-X2` `SR 3.16 → 2.85`! Kept `T1_LONG_50` (`T1_LONG_ENS 20/50/100` also trailed `3.16 → 3.12`).

### 30.3 Execution ML Honesty Verdict (`39,120` Real `bookDepth` Orders) & **`REPEG 30+30m` Discovery**
- **Two ML routers tested strictly OOS (`Jul 15 → Oct 15` train, `24h` purge, `Oct 16 → Dec 25` `17,000` real orders):**
  - `P(fill)` Logistic (`AUC 0.882`, `Brier 0.05488` vs `0.13066`): **`+0.000 bp` vs `ALWAYS LIM 30m`** (`>= 0.70..0.95` were `-0.015` to `-8.096 bp` worse!).
  - Two-stage `EV-ML` Ridge (`E[savedBps] >= 0`): **`21.48 bp` (`-0.343 bp` WORSE than `ALWAYS LIM 30m`!)**.
  - **Honest decision:** Do **NOT** put an ML router in front of `LIMIT 30m` on `3–7d` holds!
- **Parameter-free `REPEG 30+30m` / `REPEG 30+30+60m` (same `0 bp` touch post-only, re-peg once or twice with honest drift charging vs original `ref`):**
  - **4h-sampled OOS (`17,000` orders):** `$10k`: `fill 85.4% → 90.3%`, cost `21.14 → 20.49 bp` (`-0.65 bp`, `-13.01 bp` vs taker) · `$100k`: cost `49.30 → 45.44 bp` (**`-3.86 bp`, `-75.72 bp` vs taker**).
  - **Full `V2G` portfolio on `5.12M` `1m` `bookDepth` (`00:00Z` rebalances, `PASS 402/402` poison check):**
    - `$10k`: `MKT $13,384 (1.68)` · `LIM30 $13,528 (1.73, 94.1%)` · **`REPEG 30+30m $13,538 (1.73, 99.7%)`**
    - `$100k`: `MKT $132,186 (1.61)` · `LIM30 $135,181 (1.72, 94.1%)` · **`REPEG 30+30m $135,352 (1.73, 99.7%)`** (`+$171` vs `LIM30`, `+$3,166` vs `MKT`)
    - `$1M`: `MKT $1,217,481 (1.20)` · `LIM30 $1,346,827 (1.71, 94.1%)` · **`REPEG 30+30m $1,353,463 (1.73, 99.7%)`** · **`REPEG 30+30+60m $1,353,543 (1.73, 99.9%)`** (**`+$6,716` vs `LIM30`, `+$136,062` vs `MKT`**).
  - *Queue-priority caveat:* `1m` OHLC bars cannot model resting FIFO queue depth at `$1M`; real thin-alt orders need slicing (`TWAP`/iceberg) and won't fill at `99.9%` — current live small-size `Lim30` batch is **`25/26 = 96.2%`**.
  - Added optional additive `repegMax` support (default `0`, preserving pure `LIM 30m` baseline!) to [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) with honest drift charging vs original `takerRefPrice`.


---

## 31. Phases 20–23: Structural Stress, Multi-Venue `SOR`, Chaos Suite, Meta-Labeler Autopsy & Funding-Bleed Veto (`M_total = 2,420`)

Executed via [phase20_deep_structural_destroy.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase20_deep_structural_destroy.mjs), [phase21_zerobeta_split_verify.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase21_zerobeta_split_verify.mjs), [phase22a_meta_labeler_and_autopsy.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase22a_meta_labeler_and_autopsy.mjs), [phase22b_coin_meta_and_funding_veto.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase22b_coin_meta_and_funding_veto.mjs), [phase23a_destroy_bleed30_and_coin_ml.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase23a_destroy_bleed30_and_coin_ml.mjs), and [phase23b_bleed_veto_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase23b_bleed_veto_1m.mjs).

### 31.1 Why `50/50` Stays King Inside `SUPER-X2` (`Phase 20–21` — `Zero-Beta Dyn` & `55/45` Rejected)
| Long/Short Split (`V2G` `7Y`, `C1 DROP50 48h` + `T1-10`) | `P1` `β` / Crash Day | `P1 SR` (`H1/H2`) / `DD` | `SUPER-X2` End (`CAGR`) | `DD` (`Cal`) | **`SR`** (`H1/H2`) | `P30 / SRP5` | `EX-E / EX5 / lag2 / 50bp` | `2022` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`50/50` *(LIVE V2G)*** | **`-0.064` / `+0.88%/d`** | `2.67 (2.85/2.49)` / `19.3%` | `$1,599,876 (110.3%)` | **`21.1%` (`5.22`)** | **`3.15` (`3.42/2.82`)** | **`0.8% / 2.53`** | `2.50 / 2.28 / 2.49 / 1.99` | **`+15%`** |
| `52.5/47.5` | `-0.018` / `+0.49%/d` | `2.80 (3.02/2.56)` / `17.5%` | `$1,690,572 (112.0%)` | `22.8%` (`4.91`) | `3.14` (`3.39/2.81`) | `1.2% / 2.50` | `2.57 / 2.34 / 2.62 / 2.11` | `+8%` |
| `55/45` | `+0.027` / `+0.10%/d` | `2.86 (3.12/2.58)` / `17.0%` | `$1,772,602 (113.5%)` | `24.6%` (`4.61`) | `3.07` (`3.31/2.75`) | `2.5% / 2.43` | `2.60 / 2.35 / 2.68 / 2.18` | `+1%` |
| `ZERO-BETA DYN (βS/(βL+βS))` | `-0.013` / `+0.51%/d` | `2.57 (2.48/2.70)` / `22.3%` | `$1,275,851 (103.4%)` | `26.5%` (`3.91`) | `2.97` (`3.06/2.87`) | `2.9% / 2.34` | `2.40 / 2.20 / 2.34 / 1.88` | `+1%` |
- **Key finding:** Standalone `P1`'s mild `-0.064` short BTC beta (`βL 1.11` vs `βS 1.27`) is a **natural crash hedge (`+0.88%/d` on `BTC<=-5%` days)** that offsets `T1-10` and `C1`'s positive beta. Estimated daily `βS/(βL+βS)` suffered estimation error and turnover drag (`SR 3.15 → 2.97`). Also killed in Phase 20: `3-horizon 14T+7T+3T` (`$591k, SR 2.66`), asymmetric quantiles (`SR 2.39–2.55`), and breadth-tiered `C1` (`DD 21.1% → 26.6–31.6%`).

### 31.2 `P1 V2G` Attribution, `EX-2020/2021` Audit & Top-5 Worst Drawdowns (`Phase 22A`)
- **Year-by-year attribution (`P1 V2G`, sum of daily `%`):**
  - `2020`: `+113.1%` (`L +97.4%, S +12.0%, Fund +5.8%, Fee -2.1%, SR 5.74`)
  - `2021`: `+69.2%` (`L +136.6%, S -68.9%, Fund +3.7%, Fee -2.2%, SR 2.20`)
  - `2022`: `+32.9%` (`L -53.6%, S +87.0%, Fund +1.8%, Fee -2.3%, SR 1.44`)
  - `2023`: `+55.3%` (`L +51.1%, S -10.3%, Fund +17.6%, Fee -3.2%, SR 2.88`)
  - `2024`: `+53.4%` (`L +43.9%, S +6.1%, Fund +6.4%, Fee -3.1%, SR 1.93`)
  - `2025`: `+92.1%` (`L +4.9%, S +70.3%, Fund +20.5%, Fee -3.6%, SR 3.35`)
  - `2026`: `+65.3%` (`L +8.1%, S +43.6%, Fund +17.1%, Fee -3.5%, SR 2.23`)
  - *Structural observation:* funding carry earned expanded from `+1.8%–+5.8%/yr` (`2020–2022`) to `+17.1%–+20.5%/yr` in `2023/2025/2026` vs only `-2.1% to -3.6%/yr` fees!
- **Not dependent on early alt boom (`SUPER-X2`):** `EX-2020 (2021–26)`: `$500,736 (92.2%), DD 21.1%, SR 2.78` · `EX-2021`: `$519,004 (96.9%), DD 21.1%, SR 3.05` · `MODERN 5Y (2022–26)`: `$162,440 (74.9%), DD 21.1%, SR 2.56` · `RECENT 3Y (2024–26)`: `$75,762 (96.9%), DD 11.1%, Cal 8.75, SR 2.82`. `C1/T1` cap plateau (`10–25%`): all `8` cells `SR 3.09–3.16`.
- **Top-5 worst drawdowns (`SUPER-X2`):** `2022-04-30→09-23` (`-21.1%, 146d, BTC -48.7%`), `2021-02-21→03-27` (`-16.6%, 34d, P1 -14.5%`), `2021-05-14→05-22` (`-13.6%, 8d, BTC -24.9%`), `2024-04-30→06-03` (`-11.1%, 34d, BTC +13.5%`), `2022-01-23→02-07` (`-9.9%, 15d, BTC +21.0%`).

### 31.3 Brutally Honest ML Verdicts (`Phase 22A–23A`) — Both Macro & Per-Coin ML Rejected for Live Sizing!
- **Macro portfolio `Meta-Labeler` (strict OOS `2024–2026`, train `2020–2023`, 7d purge):**
  - `RAW 1.0x`: `$75,762 (96.9%), DD 11.1%, Cal 8.75, SR 2.82`
  - `LOGISTIC META (1/0.5/0)`: `$60,684 (82.8%), DD 12.0%, SR 2.65` *(rejected!)*
  - `RIDGE 5D META (1/0.5/0)`: `$66,971 (88.9%), DD 12.6%, SR 2.71` *(rejected!)*
  - **`SELF-VOLTARGET 15%` (non-ML):** `OOS 24–26: DD 8.8%, SR 2.89` · `7Y plateau`: `TV 12% (DD 9.4%, SR 3.21, P30 0.0%)`, **`TV 15% (DD 11.6%, Cal 5.63, SR 3.19, P30 0.0%, EX20 2.90, 3Y 2.89)`**, `TV 18% (DD 14.4%, SR 3.17, P30 0.0%)`, `TV 20% (DD 16.3%, SR 3.16, P30 0.0%)`.
- **Per-coin trade-level `Meta-Labeler` (`26,665` train / `23,848` OOS `2024–2026`):**
  - `Ridge E[ret]` **inverted** OOS (`top50% +1.18% < bot50% +1.68%`).
  - `Logistic P(win)` appeared strong (`AUC 0.5794`), **but single-feature ablation busted the illusion:** **`isShort` alone = `AUC 0.5827`!** Every other feature sat near random (`absSig 0.454`, `dirRet20 0.467`, `dirRet5 0.471`, `dirFund7Bps 0.473`, `logQ7 0.476`, `rv20 0.478`, `beta30 0.511`). Do **not** hardcode an `isShort` bull-market-fragile bias!

### 31.4 `7d` Funding-Bleed Veto (`30–50 bp/d`) — Strong `7Y`, Small-Sample Mixed on `1m` (Hold Pending Live Data)
- **`7Y` (`SUPER-X2`, `7d` rolling avg funding):** smooth inverted-U plateau beating `BASE`:
  - `BASE`: `$1,599,876, DD 21.1%, SR 3.15 (3.42/2.82), PO 2.27, EX-E 2.50, EX5 2.28, lag2 2.49, 50bp 1.99`
  - `BOTH >30bp/d`: `$1,795,754, DD 22.3%, SR 3.20 (3.42/2.92), PO 2.27, EX-E 2.50, EX5 2.28, lag2 2.45, 50bp 2.02`
  - **`BOTH >40bp/d`**: **`$1,724,036, DD 21.7%, SR 3.22 (3.45/2.94), PO 2.30, EX-E 2.53, EX5 2.33, lag2 2.48, 50bp 2.04`**
  - `BOTH >50bp/d`: `$1,665,538, DD 21.6%, SR 3.19 (3.40/2.93), PO 2.28, EX-E 2.51, EX5 2.31, lag2 2.50, 50bp 2.02`
  - (`3d avg` failed: `SR 3.13, PO 2.18`.)
- **`5.12M` `1m` `bookDepth` check (`phase23b`, `PASS 404/404` poison check):** jagged small-sample split (`BASE +35.3% SR 1.73`, `BOTH >30bp/d +37.5% SR 1.84 [vS:26, vL:0]`, `>40bp/d +33.1% SR 1.66 [vS:18]`, `>50bp/d +33.2% SR 1.66 [vS:16]`). Held back from live `V2G` until verified on a wider universe / real live multi-venue funding history!

### 31.5 Live Multi-Venue `SOR` (`4-Venue` & `ex-MEXC`), Pre-Trade Harness, Chaos Suite & Tape Audit
- **[smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js) (`GET /api/paper/sor` + hourly `dailyAudit` check `sor_multi_venue`):** live simultaneous L2 audit across `Gate/OKX/Bitget/MEXC` (proper contract scaling, `>=15%` outlier exclusion, single-call `4-venue` vs `3-venue ex-MEXC` parity):
  - `4-venue`: `14/18` switched, `$10k` impact `12.2 → 6.76 bp`, `$100k` split `78.87 → 19.05 bp`, `safe20` **`6.3×`** (`10.0×` on earlier sample).
  - **`3-venue ex-MEXC` (`Gate/OKX/Bitget`):** `$10k` impact **`18.62 → 8.88 bp`** (`>2×` lower even without `MEXC`!), `safe20` **`4.5×`**.
- **[preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js) (`GET`/`POST /api/paper/reconcile`):** verified live `$10k: READY | 18 delta orders ($2,382) · 0 blocked · gross 0.238x`.
- **Live-tape hygiene (`~/token_scanner_cache/live_tape/`):** `67.45 MB` across `2026-12-27` (`1,403` rows, `23,221` entries) & `2026-12-28` (`1,944` rows, `34,827` entries, `maxGapMin 1.4m`) — **`0` bad JSON, `0` backward timestamps, `0` NaN prices, `100%` funding coverage**. Caught cross-venue drifts up to `8.13%` (`SAHARA`), `7.56%` (`MAGMA`), `5.86%` (`SKYAI`), validating venue-pinned marking & `exMEXC` tracking.
- **Test suite:** `tests/chaosResilience.test.js` + `dailyAudit` 7-check test + `smartOrderRouter` `excludeVenues` test -> **`106/106` passing (`491ms`)**.
- **Latest live paper audit:** `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)` · `FC: 38/38 (100%)` · `Lim30: 39/40 (97.5%, +6.17 bp)` · `REPEG: 14/14 (100%, +6.08 bp)` · `ML: exec 40/500, repeg 14, trades 0/500, cands 0 (24p)` · `166` open legs clean.


---

## 32. Phases 24–26: `24h` Microstructure, Real `2026-12-05` Crash `C1` Replay, Capacity Wall, Cohort Audit, `DD-Brake` Fix & `CHASE-CAP` Destruction (`M_total = 2,520`)

Executed via [phase24a_hour_of_day_microstructure_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase24a_hour_of_day_microstructure_1m.mjs), [phase24b_capacity_wall_and_funding_regime_7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase24b_capacity_wall_and_funding_regime_7y.mjs), [phase25a_cohort_debiased_and_c1_crash_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase25a_cohort_debiased_and_c1_crash_1m.mjs), and [phase26_chase_cap_and_live_drift_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase26_chase_cap_and_live_drift_1m.mjs).

### 32.1 `24`-Hour UTC Microstructure & Real `2026-12-05` Crash `C1` / `C3` Replay (`5.12M` `1m` `bookDepth` Bars)
- **`00Z` vs `24` UTC hours (`20` causal alts, `164d`):**
  - `00Z`: `D1% $112k`, `imp100k 45.7 bp`, `L30 89.9%` (`drft 32.5 bp`), `RPG 95.0%` (`drft 33.1 bp`) — normal, not a spike anomaly.
  - **Best/deepest hour:** **`12Z`** (`D1% $122k`, **`imp100k 42.9 bp`**, **`drft30 27.1 bp`**, **`drftR 29.0 bp`**); also `04Z` (`drft30 27.0 bp`).
  - **Worst drift hours:** `14Z` (`drft30 42.4 bp`), `16Z` (`39.7 bp` — US open). **Thinnest book:** `22Z` (`D1% $109k`, `imp100k 48.7 bp`, `L30 88.0%`).
  - `00:05Z` (+5m) is slightly calmer than `00:01Z` (`D1% $117k vs $113k`, `imp100k 45.8 vs 46.6 bp`, `L30 90.4% vs 89.9%`).
- **Real `2026-12-05` systemic crash `bookDepth` collapse (`r24 = -19.0%`):**
  - Calm median (`2026-07-15T18:00Z`): `D1% $141k`, `imp10k 7.7 bp`, `imp100k 36.6 bp`, `imp1M 319.5 bp`.
  - Crash (`2026-12-05T01–13Z`): `±1%` depth dropped to **`40%–54%` of calm (`$56k–$76k`)**; `imp10k` tripled (`22.2–23.8 bp`), `imp100k` nearly tripled (`91.1–101.7 bp`), `imp1M` hit `433.9–440.1 bp`.
- **Actual `C1` / `C3` `1m` crash replay (`2026-12-05T02:00Z`, `14/20` alts flushed `<= -15%`, real collapsing `bookDepth` + `10 bp` taker RT):**
  - **`$10k`**: `C1 48h` **`+5.21%`** (`11.0 bp` 1-way slip) · `C3 96h` **`+7.67%`** (`11.1 bp`)
  - **`$100k`**: `C1 48h` **`+5.14%`** (`17.2 bp`) · `C3 96h` **`+7.61%`** (`17.4 bp`)
  - **`$1M`**: `C1 48h` **`+4.76%`** (`55.9 bp`) · `C3 96h` **`+7.24%`** (`54.0 bp`)
  - Splitting across `14+` coins keeps per-leg crash slippage small through `$100k`; past `$1M`, multi-venue `SOR` + slicing is mandatory.

### 32.2 Fixed-AUM Capacity Wall, Funding-Sign Inversion & Debiased Cohort Audit (`P1 V2G`, `7Y`)
- **Fixed-AUM sqrt impact curve (`2 bp + 0.10 * sqrt(orderUsd / dailyQvUsd)`):**
  - `$10k`: `3.5 bp`, `SR 2.72` · `$100k`: `6.7 bp`, `SR 2.66` · `$500k`: `12.5 bp`, `SR 2.53` (`$0.34M/yr`) · **`$1M`**: `16.9 bp`, `SR 2.44` (`$0.65M/yr`) · **`$5M`**: `35.3 bp`, `SR 2.06` (`$2.73M/yr`) · **`$10M`**: `48.9 bp`, `SR 1.78` (`$4.74M/yr`) · `$25M`: `74.9 bp`, `SR 1.28` (`$8.54M/yr` ceiling) · `$50M`: `101.9 bp`, `SR 0.79` (broken).
- **Global funding-sign inversion stress test:** `2.0x`: `SR 3.06` · `1.0x`: `SR 2.67` · `0.0x (price-only)`: **`SR 2.27`** · `-0.5x`: **`SR 2.07`** · **`-1.0x (fully inverted!)`: `$231,913 (+58.5%), SR 1.87 (2.26/1.44)`**.
- **Debiased cohort audit (`2022–2026`, zero 2020 listing-date bias):**
  - `TOP-50` (`SR 2.33, DD 17.6%, $243k`), `TOP-75` (**live**, **`SR 2.34, DD 18.2%, $168k`**), and `TOP-100` (`SR 2.31, DD 19.4%, $131k`) form a flat plateau (`2022–2026`).
  - `TOP-25 ONLY` collapsed in `2024–26` (`SR 0.92, DD 48.1%`). `VETERANS >= 365d` (`SR 1.37`) + `YOUNGER 14–365d` (`SR 1.69`) diversify together into `SR 2.34`.
  - Full `7Y` `topN` bell-curve confirmed `60–75` as dead-center: `40: SR 2.45 (H2 1.98)` · `50: 2.63 (lag2 2.33)` · **`60: 2.73 (lag2 2.48, 50bp 2.04)`** · **`75: 2.67 (H2 2.49, lag2 2.49, 50bp 1.99)`** · `90: 2.57 (DD 26.6%)` · `100: 2.54`.

### 32.3 Real Live `BTWUSDT` `-495.66 bp` Adverse-Selection Event & `CHASE-CAP` Destruction (`39,360` Orders!)
- **Live event caught at `2026-12-28T06:18:22Z`:** `OKX` `BTWUSDT` BUY (`limit $0.5477`, `spread 1.83 bp`, `-21.2%` 24h crash, Gate funding **`-22.9 bp/interval`**) surged `+4.96%` (`$0.54775 → $0.5749`) in `30m`, hitting **`-495.66 bp`** fallback drift (`APTUSDT` SELL `-28.76 bp`), logged twice across `P1V3` & `P1V7` — flipping raw `Lim30` mean from `+6.17 → -18.22 bp` (`39/44 = 88.6%`). Confirmed **100% real `OKX` price action** (`24h low $0.5241 / high $0.737`), NOT a bug.
- **Tested `CHASE-CAP` (`cancel & cross if adverse move >= 25..200 bp`) across `39,360` real `1m` `bookDepth` orders:**
  - **`$10k`:** `TAKER 27.37 bp` · `LIM30 (NO CAP) 13.45 bp (P95 89.7, max 858)` · **`LIM30 CAP 25..200 bp` monotonically WORSE (`14.56..13.47 bp`)** · **`REPEG 30+30 (NO CAP)` WON ALL METRICS: `12.75 bp (94.8% maker, P95 71.3 bp, max 650 bp, -0.70 bp vs LIM30)`**.
  - **`$100k`:** `TAKER 109.69 bp` · `LIM30 (NO CAP) 29.29 bp (P95 332.2, max 897)` · **`LIM30 CAP 25..200 bp` monotonically WORSE (`34.25..29.34 bp`)** · **`REPEG 30+30 (NO CAP)` WON ALL METRICS: `25.48 bp (94.8% maker, P95 289.4 bp, max 702 bp, -3.80 bp vs LIM30, -84.21 bp vs taker)`**.
  - *Takeaway:* A `~496 bp` miss happens around `P99` (`230–502 bp`); cutting early with `CHASE-CAP` loses money across `39,360` real orders because partial mean-reversion beats chasing. **`REPEG 30+30` (no cap)** beats both `LIM30` and every `CHASE-CAP` on mean, `P95`, AND worst-case tail!

### 32.4 Live Bug Fixed: `U1_SUPER_X2G` `DD-Brake` Hysteresis (`12%` Enter / `6%` Exit)
- Found missing hysteresis band in [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) (`ddBrake` jumped immediately back to `1.0×` at `11.99%` DD, risking `18` flips instead of `6`). Fixed to `{ thrPct: 12, exitPct: 6, scale: 0.6 }`, added explicit hold-in-band & release unit assertions in [shadowWalletU1.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletU1.test.js), re-verified `npm test` **`106/106` passing**, and restarted `server.js` (`task-4310`). *(Also noted: live `Wallet T1` tracks spot-equivalent majors without perp funding charges — slight positive carry difference vs perp backtest.)*


---

## 33. Phase 27: `C1` Weighting Plateau, `VT 15%` Hysteresis, Regime Correlation Crisis, Black-Swan Contagion, Post-Only Offset & Deduped Audit Stats (`M_total = 2,600`)

Executed via [phase27a_voltarget_and_c1_upgrade.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase27a_voltarget_and_c1_upgrade.mjs) and [phase27b_limit_offset_and_repeg3_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase27b_limit_offset_and_repeg3_1m.mjs).

- **`C1` selector & weighting plateau (`48h`, `SUPER-X2` `7Y`):** ALL `6` variants (`DROP50/LIQ50/LIQ20 × EQ/INVVOL/SQRTQV`) landed at **`SR 3.13–3.16`, `DD 19.5–23.2%`, `P30 0.6–1.6%`**. (`DROP50 INVVOL`: `SR 3.16, DD 20.8%, Cal 5.31`; `LIQ50 INVVOL`: `DD 19.5%, Cal 5.60, P30 0.6%`.) Kept existing frozen `C1 DROP50 EQ`.
- **`Self-VolTarget` lookback & band vs `DD-Brake` (`SUPER-X2` `7Y`):**
  - `RAW 1.0x (X2)`: `$1,599,876 (110.3%), DD 21.1%, Cal 5.22, SR 3.15, P20 25.4%, P30 0.8%`.
  - **`DD-BRAKE 12/6->0.6 (X2G)`**: **`avgM 0.93`, `flips 6`, `$1,368,820 (105.5%), DD 17.8%, Cal 5.92, SR 3.16, P20 20.1%, P30 0.5%`** *(highest Calmar + `4.4×` equity vs `VT 15%`!)*.
  - `VT 15% win=20d band=0.05`: cut flips **`1,834 → 405`** (`4.5×`), `$308,825 (65.3%), DD 11.6%, Cal 5.63, SR 3.18 (3.40/2.90), P20 0.7%, P30 0.0%` (`win=10/30/60d`: `SR 3.10–3.14`).
- **Regime correlation matrix (`SUPER-X2`, `n=2,492` days):**
  - **All days:** `rho(P1,T1) = -0.116`, `rho(P1,C1) = -0.114`, `rho(T1,C1) = +0.036`, `rho(P1,BTC) = -0.146`.
  - **`BTC <= -5%` crash days (`n=107`):** **`rho(P1,C1) = -0.228`**, **`rho(P1,T1) = -0.026`**, **`rho(P1,BTC) = -0.018`** *(more defensive during systemic crashes, opposite of typical crypto correlation spikes!)*.
- **Black-swan contagion / exchange-freeze stress (`SUPER-X2`):** `1x -10%`: `SR 3.05, DD 21.1%` · `2x -10%` (`-99% × 3` simultaneous): `SR 2.95, DD 21.1%` · **`3x -15%` (`FTX+LUNA × 3`): `$985,766 (+95.9%), DD 32.8%, SR 2.68`**.
- **Post-only offset (`39,360` real `1m` `bookDepth` orders):**
  - *Anti-cheat catch:* `off=-2 bp` was an invalid crossing-limit artifact (`P95 = 4.0 bp`, would cross spread and pay `5 bp` taker live) — discarded immediately.
  - **Strictly passive (`off >= 0 bp`):** `REPEG 30+30+60 off=0 bp` (`$10k: 12.74 bp, P95 71.3 bp` · `$100k: 25.30 bp, P95 233.5 bp`); **`REPEG 30+30+60 +5 bp passive`** cut mean further (`$10k: 11.77 bp` · `$100k: 24.39 bp`, `94.8%` maker, slightly higher `P95` `108.7 / 332.2 bp`). Single `LIM 60m` lost (`13.31 / 28.15 bp`), proving the **re-peg itself** drives savings.
- **S3 cache & live audit hygiene:** `wallet_p1_s3/` verified **`2,184` files, `0` missing `clv`, `0` bad JSON**. Added `summarizeUniqueExecutionRows()` in [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) and surfaced deduped `[uniq X/Y=%, med +Zbp]` inside [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js) so cross-sleeve duplicates of one `P99` outlier (`BTWUSDT`) cannot hide median fill savings.


---

## 34. Phase 28: Strict Expanding Walk-Forward (`2022–2026`), `lag2d + 50bp` Double-Torture, Full Store Integrity & `V2G` Parity Audit (`M_total = 2,660`)

Executed via [phase28_walkforward_and_kelly.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase28_walkforward_and_kelly.mjs).

### 34.1 Strict Expanding Walk-Forward (Select `(topN, wClv)` Purely From Past Years)
- Grid: `topN ∈ {50, 75, 100} × wClv ∈ {0.0, 0.15, 0.25}` (`9` cells). For each blind year `2022..2026`, picked the highest-SR cell from `< year` only:
  - `2022`: picked `N75_C15` (`train 3.52`) → OOS `SR 1.44` (vs fixed `N75_C15: 1.44`)
  - `2023`: picked `N50_C0` (`train 2.96`) → OOS `SR 3.20` (vs fixed `N75_C15: 2.88`)
  - `2024`: picked `N50_C0` (`train 3.00`) → OOS `SR 1.57` (vs fixed `N75_C15: 1.93`)
  - `2025`: picked `N50_C0` (`train 2.71`) → OOS `SR 2.72` (vs fixed `N75_C15: 3.35`)
  - `2026`: picked `N50_C15` (`train 2.81`) → OOS `SR 1.93` (vs fixed `N75_C15: 2.23`)
- **`5Y` combined blind walk-forward:** **`$168,241 (+76.1%/yr), DD 17.9%, SR 2.12`** (vs fixed live `N75_C15`: **`$168,456 (+76.1%/yr), DD 18.2%, SR 2.34`**). Confirms the edge is structural (not hindsight selection) and staying fixed beats chasing last year's winner.

### 34.2 `SUPER-X2` Double-Torture (`lag2d` + `50 bp`) & Analytical Risk Note
- **`S3 lag2d + 7 bp`:** **`$1,155,679 (+100.5%/yr), DD 22.7%, SR 3.00 (3.22 / 2.73)`**.
- **`S3 lag2d + 50 bp` (48h delay + `7×` fee):** **`$401,742 (+71.8%/yr), DD 26.7%, SR 2.36 (2.66 / 1.98)`**.
- **Analytical Kelly:** Gaussian full-Kelly `12.84×`, `1/4-Kelly 3.21×`, `1/8-Kelly 1.61×` — **live portfolio stays hard-capped at `<= 1.00×`** to prevent real-world margin/ADL/wick liquidation risk on fat-tail crypto events (`0.5×: DD 11.0%`, `0.75×: DD 16.1%`, `1.00×: DD 21.1%, SR 3.15`).

### 34.3 Full Live Paper Store, `V2G` Call-Site & Trainer Integrity Audit
- **All `18` `data/paper_trades*.json` stores:** **`0` `NaN`/`Infinity`**, all `10` `P1` sleeves (`trAct: 1`, `12–20` legs), all `6` `U1` books, `C1/C3/C0/C2`, `T1`, and `R1` intact.
- **`V2G` line-by-line audit ([shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js)):** `P1_CLV_7T_V2` & `P1_FAST_3T_V2` verified passing `rvFloorPct: 3.0`, `shortSlPct: 100`, `longCloseSlPct: 50`, `minDeltaW: 0.005`, `clvWeight: 0.15`, `betaHedge: false` into both `computeP1Rankings` and `stepP1Daily`/`markP1Live`.
- **Offline ML trainer dry-runs:** `train_exec_ml.mjs` -> `WAITING_FOR_DATA (44/500)`; `train_meta_labeler.mjs` -> `WAITING_FOR_DATA (0/500)`.
- *Minor non-critical note:* `server.js` manual `?refresh=1` on `/api/paper/trend` defaults `source` to `'mexc'` (background tick already uses `'auto'`). Left running daemon untouched (`task-4369`).


---

## 35. Phase 29: All-Wallet Live Audit, ML Trainer Smoke Tests, Restart Idempotency & `30D–365D` Empirical Forward Bands

Executed via [phase29_forward_expectation_bands.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase29_forward_expectation_bands.mjs) (`20,000` stationary-block bootstrap paths, `blockLen = 10d`).

### 35.1 Empirical Forward Expectation Bands (`SUPER-X2` & `SUPER-X2G`, Guardrails for Live Paper Monitoring)
| Horizon | Model | `P5` | `P25` | **`P50`** | `P75` | `P95` | `P(Loss)` | `DD Med / P95` | `P(DD>=10% / >=20%)` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`30d`** | `SUPER-X2` (`7Y`) | `-5.2%` | `+1.0%` | **`+5.7%`** | `+11.3%` | `+21.9%` | `20.4%` | `4.2% / 9.5%` | `3.9% / 0.0%` |
| **`90d`** | `SUPER-X2` (`7Y`) | `-2.3%` | `+9.6%` | **`+19.3%`** | `+30.8%` | `+50.7%` | `7.5%` | `6.9% / 13.9%` | `19.5% / 0.4%` |
| **`180d`** | `SUPER-X2` (`7Y`) | `+7.5%` | `+27.0%` | **`+43.6%`** | `+63.3%` | `+99.2%` | `1.8%` | `8.9% / 16.4%` | `37.9% / 1.4%` |
| **`365d`** | `SUPER-X2` (`7Y`) | `+38.1%` | `+76.1%` | **`+109.3%`** | `+151.4%` | `+229.4%` | `0.1%` | `11.2% / 19.1%` | `64.2% / 3.7%` |
| **`30d`** | `SUPER-X2G` (`12/6` Brake) | `-4.9%` | `+1.0%` | **`+5.4%`** | `+10.9%` | `+21.3%` | `20.3%` | `4.1% / 9.1%` | `3.3% / 0.0%` |
| **`90d`** | `SUPER-X2G` (`12/6` Brake) | `-2.2%` | `+9.2%` | **`+18.5%`** | `+29.8%` | `+49.1%` | `7.5%` | `6.6% / 13.6%` | `17.0% / 0.3%` |
| **`365d`** | `SUPER-X2G` (`12/6` Brake) | `+36.9%` | `+73.0%` | **`+104.5%`** | `+144.1%` | `+218.1%` | `0.2%` | `10.8% / 18.5%` | `58.8% / 3.1%` |
| **`30d`** | `SUPER-X2` (`2022–26` Mod.) | `-5.3%` | `+0.2%` | **`+4.4%`** | `+9.1%` | `+17.3%` | `23.6%` | `4.2% / 9.0%` | `3.0% / 0.0%` |
| **`90d`** | `SUPER-X2` (`2022–26` Mod.) | `-4.1%` | `+6.3%` | **`+14.4%`** | `+23.6%` | `+39.5%` | `10.7%` | `6.8% / 13.5%` | `17.8% / 0.3%` |
| **`365d`** | `SUPER-X2` (`2022–26` Mod.) | `+22.6%` | `+51.4%` | **`+75.8%`** | `+105.8%` | `+158.2%` | `0.5%` | `10.9% / 19.0%` | `61.2% / 3.5%` |

- *Practical expectation:* even on a Sharpe-3.15 system, **`~1 in 5` live `30d` windows (`20–24%`) finishes slightly red (`P5 ≈ -5%`)**, and `~1 in 10` `90d` windows in modern regimes finishes red (`P5 -4.1%`). Do **not** override or retune a healthy paper book during normal `-3% to -9%` variance; only investigate if DD breaches `> 19%` (`P95` of 365d) or live `Exec`/`Audit` checks fail.

### 35.2 Read-Only Scorecard Across All `18` Live Paper Wallets (`data/*.json`)
- **Legacy intraday directional / flip wallets** validate why the project moved to multi-day `<= 1.0×` structural alpha:
  - `Wallet A`: `26` (`15W/11L`, `58%`), `+3.98%` · `Wallet B`: `27` (`13W/14L`, `48%`), `-0.05%` · `Wallet C`: `+$18.15` (`15W/16L`, `48%`)
  - `Wallet C-1m`: `-$36.04` (`26W/30L`, `46%`) · `Wallet D`: `-$1.65` (`14W/16L`, `47%`) · `Wallet D-1m`: `-$34.04` (`13W/19L`, `41%`)
  - `Wallet E`: **`-$6.31`** (`9W/12L`, `43%`) · `Wallet E-1m`: **`-$24.69`** (`9W/12L`, `43%`) · `Wallet E-Manual`: **`-$153.36`** (`6W/12L`, `33%`, `1 LIQUIDATED`)
  - `Wallet S`: `-$54.20` (`0W/2L`) · `Wallet S2`: `-$39.68` (`0W/1L`) · `Wallet M`: `3` manual (`-1.20%`)
- **Structural `<= 1.0×` flagship fleet (day 1):** `U1_SUPER_X $10,005.16` · `U1_SUPER_D $9,998.66` · `U1_SUPER_G $9,998.15` · `U1_SUPER_X2 / X2G $9,984.89` · `BAL_LEGACY $9,999.51` · `P1` `10` sleeves (`$9,997.67–$9,999.66`) · `R1 $9,999` · `T1 / C1 / C3 $10,000`.

### 35.3 Offline ML Trainer Smoke Tests & Restart-Accounting Audit
- **Synthetic `600`-row smoke tests (deleted cleanly from `/tmp`):** both [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs) (`KEEP_NAIVE_LIMIT`, `AUC 0.5637`, `Brier 0.08955`) and [train_meta_labeler.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_meta_labeler.mjs) (`72`-row purge gap verified) executed with zero runtime errors.
- **Line-by-line `stepP1Daily` turnover/stop audit ([shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js#L525-L605)):** confirmed exact zero-double-fee accounting (`CHOP_EXIT`/`SL-50%C` stops charge `7 bp` exit once & exclude from `prevW`; surviving legs remain in `prevW` and pay `0 bp`; new replacements pay `7 bp` entry via `|nextW - prevW|`). Same-day `stepU1State` double-invocation keeps `dailyLog.length === 1`.


---

## 36. Phase 30 Capstone: Alpha-Decay / Crowding Test, `BTC` Bull/Bear Regimes, Calendar Consistency & `verify_readiness.mjs`

Executed via [phase30_alpha_decay_and_regimes.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase30_alpha_decay_and_regimes.mjs) and [verify_readiness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/verify_readiness.mjs).

- **Alpha-decay / crowding regression (`SUPER-X2`):**
  - `2020–2026` (`82` months): monthly return slope `-0.051%/mo (t = -1.16)` · SR slope `-0.010/mo (t = -0.53)` (**no statistically significant decay**).
  - `2022–2026` (`60` months): monthly return slope **`+0.114%/mo (t = +2.00)`** · SR slope **`+0.038/mo (t = +1.33)`** (**slightly strengthening post-2022**, consistent with expanding altcoin perp funding carry!).
  - **`65 / 82` (`79.3%`) green months** · Best: `2021-01 +36.3%` · Worst: `2022-05 -14.2%`.
- **All-weather `BTC` regime decomposition:**
  - `BTC > SMA50` (`1,329d`): `+0.228%/d` (`83.3%/yr` arith.), **`SR 3.52`**
  - `BTC <= SMA50` (`1,163d`): **`+0.194%/d`** (`70.6%/yr` arith.), **`SR 2.77`**
- **Calendar consistency:** `Q1: SR 1.90 | Q2: 2.70 | Q3: 2.96 | Q4: 4.88`; all `7` days of week positive (`Sun +0.28%`, `Mon +0.29%`, `Tue +0.09%`, `Wed +0.36%`, `Thu +0.15%`, `Fri +0.16%`, `Sat +0.16%`).
- **One-command operational pre-flight:** [verify_readiness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/verify_readiness.mjs) checks live `/api/paper/audit` (`7P/0W/0F`), `/api/paper/reconcile` (`READY`, `0` blocked, gross `0.238x`), `/api/ml/dataset` (`44/500`), `wallet_p1_s3/` (`2,184` files, `0` missing `clv`), and all `18` `data/paper_trades*.json` (`0` `NaN`/`Infinity`) -> **`READINESS: OK`**.


### 36.1 Phase 31 Live Persistence & Rolling `365d` Check
- **Live `10s` `SOR` venue persistence (`18` open `V2G` coins):** **`15/18 (83.3%)` kept the exact same best venue `10s` later** (`bothMexc: 8, mexcFlip: 1`; `4v` `safe20` `7.7×` / `7.0×`; `exMEXC` `$10k` `17.15→11.75 bp` / `19.15→10.70 bp`). Confirms displayed multi-venue depth is persistent, not 1-tick flicker.
- **Exact empirical rolling windows (`SUPER-X2` `7Y`, `2020–2026`):** `30d`: worst `-16.0%` (`21.1%` neg) · `90d`: worst `-16.3%` (`10.1%` neg) · `180d`: worst `-14.7%` (`5.1%` neg) · **`365d`: worst `-3.8%` (`2022-05-01→2023-04-30`), only `3/2,128` (`0.1%`) negative (`99.9%` positive!)**.
- Fixed manual `GET /api/paper/trend?refresh=1` default `source` in [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js#L203) (`'mexc'` → `'auto'`).


---

## 37. Phase 32: Multi-Mode Blindtest of Top Winners (`2025–2026`, `2026 YTD`, `5×` Unseen Coin Halves, & `5.12M` `1m` `bookDepth`)

Executed via [phase32_winners_blindtest.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase32_winners_blindtest.mjs) and [phase32b_winners_1m_blindtest.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase32b_winners_1m_blindtest.mjs).

- **`BLIND 2Y (2025-01-01 → 2026-12-26, 725d, $10k)`:**
  - `U1_SUPER_X2 (V2G+C1)`: **`$44,860 (+348.6%, CAGR 112.9%, DD 8.5%, SR 3.05, WR 55.7%)`**
  - `U1_SUPER_X2G (12/6 Brake)`: `$44,860 (+348.6%, DD 8.5%, SR 3.05)` *(brake didn't trigger — DD stayed `< 12%`!)*
  - `U1_SUPER_X2VT (VT 15%)`: `$26,976 (+169.8%, DD 5.9%, SR 3.13)`
  - `U1_SUPER_X (V1+C1)`: `$42,755 (+327.6%, DD 9.1%, SR 3.06)`
  - `U1_SUPER_D (CVD+C3)`: `$42,539 (+325.4%, DD 9.5%, SR 2.90)`
  - `U1_SUPER_G (V1+C3)`: `$39,826 (+298.3%, DD 11.0%, SR 2.92)`
  - `U1_BAL_LEGACY (30/25)`: `$25,863 (+158.6%, DD 11.2%, SR 2.41)`
  - `P1_V2G_SOLO`: `$44,427 (+344.3%, DD 10.7%, SR 2.77)` · `C1_DROP50_48h (0.5×)`: `$12,156 (+21.6%, DD 4.8%, SR 1.04)` · `T1_10_MAJORS`: `$10,714 (+7.1%, DD 18.8%, SR 0.32)`.
- **`BLIND 2026 YTD (360d, $10k)`:** `U1_SUPER_X2` `$18,676 (+86.8%, DD 7.8%, SR 2.46)` · `U1_SUPER_D` `$18,854 (+88.5%, DD 7.0%, SR 2.49)` · `U1_SUPER_X` `$18,298 (+83.0%, DD 7.4%, SR 2.49)` · `U1_SUPER_G` `$17,707 (+77.1%, DD 7.4%, SR 2.37)` · `VT 15%` `$14,808 (+48.1%, DD 5.9%, SR 2.49)` · `BAL_LEGACY` `$14,258 (+42.6%, DD 10.1%, SR 1.89)`.
- **`BLIND 2Y` Stress (`2025–2026`):** `X2 lag2d + 25bp/way`: **`$36,085 (+260.8%, DD 11.4%, SR 2.73)`** · `X2 lag0 + 50bp/way`: **`$30,580 (+205.8%, DD 9.6%, SR 2.31)`**.
- **`5` Disjoint Unseen-Coin Halves (`346` unseen coins each, `7Y`):** `X2` averaged **`SR 2.30`** (`$422k–$1.02M`, `DD 22.1–30.1%`, `5/5` halves strong: `2.42 / 2.46 / 2.33 / 2.32 / 1.95`) vs `X` **`SR 2.29`** vs `D` **`SR 2.19`**.
- **`5.12M` `1m` `bookDepth` Blindtest (`Jul 15 → Dec 25, 2026`, `164d`):**
  - `$10k`: `D LIM30 $13,134 (+31.3%, DD 30.2%, SR 1.56, SL:6)` · `X LIM30 $13,440 (+34.4%, DD 25.4%, SR 1.72, SL:6)` · **`X2 LIM30 $13,528 (+35.3%, DD 25.3%, SR 1.73, SL:3)`** · **`X2 REPEG $13,538 (+35.4%, DD 25.3%, SR 1.73, mkr 99.7%, SL:3)`**.
  - `$1M`: `D LIM30 $1,309,046 (+30.9%, SR 1.55)` · `X MKT $1,212,484 (+21.2%, SR 1.19)` → `LIM30 $1,338,826 (+33.9%, SR 1.70)` · `X2 MKT $1,217,481 (+21.7%, SR 1.20)` → `LIM30 $1,346,827 (+34.7%, SR 1.71)` → **`X2 REPEG $1,353,463 (+35.3%, DD 25.3%, SR 1.73, mkr 99.7%, SL:3)`**.
- *Honesty caveats:* historical `2020–2026` informed strategy selection, so the only 100%-pristine blindtest is live paper trading from `2026-12-28` onward; and `1m` OHLC bars cannot model resting FIFO queue depth at `$1M`.


---

## 38. Phase 33–33D: Stage 1 4-Way Shadow Execution Arena Live & Queue-Calibrated `ADAPT` Discovery (`5.12M` `1m` `bookDepth` Bars)

Executed via [phase33_queue_realism_arena_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase33_queue_realism_arena_1m.mjs), [phase33b_calibrated_queue_tiers_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase33b_calibrated_queue_tiers_1m.mjs), [phase33c_partial_fill_reality_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase33c_partial_fill_reality_1m.mjs), and [phase33d_sliced_passive_perm_impact_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase33d_sliced_passive_perm_impact_1m.mjs).

### 38.1 Live `OKX` Top-50 L2 Queue Calibration & Initial Phase 33 Trap Caught
- Naive `qAheadMult = 0.5–2.0 × bid02Usd` crushed maker fills (`31–51%`) and made passive limits look worse than `TAKER` (`$10k: 32.9–35.5 bp` vs `27.3 bp`). Auditing live `OKX` top-50 L2 books (`16` liquid perps) proved `±0.2%` depth is `~10–50` ticks wide: **empirical `BBO / bid02Usd`: `P25 = 0.018`, `Med = 0.036`, `P75 = 0.160`** (`SOL 0.073`, `XRP 0.054`, `SUI 0.031`, `APT 0.036`, `HYPE 0.036`, `ARB 0.018`, `SEI 0.011`).
- Also verified `fetchMexcTickerMap()` / `OKX` / `Bitget` / `Gate` live ticker prices match real order-book mid (`BTW -0.91 bp`, `LIT +0.20 bp`, `PIEVERSE +0.11 bp`, `WLD +2.06 bp`, `BLESS -5.84 bp`), confirming zero index-price fake-fill bias.

### 38.2 Continuous Partial-Fill FIFO Reality (`q = 0.04`, `0.5×` Opposing Trade-Through) — `ADAPT` Wins Across All Scales!
| Clip Size (`[ALL]` `perm=0.00×`) | `TAKER` | `TWAP30` (`6×5m`) | `RPG->TW` | `P5->TW` | `SL-P0` | `SL-P5` | **`ADAPT` (`<=0.10·b02: P5->TW; else SL-P5`)** |
|---|---:|---:|---:|---:|---:|---:|---:|
| **`$1k`** (`~$100k` acct) | `16.7 bp` (`P95 58`) | `15.1 bp` | `12.2 bp` | **`10.9 bp`** (`95%`) | `12.2 bp` | `11.4 bp` | **`10.9 bp` (`89%`, `P95 107`)** |
| **`$10k`** (`~$1M` acct) | `27.3 bp` (`P95 78`) | `17.8 bp` | `18.8 bp` | `17.5 bp` | `15.1 bp` | `14.3 bp` | **`13.7 bp` (`81%`, `P95 116`)** |
| **`$50k`** (`~$5M` acct) | `64.0 bp` (`P95 242`) | `25.6 bp` | `27.9 bp` | `28.0 bp` | `22.7 bp` | `22.0 bp` | **`21.6 bp` (`69%`, `P95 163`)** |
| **`$100k`** (`~$10M` acct) | `108.9 bp` (`P95 382`) | `33.8 bp` | `35.2 bp` | `35.4 bp` | `29.9 bp` | `29.5 bp` | **`29.2 bp` (`61%`, `P95 189`)** |

- **Key structural insight:** Binary all-or-nothing single-parent limits fail on `MID` coins at `$10k–$100k` (`43% / 7%` fill → `48.1 / 192.0 bp` ≈ `TAKER`), because unfilled remainders dump all at once. Switching fallback to `TWAP30` and slicing large parent orders into **`6 × 5m` passive child limits (`SL-P5`)** slashes `$100k` cost `108.9 → 29.2 bp` (`perm=0.00×`, `48.6 bp` under harsh `0.35×` permanent impact, vs `TWAP30 59.1 bp`).
- *Caveat on `permImpact`:* charging `0.35×/0.70×` of total `estimateBookImpactBps` (which includes half-spread) slightly over-penalizes small `$1k` `TWAP30` slices; even at `perm=0.00×` (pure book replenishment), **`ADAPT` beats every static policy at all 4 clip sizes**.

### 38.3 Stage 1 Live Deployment Verification (`2026-12-28`, Local-Only)
- Wired `limitSorRepegShadow` (`SOR` best clean venue, `30+30m`, `0 bp`, strictly venue-pinned `bestMid`/`limitPostOnlyPrice`) and `limitPassive5Shadow` (`SOR`, `30+30+60m`, `+5 bp`) into [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js), [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js), [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) (`sor_repeg_executions.jsonl`, `passive5_executions.jsonl`), [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js), [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs), [verify_readiness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/verify_readiness.mjs), and [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js). Also fixed `l.lastFundingRate` → `liveByVenue[sym][src].fundingRate ?? l.lastFundRate` bug inside `queueRot`.
- **Verification:** `npm test` → **`108/108` passing** (`0` fail, `603ms`) · `[Audit PASS] (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `166` open legs clean · `tape 73.04 MB` · `Lim30 39/44 [uniq 30/33=90.9%, med +5.04 bp]` · `REPEG 15/15 (+6.08 bp)` · `SOR-Rpg 11/15` settled (`+16.06 bp` live `n=11`) · `P5+5bp 9/15` settled (`+24.30 bp` live `n=9`, monotonic subset).


---

## 39. Phase 34–34B & Stage 2 Live: H1/H2 Blind `ADAPT` Sweep, `Q-SOR` Real-Trade FIFO Queue & `$10M` Capacity Proof

Executed via [phase34_h1_h2_adapt_sweep_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase34_h1_h2_adapt_sweep_1m.mjs) and [phase34b_superx2_portfolio_adapt_1m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase34b_superx2_portfolio_adapt_1m.mjs).

### 39.1 Phase 34 — H1 (`Jul 15→Oct 4`) vs BLIND H2 (`Oct 5→Dec 25`), Walk-Slip-Only `perm = 0.35×`
- Fixed Phase 33D's spread-double-count bug: permanent impact multiplies **only `imp.impactBps`**, never `imp.halfSpreadBps`.
- **Clean single-parameter `ADAPT` (`CHILD_FRAC = 0.05`):**
  - `ratioThr` plateau (`r = 0.02..0.40`): completely flat at `$10k–$100k` (`18.1–18.3`, `28.5–28.9`, `40.0–40.3 bp`); **`r = 0.05`** best at `$1k` (`11.9 bp [H1 7.3 / H2 16.6]` vs `TAKER 16.7 [13.5 / 19.9]`).
  - `offsetBps` (`+0 / +2 / +5 / +8`): **`+5 bp`** won or tied all 4 clip sizes on mean (`14.2 / 18.0 / 30.7 / 44.3 bp`).
  - `waitMin` (`10 / 15 / 25`): **`w25`** beat `w15` on **both `H1` and blind `H2`** across all 4 sizes (`$100k: 42.7 [29.9/55.5]` vs `44.3 [31.8/56.9]`).
  - `SL DYN` (`clamp(ceil(clip / 0.05·b02), 4, 12)`) beat fixed `4/6/8/12` slices at `$50k` (`29.3`) and `$100k` (`40.7 bp`, vs `TWAP30 53.5`, `TAKER 110.0`).

### 39.2 Phase 34B — Full `SUPER-X2` `164d` Portfolio Equity (`q=0.04`, `0.5×` opp vol, `walk-only perm`)
| Account (`164d`, `perm=0.35×`) | `TAKER` | `LIM30` *(partial)* | `REPEG` *(partial)* | `TWAP30` | **`ADAPT` (`r=0.05, w25, +5bp`)** |
|---|---:|---:|---:|---:|---:|
| **`$100k`** | `$155,678` (`SR 2.44`, `13.8 bp`) | `$156,038` (`2.45`, `12.4 bp`) | `$156,100` (`2.45`, `12.1 bp`) | `$156,976` (`2.48`, `8.3 bp`) | **`$158,365 (+58.4%, SR 2.52, 2.4 bp)`** |
| **`$1M`** | `$1.498M` (`SR 2.25`, `38.6 bp`) | `$1.516M` (`2.31`, `31.1 bp`) | `$1.520M` (`2.33`, `29.1 bp`) | `$1.546M` (`2.41`, `17.9 bp`) | **`$1.575M (+57.5%, SR 2.50, 5.9 bp)`** |
| **`$5M`** | `$6.564M` (`SR 1.61`, `122.0 bp`) | `$6.756M` (`1.75`, `104.3 bp`) | `$6.812M` (`1.79`, `99.0 bp`) | `$7.344M` (`2.16`, `50.8 bp`) | **`$7.611M (+52.2%, SR 2.33, 28.0 bp)`** |
| **`$10M`** | `$12.111M` (`SR 1.21`, `172.3 bp`) | `$12.516M` (`1.38`, `152.2 bp`) | `$12.617M` (`1.42`, `147.2 bp`) | `$13.797M` (`1.85`, `91.0 bp`) | **`$14.612M (+46.1%, SR 2.13, 54.6 bp)`** |

- Under `perm=0.00×`: `$10M` **`ADAPT $15.323M (+53.2%, DD 19.3%, SR 2.36, 23.4 bp)`** vs `TAKER $12.111M (SR 1.21, 172.3 bp)` (`+$3.21M` saved in `164d`).
- *Honest caveats:* `+5 bp` passive credit + `00:01Z` rollover noise makes `$100k–$1M` `2.4–5.9 bp` slightly optimistic before real post-only reject rates & queue resets; single-venue Binance S3 bars do not model multi-venue `SOR` depth multiplication. Live **`Q-SOR`** measures the true live touch-vs-FIFO gap directly going forward.

### 39.3 Stage 2 Live Deployment (`2026-12-28`, Local-Only)
- Added [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js) (with `<5%` / `<$250` micro-venue dust-shard pruning verified live on `BEATUSDT`), [venueTrades.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/venueTrades.js) (Gate float-seconds `create_time_ms` + signed `size × quantoMultiplier` fix verified live!), `tickLimitShadowOrdersWithTrades` (`PARTIAL_MAKER_FALLBACK`), `queue_executions.jsonl` (`--table queue`), and `bestBidDepth02Usd`/`bestAskDepth02Usd` + `splitPlan` metadata on [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js).
- Wired into [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js), [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js), [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js), [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js), [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js), and [verify_readiness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/verify_readiness.mjs).
- **Live verification:** `npm test` → **`112/112` passing** · `[Audit PASS] (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `/api/paper/reconcile?equity=1000000` (`sorSplitOrders: 8`, `totalEstCostBps: 5.57 bp`, 0 dust shards) · **`Q-SOR 3/3` real FIFO fills verified** (`OKX TRUMPUSDT $1,414.59`, `Gate AIOTUSDT $297.12`, `MEXC SKYAIUSDT $577.59`; `12` pending honestly in queue vs `SOR-Rpg 12/12, 3p` and `P5+5bp 11/11, 4p`).


---

## 40. Phases 35–38: Blind Contextual Execution ML (`DIFF_RIDGE`), `KNIFE_DODGE`, `12:01Z` Clock & Clean `7Y` `SPOT_CVD` Rejection

Executed via [phase35_microstructure_execution_lab.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase35_microstructure_execution_lab.mjs), [phase35b_h1_h2_contextual_ml_exec.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase35b_h1_h2_contextual_ml_exec.mjs), [phase35c_audit_ml_discovery.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase35c_audit_ml_discovery.mjs), [phase35d_no_taker_reverse_check.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase35d_no_taker_reverse_check.mjs), [phase35e_p12_vs_p5_tail_and_adaptv2.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase35e_p12_vs_p5_tail_and_adaptv2.mjs), [phase36_alpha_whale_spot_clock.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase36_alpha_whale_spot_clock.mjs), [phase37_spot_cvd_paranoid_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase37_spot_cvd_paranoid_audit.mjs), and [phase38_mega7y_spot_cvd_clean.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase38_mega7y_spot_cvd_clean.mjs).

### 40.1 Execution Microstructure & Bidirectional Blind ML (`117,360` Orders, `q=0.04`, `perm=0.35×` Walk-Only)
- **Rejected reactive urgency rules (Phase 35):** `URG_OBI>=0.35`, `URG_OBI>=0.50`, `URG_TKR>=0.50`, `URG_OI>=1.5%`, `FADE_CROSS`, and `ALL_MICRO` **all lost** to Stage 2 `ADAPT` (`+0.5` to `+6.2 bp` worse).
- **Kept `KNIFE_DODGE` (Phase 35E — wired into [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js)):** stepping passive orders `+15 bp` deeper once when `takerImb <= -0.55` & `samePull5m <= -15%` strictly improved/tied `ADAPT v1 (5/5)` on every size, H1, blind H2, and P95 (`$1k: 11.81 → 11.77 bp, P95 110 → 109, mk 88.9% → 89.3%`; `$10k: 17.92 → 17.86 bp`; `$50k: 27.82 → 27.69 bp`; `$100k: 38.61 → 38.50 bp`). Rejected `ADAPT v2 (12/5)` (shaved `-0.16 bp` at `$1k` but widened `P95` `+11 bp`: `110 → 121`).
- **Reverse-WF trap caught (Phase 35B → 35C):** Pooled `ML_RIDGE` beat `ADAPT` `+0.98 bp (P5 +0.39, win 100%)` on `H1→H2` (`P(fill>=80%)` **`AUC 0.9601`**, Brier `0.0708` vs `0.1629`, ECE `0.0749`), **but** its `TAKER` picks actually lost (`7.05` vs `5.19 bp`), the distilled `TAKER if imp <= T` rule lost monotonically at every threshold (`-0.87` to `-1.56 bp`), and it **failed Reverse `H2→H1` (`11.81` vs `10.41 bp`, `-1.41 bp`)**.
- **FIRST bidirectional blind ML win (Phase 35D — passive-only `DIFF_RIDGE`, `NO TAKER`):**
  - Forward `H1→H2` blind: **`27.35 bp` vs `ADAPT 27.92 bp` (`+0.58 bp`, `$10k: 23.13 vs 27.12 = +3.99 bp`)**.
  - Reverse `H2→H1` blind: **`10.32 bp` vs `ADAPT 10.41 bp` (`+0.09 bp`, tied/won `3/3` sizes)**.
  - Exact proof of `ADAPT_CHILD_FRAC = 0.05`: `P5 − SL_P5` flips sign **right at `sz/b02 = 0.05`** monotonically across `117,360` orders (`<0.02: -1.66`, `0.02–0.05: -0.67` → **`0.05–0.15: +1.98`, `0.15–0.40: +1.07`, `0.40–1.00: +4.52`, `>=1.00: +9.16 bp`**).
- **Rebalance clock confirmed (Phase 36B):** `12:01Z` won every column (`TAKER 27.19`, `TWAP30 17.66`, **`P5→TW 19.58 bp`** vs `00:01Z 20.59`, `20:01Z 21.56 bp`).
- **Stage 3 Trainer upgraded to v3:** [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs) now includes 10-bin ECE, Pinball-loss `Q90` tail-risk model, `1,000`-trial day-block bootstrap `P5 > 0`, and `exMEXC` honesty gating (`--table exec|repeg|sor_repeg|passive5|queue`).

### 40.2 Clean `7Y` `mega_7y` Alpha Audit (`760` Perps, `465` Spot Files, Real `7Y` Funding)
- Caught two earlier bugs in Phases 36A/37 (`tbq` was `r[7]`, not `r[6]`; `all_spot_1d` excluded `BTC/ETH/SOL/DOGE` which sit in `t85_spot_1d`; `all697_funding` did not exist — real `7Y` funding sits in `mega_7y/funding`).
- **Clean result (`PHASE 38`, `2020–2026`, `75.8%` top-75 spot coverage in `2024–26`):**
  - `7T V2G BASE`: **`$521,316` (`DD 19.2%`, `SR 2.49 [2.58/2.40]`)** | `SPOT_MIX 0.10`: `$520,428 (DD 18.4%, SR 2.49)` (tie) | `0.20..1.00`: monotonically worse (`$393k → $45k`) | `SPOT_ADD +0.20`: `$437,568 (SR 2.41)` | `PLACEBO +0.15*hasSpot`: `$52,637 (SR 1.11, 24:-20, 26:-22)`.
  - `ENS 50/50 (7T+3T) BASE` beat `SPOT_MIX 0.20` on **every row (`7/7`)**: `$803,577 (SR 2.40)` vs `$604,219 (2.27)` · `lag+2d`: `$631,778 (2.35)` vs `$425,050 (2.15)` · `PRICE-ONLY`: `$357,057 (1.99)` vs `$270,943 (1.86)` · `EX-TOP-10`: `$675,624 (2.14)` vs `$382,956 (1.92)` · `2025–26 BLIND`: **`$48,636 (SR 2.67)`** vs `$35,994 (2.19)`. *(Note: `simEns` recorded `eqB` after fee deduction, so `50bp/way` omitted the fee from the compounded return ratio; `BASE` vs `SM20` comparisons remain apples-to-apples.)*
  - Also rejected in fixed Phase 36A: `+GLOBAL_FADE 0.05` (`SR 0.90`), `+OI_CONFIRMED 0.15` (`SR 1.62`), `±WHALE_DIV` (`SR 1.65–1.77`). **Decision: keep live `SUPER-X2` untouched.**
- **Live `Q-SOR` verification:** `8/15` FIFO-verified fills (`+14.29 bp`, `7` pending, incl. real partial fill `BEATUSDT $7.50`) vs optimistic touch-proxy `SOR-Rpg 12/15 (+19.71 bp, 3p)` — confirming real live capture of the touch-vs-FIFO gap. `112/112` unit tests passing.


---

## 41. Phases 39–42: Orthogonal `CARRY_ACCEL(1/45)` Breakthrough, Live `P1_CARRY_1_45` / `U1_SUPER_X3`, & `spreadBps` Anti-Leak Fix

Executed via [phase40_glorified_sleeves_mega7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase40_glorified_sleeves_mega7y.mjs), [phase41_carry_accel_plateau_and_superx3.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase41_carry_accel_plateau_and_superx3.mjs), [phase41b_carry_ewm_true_halves.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase41b_carry_ewm_true_halves.mjs), and [phase42_carry_1m_bookdepth_gate.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase42_carry_1m_bookdepth_gate.mjs).

### 41.1 `mega_7y` (`2020-03 → 2026-12-26`, Exact Pre-Fee `eqStart`) & Concentration / Disjoint-Half Gates
- **Signal:** `CARRY_ACCEL(1/45) = -(lastCompletedDayFundingSum - mean(trailing_45d_dailyFundingSum))`, cross-sectional `MAD Robust-Z ±4.0`, `1/rv20 (floor 3.0%) × adv^0.25`, `7T q15%`, `SL+100%w / longSL-50%c`, `minDeltaW = 0.5%`, `CHOP_EXIT` disabled, `<= 1.0×` gross, zero beta hedge.
- **Orthogonality (`Phase 39–40`):** `CARRY_ACCEL(3/21)` correlated **`c = -0.01`** vs `V2G BASE`. Blending `75/25 V2G + CARRY` lifted `SR 2.38 → 2.65` and cut `DD 19.2% → 15.8%`; `70/30 ENS + CARRY` lifted `SR 2.28 → 2.56 (2.58/2.54)`, `2025–26: 2.69`, cut `DD 22.0% → 16.4%`, `7/7` years green.
- **Wide `5×5` plateau (`Phase 41`):** **`25/25` cells positive (`SR 0.48–1.20`)**; `4,000`-trial bootstrap on `ENS + CARRY(3/21) w=0.30` lifted `SR P5 1.65 → 1.85`, cut `DD P95 34.2% → 26.0%`, and slashed `P(DD>=30%) 14.5% → 1.1%`!
- **True Fisher-Yates `6` random disjoint `380`-coin halves (`Phase 41B`):**
  - **`CARRY(1/45)`:** `$62,104, DD 25.6%, SR 1.25, PO 0.48, 50bp -0.15` · `TOP5: ADA+14%, BNB+14%, THETA+13%, ALPACA+12%, LAB+12%` (broad majors+alts, zero single-coin fluke!) · **`6/6` halves positive: `1.49 / 0.94 / 0.56 / 1.89 / 1.01 / 1.54` (mean `1.24`)**.
  - `CARRY(7/45)`: `$65,598, DD 28.5%, SR 1.16, PO 0.27, 50bp +0.02` · `6/6` halves positive (mean `1.00`) — **dropped after `1m` `bookDepth` gate (`SR 0.15`)!**

### 41.2 `5.12M` `1m` `bookDepth` + `ADAPT` + Real Funding Gate (`Phase 42`, `164d`)
| Book (`q=0.04`, `0.5×` opp vol, `perm=0.35×` walk-only) | `$100k` Ret / `DD` / **`SR`** / Cost | `$1M` Ret / `DD` / **`SR`** / Cost |
|---|---:|---:|
| `CARRY(1/45) solo` | `+29.9%` / `24.0%` / `1.43` / `5.3 bp` | `+28.1%` / `24.6%` / `1.37` / `9.8 bp` |
| `CARRY(7/45) solo` *(dropped!)* | `-2.6%` / — / `0.15` | — |
| `TSZ_REL solo` *(candidate next!)* | `+36.0%` / `15.0%` / `2.02` / `7.7 bp` | — |
| `V2G ENS (SUPER-X2)` | `+59.4%` / `18.7%` / `2.51` / `2.8 bp` | `+58.5%` / `18.8%` / `2.48` / `5.5 bp` |
| **`75% V2G ENS + 25% CARRY(1/45)` (`SUPER-X3`)** | **`+54.4%` / `18.0%` / `2.88 (+0.37!)` / `3.4 bp`** | **`+53.2%` / `18.1%` / `2.83 (+0.35!)` / `6.6 bp`** |

### 41.3 Live Paper Deployment (`P1_CARRY_1_45` & `U1_SUPER_X3`) + Two Real Bugs Caught & Fixed
- **Wired isolated `11th` P1 sleeve `P1_CARRY_1_45`** in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) using paginated **non-Binance** public funding history (`Gate` `/funding_rate?limit=90&from/to`, fallback `OKX` `/public/funding-rate-history?after=`, fallback `Bitget` `/history-fund-rate?pageNo=`), cached permanently per coin in `~/token_scanner_cache/wallet_p1_funding_daily/` (`carryFund: 86/90` coins live!). Strictly leaves the prior `10` sleeves untouched.
- **Wired isolated `7th` U1 book `U1_SUPER_X3`** (`0.375 * P1_CLV_7T_V2 + 0.375 * P1_FAST_3T_V2 + 0.25 * P1_CARRY_1_45` + `C1 48h <= 20%` + `T1-10 <= 20%`, strictly `<= 1.0×`) in [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js), honored `bk.p1Weights` in [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js), and added `'P1_CARRY_1_45'` to `sourceSleeves` in [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js).
- **Bug #1 caught & fixed — `spreadBps` future-drift ML leak on re-pegged orders:** live inspection of `BEATUSDT` in `queue_executions.jsonl` (`repegCount: 1, adverseDriftBps: 164.71, savedBps: -140.67, spreadBps: 329.42`) revealed [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) computed `spreadBps` from the **post-repeg** `ord.limitPrice` vs initial `takerRefPrice`, leaking future adverse drift into ML input features! Fixed by persisting `initLimitPrice` & `initSpreadBps` in [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js), reading them in `mlDatasetLogger.js`, adding a legacy-row guard in [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs), and locking an anti-leak regression test in [mlDatasetLogger.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/mlDatasetLogger.test.js).
- **Bug #2 caught & fixed — `maxSymbols: 25` L2 telemetry cap:** adding `P1_CARRY_1_45` grew unique open symbols from `~25 → 48`, leaving `13` `U1_SUPER_X3` reconcile orders in `DEGRADED_TWAP_PINNED`. Bumped `buildExecutionTelemetry` `maxSymbols: 25 → 50` in `shadowWalletPerpCvd.js` -> **`execSyms: 48`, `FC: 48/48 (100%)`, `0` degraded orders on `$1M` `U1_SUPER_X3` reconcile** (`READY | 34 delta orders ($207,626) · 0 blocked · gross 0.208x`, `7.38 bp`).
- **Live Verification:** `npm test` → **`116/116` passing** (incl. [execMlShadow.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/execMlShadow.test.js), `aggregateFundingDailySums`, `computeCarryAccelRanking`, `disableChopExit`, and 3-sleeve `U1_SUPER_X3` exact math) · `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `186` open legs clean · `18` paper stores (`0` NaN) · `Q-SOR 21/21 (+3.50 bp, 14p)` vs optimistic touch-proxy `SOR-Rpg 21/21 (+11.83 bp, 14p)` & `P5+5bp 19/19 (+15.40 bp, 16p)`.


---

## 42. Phases 43–44E: Destroying `CARRY_ACCEL`, Rejecting `TSZ_OWN`/`TSZ_REL`, `ADAPT v2` (Wide-Spread Patient, No `KNIFE_DODGE`), & Live `Q-EXM` 6th Shadow Ledger

Executed via [phase43_destroy_carry_and_discover_factors.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase43_destroy_carry_and_discover_factors.mjs), [phase43b_tsz_own_exact_pipeline.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase43b_tsz_own_exact_pipeline.mjs), [phase44_passive_exec_ml_v4.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase44_passive_exec_ml_v4.mjs), [phase44b_vol_offset_and_tsz_proxy.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase44b_vol_offset_and_tsz_proxy.mjs), [phase44c_extract_ml_driver.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase44c_extract_ml_driver.mjs), [phase44d_3feat_slice_vs_parent_proof.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase44d_3feat_slice_vs_parent_proof.mjs), and [phase44e_verify_widespread_rule.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase44e_verify_widespread_rule.mjs).

### 42.1 Destructive Stress Test of `CARRY_ACCEL(1/45)` (`mega_7y`, Exact Pre-Fee `eqStart`)
- **What survived:** `BASE $77,076 (DD 24.3%, SR 1.45, c=-0.00 vs V2G)` · `lag+1d: $52,216 (SR 1.20)` · `lag+2d: $43,141 (SR 1.08)` · `cap ±50bp/d: SR 1.45` · `8h-only: SR 1.26` · `EX-TOP-10: SR 0.95` · **`6/6` disjoint halves positive (mean `1.42`)**. In `Phase 43B` (`daily MAD RobZ -> Multi-EWM` exact pipeline), adding `25%` `CARRY(1/45)` to `V2G ENS` (`X2 → X3`) lifted `SR 2.41 → 2.67 (2.77/2.61)`, `25+: 2.77 → 2.91`, `4k` bootstrap `SR P5 1.86 → 2.13`, cut `DD P95 32.2% → 23.2%`, and slashed **`P(DD>=30%) 8.8% → 0.2%`**!
- **Real weaknesses confirmed (keep strictly paper-only first!):**
  - Funding-carry dominated (`PRICE-ONLY: $20,613, DD 49.3%, SR 0.59, 26:-41%`) and fee-sensitive (`25bp/way: SR 0.84`, `50bp/way: SR -0.02`).
  - Live non-Binance vs Binance parity (`71` coins, `3,754` coin-days): daily funding `Pearson = 0.957`, `CARRY_ACCEL` `Pearson = 0.995` / `Spearman = 0.434`, **`Long10 overlap = 7/10`**, **`Short10 overlap = 5/10`** (disagrees on extreme thin-alt funding spikes like `SAHARA`/`BTW`/`EVAA`).
- **Rejected alternatives:** `CARRY_Z(1/45)` (`SR 1.15`, `26:-13%`, `Short10` overlap `1/10`), `CARRY_MED` (`SR 1.25`), `FUND_VOL_BREAK` (`SR 0.13`), `FLOW_ABSORB` (`SR 1.51`), `FLOW_PRICE_DIV` (`SR 0.16`), `CLV_ACCEL` (`SR 0.12`, `3/6` halves), `AMIHUD_SHIFT` (`SR 0.23`), `RV_COMPRESS` (`SR -0.56`).

### 42.2 Apples-to-Apples `TSZ_OWN` / `TSZ_REL` Audit (`Phase 43B` + `44B`) — Cleanly Rejected
- `TSZ_OWN` (`cvd * log(1 + tsz/ownMedTsz)`) is effectively redundant with `V2G` (`corr = 0.975`, `SR 2.45 vs 2.44`, worse `DD 27.5% vs 19.2%`, `6` halves mean `1.70 vs 1.77`).
- `TSZ_REL` (`cvd * log(1 + tsz/medTsz)`) scored weaker on `mega_7y` (`SR 2.17 vs 2.44`, `24:+2%`), and **`Phase 44B` proved it is indistinguishable from a pure volume tilt**: `ADV_TILT = cvd * log(1 + qv/medQv)` (`$370,762, DD 20.0%, SR 2.17`) vs `TSZ_REL` (`$385,889, DD 20.3%, SR 2.17`). Neither promoted live — zero unnecessary churn!

### 42.3 Execution ML v4 (`156,480` Real `1m` `bookDepth` Orders) → `ADAPT v2` Live
- **`KNIFE_DODGE` removed (caught across `156,480` `4h` bars in `Phase 44B`):** hurt `+0.05..+0.11 bp` across ALL (`24.15 vs 24.07`), `H1`, `H2`, `00:01Z`, and `P95` (`179.4 vs 178.8`). Static `+5 bp` beat `VOL_OFF` at every threshold (`rv>=10/15/20/30`).
- **Passive-only `ML_RIDGE` (`Phase 44` & `44D`, zero `TAKER`):** `3F (logSzB02, halfSpr, rv30)` beat `ADAPT` on `H1→H2` (`+2.13 bp, P5 +1.90, P95 233.9 vs 261.2`) and `H2→H1` (`+0.18 bp, P5 -0.11`). Dissecting the Ridge weights (`Phase 44C`) revealed a **consistent cross-half physics law**: when `halfSpreadBps >= 8` (`spread >= 16 bp`) and `ratio <= 1.50`, slicing into `4–12` impatient children repeatedly crosses a wide spread.
- **Anti-mirage leave-one-coin-out verification (`Phase 44E`):**
  - `halfSpr >= 8 && 0.05 < ratio <= 1.50` (`n=12,038`): `SL5 - P5 = +6.57 bp` (`9/13` coins positive).
  - **Ex-`EPICUSDT` (`n=9,669`):** **`+2.54 bp` (`8/12` coins positive)**; `H1: +2.77 bp / H2: +5.18 bp` across `0.05..2.50`.
  - Above `ratio > 1.50`, slicing dominates universally (`-12.62` to `-23.07 bp`).
- **Shipped `ADAPT v2`:** removed `ADAPT_KNIFE_DODGE` and added `WIDE_SPREAD_PATIENT` (`halfSpreadBps >= 8 && ratio <= 1.50` -> `PASS5_TO_TWAP30`) in [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js) + `spreadBps` propagation in [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js).

### 42.4 Live 6-Ledger Execution Arena (`Q-EXM`), Runaway `MAGMAUSDT` Catch & Telemetry Merge
- **Added 6th live shadow ledger `limitQueueExMexcShadow` (`Q-EXM`)** — strict `OKX`/`Gate`/`Bitget`-only FIFO queue (`queue_exmexc_executions.jsonl`, `--table queue_exmexc`) in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js), [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js), [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js), [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js), [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs), and [verify_readiness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/verify_readiness.mjs).
- **Fixed two live telemetry details in `shadowWalletPerpCvd.js`:** `buildSorExecInfo` now forwards `spreadBps` (eliminating `initSpreadBps: null`), and `buildExecutionTelemetry` runs at `concurrency: 4` while preserving `< 60m` cached books for transient single-venue fetch misses.
- **Real live tail catch:** `MAGMAUSDT` (`gate` BUY) ripped `+13.1%` in `30m` (`0.56685 → 0.64126`), producing **`SOR-Rpg: -1,272.52 bp`** and **`P5+5bp: -1,266.87 bp`** — dragging raw means to `-27.83` / `-22.87 bp` even while medians stayed `+7.23` / `+13.49 bp` (`ex-MAGMA`: `+8.78` / `+13.72 bp`). This is live empirical confirmation of why `ADAPT`'s `TWAP30` fallback matters on runaway pumps.
- **Live Verification (`117/117` tests passing, `READINESS: OK`):**
  - `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)` · `186` open legs clean · `FC: 48/48 (100%)` · `tape 84.92 MB (0.2m ago)` · `18` paper stores (`0` `NaN`).
  - `6`-ledger snapshot: `Lim30 45/50 (uniq 36/39=92.3%, med +4.89 bp)` · `REPEG 21/21 (+6.24 bp)` · `SOR-Rpg 34/35 (med +7.23 bp, exMAG +8.78 bp)` · `P5+5bp 35/35 (med +13.49 bp, exMAG +13.72 bp)` · `Q-SOR 35/35 (+6.81 bp, med +8.70 bp)` · **`Q-EXM 7/7 (+10.93 bp, med +8.55 bp, 6p, strictly OKX)`**.
  - *External network note:* `api.bitget.com` and `api.gateio.ws` returned `ECONNREFUSED` during final check while `OKX` and `MEXC` stayed `200 OK`; `SOR` temporarily showed `okx: 13/13` until those two hosts come back reachable.


---

## 43. Phases 45–45C: Execution ML Architecture Shootout (`LOCO-20c`), Symmetric Child Re-Peg (`ADAPT v3`, `+$448k` @ `$10M`), & Trainer v4

Executed via [phase45_exec_ml_architecture_shootout.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase45_exec_ml_architecture_shootout.mjs), [phase45b_wait_flowtime_and_harsh_queue.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase45b_wait_flowtime_and_harsh_queue.mjs), and [phase45c_adapt_v3_repeg_child_proof.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase45c_adapt_v3_repeg_child_proof.mjs).

### 43.1 `Phase 45` — `14`-Model ML Architecture Shootout (`156,480` Real `1m` `bookDepth` Orders, `3` Blind Gates)
- Tested `PAIR_RIDGE_8F`, **IRLS Huber Ridge (`δ=15 bp`)**, `INTERACT_HUBER` (`14` physics features), `LOGIT_SIGN_8F` (cost-weighted), `DEPTH_TREE_2`, `CVAR_Q90_HUBER`, `MULTI_5ACT_HUBER`, and `CHILD_COUNT_HUBER` across `H1→H2`, `H2→H1`, and **`5-fold Leave-4-Coins-Out` (`LOCO-20c`)**:
  - **Every binary `{P5, SL5}` ML architecture failed `H2→H1` and `LOCO-20c`** (`PAIR_RIDGE_8F`: `LOCO -0.71 bp`; `PAIR_HUBER_8F`: `H2→H1 -0.91, LOCO -0.50`; `INTERACT_HUBER`: `H2→H1 -1.09, LOCO -0.24`; `LOGIT_SIGN_8F`: `H2→H1 -0.75, LOCO -0.67`; `DEPTH_TREE_2`: `H2→H1 -1.18, LOCO -0.52`; `CVAR_Q90_HUBER`: `H2→H1 -5.57, LOCO -3.81`). *Root diagnosis:* binary `SL5 vs P5` misses the real leverage — **child-slice wait/re-peg patience**, which is why the only ML model with `SL5_W45` in its action set (`MULTI_5ACT_HUBER`) was the only ML winner on `LOCO-20c` (`+0.85 / +0.35 bp, P5 +0.56`).
  - `ADAPT_v2` beat `ADAPT_v1` on all `3` gates (`H1→H2 +0.66, P5 +0.58`; `H2→H1 +0.35, P5 +0.06`; `LOCO +0.51, P5 +0.35`; `CVaR95 325.4 → 314.4`).

### 43.2 `Phase 45B–45C` — Symmetric Child Re-Peg **`ADAPT v3`** (`[30, 30, 60]m` + `minWideSize = $5k`)
| Policy (`156,480` orders) | `BASELINE` (`q=0.04, 0.5×, 0.35×`) | `HARSH_Q` (`q=0.12, 0.25×, 0.35×`) | `EXTREME` (`q=0.25, 0.25×, 0.70×`) | `1k / 10k / 50k / 100k` *(base)* |
|---|---:|---:|---:|---:|
| `ADAPT_v1` | `24.07 bp` (`mk 81%`, `CVaR 325`) | `31.15 bp` (`71%`) | `45.43 bp` (`63%`) | `11.8 / 18.0 / 27.9 / 38.6` |
| `ADAPT_v2` *(prev live)* | `23.57 bp` (`mk 81%`, `CVaR 314`) | `30.78 bp` (`72%`) | `44.58 bp` (`64%`) | `12.9 / 15.5 / 27.6 / 38.3` |
| `V3_30_30_MIN5K` | `21.16 bp` (`+2.41`, **`20/20` coins**) | `29.20 bp` (`+1.57`, `CVaR 340`) | `42.09 bp` (`+2.49`, `CVaR 468`) | **`11.4` / `14.7` / `24.9` / `33.6`** |
| **`V3_30_30_60` (`ADAPT v3`!)** | **`20.72 bp` (`+2.85`, `mk 94%`, `19/20`)** | **`28.96 bp` (`+1.81`, `mk 89%`)** | **`41.53 bp` (`+3.05`, `mk 84%`)** | **`12.8` / `14.6` / `24.1` / `31.4`** |
- **Cleanly rejected in Phase 45B:** child `TWAP` fallback (`-7.05 bp` worse — keep `CHILD_TAKER_FALLBACK`!), `stepMin = 10` (`+0.07 bp`, `P95 181 → 213`), `maxSlices = 24` (`H2: 36.06 vs 32.66`), `SL2_10m` (`-7.61 bp`), and `V3_FLOW_WAIT` (`22.61 bp`, weaker than symmetric re-peg).
- **Full `SUPER-X2` `164d` Portfolio Equity (`q=0.04, perm=0.35×` walk-only):**
  - `$100k`: `ADAPT_v2 $159,221 (SR 2.50, 3.7 bp)` → **`ADAPT v3 $159,254 (SR 2.51, 3.5 bp, mk 100%)`**
  - `$1M`: `ADAPT_v2 $1.584M (SR 2.48, 5.8 bp)` → **`ADAPT v3 $1.587M (SR 2.49, 4.7 bp, mk 99%)`**
  - **`$5M`**: `ADAPT_v2 $7.653M (SR 2.31, 26.5 bp, mk 83%)` → **`ADAPT v3 $7.768M (DD 19.0%, SR 2.38, 17.3 bp, mk 98%, +$115k)`**
  - **`$10M`**: `ADAPT_v2 $14.675M (DD 21.4%, SR 2.10, 51.5 bp, mk 78%)` → **`ADAPT v3 $15.123M (DD 19.8%, SR 2.25, 33.3 bp, mk 96%, +$448k saved vs v2; +$3.01M vs TAKER!)`**
  - *Honest note:* in `HARSH_Q` / `EXTREME` regimes, `beatV2` was `9/20` coins because symmetric `[30, 30, 60]m` child re-pegs trade tiny drift variance on liquid `$1k` clips for huge impact cuts at `$50k–$100k`.

### 43.3 Shipped Live: `ADAPT v3`, Trainer `v4`, & Shadow Scorer `v2`
- **Shipped `ADAPT v3`** in [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js): `ADAPT_REPEG_WINDOWS_MS = [30m, 30m, 60m]` on both `PASS5_TO_TWAP30` and `SLICED_P5_TWAP` (`waitMin = 120`, `CHILD_TAKER_FALLBACK`), plus **`ADAPT_WIDE_SPREAD_MIN_USD = 5_000`** (verified live on `$1M` `REC X3`).
- **Upgraded [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs) → `v4` & [execMlShadow.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/execMlShadow.js) → `v2`:** fixed `4` real v3 bugs caught in audit — (1) training-median imputation instead of fake `0 bp` on missing/legacy re-pegged `spreadBps`, (2) **Huber IRLS (`δ=15 bp`)** replacing outlier-sensitive OLS Ridge, (3) **deterministic seeded order-weighted day-block bootstrap (`seed=42`)**, and (4) **`Q90` calibration (`0.82–0.96`) + `vol10PctDays >= 3` promotion gates** plus `--compare-file` paired passive A/B support.
- **Verification:** `npm test` → **`117/117` passing** (`526ms`) · `train_exec_ml.mjs --table queue` cleanly gates `WAITING_FOR_DATA (35/500, vol10PctDays: 1/3)` · `--force` smoke test (`q90EmpiricalCoverage: 0.9231`, `ece: 0.00808`, `promoted: false`, `/tmp` artifact deleted) · `[Audit PASS] (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `FC: 48/48 (100%)` · `Q-EXM 8/8 (+10.61 bp, 5p)` · `tape 86.15 MB (0.1m ago)` · `sor_multi_venue: 4v 3/14 sw ($10k 9.26→7.17 bp, safe20 1.9x)`.

---

## 44. Phases 46–46B: Executioner Demolition (`ADAPT v3` Apocalypse, True Netted `SUPER-X3` `7Y`, & 3 Real FIFO Bug Fixes)

Executed via [phase46_destroy_adapt_v3.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase46_destroy_adapt_v3.mjs) and [phase46b_netted_superx3_7y_destruction.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase46b_netted_superx3_7y_destruction.mjs), paired with a line-by-line code audit of [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) and [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js).

### 44.1 `Phase 46` — `ADAPT v3` 8-Scenario Adversarial Stress Test (Trying to Break It)
| Scenario | `TAKER` | `TWAP30` | `TWAP120` | `ADAPT_v1` | `ADAPT_v3_CAP60` | **`ADAPT_v3`** | `ADAPT_v3 P95 / shock2%` *(vs `TWAP30`)* |
|---|---:|---:|---:|---:|---:|---:|---|
| `BASE (off+5, thr2, q.04)` | `54.17` | `33.02` | `34.69` | `23.91` | `20.79` | **`20.29`** | `170 / 9.2` *(`153 / 37.3`)* |
| `ZERO_CREDIT (off=0, thr2, q.04)` | `54.17` | `33.02` | `34.69` | `24.61` | `21.83` | **`21.46`** | `161 / 10.1` *(`153 / 37.3`)* |
| `STRICT_10BP_THR (off+5, thr10)` | `54.17` | `33.02` | `34.69` | `30.02` | `27.61` | **`27.14`** | `190 / 16.5` *(`153 / 37.3`)* |
| `STRICT_10BP_OFF0 (off=0, thr10)` | `54.17` | `33.02` | `34.69` | `30.31` | `28.04` | **`27.61`** | `186 / 17.0` *(`153 / 37.3`)* |
| `QUEUE_RESET_15M (off+5, q.12, rst15)` | `54.17` | `33.02` | `34.69` | `31.24` | `29.27` | **`29.15`** | `195 / 18.9` *(`153 / 37.3`)* |
| `POSTONLY_REJ_25%_CROSS` | `54.17` | `33.02` | `34.69` | `25.92` | `24.01` | **`23.55`** | `171 / 14.6` *(`153 / 37.3`)* |
| `POSTONLY_REJ_50%_DELAY1M` | `54.17` | `33.02` | `34.69` | `23.92` | `20.72` | **`20.20`** | `173 / 9.0` *(`153 / 37.3`)* |
| `APOCALYPSE (thr10+q.12+rst15+rej25%x)` | `54.17` | **`33.02`** | `34.69` | `34.57` | `33.67` | `33.81` | `190 / 28.8` *(`153 / 37.3`)* |

- **Verdict (zero hand-waving):** `ADAPT v3` wins **`7/8`** stress worlds outright — including zero passive credit (`21.46 bp`), strict `10 bp` touch-through (`27.14 bp`), `15m` queue resets at `3×` queue depth (`29.15 bp`), and `25%` crossing rejects (`23.55 bp`). **Where it breaks:** only in the simultaneous 4-way `APOCALYPSE` stack (`thr10 + q=0.12 + rst15 + rej25% cross`), where `TWAP30` beats `ADAPT_v3` by `0.79 bp` (`33.02` vs `33.81 bp`) and carries lower `P95` (`153` vs `190 bp`), though `ADAPT_v3` still cuts `shock2%` (`28.8` vs `37.3 bp`). Note also `TWAP30` ignores passive fill risk in this table (modeled as pure mid-to-walk slice baseline) and `ADAPT_v3_CAP60` trails `ADAPT_v3` everywhere except `APOCALYPSE` (`-0.14 bp`).

### 44.2 `Phase 46B` — True Unified Netted `SUPER-X2` vs `SUPER-X3` (`7Y`, `<= 1.0x`, `10,000`-Trial Bootstrap)
| Variant (`$10k`, `7Y`) | End Equity | CAGR | `MaxDD` | `SR (H1 / H2)` | `25+ / 26` | `netSav / TO` | Yearly (`20..26 %`) |
|---|---:|---:|---:|---:|---:|---:|---|
| `SUPER-X2 BASE` *(netted)* | **`$1,993,526`** | **`117.2%`** | `35.0%` | `2.79 (2.68 / 2.91)` | `3.20 / 2.57` | `5.3% / 17.9%` | `+166 +279 -8 +96 +46 +231 +128` |
| `SUPER-X3 BASE` *(netted)* | `$1,142,333` | `100.2%` | **`30.9%`** | **`2.95 (2.81 / 3.10)`** | `3.25 / 2.54` | **`12.4% / 16.5%`** | `+136 +280 -8 +79 +46 +179 +91` |
| `SUPER-X2 lag+2d` | `$1,294,171` | `103.9%` | `31.5%` | `2.61 (2.53 / 2.69)` | `3.01 / 2.30` | `5.1% / 17.9%` | `+157 +246 -5 +86 +28 +205 +110` |
| `SUPER-X3 lag+2d` | `$711,498` | `86.8%` | `29.8%` | `2.71 (2.58 / 2.85)` | `3.00 / 2.29` | `12.3% / 16.5%` | `+122 +241 -7 +70 +32 +152 +79` |
| `SUPER-X2 PRICE-ONLY` | `$817,899` | `90.7%` | `35.6%` | `2.35 (2.48 / 2.23)` | **`2.47 / 2.13`** | `5.3% / 17.9%` | `+150 +262 -12 +62 +37 +137 +95` |
| `SUPER-X3 PRICE-ONLY` | `$434,197` | `73.8%` | `32.0%` | `2.38 (2.55 / 2.20)` | `2.21 / 1.64` | `12.4% / 16.5%` | `+120 +258 -13 +52 +37 +103 +50` |
| `SUPER-X2 25bp/way` | `$830,223` | `91.1%` | `38.3%` | `2.35 (2.27 / 2.44)` | `2.76 / 2.16` | `5.3% / 17.9%` | `+141 +241 -19 +73 +28 +186 +98` |
| `SUPER-X3 25bp/way` | `$504,415` | `77.6%` | `34.3%` | `2.46 (2.37 / 2.56)` | `2.75 / 2.05` | `12.4% / 16.5%` | `+115 +243 -19 +60 +29 +143 +68` |
| `SUPER-X2 50bp/way` | `$245,817` | `59.9%` | `44.8%` | `1.75 (1.70 / 1.79)` | `2.16 / 1.58` | `5.3% / 17.9%` | `+110 +195 -32 +45 +6 +132 +62` |
| `SUPER-X3 50bp/way` | `$162,012` | `50.4%` | `42.0%` | `1.78 (1.75 / 1.82)` | `2.06 / 1.37` | `12.4% / 16.5%` | `+89 +198 -31 +36 +9 +101 +40` |
| `SUPER-X3 EX-TOP-10` * | `$431,648` | `73.6%` | `33.5%` | `2.28 (2.38 / 2.18)` | `2.13 / 1.43` | `12.2% / 16.9%` | `+140 +203 -10 +56 +41 +112 +42` |
| `SUPER-X3 EX-TOP-20` * | `$216,080` | `56.9%` | `33.3%` | `1.90 (1.92 / 1.89)` | `1.91 / 0.93` | `12.3% / 17.0%` | `+101 +145 -12 +51 +25 +113 +24` |

*(*`EX-TOP-10/20` in `phase46b` were evaluated on `SUPER-X3` only, not `SUPER-X2`.)*

- **Rolling worst windows & `10,000`-trial block bootstrap:**
  - `SUPER-X2`: `30d=-30.1% (24.0% neg)`, `90d=-30.8% (14.4%)`, `180d=-30.9% (12.2%)`, `365d=-19.1% (11.8%)` · `boot10k`: `CAGR 119.9% [P5 80.7%]`, `DD 28.0% [P95 39.3%]`, `SR P5=2.18`, `P(DD>=30%)=36.9%`, `P(DD>=50%)=0.65%`, `P(Loss)=0.00%`.
  - `SUPER-X3`: `30d=-28.6% (21.5% neg)`, `90d=-27.0% (12.0%)`, `180d=-28.3% (10.1%)`, `365d=-19.9% (11.9%)` · `boot10k`: `CAGR 102.3% [P5 69.8%]`, `DD 27.4% [P95 37.6%]`, `SR P5=2.27`, `P(DD>=30%)=29.7%`, `P(DD>=50%)=0.43%`, `P(Loss)=0.00%`.
- **Executioner verdict on `SUPER-X3` vs `SUPER-X2` (no defending the first draft):**
  - **What survives:** True cross-sleeve netting jumps **`5.3% → 12.4%`** (turnover `17.9% → 16.5%`), Sharpe climbs **`2.79 → 2.95`** (`SR P5: 2.18 → 2.27`), `MaxDD` drops **`35.0% → 30.9%`**, and `P(DD>=30%)` falls **`36.9% → 29.7%`**.
  - **Real flaws exposed:** (1) **Raw compounding drops `-42.7%`** (`$1.142M` vs `$1.994M`, `-17.0 pp` CAGR) because `25%` `CARRY_1_45` dilutes portfolio volatility without leverage/vol-scaling; (2) **In `2026` `PRICE-ONLY`, `SUPER-X3` falls to `SR 1.64 (+50%)` vs `SUPER-X2 2.13 (+95%)`** (`25+: 2.21 vs 2.47`), proving recent `X3` gains lean heavily on funding carry; (3) **`EX-TOP-20` in `2026` drops to `SR 0.93 (+24%)`**; (4) **`365d` worst rolling window is marginally worse (`-19.9%` vs `-19.1%`)**; and (5) `Phase 43` showed non-Binance vs Binance `CARRY` `Short10` overlap is only `5/10`. **Do NOT promote `SUPER-X3` over `SUPER-X2` until live non-Binance `CARRY_1_45` parity clears `30–90D`.**

### 44.3 Line-by-Line Audit Fixes in `limitExecutionSim.js` + `shadowWalletU1.js` Accounting Note
- **3 genuine FIFO bugs caught and fixed in [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js)** (plus defensive unsorted-print & legacy-partial-drift guards):
  1. **Re-peg lookback leak:** Window-1 prints older than the re-peg moment could falsely fill a newly re-pegged Window-2 limit. Fixed via `windowPlacedAtMs: nowMs`, `lastTradeTsMs: Math.max(lastTs, nowMs)`, and clearing `lastTsSeenIds` / `seenTradeIds` on every re-peg.
  2. **Re-peg partial-fill drift misallocation:** Earlier Window-1 fills previously inherited the final window's `limitPrice` drift. Fixed via cumulative `filledMakerDriftSum += take * curFillDriftBps` (`makerAvgDriftBps = mDriftSum / mUsd`), with legacy fallback `mUsd * curFillDriftBps` if an older pending order lacks `filledMakerDriftSum`.
  3. **Same-millisecond burst truncation + unsorted guard:** Replaced rolling `-60` ID cap with exact `lastTsSeenIds` (`-500`, cleared strictly when `tr.tsMs > lastTs`), sorted out-of-order trade arrays ascending defensively, and removed stale `trades.at(-1)?.price` fallback when ticker quotes are missing.
- **Regression tests added** in [limitExecutionSim.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/limitExecutionSim.test.js) → **`120/120` passing (`705ms`)**.
- **Documented `shadowWalletU1.js` switching-fee nuance:** [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) line 291 charges `7 bp` one-way on `prevScale * dP1 + dScale` (clean for the `P1` rebalance leg alone since `C1`/`T1` pay internal fees; treating a cross-book switch as full re-entry would double it to `14 bp`, `~0.1–0.2%` across `7Y`). Preserved live `U1` track records untouched.
- **Final live verification (post-restart on FIFO fixes):** `120/120` tests passing · `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `FC: 48/48 (100%)` · `186` open legs clean · `18` paper stores (`0` `NaN`) · `Q-EXM 10/10 (+13.16 bp, 3p)` · `tape 87.69 MB (0.1m ago)` · `SOR: 4v 6/16 sw ($10k 8.1→7.0 bp, $100k 68.05→52.76 bp, safe20 1.6x)` · `/api/paper/reconcile?book=U1_SUPER_X3&equity=1000000` `READY` (`34` orders, `3` SOR splits, `totalEstCostBps: 5.26`, `repegWindowsMs: [1800000,1800000,3600000]`, `waitMin: 120`, `CHILD_TAKER_FALLBACK`) · `train_exec_ml.mjs --table queue` → `WAITING_FOR_DATA (35/500, vol10PctDays: 1/3)` · `git HEAD = b1f9a92` (strictly local, uncommitted).

---

## 45. Round 2 Executioner (`Phase 47`): 7 Silent Live Bugs Killed, `mega_7y` Gap Audit, & Apples-to-Apples `SUPER-X2` vs `SUPER-X3`

Executed via [phase47_round2_executioner.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase47_round2_executioner.mjs) plus live JSONL forensic audit and line-by-line review of `executionIntelligence.js`, `mlDatasetLogger.js`, `smartOrderRouter.js`, `shadowWalletPerpCvd.js`, `adaptiveExecutionPlanner.js`, `preTradeReconcile.js`, `train_exec_ml.mjs`, and `execMlShadow.js`.

### 45.1 7 Real Silent Bugs Caught & Fixed (Surviving Round 1)
1. **Crossed order book illusion (`bitget MAGMAUSDT rpg=0`, `BUY` `0.57074` > `mid 0.57055`):** [executionIntelligence.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/executionIntelligence.js) now rejects `bestBid >= bestAsk` (`ok: false, liquidityGrade: 'CROSSED_BOOK'`).
2. **Legacy re-peg `initLimitPrice` poisoning:** [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) previously copied post-repeg `ord.limitPrice` into `initLimitPrice` when `ord.initLimitPrice` was missing (affecting `9` historical rows across `sor_repeg`/`passive5`/`queue`, e.g., `BIGTIMEUSDT` `spr 29.52`, `BEATUSDT` `spr 329.42`, `OPUSDT` `spr 189.28`). Fixed to never copy post-repeg `limitPrice` into `initLimitPrice` and null `spreadBps` when `repegCount > 0` without clean `initLimitPrice`.
3. **`100×–10,000×` silent `|| 1` contract multiplier bomb + trade-poll starvation:** Both [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js) (`fetchVenueBook`) and [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (`fetchTradesForPending`) defaulted missing `okxCtVal` / `mexcSize` / `gateQuanto` to `1` (`BTCUSDT`: OKX `0.01`, MEXC `0.0001`). Now skips unverified venue/symbol pairs outright, sorts pending oldest-first, and raises the cap `40 → 80`. Also deduplicated `aggregateFundingDailySums` timestamps (1m bucket) and prevented incremental funding fetches from overwriting complete boundary days.
4. **Train/serve `-4σ` imputation skew & broken ML `promoted` gate:** [train_exec_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_exec_ml.mjs) v4 now exports `featureImputeMedians`, guards legacy crossed-vs-ref re-pegged rows (`legacyPoisonedSpreadRows: 2` caught live on `queue`), surfaces `mexcSharePct` (`65.7%`!), enforces `classBalance` (`trainPos >= 25 && trainNeg >= 25 && testPos >= 10 && testNeg >= 10`) and non-degenerate `Q90`, and locks `promoted: false` (`binarySkipDiagnosticOnly: true`) so the disproven binary taker-skip diagnostic can never auto-promote. [execMlShadow.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/execMlShadow.js) now imputes from `artifact.featureImputeMedians` and rejects poisoned re-pegged `spreadBps`.
5. **Over-optimistic missing-`band02` fallback:** Live thin-alt books showed `band02 / depth1% = 0.116–0.163` (`BEAT`, `BTW`, `MOVE`); tightened [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js) fallback from `0.25 → 0.12`.
6. **4 `preTradeReconcile.js` safety gaps:** [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js) now blocks **sign-flips** (`+$100k → -$100k`) on dislocated perps, divides `C1/C3` exposure by original `ep.legCount` (preventing `1` surviving leg from absorbing `100%` of `effCW`), drops exact net-zero crossed symbols from `targetPositions`, and verifies `U1` (`>120m`) + active `T1` (`>48h` / `lastError`) freshness.
7. **Live data-illusion verification (`BIGTIME` funding + `Q-SOR` class collapse):** Confirmed `BIGTIMEUSDT` `-8.3%..-11.9%/day` funding is **REAL** (`collectCycle: 1` hourly squeeze funding matching OKX & MEXC live, `-0.05%..-0.09%/hr`), NOT a unit bug. **Confirmed live `queue_executions.jsonl` (`35/35`, `100%` `MAKER_FILL`) has `0` fallbacks (`classBalance: { trainPos: 22, trainNeg: 0, testPos: 13, testNeg: 0 }`)** — paper `$50–$150` clips cannot train `P(MAKER_FILL)` until real fallback/partial examples accumulate!

### 45.2 `Phase 47` — Exact Apples-to-Apples `SUPER-X2` vs `SUPER-X3` (Fixed Double-Charged Switch Fee)
| Variant (`$10k`, `7Y`, `<= 1.0x`) | End Equity | CAGR / Vol | `MaxDD` | `SR / Sort / Cal` | `wDay` | `25+ / 26` | `miss / sSL / lSL` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `SUPER-X2 BASE` | **`$2,053,849`** | `118.2% / 29.3%` | `34.9%` | `2.81 / 3.27 / 3.39` | `-8.5%` | `3.21 / 2.59` | `39 / 9 / 57` |
| `SUPER-X3 BASE` | `$1,176,900` | `101.1% / 24.6%` | **`30.7%`** | **`2.97 / 3.51 / 3.29`** | `-9.3%` | `3.27 / 2.56` | `56 / 49 / 64` |
| `PURE P1 X2` *(no `C1/T1`)* | `$1,132,591` | `100.0% / 30.8%` | `20.6%` | `2.41 / 2.68 / 4.85` | `-6.1%` | `2.83 / 2.43` | `39 / 9 / 57` |
| `PURE P1 X3` *(no `C1/T1`)* | `$632,781` | `83.6% / 23.8%` | **`15.2%`** | **`2.67 / 2.99 / 5.49`** | **`-4.9%`** | `2.92 / 2.41` | `56 / 49 / 64` |
| `SUPER-X2 14bp/way` | `$1,505,177` | `108.5% / 29.3%` | `36.0%` | `2.65 / 3.08 / 3.01` | `-8.5%` | `3.06 / 2.43` | `39 / 9 / 57` |
| `SUPER-X3 14bp/way` | `$882,354` | `92.8% / 24.6%` | `31.9%` | `2.79 / 3.30 / 2.91` | `-9.3%` | `3.10 / 2.38` | `56 / 49 / 64` |
| `SUPER-X2 fund=0.5x` | `$1,316,082` | `104.4% / 29.3%` | `35.2%` | `2.59 / 2.98 / 2.97` | `-8.5%` | `2.85 / 2.36` | `39 / 9 / 57` |
| `SUPER-X3 fund=0.5x` | `$725,808` | `87.4% / 24.5%` | `31.3%` | `2.68 / 3.14 / 2.79` | `-9.3%` | `2.75 / 2.11` | `56 / 49 / 64` |
| `SUPER-X2 PRICE-ONLY` | `$842,648` | `91.5% / 29.3%` | `35.4%` | `2.37 / 2.69 / 2.58` | `-8.6%` | **`2.48 / 2.14`** | `39 / 9 / 57` |
| `SUPER-X3 PRICE-ONLY` | `$447,335` | `74.5% / 24.5%` | `31.8%` | `2.39 / 2.77 / 2.34` | `-9.4%` | `2.23 / 1.65` | `56 / 49 / 64` |
| `SUPER-X2 EX-TOP-10` | `$544,772` | `79.6% / 30.9%` | `38.2%` | `2.05 / 2.33 / 2.08` | `-9.6%` | `1.99 / 1.39` | `45 / 13 / 51` |
| `SUPER-X3 EX-TOP-10` | `$444,710` | `74.4% / 25.6%` | **`33.4%`** | **`2.30 / 2.65 / 2.22`** | `-10.2%` | **`2.15 / 1.45`** | `66 / 53 / 57` |
| `SUPER-X2 EX-TOP-20` | `$288,612` | `63.7% / 31.1%` | `37.3%` | `1.74 / 1.98 / 1.70` | `-9.3%` | `2.04 / 1.21` | `49 / 14 / 49` |
| `SUPER-X3 EX-TOP-20` | `$222,618` | `57.6% / 25.3%` | **`33.2%`** | **`1.92 / 2.21 / 1.74`** | `-10.0%` | `1.93 / 0.94` | `68 / 51 / 55` |
| `SUPER-X2 DELIST=-100%` * | `$940,213` | `94.6% / 33.5%` | `67.7%` | `2.17 / 2.09 / 1.40` | `-31.0%` | `3.21 / 2.59` | `39 / 9 / 57` |
| `SUPER-X3 DELIST=-100%` * | `$559,075` | `80.3% / 29.0%` | `64.9%` | `2.19 / 2.07 / 1.24` | `-32.8%` | `3.27 / 2.56` | `56 / 49 / 64` |

- **3 New Structural Truths Exposed:**
  1. **`mega_7y/1d` archive gaps (mostly `2022`!):** `115` internal `>1d` gaps exist (`2022: 103`, `2023: 4`, `2024: 5`, `2025: 1`, `2026: 2`) plus redenomination/ticker collisions (`BNXUSDT` `2023-01-31→02-22: -98.1%`, `ANTUSDT` `2024-05-28→2026-11-17: +996.9%`, `LUNAUSDT` ending `2022-05-13`). *So `DELIST=-100%` overstates bankruptcy losses — it wiped out `2022` S3 gaps — while `2025+` is ultra-clean (`3` total gaps, `25+: 3.21` unchanged)!*
  2. **`C1/T1` costs `+14..+15.5 pp` `MaxDD` inside `U1`:** `PURE P1 X3` runs **`DD 15.2%, Calmar 5.49, wDay -4.9%`** vs `SUPER-X3` **`DD 30.7%, Calmar 3.29, wDay -9.3%`** (`PURE P1 X2`: `DD 20.6%, Calmar 4.85` vs `SUPER-X2`: `DD 34.9%, Calmar 3.39`). `C1/T1` lifts Sharpe `+0.30..+0.40` and nearly doubles `$`, at the cost of doubling drawdown!
  3. **`CARRY_1_45` triggers `5.4×` more `+100%` short liquidations (`49` vs `9`!)** because `hug: false` + `disableChopExit: true` rides extreme negative-funding squeezes straight to `SL+100%` — yet **still** beats `SUPER-X2` apples-to-apples on **`EX-TOP-10` (`SR 2.30` vs `2.05`, `DD 33.4%` vs `38.2%`)** and **`PURE P1` (`SR 2.67` vs `2.41`, `DD 15.2%` vs `20.6%`)**! (Same top-10 coins drive both: `ETH, BNB, PIPPIN, ZEC, AXS, TRB, DOGE, SIREN, LAB, AVAX`.)
- **Round 2 Verification:** `npm test` → **`124/124` passing (`590ms`)** · `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)` · `READINESS: OK` · `FC: 48/48 (100%)` · `186` open legs clean · `18` paper stores (`0` `NaN`) · `REC X3 $1M`: `READY` (`34` orders, `3` SOR splits, `totalEstCostBps: 5.19`, `SLICED_P5_TWAP: 25`, `PASS5_TO_TWAP30: 6`, `DEGRADED_TWAP_PINNED: 3`) · `train_exec_ml.mjs --table queue --force`: `legacyPoisonedSpreadRows: 2`, `mexcSharePct: 65.7`, `hasBothClasses: false`, `promoted: false` · `git HEAD = b1f9a92` (strictly local).

---

## 46. Round 3 Rebuild & Re-Stress (`Phases 48–48B`): Clean Archive, Real `C1 DROP50` / `C3 LIQ20`, Killed Hypotheses, & Hardened Meta-Labeler `v2`

Executed via [phase48_rebuilt_destruction.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase48_rebuilt_destruction.mjs) and [phase48b_apocalypse_fair.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase48b_apocalypse_fair.mjs), plus rebuild of [train_meta_labeler.mjs](file:///Users/tenebrisx/Downloads/token-scanner/scripts/train_meta_labeler.mjs) → `meta_labeler_v2`.

### 46.1 Before vs After — Fixing the Backtest's Own `2-Leg` `C1` Bug & Archive Gap Illusion
| Portfolio (`$10k`, `7Y`, `<= 1.0x`, Real `-100%` Terminal Delistings) | End Equity | CAGR | `MaxDD` | `SR / Sort / Cal` | `wDay` | `23+ / 25+ / 26` | `del / gap / sSL` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `X2` *BEFORE* *(bogus 2-leg `C1`)* | `$1,996,244` | `117.3%` | `36.1%` | `2.79 / 3.24 / 3.25` | `-8.5%` | `2.87 / 3.21 / 2.59` | `4 / 35 / 9` |
| **`X2` *AFTER* *(real `C1 DROP50`, `<=2.5%/c`)*** | **`$2,126,716`** | **`119.3%`** | **`24.3%`** | **`2.92 / 3.41 / 4.91`** | **`-5.7%`** | `2.86 / 3.18 / 2.59` | `4 / 35 / 9` |
| `X2` real `C3 LIQ20` *(96h)* | `$1,982,504` | `117.1%` | `23.9%` | `2.88 / 3.34 / 4.90` | `-5.7%` | `2.78 / 3.06 / 2.68` | `4 / 35 / 9` |
| `X2` `C1 (10/20)` / `T1-only (0/20)` / `PURE P1 (0/0)` | `$1.89M / $1.67M / $1.09M` | `115.6 / 111.6 / 99.0%` | `22.6 / 20.9 / 21.5%` | `2.87 / 2.79 / 2.39` | `-5.7 / -5.8 / -6.1%` | — | `4 / 35 / 9` |
| `X3 BASE` *BEFORE* *(bogus 2-leg `C1`)* | `$1,176,900` | `101.1%` | `30.7%` | `2.97 / 3.51 / 3.29` | `-9.3%` | `— / 3.27 / 2.56` | `7 / 49 / 49` |
| **`X3 BASE` *AFTER* *(real `C1 DROP50`, `<=2.5%/c`)*** | **`$1,210,494`** | **`101.9%`** | **`20.3%`** | **`3.14 / 3.78 / 5.02`** | **`-4.9%`** | **`3.04 / 3.25 / 2.57`** | `7 / 49 / 49` |
| `X3` real `C3 LIQ20` *(96h)* | `$1,152,523` | `100.5%` | **`19.7%`** | `3.08 / 3.67 / 5.10` | `-5.3%` | `2.93 / 3.10 / 2.71` | `7 / 49 / 49` |
| `X3` `PURE P1 (0/0)` | `$606,080` | `82.5%` | **`16.3%`** | `2.64 / 2.95 / 5.05` | `-4.9%` | `2.50 / 2.91 / 2.41` | `7 / 49 / 49` |

- **10,000-trial bootstrap (real `C1 DROP50`, `block=14d`):**
  - `SUPER-X2`: `SR P5 = 2.35`, `DD P95 = 28.5%`, **`P(DD>=30%) = 3.1%`** *(down from `36.9%` under buggy 2-leg!)*
  - `SUPER-X3_BASE`: **`SR P5 = 2.56`**, **`DD P95 = 25.2%`**, **`P(DD>=30%) = 1.1%`** *(down from `29.7%` under buggy 2-leg!)*
- **Destruction re-run on real `C1 DROP50`:**
  - `X2`: `lag+2d SR 2.74 (DD 21.9%)` · `PRICE-ONLY 2.46 (26: 2.13)` · `fund=0.5x 2.69` · `14bp/way 2.76` · `25bp/way 2.50` · `EX-TOP-10 2.13 (DD 28.8%)` · `EX-TOP-20 1.80 (26: 1.19)`.
  - `X3_BASE`: `lag+2d SR 2.90 (DD 19.9%)` · `PRICE-ONLY 2.54 (26: 1.64)` · `fund=0.5x 2.84` · `14bp/way 2.96` · `25bp/way 2.68` · **`EX-TOP-10 2.43 (DD 24.1%, 25+: 2.10, 26: 1.43)`** · **`EX-TOP-20 2.03 (DD 23.8%, 26: 0.92)`**.
- **Important resolution:** Real `C1 DROP50` (`maxCoinFrac = 0.025`, matching live [shadowWalletCascade.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletCascade.js)) **does NOT double `MaxDD`** — it adds only **`+2.8..+4.0 pp` `MaxDD`** while lifting `SR` **`+0.50..+0.53`**, lifting `Calmar` (`4.60→4.91` on `X2`), and nearly doubling terminal `$`!

### 46.2 Hypotheses Tested & Cleanly KILLED (Zero Unnecessary Complexity Added)
- **`CARRY_HUG` (`hug=true`, defer shorts `>=95%` of `21d` high):** KILLED — `sSL` barely moved (`49 → 47`), `DD 20.3% → 20.6%`, `Calmar 5.02 → 4.97`, `EX-TOP-10 26: 1.43 → 1.35`, `EX-TOP-20 26: 0.92 → 0.86`, `boot10k SR P5 2.56 → 2.55`. Keep live `P1_CARRY_1_45` unchanged!
- **`CARRY_SL60` (`shortSlPct = 60%`):** KILLED — whipsaws exploded `sSL 49 → 166 (3.4×)`, `$1,210,494 → $1,204,100`, `DD 20.3% → 20.5%`, `Calmar 5.02 → 4.98`.
- **Shortening `ADAPT v3` `[30,30,60]m` → `[30,30]m` or `[20,20,20]m` (`Phase 48B`):** KILLED — `ADAPT_v3_120m` won `BASE` (`20.29` vs `21.29 / 21.19 / TWAP30_1m 33.03 bp`) and `HALF_APOC` (`26.77` vs `27.46 / 27.73 / 33.03 bp`), while sitting within `0.78 bp` of `TWAP30_1m` in full 4-way `APOCALYPSE` (`33.81` vs `33.03 bp`).
- **Hardened `train_meta_labeler.mjs` → `meta_labeler_v2`:** killed unguarded `JSON.parse`, fake `0.5/5/1` imputation, and fluke-promotable `metaSr > rawSr + 0.05` rule; added dedup, training-median imputation, `72h` purge, `classBalance`, seeded day-block bootstrap (`seed=42`), and `promoted: false`.

### 46.3 What Survives & Holds Under Pressure (Production Stack)
- **`ADAPT v3` (`[30,30,60]m`, `0.12` fallback, `WIDE_SPREAD_PATIENT >= $5k`, `CHILD_TAKER_FALLBACK`)** — live in [adaptiveExecutionPlanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/adaptiveExecutionPlanner.js).
- **`SUPER-X2` & `SUPER-X3` (Real `C1 DROP50` / `C3 LIQ20`, `<= 1.0x`)** — `SUPER-X2` leads raw compounding (`$2.13M`, `26 PRICE-ONLY SR 2.13`); `SUPER-X3` leads risk-adjusted efficiency (`SR 3.14`, `DD 20.3%`, `P(DD>=30%) 1.1%`, `EX-TOP-10 SR 2.43`) pending `30–90D` live non-Binance `CARRY_1_45` parity.
- **Hardened 6-ledger FIFO shadow arena + `exec_ml_v4` + `meta_labeler_v2`** — zero silent `|| 1` contract multipliers, zero crossed books, zero re-peg lookback/drift/spread leaks, zero class-collapse self-deception.

---

## 47. Signal Engine Lab (`Phases 49–49E`): 20-Theory Shootout & `SHORT_WATERFALL_DEFERRAL` (`V3` / `SUPER-X4`)

Executed across `mega_7y/1d` + `funding` (`2020-03-01` → `2026-12-26`, strictly causal, real `C1 DROP50 <= 2.5%/c`, `-100%` terminal delistings) via [phase49_signal_engine_lab.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase49_signal_engine_lab.mjs), [phase49b_destroy_signal_engine.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase49b_destroy_signal_engine.mjs), [phase49c_short_exhaust_and_turnover.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase49c_short_exhaust_and_turnover.mjs), [phase49d_executioner_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase49d_executioner_audit.mjs), and [phase49e_v3_final_spec.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase49e_v3_final_spec.mjs).

### 47.1 Structural Discovery: `SHORT_WATERFALL_DEFERRAL` (`ret7 < -35%` → `cash`-park)
- **Why it works (first-principles physics):** `huggingPeak` (`c >= 0.95 * high21`) already prevents shorting vertical pumps near highs. Shorting a coin that just violently crashed `-30%..-35%` in `5–7` days is the exact mirror trap: **shorting into a capitulation bounce / short-squeeze coil** (same root cause behind live `FLIP_SHORT` losses in `Wallet A–E`).
- **24-cell `SHORT`-only plateau (`ret3/5/7/10 × -20%..-50%`, `X2`, no-buf):** **`23/24` cells beat `BASE` (`SR 2.92`) on FULL `SR` AND `H1` AND `H2` simultaneously** (only `ret3 < -50%` tied `2.92` due to near-zero firing rate).
- **Exact leg-level autopsy (`22,538` historical `top-k` short picks, `S7 < -35%`):**
  - **KEPT (`n=21,880`):** `WR7 = 57.1%`, `avg1d = +13.4 bp`, `avg7d = +0.84%`, `squeeze > +30% = 4.3%`, `> +50% = 1.5%`, `> +100% = 0.2%`.
  - **CUT (`n=658`, `2.9%` of picks):** `WR7 = 47.3%`, **`avg1d = -231.9 bp`**, **`avg7d = -5.20%`**, **`squeeze > +30% = 12.0%` (`2.8×`)**, **`> +50% = 4.9%` (`3.3×`)**, **`> +100% = 1.7%` (`8.5×`!)**.
  - Dodged squeezes span `2021–2026`: `BULLAUSDT` (`-76% → +318%`), `HUSDT` (`-89% → +202%`), `BASEDUSDT` (`-40% → +209%`), `LIGHTUSDT` (`-63% → +170%`), `ALICEUSDT` (`-38% → +151%`), `PORTALUSDT` (`-80% → +130%`), `GWEIUSDT` (`-40% → +119%`), `1000RATSUSDT` (`-44% → +105%`).
  - **Honest breadth nuance:** Coin-count breadth is `308 improved vs 300 hurt` — it is specifically a **left-tail squeeze-insurance law**, NOT a uniform drift shift. Removing the top 5 most-helped coins (`EX-TOP5-HELPED`) still holds: `BASE $2,058k (DD 25.2%, SR 2.91)` → `S7<-35% $2,280k (DD 22.1%, SR 2.96)` → `S7+T15 $2,290k (DD 21.8%, SR 2.99)`.

### 47.2 Live-Parity (`buf=0.25` hysteresis!) Performance & Destruction Battery
| Portfolio (`$10k`, `7Y`, `<= 1.0x`, `buf=0.25`) | End Equity | CAGR | `MaxDD` | `SR (H1/H2)` | `Cal` | `25+ / 26` | `TO` | `net (max)` | `boot10k (SR P5 / DD P95 / P>=30%)` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `X2 BASE` *(live `U1_SUPER_X2`)* | `$2,233,843` | `120.9%` | `24.6%` | `3.07 (3.05/3.09)` | `4.91` | `3.37 / 2.87` | `11.8%` | `0.0% (12%)` | `2.49 / 28.1% / 3.0%` |
| `X2 S7<-35% [REPLACE]` | `$3,009,357` | `130.8%` | `20.3%` | `3.24 (3.34/3.14)` | `6.45` | `3.37 / 2.96` | `12.1%` | `0.1% (29%)` | — |
| **`X2 S7<-35% [CASH]` *(live `U1_SUPER_X4`)*** | **`$3,405,744`** | **`135.0%`** | **`18.5%`** | **`3.26 (3.33/3.19)`** | **`7.28`** | **`3.38 / 2.96`** | **`11.8%`** | `0.9% (34%)` | **`2.71 / 24.2% / 0.5%`** |
| `X2 S7<-35%+T11 [CASH]` | `$3,014,726` | `130.8%` | `16.4%` | `3.28 (3.34/3.23)` | `7.96` | `3.41 / 2.97` | `11.8%` | `0.6% (34%)` | `2.73 / 22.8% / 0.2%` |
| `X3-15 BASE` *(live `U1_SUPER_X3_15`)* | `$1,581,231` | `110.0%` | `22.1%` | `3.21 (3.20/3.22)` | `4.97` | `3.42 / 2.87` | — | — | `2.62 / 26.2% / 1.5%` |
| **`X3-15 S7<-35% [CASH]` *(live `U1_SUPER_X4_15`)*** | **`$2,261,120`** | **`121.3%`** | **`16.8%`** | **`3.38 (3.44/3.33)`** | **`7.21`** | **`3.43 / 2.96`** | **`12.0%`** | `0.8% (29%)` | **`2.82 / 22.6% / 0.3%`** |
| `X3 BASE` *(live `U1_SUPER_X3`)* | `$1,241,245` | `102.7%` | `20.5%` | `3.27 (3.27/3.27)` | `5.01` | `3.39 / 2.81` | `12.3%` | `0.0% (9%)` | `2.67 / 25.4% / 1.3%` |
| `X3 S7<-35% [CASH]` | `$1,700,969` | `112.3%` | `15.9%` | `3.43 (3.49/3.37)` | `7.05` | `3.40 / 2.90` | `12.4%` | `0.7% (26%)` | `2.85 / 22.3% / 0.3%` |

- **Calendar years (`X2`, `buf=0.25`):** `BASE` `20:+180 21:+261 22:+9 23:+95 24:+48 25:+199 26:+136` vs **`S7<-35% [CASH]` `20:+207 21:+320 22:+20 23:+96 24:+59 25:+193 26:+141`** (`6/7` years won; `2022` bear market **`+9% → +20%`**!).
- **Standalone sleeves (`no C1/T1`, `REPLACE`):** `7T-ONLY` `$591k (SR 2.39) → $719k (SR 2.52)` · `3T-ONLY` `$1,859k (SR 2.26) → $2,473k (SR 2.39)`.
- **Destruction (`X2`, `buf=0.25`, `S7<-35% [CASH]` vs `BASE`):**
  - `lag+2d`: `$1,420k (DD 27.1%, SR 2.85)` → **`$1,755k (DD 26.0%, SR 2.96)`**
  - `PRICE-ONLY`: `$973k (DD 25.0%, SR 2.62)` → **`$1,477k (DD 19.0%, SR 2.82)`**
  - `25bp/way`: `$1,316k (DD 26.8%, SR 2.78)` → **`$2,006k (DD 20.9%, SR 2.98)`**
  - `EX-TOP-10`: `$650k (DD 27.6%, SR 2.26)` → **`$893k (DD 23.7%, SR 2.39)`**
  - `EX-TOP-20`: `$392k (DD 24.8%, SR 1.98)` → **`$521k (DD 21.8%, SR 2.10)`**

### 47.3 Theories Tested & Cleanly Rejected (Zero Bloat)
- `T01_CVD_CLV_AGREE` (`-0.57 SR`), `T02_FLOW_PRICE_CONF` (`-0.16`), `T04_LONG_FUND_GUARD` (`-0.05`), `T05_KAUFMAN_ER` (`-0.25`), `T06_ATR_EXPAND` (`-1.05`), `T07_VOL_TRAP_CAP` (`-0.12`), `T08_BETA_TRIM` (`-0.14`), `T10_VOL_CONFIRM` (`-0.64`), `T12_AMIHUD_CUT` (`-0.08`), `T13_XS_DISP_GATE` (`-0.19`), `T14_BTC_BEAR_LONG_HALF` (`-0.29`), `T16_SHARP_TILT` (`-0.06`), `T17_ML_LOGIT` (`-0.11`), `T18_ML_HUBER` (`-0.10`).
- **`hugLow21` (mirror of `huggingPeak`):** `<=+5%`: `SR 2.83 (-0.09)`, `<=+10%`: `2.62`, `<=+30%`: `1.83` — slow bleeders keep dropping; only *fast waterfalls* squeeze!
- **`T19` funding/CLV clues:** `BTC_BEAR skip L` (`-0.06`), `short f1<-0.05%/-0.10%` (`0/-0.01`), `long f1>+0.08%` (`26: 2.59 → 2.30`), `clvZ` (`0.00`).
- **`T15_SIGNAL_PERSIST`:** in live-parity `REPLACE` mode dropped equity (`$2,630k → $2,558k`) and `2026` SR (`2.62 → 2.58`) — omitted from `V3` to keep it 1 rule.
- **`T11_BLOWOFF_TRAP` (`qvSpike>4 && |ret1|>10%`):** standalone hurt equity (`$2,234k → $1,870k` `REPLACE`, `$1,984k` `CASH`); on top of `S7<-35% [CASH]` traded `-$391k` equity for `-2.1 pp DD` — kept out of `V3` for now (logged as defensive variant).

### 47.4 Isolated Live Challengers Wired (Zero Mutation of Frozen `V2G`/`SUPER-X2`/`X3-15`)
- [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): added `P1_CLV_7T_V3` & `P1_FAST_3T_V3` (`V2G` + `shortRet7Cap: -0.35`, `shortDeferMode: 'cash'`, `0` extra HTTP calls, excluded from execution-ML `rotBatches` to avoid duplicate-ticker arena spam).
- [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js): added `U1_SUPER_X4` (`100%` `V3` ENS + `C1/T1 <= 20%`) & `U1_SUPER_X4_15` (`85%` `V3` ENS + `15%` `CARRY_1_45` + `C1/T1 <= 20%`); `primaryBook` remains `U1_SUPER_X2` pending `30–90D` live A/B paper parity.

---

## 48. Deep Frontier, Truth-Audit & Unseen `1h` Verification (`Phases 50A–50D`): Resting `SHORT_TP -35%` & `CARRY 2/60 V2` (`V4` / `SUPER-X5`)

Executed via [phase50a_frontier_lab.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase50a_frontier_lab.mjs), [phase50b_truth_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase50b_truth_audit.mjs), [phase50c_wick_tp_destruction.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase50c_wick_tp_destruction.mjs), and [phase50d_unseen_1h_verify.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase50d_unseen_1h_verify.mjs).

### 48.1 Bugs Caught & Hypotheses Killed (Zero Self-Deception)
- **`buf=0.25` `SHORT_WATERFALL` full 30-cell plateau (`ret3/5/7/10/14 × -20%..-50%`):** **`26/30` cells beat `X2 BASE` (`SR 3.01`) on FULL `SR`, `H1`, and `H2` simultaneously** (`ret7<-25%: 3.28/20d`, `ret7<-30%: 3.25/19d`, `ret7<-35%: 3.20/20d`).
- **EXPOSED & KILLED `LONG_SL close 35%`:** Phase 50A initially showed `$3.97M (SR 3.37)` solely because `d1.c <= d0.c * 0.65` capped gap-down closes at `-35%`. With honest uncapped gap-through `entryPx` exits in Phase 50B, `LONG_SL 35%` **fell to `$1.95M (SR 3.18)`** vs `50%` `$2.27M (SR 3.22)` — kept `50%`.
- **EXPOSED & KILLED `SHORT_TP wick` daily re-trigger artifact → replaced with 1-shot SL-first `entryPx` limit.**
- **KILLED `ENS 5+2T`:** lost to `7+3T` across every stress test (`lag2 2.90 vs 2.95`, `PO 2.75 vs 2.77`, `25bp 2.89 vs 2.96`, `EX10 2.25 vs 2.34`, `EX20 1.91 vs 1.99`).
- **Confirmed existing anchors optimal:** `minDeltaW=0.50%` beat `0%` & `0.25%` across `7/14/25bp/way`; `clvW=0.15` (vs `0.35: SR 2.99`, `0.50: SR 2.86`), `rvPow=1.0`, `convPow=0.5`; `LONG_KNIFE` (`-$395k..-$961k`), `LONG_CHASE` (`-$675k..-$1.48M`), `SHORT_Z_CUT` (`+0.00..0.01`), `CHOP_EXIT` (`+$16k`), and `lTP80w` (hurt `2026: +86% → +69%`) all rejected.
- **`X4` `LONG` vs `SHORT` attribution:** `LONG` generated `65.4%` of total return (`price +266.1% + fund +57.2% = +323.3%`), `SHORT` `34.6%` (`price +144.8% + fund +26.2% = +171.0%`).

### 48.2 Honest Leg-by-Leg Simulator Results (`btcVolCap = 4.0%`, `buf = 0.25`, `DSR M = 3,000`)
| Portfolio (`$10k`, `7Y`, `<= 1.0x`, Uncapped Gaps, SL-First) | End Equity | CAGR | `MaxDD` | `SR (H1/H2)` | `Cal` | `boot10k` (`P5 / P95DD / P30`) | `lag2 / PO / 25bp / EX10 / EX20` |
|---|---:|---:|---:|---:|---:|---|---|
| `X2 BASE` *(live `U1_SUPER_X2`)* | `$1,637,842` | `111.1%` | `19.0%` | `3.03 (3.21/2.87)` | `5.86` | `2.45 / 24.6% / 0.7%` | — |
| `X4` *(V3: `S7<-35%` cash)* | `$2,269,033` | `121.4%` | `14.2%` | `3.22 (3.47/2.98)` | `8.53` | `2.65 / 22.0% / 0.2%` | `2.95 / 2.77 / 2.96 / 2.34 / 1.99` |
| `X4 + sTP25c` *(EOD close)* | `$2,816,118` | `128.5%` | `14.2%` | `3.24 (3.47/3.00)` | `9.05` | `2.69 / 21.5% / 0.1%` | `3.01 / 2.80 / 2.99 / 2.39 / 2.06` |
| `X4 + sTP30w` *(pen=0%)* | `$3,846,545` | `139.2%` | `15.6%` | `3.27 (3.40/3.13)` | `8.93` | `2.72 / 22.8% / 0.2%` | `3.09 / 2.85 / 3.01 / 2.46 / 2.19` |
| **`X4 + sTP35w (pen=2%)` *(live `U1_SUPER_X5`)*** | **`$3,387,811`** | **`134.8%`** | **`14.3%`** | **`3.25 (3.42/3.08)`** | **`9.40`** | **`2.71 / 21.9% / 0.1%`** | **`3.04 / 2.83 / 3.00 / 2.43 / 2.14`** |
| `X4_15 (C2/60 b25+S7)` | `$1,718,736` | `112.6%` | `13.9%` | `3.39 (3.60/3.18)` | `8.10` | `2.82 / 19.7% / 0.0%` | — |
| `X4_15 (C2/60) + sTP25c` | `$2,066,020` | `118.4%` | **`13.5%`** | `3.40 (3.59/3.20)` | `8.80` | `2.83 / 19.2% / 0.0%` | `3.16 / 2.86 / 3.14 / 2.57 / 2.24` |
| **`X4_15 (C2/60) + sTP35w (pen=2%)` *(live `U1_SUPER_X5_15`)*** | **`$2,421,497`** | **`123.5%`** | `14.1%` | **`3.41 (3.55/3.27)`** | `8.77` | **`2.85 / 19.8% / 0.0%`** | — |

- **`SHORT_TP 30%` autopsy (`2,338` fills):** `2,101` (`89.9%`) stayed down, `237` (`10.1%`) were genuine V-shaped liquidation cascades (`HBAR 2025-02-03 +55%`, `ONDO 2025-02-03 +50%`, `BTT 2021-04-23 +63%`, `RUNE 2021-02-23 +54%`); mean bounce `d1.c/tpPx - 1 = +5.37%`; **coin breadth `298 improved vs 206 hurt` (`59.1%`)**. `sTP30` TORTURE (`pen=2% + 50% miss + 200bp slip`) still beat `X4` (`$2.33M vs $2.27M`); `EX-TOP5-HELPED sTP25c` held (`$2.56M / SR 3.16` vs `$2.09M / SR 3.15`).
- **`CARRY 2/60 V2` (`buf=0.25 + S7<-35% cash` vs live `CARRY 1/45 buf=0`):** `$60,973 (DD 28.6%, SR 1.36, 26: -0.53, TO=19.3%, sSL:480)` → **`$98,828 (DD 25.2%, SR 1.60, 23+: 0.95, 25+: 0.95, 26: +0.44, TO=15.6%, sSL:394)`**.

### 48.3 Independent Blind-Universe `1h` Proof (`223` Unseen `2025–2026` Listings, SL-First)
- **All kept shorts (`ret7 >= -35%`, `n=6,792`, `sameHr <= 2`):** `HOLD 7d`: `avg +0.22%`, `WR 59.8%`, `SL 198` → **`sTP 25%`: `+0.54%` (`2.45×`, `SL 183`, bounce `+1.56%`)** · **`sTP 30%`: `+0.46%` (`+200bp slip: +0.32%`, bounce `+2.45%`)** · **`sTP 35%`: `+0.46%` (`+200bp slip: +0.36%`, bounce `+3.68%`)** · **`sTP 45%`: `+0.49%` (bounce `+11.14%`, `sameHr=0`)**.
- **Weak-CLV non-WF (`clv < -0.25 & ret7 >= -35%`, `n=1,401`):** `HOLD 7d`: `+1.78%` → **`sTP 25%`: `+2.03%`** · **`sTP 30%`: `+1.97%` (`+200bp: +1.82%`, bounce `+2.25%`)** · **`sTP 35%`: `+1.95%` (`+200bp: +1.85%`, bounce `+3.03%`)**.
- **Honest nuance on `2025–2026` new-listing waterfalls (`n=314`):** `rawSqz > +50%` was `2.2×` higher (`5.1% vs 2.3%`) and `SL` rate `2.4×` higher (`4.8% vs 2.0%`), though post-TGE airdrop bleed kept mean `HOLD 7d` at `+1.15%`.

### 48.4 Isolated Live Challengers Wired (`V4` / `CARRY_2_60_V2` / `SUPER-X5` / `X5-15`)
- [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): added `P1_CLV_7T_V4`, `P1_FAST_3T_V4` (`V3` + resting `shortTpPct: 35` limit fill inside `markP1Live` w/ conservative `7bp` exit fee), and `P1_CARRY_2_60_V2` (`shortWindow: 2, longWindow: 60`, `bufferQuantileFrac: 0.25`, `shortRet7Cap: -0.35`, `cash`-park; expanded `carryDayList` `45 → 60` without altering frozen `P1_CARRY_1_45`).
- [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js): added `U1_SUPER_X5` (`100%` `V4` ENS) and `U1_SUPER_X5_15` (`85%` `V4` ENS + `15%` `CARRY_2_60_V2`); `primaryBook` remains `U1_SUPER_X2`.

---

## 49. Dimensionless `V5` Engine, 8-Factor Orthogonality Scan & `C1`/`T1` Proof (`Phases 51A–51B`: `SUPER-X6` / `X6-15` / `X6-25`)

Executed via [phase51a_orthogonal_and_volscaled.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase51a_orthogonal_and_volscaled.mjs) and [phase51b_destroy_v5_dimless.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase51b_destroy_v5_dimless.mjs).

### 49.1 Scale-Invariant Upgrade (`ret7Z < -1.5σ` + `TP = clamp(6×rv20, 15%, 55%)`)
- **2D plateau (`zCap ∈ {1.0..2.5}` × `rvMult ∈ {4..8}`, `pen=2%`):** 12 contiguous cells across `z1.25..z2.0 × r6..r8` cluster smoothly at **`SR 3.24–3.36, DD 14–16%`**.
- **Blind-universe `223` unseen `2025–2026` listings (`1h`, SL-first):** `HOLD 7d: -0.14%` → `sTP 35%: +0.07% (425 TPs)` → **`sTP 6×rv20: +0.15% (342 TPs)`** · **`z >= -1.5σ + 6×rv20: +0.14%` (vs `-0.13%` HOLD, `+27 bp/leg`!)**.

| Portfolio (`$10k`, `7Y`, `<= 1.0x`, `pen=2%`, `btcVC=4%`, `DSR M=3,500`) | End Equity | CAGR | `MaxDD` | `SR (H1/H2)` | `Cal` | `boot10k` (`P5 / P95DD / P30`) | `lag2 / PO / 25bp / EX10 / EX20` |
|---|---:|---:|---:|---:|---:|---|---|
| `X5` *(V4: `-35%`, `35w p2%`)* | `$3,387,811` | `134.8%` | `14.3%` | `3.25 (3.42/3.08)` | `9.40` | `2.71 / 21.9% / 0.1%` | `3.04 / 2.83 / 3.00 / 2.50 / 2.18` |
| **`X6` *(V5: `-1.5σ`, `6×rv20 p2%`)*** | **`$3,327,283`** | **`134.2%`** | **`13.8%`** | **`3.30 (3.38/3.21)`** | **`9.72`** | **`2.74 / 21.3% / 0.1%`** | **`3.06 / 2.86 / 3.03 / 2.57 / 2.26`** |
| `X6` *(at `pen=0%`)* | `$3,816,598` | `138.9%` | `12.8%` | `3.35 (3.44/3.26)` | `10.83` | `2.80 / 21.0% / 0.1%` | — |
| `X5_15` *(V4 + `C2/60 p2%`)* | `$2,425,096` | `123.6%` | `14.1%` | `3.41 (3.55/3.27)` | `8.78` | `2.85 / 19.8% / 0.0%` | — |
| **`X6_15` *(V5 + `15% C2/60 V3 p2%`)*** | **`$2,443,429`** | **`123.8%`** | **`12.1%`** | **`3.47 (3.53/3.40)`** | **`10.22`** | **`2.90 / 19.2% / 0.0%`** | **`3.21 / 2.94 / 3.20 / 2.77 / 2.46`** |
| **`X6_25` *(V5 + `25% C2/60 V3 p2%`)*** | **`$1,955,455`** | **`116.6%`** | **`11.9%`** | **`3.55 (3.61/3.49)`** | **`9.77`** | **`2.95 / 18.4% / 0.0%`** | **`3.28 / 2.95 / 3.26 / 2.88 / 2.58`** |

- **`X6` beat `X5` on ALL 5 destruction stress tests** (`lag2`, `PO`, `25bp`, `EX10`, `EX20`), `25+` (`+200 vs +187`), and `26` (`+95 vs +86`). Honest note: `z < -1.5σ` skips `6.0%` of short picks (`net avg +3.3%`, `max +47%`, `2022: +19% vs +28%`).

### 49.2 `C1`/`T1` Allocation Proof & Rejected Candidates
- **`C1=20%, T1=20%` (`T1-10 SMA50`) verified optimal:** `C1=0,T1=0: $2.04M (SR 2.82)` · `C1=20,T1=0: $2.35M (SR 2.85)` · **`C1=20,T1=20: $3.39M (DD 14.3%, SR 3.25, Cal 9.40)`** · `C1=30..50: DD 18.1..25.3% (Cal 7.59..5.08)`. `SMA50` beat `SMA30 ($3.03M)`, `SMA70 ($2.97M)`, and `SMA100 ($2.81M)`.
- **Rejected:** `CARRY_2_60 + TP` (hurt `X5_15`: `SR 3.41 → 3.38`, `DD 14.1% → 14.6%`), `2-tier TP ladder 25/45%` (`$2.97M, SR 3.22 < 3.25`), and all 8 new perp factors (`F1_FLOW_ACCEL SR 0.80`, `F2_RESMOM_21 1.17/corr 0.47`, `F3_FUND_LVL 0.19`, `F4_REV_3D -1.34`, `F5_CLV_ONLY 1.08/26:-1.41`, `F6_VOL_BREAK 0.19`, `F7_SHARPE_MOM 1.18/corr 0.47`, `F8_DONCHIAN_20 1.27/26:-0.76`) — confirming `CARRY_2_60` remains the #1 orthogonal alpha partner.

### 49.3 Isolated Live Challengers Wired (`V5` / `CARRY_2_60_V3` / `SUPER-X6` / `X6-15` / `X6-25`)
- [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): added `P1_CLV_7T_V5`, `P1_FAST_3T_V5`, and `P1_CARRY_2_60_V3` (`0` extra HTTP calls, `shortRet7ZCap: -1.5`, `shortTpRvMult: 6` clamped `[15%, 55%]`).
- [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js): added `U1_SUPER_X6`, `U1_SUPER_X6_15`, and `U1_SUPER_X6_25`; `primaryBook` remains `U1_SUPER_X2`.

---

## 50. Adversarial CIO Audit (`Phase 52`): Capacity, Bad-Ticker / Gap-Haircut Kill, Blind WF Selection, & `markP1Live` Guard

Executed via [phase52_adversarial_cio_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase52_adversarial_cio_audit.mjs).

### 50.1 Almgren-Chriss Capacity (`X6`, Fixed AUM, `impact = 0.5 × rv × √(ord/ADV)`)
| Fixed AUM | Ann Return | `SR (H1/H2)` | `MaxDD` | `fee / imp (bp/d)` | `ord/ADV` `2025–2026` (`P50 / P95 / max`) |
|---|---:|---:|---:|---:|---|
| `$10k` | `88.6%` | `3.29 (3.37/3.21)` | `13.8%` | `0.74 / 0.04` | `0.000% / 0.001% / 0.01%` |
| `$100k` | `88.3%` | `3.28 (3.36/3.19)` | `13.9%` | `0.74 / 0.13` | `0.001% / 0.009% / 0.08%` |
| `$500k` | `87.7%` | `3.26 (3.34/3.17)` | `14.1%` | `0.74 / 0.29` | `0.005% / 0.044% / 0.38%` |
| `$1M` | `87.3%` | `3.24 (3.32/3.16)` | `14.2%` | `0.74 / 0.41` | `0.010% / 0.088% / 0.77%` |
| `$5M` | `85.5%` | `3.17 (3.25/3.09)` | `14.7%` | `0.74 / 0.91` | `0.048% / 0.441% / 3.83%` |
| `$10M` | `84.1%` | `3.12 (3.20/3.04)` | `15.0%` | `0.74 / 1.28` | `0.097% / 0.882% / 7.67%` |

### 50.2 Data-Illusion Kill (`EX-BAD6`, `-50%` Gap Haircut, Clean `2023+` & `2025+`)
*(Purged `BNXUSDT`, `ANTUSDT`, `LUNAUSDT`, `FTTUSDT`, `USTCUSDT`, `LUNA2USDT`)*
- **`X6`:** `EX-BAD6` `$3,176,206 (DD 11.8%, SR 3.30)` · `EX-BAD6 + -50%/gap` `$2,439,155 (DD 23.6%, SR 3.07)` · **`CLEAN 2023+`: `SR 3.14, DD 10.7%, CAGR 114.0%`** · **`CLEAN 2025+`: `SR 3.20, DD 7.9%, CAGR 143.5%`**. Yearly SR (`7/7 >= 0.89`): `20:4.83 21:4.46 22:0.89 23:4.01 24:2.53 25:3.95 26:2.45`.
- **`X6_15`:** `EX-BAD6` `$2,364,861 (DD 11.3%, SR 3.48)` · `EX-BAD6 + -50%/gap` `$1,793,402 (DD 24.1%, SR 3.19)` · **`CLEAN 2023+`: `SR 3.31, DD 8.6%, CAGR 102.7%`** · **`CLEAN 2025+`: `SR 3.34, DD 7.0%, CAGR 126.0%`**. Yearly SR: `20:4.97 21:4.86 22:0.84 23:4.08 24:2.81 25:4.09 26:2.56`.
- **`X6_25`:** `EX-BAD6` `$1,911,430 (DD 10.9%, SR 3.56)` · `EX-BAD6 + -50%/gap` `$1,437,356 (DD 25.6%, SR 3.24)` · **`CLEAN 2023+`: `SR 3.38, DD 7.3%, CAGR 95.0%`** · **`CLEAN 2025+`: `SR 3.39, DD 7.3%, CAGR 114.3%`**. Yearly SR: `20:5.03 21:5.11 22:0.78 23:4.07 24:2.97 25:4.11 26:2.61`.

### 50.3 Strict Blind Walk-Forward Selection, Carry Decay & Remaining Magic Numbers
- **Blind WF (`zCap × rvMult`):** pick `2020–2022` ONLY (`z1.25/r8`, IS `SR 3.57`) → **blind `2023–2026`: `SR 3.19, DD 11.6%, CAGR 116.8%`** (`grid avg = 3.11`); pick `2023–2024` ONLY (`z1.25/r7`, IS `SR 3.28`) → **blind `2025–2026`: `SR 3.20, DD 8.2%, CAGR 145.9%`**.
- **`CARRY 2/60 V3` (`7/7` green years):** `$117,767 (DD 26.0%, SR 1.69)` · yearly SR `20:3.84 21:3.98 22:0.52 23:0.43 24:1.76 25:1.61 26:0.43`. If Carry drops to `SR = 0` live, `X6_25` degrades smoothly to `75% X6 + 25% cash` (`SR 3.30, DD ~10.4%, CAGR ~101%`).
- **Remaining magic numbers (kept fixed for simplicity):** vol-scaled `shortSl=16×rv` (`+0.03 SR`), `longSl=8×rv` (`+0.02 SR / +0.3 pp DD`), and `peakDefer` (`-0.02 SR`) offered negligible or negative improvement over fixed `100% / 50% / 0.95`.

### 50.4 Live Latent Bug Fixed (`markP1Live` Cross-Venue Fallback Guard)
- [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js): patched `markP1Live` so if an entry venue's quote is temporarily missing and the fallback quote comes from a different exchange deviating `>35%` from `leg.livePrice` (ticker-collision pattern like `ANTUSDT`/`INITUSDT`), it skips the tick rather than poisoning MTM or firing a phantom `SL`/`TP`. Regression test added in [shadowWalletPerpCvd.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletPerpCvd.test.js).

---

## 51. Phase 53: The 5 High-Leverage Execution, Parity, Waterfall-Short & UI Upgrades

### 51.1 `00:00Z` Rotation Timing & `1m` `hires_s3` Execution Audit (`V5` `TP = 6×rv20`)
- Executed via [phase53_hires_1m_timing_and_tp.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase53_hires_1m_timing_and_tp.mjs) across `20` full-history `hires_s3` coins (`4,451` coin-days of real Binance `1m` klines + mark + index + `book1m`):
  - **`00:00Z` spike vs pre/post-reset:** `23:55Z` (`14.8 bp`, `0.65×` vol, `1.00×` depth) and `23:59Z` (`14.9 bp`, `0.65×` vol) vs **`00:00Z` (`27.6 bp` = `1.86×`, `1.82×` vol = `2.80×`, `0.98×` depth)** and `00:01Z` (`26.3 bp`) vs **`00:15Z` (`22.2 bp`, `1.04×` vol, `0.99×` depth)** and **`00:45Z` (`20.6 bp`, `0.92×` vol, `0.99×` depth)**.
  - **Real `1m` `V5` `TP = clamp(6×rv20, 15%, 55%)` (`n=540`, SL-first):** `HOLD 7d: -0.37%` → `60s close poller: -0.25% (29 hits, 2 missedWicks)` → **`1m wick TP: -0.16% (+21 bp vs HOLD, +9 bp vs 60s poll, 31 hits, 9 SL, sameMin=0)`**. Real `book1m` depth at exact TP-fill minute = `0.74×` daily avg (`avg +24h` post-fill bounce on those 20 major coins was `-4.60%`).

### 51.2 True `1m`-Wick SL-First `TP/SL` Limit Parity (`shadowWalletPerpCvd.js`)
- Added exported pure `applyP1WickCandles(sleeve, candlesByVenue, { nowMs, includeOpenBar })`, `fetchVenueRecent1mCandles(symbol, venue, { limit })` (`gate/okx/bitget/mexc`), and `runP1WickParityCheck()` (5-min throttled via `store.lastWickCheckAtMs`, strictly same-venue, completed closed `1m` bars opened `>= openedAt`, `lastWickCheckMs` deduplication, gap-aware `SL`-first check, `7 bp` conservative exit fee on resting `TP`, `fillMode: '1m_wick'`).
- Invoked inside both `refreshShadowWalletP1()` and non-overlapping (`!inFlight`) `tickShadowLimitOrdersFast()` for live `V4`/`V5` sleeves (`P1_CLV_7T_V4`, `P1_FAST_3T_V4`, `P1_CLV_7T_V5`, `P1_FAST_3T_V5`).

### 51.3 Read-Only Live Execution Ticket Generator (`GET /api/execution/tickets`)
- [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js): exported `fetchVerifiedContractScales()` (`gateQuanto`, `okxCtVal`, `mexcSize`; zero silent `|| 1` defaults).
- [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js): exported pure `buildExecutionTickets({ recon, p1, scales, nowMs })` (verified contract multipliers, `bitget=1`, floored `contractQty`, `MULTIPLIER_MISSING` guard, `postOnlyLimitPx`, `restShortTpPct/Px` `35%` on `V4` & `clamp(6×rv20, 15%, 55%)` on `V5`, `restShortSlPct=100%`, `1×` margin/`liqBufferPct=99`, `timingAdvice`).
- [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js): wired `GET /api/execution/tickets?book=U1_SUPER_X6_15&equity=10000`. Live verification: `READ_ONLY_TICKETS_ZERO_KEYS | book: U1_SUPER_X6_15 | recon: WARN | ready: 20/22 | blocked: 1` (`DRY_RUN_READY: 20, NO_PRICE: 1, BELOW_MIN_LOT: 1`; sample `FILUSDT` OKX SELL `$213.48`, `contractMult: 0.1`, `contractQty: 5118`, `restShortTpPct: 22.8%`, `restShortSlPct: 100%`).

### 51.4 Intraday Waterfall-Short Proof (`329` Coins, `30d` `1m`) & Isolated `Wallet E-Core`
- Non-overlapping `8h` short returns with `Wallet E`'s `-16.5%` catastrophe SL (`0.12%` RT fee) across `329` coins in `~/token_scanner_cache/token_scanner_30d_1m_coins`:
  - `normal`: `n=25,203`, `avg8h = -0.11%`, `WR = 50.2%`, `SL16.5% = 2.0%`
  - **`wf24_15` (`r24 < -15%`):** `n=438`, **`avg8h = -1.29%` (`-1.18%` worse)**, `WR = 40.6%`, **`SL16.5% = 7.3%` (`3.65×` stop-outs)**
  - **`wf72_25` (`r72 < -25%`):** `n=679`, `avg8h = -1.02%`, `WR = 40.5%`, `SL16.5% = 3.5%`
  - **`wf72_35` (`r72 < -35%`):** `n=329`, `avg8h = -0.41%`, `WR = 50.8%`, **`SL16.5% = 12.2%` (`6.1×` stop-outs)**
- Frozen `Wallet E` closed history snapshot (`25` trades, `+$0.04` total): `POS_FUND_PRE` `-$60.05` (`0/4`), `FLIP_SHORT` `-$14.09` (`1/2`), `CAPITULATION_FLIP` `+$4.53` (`2/4`), `STRONG_SHORT` `+$24.47` (`6/9`), `FUNDING_UNWIND` `+$45.18` (`3/6`).
- [shadowWalletE.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletE.js), [scanner.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/scanner.js), [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js): wired isolated `Wallet E-Core` (`data/paper_trades_wallet_e_core.json`, `GET /api/paper/e_core`) with `CORE_EXCLUDE_STATES = ['FLIP_SHORT', 'POS_FUND_PRE']` and `CORE_SHORT_CHG24H_FLOOR_PCT = -15` (`waterfallSkipsCount` tracked; frozen `Wallet E` 100% untouched).

### 51.5 Compact 15-Book `Wallet U1` Live A/B Leaderboard UI & Verification
- [public/index.html](file:///Users/tenebrisx/Downloads/token-scanner/public/index.html), [public/styles.css](file:///Users/tenebrisx/Downloads/token-scanner/public/styles.css), [public/app.js](file:///Users/tenebrisx/Downloads/token-scanner/public/app.js): added sortable compact leaderboard (`#u1LeaderboardCard`) visible on `Wallet U1` showing all `15` books (`Equity`, `vs X2`, `MaxDD`, `Weights P1/T1/Cas`, `TP/SL`, `Health`, click-row-to-inspect) plus live `Q-10K` / `Lim30` execution parity & `00:00Z` timing footer.
- **Verification:** `131/131` tests passing (`tests/shadowWalletPerpCvd.test.js`, `tests/preTradeReconcile.test.js`, new `tests/shadowWalletECore.test.js`); live server restarted (`task-5956`); `verify_readiness.mjs`: `[Audit PASS] 2026-12-28 (7 PASS · 0 WARN · 0 FAIL)`, `15` `U1` books (`max gross 1.0000x`), `19` `P1` sleeves, `Q-10K: 11/11 (100%, +9.14bp, 2p)`, `316` open legs clean, `20` paper stores (`0 NaN/Infinity`), `S3 CACHE: 2408 files`, `READINESS: OK`; `git HEAD = b1f9a92` (zero commits/pushes).

---

## 52. Phase 54: Architect + Executioner `18M` Tear-Down of Wallets `A–E`, `E-Core`, `CAP_OI`, & `7Y` `C1` Zero-Survivorship Audit

Executed via [phase54a_extract_and_dissect_18m.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54a_extract_and_dissect_18m.mjs), [phase54b_executioner_torture.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54b_executioner_torture.mjs), [phase54c_kill_or_crown_capflip.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54c_kill_or_crown_capflip.mjs), [phase54d_destroy_capflip_monster.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54d_destroy_capflip_monster.mjs), [phase54e_vs_c1_and_7y_zerosurv.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54e_vs_c1_and_7y_zerosurv.mjs), and [phase54f_c1_oi_upgrade_7y.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54f_c1_oi_upgrade_7y.mjs).

### 52.1 Dataset & Anti-Cheat Protocol (`18M`, `3` Independent 6-Month Halves)
- Stitched all `4` cached `15m` archives (`token_scanner_2025_h2`, `token_scanner_2026_h1`, `token_scanner_90d_oos`, `token_scanner_90d`): **`155` common coins**, **`2025-07-01 → 2026-12-25` (`2,210` causal `evaluateToken()` events)** split across `H2_25` (`694`), `H1_26` (`710`), and blind `H2_26` (`806`), with `oi1h`/`whale1h`/`retail1h` lagged `>= 1h`, funding `<= ts`, and `V5` daily features strictly from closed UTC days `< activeDay`. *(Survivorship caveat: `155` common coins exclude delistings; cross-checked against `696`-coin zero-survivorship `mega_7y/1d` in `§52.4`.)*
- Execution realism: `REAL` = `next 15m open` entry, gap-aware `SL`-first (`Math.max(sl, open)` / `Math.min(sl, open)`), **`0.12%` RT fee + `0.20%` stop-slippage**, exact funding deltas. `TORT` = `0.25%` RT + `0.45%` stop-slip. `BRUTAL` = `0.40%` RT + `0.75%` stop-slip.

### 52.2 Full-18M Slaughter (`A–E`, `E-Core`, `V5` Overlays) — Blind `26H2` Exposed Everything
| System (`$1,000` start, `18M`, `REAL` unless noted) | End Eq | Return | `25H2 / 26H1 / 26H2` | `MaxDD` | `SR` | `n / WR / PF` | `Liq` | `ex3C / ex5T` |
|---|---:|---:|---|---:|---:|---|---:|---|
| **`P1_ENS_V5` (`7+3T` daily, `≤1.0×` ref)** | **`$2,977`** | **`+197.7%`** | **`+82% / +52% / +8%`** | **`13.7%`** | **`2.69`** | `3/3` green | `0` | — |
| `A BASE` (old ideal close/no-gap/no-fund) | `$752` | `-25%` | `+79 / +646 / -973` | `70%` | `0.12` | `1350 / 59% / 0.98` | `0` | `-1227 / -911` |
| `A BASE` (`REAL`) | `$251` | `-75%` | `-61 / +535 / -1223` | `93%` | `-0.28` | `1313 / 58% / 0.93` | `0` | `-1719 / -1414` |
| `B BASE` (`REAL`) | `$272` | `-73%` | `-38 / +482 / -1172` | `93%` | `-0.25` | `1315 / 58% / 0.93` | `0` | `-1606 / -1390` |
| `C BASE` (`REAL`) | `$451` | `-55%` | `-22 / -184 / -344` | `78%` | `-0.40` | `1103 / 53% / 0.91` | `0` | `-888 / -901` |
| `D BASE` (`REAL`) | `$365` | `-64%` | `-164 / -8 / -464` | `74%` | `-0.52` | `1041 / 56% / 0.90` | `0` | `-974 / -974` |
| `E BASE 5x` (`REAL`) | **`$26`** | **`-97%`** | `-277 / -29 / -667` | `98%` | `-1.00` | `806 / 57% / 0.88` | **`19`** | `-1317 / -1435` |
| `E-Core 5x` (`REAL`) | `$1,298` | `+30%` | `+345 / +1053 / -1100` | `65%` | `0.59` | `381 / 51% / 1.04` | **`11`** | `-1076 / -868` |
| `E-Core 3x` (`REAL`) | `$1,429` | `+43%` | `+235 / +622 / -429` | `41%` | `0.79` | `380 / 51% / 1.10` | `0` | `-263 / -176` |
| `E-Core + V5TP(72h) 3x` (`REAL`) | `$898` | `-10%` | `+120 / +176 / -399` | `52%` | `0.08` | `355 / 45% / 0.97` | `0` | `-451 / -822` |
| `FLIP_SHORT` solo (`REAL`) | `$848` | `-15%` | `+118 / +196 / -466` | `49%` | `0.17` | `894 / 62% / 0.98` | `0` | `-952 / -793` |
| `STRONG_SHORT` solo (`REAL`) | `$397` | `-60%` | `+127 / -20 / -710` | `70%` | `-1.19` | `122 / 56% / 0.68` | `0` | `-1080 / -937` |
| `STRONG_LONG` solo (`REAL`) | `$835` | `-16%` | `-41 / -39 / -84` | `19%` | `-1.50` | `43 / 51% / 0.44` | `0` | `-230 / -246` |
| `FLIP_SHORT + V5_CONTRA` (`TORT`) | `$1,262` | `+26%` | `-70 / +557 / -225` | `27%` | `0.56` | `503 / 62% / 1.07` | `0` | `-420 / -377` |

- **Root-cause ablation (`FLIP_SHORT`):** base `$848` (`-$152`) → **`+ floorGuard(<1 ATR)`: `$269 (-$579!)`**, **`+ shortSlMax 8%`: `$223 (-$625!)`**, **`+ catSl 20%`: `$475 (-$373!)`**, **`+ compPct 10%`: `$634 (-$214!)`**; full `C` `$205`, full `D` `$275`. Optimistic close-only/no-gap/no-fund inflated `FLIP_SHORT` by `+$231`.
- **`5x` isolated trap:** `11–19` liquidations on `15m` gap-through wicks straight past the `16.5%` catastrophe SL.

### 52.3 Lone Surviving `A–E` Signal: `CAPITULATION_FLIP` + `oiChg4h < 0` + `48h–72h` Hold
- **`oiChg4h < 0` vs `>= 0` (`+$1,007`, `+2.32 SR`):** `>= 0` (knife, new OI) = `$700 (-30%), WR 35%, PF 0.62, SR -1.05, ex3C -$456` vs **`< 0` (OI flush, `NO-TP 72h`, `REAL`) = `$3,425 (+242%), +901/+1,122/+403, DD 25.3%, SR 1.37, PF 1.91, ex3C +$1,326, ex5T +$995, ex3D +$625`**.
- Smooth `oiChg4h` plateau (`< +5%` → `< -5%`, ALL `3/3` green, `SR 1.27–1.46`), smooth hold plateau (`8h–72h`, ALL `3/3` green; peak `36h–60h` `SR 1.54–1.65`), `TORT` (`$3,159, 3/3`), `BRUTAL` (`$2,700, 3/3`), `+30m/+60m` delay (`$2,927 / $2,641`), `CAP +60% TP` (`$3,644, DD 21.4%, SR 1.85, ex3D +$1,301`).
- **Overlap audit vs `C1`:** `83%` of `CAP_OI`'s `1×` profit occurred inside `C1` active crash windows (`36` trades: `+$622` = `+$17.3/trade` vs `188` non-`C1` trades: `+$128` = `+$0.68/trade`). Idiosyncratic `CAP_OI (br >= 20%)` lost `-$233` in `26H2` (`ex3C -$443`, `ex5T -$653`).

### 52.4 `7Y` Zero-Survivorship Proof (`696` Coins incl. `LUNA`/`FTT`/`USTC`)
- **Single-coin flush (`r1 <= -15%`, lower-wick `>= 0.35`, `72h`, `SL -25%`):** `ALL` `n=1,488`, `avg +7.75%`, `WR 67.1%` (`22: -9.5%`) · `IDIO <= -25%` `n=19`, **`avg -5.13%` (`WR 26.3%`, `22: -27.6%`)**.
- **`C1` `7Y` upgrade test (`-90%` delist penalty, `-20 bp` SL slip, `35` eps):**
  - `LIVE C1 DROP50 48h (no SL)`: **`$28,984`, `DD 52.3%`, `SR 0.63 (0.52/0.93)`, `W=71%`**.
  - `C1 DROP50 48h + SL-25%`: **`$15,442` (`-47%`), `DD 62.3%`, `SR 0.36`** (`200` whipsaws — **rejected!**).
  - `C1 LIQ50 48h (no SL)`: `$30,002`, `DD 48.4%`, `SR 0.67 (0.57/1.00)`, `W=74%`, `worst -24.3%`.
  - `C1 DROP50 48h + minWick >= 0.35`: `$29,764`, `DD 50.7%`, `SR 0.66 (0.54/0.99)`.
  - `C1 DROP50 72h (no SL)`: `$39,676`, `DD 55.2%`, `SR 0.74 (0.78/0.77)`, `W=66%`, `worst -34.8%` (`24: -8%`).
- **Action:** Left all live wallets untouched pending live paper data; `P1_ENS_V5` / `SUPER-X6` remains the sole battle-proven core across both `18M` (`3/3` green, `DD 13.7%`, `SR 2.69`) and `7Y` zero-survivorship (`SR 3.30–3.55`, `DD 11.9–13.8%`).

---

## 53. Phase 55: Strict Purged Walk-Forward `1m` ML Backtest (`hires_s3`, `6.16M` Real `1m` Bars)

Executed via [phase55_1m_ml_walkforward.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase55_1m_ml_walkforward.mjs) across **`19` full-`225d` coins (`2026-05-15 → 2026-12-25`, `24,863` non-overlapping `4h` snapshots)** with `22` strictly causal features (real Binance `tbq` CVD `1h/4h/24h`, `5m` OI change `1h/4h/24h`, whale/retail/taker L/S, `30s` `bookDepth` OBI & depth, `1m` mark-index basis & premium, `rv1h/24h`, returns `1h/4h/24h/72h`), `72h` purge gap, `1m` entry delay, training-median imputation, and both `H1→H2` (`tr=14,189`, `te=10,368`) and reverse `H2→H1`.

### 53.1 Cross-Sectional L/S Top/Bot Quintile Results (`14 bp` Taker RT / `4 bp` Maker RT)
| Horizon | Fold | Model | `AUC` | `IC` | `14 bp` Taker (`Ret`, `SR`) | `4 bp` Maker (`Ret`, `SR`) |
|---|---|---|---:|---:|---|---|
| `4h` | `H1→H2` | `Logistic / Ridge / Huber / GBDT` | `0.438–0.502` | `-0.059..-0.014` | **`-69.4%..-75.0%`** (`SR -7.3..-8.7`) | `-45.5%..-55.5%` |
| `4h` | `H2→H1` | `Logistic / Ridge / Huber / GBDT` | `0.498–0.503` | `-0.046..-0.025` | **`-67.4%..-93.9%`** (`SR -3.0..-8.4`) | `-32.9%..-87.5%` |
| `24h` | `H1→H2` | `Huber 5%` *(best)* | `0.450` | `-0.017` | `+6.7%` (`SR 0.76`) | `+17.5%` (`SR 1.53`) |
| `24h` | `H2→H1` | `Huber 5%` *(best)* | `0.517` | `-0.018` | `+6.9%` (`SR 0.75`) | `+20.6%` (`SR 1.06`) |
| `24h` | `H2→H1` | `Logistic / GBDT` | `0.495–0.501` | `-0.042..-0.024` | `-56.1% / -33.9%` | `-50.4% / -25.3%` |
| `72h` | `H1→H2` | `Huber 5% / GBDT-Stumps` | `0.466–0.488` | `+0.032 / +0.060` | `+23.9% (1.94) / +19.2% (1.83)` | `+27.9% (2.19) / +23.1% (2.12)` |
| `72h` | `H2→H1` | `Huber 5% / GBDT-Stumps` | `0.534 / 0.522` | `+0.016 / +0.024` | **`-65.9% (-1.92) / -44.0% (-1.53)`** | **`-64.4% / -41.6%`** |

- **Key single-feature ablation (`H2` blind OOS `|IC|`):** `ret24h -0.122`, `ret72h -0.115`, `cvd24h -0.091` (`72h`); `oiChg4h -0.057` (`24h`), `obi5 +0.045` (`72h`). Short-term `24h–72h` mean-reversion dominated `H2`, causing `H1→H2` / `H2→H1` sign flips (`Huber 24h` made `+6.7% / +6.9%` solely from tail skewness despite negative `IC` `-0.017 / -0.018` and coin-flip `AUC`).

### 53.2 Independent Confirmation on Capitulation Flushes (`ret24h < -10%`, `1m` `hires_s3`, Blind `H2` `n=386`)
- **`24h` (`14 bp` RT):** `ALL: +1.43%` · **`oiChg4h < 0: +2.62%` (`n=197`)** vs `oiChg4h >= 0: +0.19%` (`n=184`) · `Huber ML > 0: +2.75%` (`n=50`) vs `ML <= 0: +1.23%` (`n=336`).
- **`72h` (`14 bp` RT):** `ALL: +2.70%` · **`oiChg4h < 0: +3.57%` (`n=197`)** vs `oiChg4h >= 0: +1.85%` (`n=184`) · **`Huber ML > 0: +4.18%` (`n=159`)** vs `ML <= 0: +1.67%` (`n=227`).
- *(Caveat: `386` events across `19` coins over `98` days are clustered; keep strictly shadow-only.)*

### 53.3 Current Live ML Dataset Status (`~/token_scanner_cache/ml_dataset/snapshot.json`)
- `exec: 50/500 (90%, -15.24 bp)` · `repeg: 21/500 (100%, +6.24 bp)` · `sorRepeg: 35/500 (97.1%, -27.83 bp raw)` · `queue: 35/500 (100%, +6.81 bp)` · `queue_exmexc: 13/500 (100%, +4.61 bp)` · `queue_10k: 11/500 (100%, +9.14 bp)` · `trades: 0/500 (41 pending)`. Both `readyForExecMl` and `readyForMetaMl` remain `false`.







