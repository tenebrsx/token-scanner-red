#!/usr/bin/env python3
"""
Export Frozen Causal Poker-8 Positioning Model Artifact (`red/poker8ModelArtifact.json`)
for `v9-UNIFIED-C3M2` (`M2` Poker Bet-Sizing Overlay, strictly isolated in `token-scanner red`).

Trains on the full 18-month historical dataset (`2025-07` to `2026-12`) using ONLY the 8
positioning/regime features (`btcVsEma30`, `btcVsEma7`, `btc24`, `distEma7d`, `whaleLS`,
`retailLong`, `oiChg1h`, `frBps`) with strict `ridge.mu[i]` imputation and Triple-Barrier
Clean-Unwind targets (`y_clean`). Zero live servers touched.
"""

import os
import sys
import json
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
OUT_ARTIFACT = os.path.join(OUT_DIR, "poker8ModelArtifact.json")

sys.path.insert(0, os.path.join(RED_ROOT, "research", "trade_reviewer"))
from trade_reviewer_v7 import StumpGBDT, fit_ridge, pred_ridge

p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
POKER_8 = p7.POKER_8


def export_leg_model(df_sub: pd.DataFrame, alpha: float, n_trees: int, lr: float, n_bins: int, w_r: float, w_g: float, recenter_mask=None):
    X_raw = df_sub[POKER_8].values.astype(np.float64)
    y = df_sub["y_clean"].values.astype(np.float64)
    mu = np.nanmean(np.where(np.isfinite(X_raw), X_raw, np.nan), axis=0)
    mu = np.where(np.isfinite(mu), mu, 0.0)
    X = np.where(np.isfinite(X_raw), X_raw, mu[None, :])

    rm = fit_ridge(X, y, alpha=alpha)
    r_mu, r_sd, r_w = rm
    p_r = pred_ridge(X, rm)

    gb = StumpGBDT(n_trees=n_trees, lr=lr, n_bins=n_bins).fit(X, y)
    p_g = gb.predict(X)

    p_r_mu, p_r_sd = float(p_r.mean()), float(p_r.std() + 1e-8)
    p_g_mu, p_g_sd = float(p_g.mean()), float(p_g.std() + 1e-8)
    ens = w_r * ((p_r - p_r_mu) / p_r_sd) + w_g * ((p_g - p_g_mu) / p_g_sd)

    if recenter_mask is not None and int(np.sum(recenter_mask)) >= 15:
        ref = ens[recenter_mask]
    else:
        ref = ens
    rec_mu = float(np.median(ref))
    rec_sd = float(np.std(ref) + 1e-8)

    return {
        "n_train": int(len(df_sub)),
        "clean_unwind_rate": round(float(y.mean()), 5),
        "ensemble_weights": {"ridge": w_r, "gbdt": w_g},
        "recenter": {"median": round(rec_mu, 8), "sd": round(rec_sd, 8)},
        "ridge": {
            "alpha": alpha,
            "mu": [round(float(v), 8) for v in r_mu],
            "sd": [round(float(v), 8) for v in r_sd],
            "intercept": round(float(r_w[0]), 8),
            "weights": [round(float(v), 8) for v in r_w[1:]],
            "pred_mu": round(p_r_mu, 8),
            "pred_sd": round(p_r_sd, 8),
        },
        "gbdt": {
            "base": round(float(gb.base), 8),
            "lr": lr,
            "trees": [
                {"f": int(j), "thr": round(float(thr), 8), "vl": round(float(vl), 8), "vr": round(float(vr), 8)}
                for (j, thr, vl, vr) in gb.trees
            ],
            "pred_mu": round(p_g_mu, 8),
            "pred_sd": round(p_g_sd, 8),
        },
    }


def main():
    t0 = time.time()
    df_raw = pd.read_csv(CSV_PATH)
    df_raw["qv24_usd"] = 10.0 ** df_raw["qv24Log"]
    df_raw["is_btc_flush"] = ((df_raw["btc4h"] < -3.0) | (df_raw["btc24"] < -6.0)).astype(int)
    df_labeled = p7.label_triple_barrier_all(df_raw)

    df_l = df_labeled[df_labeled["side"] == "LONG"].reset_index(drop=True)
    fl_mask = ((df_l["is_btc_flush"] == 1) & (df_l["qv24_usd"] >= 5_000_000.0)).values
    flush_leg = export_leg_model(df_l, alpha=300.0, n_trees=35, lr=0.08, n_bins=8, w_r=0.45, w_g=0.55, recenter_mask=fl_mask)

    df_sq = df_labeled[df_labeled["side"] == "SQ_BLEED"].reset_index(drop=True)
    sq_leg = export_leg_model(df_sq, alpha=500.0, n_trees=20, lr=0.06, n_bins=6, w_r=0.50, w_g=0.50, recenter_mask=None)

    artifact = {
        "schemaVersion": "poker8-overlay-1",
        "engineLabel": "v9-UNIFIED-C3M2",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "trainWindow": f"{df_labeled['ym'].min()}..{df_labeled['ym'].max()}",
        "features": POKER_8,
        "overlayRange": [0.80, 1.20],
        "overlayFormula": "1.0 + 0.20 * tanh(z_causal)",
        "legs": {
            "FLUSH_L": flush_leg,
            "SQ_BLEED": sq_leg,
        },
    }

    with open(OUT_ARTIFACT, "w") as f:
        json.dump(artifact, f, indent=2)
    print(f"Exported frozen Poker-8 artifact in {time.time()-t0:.1f}s -> {OUT_ARTIFACT}")
    print(f"  FLUSH_L: n_train={flush_leg['n_train']}, trees={len(flush_leg['gbdt']['trees'])}, recenter={flush_leg['recenter']}")
    print(f"  SQ_BLEED: n_train={sq_leg['n_train']}, trees={len(sq_leg['gbdt']['trees'])}, recenter={sq_leg['recenter']}")


if __name__ == "__main__":
    main()
