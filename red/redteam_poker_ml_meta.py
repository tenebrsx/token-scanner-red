#!/usr/bin/env python3
"""
RED-TEAM PART 7: Pruned 8-Feature "Poker-Table" ML & Bet-Sizing Meta-Overlay (M0, M1, M2)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage (`ym < m`). Never starts a live server or touches port 3040 / port 3045.

Variants tested across 15 unseen OOS months (2025-10 to 2026-12) & 20 random tie-break seeds:
  - M0: Frozen `v9-UNIFIED-C3` Control Anchor (+158.5% REAL / +122.8% STRESS, 12.65% MaxDD, +7.49 Calmar, +70.6% at 120b)
  - M1: Triple-Barrier Clean-Unwind Target on `FLUSH_L` using ONLY the pruned 8-feature Poker-Table set
        (`btcVsEma30`, `btcVsEma7`, `btc24`, `distEma7d`, `whaleLS`, `retailLong`, `oiChg1h`, `frBps`),
        strict `ridge.mu[i]` imputation, L2 Ridge + Shallow Stumps, q75 gate, 0.85x/1.40x severity sizing.
  - M2: Poker Bet-Sizing Overlay (Zero Trade Removal) — keeps all 383 `C3` entries intact and scales
        bet sizes smoothly in [0.80x, 1.20x] using the causal walk-forward 8-feature positioning score,
        strictly bounded by the 150% gross exposure cap.
"""

import os
import sys
import json
import math
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "poker_ml_meta_results.json")
OUT_MD = os.path.join(OUT_DIR, "POKER_ML_META_REPORT.md")

sys.path.insert(0, os.path.join(RED_ROOT, "research", "trade_reviewer"))
from trade_reviewer_v7 import StumpGBDT, fit_ridge, pred_ridge

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_YM = "2025-10"
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS

POKER_8 = [
    "btcVsEma30",
    "btcVsEma7",
    "btc24",
    "distEma7d",
    "whaleLS",
    "retailLong",
    "oiChg1h",
    "frBps",
]


def impute_with_train_mu(X_tr: np.ndarray, X_te: np.ndarray):
    """Strict causal `ridge.mu[i]` imputation: fit column means strictly on X_tr, impute non-finite in both."""
    mu = np.nanmean(np.where(np.isfinite(X_tr), X_tr, np.nan), axis=0)
    mu = np.where(np.isfinite(mu), mu, 0.0)
    X_tr_c = np.where(np.isfinite(X_tr), X_tr, mu[None, :])
    X_te_c = np.where(np.isfinite(X_te), X_te, mu[None, :])
    return X_tr_c, X_te_c, mu


def label_triple_barrier_all(df_all: pd.DataFrame):
    """
    Strictly causal per-trade simulation using `sim_market_stagnation` on `token_scanner_cache_red`:
      - LONG:     SL -12%, TP +25%, 24h (< +3.0%) stagnation exit, 48h max hold.
      - SQ_BLEED: SL +8%,  TP -16%, 12h (< +3.0%) stagnation exit, 24h max hold.
    Clean-unwind binary target `y_clean = 1.0` iff exit reason == "TP" (TP hits before SL and before stagnation).
    Also computes `+1` bar delay (`ret_stag1`, `eb_stag1`) for OOS rows.
    """
    t0 = time.time()
    syms = sorted(df_all["sym"].unique())
    cache = {s: (*p1.load_klines_15m_map(s), *p1.load_funding(s)) for s in syms}
    n = len(df_all)
    r_s0 = np.full(n, np.nan)
    eb_s0 = np.ones(n, dtype=np.int64)
    r_s1 = np.full(n, np.nan)
    eb_s1 = np.ones(n, dtype=np.int64)
    y_clean = np.zeros(n, dtype=np.float64)
    reason0 = np.array(["NA"] * n, dtype=object)

    for i, row in enumerate(df_all.itertuples()):
        rows, idx_map, fts, fpref = cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        is_long = (row.side == "LONG")
        sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
        s0 = p6.sim_market_stagnation(rows, fts, fpref, k + 1, is_long, sl, tp, max_h, 3.0)
        if s0 is not None:
            r_s0[i], eb_s0[i], reason0[i] = s0
            y_clean[i] = 1.0 if reason0[i] == "TP" else 0.0
        # Delay +1 bar needed for OOS rows
        if row.ym >= OOS_START_YM:
            s1 = p6.sim_market_stagnation(rows, fts, fpref, k + 2, is_long, sl, tp, max_h, 3.0)
            if s1 is not None:
                r_s1[i], eb_s1[i], _ = s1

    out = df_all.copy()
    out["ret_stag0"] = r_s0
    out["eb_stag0"] = eb_s0
    out["ret_stag1"] = r_s1
    out["eb_stag1"] = eb_s1
    out["stag_reason0"] = reason0
    out["y_clean"] = y_clean
    print(f"Labeled {n:,} trades across {len(syms)} symbols in {time.time()-t0:.1f}s "
          f"(LONG clean-unwind rate={100.0*out[out['side']=='LONG']['y_clean'].mean():.1f}%, "
          f"SQ_BLEED clean-unwind rate={100.0*out[out['side']=='SQ_BLEED']['y_clean'].mean():.1f}%)")
    return out


def walk_forward_poker_longs(df_l: pd.DataFrame):
    """
    Strictly causal walk-forward (`ym < m`) pruned 8-feature Poker-Table ensemble on LONGs
    predicting Triple-Barrier Clean-Unwind (`y_clean`: +1 if TP +25% before SL -12% & before 24h stagnation).
    Regularized L2 Ridge (alpha=300) + Shallow Stumps (35 trees, lr=0.08, n_bins=8).
    """
    months = sorted(df_l["ym"].unique())
    oos_months = [m for m in months if m >= OOS_START_YM]
    X_all = df_l[POKER_8].values.astype(np.float64)
    y_all = df_l["y_clean"].values.astype(np.float64)
    ym_all = df_l["ym"].values

    out_rows = []
    final_ridge_weights = None
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue
        X_tr_raw, y_tr = X_all[tr_mask], y_all[tr_mask]
        X_te_raw = X_all[te_mask]
        X_tr, X_te, mu = impute_with_train_mu(X_tr_raw, X_te_raw)

        rm = fit_ridge(X_tr, y_tr, alpha=300.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = StumpGBDT(n_trees=35, lr=0.08, n_bins=8).fit(X_tr, y_tr)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.45 * z_r_tr + 0.55 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.45 * z_r_te + 0.55 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)

        # Standardize ens_te against causal training std (centered at causal training median)
        z_causal = (ens_te - float(np.median(ens_tr))) / (float(np.std(ens_tr)) + 1e-8)

        te_df = df_l.iloc[np.where(te_mask)[0]].copy()
        te_df["poker_score"] = ens_te
        te_df["poker_pct"] = pct_rank
        te_df["poker_z"] = z_causal
        out_rows.append(te_df)

        if m == oos_months[-1]:
            final_ridge_weights = {feat: round(float(w), 5) for feat, w in zip(POKER_8, rm[2][1:])}

    return pd.concat(out_rows, ignore_index=True), final_ridge_weights


def walk_forward_poker_sq(df_sq: pd.DataFrame):
    """
    Strictly causal walk-forward (`ym < m`) pruned 8-feature Poker-Table Ridge+Stump scorer on SQ_BLEED
    predicting clean unwind (`y_clean`). Passthrough (`poker_z = 0.0` -> `1.00x`) if `n_tr < 60`.
    """
    oos_months = sorted([m for m in df_sq["ym"].unique() if m >= OOS_START_YM])
    X_all = df_sq[POKER_8].values.astype(np.float64)
    y_all = df_sq["y_clean"].values.astype(np.float64)
    ym_all = df_sq["ym"].values

    out_rows = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if te_mask.sum() == 0:
            continue
        te_df = df_sq.iloc[np.where(te_mask)[0]].copy()
        if tr_mask.sum() < 60:
            te_df["poker_score"] = 0.0
            te_df["poker_pct"] = 0.5
            te_df["poker_z"] = 0.0
            out_rows.append(te_df)
            continue

        X_tr_raw, y_tr = X_all[tr_mask], y_all[tr_mask]
        X_te_raw = X_all[te_mask]
        X_tr, X_te, _ = impute_with_train_mu(X_tr_raw, X_te_raw)

        rm = fit_ridge(X_tr, y_tr, alpha=500.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = StumpGBDT(n_trees=20, lr=0.06, n_bins=6).fit(X_tr, y_tr)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.50 * z_r_tr + 0.50 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.50 * z_r_te + 0.50 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)
        z_causal = (ens_te - float(np.median(ens_tr))) / (float(np.std(ens_tr)) + 1e-8)

        te_df["poker_score"] = ens_te
        te_df["poker_pct"] = pct_rank
        te_df["poker_z"] = z_causal
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True)


def run_unified_v9_meta(
    df_pool: pd.DataFrame,
    trades_59,
    fee_58: float,
    fee_59: float,
    ret_col: str,
    eb_col: str,
    grid: np.ndarray,
    fl_mild_mult: float = 0.85,
    fl_deep_mult: float = 1.40,
    sq_mult: float = 1.50,
    inv8h_mult: float = 1.50,
    gross_cap_mult: float = 1.50,
    use_poker_overlay: bool = False,
    overlay_sq: bool = True,
    overlay_mode: str = "normal",
    flat_overlay_mult: float = 1.0,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    """Exact `run_unified_v9` with optional smooth causal [0.80x, 1.20x] poker sizing overlay."""
    rng = np.random.default_rng(seed)
    df_s = df_pool[np.isfinite(df_pool[ret_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    fee_delta_58 = (fee_58 - 40.0) / 100.0
    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        if is_l:
            mult = fl_deep_mult if row.is_deep_flush == 1 else fl_mild_mult
        else:
            mult = sq_mult

        if use_poker_overlay and (is_l or overlay_sq):
            if overlay_mode == "flat":
                ov = flat_overlay_mult
            elif overlay_mode == "inverted":
                ov = 2.0 - float(getattr(row, "poker_overlay_mult", 1.0))
            else:
                ov = float(getattr(row, "poker_overlay_mult", 1.0))
            mult = mult * ov

        eb = max(1, int(getattr(row, eb_col)))
        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": row.side, "ym": row.ym,
            "mult": mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": max(-100.0, float(getattr(row, ret_col)) - fee_delta_58),
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": inv8h_mult, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_59 / 100.0)),
            "bucket": "INV8H",
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, exec_rets = [], [], [], []
    m_pnl, c_pnl = {}, {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": [], "INV8H": []}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0
    max_gross_lev = 0.0
    gross_trims = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                c_pnl[p["sym"]] = c_pnl.get(p["sym"], 0.0) + pnl
                buckets[p["bucket"]].append(p["ret"])
                if eq > peak:
                    peak = eq
                max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for ev in events:
        ts = ev["ts"]
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            gi += 1
        advance_to(ts)

        if len(active) >= 10 or any(p["sym"] == ev["sym"] for p in active):
            continue
        if ev["src"] == "H2B_F3":
            if ev["side"] == "LONG":
                recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
                if len(recent_l) >= 2:
                    continue
            else:
                recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
                if len(recent_s) >= 2:
                    continue

        notional = (eq / 10.0) * ev["mult"]
        if gross_cap_mult is not None:
            cur_gross = sum(p["notional"] for p in active)
            headroom = max(0.0, gross_cap_mult * eq - cur_gross)
            if notional > headroom + 1e-6:
                gross_trims += 1
                notional = headroom
        if notional <= 10.0:
            continue

        active.append({"sym": ev["sym"], "src": ev["src"], "bucket": ev["bucket"], "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"]})
        if eq > 0:
            lev = sum(p["notional"] for p in active) / eq
            if lev > max_gross_lev:
                max_gross_lev = lev
        if ev["src"] == "H2B_F3":
            if ev["side"] == "LONG":
                recent_l.append(ts)
            else:
                recent_s.append(ts)

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    def bstat(xs):
        a = np.array(xs, dtype=np.float64)
        if not len(a):
            return {"n": 0, "wr": 0.0, "pf": 0.0, "avg": 0.0}
        bw, bl = a[a > 0], a[a <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else 99.0
        return {"n": len(a), "wr": round(100.0 * len(bw) / len(a), 1), "pf": round(bpf, 2), "avg": round(float(a.mean()), 2)}

    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "max_gross_lev_pct": round(max_gross_lev * 100.0, 1),
        "gross_trims": gross_trims,
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 7: POKER-TABLE 8-FEATURE ML & BET-SIZING META-OVERLAY ===")

    # 1. Build exact M0 (v9-UNIFIED-C3) control pool
    df_enr = pd.read_csv(ENRICHED_CSV)
    df_m0 = df_enr[(df_enr["side"] == "LONG") | ((df_enr["side"] == "SQ_BLEED") & (df_enr["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_m0["is_deep_flush"] = ((df_m0["btc4h"] < -5.0) | (df_m0["btc24"] < -8.0)).astype(int)
    df_m0 = p6.enrich_stagnation_exits(df_m0)

    grid = p4.build_daily_grid(int(df_m0["ts"].min()), int(df_m0["ts"].max()))

    # Load #59 INV_8H_LIM_0.5ATR OOS trades
    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    yms_by_sym = {}
    for c in ss_oos:
        tc = int(c["eTs"])
        s = yms_by_sym.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_by_sym = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_by_sym.items()}
    fund_by_sym = {sym: p1.load_funding(sym) for sym in yms_by_sym}
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_59_1, _ = p4.sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=True)

    # 2. Label ALL 18 months of dataset_18m_v5.csv with exact Triple-Barrier Clean-Unwind (`y_clean`)
    df_raw = pd.read_csv(CSV_PATH)
    df_raw["qv24_usd"] = 10.0 ** df_raw["qv24Log"]
    df_raw["is_btc_flush"] = ((df_raw["btc4h"] < -3.0) | (df_raw["btc24"] < -6.0)).astype(int)
    df_raw["is_deep_flush"] = ((df_raw["btc4h"] < -5.0) | (df_raw["btc24"] < -8.0)).astype(int)
    df_labeled = label_triple_barrier_all(df_raw)

    # 3. Walk-Forward Pruned 8-Feature Poker-Table Ensemble on LONGs (`ym < m`)
    df_l_all = df_labeled[df_labeled["side"] == "LONG"].reset_index(drop=True)
    oos_l_poker, final_ridge_w = walk_forward_poker_longs(df_l_all)

    # Diagnostics on OOS FLUSH_L (qv24 >= $5M)
    oos_fl_all = oos_l_poker[(oos_l_poker["is_btc_flush"] == 1) & (oos_l_poker["qv24_usd"] >= 5_000_000.0)].copy()
    m1_fl_q75 = oos_fl_all[oos_fl_all["poker_pct"] >= 0.75].copy().reset_index(drop=True)
    m1_fl_bot = oos_fl_all[oos_fl_all["poker_pct"] < 0.75].copy()

    m0_fl_keys = set(zip(df_m0[df_m0["side"] == "LONG"]["sym"], df_m0[df_m0["side"] == "LONG"]["ts"]))
    m1_fl_keys = set(zip(m1_fl_q75["sym"], m1_fl_q75["ts"]))
    overlap_n = len(m0_fl_keys & m1_fl_keys)

    fl_diag = {
        "oos_flush_total": int(len(oos_fl_all)),
        "m0_v6_q75_n": int(len(m0_fl_keys)),
        "m1_poker8_q75_n": int(len(m1_fl_q75)),
        "overlap_with_m0_n": int(overlap_n),
        "overlap_pct_of_m1": round(100.0 * overlap_n / max(1, len(m1_fl_q75)), 1),
        "m1_q75_clean_unwind_rate_pct": round(100.0 * float(m1_fl_q75["y_clean"].mean()), 1),
        "m1_bot75_clean_unwind_rate_pct": round(100.0 * float(m1_fl_bot["y_clean"].mean()), 1),
        "m1_q75_avg_stag_ret_40b": round(float(m1_fl_q75["ret_stag0"].mean()), 2),
        "m1_bot75_avg_stag_ret_40b": round(float(m1_fl_bot["ret_stag0"].mean()), 2),
        "m0_q75_avg_stag_ret_40b": round(float(df_m0[df_m0["side"] == "LONG"]["ret_stag0"].mean()), 2),
        "final_fold_ridge_weights": final_ridge_w,
    }

    # Build M1 pool: M1 FLUSH_L (q75) + exact M0 SQ_BLEED (H2b)
    df_sq_m0 = df_m0[df_m0["side"] == "SQ_BLEED"].copy().reset_index(drop=True)
    common_cols = ["sym", "ts", "ym", "side", "qv24_usd", "is_btc_flush", "is_deep_flush", "ret_stag0", "eb_stag0", "ret_stag1", "eb_stag1"]
    df_m1 = pd.concat([m1_fl_q75[common_cols], df_sq_m0[common_cols]], ignore_index=True)

    # 4. Build M2 pool (Zero Trade Removal — exact M0 trades + causal [0.80x, 1.20x] poker sizing overlay)
    df_sq_all = df_labeled[df_labeled["side"] == "SQ_BLEED"].reset_index(drop=True)
    oos_sq_poker = walk_forward_poker_sq(df_sq_all)

    # Map causal poker_z to exact M0 rows by (sym, ts, side)
    l_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_l_poker.itertuples()}
    sq_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_sq_poker.itertuples()}

    df_m2 = df_m0.copy()
    # Smooth causal overlay bounded strictly in [0.80x, 1.20x]: 1.0 + 0.20 * tanh(z_causal_centered)
    # Center FLUSH_L z_causal causally using strictly prior months (ym < m) of M0-eligible FLUSH_L scores
    fl_m2_mask = df_m2["side"] == "LONG"
    raw_z = np.zeros(len(df_m2), dtype=np.float64)
    for i, r in enumerate(df_m2.itertuples()):
        if r.side == "LONG":
            raw_z[i] = l_z_map.get((r.sym, int(r.ts)), 0.0)
        else:
            raw_z[i] = sq_z_map.get((r.sym, int(r.ts)), 0.0)
    df_m2["poker_z_raw"] = raw_z

    # Strictly causal re-centering of FLUSH_L z-scores within prior months (`ym < m`) so overlay is leverage-neutral (~1.00x).
    # If < 15 prior causal FLUSH_L samples exist (e.g. Month 1: 2025-10), default strictly to 1.00x (zero uncentered leverage drift).
    overlay_mult = np.ones(len(df_m2), dtype=np.float64)
    for i, r in enumerate(df_m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_m2[(df_m2["side"] == "LONG") & (df_m2["ym"] < r.ym)]["poker_z_raw"].values
            if len(prev_vals) >= 15:
                zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8)
            else:
                zc = 0.0
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            # SQ_BLEED already centered on causal ym < m training distribution (0.0 -> 1.00x if <60 tr)
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_m2["poker_overlay_mult"] = overlay_mult

    mean_ov_all = float(df_m2["poker_overlay_mult"].mean())
    m2_diag = {
        "fl_overlay_min_med_mean_max": [
            round(float(df_m2[fl_m2_mask]["poker_overlay_mult"].min()), 3),
            round(float(df_m2[fl_m2_mask]["poker_overlay_mult"].median()), 3),
            round(float(df_m2[fl_m2_mask]["poker_overlay_mult"].mean()), 3),
            round(float(df_m2[fl_m2_mask]["poker_overlay_mult"].max()), 3),
        ],
        "sq_overlay_min_med_mean_max": [
            round(float(df_m2[~fl_m2_mask]["poker_overlay_mult"].min()), 3),
            round(float(df_m2[~fl_m2_mask]["poker_overlay_mult"].median()), 3),
            round(float(df_m2[~fl_m2_mask]["poker_overlay_mult"].mean()), 3),
            round(float(df_m2[~fl_m2_mask]["poker_overlay_mult"].max()), 3),
        ],
        "fl_top_half_avg_ret": round(float(df_m2[fl_m2_mask & (df_m2["poker_overlay_mult"] > 1.0)]["ret_stag0"].mean()), 2),
        "fl_bot_half_avg_ret": round(float(df_m2[fl_m2_mask & (df_m2["poker_overlay_mult"] < 1.0)]["ret_stag0"].mean()), 2),
        "sq_top_half_avg_ret": round(float(df_m2[(~fl_m2_mask) & (df_m2["poker_overlay_mult"] > 1.0)]["ret_stag0"].mean()), 2),
        "sq_bot_half_avg_ret": round(float(df_m2[(~fl_m2_mask) & (df_m2["poker_overlay_mult"] < 1.0)]["ret_stag0"].mean()), 2),
    }

    # 5. Evaluate M0 (Control), M1, M2 (Strict Leverage-Neutral), plus Anti-Illusion Placebos (M2-INV & M2-FLAT)
    variants = [
        ("M0: v9-UNIFIED-C3 Control",        df_m0, dict(use_poker_overlay=False, overlay_sq=False)),
        ("M1: Poker-8 Clean-Unwind FLUSH_L", df_m1, dict(use_poker_overlay=False, overlay_sq=False)),
        ("M2: Poker Bet-Sizing Overlay",     df_m2, dict(use_poker_overlay=True,  overlay_sq=True, overlay_mode="normal")),
        ("M2-INV: Inverted Score Placebo",   df_m2, dict(use_poker_overlay=True,  overlay_sq=True, overlay_mode="inverted")),
        ("M2-FLAT: Constant Mean Lev Check", df_m2, dict(use_poker_overlay=True,  overlay_sq=True, overlay_mode="flat", flat_overlay_mult=mean_ov_all)),
    ]

    results = []
    m0_mc_str = m0_mc_calm = m0_mc_120 = None
    m0_calm_anchor = m0_120_anchor = None

    for name, df_v, kw in variants:
        r_real = run_unified_v9_meta(df_v, tr_59_0, 40.0, 25.0, "ret_stag0", "eb_stag0", grid, seed=123, **kw)
        r_str  = run_unified_v9_meta(df_v, tr_59_0, 70.0, 50.0, "ret_stag0", "eb_stag0", grid, seed=123, **kw)
        r_120  = run_unified_v9_meta(df_v, tr_59_0, 120.0, 120.0, "ret_stag0", "eb_stag0", grid, seed=123, **kw)
        r_d120 = run_unified_v9_meta(df_v, tr_59_1, 120.0, 120.0, "ret_stag1", "eb_stag1", grid, seed=123, **kw)
        r_no1m = run_unified_v9_meta(df_v, tr_59_0, 70.0, 50.0, "ret_stag0", "eb_stag0", grid, drop_months=[r_str["top_months"][0][0]], seed=123, **kw)
        r_no3c = run_unified_v9_meta(df_v, tr_59_0, 70.0, 50.0, "ret_stag0", "eb_stag0", grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123, **kw)

        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = run_unified_v9_meta(df_v, tr_59_0, 70.0, 50.0, "ret_stag0", "eb_stag0", grid, seed=sd, **kw)
            rb = run_unified_v9_meta(df_v, tr_59_0, 120.0, 120.0, "ret_stag0", "eb_stag0", grid, seed=sd, **kw)
            mc_str.append(rs["net_pct"])
            mc_dd.append(rs["max_dd"])
            mc_calm.append(rs["calmar"])
            mc_120.append(rb["net_pct"])

        if m0_mc_str is None:
            m0_mc_str, m0_mc_calm, m0_mc_120 = mc_str, mc_calm, mc_120
            m0_calm_anchor, m0_120_anchor = r_str["calmar"], r_120["net_pct"]
            w_str = w_calm = w_120 = None
            gate_pass = False
        else:
            w_str  = sum(1 for a, b in zip(mc_str, m0_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, m0_mc_calm) if a > b)
            w_120  = sum(1 for a, b in zip(mc_120, m0_mc_120) if a > b)
            gate_pass = bool(
                r_str["calmar"] > m0_calm_anchor
                and r_120["net_pct"] > m0_120_anchor
                and r_d120["net_pct"] > 0.0
                and r_no3c["net_pct"] > 0.0
                and w_str == 20
                and w_calm == 20
                and w_120 == 20
            )

        results.append({
            "name": name, "gate_pass": gate_pass,
            "REAL": r_real, "STRESS": r_str, "BRU_120b": r_120, "D1_120b": r_d120,
            "No1M": r_no1m, "No3C": r_no3c,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_min_med_max": [round(float(np.min(mc_dd)), 2), round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_min_med_max": [round(float(np.min(mc_calm)), 2), round(float(np.median(mc_calm)), 2), round(float(np.max(mc_calm)), 2)],
                "b120_min_med_max": [round(float(np.min(mc_120)), 1), round(float(np.median(mc_120)), 1), round(float(np.max(mc_120)), 1)],
                "wins_str_seeds": w_str, "wins_calm_seeds": w_calm, "wins_120b_seeds": w_120,
            },
        })

    # Print console tables
    print("\n=== POKER-8 FEATURE & CLEAN-UNWIND DIAGNOSTICS ===")
    print(f"  OOS FLUSH_L ($5M+): total={fl_diag['oos_flush_total']} | M0 v6 q75={fl_diag['m0_v6_q75_n']} | M1 Poker-8 q75={fl_diag['m1_poker8_q75_n']} (overlap={fl_diag['overlap_with_m0_n']}, {fl_diag['overlap_pct_of_m1']}%)")
    print(f"  Clean-Unwind Rate: M1 q75={fl_diag['m1_q75_clean_unwind_rate_pct']}% vs Bot75={fl_diag['m1_bot75_clean_unwind_rate_pct']}% | Stag Avg Ret (40b): M1 q75={fl_diag['m1_q75_avg_stag_ret_40b']:+.2f}% vs Bot75={fl_diag['m1_bot75_avg_stag_ret_40b']:+.2f}% (M0 v6 q75={fl_diag['m0_q75_avg_stag_ret_40b']:+.2f}%)")
    print(f"  Final-Fold Ridge Weights (std): {fl_diag['final_fold_ridge_weights']}")
    print(f"  M2 Overlay Diagnostics: FLUSH_L mult[min/med/mean/max]={m2_diag['fl_overlay_min_med_mean_max']} (TopHalf={m2_diag['fl_top_half_avg_ret']:+.2f}% vs BotHalf={m2_diag['fl_bot_half_avg_ret']:+.2f}%) | SQ_BLEED mult[min/med/mean/max]={m2_diag['sq_overlay_min_med_mean_max']} (TopHalf={m2_diag['sq_top_half_avg_ret']:+.2f}% vs BotHalf={m2_diag['sq_bot_half_avg_ret']:+.2f}%)")

    print("\n=== POKER-TABLE ML META-OVERLAY PORTFOLIO TABLE (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':35s} | {'Gate':4s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'D1+120':7s} | {'No1M':6s} | {'No3C':6s} | {'Lev':4s}")
    print("-" * 134)
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRU_120b"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["name"].startswith("M0") else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:35s} | {gp:4s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}% | {rs['max_gross_lev_pct']:3.0f}%")

    print("\n=== 20-SEED MONTE CARLO DISTRIBUTION (seeds 100..119) ===")
    print(f"{'Variant':35s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm Med':8s} | {'120b Med':8s} | {'vs M0 (STR/Calm/120b)':21s}")
    print("-" * 124)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 | {m['wins_calm_seeds']}/20 | {m['wins_120b_seeds']}/20"
        print(f"{r['name']:35s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_min_med_max'][1]:5.2f}% [{m['dd_min_med_max'][2]:5.2f}] | {m['calm_min_med_max'][1]:+6.2f}   | {m['b120_min_med_max'][1]:+6.1f}%  | {vs:21s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"fl_diag": fl_diag, "m2_diag": m2_diag, "results": results}, f, indent=2)

    # Generate Markdown Report (only M1 and M2 are candidate upgrades; M2-INV/M2-FLAT are anti-illusion placebos)
    cand_pass = any(r["gate_pass"] for r in results if r["name"].startswith(("M1:", "M2:")))
    m2_res = next(r for r in results if r["name"].startswith("M2:"))
    m2_inv = next(r for r in results if r["name"].startswith("M2-INV:"))
    m2_beats_inv = m2_res["STRESS"]["calmar"] > m2_inv["STRESS"]["calmar"]
    verdict = "UPGRADE APPROVED" if (cand_pass and m2_beats_inv) else "REJECT ALL — KEEP FROZEN `v9-UNIFIED-C3` UNCHANGED"
    lines = [
        "# Red-Team Part 7: Pruned 8-Feature \"Poker-Table\" ML & Bet-Sizing Meta-Overlay Report",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`), isolated `token_scanner_cache_red/`.  ",
        "**Control Anchor (`M0`):** Frozen `v9-UNIFIED-C3` (`FLUSH_L` `0.85x/1.40x`, `SQ_BLEED` `1.50x`, `#59 INV8H` `1.50x`, hard `150%` gross cap, `24h/12h` `< +3.0%` stagnation exit).  ",
        "**Pruned Poker-8 Feature Set:** `btcVsEma30`, `btcVsEma7`, `btc24`, `distEma7d`, `whaleLS`, `retailLong`, `oiChg1h`, `frBps` (zero candlestick noise, strict `ridge.mu[i]` imputation).  ",
        "**Strict Acceptance Gates:** Must beat `M0` on `STRESS Calmar > +7.49`, `120 bps Net% > +70.6%`, `D1+120b > 0%`, `Drop Top-3C > 0%`, and achieve **20/20 seed dominance** on STRESS Net%, Calmar, and `120b` Net%.",
        "",
        "## 1. Portfolio Performance & Adversarial Stress Comparison (`seed=123`)",
        "",
        "| Variant | Gate | N | REAL (40b) | STRESS (70b) | MaxDD | Calmar | Sharpe | BRUTAL (120b) | D1+120b | Drop Top-1M | Drop Top-3C | Peak Lev |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRU_120b"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["name"].startswith("M0") else ("PASS" if r["gate_pass"] else "FAIL")
        lines.append(
            f"| {r['name']} | **{gp}** | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | "
            f"{n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | {rs['max_gross_lev_pct']:.0f}% |"
        )

    lines += [
        "",
        "## 2. 20-Seed Monte Carlo Tie-Break Stability (`seeds 100..119`)",
        "",
        "| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | 120b Med | Seed Wins vs M0 (STR / Calm / 120b) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 / {m['wins_calm_seeds']}/20 / {m['wins_120b_seeds']}/20"
        lines.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_min_med_max'][1]:.2f}% [{m['dd_min_med_max'][2]:.2f}%] | {m['calm_min_med_max'][1]:+.2f} | "
            f"{m['b120_min_med_max'][1]:+.1f}% | **{vs}** |"
        )

    lines += [
        "",
        "## 3. Poker-Table Feature & Signal Diagnostics",
        "",
        f"- **OOS `FLUSH_L` Pool (`qv24 >= $5M`):** `{fl_diag['oos_flush_total']}` total candidates; `M0` (`v6` 34-feat `q75`) selected `{fl_diag['m0_v6_q75_n']}` vs. `M1` (`Poker-8` clean-unwind `q75`) selected `{fl_diag['m1_poker8_q75_n']}` (overlap: `{fl_diag['overlap_with_m0_n']}` trades, `{fl_diag['overlap_pct_of_m1']}%` of `M1`).",
        f"- **Triple-Barrier Clean-Unwind Separation (`M1`):** OOS `q75` clean TP unwind rate = `{fl_diag['m1_q75_clean_unwind_rate_pct']}%` vs. bottom 75% = `{fl_diag['m1_bot75_clean_unwind_rate_pct']}%`. Average stagnation-exit return (`40b` base): `M1 q75 = {fl_diag['m1_q75_avg_stag_ret_40b']:+.2f}%` vs. `Bot75 = {fl_diag['m1_bot75_avg_stag_ret_40b']:+.2f}%` (compared to `M0 v6 q75 = {fl_diag['m0_q75_avg_stag_ret_40b']:+.2f}%`).",
        f"- **Final-Fold Standardized Ridge Weights (`POKER_8` -> `y_clean`):** `{json.dumps(fl_diag['final_fold_ridge_weights'])}`",
        f"- **`M2` Bet-Sizing Overlay (`[0.80x, 1.20x]`):**",
        f"  - `FLUSH_L` overlay `[min, med, mean, max]`: `{m2_diag['fl_overlay_min_med_mean_max']}` (Top-half `> 1.0x` avg ret = `{m2_diag['fl_top_half_avg_ret']:+.2f}%` vs. Bot-half `< 1.0x` = `{m2_diag['fl_bot_half_avg_ret']:+.2f}%`).",
        f"  - `SQ_BLEED` overlay `[min, med, mean, max]`: `{m2_diag['sq_overlay_min_med_mean_max']}` (Top-half `> 1.0x` avg ret = `{m2_diag['sq_top_half_avg_ret']:+.2f}%` vs. Bot-half `< 1.0x` = `{m2_diag['sq_bot_half_avg_ret']:+.2f}%`).",
        "",
        "## 4. Per-Bucket Breakdown (STRESS `70b`/`50b`, `seed=123`)",
        "",
        "| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) |",
        "| :--- | :---: | :---: | :---: |",
    ]
    for r in results:
        b = r["STRESS"]["buckets"]
        fl, sq, iv = b["FLUSH_L"], b["SQ_BLEED"], b["INV8H"]
        lines.append(
            f"| {r['name']} | {fl['n']} / {fl['wr']:.1f}% / {fl['pf']:.2f} / {fl['avg']:+.2f}% | "
            f"{sq['n']} / {sq['wr']:.1f}% / {sq['pf']:.2f} / {sq['avg']:+.2f}% | "
            f"{iv['n']} / {iv['wr']:.1f}% / {iv['pf']:.2f} / {iv['avg']:+.2f}% |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
