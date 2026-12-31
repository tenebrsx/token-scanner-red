#!/usr/bin/env python3
"""
RED-TEAM PART 3: FLUSH_L Month-Concentration Mitigation on top of H2b Baseline

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Variants tested across 15 unseen OOS months (2025-10 to 2026-12):
  - F0: H2b Control (v8-UP10-SQ + SQ_BLEED prev3_ret_pct > 0.0%)
  - F1: Volatility-Scaled Slot Sizing on FLUSH_L only (clip(causal_med_atr / atrPct, 0.6, 1.3), SQ_BLEED 1.5x)
  - F2: Causal Profit-Lock Guard on FLUSH_L (once 15m close >= +10% gain, ratchet SL -> +2.0% for next bar+)
  - F3: BTC Flush Severity Tiering on FLUSH_L (0.75x mild flush vs 1.25x deep capitulation: btc4h<-5 or btc24<-8)
"""

import os
import sys
import json
import math
import time
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
RAW_CSV = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
OUT_JSON = os.path.join(OUT_DIR, "flush_concentration_results.json")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
load_klines_15m_map = p1.load_klines_15m_map
load_funding = p1.load_funding
fsum = p1.fsum
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS


def compute_causal_atr_medians(df_h2b: pd.DataFrame) -> dict:
    """
    Compute strictly causal expanding median `atrPct` for FLUSH_L per OOS month `ym`:
      - Seeded with pre-OOS months (2025-07..2025-09) from `dataset_18m_v5.csv`
      - For each OOS month `ym`, uses ONLY FLUSH_L observations with `month < ym` (zero lookahead).
    """
    raw = pd.read_csv(RAW_CSV, usecols=["ym", "side", "btc4h", "btc24", "atrPct"])
    raw["is_btc_flush"] = ((raw["btc4h"] < -3.0) | (raw["btc24"] < -6.0)).astype(int)
    pre_fl = raw[(raw["side"] == "LONG") & (raw["is_btc_flush"] == 1) & (raw["ym"] < "2025-10")]["atrPct"].dropna().to_numpy(dtype=np.float64)
    pre_med = float(np.median(pre_fl)) if len(pre_fl) > 0 else 2.0

    fl_oos = df_h2b[df_h2b["side"] == "LONG"]
    months = sorted(fl_oos["ym"].unique())
    med_by_ym = {}
    for ym in months:
        hist_oos = fl_oos[fl_oos["ym"] < ym]["atrPct"].dropna().to_numpy(dtype=np.float64)
        combined = np.concatenate([pre_fl, hist_oos]) if len(hist_oos) > 0 else pre_fl
        med_by_ym[ym] = float(np.median(combined)) if len(combined) > 0 else pre_med
    return med_by_ym, round(pre_med, 4), int(len(pre_fl))


def sim_flush_profit_lock(rows, fts, fpref, e_idx: int, sl: float = 0.12, tp: float = 0.25, max_h: int = 48, arm_gain: float = 0.10, lock_gain: float = 0.02):
    """
    Strictly causal 15m profit-lock simulation for FLUSH_L (zero intra-bar lookahead):
      - Initial SL = e_px * (1 - sl), TP = e_px * (1 + tp).
      - On every bar `f` (starting at entry bar `e_idx`):
          1. Check active `stop_px` (frozen from bar f-1 close) against `bar[f].low`.
             If hit: exit at `min(stop_px, open) * 0.996` (40 bps stop slippage even on profit-lock).
          2. Check TP against `bar[f].high`.
          3. ONLY AFTER SL & TP checks pass: if not armed and `(close - e_px) / e_px >= arm_gain`,
             arm profit-lock -> `stop_px = e_px * (1 + lock_gain)` effective on bar `f + 1` onward.
    Returns (ret_40b, exit_bars, exit_reason, armed_flag).
    """
    n = len(rows)
    if e_idx < 0 or e_idx >= n:
        return None
    e_px = rows[e_idx][1]
    if not (e_px > 0):
        return None
    e_ts = rows[e_idx][0]
    stop_px = e_px * (1.0 - sl)
    tp_px = e_px * (1.0 + tp)
    max_bars = max_h * 4
    armed = False

    for f in range(max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if l <= stop_px:
            f_acc = -fsum(fts, fpref, e_ts, bt) * 100.0
            xp = min(stop_px, o) * 0.996
            r = max(-100.0, ((xp - e_px) / e_px) * 100.0 + f_acc - 0.40)
            return r, f + 1, ("LOCK_SL" if armed else "SL"), armed
        if h >= tp_px:
            f_acc = -fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc - 0.40, f + 1, "TP", armed
        # Strictly causal ratchet AFTER bar f's SL/TP checks
        if not armed and ((c - e_px) / e_px) >= arm_gain:
            armed = True
            stop_px = e_px * (1.0 + lock_gain)

    last_idx = min(n - 1, e_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = -fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r = max(-100.0, ((cl - e_px) / e_px) * 100.0 + f_end - 0.40)
    return r, last_idx - e_idx + 1, "TIME", armed


def enrich_f2_profit_lock(df: pd.DataFrame) -> pd.DataFrame:
    t0 = time.time()
    fl_syms = sorted(df[df["side"] == "LONG"]["sym"].unique())
    sym_cache = {s: (*load_klines_15m_map(s), *load_funding(s)) for s in fl_syms}

    out = df.copy()
    r_f2_0 = out["ret_none"].to_numpy(dtype=np.float64).copy()
    eb_f2_0 = out["eb_none"].to_numpy(dtype=np.int64).copy()
    r_f2_1 = out["ret_delay1"].to_numpy(dtype=np.float64).copy()
    eb_f2_1 = out["eb_delay1"].to_numpy(dtype=np.int64).copy()
    f2_reason0 = np.array(["NA"] * len(out), dtype=object)
    f2_armed0 = np.zeros(len(out), dtype=np.int64)

    for i, row in enumerate(out.itertuples()):
        if row.side != "LONG":
            continue
        rows, idx_map, fts, fpref = sym_cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        s0 = sim_flush_profit_lock(rows, fts, fpref, k + 1)
        if s0 is not None:
            r_f2_0[i], eb_f2_0[i], f2_reason0[i], armed = s0
            f2_armed0[i] = 1 if armed else 0
        s1 = sim_flush_profit_lock(rows, fts, fpref, k + 2)
        if s1 is not None:
            r_f2_1[i], eb_f2_1[i], _, _ = s1

    out["ret_f2_0"] = r_f2_0
    out["eb_f2_0"] = eb_f2_0
    out["ret_f2_1"] = r_f2_1
    out["eb_f2_1"] = eb_f2_1
    out["f2_reason0"] = f2_reason0
    out["f2_armed0"] = f2_armed0
    print(f"Computed causal F2 profit-lock returns across {len(fl_syms)} FLUSH_L coins in {time.time()-t0:.1f}s")
    return out


def run_sim_variant(
    df_trades: pd.DataFrame,
    fee_bps: float = 40.0,
    ret_col: str = "ret_none",
    eb_col: str = "eb_none",
    fl_mult_col: str = "mult_f0",
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_per_4h: int = 2,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades[np.isfinite(df_trades[ret_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]
    if df_s.empty:
        return {"net_pct": 0.0, "cagr": 0.0, "sharpe": 0.0, "max_dd": 0.0, "calmar": 0.0, "pf": 0.0, "wr": 0.0, "n": 0, "buckets": {}, "top_months": [], "top_coins": [], "m_pnl": {}}

    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - 40.0) / 100.0
    eq = 1000.0
    peak = 1000.0
    max_dd = 0.0
    active = []
    recent_l, recent_s = [], []
    exec_rets = []
    m_pnl, c_pnl = {}, {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": []}
    fl_mults_used = []
    f2_reasons_used = []

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    next_sample_ts = t_min + DAY_MS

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
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            next_sample_ts += DAY_MS
        advance_to(ts)
        if len(active) >= max_slots or any(p["sym"] == row.sym for p in active):
            continue
        if max_per_4h > 0:
            if row.side == "LONG":
                recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
                if len(recent_l) >= max_per_4h:
                    continue
            else:
                recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
                if len(recent_s) >= max_per_4h:
                    continue
        if row.side == "LONG":
            mult = float(getattr(row, fl_mult_col))
            bucket = "FLUSH_L"
            fl_mults_used.append(mult)
            f2_reasons_used.append(getattr(row, "f2_reason0", "NA"))
        else:
            mult = mult_short
            bucket = "SQ_BLEED"
        notional = (eq / max_slots) * mult
        if notional <= 10.0:
            continue
        raw_ret = float(getattr(row, ret_col))
        ret = max(-100.0, raw_ret - fee_delta_pct)
        eb = max(1, int(getattr(row, eb_col)))
        active.append({
            "sym": row.sym, "side": row.side, "bucket": bucket,
            "exit_ts": ts + eb * M15_MS, "notional": notional, "ret": ret, "ym": row.ym
        })
        if row.side == "LONG":
            recent_l.append(ts)
        else:
            recent_s.append(ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (t_max - t_min) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    eq_arr = np.array(daily_eq, dtype=np.float64)
    dr = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    def bstat(xs):
        a = np.array(xs, dtype=np.float64)
        if not len(a):
            return {"n": 0, "wr": 0.0, "avg": 0.0, "pf": 0.0, "be_bps": 0.0}
        bw, bl = a[a > 0], a[a <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else 99.0
        avg = float(a.mean())
        return {"n": len(a), "wr": round(100.0 * len(bw) / len(a), 1), "avg": round(avg, 2), "pf": round(bpf, 2), "be_bps": round(fee_bps + avg * 100.0, 0)}

    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    total_pnl = eq - 1000.0
    top1_share = (top_m[0][1] / total_pnl * 100.0) if (top_m and total_pnl > 0) else 0.0
    top2_share = ((top_m[0][1] + top_m[1][1]) / total_pnl * 100.0) if (len(top_m) >= 2 and total_pnl > 0) else 0.0
    pos_months = sum(1 for v in m_pnl.values() if v > 0)

    return {
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2), "pf": round(pf, 2),
        "wr": round(wr, 1), "n": len(arr),
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "worst_months": [(k, round(v, 1)) for k, v in top_m[-3:]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "top1_m_share_pct": round(top1_share, 1),
        "top2_m_share_pct": round(top2_share, 1),
        "pos_months": pos_months,
        "total_months": len(m_pnl),
        "avg_fl_mult": round(float(np.mean(fl_mults_used)), 3) if fl_mults_used else 1.0,
        "f2_reasons": {k: f2_reasons_used.count(k) for k in ("SL", "LOCK_SL", "TP", "TIME")} if f2_reasons_used else {},
    }


def eval_full(name: str, df_h2b: pd.DataFrame, ret0: str, eb0: str, ret1: str, eb1: str, mult_col: str, f0_mc_nets=None):
    r_real = run_sim_variant(df_h2b, 40.0, ret0, eb0, mult_col, seed=123)
    r_str = run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, seed=123)
    r_bru = run_sim_variant(df_h2b, 120.0, ret0, eb0, mult_col, seed=123)
    r_ext = run_sim_variant(df_h2b, 150.0, ret0, eb0, mult_col, seed=123)
    r_d1s = run_sim_variant(df_h2b, 70.0, ret1, eb1, mult_col, seed=123)
    r_d1b = run_sim_variant(df_h2b, 120.0, ret1, eb1, mult_col, seed=123)

    top1_m = [r_str["top_months"][0][0]] if r_str["top_months"] else []
    top2_m = [x[0] for x in r_str["top_months"][:2]] if len(r_str["top_months"]) >= 2 else top1_m
    top3_c = [x[0] for x in r_str["top_coins"][:3]] if r_str["top_coins"] else []

    r_no1m = run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, drop_months=top1_m, seed=123)
    r_no2m = run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, drop_months=top2_m, seed=123)
    r_no3c = run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, drop_coins=top3_c, seed=123)

    r_h1 = run_sim_variant(df_h2b[df_h2b["ym"] <= "2026-05"], 70.0, ret0, eb0, mult_col, seed=123)
    r_h2 = run_sim_variant(df_h2b[df_h2b["ym"] > "2026-05"], 70.0, ret0, eb0, mult_col, seed=123)

    # 20-seed Monte Carlo (seeds 100..119)
    mc_nets, mc_pfs, mc_dds, mc_no1m = [], [], [], []
    for sd in range(100, 120):
        rs = run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, seed=sd)
        mc_nets.append(rs["net_pct"])
        mc_pfs.append(rs["pf"])
        mc_dds.append(rs["max_dd"])
        t1 = [rs["top_months"][0][0]] if rs["top_months"] else []
        mc_no1m.append(run_sim_variant(df_h2b, 70.0, ret0, eb0, mult_col, drop_months=t1, seed=sd)["net_pct"])

    beats_f0 = sum(1 for a, b in zip(mc_nets, f0_mc_nets) if a > b) if f0_mc_nets is not None else None
    mc = {
        "net_min_med_max": [round(float(np.min(mc_nets)), 1), round(float(np.median(mc_nets)), 1), round(float(np.max(mc_nets)), 1)],
        "pf_min_med_max": [round(float(np.min(mc_pfs)), 2), round(float(np.median(mc_pfs)), 2), round(float(np.max(mc_pfs)), 2)],
        "dd_min_med_max": [round(float(np.min(mc_dds)), 1), round(float(np.median(mc_dds)), 1), round(float(np.max(mc_dds)), 1)],
        "no1m_med": round(float(np.median(mc_no1m)), 1),
        "beats_f0_seeds": beats_f0,
        "raw_nets": mc_nets,
    }
    return {
        "name": name,
        "REAL": r_real, "STRESS": r_str, "BRUTAL_120b": r_bru, "EXTREME_150b": r_ext,
        "DELAY1_STR": r_d1s, "DELAY1_120b": r_d1b,
        "DROP_TOP1M": r_no1m, "DROP_TOP2M": r_no2m, "DROP_TOP3C": r_no3c,
        "H1": r_h1, "H2": r_h2, "MC20": mc,
    }


def main():
    df = pd.read_csv(ENRICHED_CSV)
    # Exact H2b baseline pool
    df_h2b = df[(df["side"] == "LONG") | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)

    # Causal ATR medians for F1
    med_by_ym, pre_med, pre_n = compute_causal_atr_medians(df_h2b)
    df_h2b["causal_med_atr"] = df_h2b["ym"].map(med_by_ym).fillna(pre_med)
    df_h2b["mult_f0"] = 1.0
    atr_safe = np.maximum(0.25, pd.to_numeric(df_h2b["atrPct"], errors="coerce").fillna(pre_med).to_numpy(dtype=np.float64))
    df_h2b["mult_f1"] = np.clip(df_h2b["causal_med_atr"].to_numpy(dtype=np.float64) / atr_safe, 0.6, 1.3)

    # F3 BTC Flush Severity Tiering: deep capitulation (btc4h < -5% or btc24 < -8%) -> 1.25x, mild -> 0.75x
    is_deep = (df_h2b["btc4h"] < -5.0) | (df_h2b["btc24"] < -8.0)
    df_h2b["is_deep_flush"] = is_deep.astype(int)
    df_h2b["mult_f3"] = np.where(is_deep, 1.25, 0.75)

    # F2 Causal Profit-Lock on FLUSH_L
    df_h2b = enrich_f2_profit_lock(df_h2b)

    # Diagnostics on F3 tiers & F1 multipliers & F2 lock mechanics (raw FLUSH_L pool)
    fl_only = df_h2b[df_h2b["side"] == "LONG"]
    mild = fl_only[fl_only["is_deep_flush"] == 0]
    deep = fl_only[fl_only["is_deep_flush"] == 1]
    tier_diag = {
        "mild": {"n": int(len(mild)), "real_avg": round(float(mild["ret_none"].mean()), 2), "str_avg": round(float((mild["ret_none"] - 0.30).mean()), 2), "wr": round(float((mild["ret_none"] > 0).mean() * 100.0), 1)},
        "deep": {"n": int(len(deep)), "real_avg": round(float(deep["ret_none"].mean()), 2), "str_avg": round(float((deep["ret_none"] - 0.30).mean()), 2), "wr": round(float((deep["ret_none"] > 0).mean() * 100.0), 1)},
        "f1_pre_oos_med_atr": pre_med,
        "f1_pre_oos_n": pre_n,
        "f1_mult_p10_med_p90": [round(float(x), 3) for x in np.percentile(fl_only["mult_f1"], [10, 50, 90])],
        "f2_raw_armed_n": int(fl_only["f2_armed0"].sum()),
        "f2_raw_total_n": int(len(fl_only)),
        "f2_raw_reasons": {k: int((fl_only["f2_reason0"] == k).sum()) for k in ("SL", "LOCK_SL", "TP", "TIME")},
        "f2_raw_real_avg_diff": round(float(fl_only["ret_f2_0"].mean() - fl_only["ret_none"].mean()), 2),
    }

    # Evaluate F0 first to get 20-seed reference
    f0 = eval_full("F0: H2b Control", df_h2b, "ret_none", "eb_none", "ret_delay1", "eb_delay1", "mult_f0")
    f0_nets = f0["MC20"]["raw_nets"]
    f1 = eval_full("F1: FLUSH_L Vol-Scaled [0.6-1.3x]", df_h2b, "ret_none", "eb_none", "ret_delay1", "eb_delay1", "mult_f1", f0_nets)
    f2 = eval_full("F2: FLUSH_L Profit-Lock (+10%->+2%)", df_h2b, "ret_f2_0", "eb_f2_0", "ret_f2_1", "eb_f2_1", "mult_f0", f0_nets)
    f3 = eval_full("F3: BTC Flush Severity (0.75/1.25x)", df_h2b, "ret_none", "eb_none", "ret_delay1", "eb_delay1", "mult_f3", f0_nets)

    variants = [f0, f1, f2, f3]

    print("\n=== FLUSH_L CONCENTRATION MECHANISM DIAGNOSTICS (RAW FLUSH_L POOL N=1169) ===")
    print(f"  F1 Causal ATR: pre-OOS med={tier_diag['f1_pre_oos_med_atr']}% (n={tier_diag['f1_pre_oos_n']}) | FL mult p10/med/p90={tier_diag['f1_mult_p10_med_p90']}")
    print(f"  F2 Profit-Lock: armed={tier_diag['f2_raw_armed_n']}/{tier_diag['f2_raw_total_n']} ({tier_diag['f2_raw_armed_n']/tier_diag['f2_raw_total_n']*100:.1f}%) | reasons={tier_diag['f2_raw_reasons']} | raw avg diff={tier_diag['f2_raw_real_avg_diff']:+.2f}%")
    print(f"  F3 Severity Tiers: Mild (0.75x) n={tier_diag['mild']['n']} STR={tier_diag['mild']['str_avg']:+.2f}% WR={tier_diag['mild']['wr']:.1f}% | Deep (1.25x) n={tier_diag['deep']['n']} STR={tier_diag['deep']['str_avg']:+.2f}% WR={tier_diag['deep']['wr']:.1f}%")

    print("\n=== PORTFOLIO TABLE (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':36s} | {'REAL':7s} | {'STR%':7s} | {'DD%':5s} | {'Calm':5s} | {'PF':4s} | {'120b':7s} | {'D1+120':7s} | {'No1M':6s} | {'No2M':6s} | {'No3C':6s} | {'Top1%':5s}")
    print("-" * 124)
    for v in variants:
        r, s, b, d1b, n1, n2, n3 = v["REAL"], v["STRESS"], v["BRUTAL_120b"], v["DELAY1_120b"], v["DROP_TOP1M"], v["DROP_TOP2M"], v["DROP_TOP3C"]
        print(f"{v['name']:36s} | {r['net_pct']:+6.1f}% | {s['net_pct']:+6.1f}% | {s['max_dd']:4.1f}% | {s['calmar']:+5.2f} | {s['pf']:4.2f} | {b['net_pct']:+6.1f}% | {d1b['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n2['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}% | {s['top1_m_share_pct']:4.1f}%")

    print("\n=== H1 vs H2 TEMPORAL SPLIT & 20-SEED MONTE CARLO (STRESS 70b) ===")
    print(f"{'Variant':36s} | {'H1 STR':13s} | {'H2 STR':13s} | {'MC20 Med':8s} | {'MC20 DD':7s} | {'MC20 PF':7s} | {'No1M Med':8s} | {'vs F0':6s}")
    print("-" * 114)
    for v in variants:
        h1, h2, mc = v["H1"], v["H2"], v["MC20"]
        vs = f"{mc['beats_f0_seeds']}/20" if mc["beats_f0_seeds"] is not None else "BASE"
        print(f"{v['name']:36s} | {h1['net_pct']:+5.1f}% ({h1['pf']:.2f}) | {h2['net_pct']:+5.1f}% ({h2['pf']:.2f}) | {mc['net_min_med_max'][1]:+6.1f}%  | {mc['dd_min_med_max'][1]:5.1f}%  | {mc['pf_min_med_max'][1]:5.2f}   | {mc['no1m_med']:+6.1f}%  | {vs:6s}")

    print("\n=== PER-BUCKET STRESS (70b) & FLUSH_L MECHANIC STATS ===")
    for v in variants:
        fl = v["STRESS"]["buckets"]["FLUSH_L"]
        sq = v["STRESS"]["buckets"]["SQ_BLEED"]
        print(f"  {v['name']:36s} | FL: n={fl['n']:3d} WR={fl['wr']:4.1f}% PF={fl['pf']:.2f} BE={fl['be_bps']:3.0f}b avgMult={v['STRESS']['avg_fl_mult']:.3f} | SQ: n={sq['n']:3d} PF={sq['pf']:.2f} BE={sq['be_bps']:3.0f}b | PosM={v['STRESS']['pos_months']}/{v['STRESS']['total_months']}")
        if "F2" in v["name"]:
            print(f"    -> F2 Executed FLUSH_L exit reasons (seed=123): {v['STRESS']['f2_reasons']}")

    # Strip raw_nets before saving compact JSON
    save_obj = {"tier_diag": tier_diag, "variants": []}
    for v in variants:
        vc = dict(v)
        vc["MC20"] = {k: val for k, val in v["MC20"].items() if k != "raw_nets"}
        save_obj["variants"].append(vc)
    with open(OUT_JSON, "w") as f:
        json.dump(save_obj, f, indent=2)
    print(f"\nSaved -> {OUT_JSON}")


if __name__ == "__main__":
    main()
