#!/usr/bin/env python3
"""
RED-TEAM PART 5: 2,000-Trial Moving Block Bootstrap Tail-Risk Audit on Unified P2 Portfolio

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

1. Reproduces exact P2 Control Anchor (+134.7% REAL / +104.9% STRESS, 14.28% MaxDD, +5.71 Calmar, +61.4% 120b, 383 trades).
2. Runs 2,000-trial Moving Block Bootstrap (block sizes: 5-day and 10-day, plus 1-day IID reference) across REAL, STRESS, and BRUTAL (120b).
3. Computes Probability of Profit, p05/p50/p95 Net%, p50/p95/p99 MaxDD, and tail drawdown breach probabilities.
"""

import os
import json
import math
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "block_bootstrap_results.json")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()

DAY_MS = p1.DAY_MS
HOUR_MS = p1.HOUR_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def moving_block_bootstrap(dr: np.ndarray, block_size: int, n_trials: int = 2000, years: float = 1.25, seed: int = 2026):
    """
    Vectorized Moving Block Bootstrap over daily returns `dr` preserving multi-day volatility & crash clusters.
    Uses all `n - B + 1` overlapping contiguous blocks of length `B`, sampled with replacement.
    """
    rng = np.random.default_rng(seed)
    n = len(dr)
    max_start = n - block_size
    n_blocks = int(math.ceil(n / block_size))

    nets = np.empty(n_trials, dtype=np.float64)
    dds = np.empty(n_trials, dtype=np.float64)
    calmars = np.empty(n_trials, dtype=np.float64)
    sharpes = np.empty(n_trials, dtype=np.float64)

    # Pre-build index matrix of shape (n_trials, n_blocks * block_size) -> slice to n
    starts = rng.integers(0, max_start + 1, size=(n_trials, n_blocks))
    offsets = np.arange(block_size, dtype=np.int64)
    idx = (starts[:, :, None] + offsets[None, None, :]).reshape(n_trials, -1)[:, :n]
    sim_dr = dr[idx]  # (n_trials, n)

    # Compound equity curves starting from 1.0
    eq = np.cumprod(1.0 + sim_dr, axis=1)
    eq_full = np.concatenate([np.ones((n_trials, 1), dtype=np.float64), eq], axis=1)
    peaks = np.maximum.accumulate(eq_full, axis=1)
    dd_mat = ((peaks - eq_full) / np.maximum(1e-12, peaks)) * 100.0

    final_eq = eq[:, -1]
    nets = (final_eq - 1.0) * 100.0
    dds = dd_mat.max(axis=1)
    cagrs = np.where(final_eq > 0.0, (np.power(np.maximum(1e-12, final_eq), 1.0 / years) - 1.0) * 100.0, -100.0)
    calmars = np.where(dds > 1e-6, cagrs / dds, 99.0)
    stds = sim_dr.std(axis=1)
    sharpes = np.where(stds > 1e-9, (sim_dr.mean(axis=1) / stds) * math.sqrt(365.0), 0.0)

    return {
        "block_size": block_size,
        "n_trials": n_trials,
        "n_days": n,
        "prob_profit_pct": round(float((nets > 0.0).mean() * 100.0), 2),
        "prob_net_gt_25_pct": round(float((nets > 25.0).mean() * 100.0), 2),
        "prob_dd_gt_20_pct": round(float((dds > 20.0).mean() * 100.0), 2),
        "prob_dd_gt_25_pct": round(float((dds > 25.0).mean() * 100.0), 2),
        "prob_dd_gt_30_pct": round(float((dds > 30.0).mean() * 100.0), 2),
        "net_p01": round(float(np.percentile(nets, 1)), 2),
        "net_p05": round(float(np.percentile(nets, 5)), 2),
        "net_p25": round(float(np.percentile(nets, 25)), 2),
        "net_p50": round(float(np.percentile(nets, 50)), 2),
        "net_p75": round(float(np.percentile(nets, 75)), 2),
        "net_p95": round(float(np.percentile(nets, 95)), 2),
        "dd_p50": round(float(np.percentile(dds, 50)), 2),
        "dd_p75": round(float(np.percentile(dds, 75)), 2),
        "dd_p90": round(float(np.percentile(dds, 90)), 2),
        "dd_p95": round(float(np.percentile(dds, 95)), 2),
        "dd_p99": round(float(np.percentile(dds, 99)), 2),
        "dd_max": round(float(dds.max()), 2),
        "calmar_p05": round(float(np.percentile(calmars, 5)), 2),
        "calmar_p50": round(float(np.percentile(calmars, 50)), 2),
        "calmar_p95": round(float(np.percentile(calmars, 95)), 2),
        "sharpe_p50": round(float(np.percentile(sharpes, 50)), 2),
    }


def main():
    t0 = time.time()
    df = pd.read_csv(ENRICHED_CSV)
    df_h2b = df[(df["side"] == "LONG") | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_h2b["mult_f3"] = np.where((df_h2b["btc4h"] < -5.0) | (df_h2b["btc24"] < -8.0), 1.25, 0.75)

    grid = p4.build_daily_grid(int(df_h2b["ts"].min()), int(df_h2b["ts"].max()))
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0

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
    tr_59, _ = p4.sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=False)

    # 1. Exact P2 Control Anchor Check
    tiers = [
        ("REAL (40b / 25b #59)", 40.0, 25.0),
        ("STRESS (70b / 50b #59)", 70.0, 50.0),
        ("BRUTAL (120b / 120b #59)", 120.0, 120.0),
    ]
    anchors = {}
    boot_results = {}

    print(f"Loaded P2 inputs in {time.time()-t0:.1f}s (OOS grid days={len(grid)}, years={years:.3f})\n")
    print("=== 1. P2 CONTROL ANCHOR VERIFICATION (seed=123) ===")
    print(f"{'Fee Tier':26s} | {'Net%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'PF':4s} | {'N':3s} | {'DailyDD':7s}")
    print("-" * 82)
    for label, f58, f59 in tiers:
        res = p4.run_p2_shared_pool(df_h2b, tr_59, f58, f59, "ret_none", "eb_none", grid, seed=123)
        eq = res["daily_eq"]
        # Prepend starting equity 1000.0 so day-1 returns are included cleanly
        eq_full = np.concatenate([[1000.0], eq])
        dr = np.diff(eq_full) / np.maximum(1.0, eq_full[:-1])
        pk = np.maximum.accumulate(eq_full)
        daily_dd = float((((pk - eq_full) / np.maximum(1.0, pk)) * 100.0).max())
        anchors[label] = {
            "net_pct": res["net_pct"], "max_dd": res["max_dd"], "daily_dd": round(daily_dd, 2),
            "calmar": res["calmar"], "sharpe": res["sharpe"], "pf": res["pf"], "n": res["n"],
            "n_days": len(dr), "nonzero_days": int((np.abs(dr) > 1e-9).sum()),
            "worst_day_pct": round(float(dr.min() * 100.0), 2),
            "best_day_pct": round(float(dr.max() * 100.0), 2),
            "lag1_autocorr": round(float(np.corrcoef(dr[:-1], dr[1:])[0, 1]), 4) if len(dr) > 2 else 0.0,
        }
        print(f"{label:26s} | {res['net_pct']:+6.1f}% | {res['max_dd']:5.2f}% | {res['calmar']:+5.2f} | {res['sharpe']:+5.2f} | {res['pf']:4.2f} | {res['n']:3d} | {daily_dd:6.2f}%")

        # 2. 2,000-Trial Moving Block Bootstrap (5-day, 10-day, and 1-day IID reference)
        boot_results[label] = {}
        for bsz in (1, 5, 10):
            boot_results[label][f"B{bsz}"] = moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)

    print("\n=== 2. 2,000-TRIAL MOVING BLOCK BOOTSTRAP (15-MONTH TIMELINES) ===")
    print(f"{'Tier & Block':30s} | {'P(>0%)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 114)
    for label, _, _ in tiers:
        for bsz in (5, 10, 1):
            b = boot_results[label][f"B{bsz}"]
            tag = f"{label.split(' ')[0]} {bsz}d" + (" (IID)" if bsz == 1 else " Block")
            print(f"{tag:30s} | {b['prob_profit_pct']:5.1f}% | {b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | {b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.1f}%")

    print("\n=== DAILY RETURN DISTRIBUTION DIAGNOSTICS ===")
    for label, a in anchors.items():
        print(f"  {label:26s}: days={a['n_days']} (active={a['nonzero_days']}) | worst_day={a['worst_day_pct']:+.2f}% | best_day={a['best_day_pct']:+.2f}% | lag1_ac={a['lag1_autocorr']:+.4f}")

    with open(OUT_JSON, "w") as f:
        json.dump({"anchors": anchors, "bootstrap": boot_results}, f, indent=2)
    print(f"\nSaved -> {OUT_JSON}")


if __name__ == "__main__":
    main()
