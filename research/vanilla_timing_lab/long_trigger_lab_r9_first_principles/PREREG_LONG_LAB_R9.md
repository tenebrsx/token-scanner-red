# PREREG — Long R9 First-Principles Multi-Cycle Research

- **Cycle 1 (Changepoint Ablation):** Compete `R8_CONTAM_CUSUM`, `R9A_LAGGED_CUSUM`, `R9B_LAGGED_SR`, and `R9C_MULTISCALE_SR` at **exact matched null `ARL₀`**, calibrated on an independent null-only seed (`1001`) and tested out-of-sample (`seed 2002`) across 4 null worlds (`IID_GAUSS`, `AR1_075`, `STUDENT_T3`, `GARCH_VOL_BURST`) and 5 signal worlds (`FAST +1.0`, `MEDIUM +0.6`, `SLOW +0.3`, `1-BAR SPIKE +1.2`, `DECAYING 8-BAR +0.8`).
- **Cycle 2 (Orthogonal Pathways):** Compete `P_TRAPPED_SHORT_V3` (multiplicative OI), `P_FLUSH_RECLAIM_V1` (anti-coil forced-liquidation reclaim), and `P_DOWNSIDE_BETA_RS_V1` (`β⁻ << β⁺` vs `BTCUSDT`), plus abandoned control `P_ABANDONED_VOL_MOM`.
- **Cycle 3 (Optimal-Stopping Trigger):** Compete `T0_IMMEDIATE_15M_CLOSE`, `T1_BAYES_V2` (R8), and `T2_STOP_UTILITY_V3` (`V_enter` vs `V_wait` free boundary) on 5 synthetic path archetypes using **ITT net after cost** (missed rallies = `0%`).
- **Conservative ledger:** `656` global (`525` Long). **Zero market claims from synthetic tests.**
