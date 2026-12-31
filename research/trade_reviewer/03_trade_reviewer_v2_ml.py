#!/usr/bin/env python3
"""
Trade Reviewer Engine v2 — Strictly Causal Walk-Forward ML + Fixed Portfolio Engine
Guardrails enforced:
  1. Simultaneous signals ranked by ML score (vs random tie-breaking baseline to prove rank alpha).
  2. Paced entries (max 2 entries per 4h) tested on 10-slot and 15-slot portfolios.
  3. Exact exitBar slot release (SL checked before TP on same bar in extractor).
  4. Causal in-window chop-bleed early-exit selection (fitted strictly on ym < m, applied blind to month m).
  5. Combined Walk-Forward ML LONG (Top 25% & Top 15%) + SQ_BLEED SHORT (BTC < EMA30d), dropping shortScore >= 58.
  6. Full portfolio risk metrics: Net Return, CAGR, Sharpe, MaxDD, Calmar, PF, WR, Avg Concurrent Positions
     across 0.40% REAL & 0.70% STRESS, plus shuffled-label portfolio sanity check.
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v2.csv")
REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT.md")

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


def walk_forward_longs(df_l: pd.DataFrame, shuffle_labels: bool = False, seed: int = 42):
    """
    Strictly causal monthly expanding walk-forward (15 unseen OOS months: 2025-10 to 2026-12).
    Also selects the optimal chop-bleed early-exit rule strictly inside each training window (< m)
    on Top-25% training predictions, then applies it blind to unseen month m!
    """
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    rng = np.random.default_rng(seed)

    X_all = df_l[FEATURES].values.astype(np.float64)
    y_all = np.clip(df_l["ret_none"].values.astype(np.float64), -15.0, 25.0)
    ym_all = df_l["ym"].values

    cut_options = [
        ("NONE",   "ret_none",   "eb_none"),
        ("C16_0",  "ret_c16_0",  "eb_c16_0"),
        ("C24_0",  "ret_c24_0",  "eb_c24_0"),
        ("C24_M1", "ret_c24_m1", "eb_c24_m1"),
    ]

    out_rows = []
    chosen_cuts = {}

    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue

        X_tr, y_tr = X_all[tr_mask], y_all[tr_mask].copy()
        if shuffle_labels:
            rng.shuffle(y_tr)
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

        # Causal chop-bleed exit rule selection strictly on training window (< m)
        tr_df = df_l.iloc[np.where(tr_mask)[0]]
        top_tr_mask = ens_tr >= np.quantile(ens_tr, 0.75)
        best_cut = cut_options[0]
        best_score = -1e9
        for opt in cut_options:
            vals = tr_df[opt[1]].values[top_tr_mask]
            if len(vals) < 20:
                continue
            # Risk-adjusted expectancy: mean / std
            sc = float(vals.mean()) / (float(vals.std()) + 1e-6)
            if sc > best_score:
                best_score = sc
                best_cut = opt
        chosen_cuts[m] = best_cut[0]

        te_df = df_l.iloc[np.where(te_mask)[0]].copy()
        te_df["ml_score"] = ens_te
        te_df["ml_pct"] = pct_rank
        te_df["causal_cut"] = best_cut[0]
        te_df["ret_causal_cut"] = te_df[best_cut[1]].values
        te_df["eb_causal_cut"] = te_df[best_cut[2]].values
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True), chosen_cuts


def run_portfolio_v2(
    df_trades: pd.DataFrame,
    ret_col: str,
    eb_col: str,
    max_slots: int = 10,
    max_per_4h: int = 2,
    rank_mode: str = "ml",  # "ml" or "random"
    stress: bool = False,
    seed: int = 123,
    lev: float = 1.0,
):
    """
    Exact-exitBar portfolio simulation with:
      - Simultaneous-timestamp ranking by ML score vs random tie-breaking
      - Pacing: max_per_4h new entries per side per rolling 4h window
      - Exact slot release on exitTs = ts + exitBar * 15m
      - Daily equity curve sampling for accurate annualized Sharpe & CAGR
    """
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    if rank_mode == "ml":
        df_s["sort_key"] = -df_s["ml_score"].values  # highest ML score first at same ts
    else:
        df_s["sort_key"] = rng.random(len(df_s))
    df_s = df_s.sort_values(["ts", "sort_key"]).reset_index(drop=True)

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0
    open_pos = []
    recent_entries_long = []
    recent_entries_short = []
    exec_rets = []
    n_long, n_short = 0, 0
    m_pnl = {}

    # Track daily equity & average concurrent open positions
    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    day_ms = 86_400_000
    daily_eq = []
    open_counts = []
    next_sample_ts = t_min + day_ms

    def close_up_to(ts_now):
        nonlocal eq, peak, max_dd, open_pos
        open_pos.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in open_pos:
            if p["exit_ts"] <= ts_now:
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
        open_pos = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        # Advance daily equity/concurrency sampler
        while next_sample_ts <= ts:
            close_up_to(next_sample_ts)
            daily_eq.append(eq)
            open_counts.append(len(open_pos))
            next_sample_ts += day_ms

        close_up_to(ts)
        if len(open_pos) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in open_pos):
            continue

        # Rolling 4h pacing per side
        if max_per_4h > 0:
            if row.side == "LONG":
                recent_entries_long = [t for t in recent_entries_long if ts - t < 4 * HOUR_MS]
                if len(recent_entries_long) >= max_per_4h:
                    continue
            else:
                recent_entries_short = [t for t in recent_entries_short if ts - t < 4 * HOUR_MS]
                if len(recent_entries_short) >= max_per_4h:
                    continue

        notional = (eq / max_slots) * lev
        if notional <= 10.0:
            continue

        ret = float(getattr(row, ret_col)) - (0.30 if stress else 0.0)
        eb = max(1, int(getattr(row, eb_col)))
        exit_ts = ts + eb * M15_MS

        open_pos.append({
            "sym": row.sym, "exit_ts": exit_ts, "notional": notional,
            "ret": ret, "ym": row.ym
        })
        if row.side == "LONG":
            n_long += 1
            recent_entries_long.append(ts)
        else:
            n_short += 1
            recent_entries_short.append(ts)

    # Flush remaining days and open positions
    while next_sample_ts <= t_max + 2 * day_ms:
        close_up_to(next_sample_ts)
        daily_eq.append(eq)
        open_counts.append(len(open_pos))
        next_sample_ts += day_ms
    close_up_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - start_eq) / start_eq) * 100.0

    days = max(1.0, (t_max - t_min) / day_ms)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    eq_arr = np.array(daily_eq, dtype=np.float64)
    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0
    avg_open = float(np.mean(open_counts)) if open_counts else 0.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)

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
        "avg_open": round(avg_open, 2),
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())}
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    # Give SQ_BLEED a high priority score when simultaneous with longs (or rank within shorts by -frBps / -chg24)
    df_sq["ml_score"] = (-df_sq["chg24"].values / 10.0)
    df_sq["ret_causal_cut"] = df_sq["ret_none"].values
    df_sq["eb_causal_cut"] = df_sq["eb_none"].values

    oos_l, chosen_cuts = walk_forward_longs(df_l, shuffle_labels=False)
    shuf_l, _ = walk_forward_longs(df_l, shuffle_labels=True, seed=99)

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER ENGINE v2 — FIXED OOS PORTFOLIO & CAUSAL CHOP-CUT AUDIT (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"OOS Pools: {len(oos_l):,} Walk-Forward LONGs + {len(df_sq):,} SQ_BLEED SHORTs (BTC < EMA30d)")
    log(f"Causal In-Window Selected Chop-Cut by Month: {chosen_cuts}\n")

    configs = [
        # (Label, long_df, l_thr, include_sq, ret_col, eb_col, slots, pace, rank_mode)
        ("1. ML Top25% L + SQ_BLEED | 10s | Pace2 | ML-Rank",      oos_l,  0.75, True,  "ret_none",       "eb_none",       10, 2, "ml"),
        ("2. ML Top25% L + SQ_BLEED | 10s | Pace2 | RND-Tie",      oos_l,  0.75, True,  "ret_none",       "eb_none",       10, 2, "random"),
        ("3. ML Top25% L + SQ_BLEED | 15s | Pace2 | ML-Rank",      oos_l,  0.75, True,  "ret_none",       "eb_none",       15, 2, "ml"),
        ("4. ML Top15% L + SQ_BLEED | 10s | Pace2 | ML-Rank",      oos_l,  0.85, True,  "ret_none",       "eb_none",       10, 2, "ml"),
        ("5. ML Top15% L + SQ_BLEED | 10s | Pace2 | RND-Tie",      oos_l,  0.85, True,  "ret_none",       "eb_none",       10, 2, "random"),
        ("6. ML Top15% L + SQ_BLEED | 15s | Pace2 | ML-Rank",      oos_l,  0.85, True,  "ret_none",       "eb_none",       15, 2, "ml"),
        ("7. ML Top15% L + SQ_BLEED | 10s | CausalChopCut",        oos_l,  0.85, True,  "ret_causal_cut", "eb_causal_cut", 10, 2, "ml"),
        ("8. ML Top15% L + SQ_BLEED | 15s | CausalChopCut",        oos_l,  0.85, True,  "ret_causal_cut", "eb_causal_cut", 15, 2, "ml"),
        ("9. ML Top15% LONG ONLY    | 10s | Pace2 | ML-Rank",      oos_l,  0.85, False, "ret_none",       "eb_none",       10, 2, "ml"),
        ("10. ML Top15% LONG ONLY   | 15s | Pace2 | ML-Rank",      oos_l,  0.85, False, "ret_none",       "eb_none",       15, 2, "ml"),
        ("11. SQ_BLEED SHORT ONLY   | 10s | Pace2 | No-ML-L",      oos_l,  1.01, True,  "ret_none",       "eb_none",       10, 2, "ml"),
        ("12. [LEAKAGE] SHUFFLED Top15% L + SQ_BLEED | 10s",       shuf_l, 0.85, True,  "ret_none",       "eb_none",       10, 2, "ml"),
        ("13. [LEAKAGE] SHUFFLED Top15% LONG ONLY    | 10s",       shuf_l, 0.85, False, "ret_none",       "eb_none",       10, 2, "ml"),
    ]

    hdr = f"{'Config':50s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'Trades(L/S)':13s} | {'AvgOp':5s} | {'GrnM':5s}"
    log(hdr)
    log("-" * len(hdr))

    best_detail = None
    for lbl, ldf, l_thr, inc_sq, rcol, ecol, slots, pace, rmode in configs:
        parts = [ldf[ldf["ml_pct"] >= l_thr]]
        if inc_sq:
            parts.append(df_sq)
        comb = pd.concat(parts, ignore_index=True)

        pr = run_portfolio_v2(comb, rcol, ecol, max_slots=slots, max_per_4h=pace, rank_mode=rmode, stress=False)
        ps = run_portfolio_v2(comb, rcol, ecol, max_slots=slots, max_per_4h=pace, rank_mode=rmode, stress=True)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:4d}({p['n_long']}/{p['n_short']})"
            log(f"{lbl:50s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['wr']:4.1f}% | {tstr:13s} | {p['avg_open']:5.2f} | {p['green_m']:5s}")
        if lbl.startswith("4."):
            best_detail = ("4. ML Top15% L + SQ_BLEED | 10s | Pace2 | ML-Rank", pr, ps)

    if best_detail:
        log(f"\n--- MONTHLY PNL BREAKDOWN ({best_detail[0]}, REAL 0.40% RT) ---")
        for ym, val in best_detail[1]["m_pnl"].items():
            log(f"  {ym}: {val:+7.1f} USD")

    # Append v2 section cleanly to REVIEWER_REPORT.md
    with open(REPORT_PATH, "a") as f:
        f.write("\n## Trade Reviewer Engine v2 — Fixed OOS Portfolio & Causal Chop-Cut Audit\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")
    print(f"\nAppended v2 audit -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
