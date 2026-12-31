#!/usr/bin/env python3
"""
Exports the validated Trade Reviewer v6-B causal ML ensemble (Ridge + StumpGBDT)
to JSON for native zero-dependency JavaScript scoring inside `src/engine/v6bExecutionEngine.js`.

Exports:
  - `causal_2026_12`: trained strictly on `ym < "2026-12"` (for zero-leakage Dec 2026 replay test)
  - `latest_live`: trained on full 18-month history through `2026-12` (for live paper/sandbox mode)
"""

import os
import json
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
OUT_JSON = "/Users/tenebrisx/Downloads/token-scanner copy/src/engine/v6bModelArtifact.json"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v5.csv")

FEATURES = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]


def fit_ensemble(df_tr: pd.DataFrame):
    X = df_tr[FEATURES].values.astype(np.float64)
    y = np.clip(df_tr["ret_none"].values.astype(np.float64), -15.0, 25.0)

    # Ridge (alpha=300)
    mu = X.mean(axis=0)
    sd = X.std(axis=0)
    sd[sd < 1e-8] = 1.0
    Xn = (X - mu) / sd
    Xb = np.column_stack([np.ones(len(Xn)), Xn])
    reg = np.eye(Xb.shape[1]) * 300.0
    reg[0, 0] = 0.0
    w = np.linalg.solve(Xb.T @ Xb + reg, Xb.T @ y)
    p_r = Xb @ w

    # StumpGBDT (45 trees, lr=0.08, 8 bins)
    base = float(y.mean())
    pred = np.full_like(y, base, dtype=np.float64)
    trees = []
    n_samples, n_feats = X.shape
    qs = np.linspace(0.12, 0.88, 8)
    thresholds = [np.unique(np.quantile(X[:, j], qs)) for j in range(n_feats)]
    for _ in range(45):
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
                    best_stump = (int(j), float(thr), float(sl / nl), float(sr / nr))
        if best_stump is None:
            break
        j, thr, vl, vr = best_stump
        trees.append({"f": j, "thr": round(thr, 6), "vl": round(vl, 6), "vr": round(vr, 6)})
        pred += 0.08 * np.where(X[:, j] <= thr, vl, vr)

    r_mu, r_sd = float(p_r.mean()), float(p_r.std() + 1e-8)
    g_mu, g_sd = float(pred.mean()), float(pred.std() + 1e-8)
    ens = 0.45 * ((p_r - r_mu) / r_sd) + 0.55 * ((pred - g_mu) / g_sd)
    q75 = float(np.quantile(ens, 0.75))
    q90 = float(np.quantile(ens, 0.90))

    return {
        "train_samples": int(len(df_tr)),
        "train_max_ym": str(df_tr["ym"].max()),
        "features": FEATURES,
        "ridge": {
            "mu": [round(float(v), 6) for v in mu],
            "sd": [round(float(v), 6) for v in sd],
            "intercept": round(float(w[0]), 6),
            "weights": [round(float(v), 6) for v in w[1:]],
            "pred_mu": round(r_mu, 6),
            "pred_sd": round(r_sd, 6),
        },
        "gbdt": {
            "base": round(base, 6),
            "lr": 0.08,
            "trees": trees,
            "pred_mu": round(g_mu, 6),
            "pred_sd": round(g_sd, 6),
        },
        "ensemble_weights": {"ridge": 0.45, "gbdt": 0.55},
        "thresholds": {
            "top25_q75": round(q75, 6),
            "top10_q90": round(q90, 6),
        },
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)

    m_dec = fit_ensemble(df_l[df_l["ym"] < "2026-12"])
    m_live = fit_ensemble(df_l)

    artifact = {
        "version": "v6-B",
        "exported_at": "2026-12-30",
        "models": {
            "causal_2026_12": m_dec,
            "latest_live": m_live,
        },
    }
    with open(OUT_JSON, "w") as f:
        json.dump(artifact, f, indent=2)
    print(f"Exported v6-B models -> {OUT_JSON}")
    print(f"  causal_2026_12: n={m_dec['train_samples']}, q75={m_dec['thresholds']['top25_q75']}")
    print(f"  latest_live:    n={m_live['train_samples']}, q75={m_live['thresholds']['top25_q75']}")


if __name__ == "__main__":
    main()
