# Cumulative Research Log — Through Long R20

**Updated:** 2026-12-29 AST (`long_trigger_lab_r20_basis_and_alpha_1m`)  
**Total exact `1m` bars scanned in R20:** **`144,304,742`** (`6.63M` `hires_s3` + `93.52M` `15m` vault + `44.16M` blind `Jan–Jun 2025` zips).  
**Trial ledger:** **`699` global / `568` Long** (`692 / 561` post-R19 + `3` Cycle 1 + `4` Cycle 2).

## Major Breakthroughs (Compounding R1–R20)
1. **Tight `10–12%` Stop-Loss + `2%` Overshoot Drag Was Hiding Real Edges (`Cycle 3`):** Removing the tight SL (`1×` isolated `-100%` cap) flipped `R20_C_CLIMAX_SPIKE_SH` from `-2.123%` (`med=-14.63%`) to **`+2.667%` (`WR=64.6%`, `med=+6.04%`, `trm5=+4.06%`)**, and lifted `C6` from `+0.541%` to **`+1.666%` (`WR=56.3%`, `med=+1.03%`, `trm5=+0.97%`)** — confirmed out-of-sample on blind `Jan–Jun 2025` (`C6`: `-1.350%` tight SL -> **`+0.723%`** `iso1x_noSl`!).
2. **First Two Borrow-Free Strategies Positive in *Both* `Jul 2025–Sep 2026` AND Blind `Jan–Jun 2025` (`21` Months, `137.7M` Bars):**
   - **`C6_LIQ_FLUSH_RECLAIM_LONG` (`iso1x_noSl`, `12h`, `0` liqs / `2,174` trades):** `+1.666%` (`15m`) & `+0.723%` (`blind 6m`), `FNG < 40` = **`+3.59%` & `+1.69%`**, `INV = -2.47% / -1.41%`, `pf2pct_cap3 = $1,249.51` (`DD=3.82%`) & `$1,098.16` (`DD=5.48%`). *Crack:* blind `exTop5 = +0.034%` (`dayT=+1.17 / +1.57`), closed-trade `pf` (needs `1m` MTM!).
   - **`R20_C_CLIMAX_SPIKE_SH` (`iso1x_noSl`, `12h`, `5` liqs / `376` trades):** `+2.115%` (`15m`) & `+0.401%` (`blind 6m`, **`dir=+1.269%`, `fund=-0.990%`, `med=+2.613%`**), `INV = -3.45% / -1.08%`. *Crack:* blind `exTop1 = -0.275%` due to `-0.99%` negative funding paid + `2` squeeze liqs!
3. **`DN_CARRY` `basis < -1%` Confirmed Across `May–Nov 2026` (`index1m` Diagnostic):** `IDX_DN_CARRY_80BP` `OOS May15–Nov25`: **`20/20 = 100%` WR (`+4.851%`, `dayT=+6.46`)**; `basis < -1%`: **`15/15 = 100%` WR (`+5.921%`, `dayT=+8.46`)**. Combined w/ R19 real `spot1m` `Nov–Dec`: **`61/62 = 98.4%` WR**. Still **strictly blocked on live Binance Margin borrowability, live APR, and `-26..-46%` wick buffers**.

## Killed in R20
- `H1_PERP_BASIS_DISLOC_LONG` (`-1.381%`, `SL=57.6%`), `H2_PREMIUM_SPIKE_SHORT` (`-0.995%`), `H3_INDEX_LEAD_PERP_LAG` (`-0.545%`, `dayT=-18.64`).
- `R20_A_CASCADE_COOL_LONG` (`med=-0.42%`, `trm5=-0.01%` even NO SL; `CAP3` mechanically saved `$70.53`).
- `R20_B_POS_FUND_BLOWOFF_SH` (`-0.675%` even NO SL; `-174.6%` squeeze tails).
- `R20_D_QUIET_PULLBACK_LONG` (`med=-1.34%`, `trm5=-0.72%` even NO SL).

## Next (`R21` Queue)
1. **Funding-veto `R20_C` (`prevNorm8h >= -0.0005`):** stop shorting vertical spikes into deeply negative funding (`-0.99%` drag + short squeezes!).
2. **`C6` continuous `1m` intrabar MTM kill + `FNG < 40` + `6h/12h/24h` neighborhood stability check** (plus note `Jan–Jun 2025` is now **seen** — any promotion still requires fresh prospective evidence!).
3. **`DN_CARRY` read-only borrow/APR check** only upon explicit owner approval.
