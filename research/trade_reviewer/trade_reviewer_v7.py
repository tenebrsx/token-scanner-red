#!/usr/bin/env python3
"""
Trade Reviewer Engine v7 — Incremental Walk-Forward Ablation Study
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12 (Zero Lookahead Leakage)

Ablations vs Verified v6-B Baseline:
  v7-0  (Baseline Control): Exact v6-B (FLUSH_L 1.0x Mkt + CALM_L 0.5x +0.75% Stop + SQ_BLEED 1.5x Mkt, 10s, Pace2)
  v7-A1 (CALM_L Top10%):    Tighten CALM_L from Top25% (q75) to Top10% (q90) at 0.5x sizing
  v7-A2 (CALM_L Disabled):  Disable CALM_L completely (FLUSH_L + SQ_BLEED only)
  v7-B  (Demeaned Ranker):  Pruned 14-feature cross-sectionally demeaned Depth-2 GBDT + Ridge Long ranker
  v7-C  (SQ_BLEED Filter):  Strictly causal regularized L2 Ridge + Depth-2 GBDT short filter (cut bottom 30%)
  v7-Combo:                 Best combination of v7-A / v7-B / v7-C

Fee Tiers: REAL = 0.40% RT (40 bps), STRESS = 0.70% RT (70 bps).
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
LAB_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v5.csv")
REPORT_V7_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V7.md")
AUTOPSY_V7_PATH = os.path.join(LAB_DIR, "AUTOPSY_LOG_V7.md")

FEATURES_34 = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]

# Pruned 14 coin-specific features (zero BTC macro features, zero sparse noise flags)
FEATURES_LONG_14 = [
    "chg24", "chg4h", "chg1h", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "whaleLS", "retailLong",
    "zScore", "stretch", "rsi14", "bbWidth", "distEma7d"
]

# Pruned 12 short-squeeze-relevant features for SQ_BLEED filter
FEATURES_SHORT_12 = [
    "chg24", "chg4h", "chg1h", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "whaleLS", "retailLong",
    "rsi14", "bbWidth", "distEma7d"
]

M15_MS = 900_000
HOUR_MS = 3_600_000
DAY_MS = 86_400_000


class StumpGBDT:
    """Exact v6-B depth-1 GBDT (control)."""
    def __init__(self, n_trees=45, lr=0.08, n_bins=8):
        self.n_trees = n_trees
        self.lr = lr
        self.n_bins = n_bins
        self.base = 0.0
        self.trees = []

    def fit(self, X: np.ndarray, y: np.ndarray):
        self.base = float(y.mean())
        pred = np.full_like(y, self.base, dtype=np.float64)
        self.trees = []
        n_samples, n_feats = X.shape
        qs = np.linspace(0.12, 0.88, self.n_bins)
        thresholds = [np.unique(np.quantile(X[:, j], qs)) for j in range(n_feats)]
        for _ in range(self.n_trees):
            resid = y - pred
            best_gain = -1.0
            best_stump = None
            total_sum = resid.sum()
            for j in range(n_feats):
                col = X[:, j]
                for thr in thresholds[j]:
                    left = col <= thr
                    nl = int(left.sum())
                    nr = n_samples - nl
                    if nl < 40 or nr < 40:
                        continue
                    sl = resid[left].sum()
                    sr = total_sum - sl
                    gain = (sl * sl) / nl + (sr * sr) / nr
                    if gain > best_gain:
                        best_gain = gain
                        best_stump = (j, float(thr), float(sl / nl), float(sr / nr))
            if best_stump is None:
                break
            j, thr, vl, vr = best_stump
            self.trees.append(best_stump)
            pred += self.lr * np.where(X[:, j] <= thr, vl, vr)
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        pred = np.full(X.shape[0], self.base, dtype=np.float64)
        for j, thr, vl, vr in self.trees:
            pred += self.lr * np.where(X[:, j] <= thr, vl, vr)
        return pred


class Depth2GBDT:
    """
    Regularized Depth-2 Regression Tree GBDT with:
      - min_child_samples (>= 30)
      - L2 leaf weight regularization (reg_lambda)
      - fast quantile candidate thresholds
    """
    def __init__(self, n_trees=40, lr=0.06, n_bins=8, min_child_samples=40, reg_lambda=15.0):
        self.n_trees = n_trees
        self.lr = lr
        self.n_bins = n_bins
        self.min_child_samples = min_child_samples
        self.reg_lambda = reg_lambda
        self.base = 0.0
        self.trees = []

    def _best_split(self, X_sub: np.ndarray, r_sub: np.ndarray, thresholds):
        n = len(r_sub)
        if n < 2 * self.min_child_samples:
            return None
        total_s = float(r_sub.sum())
        parent_score = (total_s * total_s) / (n + self.reg_lambda)
        best_gain = 1e-6
        best = None
        for j in range(X_sub.shape[1]):
            col = X_sub[:, j]
            for thr in thresholds[j]:
                left = col <= thr
                nl = int(left.sum())
                nr = n - nl
                if nl < self.min_child_samples or nr < self.min_child_samples:
                    continue
                sl = float(r_sub[left].sum())
                sr = total_s - sl
                score = (sl * sl) / (nl + self.reg_lambda) + (sr * sr) / (nr + self.reg_lambda)
                gain = score - parent_score
                if gain > best_gain:
                    best_gain = gain
                    best = (j, float(thr), left)
        return best

    def fit(self, X: np.ndarray, y: np.ndarray):
        self.base = float(y.mean())
        pred = np.full_like(y, self.base, dtype=np.float64)
        self.trees = []
        n_samples, n_feats = X.shape
        if n_samples < 2 * self.min_child_samples:
            return self
        qs = np.linspace(0.12, 0.88, self.n_bins)
        thresholds = [np.unique(np.quantile(X[:, j], qs)) for j in range(n_feats)]

        for _ in range(self.n_trees):
            resid = y - pred
            root = self._best_split(X, resid, thresholds)
            if root is None:
                break
            rj, rthr, rleft = root
            rright = ~rleft

            # Left child split
            l_idx = np.where(rleft)[0]
            l_split = self._best_split(X[l_idx], resid[l_idx], thresholds)
            if l_split is not None:
                lj, lthr, ll_mask = l_split
                v_ll = float(resid[l_idx[ll_mask]].sum() / (ll_mask.sum() + self.reg_lambda))
                v_lr = float(resid[l_idx[~ll_mask]].sum() / ((~ll_mask).sum() + self.reg_lambda))
                left_node = (lj, lthr, v_ll, v_lr)
                pred[l_idx] += self.lr * np.where(ll_mask, v_ll, v_lr)
            else:
                v_l = float(resid[l_idx].sum() / (len(l_idx) + self.reg_lambda))
                left_node = v_l
                pred[l_idx] += self.lr * v_l

            # Right child split
            r_idx = np.where(rright)[0]
            r_split = self._best_split(X[r_idx], resid[r_idx], thresholds)
            if r_split is not None:
                cj, cthr, rl_mask = r_split
                v_rl = float(resid[r_idx[rl_mask]].sum() / (rl_mask.sum() + self.reg_lambda))
                v_rr = float(resid[r_idx[~rl_mask]].sum() / ((~rl_mask).sum() + self.reg_lambda))
                right_node = (cj, cthr, v_rl, v_rr)
                pred[r_idx] += self.lr * np.where(rl_mask, v_rl, v_rr)
            else:
                v_r = float(resid[r_idx].sum() / (len(r_idx) + self.reg_lambda))
                right_node = v_r
                pred[r_idx] += self.lr * v_r

            self.trees.append((rj, rthr, left_node, right_node))
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        pred = np.full(X.shape[0], self.base, dtype=np.float64)
        for rj, rthr, left_node, right_node in self.trees:
            rleft = X[:, rj] <= rthr
            if isinstance(left_node, tuple):
                lj, lthr, v_ll, v_lr = left_node
                l_val = np.where(X[:, lj] <= lthr, v_ll, v_lr)
            else:
                l_val = left_node
            if isinstance(right_node, tuple):
                cj, cthr, v_rl, v_rr = right_node
                r_val = np.where(X[:, cj] <= cthr, v_rl, v_rr)
            else:
                r_val = right_node
            pred += self.lr * np.where(rleft, l_val, r_val)
        return pred


def fit_ridge(X: np.ndarray, y: np.ndarray, alpha: float = 300.0):
    mu = X.mean(axis=0)
    sd = X.std(axis=0)
    sd[sd < 1e-8] = 1.0
    Xn = (X - mu) / sd
    Xb = np.column_stack([np.ones(len(Xn)), Xn])
    reg = np.eye(Xb.shape[1]) * alpha
    reg[0, 0] = 0.0
    w = np.linalg.solve(Xb.T @ Xb + reg, Xb.T @ y)
    return mu, sd, w


def pred_ridge(X: np.ndarray, model) -> np.ndarray:
    mu, sd, w = model
    Xn = (X - mu) / sd
    Xb = np.column_stack([np.ones(len(Xn)), Xn])
    return Xb @ w


def causal_cross_sectional_demean(df_l: pd.DataFrame, feat_cols):
    """
    Strictly causal cross-sectional feature demeaning (zero lookahead):
      - If a 15m bar `ts` has >= 3 simultaneous LONG candidates, subtract the bar's cross-sectional median.
      - Otherwise (sparse bar), subtract the causal trailing 24h window [ts - 24h, ts] median.
    Also computes target `bar_med_ret` strictly for training folds (per-bar if >= 3, else same-day median).
    """
    df_s = df_l.sort_values("ts").reset_index(drop=True)
    ts_arr = df_s["ts"].values.astype(np.int64)
    X_raw = df_s[feat_cols].values.astype(np.float64)
    X_dm = np.zeros_like(X_raw, dtype=np.float64)

    # Group indices by exact timestamp
    uniq_ts, starts, counts = np.unique(ts_arr, return_index=True, return_counts=True)
    left_ptr = 0
    for idx_u in range(len(uniq_ts)):
        t_now = uniq_ts[idx_u]
        s_i = starts[idx_u]
        c_i = counts[idx_u]
        e_i = s_i + c_i
        if c_i >= 3:
            med = np.median(X_raw[s_i:e_i], axis=0)
        else:
            cutoff = t_now - DAY_MS
            while left_ptr < s_i and ts_arr[left_ptr] < cutoff:
                left_ptr += 1
            win = X_raw[left_ptr:e_i]
            med = np.median(win, axis=0) if len(win) >= 3 else np.zeros(X_raw.shape[1])
        X_dm[s_i:e_i] = X_raw[s_i:e_i] - med

    # Restore original row order via index mapping
    order = df_l.sort_values("ts").index.values
    X_out = np.zeros_like(X_raw, dtype=np.float64)
    X_out[order] = X_dm
    return X_out


def walk_forward_longs_v6(df_l: pd.DataFrame):
    """Exact v6-B 34-feature StumpGBDT + Ridge walk-forward (control)."""
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    X_all = df_l[FEATURES_34].values.astype(np.float64)
    y_all = np.clip(df_l["ret_none"].values.astype(np.float64), -15.0, 25.0)
    ym_all = df_l["ym"].values

    out_rows = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue
        X_tr, y_tr = X_all[tr_mask], y_all[tr_mask]
        X_te = X_all[te_mask]

        rm = fit_ridge(X_tr, y_tr, alpha=300.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = StumpGBDT(n_trees=45, lr=0.08, n_bins=8).fit(X_tr, y_tr)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.45 * z_r_tr + 0.55 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.45 * z_r_te + 0.55 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)

        te_df = df_l.iloc[np.where(te_mask)[0]].copy()
        te_df["ml_score"] = ens_te
        te_df["ml_pct"] = pct_rank
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True)


def walk_forward_longs_v7b(df_l: pd.DataFrame):
    """
    v7-B: Pruned 14-feature cross-sectionally demeaned Depth-2 GBDT + Ridge
    predicting excess return over the bar's (or day's) median alt return.
    Strictly causal: ym < m for training, causal trailing demeaning for features.
    """
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    X_dm_all = causal_cross_sectional_demean(df_l, FEATURES_LONG_14)
    y_raw_all = np.clip(df_l["ret_none"].values.astype(np.float64), -15.0, 25.0)
    ym_all = df_l["ym"].values
    ts_all = df_l["ts"].values
    day_all = (ts_all // DAY_MS).astype(np.int64)

    out_rows = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue

        tr_idx = np.where(tr_mask)[0]
        X_tr = X_dm_all[tr_idx]
        X_te = X_dm_all[te_mask]

        # Build excess return target strictly inside training fold (no test leakage)
        y_tr_raw = y_raw_all[tr_idx]
        ts_tr = ts_all[tr_idx]
        day_tr = day_all[tr_idx]
        df_tmp = pd.DataFrame({"ts": ts_tr, "day": day_tr, "y": y_tr_raw})
        bar_cnt = df_tmp.groupby("ts")["y"].transform("count")
        bar_med = df_tmp.groupby("ts")["y"].transform("median")
        day_med = df_tmp.groupby("day")["y"].transform("median")
        ref_med = np.where(bar_cnt >= 3, bar_med.values, day_med.values)
        y_tr_excess = np.clip(y_tr_raw - ref_med, -15.0, 25.0)

        rm = fit_ridge(X_tr, y_tr_excess, alpha=400.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = Depth2GBDT(n_trees=40, lr=0.06, n_bins=8, min_child_samples=40, reg_lambda=15.0).fit(X_tr, y_tr_excess)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.45 * z_r_tr + 0.55 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.45 * z_r_te + 0.55 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)

        te_df = df_l.iloc[np.where(te_mask)[0]].copy()
        te_df["ml_score"] = ens_te
        te_df["ml_pct"] = pct_rank
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True)


def walk_forward_sq_bleed_v7c(df_sq_all: pd.DataFrame, oos_months):
    """
    v7-C: Strictly causal heavily regularized L2 Ridge + Depth-2 GBDT (min_child_samples >= 30)
    short-side filter on SQ_BLEED candidates to cut bottom 30% of short-squeeze traps.
    """
    X_all = df_sq_all[FEATURES_SHORT_12].values.astype(np.float64)
    y_all = np.clip(df_sq_all["ret_none"].values.astype(np.float64), -10.0, 18.0)
    ym_all = df_sq_all["ym"].values

    out_rows = []
    diag_log = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        n_tr = int(tr_mask.sum())
        n_te = int(te_mask.sum())
        if n_te == 0:
            continue

        te_df = df_sq_all.iloc[np.where(te_mask)[0]].copy()
        if n_tr < 60:
            # Too few causal samples for min_child_samples=30 split; pass through unfiltered
            te_df["sq_score"] = 0.0
            te_df["sq_pct"] = 1.0
            diag_log.append((m, n_tr, n_te, n_te, "PASSTHROUGH (<60 tr)"))
            out_rows.append(te_df)
            continue

        X_tr, y_tr = X_all[tr_mask], y_all[tr_mask]
        X_te = X_all[te_mask]

        rm = fit_ridge(X_tr, y_tr, alpha=500.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = Depth2GBDT(n_trees=25, lr=0.05, n_bins=6, min_child_samples=30, reg_lambda=25.0).fit(X_tr, y_tr)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.50 * z_r_tr + 0.50 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.50 * z_r_te + 0.50 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)
        te_df["sq_score"] = ens_te
        te_df["sq_pct"] = pct_rank
        kept = int((pct_rank >= 0.30).sum())
        diag_log.append((m, n_tr, n_te, kept, f"FILTERED ({len(gb.trees)} trees)"))
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True), diag_log


def run_portfolio_v7(
    df_trades: pd.DataFrame,
    market_flush_l: bool = True,
    mult_flush_l: float = 1.0,
    mult_calm_l: float = 0.5,
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_per_4h: int = 2,
    stress: bool = False,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0

    active = []
    recent_filled_long = []
    recent_filled_short = []
    exec_rets = []
    exec_pnls = []
    n_long, n_short = 0, 0
    m_pnl = {}

    buckets = {
        "FLUSH_L":  {"rets": [], "pnl": 0.0},
        "CALM_L":   {"rets": [], "pnl": 0.0},
        "SQ_BLEED": {"rets": [], "pnl": 0.0},
    }
    placed_stops = 0
    trig_stops = 0

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    open_counts = []
    next_sample_ts = t_min + DAY_MS

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                if p["filled"]:
                    pnl = p["notional"] * (p["ret"] / 100.0)
                    eq += pnl
                    m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                    buckets[p["bucket"]]["rets"].append(p["ret"])
                    buckets[p["bucket"]]["pnl"] += pnl
                    if eq > peak:
                        peak = eq
                    dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                    if dd > max_dd:
                        max_dd = dd
                    exec_rets.append(p["ret"])
                    exec_pnls.append(pnl)
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
            open_counts.append(open_now)
            next_sample_ts += DAY_MS

        advance_to(ts)

        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        if max_per_4h > 0:
            if row.side == "LONG":
                recent_filled_long = [t for t in recent_filled_long if ts - t < 4 * HOUR_MS]
                pending_l_4h = sum(1 for p in active if p["side"] == "LONG" and p["order_ts"] > ts - 4 * HOUR_MS and (not p["filled"] or p["fill_ts"] > ts))
                if len(recent_filled_long) + pending_l_4h >= max_per_4h:
                    continue
            else:
                recent_filled_short = [t for t in recent_filled_short if ts - t < 4 * HOUR_MS]
                if len(recent_filled_short) >= max_per_4h:
                    continue

        if row.side == "LONG":
            is_fl = int(row.is_btc_flush) == 1
            mult = mult_flush_l if is_fl else mult_calm_l
            bucket = "FLUSH_L" if is_fl else "CALM_L"
        else:
            is_fl = False
            mult = mult_short
            bucket = "SQ_BLEED"

        notional = (eq / max_slots) * mult
        if notional <= 10.0:
            continue

        use_stop_here = (row.side == "LONG") and (not (market_flush_l and is_fl))

        if use_stop_here:
            placed_stops += 1
            trig = int(row.trig_stop75) == 1
            fb = int(row.fb_stop75)
            eb = int(row.eb_stop75)
            ret = float(row.ret_stop75) - (0.30 if stress else 0.0)

            if trig:
                trig_stops += 1
                fill_ts = ts + fb * M15_MS
                exit_ts = ts + max(fb, eb) * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                    "notional": notional, "ret": ret, "ym": row.ym
                })
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                expiry_ts = ts + 4 * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": expiry_ts, "exit_ts": expiry_ts, "filled": False,
                    "notional": 0.0, "ret": 0.0, "ym": row.ym
                })
        else:
            ret = float(row.ret_none) - (0.30 if stress else 0.0)
            eb = max(1, int(row.eb_none))
            exit_ts = ts + eb * M15_MS
            active.append({
                "sym": row.sym, "side": row.side, "bucket": bucket, "order_ts": ts,
                "fill_ts": ts, "exit_ts": exit_ts, "filled": True,
                "notional": notional, "ret": ret, "ym": row.ym
            })
            if row.side == "LONG":
                n_long += 1
                recent_filled_long.append(ts)
            else:
                n_short += 1
                recent_filled_short.append(ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
        open_counts.append(open_now)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0

    pnls = np.array(exec_pnls, dtype=np.float64)
    pw = pnls[pnls > 0]
    pl = pnls[pnls <= 0]
    nw_pf = float(pw.sum() / np.abs(pl.sum())) if len(pl) and np.abs(pl.sum()) > 0 else 99.0

    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - start_eq) / start_eq) * 100.0

    days = max(1.0, (t_max - t_min) / DAY_MS)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    eq_arr = np.array(daily_eq, dtype=np.float64)
    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0
    avg_open = float(np.mean(open_counts)) if open_counts else 0.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)

    base_fee_bps = 70.0 if stress else 40.0
    attrib = {}
    for bk, d in buckets.items():
        ba = np.array(d["rets"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        avg_ret = float(ba.mean()) if len(ba) else 0.0
        be_bps = (base_fee_bps + avg_ret * 100.0) if len(ba) else 0.0
        attrib[bk] = {
            "n": len(ba),
            "wr": round(100.0 * len(bw) / len(ba), 1) if len(ba) else 0.0,
            "avg": round(avg_ret, 2),
            "pf": round(bpf, 2),
            "be_bps": round(be_bps, 0),
            "pnl": round(d["pnl"], 1),
        }

    stop_fill_pct = (100.0 * trig_stops / placed_stops) if placed_stops else 0.0

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "nw_pf": round(nw_pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "fill_pct": f"{stop_fill_pct:.1f}%" if placed_stops else "N/A",
        "avg_open": round(avg_open, 2),
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "attrib": attrib,
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq_all = df[df["side"] == "SQ_BLEED"].reset_index(drop=True)
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]  # 2025-10 to 2026-12

    df_sq_oos = df_sq_all[df_sq_all["ym"] >= "2025-10"].copy().reset_index(drop=True)
    df_sq_oos["ml_score"] = (-df_sq_oos["chg24"].values / 10.0)

    # 1. Walk-forward v6-B Longs (control)
    oos_l_v6 = walk_forward_longs_v6(df_l)
    l_v6_top25 = oos_l_v6[oos_l_v6["ml_pct"] >= 0.75].copy()
    l_v7_a1 = oos_l_v6[
        ((oos_l_v6["is_btc_flush"] == 1) & (oos_l_v6["ml_pct"] >= 0.75)) |
        ((oos_l_v6["is_btc_flush"] == 0) & (oos_l_v6["ml_pct"] >= 0.90))
    ].copy()
    l_v7_a2 = oos_l_v6[(oos_l_v6["is_btc_flush"] == 1) & (oos_l_v6["ml_pct"] >= 0.75)].copy()

    # 2. Walk-forward v7-B Demeaned Pruned 14-Feature Depth-2 Long Ranker
    oos_l_v7b = walk_forward_longs_v7b(df_l)
    l_v7b_top25 = oos_l_v7b[oos_l_v7b["ml_pct"] >= 0.75].copy()
    l_v7b_a1 = oos_l_v7b[
        ((oos_l_v7b["is_btc_flush"] == 1) & (oos_l_v7b["ml_pct"] >= 0.75)) |
        ((oos_l_v7b["is_btc_flush"] == 0) & (oos_l_v7b["ml_pct"] >= 0.90))
    ].copy()
    l_v7b_a2 = oos_l_v7b[(oos_l_v7b["is_btc_flush"] == 1) & (oos_l_v7b["ml_pct"] >= 0.75)].copy()

    # 3. Walk-forward v7-C Regularized SQ_BLEED Short Filter (cut bottom 30%)
    oos_sq_v7c_all, sq_diag = walk_forward_sq_bleed_v7c(df_sq_all, oos_months)
    df_sq_v7c = oos_sq_v7c_all[oos_sq_v7c_all["sq_pct"] >= 0.30].copy()
    df_sq_v7c["ml_score"] = df_sq_v7c["sq_score"].values

    # Raw SQ_BLEED unfiltered vs filtered quality check
    raw_sq_ret = df_sq_oos["ret_none"].values
    kept_sq_ret = df_sq_v7c["ret_none"].values
    cut_sq_ret = oos_sq_v7c_all[oos_sq_v7c_all["sq_pct"] < 0.30]["ret_none"].values

    variants = [
        ("v7-0: Baseline Control (Exact v6-B)",                pd.concat([l_v6_top25,  df_sq_oos], ignore_index=True)),
        ("v7-A1: CALM_L Top10% (q90, 0.5x)",                   pd.concat([l_v7_a1,     df_sq_oos], ignore_index=True)),
        ("v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)",        pd.concat([l_v7_a2,     df_sq_oos], ignore_index=True)),
        ("v7-B: Demeaned 14f Depth-2 Long (Top25%)",           pd.concat([l_v7b_top25, df_sq_oos], ignore_index=True)),
        ("v7-B+A1: Demeaned Long + CALM_L Top10%",             pd.concat([l_v7b_a1,    df_sq_oos], ignore_index=True)),
        ("v7-B+A2: Demeaned Long + CALM_L Disabled",           pd.concat([l_v7b_a2,    df_sq_oos], ignore_index=True)),
        ("v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)",   pd.concat([l_v6_top25,  df_sq_v7c], ignore_index=True)),
        ("v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)",    pd.concat([l_v7_a2,     df_sq_v7c], ignore_index=True)),
        ("v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C",       pd.concat([l_v7b_a2,    df_sq_v7c], ignore_index=True)),
        ("v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)",  pd.concat([l_v7_a1,     df_sq_v7c], ignore_index=True)),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER ENGINE v7 — WALK-FORWARD ABLATION STUDY (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"OOS Pools: v6 Long Top25%={len(l_v6_top25):,} | v7-B Demeaned Top25%={len(l_v7b_top25):,} | SQ_BLEED Raw={len(df_sq_oos)} -> v7-C Kept={len(df_sq_v7c)} (Cut={len(cut_sq_ret)})")
    log(f"SQ_BLEED Signal-Level Filter Check (REAL 0.40% RT): Raw Avg={raw_sq_ret.mean():+.2f}% | Kept Avg={kept_sq_ret.mean():+.2f}% | Cut Bot30% Avg={cut_sq_ret.mean() if len(cut_sq_ret) else 0.0:+.2f}%\n")

    hdr = f"{'Config':50s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'NWPF':4s} | {'WR%':5s} | {'Trades(L/S)':14s} | {'GrnM':5s}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, df_in in variants:
        pr = run_portfolio_v7(df_in, market_flush_l=True, mult_flush_l=1.0, mult_calm_l=0.5, mult_short=1.5, stress=False)
        ps = run_portfolio_v7(df_in, market_flush_l=True, mult_flush_l=1.0, mult_calm_l=0.5, mult_short=1.5, stress=True)
        results[name] = (pr, ps)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:4d}({p['n_long']}/{p['n_short']})"
            log(f"{name:50s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['nw_pf']:4.2f} | {p['wr']:4.1f}% | {tstr:14s} | {p['green_m']:5s}")

    log("\n=== PER-BUCKET PF & FRICTION CEILING (REAL 0.40% RT) ===")
    ahdr = f"{'Config':50s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(ahdr)
    log("-" * len(ahdr))
    for name, _ in variants:
        pr = results[name][0]
        for bk in ("FLUSH_L", "CALM_L", "SQ_BLEED"):
            a = pr["attrib"][bk]
            if a["n"] == 0:
                log(f"{name:50s} | {bk:8s} |    0 |   N/A |     N/A |   N/A |    N/A |      +0.0")
            else:
                log(f"{name:50s} | {bk:8s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['be_bps']:5.0f}b | {a['pnl']:+9.1f}")

    log("\n=== CAUSAL SQ_BLEED FILTER MONTHLY DIAGNOSTICS (v7-C) ===")
    log(f"{'Month':8s} | {'TrainN':6s} | {'TestN':5s} | {'KeptN':5s} | {'Mode'}")
    for m, n_tr, n_te, kept, mode in sq_diag:
        log(f"{m:8s} | {n_tr:6d} | {n_te:5d} | {kept:5d} | {mode}")

    # Write REVIEWER_REPORT_V7.md
    with open(REPORT_V7_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v7 — Walk-Forward Ablation Report\n\n")
        f.write("**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  \n")
        f.write("**Baseline (`v7-0`):** Exact `v6-B` (`FLUSH_L` 1.0x Market + `CALM_L` 0.5x `+0.75%` Buy-Stop + `SQ_BLEED` 1.5x Market, `10s`, `Pace2`).  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    # Write AUTOPSY_LOG_V7.md
    with open(AUTOPSY_V7_PATH, "w") as f:
        f.write("# Signal Remodel Lab — Trade Reviewer v7 Autopsy Log\n\n")
        f.write("## Ablation Summary (REAL vs STRESS)\n")
        for name, _ in variants:
            pr, ps = results[name]
            f.write(
                f"- **{name}:** REAL `{pr['net_pct']:+.1f}%` (CAGR `{pr['cagr']:+.1f}%`, Sharpe `{pr['sharpe']:+.2f}`, "
                f"MaxDD `{pr['max_dd']:.1f}%`, Calmar `{pr['calmar']:+.2f}`, PF `{pr['pf']:.2f}`, NW-PF `{pr['nw_pf']:.2f}`, "
                f"WR `{pr['wr']:.1f}%`, `{pr['n']}` trades `{pr['n_long']}L/{pr['n_short']}S`, `{pr['green_m']}` green) | "
                f"STRESS `{ps['net_pct']:+.1f}%` (CAGR `{ps['cagr']:+.1f}%`, Sharpe `{ps['sharpe']:+.2f}`, "
                f"MaxDD `{ps['max_dd']:.1f}%`, Calmar `{ps['calmar']:+.2f}`, PF `{ps['pf']:.2f}`, NW-PF `{ps['nw_pf']:.2f}`).\n"
            )
        f.write("\n## Per-Bucket Attribution & SQ_BLEED Filter Diagnostics\n\n```\n")
        start_idx = next(i for i, ln in enumerate(lines) if "=== PER-BUCKET PF" in ln)
        f.write("\n".join(lines[start_idx:]))
        f.write("\n```\n")

    print(f"\nSaved -> {REPORT_V7_PATH}\nSaved -> {AUTOPSY_V7_PATH}")


if __name__ == "__main__":
    main()
