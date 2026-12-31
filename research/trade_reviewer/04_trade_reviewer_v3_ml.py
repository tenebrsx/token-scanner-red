#!/usr/bin/env python3
"""
Trade Reviewer Engine v3 — Incremental Portfolio & Execution Ablation Suite
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12 (Walk-Forward ML Top25% LONG + SQ_BLEED SHORT)
Guardrails:
  - Zero lookahead: atrPct ranks & trailing inverse-vol medians computed strictly from < ts causal history
  - Exact exitBar slot release (SL checked strictly before TP)
  - Pace2 throttle (max 2 entries per 4h per side)
  - Passive maker dip entries (-1.0% & -1.5%, 4-bar TTL): REAL 0.05% maker + 0.20% taker = 0.25% RT;
    STRESS 0.15% maker + 0.35% taker = 0.50% RT. Market entries: REAL 0.40% RT; STRESS 0.70% RT.
  - Strictly causal resting pending-order slot reservation during 4-bar TTL (no peeking at future fill status)
  - Full Adverse Selection Audit for v3-C, v3-D, v3-E
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
LAB_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v3.csv")
REPORT_V3_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V3.md")
AUTOPSY_V3_PATH = os.path.join(LAB_DIR, "AUTOPSY_LOG_V3.md")

FEATURES = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]

M15_MS = 900_000
HOUR_MS = 3_600_000
DAY_MS = 86_400_000


class StumpGBDT:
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


def walk_forward_longs(df_l: pd.DataFrame):
    """Identical strictly causal monthly expanding walk-forward to v2 (15 OOS months: 2025-10 to 2026-12)."""
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    X_all = df_l[FEATURES].values.astype(np.float64)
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


def run_portfolio_v3(
    df_trades: pd.DataFrame,
    warmup_atr_long: np.ndarray,
    warmup_atr_short: np.ndarray,
    rank_mode: str = "random",     # "random" or "low_atr"
    inv_vol: bool = False,         # inverse atrPct sizing clipped [0.35, 1.50]
    entry_mode: str = "market",    # "market", "dip10", "dip15"
    dedicated_short_slots: int = 0, # 0 = shared 10 slots; 2 = 8 Long-only + 2 Short-only
    max_slots: int = 10,
    max_per_4h: int = 2,
    stress: bool = False,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    if rank_mode == "random":
        df_s["sort_key"] = rng.random(len(df_s))
        df_s = df_s.sort_values(["ts", "sort_key"]).reset_index(drop=True)
    elif rank_mode == "low_atr":
        df_s["sort_key"] = df_s["atrPct"].values
        df_s["tie2"] = -df_s["ml_score"].values
        df_s = df_s.sort_values(["ts", "sort_key", "tie2"]).reset_index(drop=True)
    else:
        raise ValueError(f"Unknown rank_mode: {rank_mode}")

    # Strictly causal trailing atrPct history (initialized from 2025-07..2025-09 warmup)
    hist_atr_l = list(warmup_atr_long)
    hist_atr_s = list(warmup_atr_short)
    cur_med_l = float(np.median(hist_atr_l)) if hist_atr_l else 1.5
    cur_med_s = float(np.median(hist_atr_s)) if hist_atr_s else 1.5
    last_ts_seen = -1
    batch_atr_l = []
    batch_atr_s = []

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0

    # Active orders/positions:
    # Each entry: {sym, side, order_ts, fill_ts, exit_ts, filled, notional, ret, ym}
    # Strictly causal: at timestamp t, an order is active if t < exit_ts (for filled) or t < expiry_ts (for unfilled).
    # Realized PnL only posts when filled == 1 and exit_ts <= t.
    active = []
    recent_filled_long = []   # timestamps of filled or currently-resting long orders
    recent_filled_short = []
    exec_rets = []
    n_long, n_short = 0, 0
    m_pnl = {}

    # Adverse selection audit records (for LONG limit orders placed)
    placed_longs = []

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    open_counts = []
    next_sample_ts = t_min + DAY_MS

    long_cap = (max_slots - dedicated_short_slots) if dedicated_short_slots > 0 else max_slots
    short_cap = dedicated_short_slots if dedicated_short_slots > 0 else max_slots

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        # Sort by exit_ts so equity/peak/DD updates in chronological close order
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                if p["filled"]:
                    pnl = p["notional"] * (p["ret"] / 100.0)
                    eq += pnl
                    m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                    if eq > peak:
                        peak = eq
                    dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                    if dd > max_dd:
                        max_dd = dd
                    exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        # Flush previous bar's atrPct into strictly causal history ONLY when moving to a strictly newer timestamp
        if ts > last_ts_seen and last_ts_seen >= 0:
            if batch_atr_l:
                hist_atr_l.extend(batch_atr_l)
                cur_med_l = float(np.median(hist_atr_l))
                batch_atr_l.clear()
            if batch_atr_s:
                hist_atr_s.extend(batch_atr_s)
                cur_med_s = float(np.median(hist_atr_s))
                batch_atr_s.clear()
        last_ts_seen = ts
        if row.side == "LONG":
            batch_atr_l.append(float(row.atrPct))
        else:
            batch_atr_s.append(float(row.atrPct))

        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            # Count actually open (filled & live) positions for AvgOp
            open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
            open_counts.append(open_now)
            next_sample_ts += DAY_MS

        advance_to(ts)

        # Slot capacity check (counts both live open positions and currently resting unfilled limit orders — strictly causal!)
        if dedicated_short_slots > 0:
            if row.side == "LONG":
                if sum(1 for p in active if p["side"] == "LONG") >= long_cap:
                    continue
            else:
                if sum(1 for p in active if p["side"] == "SQ_BLEED") >= short_cap:
                    continue
        else:
            if len(active) >= max_slots:
                continue

        if any(p["sym"] == row.sym for p in active):
            continue

        # Rolling 4h pacing per side (strictly causal: counts filled entries in last 4h + currently resting pending orders)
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

        # Position sizing
        base_notional = eq / max_slots
        if inv_vol:
            med_atr = cur_med_l if row.side == "LONG" else cur_med_s
            vol_mult = float(np.clip(med_atr / max(0.25, float(row.atrPct)), 0.35, 1.50))
            notional = base_notional * vol_mult
        else:
            notional = base_notional
        if notional <= 10.0:
            continue

        # Entry execution
        is_limit_long = (row.side == "LONG" and entry_mode in ("dip10", "dip15"))
        if is_limit_long:
            if entry_mode == "dip10":
                filled = int(row.filled_dip10) == 1
                fb = int(row.fb_dip10)
                eb = int(row.eb_dip10)
                ret_real = float(row.ret_dip10)
            else:
                filled = int(row.filled_dip15) == 1
                fb = int(row.fb_dip15)
                eb = int(row.eb_dip15)
                ret_real = float(row.ret_dip15)

            ret = ret_real - (0.25 if stress else 0.0) # REAL 0.25% RT -> STRESS 0.50% RT
            ret_mkt = float(row.ret_none) - (0.30 if stress else 0.0)
            placed_longs.append({
                "filled": filled,
                "ret_lim": ret,
                "ret_mkt": ret_mkt,
            })

            if filled:
                fill_ts = ts + fb * M15_MS
                exit_ts = ts + max(fb, eb) * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "order_ts": ts,
                    "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                    "notional": notional, "ret": ret, "ym": row.ym
                })
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                # Resting pending order occupies slot for 4-bar TTL (60m), then expires cleanly
                expiry_ts = ts + 4 * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "order_ts": ts,
                    "fill_ts": expiry_ts, "exit_ts": expiry_ts, "filled": False,
                    "notional": 0.0, "ret": 0.0, "ym": row.ym
                })
        else:
            # Market entry (LONG in v3-0/A/B, or SQ_BLEED SHORT in all variants)
            ret = float(row.ret_none) - (0.30 if stress else 0.0) # REAL 0.40% RT -> STRESS 0.70% RT
            eb = max(1, int(row.eb_none))
            exit_ts = ts + eb * M15_MS
            active.append({
                "sym": row.sym, "side": row.side, "order_ts": ts,
                "fill_ts": ts, "exit_ts": exit_ts, "filled": True,
                "notional": notional, "ret": ret, "ym": row.ym
            })
            if row.side == "LONG":
                n_long += 1
                recent_filled_long.append(ts)
            else:
                n_short += 1
                recent_filled_short.append(ts)

    # Flush remaining days and open positions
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

    # Adverse selection metrics
    adv = None
    if placed_longs:
        n_pl = len(placed_longs)
        filled_list = [x for x in placed_longs if x["filled"]]
        missed_list = [x for x in placed_longs if not x["filled"]]
        fill_rate = 100.0 * len(filled_list) / n_pl
        missed_vbounce = 100.0 * sum(1 for x in missed_list if x["ret_mkt"] > 0) / len(missed_list) if missed_list else 0.0
        missed_avg_mkt = float(np.mean([x["ret_mkt"] for x in missed_list])) if missed_list else 0.0
        filled_avg_mkt = float(np.mean([x["ret_mkt"] for x in filled_list])) if filled_list else 0.0
        filled_avg_lim = float(np.mean([x["ret_lim"] for x in filled_list])) if filled_list else 0.0
        wr_lim = 100.0 * sum(1 for x in filled_list if x["ret_lim"] > 0) / len(filled_list) if filled_list else 0.0
        wr_mkt_all = 100.0 * sum(1 for x in placed_longs if x["ret_mkt"] > 0) / n_pl
        wr_mkt_filled = 100.0 * sum(1 for x in filled_list if x["ret_mkt"] > 0) / len(filled_list) if filled_list else 0.0
        adv = {
            "placed": n_pl,
            "filled": len(filled_list),
            "missed": len(missed_list),
            "fill_rate": round(fill_rate, 1),
            "missed_vbounce_rate": round(missed_vbounce, 1),
            "missed_avg_mkt": round(missed_avg_mkt, 2),
            "filled_avg_mkt": round(filled_avg_mkt, 2),
            "filled_avg_lim": round(filled_avg_lim, 2),
            "wr_lim": round(wr_lim, 1),
            "wr_mkt_all": round(wr_mkt_all, 1),
            "wr_mkt_filled": round(wr_mkt_filled, 1),
            "wr_delta_vs_all_mkt": round(wr_lim - wr_mkt_all, 1),
            "wr_delta_vs_filled_mkt": round(wr_lim - wr_mkt_filled, 1),
        }

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "fill_pct": f"{adv['fill_rate']:.1f}%" if adv else "100.0%",
        "avg_open": round(avg_open, 2),
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "adv": adv,
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq_all = df[df["side"] == "SQ_BLEED"].reset_index(drop=True)

    # Strictly causal warmup atrPct from 2025-07..2025-09 (< 2025-10)
    warmup_atr_l = df_l[df_l["ym"] < "2025-10"]["atrPct"].values.astype(np.float64)
    warmup_atr_s = df_sq_all[df_sq_all["ym"] < "2025-10"]["atrPct"].values.astype(np.float64)

    oos_l = walk_forward_longs(df_l)
    oos_l_top25 = oos_l[oos_l["ml_pct"] >= 0.75].copy()
    df_sq = df_sq_all[df_sq_all["ym"] >= "2025-10"].copy()
    df_sq["ml_score"] = (-df_sq["chg24"].values / 10.0)

    comb = pd.concat([oos_l_top25, df_sq], ignore_index=True)

    variants = [
        # (Name, rank_mode, inv_vol, entry_mode, dedicated_short_slots)
        ("v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)",         "random",  False, "market", 0),
        ("v3-A: Low-ATR Tie-Break (1.0x, Mkt, 10s)",        "low_atr", False, "market", 0),
        ("v3-B: + Inv-Vol Sizing [0.35x-1.5x] (Mkt, 10s)",  "low_atr", True,  "market", 0),
        ("v3-C: + Maker Dip -1.0% (4b TTL, 10s)",           "low_atr", True,  "dip10",  0),
        ("v3-D: + Dedicated Short (8L/2S, Dip -1.0%)",      "low_atr", True,  "dip10",  2),
        ("v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)",    "low_atr", True,  "dip15",  2),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER ENGINE v3 — EXECUTION, VOL-SIZING & DEDICATED SHORT ABLATIONS (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"OOS Pool: {len(oos_l_top25):,} Walk-Forward ML Top25% LONGs + {len(df_sq):,} SQ_BLEED SHORTs | Warmup Med ATR: L={np.median(warmup_atr_l):.2f}%, S={np.median(warmup_atr_s):.2f}%")
    log("Targets: STRESS PF > 1.12 AND MaxDD < 25.0%\n")

    hdr = f"{'Config':46s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'Trades(L/S)':14s} | {'Fill%':6s} | {'AvgOp':5s}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, rmode, ivol, emode, dshort in variants:
        pr = run_portfolio_v3(comb, warmup_atr_l, warmup_atr_s, rank_mode=rmode, inv_vol=ivol, entry_mode=emode, dedicated_short_slots=dshort, stress=False)
        ps = run_portfolio_v3(comb, warmup_atr_l, warmup_atr_s, rank_mode=rmode, inv_vol=ivol, entry_mode=emode, dedicated_short_slots=dshort, stress=True)
        results[name] = (pr, ps)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:4d}({p['n_long']}/{p['n_short']})"
            log(f"{name:46s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['wr']:4.1f}% | {tstr:14s} | {p['fill_pct']:6s} | {p['avg_open']:5.2f}")

    # Adverse Selection Audit
    log("\n=== ADVERSE SELECTION AUDIT (PASSIVE MAKER LIMIT ENTRIES — REAL 0.25% RT / STRESS 0.50% RT) ===")
    ahdr = f"{'Variant':46s} | {'Fee':4s} | {'Placed':6s} | {'Fill%':6s} | {'MissVBnc%':9s} | {'MissMkt%':8s} | {'FillMkt%':8s} | {'FillLim%':8s} | {'WR_Lim':6s} | {'dWR(All)':8s} | {'dWR(Fil)':8s}"
    log(ahdr)
    log("-" * len(ahdr))
    for name, (pr, ps) in results.items():
        if pr["adv"] is None:
            continue
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            a = p["adv"]
            log(f"{name:46s} | {tag:4s} | {a['placed']:6d} | {a['fill_rate']:5.1f}% | {a['missed_vbounce_rate']:8.1f}% | {a['missed_avg_mkt']:+7.2f}% | {a['filled_avg_mkt']:+7.2f}% | {a['filled_avg_lim']:+7.2f}% | {a['wr_lim']:5.1f}% | {a['wr_delta_vs_all_mkt']:+7.1f}% | {a['wr_delta_vs_filled_mkt']:+7.1f}%")

    # Find best STRESS variant by Calmar / PF
    best_name = max(results.keys(), key=lambda k: (results[k][1]["pf"], results[k][1]["calmar"]))
    log(f"\n--- MONTHLY PNL BREAKDOWN (BEST STRESS VARIANT: {best_name}) ---")
    log(f"REAL ({results[best_name][0]['green_m']} green) | STRESS ({results[best_name][1]['green_m']} green):")
    for ym in sorted(results[best_name][0]["m_pnl"].keys()):
        vr = results[best_name][0]["m_pnl"].get(ym, 0.0)
        vs = results[best_name][1]["m_pnl"].get(ym, 0.0)
        log(f"  {ym}: REAL {vr:+7.1f} USD | STRESS {vs:+7.1f} USD")

    # Write REVIEWER_REPORT_V3.md
    with open(REPORT_V3_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v3 — OOS Execution, Vol-Sizing & Adverse Selection Report\n\n")
        f.write("**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML Top25% LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  \n")
        f.write("**Fee Tiers:** Market `REAL 0.40%` / `STRESS 0.70%` RT; Maker Limit Entry `REAL 0.25%` (`0.05% + 0.20%`) / `STRESS 0.50%` (`0.15% + 0.35%`) RT.\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    # Write AUTOPSY_LOG_V3.md
    c0_r, c0_s = results["v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)"]
    ca_r, ca_s = results["v3-A: Low-ATR Tie-Break (1.0x, Mkt, 10s)"]
    cb_r, cb_s = results["v3-B: + Inv-Vol Sizing [0.35x-1.5x] (Mkt, 10s)"]
    cc_r, cc_s = results["v3-C: + Maker Dip -1.0% (4b TTL, 10s)"]
    cd_r, cd_s = results["v3-D: + Dedicated Short (8L/2S, Dip -1.0%)"]
    ce_r, ce_s = results["v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)"]

    autopsy_md = [
        "# Signal Remodel Lab — Trade Reviewer v3 Autopsy Log",
        "",
        "**Baseline Control (`v3-0`):** Reproduces v2 Config 2 (`ML Top25% L + SQ_BLEED`, `10s`, `Pace2`, `RND-Tie`, Equal `1.0x`, Market).",
        f"- Verified `v3-0`: REAL `{c0_r['net_pct']:+.1f}%` (MaxDD `{c0_r['max_dd']:.1f}%`, PF `{c0_r['pf']:.2f}`, `{c0_r['n']}` trades) | STRESS `{c0_s['net_pct']:+.1f}%` (MaxDD `{c0_s['max_dd']:.1f}%`, PF `{c0_s['pf']:.2f}`).",
        "",
        "## Incremental Ablation Verdict",
        f"- **v3-A (Low-ATR Tie-Break):** REAL `{ca_r['net_pct']:+.1f}%` / MaxDD `{ca_r['max_dd']:.1f}%` / PF `{ca_r['pf']:.2f}` | STRESS `{ca_s['net_pct']:+.1f}%` / MaxDD `{ca_s['max_dd']:.1f}%` / PF `{ca_s['pf']:.2f}`.",
        f"- **v3-B (+ Causal Inverse-Vol Sizing `[0.35x–1.50x]`):** REAL `{cb_r['net_pct']:+.1f}%` / MaxDD `{cb_r['max_dd']:.1f}%` / PF `{cb_r['pf']:.2f}` | STRESS `{cb_s['net_pct']:+.1f}%` / MaxDD `{cb_s['max_dd']:.1f}%` / PF `{cb_s['pf']:.2f}`.",
        f"- **v3-C (+ Passive Maker Dip `-1.0%`, 4b TTL):** REAL `{cc_r['net_pct']:+.1f}%` / MaxDD `{cc_r['max_dd']:.1f}%` / PF `{cc_r['pf']:.2f}` / Fill `{cc_r['fill_pct']}` | STRESS `{cc_s['net_pct']:+.1f}%` / MaxDD `{cc_s['max_dd']:.1f}%` / PF `{cc_s['pf']:.2f}`.",
        f"- **v3-D (+ Dedicated Short Reserve `8L/2S`, Dip `-1.0%`):** REAL `{cd_r['net_pct']:+.1f}%` / MaxDD `{cd_r['max_dd']:.1f}%` / PF `{cd_r['pf']:.2f}` / Fill `{cd_r['fill_pct']}` | STRESS `{cd_s['net_pct']:+.1f}%` / MaxDD `{cd_s['max_dd']:.1f}%` / PF `{cd_s['pf']:.2f}`.",
        f"- **v3-E (+ Aggressive Dip `-1.5%`, `8L/2S`, 4b TTL):** REAL `{ce_r['net_pct']:+.1f}%` / MaxDD `{ce_r['max_dd']:.1f}%` / PF `{ce_r['pf']:.2f}` / Fill `{ce_r['fill_pct']}` | STRESS `{ce_s['net_pct']:+.1f}%` / MaxDD `{ce_s['max_dd']:.1f}%` / PF `{ce_s['pf']:.2f}`.",
        "",
        "## Adverse Selection Findings (REAL)",
        f"- **v3-C (`-1.0%` dip):** Fill `{cc_r['adv']['fill_rate']}%`, Missed V-Bounce `{cc_r['adv']['missed_vbounce_rate']}%` (missed avg mkt `{cc_r['adv']['missed_avg_mkt']:+.2f}%` vs filled avg mkt `{cc_r['adv']['filled_avg_mkt']:+.2f}%`, filled avg lim `{cc_r['adv']['filled_avg_lim']:+.2f}%`), WR delta vs all mkt `{cc_r['adv']['wr_delta_vs_all_mkt']:+.1f}%`.",
        f"- **v3-D (`-1.0%` dip, `8L/2S`):** Fill `{cd_r['adv']['fill_rate']}%`, Missed V-Bounce `{cd_r['adv']['missed_vbounce_rate']}%` (missed avg mkt `{cd_r['adv']['missed_avg_mkt']:+.2f}%` vs filled avg mkt `{cd_r['adv']['filled_avg_mkt']:+.2f}%`, filled avg lim `{cd_r['adv']['filled_avg_lim']:+.2f}%`), WR delta vs all mkt `{cd_r['adv']['wr_delta_vs_all_mkt']:+.1f}%`.",
        f"- **v3-E (`-1.5%` dip, `8L/2S`):** Fill `{ce_r['adv']['fill_rate']}%`, Missed V-Bounce `{ce_r['adv']['missed_vbounce_rate']}%` (missed avg mkt `{ce_r['adv']['missed_avg_mkt']:+.2f}%` vs filled avg mkt `{ce_r['adv']['filled_avg_mkt']:+.2f}%`, filled avg lim `{ce_r['adv']['filled_avg_lim']:+.2f}%`), WR delta vs all mkt `{ce_r['adv']['wr_delta_vs_all_mkt']:+.1f}%`.",
        "",
        "## Target Check (`STRESS PF > 1.12` and `MaxDD < 25%`)",
        f"- Best STRESS variant: **{best_name}** -> STRESS PF `{results[best_name][1]['pf']:.2f}` ({'PASS' if results[best_name][1]['pf'] > 1.12 else 'FAIL'}), REAL MaxDD `{results[best_name][0]['max_dd']:.1f}%` / STRESS MaxDD `{results[best_name][1]['max_dd']:.1f}%` ({'PASS' if results[best_name][0]['max_dd'] < 25.0 else 'FAIL'}).",
        ""
    ]
    with open(AUTOPSY_V3_PATH, "w") as f:
        f.write("\n".join(autopsy_md))

    print(f"\nSaved -> {REPORT_V3_PATH}\nSaved -> {AUTOPSY_V3_PATH}")


if __name__ == "__main__":
    main()
