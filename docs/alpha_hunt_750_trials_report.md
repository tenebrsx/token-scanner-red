# Published-Literature Alpha Hunt & `QUAD` Portfolio Verification (`697` Perps, `2021–2026`, `M_total = 750`)

> **Standards & Reality Check:** Every strategy below came from peer-reviewed or arXiv quantitative crypto literature (not guessed), was tested on the **`697`-symbol zero-survivorship Binance USDT-M perp archive (`2021–2026`, exact dynamic `8h/4h/1h` funding, zero double-counting)**, charged realistic turnover fees (`10–50 bps` RT), checked strict intra-day `HIGH` short liquidations (`-100%` exact leg cap) and `ex-Top-5/10` coin removal, and penalized against **`M_total = 750`** cumulative trials (`DSR750`).
>
> **Important Reality Check:** No strategy wins every week or avoids drawdowns forever. Even the best 4-sleeve portfolio below had flat/slightly red single years on variants (`2022: -5%` to `+5%`) and `MaxDD 12.1%–22.4%`. Frozen live wallets (`A–E`, `M`, `S`, `S2`, `K`, `C1/C3`, `T1`) were **not** modified.

---

## 1. Executive Verdict — **ONE** Genuine 4th Uncorrelated Alpha Survived

Out of **`32+` newly tested academic strategies**, **nearly everything failed or turned out to be a mirage** — including one deceptive `t = -10.47` funding-settlement anomaly we caught and killed at `1-minute` resolution.

**One published factor survived every kill-test:** **`RM50` — Weekly Cross-Sectional Residual Momentum vs `BTC` on Top-50 Liquid Perps (`r_2..21d − β_30d · r_BTC`, dollar-neutral, `10` longs + `10` shorts; *Liu, Tsyvinski & Wu 2022, Journal of Finance*).**

- **Standalone `RM50` (`14bp` RT, zero leverage, `SL+60%+5gap` → `0` liquidations):** **`$10k → $66,717` (`+39.9%` CAGR), `DD 41.0%`, `SR 0.99` (`2021–24: +0.67`, `2025–26: +1.46`)**, `6/7` weekday shifts `SR >= 0.50` (avg `0.84`), smooth `Top-25..Top-100` plateau, survives `50bp` RT (`$38,949`, `SR 0.76`) and `ex-Top-10` coin removal (`$18,382`, `SR 0.47`).
- **True Orthogonality (`|ρ| < 0.09` against *every* existing sleeve!):**
  - `ρ(C3, RM50) = +0.0393` · `ρ(T1, RM50) = -0.0569` · `ρ(L1_BASE, RM50) = +0.0871`
- **Portfolio Upgrade (`2021-04 → 2026-11`, strictly `<= 1.0×` equity budget, `M = 750`):**
  - **`TRI` (`C3 + T1 + RM50`, *zero* post-hoc filters!):** `$46,614 → $61,788` (`31.3% → 38.0%`), `SR` **`1.33 → 1.64`**, **`DSR750` `49.6% → 77.9%`**, `P(Loss) 0.12% → 0.00%`, `2026: +7% → +44%`!
  - **`QUAD` (`C3 + T1 + L1_BASE* + RM50`):** **`$56,059` (`35.6%` CAGR), `MaxDD 15.7%`, `Calmar 2.28`, `SR 1.80`, `DSR750 = 88.0%`**, `P(Loss) = 0.00%`, bootstrap `SR P5 = 1.15`! *(With `lb=28`: `DD 13.5%, Calmar 2.59, SR 1.82, DSR750 = 89.2%`!)*

```mermaid
flowchart LR
    A["32+ Published Academic Crypto Strategies"] --> B["Killed / Mirages (31)"]
    A --> C["SURVIVOR: RM50 Residual Momentum (LTW 2022 JF)"]
    B --> B1["1m Ex-Funding Mirage (t=-10.47 -> -0.42% net)"]
    B --> B2["XS Carry / Low-MAX / Low-VOL / ResRev (-59% to -99.8%)"]
    B --> B3["Connors RSI2, BB Squeeze, BTC Lead-Lag, Thu/Fri, dFund"]
    C --> D["QUAD (|rho| < 0.09 across ALL 4 sleeves!)"]
    D --> D1["C3 Cascade + T1 Trend + RM50 ResMom + L1_BASE*"]
    D1 --> D2["SR 1.80-1.82 · DD 13.5%-15.7% · DSR750 88%-89% · P(Loss) 0.00%"]
```

---

## 2. Two Critical Anti-Cheat Catches During Testing

1. **The `t = -10.47` Post-Settlement Funding-Unwind Mirage (`hunt_phase3`):**
   - On `1h` bars, shorting coins right after extreme negative funding (`r <= -0.50%` / `-1.00%`) showed `-0.87%` to `-1.67%` drops (`t = -8.85` to `-10.47`).
   - **Our `1-minute` check exposed it immediately:** the *entire* drop happened inside the **first 60 seconds** (`mean r = -1.50%` → first-minute drop **`-1.547%`**) — an exact ex-funding adjustment! Entering *after* settlement (`t+1m`, `t+15m`, `t+1h`) turned strongly negative:
     - `12M 15m` audit (`t+15m → 2h`, `n=8,165`): **`-0.42%` (`PF 0.73, t=-7.40`)**.
     - `6Y 1h` audit (`t+1h → 4h`, `n=7,618`): **`-0.23%` (`PF 0.91, t=-2.18`, `2025: -0.95%`)**.
2. **Short-Liquidation Clipping Bug (`hunt_phase4` → fixed in `hunt_phase5/6`):**
   - `hunt_phase4` briefly set `blown = true` *before* charging the remaining `-100%` loss on short liquidations, inflating `RES_MOM_2_21 Top-100` from `$36,629 / SR 0.89` → `$46,515 / SR 1.05`.
   - Fixed in `hunt_phase5/6` to check **exact intra-day `HIGH >= 1.90 × entry`** and charge the exact remaining `-100%` leg margin loss (zero clipping).

---

## 3. Complete Graveyard of New Published Strategies (`2021–2026`, `693` Daily Syms)

| Family (Literature Source) | Representative Config | `$10k` → End | `SR` (`21–24 / 25–26`) | `MaxDD` | Verdict |
|---|---|---:|---|---:|---|
| **Short-Term Residual Reversion** (*arXiv stat-arb 2024–26*) | `RES_REV_1D / 2D / 3D` (`Top30–100`) | **`$43 – $593`** | `-0.88` to `-1.60` | `95.4%–99.8%` | **KILLED** (`6/6` red yrs) |
| **Cross-Sectional Funding Carry** | `XS_CARRY_1D / 3D / 7D` (`Top50–100`) | `$5,656 – $15,818` | `21–24: +1.0..+1.3` → **`25–26: -0.3..-1.2`** | `57%–79%` | **KILLED** (`2026: -32%..-66%`) |
| **Funding Acceleration (`ΔFund`)** | `XS_DFUND_3v14` (`ex-Top-5` / `40bp`) | `$7,571 / $5,503` | `-0.08 / -0.27` | `51%–57%` | **KILLED** (concentrated & fragile) |
| **Classic Equity Factors** (*LTW 2022; BCW; BAB*) | `SIZE`, `LOW_MAX`, `LOW_VOL`, `LOW_BETA`, `LOW_IVOL` | **`$1,391 – $4,579`** | `-0.40` to `-0.92` | `62%–88%` | **KILLED** (inverted in crypto) |
| **High-MAX / High-VOL Mirror** *(convexity)* | `HIGH_MAX_30D`, `HIGH_VOL_21D`, `HIGH_IVOL_30D` | `$12,855 – $27,340` | `0.30 – 0.71` *(21–24: `-0.15..0.34`)* | `33%–55%` | **WEAK** (`top5 = 71%–140%` of return) |
| **Raw Momentum / LT Reversal** (*Dobrynskaya 2023*) | `MOM_2_21`, `MOM_7_28`, `LT_REV_30_90` | `$13,035 – $21,059` | `0.31 – 0.63` | `43%–53%` | **DOMINATED** by `RES_MOM` |
| **2-Sided / Short-Only TSMOM** (`Liquid-10`, exact fund) | `SMA50 / SMA100 / Short-only` | `$8,920 – $17,573` | `-0.00 – 0.58` | `29%–45%` | **DOMINATED** by `T1` (`0.68–0.86`) |
| **Connors `RSI(2) < 10`** (`Liquid-10`, `>SMA200/50`) | `x > SMA5`, `Vol25%` | `$10,276 – $11,025` | `0.15 – 0.57` | `4.6%–5.0%` | **TOO SMALL** (`+0.5%..+1.7%/yr`) |
| **Bollinger Squeeze Breakout** (`Liquid-10`, `20d`) | `L+S / L-only` | `$13,412 – $14,501` | `0.40 – 0.68` | `16%–18%` | **DOMINATED** by `T1` |
| **`BTC` Lead-Lag Catch-Up** (`Liquid-9`, `15bp` RT) | `BTC+4% Alt<=1.5% h=24h` | — | `21–23: +2.22%` → **`24–26: -0.76%`** | — | **DECAYED** |
| **UTC Hour-of-Day Seasonality** (`BTC` & `L10`) | All `24` UTC hours | — | **`0/24`** hours `|t|>=1.5` in both halves | — | **NOISE** (`UTC 21–22` `<6bp` < taker fee) |
| **Day-of-Week / Turn-of-Month** (`Liquid-10`) | `Thu LONG`, `Fri SHORT`, `Tue LONG`, `TOM` | — | `24–26`: `-0.53%, -0.31%, -0.54%, -0.14%` | — | **KILLED** |
| **Post-Settlement Funding Unwind** (`1m/15m/1h`) | `r <= -0.10% .. -1.00%` | — | `t+15m: PF 0.73`, `t+1h: PF 0.91` | — | **MIRAGE** (1st-min ex-funding) |

*(Note: Short-horizon `RES_MOM_3D/7D` lost money in `2021–2024` (`SR -0.97 / -0.26`) and relied on `2025` squeezes (`+259% / +273%`), so both were rejected.)*

---

## 4. Deep Verification of the Winner: `RM50` (`RES_MOM_2_21` Top-50 Liquid Perps)

- **Exact Rule (Zero Magic Numbers):** Every 7 days, filter Binance USDT-M perps with `coinAge >= 14d`, trailing 24h `qv >= $15M`, `<6` flat bars, `BTCUSDT` excluded. Take the **Top-50 by trailing 7d quote volume**. Rank by **`30d` OLS beta-adjusted residual momentum over `[t-21d .. t-2d]`** (`skip 2d` to avoid reversal noise, `β` vs `BTC` strictly `<= t`). Go **Long Top-`20%` (`10` coins, `5%` each)** and **Short Bottom-`20%` (`10` coins, `5%` each)**. Recommended safety guard: **short-leg `SL+60%` (`+5%` gap fill) → `0` liquidations**!

| Robustness Test (`hunt_phase6`, Exact `-100%` Liq) | `$10k` → End | CAGR | `DD` | **`SR`** (`21–24 / 25–26`) | `DSR750` | Liqs / SLs |
|---|---:|---:|---:|---|---:|---:|
| `Top-25` (`14bp` RT) | `$65,413` | `39.4%` | `48.7%` | `0.85` (`+1.03 / +0.77`) | `11.7%` | `16 / 0` |
| `Top-35` (`14bp` RT) | `$123,554` | `56.0%` | `38.0%` | **`1.09`** (`+1.04 / +1.23`) | `27.1%` | `23 / 0` |
| **`Top-50` (`14bp` RT, base)** | `$70,749` | `41.3%` | `44.3%` | **`1.01`** (`+0.66 / +1.49`) | `20.7%` | `34 / 0` |
| `Top-75` (`20bp` RT) | `$49,608` | `32.7%` | `37.9%` | `0.99` (`+0.28 / +1.96`) | `20.1%` | `61 / 0` |
| `Top-100` (`20bp` RT) | `$29,598` | `21.1%` | `41.0%` | `0.78` (`+0.11 / +1.64`) | `8.6%` | `88 / 0` |
| `Top-50 lb=28 sk=2` (`14bp`) | `$67,393` | `40.1%` | `52.0%` | `1.03` (`+0.55 / +1.66`) | `22.9%` | `29 / 0` |
| `Top-50 ex-TOP-5 coins` | `$22,586` | `15.5%` | `53.7%` | `0.55` (`+0.36 / +0.82`) | `3.0%` | `32 / 0` |
| `Top-50 ex-TOP-10 coins` | `$18,382` | `11.4%` | `54.9%` | `0.47` (`+0.28 / +0.71`) | `1.8%` | `34 / 0` |
| `Top-50 STRESS 30bp RT` | `$54,272` | `34.8%` | `47.8%` | `0.90` (`+0.53 / +1.40`) | `14.0%` | `34 / 0` |
| `Top-50 STRESS 50bp RT` | `$38,949` | `27.2%` | `51.8%` | `0.76` (`+0.36 / +1.30`) | `8.0%` | `34 / 0` |
| **`Top-50 SHORT SL+60% (+5gap)`** | **`$66,717`** | `39.9%` | **`41.0%`** | **`0.99`** (`+0.67 / +1.46`) | `19.7%` | **`0 / 82`** |
| `Top-50 VOL-TARGET 25% (<=1×)` | `$37,865` | `26.5%` | **`33.2%`** | `0.96` (`+0.60 / +1.67`) | `16.8%` | `34 / 0` |
| `Top-50 LONG_ONLY` / `SHORT_ONLY` | `$15k / $1.9k` | — | `91% / 94%` | `0.60 / 0.22` | — | — |

- **`7/7` Weekday Rebalance Shifts (`offset +0..+6d`):** Avg **`SR = 0.84`** (`min 0.40, max 1.11`, **`6/7 >= 0.50`**, `7/7` profitable `$15.9k–$87.1k`). Notice `+0d` wasn't even the highest (`+6d: SR 1.11`).
- **`20/20` `(lookback × skip)` Plateau (`Top-100`, `hunt_phase5`):** Every single cell `{14,21,28,35,42} × {0,1,2,3}` was profitable (`$13.7k–$35.8k`).
- **Execution Note (Anti-Luck):** Stagger **`7` daily tranches** (`1/7` capital each, rebalanced every 7d) to eliminate weekday-timing luck and minimize slippage.

---

## 5. Final Portfolio Showdown (`2021-04 → 2026-11`, `697` Syms, `<= 1.0×` Eq Budget, `M = 750`)

| Portfolio | `$10k` → End | CAGR | **MaxDD** | **Calmar** | `MaxUW` | **`SR`** | **`DSR750`** | `P(Loss)` / `SR P5` | Years (`21/22/23/24/25/26`) |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `DUAL: C3 + 0.5× T1` | `$46,614` | `31.3%` | `19.0%` | `1.65` | `228d` | `1.33` | `49.6%` | `0.12% / 0.66` | `+59/+2/+30/+66/+24/+7%` |
| `TRI: C3 + T1 + L1_BASE*` | `$44,895` | `30.4%` | **`12.1%`** | `2.50` | `271d` | `1.57` | `73.7%` | `0.01% / 0.94` | `+41/+6/+22/+56/+49/+5%` |
| **`TRI: C3 + T1 + RM50`** *(zero post-hoc!)* | **`$61,788`** | **`38.0%`** | `22.4%` | `1.69` | `411d` | **`1.64`** | **`77.9%`** | **`0.00% / 0.98`** | **`+64/-2/+24/+53/+40/+44%`** |
| `TRI: C3 + T1 + RM50_VT25` | `$47,071` | `31.5%` | `19.3%` | `1.63` | `386d` | `1.63` | `77.3%` | `0.00% / 0.94` | `+54/+2/+24/+48/+35/+21%` |
| **`QUAD: C3+T1+L1_BASE*+RM50`** | **`$56,059`** | **`35.6%`** | **`15.7%`** | **`2.28`** | `367d` | **`1.80`** | **`88.0%`** | **`0.00% / 1.15`** | **`+49/+2/+20/+49/+56/+32%`** |
| `QUAD: C3+T1+L1_BASE*+RM50_VT25` | `$45,473` | `30.7%` | **`13.1%`** | `2.34` | `330d` | `1.79` | **`88.0%`** | **`0.00% / 1.13`** | `+42/+5/+20/+45/+52/+16%` |
| `QUAD: C3+T1+L1_BASE*+RM50_lb28` | `$54,758` | `35.1%` | `13.5%` | **`2.59`** | `390d` | **`1.82`** | **`89.2%`** | **`0.00% / 1.19`** | `+47/-5/+20/+55/+54/+38%` |

*(Pairwise daily correlations: `ρ(C3, RM50) = +0.039`, `ρ(T1, RM50) = -0.057`, `ρ(L1_BASE, RM50) = +0.087`. Note: `L1_BASE*` uses the post-hoc `f7d <= +0.21%` Binance default-funding filter — treat `L1_BASE*` strictly as paper-only until `20–30+` live listings settle. **`TRI (C3 + T1 + RM50)` has zero post-hoc filters!**)*

---

## 6. Reproducible Script Index & Recommended Paper-Only Build

- **H1 (18 Cross-Sectional Factors):** [hunt_phase1_cross_sectional_factors.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase1_cross_sectional_factors.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2226.log))
- **H2 (UTC Seasonality, DoW, TOM, Settlement Drift, Connors RSI2, BB Squeeze, 2-Sided TSMOM, Lead-Lag):** [hunt_phase2_microstructure_timing_and_tactical.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase2_microstructure_timing_and_tactical.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2227.log))
- **H3 (`1m`/`15m`/`1h` Settlement Mirage Kill-Test):** [hunt_phase3_post_settlement_minute_truth.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase3_post_settlement_minute_truth.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2244.log))
- **H4 (High-MAX/VOL/IVOL & ResMom Audit):** [hunt_phase4_highmax_highvol_and_resmom.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase4_highmax_highvol_and_resmom.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2245.log))
- **H5 (Bug-Free Killer Gauntlet: `20/20` Plateau, `dFund`, `Thu/Fri`):** [hunt_phase5_killer_gauntlet_resmom_dfund.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase5_killer_gauntlet_resmom_dfund.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2252.log))
- **H6 (`Top-N` Plateau, `ex-Top-5/10`, `SL+60%`, `7/7` Shifts, `QUAD`, `10k` Bootstrap, `DSR750`):** [hunt_phase6_resmom_top50_and_portfolio.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/hunt_phase6_resmom_top50_and_portfolio.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2258.log))

### Suggested Next Step (Paper-Only Forward Validation)
1. **Build `src/backtest/shadowWalletResMom.js` (`Wallet R1`, paper-only, zero live orders)** running `RM50` (`lb=21, sk=2`, `SL+60%` on shorts, `7` staggered daily tranches) alongside `C3` and `T1` — **no post-hoc filters**.
2. **Optional:** Build `src/backtest/shadowWalletNewList.js` (`Wallet L1`, paper-only) tracking `L1B + Kill4/30d`, `L1_BASE (f7d<=+0.21%)`, and `L1_CALM (f7d<=+0.21% & fStd<=6bps)` forward on `20–30+` new Binance listings.
3. Require **`>= 3–6` months of live forward paper parity** (`realized slippage`, `SL gap-fill`, `funding drag`) before risking real capital — and never size past `<= 1.0×` total equity budget.

---

## 7. Addendum — Forensic Win/Loss Autopsy & Split-Half Structural Fixes (`M_total = 770`)

### 7.1 Loss Drivers Found (`forensic_wins_losses_4sleeves.mjs`)
- **`C3` (`71` ep, `63.4%W`, AvgW `+5.78%` / AvgL `-3.69%`):** `2022-05-09 LUNA` (`-15.42%`) was essentially `100%` of `C3`'s `15.4%` max drawdown. Back-to-back cascades (`<= 7d`) won *more* (`77%W, +2.82%` vs `60%W, +2.20%`). Episodes down `< -1%` at `+24h` (`21` ep) averaged `-1.52%` (`33%W`) at `+96h`.
- **`T1` (`Liquid-10`):** **`72%` of trades (`<= 14d`, `490` trades)** lost `-784%` raw from whipsaws while **`28%` (`> 14d`, `191` trades)** generated `+1,393%`. Perp funding dragged **`-10%` to `-19%` raw/coin** (`~2%/yr`). `LTC` led whipsaws (`91` entries, `-4.8%` contrib).
- **`RM50` (`294` wks, `52.4%W`, AvgW `+4.67%` / AvgL `-3.42%`):** **Opposite** of Daniel–Moskowitz (2016) — `RM50` made *more* after `C3` flush weeks (`+0.95%/wk` vs `+0.69%/wk`). Worst weeks were **correlated short-squeeze clusters** (`2026-06-27: -18.3%, sl=4`; `2026-05-02: -12.5%, sl=4`), with `LongSum = +197.9%` vs `ShortSum = +65.5%`.
- **`L1_BASE` (`341` listings, `69%W` / `21% SL+75%`):** Launch-week **hourly funding std** was **`73%` higher** on stop-outs (`5.14 bps` vs `2.97 bps`).

### 7.2 Split-Half Test of 4 Resulting Fixes (`test_autopsy_fixes_split_half.mjs`, `2021–23` vs `2024–26`)

| Fix Tested | Result vs Baseline | Verdict |
|---|---|---|
| `C3` basket-level `24h` thesis-fail (`<=-1/-2/-3%`) | **`DD 15.4% → 24.8%`**, `SR 1.13 → 0.95–0.98`, `DSR770 28.3% → 14.4–16.2%` *(unlocked cooldown early and re-entered crash)* | **REJECT** — leave `C3` untouched |
| `T1` hysteresis (`±2/3/5%`) & confirm (`2d/3d`) | Entries cut `681 → 249–409`, **`SR` dropped `0.75 → 0.47–0.72`** | **REJECT** — keep raw `SMA50` |
| **`T1` venue: SPOT vs PERP** (`20bp` RT spot vs `10bp` perp) | **`$17,441 → $18,835` (`+11.8%`), `SR 0.75 → 0.85` (`21–23: 1.03, 24–26: 0.67`), `DSR770 8.2% → 12.1%`** | **KEEP** — execute `T1` on spot when live |
| `RM50` `LONG vs SHORT BTC` (1× & β-hedged) | `DD 41% → 54%–65%`, `SR 0.99 → 0.49–0.66`, `ρ(T1) → +0.230` | **REJECT** — alt short leg neutralizes alt-beta |
| `RM50` tighter `SL+30%` on shorts | `SR 0.99 → 0.76` (clipped winners in chop) | **REJECT** — keep `SL+60%` |
| **`RM50` `7`-tranche daily stagger (`SL+60%`)** | **`$50,078 (+32.9%), DD 38.1% (< 41.0%), SR 0.94 (21–23: 0.53, 24–26: 1.26)`, `ρ(C3)=+0.022, ρ(T1)=-0.045`** | **KEEP** — removes weekday luck |
| **`L1_CALM` (`f7d<=+0.21%` & `fStd<=6bps`)*** | `21–24: PF 2.02→2.35` · `25: PF 1.51→2.16` · **`26: PF 0.96→1.26 (+5.5%)`** (`n=214` vs `341`) | **PAPER-ONLY*** (2nd post-hoc filter!) |

- **Final Zero-Weekday-Luck, Zero-Post-Hoc Benchmark (`2021-04 → 2026-11`, `<= 1.0×` Eq Budget, `M = 770`):**
  - `DUAL (C3 + 0.5× T1 Perp)`: `$46,614 (31.3%), DD 19.0%, Calm 1.65, SR 1.33 (21–23: 1.20, 24–26: 1.53), DSR770 49.2%`
  - **`TRI (C3 + T1 + RM50_7T)`**: **`$53,464 (34.5%), DD 20.2%, Calm 1.70, SR 1.62 (21–23: 1.29, 24–26: 1.96), DSR770 76.4%`** (`2021:+55%, 2022:-1%, 2023:+26%, 2024:+51%, 2025:+40%, 2026:+31%`)
- **Additional Scripts:**
  - [forensic_wins_losses_4sleeves.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/forensic_wins_losses_4sleeves.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2279.log))
  - [test_autopsy_fixes_split_half.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/test_autopsy_fixes_split_half.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2285.log))

---

## 8. Addendum — Mathematical Limits, `1h` `RM50` Parity, Capacity & Leverage Cap (`M_total = 780`)

Executed via [math_limits_kelly_parity_and_rm50_1h_audit.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/math_limits_kelly_parity_and_rm50_1h_audit.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2298.log)).

### 8.1 Exact `1-Hour` Bar-by-Bar `RM50_7T` Parity & Execution-Lag Stress (`SL+60%+5gap`)
- `lag = +0h`: **`$49,389 (+32.6%), DD 42.5%, SR 0.93`** *(matches daily panel `$50,078 / SR 0.94`!)*
- `lag = +1h`: `$49,826 (+32.8%), DD 43.2%, SR 0.94`
- `lag = +4h`: `$44,895 (+30.4%), DD 42.9%, SR 0.89`
- `lag = +8h`: **`$41,313 (+28.5%), DD 45.8%, SR 0.86`** *(not latency-fragile)*

### 8.2 Liquidity Capacity Limits (Max Portfolio Equity at `<= 1%` of `24h` ADV per Leg)
- `T1_SPOT (1.0×, 10%/coin)`: `P10 ADV $217.9M` → **`$21.8M`** (`Med $55.8M`)
- `RM50_7T (1.0×, 5%/coin)`: `P10 ADV $42.7M` → **`$8.5M`** (`Med $16.9M`)
- `C3 LIQ20 (0.5×, 2.5%/coin)`: `P10 ADV $18.6M` → **`$7.4M`** (`Med $21.9M`) *(tighter live during panic)*
- `L1_BASE* (1.0×, 5%/coin)`: `P10 ADV $16.1M` → **`$3.2M`** (`Med $22.6M`)

### 8.3 Causal Allocation Math (`<= 1.0×` Equity Budget, `2021-04 → 2026-11`, `M = 780`)

| Allocator | `$10k` → End | CAGR (`g` log) | `vol` | `MaxDD` | `Calm` | `SR` | `DSR780` |
|---|---:|---:|---:|---:|---:|---:|---:|
| **`TRI Equal 1/3`** *(zero post-hoc)* | **`$54,627`** | **`35.0%`** (`30.0%`) | `19.5%` | `22.0%` | `1.59` | **`1.64`** | `77.5%` |
| `TRI Expanding Kelly (50% shrunk)` | `$44,134` | `30.0%` (`26.2%`) | `16.8%` | `18.7%` | `1.61` | **`1.64`** | `78.0%` |
| `TRI Causal 90d RiskParity` | `$37,975` | `26.6%` (`23.6%`) | `17.4%` | `20.6%` | `1.29` | `1.44` | `61.3%` |
| `TRI RP + Moreira-Muir 20%vol` | `$34,536` | `24.5%` (`21.9%`) | `16.7%` | `21.5%` | `1.14` | `1.39` | `56.3%` |
| **`QUAD* Equal 1/4`** *(`L1_BASE*` paper-only)* | **`$51,000`** | **`33.4%`** (`28.8%`) | `16.8%` | `14.2%` | `2.36` | `1.80` | `88.1%` |
| `QUAD* Expanding Kelly (50% shrunk)` | `$42,791` | `29.3%` (`25.7%`) | `14.8%` | **`11.3%`** | **`2.59`** | **`1.81`** | `88.5%` |
| `QUAD* Causal 90d RiskParity` | `$38,578` | `27.0%` (`23.9%`) | `14.1%` | **`11.3%`** | `2.40` | `1.76` | **`89.3%`** |

*(Theoretical in-sample full-Kelly — **never** trade unshrunk: `TRI = 11.77×` (`23% C3, 56% T1_SPOT, 21% RM50`), `QUAD* = 15.91×` (`17% C3, 50% T1_SPOT, 15% RM50, 19% L1*`). Real-world estimation error, regime shifts, and forced margin liquidations make unshrunk Kelly dangerous.)*

### 8.4 Exact Leverage / Cap Frontier (`TRI Causal RP`, `6%` APR Borrow > `1×`, `10,000`-Iter Block Bootstrap)

| Gross Cap | CAGR (`g`) | `MaxDD` (`P95`) | `P(DD>=30%)` | `P(DD>=50%)` | `SR` | `2022` | Practical Verdict |
|---|---:|---|---:|---:|---:|---:|---|
| `0.50×` | `12.9%` (`12.2%`) | `10.6%` (`14.1%`) | `0.0%` | `0.0%` | `1.44` | `-9%` | Conservative live start |
| **`1.00×`** | **`26.6%`** (`23.6%`) | **`20.6%`** (`26.7%`) | **`2.3%`** | **`0.0%`** | **`1.44`** | `-17%` | **Recommended hard cap** *(equal 1/3: `35.0%`, `SR 1.64`, `2022: -5%`)* |
| `1.50×` | `36.8%` (`31.3%`) | `32.2%` (`39.9%`) | `26.4%` | `0.6%` | `1.32` | `-27%` | Aggressive max after live parity |
| `2.00×` | `46.8%` (`38.4%`) | `42.5%` (`51.4%`) | `64.3%` | `6.3%` | `1.27` | `-36%` | High drawdown / borrow drag |
| `3.00×` | `66.0%` (`50.7%`) | `59.4%` (`69.2%`) | `97.8%` | `41.4%` | `1.21` | **`-53%`** | Likely forced liquidation live |
| `5.00×` | `97.4%` (`68.0%`) | `81.3%` (`89.6%`) | **`100.0%`** | **`95.7%`** | `1.16` | **`-76%`** | **Unrealistic** (ignores exchange margin calls!) |

*(On `QUAD* Causal RP` if `L1_BASE*` validates forward on paper: `1.00×` has `DD 11.3%`, `P(DD>=30%) = 0.0%`; `1.50×` has `DD 18.9%`, `P(DD>=30%) = 2.3%`.)*

---

## 9. Addendum — `RM50_7T` Adversarial Torture-Test & Funding-Mechanism Discovery (`M_total = 795`)

Executed via [torture_test_rm50_walkforward_and_dual.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/torture_test_rm50_walkforward_and_dual.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2309.log)) and [audit_rm50_funding_38pct.mjs](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/audit_rm50_funding_38pct.mjs) ([log](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.system_generated/tasks/task-2315.log)).

### 9.1 Blind Expanding-Window Walk-Forward (`2023–2026`, `4/4` Green Years!)
- `BLIND 2023` *(picked `N25_L28` from `2021–22`)*: **`+42.8%` (`DD 23.9%, SR 1.20`)**
- `BLIND 2024` *(picked `N25_L28` from `2021–23`)*: **`+57.4%` (`DD 24.6%, SR 1.37`)**
- `BLIND 2025` *(picked `N25_L28` from `2021–24`)*: **`+23.5%` (`DD 29.3%, SR 0.66`)**
- `BLIND 2026` *(picked `N25_L21` from `2021–25`)*: **`+1.1%` (`DD 37.7%, SR 0.35`)**
- **Stitched `4Y` Blind WF:** `$10k → $28,048` (`+30.2%/yr`, `DD 37.7%`, `SR 0.78`) *(vs fixed `N50_L21`: `$41,412, +43.9%/yr, DD 31.1%, SR 1.15`)*.

### 9.2 Adversarial Stress, Rank-Band Truth & Orthogonality
- **Fee Break-Even:** `14bp: SR 0.94` · `30bp: SR 0.82` · `60bp: SR 0.58` · **`100bp: +3.5%/yr (SR 0.27)`** · `150bp: -10.5%/yr`.
- **Adverse `SL+60%` Gap-Throughs:** `+5% (65% fill): SR 0.94` · `+15% (75%): SR 0.74` · **`+30% (90%): +10.1%/yr (SR 0.44)`**.
- **`20%` Random API-Dropped Rebalances (`50` draws):** `Eq P5 = $29,572 / Med = $36,450 / P95 = $45,293` (`SR P5 = 0.78, Med = 0.90`).
- **Where the Edge Lives (Pure Mega/Mid-Cap Rotation, *Not* Low-Caps!):**
  - `Rank 1–20 (MEGA, 10bp)`: **`$77,285 (+43.5%), DD 51.0%, SR 0.93`** (`21:+112%, 22:+1%, 23:+30%, 24:+80%, 25:+106%, 26:-25%`)
  - `Rank 21–50 (MID, 16bp)`: **`$31,060 (+22.2%), DD 50.9%, SR 0.69`** (`21:-8%, 22:-19%, 23:-5%, 24:+9%, 25:+34%, 26:+200%`)
  - **`Rank 51–100 (LOW, 24bp)`: `$6,273 (-7.9%/yr), DD 73.2%, SR -0.21`** *(rejected)*
- **Realized `BTC` Beta:** **`-0.0416`** · **`L1_BASE` Short Overlap (`age 14–74d`):** only **`12.9%` (`2,662 / 20,560`)**.
- **Rolling `12M` Sharpe (`6m` step, `8/10` positive):** `22-03:1.11 | 22-09:0.18 | 23-03:-0.50 | 23-09:0.47 | 24-03:1.99 | 24-09:-0.07 | 25-03:0.08 | 25-09:1.49 | 26-03:1.06 | 26-09:1.40`.
- **Antonacci (2014) Dual-Momentum Gate (`L>0, S<0`):** Rejected (`SR 0.94 → 0.81`).

### 9.3 Critical Mechanism Discovery — *Why* `RM50_7T` Crushed `2023`, `2025`, and `2026` (Verified Bug-Free!)
- **`RM50_7T` (`with exact funding`)**: `$50,078, DD 38.1%, SR 0.94` (`21:+40, 22:-14, 23:+16, 24:+19, 25:+67, 26:+79%`).
- **`RM50_7T` (`PRICE-ONLY, 0% funding`)**: **`$19,061, DD 39.7%, SR 0.49`** (`21:+38, 22:-15, 23:-3, 24:+14, 25:+12, 26:+32%`).
- **Exact Yearly Funding Decomposition (Sign Verified via `2022-11-10 SOLUSDT SHORT -17.17% → earned -17.17%`):**
  - `2021`: `FUND L=-6.2% / S=+8.1% (tot +1.8%)` · `2022`: `L=+5.2% / S=-6.5% (-1.3%)`
  - `2023`: `L=+15.6% / S=+2.9% (+18.5%)` · `2024`: `L=-2.2% / S=+6.8% (+4.5%)`
  - **`2025`: `L=+44.6% / S=-6.5% (+38.1%)`** · **`2026`: `L=+43.2% / S=-16.9% (+26.3%)`**
- **Verified Real `1h` Dynamic-Funding Events (`settlements = 24/day`):** `2025-10-24 COAIUSDT LONG +30.44%`, `2026-06-15 HUSDT LONG +23.80%`, `2026-01-22 RIVERUSDT LONG +20.40%`, `2026-02-26 POWERUSDT LONG +18.25%`, `2025-12-16 PIPPINUSDT LONG +17.71%`, `2026-04-14 RAVEUSDT LONG +16.87%`.
- **Structural Thesis & Risk Caveat:** Unlike `XS_CARRY` (which caught falling knives and lost `-66%` in `2026`), `RM50_7T` **only holds *up-trending* residual winners (`> BTC`)**, putting it on the *long* side of crowded retail shorts paying `-15%..-30%/day` dynamic funding — while shorting the weakest losers neutralizes alt-beta (`PRICE S = +116.3%` in `2025`, `+93.5%` in `2026`). **Honest caveat:** if exchanges cap extreme negative funding or crowding fades, expect returns to revert closer to the **price-only baseline (`SR 0.49`)** — and monitor short-leg negative-funding spikes (`FUND S = -16.9%` in `2026`) live on paper!
