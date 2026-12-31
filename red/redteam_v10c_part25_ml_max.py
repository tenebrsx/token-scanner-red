#!/usr/bin/env python3
"""
RED-TEAM PART 25: High-EV Machine Intelligence Models on Top of Sealed `v10-C` (`V10C-0`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Zero lookahead leakage (`ym < m` walk-forward for all models, scalers, imputers, and normalizers).
Native `1M-Q5` execution, `TP-Q5`, real `1h/4h/8h` funding, `N100` (100% net-side cap) & `150%` gross cap.
Never touches `red/v10UnifiedEngine.js` (frozen) or starts any live server.

Models tested + mandatory Anti-Illusion Placebos (FLAT leverage + INVERTED score):
  - V10C-0: Sealed `v10-C` Control Anchor (`+297.7%` STRESS, `9.71%` MaxDD, `+22.15` Calmar)
  - MI-1:   Wide Asymmetric Poker-8 Kelly Sizing on `FLUSH_L` & `SQ_BLEED` (`[0.55x..1.65x]`, leverage-neutral)
            + `MI-1-FLAT` & `MI-1-INV`
  - MI-2:   Cross-Leg 6-Leg Microstructure ML Meta-Sizer (Causal `ym < m` 10-feat Ridge + Depth-2 GBDT)
            + `MI-2-FLAT` & `MI-2-INV`
  - MI-3:   Causal Short Tail-Risk & Funding-Bleed L2-Logistic Classifier on `SQ_BLEED` & `EUPHORIA_S4`
            + `MI-3-FLAT` & `MI-3-INV`
  - MI-4:   Causal Empirical-Bayes Fractional-Kelly Leg Allocator (Zero hand-tuned leg weights, `ym < m`)
            + `MI-4-FLAT` & `MI-4-INV`
  - MI-5:   Unified Stacked ML Meta-Engine (`MI-1` + `MI-2` + `MI-4`, bounded `[0.50x..1.85x]`)
            + `MI-5-FLAT` & `MI-5-INV`

Strict Promotion Gate (EVERY condition required):
  1. `20/20` Calmar wins over `V10C-0` (`seeds 100..119`)
  2. `>= 18/20` `STRESS` return wins AND `>= 18/20` `BRUTAL (120b)` return wins over `V10C-0`
  3. Beats its own `FLAT` leverage placebo on `STRESS` Calmar & `STRESS` Net% (proves ML > raw leverage)
  4. Beats its own `INVERTED` score placebo on `STRESS` Calmar & `STRESS` Net% (proves directional edge)
  5. Survives `D1+120b > 0%`, `Drop Top-3C > 0%`, `Drop Top-1M > 0%`
  6. Verified by 2,000-trial Moving Block Bootstrap (`5d` & `10d` blocks) if any candidate passes.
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
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
CAND_FLIPS_SL_PATH = os.path.join(OUT_DIR, "flips_sl_oos_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "v10c_part25_ml_max_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART25_ML_MAX_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p5 = SourceFileLoader("p5", os.path.join(OUT_DIR, "redteam_block_bootstrap.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p16 = SourceFileLoader("p16", os.path.join(OUT_DIR, "redteam_v10_n100_makertp.py")).load_module()
p17 = SourceFileLoader("p17", os.path.join(OUT_DIR, "redteam_v10_funding_carry.py")).load_module()
p19 = SourceFileLoader("p19", os.path.join(OUT_DIR, "redteam_flips_sl_1m_audit.py")).load_module()
p21 = SourceFileLoader("p21", os.path.join(OUT_DIR, "redteam_v10c_leg7_shorts.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


# ==============================================================================
# PURE NUMPY CAUSAL ML PRIMITIVES (RIDGE, L2-LOGISTIC, DEPTH-2 GBDT)
# ==============================================================================

def impute_and_scale(X_tr: np.ndarray, X_te: np.ndarray):
    mu = np.nanmean(np.where(np.isfinite(X_tr), X_tr, np.nan), axis=0)
    mu = np.where(np.isfinite(mu), mu, 0.0)
    X_tr_c = np.where(np.isfinite(X_tr), X_tr, mu[None, :])
    X_te_c = np.where(np.isfinite(X_te), X_te, mu[None, :])
    sd = np.std(X_tr_c, axis=0)
    sd = np.where(sd > 1e-8, sd, 1.0)
    X_tr_s = np.clip((X_tr_c - mu[None, :]) / sd[None, :], -4.0, 4.0)
    X_te_s = np.clip((X_te_c - mu[None, :]) / sd[None, :], -4.0, 4.0)
    return X_tr_s, X_te_s, mu, sd


def fit_predict_ridge(X_tr_s: np.ndarray, y_tr: np.ndarray, X_te_s: np.ndarray, alpha: float = 200.0):
    n, d = X_tr_s.shape
    Xb = np.hstack([np.ones((n, 1)), X_tr_s])
    reg = np.eye(d + 1) * alpha
    reg[0, 0] = 0.0
    w = np.linalg.solve(Xb.T @ Xb + reg, Xb.T @ y_tr)
    p_tr = Xb @ w
    p_te = np.hstack([np.ones((len(X_te_s), 1)), X_te_s]) @ w
    return p_tr, p_te, w


def fit_predict_l2_logistic(X_tr_s: np.ndarray, y_tr: np.ndarray, X_te_s: np.ndarray, reg_lambda: float = 20.0, n_iter: int = 18):
    """Newton-Raphson L2-regularized Logistic Regression predicting P(y=1 | X)."""
    n, d = X_tr_s.shape
    Xb = np.hstack([np.ones((n, 1)), X_tr_s])
    w = np.zeros(d + 1, dtype=np.float64)
    pen = np.eye(d + 1) * reg_lambda
    pen[0, 0] = 0.0
    for _ in range(n_iter):
        z = np.clip(Xb @ w, -20.0, 20.0)
        p = 1.0 / (1.0 + np.exp(-z))
        g = Xb.T @ (p - y_tr) + pen @ w
        W = np.maximum(1e-6, p * (1.0 - p))
        H = (Xb.T * W) @ Xb + pen + np.eye(d + 1) * 1e-6
        try:
            step = np.linalg.solve(H, g)
        except np.linalg.LinAlgError:
            break
        w -= step
        if float(np.max(np.abs(step))) < 1e-5:
            break
    p_tr = 1.0 / (1.0 + np.exp(-np.clip(Xb @ w, -20.0, 20.0)))
    p_te = 1.0 / (1.0 + np.exp(-np.clip(np.hstack([np.ones((len(X_te_s), 1)), X_te_s]) @ w, -20.0, 20.0)))
    return p_tr, p_te, w


class Depth2GBDT:
    """Fast pure-NumPy L2-regularized Depth-2 interaction GBDT (captures feature interactions without overfitting)."""

    def __init__(self, n_trees: int = 25, lr: float = 0.06, n_bins: int = 7, l2_leaf: float = 15.0, min_leaf: int = 12):
        self.n_trees = n_trees
        self.lr = lr
        self.n_bins = n_bins
        self.l2_leaf = l2_leaf
        self.min_leaf = min_leaf
        self.base = 0.0
        self.trees = []

    def _best_split(self, X, resid, idx):
        n = len(idx)
        if n < 2 * self.min_leaf:
            return None
        r = resid[idx]
        tot_s = float(r.sum())
        parent_gain = (tot_s * tot_s) / (n + self.l2_leaf)
        best = None
        best_gain = 1e-9
        d = X.shape[1]
        for j in range(d):
            col = X[idx, j]
            qs = np.quantile(col, np.linspace(0.15, 0.85, self.n_bins))
            for thr in np.unique(qs):
                m = col <= thr
                nl = int(m.sum())
                nr = n - nl
                if nl < self.min_leaf or nr < self.min_leaf:
                    continue
                sl = float(r[m].sum())
                sr = tot_s - sl
                gain = (sl * sl) / (nl + self.l2_leaf) + (sr * sr) / (nr + self.l2_leaf) - parent_gain
                if gain > best_gain:
                    best_gain = gain
                    best = (j, float(thr), idx[m], idx[~m])
        return best

    def _leaf_val(self, resid, idx):
        return float(resid[idx].sum()) / (len(idx) + self.l2_leaf)

    def fit(self, X: np.ndarray, y: np.ndarray):
        self.base = float(np.mean(y))
        pred = np.full(len(y), self.base, dtype=np.float64)
        self.trees = []
        all_idx = np.arange(len(y))
        for _ in range(self.n_trees):
            resid = y - pred
            root = self._best_split(X, resid, all_idx)
            if root is None:
                break
            j0, t0, l_idx, r_idx = root
            ls = self._best_split(X, resid, l_idx)
            rs = self._best_split(X, resid, r_idx)
            node = {"j": j0, "t": t0}
            if ls is not None:
                j1, t1, ll, lr_i = ls
                vll, vlr = self._leaf_val(resid, ll), self._leaf_val(resid, lr_i)
                node["left"] = {"j": j1, "t": t1, "vl": vll, "vr": vlr}
                pred[ll] += self.lr * vll
                pred[lr_i] += self.lr * vlr
            else:
                vl = self._leaf_val(resid, l_idx)
                node["left"] = {"v": vl}
                pred[l_idx] += self.lr * vl
            if rs is not None:
                j2, t2, rl, rr_i = rs
                vrl, vrr = self._leaf_val(resid, rl), self._leaf_val(resid, rr_i)
                node["right"] = {"j": j2, "t": t2, "vl": vrl, "vr": vrr}
                pred[rl] += self.lr * vrl
                pred[rr_i] += self.lr * vrr
            else:
                vr = self._leaf_val(resid, r_idx)
                node["right"] = {"v": vr}
                pred[r_idx] += self.lr * vr
            self.trees.append(node)
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        out = np.full(len(X), self.base, dtype=np.float64)
        for tr in self.trees:
            ml = X[:, tr["j"]] <= tr["t"]
            mr = ~ml
            ln = tr["left"]
            if "v" in ln:
                out[ml] += self.lr * ln["v"]
            else:
                mll = ml & (X[:, ln["j"]] <= ln["t"])
                mlr = ml & (~mll)
                out[mll] += self.lr * ln["vl"]
                out[mlr] += self.lr * ln["vr"]
            rn = tr["right"]
            if "v" in rn:
                out[mr] += self.lr * rn["v"]
            else:
                mrl = mr & (X[:, rn["j"]] <= rn["t"])
                mrr = mr & (~mrl)
                out[mrl] += self.lr * rn["vl"]
                out[mrr] += self.lr * rn["vr"]
        return out


# ==============================================================================
# STRICTLY CAUSAL 10-FEATURE MICROSTRUCTURE EXTRACTOR FOR ALL 6 LEGS
# ==============================================================================

MICRO_FEAT_NAMES = [
    "btc_ret_4h",
    "btc_ret_24h",
    "btc_vs_ema30",
    "signed_sym_ret_24h",
    "signed_sym_ret_4h",
    "signed_rel_str_24h",
    "atr14_pct",
    "log_qv24",
    "funding_tailwind_bps",
    "vol_shock_4h",
]


def extract_causal_micro_features(sym: str, ts_ms: int, dir_sign: float, sym_cache: dict, btc_ctx) -> np.ndarray:
    """
    Strictly causal features computed from closed 15m bars with openTime + 15m <= ts_ms
    (i.e. bar openTime <= ts_ms - M15_MS). Zero future bar ever touched.
    dir_sign = +1.0 for LONG, -1.0 for SHORT.
    """
    btc_ts, btc_4h, btc_24h, btc_ema30 = btc_ctx
    bi = int(np.searchsorted(btc_ts, ts_ms - M15_MS, side="right")) - 1
    b4 = float(btc_4h[bi]) if bi >= 0 else 0.0
    b24 = float(btc_24h[bi]) if bi >= 0 else 0.0
    b_ema = float(btc_ema30[bi]) if bi >= 0 else 0.0

    tup = sym_cache.get(sym)
    if tup is None:
        return np.array([b4, b24, b_ema, 0.0, 0.0, 0.0, 2.0, 7.0, 0.0, 1.0], dtype=np.float64)

    _, ts_arr, _, _, _, c_arr, qv24_arr, atr_arr, ret24_arr, _, fr_bps_arr, _, _ = tup
    idx = int(np.searchsorted(ts_arr, ts_ms - M15_MS, side="right")) - 1
    if idx < 16:
        return np.array([b4, b24, b_ema, 0.0, 0.0, 0.0, 2.0, 7.0, 0.0, 1.0], dtype=np.float64)

    cl = float(c_arr[idx])
    c4 = float(c_arr[idx - 16])
    r4 = ((cl - c4) / c4) * 100.0 if c4 > 0 else 0.0
    r24 = float(ret24_arr[idx])
    rel24 = r24 - b24
    atr_p = (float(atr_arr[idx]) / cl) * 100.0 if (cl > 0 and atr_arr[idx] > 0) else 2.0
    qv = float(qv24_arr[idx])
    lqv = math.log10(max(1e5, qv))
    fr_b = float(fr_bps_arr[idx])
    # Funding tailwind: LONG receives when fr < 0 (-fr); SHORT receives when fr > 0 (+fr)
    fund_tailwind = (-dir_sign) * fr_b

    # 4h volume shock vs 24h average 4h volume
    rows = tup[0]
    qv4 = 0.0
    for j in range(max(0, idx - 15), idx + 1):
        qv4 += float(rows[j][6])
    vol_shock = (qv4 / max(1e4, qv / 6.0)) if qv > 0 else 1.0
    vol_shock = min(10.0, max(0.1, vol_shock))

    return np.array([
        b4,
        b24,
        b_ema,
        dir_sign * r24,
        dir_sign * r4,
        dir_sign * rel24,
        atr_p,
        lqv,
        fund_tailwind,
        vol_shock,
    ], dtype=np.float64)


# ==============================================================================
# UNIFIED 6-LEG EVENT BUILDER & CAUSAL PORTFOLIO SIMULATOR
# ==============================================================================

def build_master_oos_events(
    df_c3m2: pd.DataFrame,
    tr_59_0,
    tr_s4_base,
    flips_q5,
    sl48_q5,
    sym_cache: dict,
    btc_ctx,
    regime: str,
    *,
    delayed: bool = False,
    tr_59_1=None,
    flips_q5_d1=None,
    sl48_q5_d1=None,
):
    """Build canonical list of all 6-leg OOS candidate events with causal features and exact net returns."""
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[regime]

    events = []
    df_s = df_c3m2[np.isfinite(df_c3m2["ret_stag0"])].copy()
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        info = getattr(row, "EX1_S5_MTP")
        if info is None or not info["active"]:
            continue
        if delayed:
            raw_r = float(row.ret_stag1) + 0.40
            if not np.isfinite(raw_r):
                continue
            net_ret = max(-100.0, raw_r - f_taker_pct)
            eb = max(1, int(row.eb_stag1))
        else:
            base_fee = f_maker_pct if info["is_maker_t1"] else f_taker_pct
            tp_credit = mtp_save_pct if info.get("is_maker_tp", False) else 0.0
            net_ret = max(-100.0, info["r0_t1"] - base_fee + tp_credit)
            eb = max(1, int(info["eb"]))
        base_no_poker = (1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50
        poker_ov = float(getattr(row, "poker_overlay_mult", 1.0))
        poker_zc = float(getattr(row, "poker_z_centered", 0.0))
        dir_sign = 1.0 if is_l else -1.0
        feats = extract_causal_micro_features(row.sym, int(row.ts), dir_sign, sym_cache, btc_ctx)
        events.append({
            "key": (row.sym, int(row.ts), "FLUSH_L" if is_l else "SQ_BLEED"),
            "ts": int(row.ts), "exit_ts": int(row.ts) + eb * M15_MS,
            "prio": 0 if (is_l and row.is_btc_flush == 1) else 1,
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT", "ym": row.ym,
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
            "base_mult": base_no_poker * poker_ov,
            "base_no_poker": base_no_poker,
            "poker_zc": poker_zc,
            "ret": net_ret,
            "feats": feats,
        })

    use_59 = tr_59_1 if (delayed and tr_59_1 is not None) else tr_59_0
    for tr in use_59:
        feats = extract_causal_micro_features(tr["sym"], int(tr["ts"]), 1.0, sym_cache, btc_ctx)
        events.append({
            "key": (tr["sym"], int(tr["ts"]), "INV8H"),
            "ts": int(tr["ts"]), "exit_ts": int(tr["exit_ts"]),
            "prio": 0, "src": "SLOT59", "sym": tr["sym"], "side": "INV8H",
            "dir": "LONG", "ym": tr["ym"], "bucket": "INV8H",
            "base_mult": 1.50, "base_no_poker": 1.50, "poker_zc": 0.0,
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "feats": feats,
        })

    for tr in tr_s4_base:
        frac = float(tr.get("maker_tp_frac", 1.0 if tr.get("is_maker_tp", False) else 0.0))
        feats = extract_causal_micro_features(tr["sym"], int(tr["ts"]), -1.0, sym_cache, btc_ctx)
        events.append({
            "key": (tr["sym"], int(tr["ts"]), "EUPHORIA_S4"),
            "ts": int(tr["ts"]), "exit_ts": int(tr["exit_ts"]),
            "prio": 1, "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT",
            "dir": "SHORT", "ym": tr["ym"], "bucket": "EUPHORIA_S4",
            "base_mult": 1.00, "base_no_poker": 1.00, "poker_zc": 0.0,
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + mtp_save_pct * frac),
            "feats": feats,
        })

    use_fl = flips_q5_d1 if (delayed and flips_q5_d1 is not None) else flips_q5
    use_sl = sl48_q5_d1 if (delayed and sl48_q5_d1 is not None) else sl48_q5
    for bname, tr_list in [("FLIPS_INV8H", use_fl), ("SL48_LIM", use_sl)]:
        for tr in tr_list:
            tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
            feats = extract_causal_micro_features(tr["sym"], int(tr["ts"]), 1.0, sym_cache, btc_ctx)
            events.append({
                "key": (tr["sym"], int(tr["ts"]), bname),
                "ts": int(tr["ts"]), "exit_ts": int(tr["exit_ts"]),
                "prio": 1, "src": bname, "sym": tr["sym"], "side": bname,
                "dir": "LONG", "ym": tr["ym"], "bucket": bname,
                "base_mult": 1.00, "base_no_poker": 1.00, "poker_zc": 0.0,
                "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit),
                "feats": feats,
            })

    return events


def build_pre_oos_training_rows(df_labeled: pd.DataFrame, raw59, sym_cache: dict, btc_ctx):
    """Strictly pre-OOS (`ym < '2025-10'`) labeled trades to warm-start walk-forward ML models."""
    pre_rows = []
    # 1. Pre-OOS FLUSH_L & SQ_BLEED from dataset_18m_v5
    df_pre = df_labeled[(df_labeled["ym"] < "2025-10") & np.isfinite(df_labeled["ret_stag0"])].copy()
    for r in df_pre.itertuples():
        is_l = (r.side == "LONG")
        if is_l and not (r.is_btc_flush == 1 and r.qv24_usd >= 5_000_000.0):
            continue
        dir_sign = 1.0 if is_l else -1.0
        feats = extract_causal_micro_features(r.sym, int(r.ts), dir_sign, sym_cache, btc_ctx)
        pre_rows.append({
            "ym": r.ym,
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT",
            "ret": float(r.ret_stag0) - 0.30,  # STRESS approx
            "feats": feats,
        })
    # 2. Pre-OOS INV8H from raw59["ss"]
    ss_pre = [c for c in raw59["ss"] if int(c["eTs"]) < OOS_START_MS]
    if ss_pre:
        yms_p = {}
        for c in ss_pre:
            tc = int(c["eTs"])
            s = yms_p.setdefault(c["sym"], set())
            s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
            s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
        bars_p = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_p.items()}
        fund_p = {sym: p1.load_funding(sym) for sym in yms_p}
        tr_pre_59, _ = p4.sim_59_candidates(ss_pre, bars_p, fund_p, is_long=True, lim_atr=0.50, delay_15m=False)
        for tr in tr_pre_59:
            feats = extract_causal_micro_features(tr["sym"], int(tr["ts"]), 1.0, sym_cache, btc_ctx)
            pre_rows.append({
                "ym": tr["ym"],
                "bucket": "INV8H",
                "dir": "LONG",
                "ret": float(tr["raw_ret_0b"]) - 0.50,
                "feats": feats,
            })
    return pre_rows


BUCKETS_ORDER = ["FLUSH_L", "SQ_BLEED", "INV8H", "EUPHORIA_S4", "SL48_LIM", "FLIPS_INV8H"]


def make_full_feature_row(feats_10: np.ndarray, bucket: str) -> np.ndarray:
    oh = np.array([1.0 if bucket == b else 0.0 for b in BUCKETS_ORDER], dtype=np.float64)
    return np.concatenate([feats_10, oh])


def fit_walk_forward_models(oos_events_stress, pre_rows):
    """
    Strictly causal walk-forward (`ym < m`) scoring for:
      - MI-1: Wide Asymmetric Poker-8 Kelly multiplier on FLUSH_L + SQ_BLEED
      - MI-2: Cross-Leg 6-Leg Microstructure ML (Ridge + Depth-2 GBDT predicting vol-norm return)
      - MI-3: Causal Short Tail-Risk L2-Logistic Classifier on SQ_BLEED + EUPHORIA_S4
      - MI-4: Causal Empirical-Bayes Fractional-Kelly Leg Allocator
    Returns maps keyed by `ev["key"]` -> multiplier (plus exact FLAT and INVERTED placebos).
    """
    oos_months = sorted({e["ym"] for e in oos_events_stress})
    all_hist = list(pre_rows) + [
        {"ym": e["ym"], "bucket": e["bucket"], "dir": e["dir"], "ret": e["ret"], "feats": e["feats"]}
        for e in oos_events_stress
    ]

    # --- MI-1: Wide Asymmetric Poker-8 (`[0.55x..1.65x]`, causal leverage-neutralized) ---
    mi1_mult, mi1_inv = {}, {}
    mi1_raw_vals = []
    # For FLUSH_L & SQ_BLEED, use causal poker_zc (already centered on ym < m)
    # Scale via 1.0 + 0.55 * tanh(poker_zc) -> [0.45x .. 1.55x], then divide by causal ym < m mean to keep E[mult] ~ 1.0
    by_m_p = {}
    for e in oos_events_stress:
        if e["bucket"] in ("FLUSH_L", "SQ_BLEED"):
            by_m_p.setdefault(e["ym"], []).append(e)
    seen_p_raw = []
    for m in oos_months:
        ev_m = by_m_p.get(m, [])
        mean_prev = float(np.mean(seen_p_raw)) if len(seen_p_raw) >= 20 else 1.0
        for e in ev_m:
            raw_m = math.exp(0.32 * max(-2.0, min(2.0, e["poker_zc"])))
            raw_inv = math.exp(-0.32 * max(-2.0, min(2.0, e["poker_zc"])))
            # Replace existing poker_ov inside base_mult -> ratio relative to base_mult
            norm_m = min(1.65, max(0.55, raw_m / max(0.75, mean_prev)))
            norm_i = min(1.65, max(0.55, raw_inv / max(0.75, mean_prev)))
            ratio_m = (e["base_no_poker"] * norm_m) / max(1e-6, e["base_mult"])
            ratio_i = (e["base_no_poker"] * norm_i) / max(1e-6, e["base_mult"])
            mi1_mult[e["key"]] = ratio_m
            mi1_inv[e["key"]] = ratio_i
            mi1_raw_vals.append(ratio_m)
        for e in ev_m:
            seen_p_raw.append(math.exp(0.32 * max(-2.0, min(2.0, e["poker_zc"]))))

    # --- MI-2: Cross-Leg 6-Leg Microstructure ML (Ridge + Depth-2 GBDT) ---
    mi2_mult, mi2_inv, mi2_z_map = {}, {}, {}
    mi2_diag = {"q_top_ret": [], "q_bot_ret": [], "corr_z_ret": []}
    for m in oos_months:
        tr = [r for r in all_hist if r["ym"] < m]
        te = [e for e in oos_events_stress if e["ym"] == m]
        if not te:
            continue
        if len(tr) < 120:
            for e in te:
                mi2_mult[e["key"]] = 1.0
                mi2_inv[e["key"]] = 1.0
                mi2_z_map[e["key"]] = 0.0
            continue
        X_tr = np.vstack([make_full_feature_row(r["feats"], r["bucket"]) for r in tr])
        y_tr = np.array([
            max(-4.0, min(4.0, r["ret"] / max(1.0, float(r["feats"][6]))))
            for r in tr
        ], dtype=np.float64)
        X_te = np.vstack([make_full_feature_row(e["feats"], e["bucket"]) for e in te])

        X_tr_s, X_te_s, _, _ = impute_and_scale(X_tr, X_te)
        pr_tr, pr_te, _ = fit_predict_ridge(X_tr_s, y_tr, X_te_s, alpha=250.0)
        gb = Depth2GBDT(n_trees=25, lr=0.06, n_bins=7, l2_leaf=20.0, min_leaf=15).fit(X_tr_s, y_tr)
        pg_tr, pg_te = gb.predict(X_tr_s), gb.predict(X_te_s)

        zr_tr = (pr_tr - pr_tr.mean()) / (pr_tr.std() + 1e-8)
        zg_tr = (pg_tr - pg_tr.mean()) / (pg_tr.std() + 1e-8)
        ens_tr = 0.50 * zr_tr + 0.50 * zg_tr

        zr_te = (pr_te - pr_tr.mean()) / (pr_tr.std() + 1e-8)
        zg_te = (pg_te - pg_tr.mean()) / (pg_tr.std() + 1e-8)
        ens_te = 0.50 * zr_te + 0.50 * zg_te

        med_tr = float(np.median(ens_tr))
        std_tr = float(np.std(ens_tr)) + 1e-8
        zc_te = (ens_te - med_tr) / std_tr

        for e, zc in zip(te, zc_te):
            mi2_z_map[e["key"]] = float(zc)
            # Leverage-neutral smooth sizing [0.55x .. 1.65x]
            m_val = min(1.65, max(0.55, 1.0 + 0.50 * math.tanh(0.85 * float(zc))))
            i_val = min(1.65, max(0.55, 1.0 - 0.50 * math.tanh(0.85 * float(zc))))
            mi2_mult[e["key"]] = m_val
            mi2_inv[e["key"]] = i_val
            if zc >= 0.0:
                mi2_diag["q_top_ret"].append(e["ret"])
            else:
                mi2_diag["q_bot_ret"].append(e["ret"])

    # --- MI-3: Causal Short Tail-Risk & Funding-Bleed L2-Logistic Classifier ---
    mi3_mult, mi3_inv = {}, {}
    mi3_diag = {"hi_pwin_ret": [], "lo_pwin_ret": []}
    for m in oos_months:
        tr = [r for r in all_hist if r["ym"] < m and r["dir"] == "SHORT"]
        te = [e for e in oos_events_stress if e["ym"] == m and e["dir"] == "SHORT"]
        if not te:
            continue
        if len(tr) < 50:
            for e in te:
                mi3_mult[e["key"]] = 1.0
                mi3_inv[e["key"]] = 1.0
            continue
        X_tr = np.vstack([r["feats"] for r in tr])
        y_tr = np.array([1.0 if r["ret"] > 0.0 else 0.0 for r in tr], dtype=np.float64)
        X_te = np.vstack([e["feats"] for e in te])
        X_tr_s, X_te_s, _, _ = impute_and_scale(X_tr, X_te)
        p_tr, p_te, _ = fit_predict_l2_logistic(X_tr_s, y_tr, X_te_s, reg_lambda=25.0)
        med_p = float(np.median(p_tr))
        std_p = float(np.std(p_tr)) + 1e-8
        for e, pv in zip(te, p_te):
            zp = (float(pv) - med_p) / std_p
            # Throttle bottom tail heavily (down to 0.45x), boost high-conviction shorts up to 1.55x
            m_val = min(1.55, max(0.45, 1.0 + 0.50 * math.tanh(0.90 * zp)))
            i_val = min(1.55, max(0.45, 1.0 - 0.50 * math.tanh(0.90 * zp)))
            mi3_mult[e["key"]] = m_val
            mi3_inv[e["key"]] = i_val
            if zp >= 0.0:
                mi3_diag["hi_pwin_ret"].append(e["ret"])
            else:
                mi3_diag["lo_pwin_ret"].append(e["ret"])

    # --- MI-4: Causal Empirical-Bayes Fractional-Kelly Leg Allocator ---
    # Prior: mu_0 = +1.5%, var_0 = 80.0 (std ~ 8.9%), N_0 = 35 pseudo-trades
    mi4_mult, mi4_inv = {}, {}
    mi4_final_weights = {}
    mu0, var0, n0 = 1.5, 80.0, 35.0
    for m in oos_months:
        leg_k = {}
        for b in BUCKETS_ORDER:
            rets = [r["ret"] for r in all_hist if r["ym"] < m and r["bucket"] == b]
            nb = len(rets)
            if nb > 0:
                mu_b = (n0 * mu0 + float(np.sum(rets))) / (n0 + nb)
                var_b = (n0 * var0 + float(np.sum((np.array(rets) - mu_b) ** 2))) / (n0 + nb)
            else:
                mu_b, var_b = mu0, var0
            kelly_b = max(0.0, mu_b / max(20.0, var_b))
            leg_k[b] = kelly_b
        # Normalize across legs so average weight == 1.00x (pure relative capital reallocation)
        avg_k = float(np.mean(list(leg_k.values())))
        for b in BUCKETS_ORDER:
            rel = leg_k[b] / max(1e-6, avg_k)
            w_b = min(1.65, max(0.65, rel))
            w_inv = min(1.65, max(0.65, 2.0 - w_b))
            if m == oos_months[-1]:
                mi4_final_weights[b] = round(w_b, 3)
            for e in oos_events_stress:
                if e["ym"] == m and e["bucket"] == b:
                    mi4_mult[e["key"]] = w_b
                    mi4_inv[e["key"]] = w_inv

    # --- MI-5: Unified Stacked Meta-Engine (MI-1 + MI-2 + MI-4) ---
    mi5_mult, mi5_inv = {}, {}
    for e in oos_events_stress:
        k = e["key"]
        c_m = mi1_mult.get(k, 1.0) * (0.5 + 0.5 * mi2_mult.get(k, 1.0)) * (0.5 + 0.5 * mi4_mult.get(k, 1.0))
        c_i = mi1_inv.get(k, 1.0) * (0.5 + 0.5 * mi2_inv.get(k, 1.0)) * (0.5 + 0.5 * mi4_inv.get(k, 1.0))
        mi5_mult[k] = min(1.85, max(0.50, c_m))
        mi5_inv[k] = min(1.85, max(0.50, c_i))

    # Compute exact mean multipliers for FLAT placebos
    def mean_over_events(mmap):
        vals = [mmap.get(e["key"], 1.0) for e in oos_events_stress]
        return float(np.mean(vals)) if vals else 1.0

    flat_means = {
        "MI-1": mean_over_events(mi1_mult),
        "MI-2": mean_over_events(mi2_mult),
        "MI-3": mean_over_events(mi3_mult),
        "MI-4": mean_over_events(mi4_mult),
        "MI-5": mean_over_events(mi5_mult),
    }

    diag = {
        "mi2_top_half_avg_ret": round(float(np.mean(mi2_diag["q_top_ret"])), 2) if mi2_diag["q_top_ret"] else 0.0,
        "mi2_bot_half_avg_ret": round(float(np.mean(mi2_diag["q_bot_ret"])), 2) if mi2_diag["q_bot_ret"] else 0.0,
        "mi3_hi_pwin_avg_ret": round(float(np.mean(mi3_diag["hi_pwin_ret"])), 2) if mi3_diag["hi_pwin_ret"] else 0.0,
        "mi3_lo_pwin_avg_ret": round(float(np.mean(mi3_diag["lo_pwin_ret"])), 2) if mi3_diag["lo_pwin_ret"] else 0.0,
        "mi4_final_kelly_weights": mi4_final_weights,
        "flat_means": {k: round(v, 4) for k, v in flat_means.items()},
    }
    return {
        "MI-1": (mi1_mult, mi1_inv, flat_means["MI-1"]),
        "MI-2": (mi2_mult, mi2_inv, flat_means["MI-2"]),
        "MI-3": (mi3_mult, mi3_inv, flat_means["MI-3"]),
        "MI-4": (mi4_mult, mi4_inv, flat_means["MI-4"]),
        "MI-5": (mi5_mult, mi5_inv, flat_means["MI-5"]),
    }, diag


def run_v10c_portfolio_sim(
    events_base,
    grid: np.ndarray,
    *,
    mult_map: dict = None,
    flat_mult: float = 1.0,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    return_dr: bool = False,
):
    """Exact sealed `v10-C` 6-leg portfolio simulator (`N100` net cap + `150%` gross cap + Pace2)."""
    rng = np.random.default_rng(seed)
    events = []
    for e in events_base:
        if drop_months and e["ym"] in drop_months:
            continue
        if drop_coins and e["sym"] in drop_coins:
            continue
        ov = mult_map.get(e["key"], 1.0) if mult_map is not None else flat_mult
        events.append({
            "ts": e["ts"], "exit_ts": e["exit_ts"], "prio": e["prio"],
            "tie": float(rng.random()), "src": e["src"], "sym": e["sym"],
            "side": e["side"], "dir": e["dir"], "ym": e["ym"],
            "bucket": e["bucket"], "mult": e["base_mult"] * ov, "ret": e["ret"],
        })
    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    exec_rets = []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0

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
        elif ev["src"] == "LEG4_S4":
            recent_s4 = [t for t in recent_s4 if ts - t < 4 * HOUR_MS]
            if len(recent_s4) >= 2:
                continue
        elif ev["src"] not in ("SLOT59",):
            lst = [t for t in recent_extra.get(ev["src"], []) if ts - t < 4 * HOUR_MS]
            if len(lst) >= 2:
                continue
            recent_extra[ev["src"]] = lst

        orig_notional = (eq / 10.0) * ev["mult"]
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross_headroom = max(0.0, 1.50 * eq - (cur_long + cur_short))
        notional = min(orig_notional, gross_headroom)

        cur_net_same = (cur_long - cur_short) if ev["dir"] == "LONG" else (cur_short - cur_long)
        net_headroom = max(0.0, 1.00 * eq - cur_net_same)
        if net_headroom <= 10.0:
            continue
        notional = min(notional, net_headroom)
        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        elif ev["src"] not in ("SLOT59",):
            recent_extra.setdefault(ev["src"], []).append(ts)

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
    eq_full = np.concatenate([[1000.0], daily_eq])
    dr = np.diff(eq_full) / np.maximum(1.0, eq_full[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    q4_25 = sum(v for k, v in m_pnl.items() if k <= "2025-12")
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)

    out = {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "q4_25_usd": round(q4_25, 1),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }
    if return_dr:
        out["dr"] = dr
    return out


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 25: HIGH-EV MACHINE INTELLIGENCE MODELS ON TOP OF SEALED `v10-C` ===")

    # 1. Build causal BTC context & 15m symbol cache
    btc_ctx = p21.build_btc_context()
    syms_15m = p11.discover_15m_symbols()
    sym_cache = {}
    for sym in syms_15m:
        if sym == "BTCUSDT":
            continue
        rows, _ = p1.load_klines_15m_map(sym)
        if not rows or len(rows) < 200:
            continue
        arr = np.asarray(rows, dtype=np.float64)
        ts = arr[:, 0].astype(np.int64)
        o, h, l, c, qv = arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4], arr[:, 6]
        n = len(ts)
        cs_qv = np.concatenate(([0.0], np.cumsum(qv)))
        qv24 = np.zeros(n, dtype=np.float64)
        qv24[96:] = cs_qv[97:] - cs_qv[1 : n - 95]
        prev_c = np.concatenate(([c[0]], c[:-1]))
        tr = np.maximum(h - l, np.maximum(np.abs(h - prev_c), np.abs(l - prev_c)))
        cs_tr = np.concatenate(([0.0], np.cumsum(tr)))
        atr14 = np.zeros(n, dtype=np.float64)
        atr14[14:] = (cs_tr[15:] - cs_tr[1 : n - 13]) / 14.0
        ret24 = np.zeros(n, dtype=np.float64)
        ret24[96:] = np.divide(c[96:] - c[:-96], c[:-96], out=np.zeros(n - 96), where=c[:-96] > 0) * 100.0
        prev_3_c = np.concatenate((c[:3], c[:-3]))
        fts, fpref = p1.load_funding(sym)
        fr_bps = p11.latest_funding_bps_vec(fts, fpref, ts)
        sym_cache[sym] = (rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref)

    # 2. Reconstruct exact sealed V10C-0 pool
    _, tr_s4_base = p16.scan_s4_1m_q5_with_makertp(sym_cache)

    df_enr = pd.read_csv(ENRICHED_CSV)
    df_m0 = df_enr[(df_enr["side"] == "LONG") | ((df_enr["side"] == "SQ_BLEED") & (df_enr["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_m0["is_deep_flush"] = ((df_m0["btc4h"] < -5.0) | (df_m0["btc24"] < -8.0)).astype(int)
    df_m0 = p6.enrich_stagnation_exits(df_m0)

    df_raw = pd.read_csv(CSV_PATH)
    df_raw["qv24_usd"] = 10.0 ** df_raw["qv24Log"]
    df_raw["is_btc_flush"] = ((df_raw["btc4h"] < -3.0) | (df_raw["btc24"] < -6.0)).astype(int)
    df_raw["is_deep_flush"] = ((df_raw["btc4h"] < -5.0) | (df_raw["btc24"] < -8.0)).astype(int)
    df_labeled = p7.label_triple_barrier_all(df_raw)

    oos_l_poker, _ = p7.walk_forward_poker_longs(df_labeled[df_labeled["side"] == "LONG"].reset_index(drop=True))
    oos_sq_poker = p7.walk_forward_poker_sq(df_labeled[df_labeled["side"] == "SQ_BLEED"].reset_index(drop=True))
    l_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_l_poker.itertuples()}
    sq_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_sq_poker.itertuples()}

    df_c3m2 = df_m0.copy()
    raw_z = np.array([
        l_z_map.get((r.sym, int(r.ts)), 0.0) if r.side == "LONG" else sq_z_map.get((r.sym, int(r.ts)), 0.0)
        for r in df_c3m2.itertuples()
    ], dtype=np.float64)
    df_c3m2["poker_z_raw"] = raw_z
    overlay_mult = np.ones(len(df_c3m2), dtype=np.float64)
    z_centered = np.zeros(len(df_c3m2), dtype=np.float64)
    for i, r in enumerate(df_c3m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_c3m2[(df_c3m2["side"] == "LONG") & (df_c3m2["ym"] < r.ym)]["poker_z_raw"].values
            zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8) if len(prev_vals) >= 15 else 0.0
            z_centered[i] = zc
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            z_centered[i] = raw_z[i]
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_c3m2["poker_z_centered"] = z_centered
    df_c3m2["poker_overlay_mult"] = overlay_mult
    p16.enrich_ex1_and_makertp_for_pool(df_c3m2)

    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0

    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    yms_59 = {}
    for c in ss_oos:
        tc = int(c["eTs"])
        s = yms_59.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_59 = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_59.items()}
    fund_59 = {sym: p1.load_funding(sym) for sym in yms_59}
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_59_1, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=True)

    raw_fs = json.load(open(CAND_FLIPS_SL_PATH))
    yms_fs = {}
    for c in raw_fs["flipShort"] + raw_fs["strongLong"]:
        tc = int(c["eTs"])
        s = yms_fs.setdefault(c["sym"], set())
        for d_h in (0, 24, 56):
            s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_fs = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_fs.items()}
    fund_fs = {sym: p17.load_funding_merged(sym) for sym in yms_fs}
    flips_q5, _ = p19.sim_1m_long_limit_audit(raw_fs["flipShort"], bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0)
    flips_q5_d1, _ = p19.sim_1m_long_limit_audit(raw_fs["flipShort"], bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)
    sl48_q5, _ = p19.sim_1m_long_limit_audit(raw_fs["strongLong"], bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0)
    sl48_q5_d1, _ = p19.sim_1m_long_limit_audit(raw_fs["strongLong"], bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)

    # 3. Build canonical OOS events across REAL / STRESS / BRUTAL / D1+120b + pre-OOS training rows
    ev_real = build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "REAL")
    ev_str = build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "STRESS")
    ev_bru = build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL")
    ev_d1 = build_master_oos_events(
        df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL",
        delayed=True, tr_59_1=tr_59_1, flips_q5_d1=flips_q5_d1, sl48_q5_d1=sl48_q5_d1
    )
    pre_rows = build_pre_oos_training_rows(df_labeled, raw59, sym_cache, btc_ctx)
    print(f"Built {len(ev_str)} OOS candidate events + {len(pre_rows)} pre-OOS warm-start rows.")

    # 4. Fit all 5 strictly causal walk-forward ML models (`ym < m`)
    ml_maps, ml_diag = fit_walk_forward_models(ev_str, pre_rows)
    print("\n=== WALK-FORWARD ML DIAGNOSTICS ===")
    print(f"  MI-2 (6-Leg Microstructure Ridge+GBDT): Top-half avg ret = {ml_diag['mi2_top_half_avg_ret']:+.2f}% vs Bot-half = {ml_diag['mi2_bot_half_avg_ret']:+.2f}%")
    print(f"  MI-3 (Short Tail-Risk L2-Logistic):     Hi-P(win) avg ret = {ml_diag['mi3_hi_pwin_avg_ret']:+.2f}% vs Lo-P(win) = {ml_diag['mi3_lo_pwin_avg_ret']:+.2f}%")
    print(f"  MI-4 (Final-Fold Empirical-Bayes Kelly): {ml_diag['mi4_final_kelly_weights']}")
    print(f"  FLAT Placebo Mean Multipliers:          {ml_diag['flat_means']}")

    # 5. Evaluate Control + 5 ML Models + 10 Anti-Illusion Placebos (FLAT & INV) across 20 seeds
    specs = [("V10C-0: Sealed v10-C (Control)", None, 1.0, "BASE", None)]
    for tag, desc in [
        ("MI-1", "Wide Asymmetric Poker-8 Kelly [0.55x..1.65x]"),
        ("MI-2", "6-Leg Microstructure ML (Ridge + Depth2-GBDT)"),
        ("MI-3", "Short Tail-Risk L2-Logistic (SQ_BLEED + S4)"),
        ("MI-4", "Empirical-Bayes Fractional-Kelly Leg Allocator"),
        ("MI-5", "Stacked Meta-Engine (MI-1 + MI-2 + MI-4)"),
    ]:
        mmap, imap, fmean = ml_maps[tag]
        specs.append((f"{tag}: {desc}", mmap, 1.0, "CAND", tag))
        specs.append((f"{tag}-FLAT: Constant {fmean:.3f}x Placebo", None, fmean, "FLAT", tag))
        specs.append((f"{tag}-INV: Inverted Score Placebo", imap, 1.0, "INV", tag))

    results = []
    base_mc_str = base_mc_calm = base_mc_bru = None
    by_name = {}

    for name, mmap, fmult, kind, group in specs:
        rr = run_v10c_portfolio_sim(ev_real, grid, mult_map=mmap, flat_mult=fmult, seed=123)
        rs = run_v10c_portfolio_sim(ev_str,  grid, mult_map=mmap, flat_mult=fmult, seed=123)
        rb = run_v10c_portfolio_sim(ev_bru,  grid, mult_map=mmap, flat_mult=fmult, seed=123)
        rd = run_v10c_portfolio_sim(ev_d1,   grid, mult_map=mmap, flat_mult=fmult, seed=123)
        n1 = run_v10c_portfolio_sim(ev_str,  grid, mult_map=mmap, flat_mult=fmult, drop_months=[rs["top_months"][0][0]], seed=123)
        n3 = run_v10c_portfolio_sim(ev_str,  grid, mult_map=mmap, flat_mult=fmult, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10c_portfolio_sim(ev_str, grid, mult_map=mmap, flat_mult=fmult, seed=sd)
            b_i = run_v10c_portfolio_sim(ev_bru, grid, mult_map=mmap, flat_mult=fmult, seed=sd)
            mc_str.append(s_i["net_pct"])
            mc_dd.append(s_i["max_dd"])
            mc_calm.append(s_i["calmar"])
            mc_bru.append(b_i["net_pct"])

        if base_mc_str is None:
            base_mc_str, base_mc_calm, base_mc_bru = mc_str, mc_calm, mc_bru
            w_str = w_calm = w_bru = None
        else:
            w_str = sum(1 for a, b in zip(mc_str, base_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, base_mc_calm) if a > b)
            w_bru = sum(1 for a, b in zip(mc_bru, base_mc_bru) if a > b)

        rec = {
            "name": name, "kind": kind, "group": group,
            "REAL": rr, "STRESS": rs, "BRUTAL": rb, "D1_120b": rd, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_med": round(float(np.median(mc_str)), 1),
                "dd_med": round(float(np.median(mc_dd)), 2),
                "dd_max": round(float(np.max(mc_dd)), 2),
                "calm_med": round(float(np.median(mc_calm)), 2),
                "bru_med": round(float(np.median(mc_bru)), 1),
                "wins_str": w_str, "wins_calm": w_calm, "wins_bru": w_bru,
            },
            "gate_pass": False,
            "beats_flat": None,
            "beats_inv": None,
        }
        results.append(rec)
        by_name[name] = (rec, mmap, fmult)

    # Evaluate strict anti-illusion + 20-seed gates on the 5 candidates
    passing = []
    for r in results:
        if r["kind"] != "CAND":
            continue
        g = r["group"]
        r_flat = next(x for x in results if x["group"] == g and x["kind"] == "FLAT")
        r_inv = next(x for x in results if x["group"] == g and x["kind"] == "INV")
        beats_flat = bool(
            r["MC20"]["calm_med"] > r_flat["MC20"]["calm_med"]
            and r["MC20"]["str_med"] > r_flat["MC20"]["str_med"]
        )
        beats_inv = bool(
            r["MC20"]["calm_med"] > r_inv["MC20"]["calm_med"]
            and r["MC20"]["str_med"] > r_inv["MC20"]["str_med"]
        )
        r["beats_flat"] = beats_flat
        r["beats_inv"] = beats_inv
        r["gate_pass"] = bool(
            r["MC20"]["wins_calm"] == 20
            and r["MC20"]["wins_str"] >= 18
            and r["MC20"]["wins_bru"] >= 18
            and beats_flat
            and beats_inv
            and r["D1_120b"]["net_pct"] > 0.0
            and r["No3C"]["net_pct"] > 0.0
            and r["No1M"]["net_pct"] > 0.0
        )
        if r["gate_pass"]:
            passing.append(r)

    print("\n=== PART 25 PORTFOLIO MATRIX & ANTI-ILLUSION PLACEBOS (`seed=123` & MC20 `100..119`) ===")
    print(f"{'Model / Placebo':48s} | {'Gate':5s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1+120':7s} | {'No3C':7s} | {'MC20 (S/C/B)':13s} | {'Placebos'}")
    print("-" * 136)
    for r in results:
        rs, rb, rd, n3, m = r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        if r["kind"] == "BASE":
            gp, pl = "BASE", "--"
        elif r["kind"] == "CAND":
            gp = "PASS" if r["gate_pass"] else "FAIL"
            pl = f"F:{'OK' if r['beats_flat'] else 'NO'} I:{'OK' if r['beats_inv'] else 'NO'}"
        else:
            gp, pl = r["kind"], "--"
        vs = "BASE" if m["wins_str"] is None else f"{m['wins_str']:2d}/{m['wins_calm']:2d}/{m['wins_bru']:2d}"
        print(f"{r['name']:48s} | {gp:5s} | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}% | {vs:13s} | {pl}")

    # 6. 2,000-Trial Moving Block Bootstrap on V10C-0 + top surviving candidate(s) (or best candidate for autopsy)
    mbb_targets = ["V10C-0: Sealed v10-C (Control)"]
    if passing:
        for p in sorted(passing, key=lambda x: x["MC20"]["calm_med"], reverse=True)[:2]:
            mbb_targets.append(p["name"])
    else:
        best_c = sorted([r for r in results if r["kind"] == "CAND"], key=lambda x: x["MC20"]["calm_med"], reverse=True)[0]
        mbb_targets.append(best_c["name"])

    mbb_out = {}
    print("\n=== 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===")
    print(f"{'Candidate':48s} | {'Tier/Blk':10s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 138)
    for cname in mbb_targets:
        _, mmap, fmult = by_name[cname]
        mbb_out[cname] = {}
        for regime, ev_set in [("STRESS", ev_str), ("BRUTAL", ev_bru)]:
            res = run_v10c_portfolio_sim(ev_set, grid, mult_map=mmap, flat_mult=fmult, seed=123, return_dr=True)
            dr = res["dr"]
            mbb_out[cname][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)
                mbb_out[cname][regime][f"B{bsz}"] = b
                print(
                    f"{cname:48s} | {regime:6s} {bsz:2d}d | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | "
                    f"{b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%"
                )

    with open(OUT_JSON, "w") as f:
        json.dump({"ml_diag": ml_diag, "results": results, "mbb_targets": mbb_targets, "mbb": mbb_out}, f, indent=2)

    verdict = (
        f"{len(passing)}/5 MACHINE INTELLIGENCE MODEL(S) PASSED ALL STRICT ANTI-ILLUSION & 20-SEED GATES"
        if passing else
        "0/5 MACHINE INTELLIGENCE MODELS PASSED — KEEP SEALED `v10-C` (`V10C-0`) UNCHANGED"
    )
    md = [
        "# Red-Team Part 25: High-EV Machine Intelligence Models on Top of Sealed `v10-C` (`V10C-0`)",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, strict walk-forward causality (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding.  ",
        "**Control Anchor (`V10C-0`):** Sealed `v10-C` (6 legs, `N100` net-side cap, `150%` gross cap, `+297.7%` STRESS, `9.71%` MaxDD, `+22.15` Calmar).  ",
        "**Strict Promotion Gate:** `20/20` Calmar wins + `>= 18/20` `STRESS` wins + `>= 18/20` `BRUTAL (120b)` wins over `V10C-0`, beats BOTH its `FLAT` leverage placebo AND `INVERTED` score placebo, plus `D1+120b > 0%`, `Drop Top-3C > 0%`, `Drop Top-1M > 0%`.",
        "",
        "## 1. Walk-Forward Causal ML Signal Diagnostics (`ym < m`)",
        "",
        f"- **`MI-2` (6-Leg Microstructure Ridge + Depth-2 GBDT):** Top-half (`z >= 0`) OOS avg trade return = `{ml_diag['mi2_top_half_avg_ret']:+.2f}%` vs. Bottom-half (`z < 0`) = `{ml_diag['mi2_bot_half_avg_ret']:+.2f}%`.",
        f"- **`MI-3` (Short Tail-Risk L2-Logistic on `SQ_BLEED` + `EUPHORIA_S4`):** High-`P(win)` avg trade return = `{ml_diag['mi3_hi_pwin_avg_ret']:+.2f}%` vs. Low-`P(win)` = `{ml_diag['mi3_lo_pwin_avg_ret']:+.2f}%`.",
        f"- **`MI-4` (Empirical-Bayes Fractional-Kelly Leg Allocator, Final-Fold Weights):** `{json.dumps(ml_diag['mi4_final_kelly_weights'])}`.",
        f"- **FLAT Placebo Mean Multipliers:** `{json.dumps(ml_diag['flat_means'])}`.",
        "",
        "## 2. Full Portfolio Matrix & Anti-Illusion Placebos (`seed=123` & MC20 `100..119`)",
        "",
        "| Model / Placebo | Gate | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-1M` | `Drop Top-3C` | MC20 Med STR / DD / Calm | MC20 Wins (`S`/`C`/`B`) | Placebos (`FLAT`/`INV`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n1, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No1M"], r["No3C"], r["MC20"]
        if r["kind"] == "BASE":
            gp, pl = "**BASE**", "--"
        elif r["kind"] == "CAND":
            gp = "**PASS**" if r["gate_pass"] else "**FAIL**"
            pl = f"F:{'PASS' if r['beats_flat'] else 'FAIL'} / I:{'PASS' if r['beats_inv'] else 'FAIL'}"
        else:
            gp, pl = r["kind"], "--"
        vs = "**BASE**" if m["wins_str"] is None else f"{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_bru']}/20"
        md.append(
            f"| {r['name']} | {gp} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | {rs['calmar']:+.2f} | "
            f"{rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | {n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | "
            f"{m['str_med']:+.1f}% / {m['dd_med']:.2f}% / {m['calm_med']:+.2f} | {vs} | {pl} |"
        )

    md += [
        "",
        "## 3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)",
        "",
        "| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for cname in mbb_targets:
        for regime in ("STRESS", "BRUTAL"):
            for bsz in (5, 10):
                b = mbb_out[cname][regime][f"B{bsz}"]
                md.append(
                    f"| **{cname}** | {regime} `{bsz}d` | {b['prob_profit_pct']:.1f}% | {b['net_p05']:+.1f}% | "
                    f"{b['net_p50']:+.1f}% | {b['net_p95']:+.1f}% | {b['dd_p50']:.1f}% | {b['dd_p95']:.1f}% | "
                    f"{b['dd_p99']:.1f}% | **{b['prob_dd_gt_25_pct']:.2f}%** |"
                )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
