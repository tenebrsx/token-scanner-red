#!/usr/bin/env python3
"""
RED-TEAM PART 9: Hybrid 1m-Bar Execution Alpha (EX0, EX1, EX2, EX3)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Tests 3 strictly causal 1m-bar hybrid execution policies on top of our locked `v9-UNIFIED-C3M2`
champion (`390` trades, zero new entry signals, `#59 INV8H` untouched at `-0.50 * ATR`):
  - EX0: Locked `v9-UNIFIED-C3M2` Taker Control (+174.8% REAL / +135.7% STRESS, 11.95% MaxDD, +8.70 Calmar, +78.8% 120b)
  - EX1: 3-Minute Post-Only Top-of-Book Chase (0.00 * ATR, bar[t+1..t+3]) -> Taker Fallback at bar[t+4].open
  - EX2: 15-Minute 0.15 * ATR Adverse-Wick Catcher (bar[t+1..t+15]) -> Taker Fallback at bar[t+16].open (cancel if SL/TP hit)
  - EX3: 50/50 Split Tranche — Immediate 50% Taker at bar[t+1].open + 50% 15m 0.20 * ATR Maker Limit (cancel unfilled 50%)

Fee schedules:
  - Maker-entry RT fee: 25b REAL / 45b STRESS / 85b BRUTAL
  - Taker-entry RT fee: 40b REAL / 70b STRESS / 120b BRUTAL
  - #59 INV8H (untouched): 25b REAL / 50b STRESS / 120b BRUTAL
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
OUT_JSON = os.path.join(OUT_DIR, "exec_hybrid_results.json")
OUT_MD = os.path.join(OUT_DIR, "EXEC_HYBRID_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()

M1_MS = p1.M1_MS
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS

FEE_SCHED = {
    "REAL":   {"maker": 25.0, "taker": 40.0,  "inv59": 25.0},
    "STRESS": {"maker": 45.0, "taker": 70.0,  "inv59": 50.0},
    "BRUTAL": {"maker": 85.0, "taker": 120.0, "inv59": 120.0},
}


def sim_from_entry_0b(
    rows_15m,
    fts,
    fpref,
    e_ts: int,
    e_px: float,
    first_15m_idx: int,
    rem_1m_bars,
    is_long: bool,
    sl: float,
    tp: float,
    max_h: int,
    stag_thresh_pct: float = 3.0,
    check_fill_bar_sl: bool = False,
    fill_bar=None,
    orig_k_plus_1_idx: int = None,
):
    """
    Strictly causal trade simulation returning `(raw_ret_0b, exit_bars_15m, reason)` with ZERO fee deducted.
    1. If `check_fill_bar_sl` is True, checks SL on the fill 1m bar strictly after touch (using `ref_o = e_px`).
    2. Checks any remaining 1m bars inside the entry 15m candle before `rows_15m[first_15m_idx]`.
    3. Continues on closed 15m bars from `first_15m_idx` up to `max_h * 4` bars from signal entry,
       applying the exact `v9-UNIFIED-C3M2` 50%-max-hold causal stagnation exit (`< +3.0%`).
    """
    if not (e_px > 0):
        return None
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    max_bars = max_h * 4
    half_bars = max_bars // 2
    base_k1 = orig_k_plus_1_idx if orig_k_plus_1_idx is not None else first_15m_idx

    # 1. Conservative fill-bar SL check (strictly after limit touch -> worst-case same-minute stop)
    if check_fill_bar_sl and fill_bar is not None:
        bt = int(fill_bar[0])
        h, l = float(fill_bar[2]), float(fill_bar[3])
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = stop_px * (0.996 if is_long else 1.004)
            r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
            return r0, 1, "SL_FILLBAR"

    # 2. Remaining 1m bars inside the entry 15m candle (strictly before `rows_15m[first_15m_idx]`)
    for b in rem_1m_bars:
        bt = int(b[0])
        o, h, l = float(b[1]), float(b[2]), float(b[3])
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
            return r0, 1, "SL_1M"
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc, 1, "TP_1M"

    # 3. 15m candle loop matching `sim_market_stagnation`
    n = len(rows_15m)
    end_idx = min(n, base_k1 + max_bars)
    for idx in range(first_15m_idx, end_idx):
        bt, o, h, l, c, _, _ = rows_15m[idx]
        bars_held = idx - base_k1 + 1
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
            return r0, max(1, bars_held), "SL"
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc, max(1, bars_held), "TP"
        if bars_held == half_bars:
            unr = (((c - e_px) if is_long else (e_px - c)) / e_px) * 100.0
            if unr < stag_thresh_pct:
                f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
                r0 = max(-100.0, unr + f_acc)
                return r0, max(1, bars_held), "STAG"

    last_idx = max(first_15m_idx, end_idx - 1)
    if last_idx >= n:
        last_idx = n - 1
    bt, _, _, _, cl, _, _ = rows_15m[last_idx]
    f_end = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r0 = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end)
    return r0, max(1, last_idx - base_k1 + 1), "TIME"


def sim_hybrid_policy_1m(
    policy: str,
    rows_15m,
    k: int,
    m1_bars,
    m1_idx_map,
    fts,
    fpref,
    is_long: bool,
    atr_frac: float,
    sl: float,
    tp: float,
    max_h: int,
    base_ret_40b: float,
    base_eb: int,
):
    """
    Strictly causal 1m-bar hybrid execution for EX1, EX2, EX3.
    Returns dict:
      - active: bool (False only if EX2 cancelled due to SL/TP hit during 15m wait)
      - status: 'MAKER' | 'TAKER_FB' | 'SPLIT_FULL' | 'SPLIT_HALF' | 'CANCELLED' | 'NO_1M_FALLBACK'
      - r0_t1: raw 0-bps return of tranche 1 (or single fill)
      - is_maker_t1: bool
      - w_t1: weight of tranche 1 (1.0 for EX1/EX2; 0.5 for EX3)
      - r0_t2: raw 0-bps return of tranche 2 (only EX3 SPLIT_FULL)
      - is_maker_t2: bool (True for EX3 T2)
      - w_t2: weight of tranche 2 (0.5 if filled, else 0.0)
      - eb: exit bars in 15m units
      - price_imp_bps: entry price improvement vs market `rows_15m[k+1].open` (+ = better fill)
    """
    k1 = k + 1
    if k1 >= len(rows_15m):
        return None
    sig_close = rows_15m[k][4]
    mkt_open = rows_15m[k1][1]
    t0 = int(rows_15m[k1][0])  # exact openTime of bar[t+1] (signal bar closeTime)
    base_r0 = base_ret_40b + 0.40  # recover exact 0-bps raw return of EX0

    i0 = m1_idx_map.get(t0) if m1_idx_map else None
    if i0 is None:
        # Missing 1m bars -> conservative fallback to exact EX0 market taker entry
        return {
            "active": True, "status": "NO_1M_FALLBACK",
            "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 1.0,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": base_eb, "price_imp_bps": 0.0,
        }

    # Helper to gather 1m bars strictly between fill_idx+1 and next 15m boundary `t0 + M15_MS`
    def rem_in_first_15m(fill_i):
        out = []
        j = fill_i + 1
        while j < len(m1_bars) and int(m1_bars[j][0]) < t0 + M15_MS:
            out.append(m1_bars[j])
            j += 1
        return out

    if policy == "EX1":
        # 3-minute Post-Only at `sig_close` (`bar[t+1]`..`bar[t+3]`) -> Taker fallback at `bar[t+4].open`
        lim_px = sig_close
        fill_i = None
        for off in range(3):
            j = i0 + off
            if j >= len(m1_bars):
                break
            b = m1_bars[j]
            if int(b[0]) != t0 + off * M1_MS:
                break
            h, l = float(b[2]), float(b[3])
            if (l <= lim_px) if is_long else (h >= lim_px):
                fill_i = j
                break

        if fill_i is not None:
            fb = m1_bars[fill_i]
            res = sim_from_entry_0b(
                rows_15m, fts, fpref, int(fb[0]), lim_px, k + 2, rem_in_first_15m(fill_i),
                is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=True, fill_bar=fb, orig_k_plus_1_idx=k1,
            )
            if res is None:
                return None
            r0, eb, _ = res
            p_imp = (((mkt_open - lim_px) if is_long else (lim_px - mkt_open)) / mkt_open) * 10000.0
            return {
                "active": True, "status": "MAKER",
                "r0_t1": r0, "is_maker_t1": True, "w_t1": 1.0,
                "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
                "eb": eb, "price_imp_bps": p_imp,
            }

        # Unfilled after 3m -> immediate Market Taker at `bar[t+4].open`
        fb_i = i0 + 3
        if fb_i < len(m1_bars) and int(m1_bars[fb_i][0]) == t0 + 3 * M1_MS:
            fb_bar = m1_bars[fb_i]
            e_px = float(fb_bar[1])
            # Include fb_bar itself + remaining 1m bars in the 15m candle
            rem_bars = [fb_bar] + rem_in_first_15m(fb_i)
            res = sim_from_entry_0b(
                rows_15m, fts, fpref, int(fb_bar[0]), e_px, k + 2, rem_bars,
                is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=False, fill_bar=None, orig_k_plus_1_idx=k1,
            )
            if res is None:
                return None
            r0, eb, _ = res
            p_imp = (((mkt_open - e_px) if is_long else (e_px - mkt_open)) / mkt_open) * 10000.0
            return {
                "active": True, "status": "TAKER_FB",
                "r0_t1": r0, "is_maker_t1": False, "w_t1": 1.0,
                "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
                "eb": eb, "price_imp_bps": p_imp,
            }
        return {
            "active": True, "status": "NO_1M_FALLBACK",
            "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 1.0,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": base_eb, "price_imp_bps": 0.0,
        }

    elif policy == "EX2":
        # 15-Minute `0.15 * ATR` adverse-wick catcher (`bar[t+1]`..`bar[t+15]`) -> Taker fallback at `bar[t+16].open`
        # Cancel only if reference SL or TP already triggered during those 15 minutes
        lim_px = sig_close * (1.0 - 0.15 * atr_frac) if is_long else sig_close * (1.0 + 0.15 * atr_frac)
        ref_sl = sig_close * (1.0 - sl) if is_long else sig_close * (1.0 + sl)
        ref_tp = sig_close * (1.0 + tp) if is_long else sig_close * (1.0 - tp)

        fill_i = None
        cancelled = False
        for off in range(15):
            j = i0 + off
            if j >= len(m1_bars):
                break
            b = m1_bars[j]
            if int(b[0]) != t0 + off * M1_MS:
                break
            h, l = float(b[2]), float(b[3])
            # Check fill touch first (adverse limit is strictly inside ref_sl)
            if (l <= lim_px) if is_long else (h >= lim_px):
                fill_i = j
                break
            # If price hit reference TP or SL without filling -> cancel
            if ((h >= ref_tp) or (l <= ref_sl)) if is_long else ((l <= ref_tp) or (h >= ref_sl)):
                cancelled = True
                break

        if cancelled:
            return {
                "active": False, "status": "CANCELLED",
                "r0_t1": 0.0, "is_maker_t1": False, "w_t1": 0.0,
                "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
                "eb": 1, "price_imp_bps": 0.0,
            }

        if fill_i is not None:
            fb = m1_bars[fill_i]
            res = sim_from_entry_0b(
                rows_15m, fts, fpref, int(fb[0]), lim_px, k + 2, rem_in_first_15m(fill_i),
                is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=True, fill_bar=fb, orig_k_plus_1_idx=k1,
            )
            if res is None:
                return None
            r0, eb, _ = res
            p_imp = (((mkt_open - lim_px) if is_long else (lim_px - mkt_open)) / mkt_open) * 10000.0
            return {
                "active": True, "status": "MAKER",
                "r0_t1": r0, "is_maker_t1": True, "w_t1": 1.0,
                "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
                "eb": eb, "price_imp_bps": p_imp,
            }

        # Unfilled after 15m -> Market Taker at `bar[t+16].open` (= `rows_15m[k+2].open`)
        if k + 2 < len(rows_15m):
            e_px = rows_15m[k + 2][1]
            e_ts = int(rows_15m[k + 2][0])
            res = sim_from_entry_0b(
                rows_15m, fts, fpref, e_ts, e_px, k + 2, [],
                is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=False, fill_bar=None, orig_k_plus_1_idx=k1,
            )
            if res is None:
                return None
            r0, eb, _ = res
            p_imp = (((mkt_open - e_px) if is_long else (e_px - mkt_open)) / mkt_open) * 10000.0
            return {
                "active": True, "status": "TAKER_FB",
                "r0_t1": r0, "is_maker_t1": False, "w_t1": 1.0,
                "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
                "eb": eb, "price_imp_bps": p_imp,
            }
        return None

    elif policy == "EX3":
        # 50/50 Split Tranche:
        #   T1 (50%): immediate Market Taker at `bar[t+1].open` (`base_r0`)
        #   T2 (50%): Post-Only Maker Limit at `±0.20 * ATR` for 15m (`bar[t+1]`..`bar[t+15]`)
        #   Cancel unfilled T2 if price runs away without pulling back (or hits T1 SL/TP first).
        lim_px = sig_close * (1.0 - 0.20 * atr_frac) if is_long else sig_close * (1.0 + 0.20 * atr_frac)
        t1_sl = mkt_open * (1.0 - sl) if is_long else mkt_open * (1.0 + sl)
        t1_tp = mkt_open * (1.0 + tp) if is_long else mkt_open * (1.0 - tp)

        fill_i = None
        for off in range(15):
            j = i0 + off
            if j >= len(m1_bars):
                break
            b = m1_bars[j]
            if int(b[0]) != t0 + off * M1_MS:
                break
            h, l = float(b[2]), float(b[3])
            if (l <= lim_px) if is_long else (h >= lim_px):
                fill_i = j
                break
            if ((h >= t1_tp) or (l <= t1_sl)) if is_long else ((l <= t1_tp) or (h >= t1_sl)):
                break

        if fill_i is not None:
            fb = m1_bars[fill_i]
            res2 = sim_from_entry_0b(
                rows_15m, fts, fpref, int(fb[0]), lim_px, k + 2, rem_in_first_15m(fill_i),
                is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=True, fill_bar=fb, orig_k_plus_1_idx=k1,
            )
            if res2 is not None:
                r0_2, eb_2, _ = res2
                p_imp = 0.5 * (((mkt_open - lim_px) if is_long else (lim_px - mkt_open)) / mkt_open) * 10000.0
                return {
                    "active": True, "status": "SPLIT_FULL",
                    "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 0.5,
                    "r0_t2": r0_2, "is_maker_t2": True, "w_t2": 0.5,
                    "eb": max(base_eb, eb_2), "price_imp_bps": p_imp,
                }

        # Unfilled T2 -> ride T1 at 50% size only
        return {
            "active": True, "status": "SPLIT_HALF",
            "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 0.5,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": base_eb, "price_imp_bps": 0.0,
        }

    return None


def run_unified_exec(
    df_pool: pd.DataFrame,
    trades_59,
    regime: str,
    pol_col: str,
    grid: np.ndarray,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    """
    Exact `v9-UNIFIED-C3M2` portfolio simulator applying per-trade Maker vs Taker fee schedules
    for EX0 / EX1 / EX2 / EX3 under REAL / STRESS / BRUTAL regimes.
    """
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov

        if pol_col == "EX0":
            r0 = float(row.ret_stag0) + 0.40
            net_ret = max(-100.0, r0 - f_taker_pct)
            eb = max(1, int(row.eb_stag0))
            eff_mult = base_mult
            status = "TAKER"
            bps_saved = 0.0
        else:
            info = getattr(row, pol_col)
            if info is None or not info["active"]:
                continue
            w1, w2 = info["w_t1"], info["w_t2"]
            tot_w = w1 + w2
            if tot_w <= 0:
                continue
            r1 = max(-100.0, info["r0_t1"] - (f_maker_pct if info["is_maker_t1"] else f_taker_pct))
            if w2 > 0:
                r2 = max(-100.0, info["r0_t2"] - (f_maker_pct if info["is_maker_t2"] else f_taker_pct))
                net_ret = (w1 * r1 + w2 * r2) / tot_w
            else:
                net_ret = r1
            eff_mult = base_mult * tot_w
            eb = max(1, int(info["eb"]))
            status = info["status"]
            # Bps saved vs EX0 taker (fee savings + entry price improvement)
            fee_saved_bps = (
                (w1 * ((fees["taker"] - fees["maker"]) if info["is_maker_t1"] else 0.0)
                 + w2 * ((fees["taker"] - fees["maker"]) if info["is_maker_t2"] else 0.0)) / tot_w
            )
            bps_saved = fee_saved_bps + info["price_imp_bps"]

        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "ym": row.ym, "mult": eff_mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
            "status": status, "bps_saved": bps_saved,
        })

    for tr in trades_59:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H", "status": "INV8H_MAKER", "bps_saved": 0.0,
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, exec_rets = [], [], [], []
    m_pnl, c_pnl = {}, {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": [], "INV8H": []}
    status_counts = {}
    h2b_bps_saved = []
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0
    max_gross_lev = 0.0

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
        cur_gross = sum(p["notional"] for p in active)
        headroom = max(0.0, 1.50 * eq - cur_gross)
        if notional > headroom + 1e-6:
            notional = headroom
        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "src": ev["src"], "bucket": ev["bucket"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        status_counts[ev["status"]] = status_counts.get(ev["status"], 0) + 1
        if ev["src"] == "H2B_F3":
            h2b_bps_saved.append(ev["bps_saved"])
            if ev["side"] == "LONG":
                recent_l.append(ts)
            else:
                recent_s.append(ts)
        if eq > 0:
            lev = sum(p["notional"] for p in active) / eq
            if lev > max_gross_lev:
                max_gross_lev = lev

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
        "status_counts": status_counts,
        "avg_bps_saved": round(float(np.mean(h2b_bps_saved)), 1) if h2b_bps_saved else 0.0,
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 9: HYBRID 1M-BAR EXECUTION ALPHA (EX0, EX1, EX2, EX3) ===")

    # 1. Reconstruct exact locked `v9-UNIFIED-C3M2` (`EX0`) OOS pool & Poker-8 causal overlay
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
    for i, r in enumerate(df_c3m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_c3m2[(df_c3m2["side"] == "LONG") & (df_c3m2["ym"] < r.ym)]["poker_z_raw"].values
            zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8) if len(prev_vals) >= 15 else 0.0
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_c3m2["poker_overlay_mult"] = overlay_mult

    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))

    # Load #59 INV_8H_LIM_0.5ATR OOS trades (untouched)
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

    # 2. Load 1m bars per symbol (only needed months) & simulate EX1, EX2, EX3
    t_sim = time.time()
    yms_by_sym = {}
    for r in df_c3m2.itertuples():
        s = yms_by_sym.setdefault(r.sym, set())
        s.add(r.ym)
        t_next = int(r.ts) + 2 * HOUR_MS
        s.add(datetime.fromtimestamp(t_next / 1000, tz=timezone.utc).strftime("%Y-%m"))

    n = len(df_c3m2)
    ex1_arr = [None] * n
    ex2_arr = [None] * n
    ex3_arr = [None] * n

    m1_hits, m1_misses = 0, 0
    for sym, grp in df_c3m2.groupby("sym"):
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        fts, fpref = p1.load_funding(sym)
        m1_bars = p1.load_1m_for_59(sym, yms_by_sym[sym])
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        for row in grp.itertuples():
            i = row.Index
            k = idx_15m.get(int(row.ts))
            if k is None or not np.isfinite(row.ret_stag0):
                continue
            is_long = (row.side == "LONG")
            sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
            atr_frac = max(0.002, float(row.atrPct) / 100.0) if np.isfinite(row.atrPct) else 0.018
            base_r40 = float(row.ret_stag0)
            base_eb = int(row.eb_stag0)

            o1 = sim_hybrid_policy_1m("EX1", rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, atr_frac, sl, tp, max_h, base_r40, base_eb)
            o2 = sim_hybrid_policy_1m("EX2", rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, atr_frac, sl, tp, max_h, base_r40, base_eb)
            o3 = sim_hybrid_policy_1m("EX3", rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, atr_frac, sl, tp, max_h, base_r40, base_eb)
            ex1_arr[i], ex2_arr[i], ex3_arr[i] = o1, o2, o3
            if o1 and o1["status"] != "NO_1M_FALLBACK":
                m1_hits += 1
            else:
                m1_misses += 1

    df_c3m2["EX1"] = ex1_arr
    df_c3m2["EX2"] = ex2_arr
    df_c3m2["EX3"] = ex3_arr
    cov_pct = 100.0 * m1_hits / max(1, m1_hits + m1_misses)
    print(f"Simulated EX1/EX2/EX3 across {n} OOS candidates in {time.time()-t_sim:.1f}s (1m coverage: {m1_hits}/{m1_hits+m1_misses} = {cov_pct:.1f}%)")

    # 3. Pool-level execution telemetry
    def pool_telemetry(col_name):
        items = [x for x in df_c3m2[col_name] if x is not None]
        tot = len(items)
        st = {}
        p_imps = []
        for x in items:
            st[x["status"]] = st.get(x["status"], 0) + 1
            if x["active"]:
                p_imps.append(x["price_imp_bps"])
        return {
            "total": tot,
            "status_counts": st,
            "avg_price_imp_bps": round(float(np.mean(p_imps)), 1) if p_imps else 0.0,
        }

    telemetry = {
        "m1_coverage_pct": round(cov_pct, 1),
        "m1_hits": m1_hits,
        "m1_misses": m1_misses,
        "EX1": pool_telemetry("EX1"),
        "EX2": pool_telemetry("EX2"),
        "EX3": pool_telemetry("EX3"),
    }

    # 4. Evaluate EX0, EX1, EX2, EX3 across REAL / STRESS / BRUTAL + Drop Top-1M/3C + 20-seed MC
    variants = [
        ("EX0: v9-UNIFIED-C3M2 Taker Control",        "EX0"),
        ("EX1: 3m Post-Only 0.00*ATR -> Taker FB",    "EX1"),
        ("EX2: 15m Post-Only 0.15*ATR -> Taker FB",   "EX2"),
        ("EX3: 50/50 Split Taker + 15m 0.20*ATR Lim", "EX3"),
    ]

    results = []
    ex0_mc_str = ex0_mc_calm = ex0_mc_120 = None
    ex0_str_a = ex0_calm_a = ex0_120_a = None

    for name, col in variants:
        r_real = run_unified_exec(df_c3m2, tr_59_0, "REAL",   col, grid, seed=123)
        r_str  = run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, seed=123)
        r_bru  = run_unified_exec(df_c3m2, tr_59_0, "BRUTAL", col, grid, seed=123)
        r_no1m = run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, drop_months=[r_str["top_months"][0][0]], seed=123)
        r_no3c = run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, seed=sd)
            rb = run_unified_exec(df_c3m2, tr_59_0, "BRUTAL", col, grid, seed=sd)
            mc_str.append(rs["net_pct"])
            mc_dd.append(rs["max_dd"])
            mc_calm.append(rs["calmar"])
            mc_120.append(rb["net_pct"])

        if ex0_mc_str is None:
            ex0_mc_str, ex0_mc_calm, ex0_mc_120 = mc_str, mc_calm, mc_120
            ex0_str_a, ex0_calm_a, ex0_120_a = r_str["net_pct"], r_str["calmar"], r_bru["net_pct"]
            w_str = w_calm = w_120 = None
            gate_pass = False
        else:
            w_str  = sum(1 for a, b in zip(mc_str, ex0_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, ex0_mc_calm) if a > b)
            w_120  = sum(1 for a, b in zip(mc_120, ex0_mc_120) if a > b)
            gate_pass = bool(
                r_str["net_pct"] > ex0_str_a
                and r_str["calmar"] > ex0_calm_a
                and r_bru["net_pct"] > ex0_120_a
                and r_str["max_dd"] <= 12.5
                and w_str == 20
                and w_calm == 20
                and w_120 == 20
            )

        # Compute executed Maker Fill % & Taker Fallback % on H2B_F3 trades (seed=123 STRESS)
        sc = r_str["status_counts"]
        h2b_n = sum(v for k, v in sc.items() if k != "INV8H_MAKER")
        if col in ("EX1", "EX2"):
            mk_pct = round(100.0 * sc.get("MAKER", 0) / max(1, h2b_n), 1)
            tk_pct = round(100.0 * (sc.get("TAKER_FB", 0) + sc.get("NO_1M_FALLBACK", 0)) / max(1, h2b_n), 1)
        elif col == "EX3":
            mk_pct = round(100.0 * sc.get("SPLIT_FULL", 0) / max(1, h2b_n), 1)
            tk_pct = round(100.0 * (sc.get("SPLIT_HALF", 0) + sc.get("NO_1M_FALLBACK", 0)) / max(1, h2b_n), 1)
        else:
            mk_pct, tk_pct = 0.0, 100.0

        results.append({
            "name": name, "col": col, "gate_pass": gate_pass,
            "maker_fill_pct": mk_pct, "taker_fb_pct": tk_pct,
            "avg_bps_saved_str": r_str["avg_bps_saved"],
            "avg_bps_saved_real": r_real["avg_bps_saved"],
            "REAL": r_real, "STRESS": r_str, "BRUTAL": r_bru, "No1M": r_no1m, "No3C": r_no3c,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_min_med_max": [round(float(np.min(mc_dd)), 2), round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_min_med_max": [round(float(np.min(mc_calm)), 2), round(float(np.median(mc_calm)), 2), round(float(np.max(mc_calm)), 2)],
                "b120_min_med_max": [round(float(np.min(mc_120)), 1), round(float(np.median(mc_120)), 1), round(float(np.max(mc_120)), 1)],
                "wins_str_seeds": w_str, "wins_calm_seeds": w_calm, "wins_120b_seeds": w_120,
            },
        })

    # Console summary
    print("\n=== HYBRID 1M-BAR EXECUTION PORTFOLIO TABLE (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':42s} | {'Gate':4s} | {'N':3s} | {'Mk%':5s} | {'FB%':5s} | {'SavBp':6s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'BRUT':7s} | {'No1M':6s} | {'No3C':6s}")
    print("-" * 150)
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        gp = "BASE" if r["col"] == "EX0" else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:42s} | {gp:4s} | {rs['n']:3d} | {r['maker_fill_pct']:4.1f}% | {r['taker_fb_pct']:4.1f}% | {r['avg_bps_saved_str']:+5.1f} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}%")

    print("\n=== 20-SEED MONTE CARLO DISTRIBUTION (seeds 100..119) ===")
    print(f"{'Variant':42s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm Med':8s} | {'BRUT Med':8s} | {'vs EX0 (STR/Calm/BRUT)':22s}")
    print("-" * 132)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 | {m['wins_calm_seeds']}/20 | {m['wins_120b_seeds']}/20"
        print(f"{r['name']:42s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_min_med_max'][1]:5.2f}% [{m['dd_min_med_max'][2]:5.2f}] | {m['calm_min_med_max'][1]:+6.2f}   | {m['b120_min_med_max'][1]:+6.1f}%  | {vs:22s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"telemetry": telemetry, "results": results}, f, indent=2)

    winners = [r for r in results if r["col"] != "EX0" and r["gate_pass"]]
    verdict = (
        f"UPGRADE APPROVED ({', '.join(w['col'] for w in winners)})"
        if winners
        else "NO FULL 20/20 GATE PASS — REVIEW TRADE-OFFS BEFORE CHANGING TAKER EXECUTION"
    )

    lines = [
        "# Red-Team Part 9: Hybrid 1m-Bar Execution Alpha Report (`EX0`–`EX3`)",
        "",
        f"**Verdict:** **{verdict}**  ",
        f"**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), native 1m closed bars inside `token_scanner_cache_red/` (`{m1_hits}/{m1_hits+m1_misses} = {cov_pct:.1f}%` exact 1m coverage; missing bars fall back conservatively to `EX0` market taker).  ",
        "**Fee Schedule:** Maker-entry RT `25b` REAL / `45b` STRESS / `85b` BRUTAL; Taker-entry RT `40b` REAL / `70b` STRESS / `120b` BRUTAL; `#59 INV8H` untouched (`25b` / `50b` / `120b`).  ",
        "**Mandatory Gates:** Must beat `EX0` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` BRUTAL), keep `STRESS MaxDD <= 12.5%`, and achieve **20/20 seed dominance** on `STRESS`, `Calmar`, and `BRUTAL`.",
        "",
        "## 1. Portfolio Execution Comparison (`seed=123`)",
        "",
        "| Variant | Gate | N | Maker Fill% | Taker FB% | Avg Bps Saved (STR) | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        gp = "BASE" if r["col"] == "EX0" else ("PASS" if r["gate_pass"] else "FAIL")
        lines.append(
            f"| {r['name']} | **{gp}** | {rs['n']} | {r['maker_fill_pct']:.1f}% | {r['taker_fb_pct']:.1f}% | "
            f"{r['avg_bps_saved_str']:+.1f}b | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% |"
        )

    lines += [
        "",
        "## 2. 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Seed Wins vs EX0 (STR / Calm / BRUT) |",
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
        "## 3. Per-Bucket Breakdown (STRESS, `seed=123`)",
        "",
        "| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) | Executed Status Counts |",
        "| :--- | :---: | :---: | :---: | :--- |",
    ]
    for r in results:
        b = r["STRESS"]["buckets"]
        fl, sq, iv = b["FLUSH_L"], b["SQ_BLEED"], b["INV8H"]
        lines.append(
            f"| {r['name']} | {fl['n']} / {fl['wr']:.1f}% / {fl['pf']:.2f} / {fl['avg']:+.2f}% | "
            f"{sq['n']} / {sq['wr']:.1f}% / {sq['pf']:.2f} / {sq['avg']:+.2f}% | "
            f"{iv['n']} / {iv['wr']:.1f}% / {iv['pf']:.2f} / {iv['avg']:+.2f}% | `{r['STRESS']['status_counts']}` |"
        )

    lines += [
        "",
        "## 4. Raw Candidate-Pool Execution Telemetry (`1,450` OOS Candidates)",
        "",
        f"- **1m Bar Coverage:** `{m1_hits}/{m1_hits+m1_misses}` (`{cov_pct:.1f}%`) exact 1m bar matches at `k+1` open (`NO_1M_FALLBACK` defaults conservatively to `EX0` market taker).",
        f"- **`EX1` (3m Post-Only `0.00*ATR`):** `{telemetry['EX1']['status_counts']}` | Avg entry price improvement vs market open: `{telemetry['EX1']['avg_price_imp_bps']:+.1f}` bps.",
        f"- **`EX2` (15m Post-Only `0.15*ATR`):** `{telemetry['EX2']['status_counts']}` | Avg entry price improvement vs market open: `{telemetry['EX2']['avg_price_imp_bps']:+.1f}` bps.",
        f"- **`EX3` (50/50 Split + 15m `0.20*ATR`):** `{telemetry['EX3']['status_counts']}` | Avg entry price improvement vs market open: `{telemetry['EX3']['avg_price_imp_bps']:+.1f}` bps.",
    ]

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
