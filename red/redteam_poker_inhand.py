#!/usr/bin/env python3
"""
RED-TEAM PART 8: Phase 2 Poker Play — In-Hand Active Position Management (IH0, IH1, IH2, IH3)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Variants tested across 15 unseen OOS months (2025-10 to 2026-12) & 20 random tie-break seeds:
  - IH0: Frozen `v9-UNIFIED-C3M2` Control Anchor (+174.8% REAL / +135.7% STRESS, 11.95% MaxDD, +8.70 Calmar, +78.8% at 120b)
  - IH1: 50% Pot-Banking Scale-Out at Halfway Target (+12.5% FLUSH_L / +8.0% SQ_BLEED on closed 15m bar),
         moving remaining 50% SL to fee-covered breakeven (entry + 0.5%) while letting it ride to full TP (+25% / +16%).
  - IH2: Turn/River Re-Evaluation — Early Fold on New BTC Breakdown: while holding `FLUSH_L` (`barsHeld >= 4`),
         if BTC prints a fresh `btc4h < -3.5%` breakdown on a closed 15m bar while trade is underwater (< -2.0%),
         immediately fold at bar close instead of waiting for -12% SL.
  - IH3: Scaling Into Trapped Short Squeezes — 2-Tranche `SQ_BLEED`: enter at 60% size (0.90x * pokerMult);
         if price pushes +3.0% against us within 4h while `close[k] > close[k-3]` & `frBps > 0` confirm trapped
         long crowding (before +8% SL), fire remaining 40% tranche (0.60x * pokerMult) at next bar open,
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
OUT_JSON = os.path.join(OUT_DIR, "poker_inhand_results.json")
OUT_MD = os.path.join(OUT_DIR, "POKER_INHAND_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_YM = "2025-10"
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def latest_funding_bps(fts, fpref, ts: int) -> float:
    """Strictly causal most-recent funding rate <= ts (in bps)."""
    if len(fts) == 0:
        return 0.0
    i = int(np.searchsorted(fts, ts, side="right"))
    if i <= 0:
        return 0.0
    return float((fpref[i] - fpref[i - 1]) * 10000.0)


def build_btc4h_map():
    """Strictly causal map of closed 15m bar openTime -> BTC 4h return (%) at that bar close."""
    rows, _ = p1.load_klines_15m_map("BTCUSDT")
    mp = {}
    if not rows:
        return mp
    for i in range(16, len(rows)):
        c_now = rows[i][4]
        c_prev = rows[i - 16][4]
        if c_prev > 0:
            mp[int(rows[i][0])] = ((c_now - c_prev) / c_prev) * 100.0
    return mp


def sim_ih1_pot_bank(rows, fts, fpref, e_idx: int, is_long: bool, sl: float, tp: float, max_h: int, stag_thresh_pct: float = 3.0):
    """
    IH1: Exact causal 15m simulation matching `sim_market_stagnation` (40 bps RT base), adding:
      - When closed-bar unrealized profit >= half_tp (+12.5% FLUSH_L / +8.0% SQ_BLEED),
        bank 50% immediately at bar close and move remaining 50% SL to entry + 0.5% (fee-covered BE).
    """
    n = len(rows)
    if e_idx < 0 or e_idx >= n:
        return None
    e_px = rows[e_idx][1]
    if not (e_px > 0):
        return None
    e_ts = rows[e_idx][0]
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    be_px = e_px * (1.005 if is_long else 0.995)
    half_tp_pct = (tp * 100.0) * 0.5  # +12.5% LONG / +8.0% SHORT
    max_bars = max_h * 4
    half_bars = max_bars // 2

    banked = False
    r_banked = 0.0

    for f in range(max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]

        # 1. Check SL (initial SL before banking, fee-covered BE after banking)
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r_cur = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc - 0.40)
            if banked:
                return 0.5 * r_banked + 0.5 * r_cur, f + 1, "BANK_BE"
            return r_cur, f + 1, "SL"

        # 2. Check full TP
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            r_cur = tp * 100.0 + f_acc - 0.40
            if banked:
                return 0.5 * r_banked + 0.5 * r_cur, f + 1, "BANK_TP"
            return r_cur, f + 1, "TP"

        # 3. Closed-bar pot-banking check (50% scale-out at halfway target -> move SL to entry + 0.5%)
        unr_pct = (((c - e_px) if is_long else (e_px - c)) / e_px) * 100.0
        if not banked and unr_pct >= half_tp_pct:
            f_acc_b = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
            r_banked = max(-100.0, unr_pct + f_acc_b - 0.40)
            banked = True
            stop_px = be_px

        # 4. Causal 50%-max-hold stagnation check
        if (f + 1) == half_bars and unr_pct < stag_thresh_pct:
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
            r_cur = max(-100.0, unr_pct + f_acc - 0.40)
            if banked:
                return 0.5 * r_banked + 0.5 * r_cur, f + 1, "BANK_STAG"
            return r_cur, f + 1, "STAG"

    last_idx = min(n - 1, e_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r_cur = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end - 0.40)
    if banked:
        return 0.5 * r_banked + 0.5 * r_cur, last_idx - e_idx + 1, "BANK_TIME"
    return r_cur, last_idx - e_idx + 1, "TIME"


def sim_ih2_btc_fold(rows, fts, fpref, btc4h_map, e_idx: int, is_long: bool, sl: float, tp: float, max_h: int, stag_thresh_pct: float = 3.0):
    """
    IH2: Exact causal 15m simulation matching `sim_market_stagnation` (40 bps RT base), adding:
      - On `FLUSH_L` only (`is_long == True`), when `barsHeld >= 4` (`f + 1 >= 4`), if closed-bar
        `btc4h < -3.5%` AND `unr_pct < -2.0%`, immediately fold at bar close.
    """
    if not is_long:
        return p6.sim_market_stagnation(rows, fts, fpref, e_idx, False, sl, tp, max_h, stag_thresh_pct)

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
    half_bars = max_bars // 2

    for f in range(max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if l <= stop_px:
            f_acc = -1.0 * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = min(stop_px, o) * 0.996
            r = max(-100.0, ((xp - e_px) / e_px) * 100.0 + f_acc - 0.40)
            return r, f + 1, "SL"
        if h >= tp_px:
            f_acc = -1.0 * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc - 0.40, f + 1, "TP"

        unr_pct = ((c - e_px) / e_px) * 100.0
        # Turn/River re-evaluation: fresh BTC breakdown after entry bar (`barsHeld >= 4`) while underwater
        if (f + 1) >= 4 and unr_pct < -2.0:
            b4 = btc4h_map.get(int(bt))
            if b4 is not None and b4 < -3.5:
                f_acc = -1.0 * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
                r = max(-100.0, unr_pct + f_acc - 0.40)
                return r, f + 1, "FOLD"

        if (f + 1) == half_bars and unr_pct < stag_thresh_pct:
            f_acc = -1.0 * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
            r = max(-100.0, unr_pct + f_acc - 0.40)
            return r, f + 1, "STAG"

    last_idx = min(n - 1, e_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = -1.0 * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r = max(-100.0, ((cl - e_px) / e_px) * 100.0 + f_end - 0.40)
    return r, last_idx - e_idx + 1, "TIME"


def sim_ih3_sq_tranche_info(
    rows, fts, fpref, e_idx: int, sl: float = 0.08, tp: float = 0.16, max_h: int = 24, stag_thresh_pct: float = 3.0, require_pos_fr: bool = True
):
    """
    IH3 / IH3b: Strictly causal 2-tranche `SQ_BLEED` trade pre-computation (60% initial + 40% add-on).
    Checks within first 4h (16 bars), strictly before hitting +8% SL or -16% TP:
      - Closed bar `c >= e1 * 1.03` (+3.0% against short)
      - AND `c > close[idx - 3]`
      - AND (if require_pos_fr) `frBps > 0` (trapped long crowding confirmation)
    If triggered at bar `idx`, tranche 2 fills at next bar open `rows[idx + 1][1]` (zero lookahead).
    Returns dict with `t1_only` outcome and optional `t2` trigger + blended full-40% outcome.
    """
    base = p6.sim_market_stagnation(rows, fts, fpref, e_idx, False, sl, tp, max_h, stag_thresh_pct)
    if base is None:
        return None
    r_base, eb_base, reason_base = base
    n = len(rows)
    e1_px = rows[e_idx][1]
    e1_ts = rows[e_idx][0]
    stop1_px = e1_px * (1.0 + sl)
    tp1_px = e1_px * (1.0 - tp)
    max_bars = max_h * 4
    half_bars = max_bars // 2

    t2_fill_idx = None
    for f in range(min(16, max_bars)):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if h >= stop1_px or l <= tp1_px:
            break
        if idx >= 3 and idx + 1 < n:
            c_prev3 = rows[idx - 3][4]
            fr_ok = (latest_funding_bps(fts, fpref, int(bt)) > 0.0) if require_pos_fr else True
            if c >= e1_px * 1.03 and c > c_prev3 and fr_ok:
                t2_fill_idx = idx + 1
                break

    if t2_fill_idx is None:
        return {
            "r_t1": r_base, "eb_t1": eb_base, "reason_t1": reason_base,
            "has_t2": False, "t2_bar_offset": 0,
            "r_blend": r_base, "eb_blend": eb_base, "reason_blend": reason_base,
            "e1_px": e1_px, "e2_px": None,
        }

    # Simulate from t2_fill_idx onward using blended 60/40 average entry price
    e2_px = rows[t2_fill_idx][1]
    e2_ts = rows[t2_fill_idx][0]
    if not (e2_px > 0):
        return {
            "r_t1": r_base, "eb_t1": eb_base, "reason_t1": reason_base,
            "has_t2": False, "t2_bar_offset": 0,
            "r_blend": r_base, "eb_blend": eb_base, "reason_blend": reason_base,
            "e1_px": e1_px, "e2_px": None,
        }

    # Blended average short entry price (60% at e1_px, 40% at e2_px)
    avg_px = 0.60 * e1_px + 0.40 * e2_px
    stop_b = avg_px * (1.0 + sl)
    tp_b = avg_px * (1.0 - tp)
    f_start = t2_fill_idx - e_idx

    r_blend = None
    eb_blend = max_bars
    reason_blend = "TIME"

    for f in range(f_start, max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if h >= stop_b:
            f1 = p1.fsum(fts, fpref, e1_ts, bt) * 100.0
            f2 = p1.fsum(fts, fpref, e2_ts, bt) * 100.0
            xp = max(stop_b, o) * 1.004
            r1 = max(-100.0, ((e1_px - xp) / e1_px) * 100.0 + f1 - 0.40)
            r2 = max(-100.0, ((e2_px - xp) / e2_px) * 100.0 + f2 - 0.40)
            r_blend = 0.60 * r1 + 0.40 * r2
            eb_blend = f + 1
            reason_blend = "T2_SL"
            break
        if l <= tp_b:
            f1 = p1.fsum(fts, fpref, e1_ts, bt) * 100.0
            f2 = p1.fsum(fts, fpref, e2_ts, bt) * 100.0
            xp = tp_b
            r1 = max(-100.0, ((e1_px - xp) / e1_px) * 100.0 + f1 - 0.40)
            r2 = max(-100.0, ((e2_px - xp) / e2_px) * 100.0 + f2 - 0.40)
            r_blend = 0.60 * r1 + 0.40 * r2
            eb_blend = f + 1
            reason_blend = "T2_TP"
            break
        if (f + 1) == half_bars:
            unr_avg = ((avg_px - c) / avg_px) * 100.0
            if unr_avg < stag_thresh_pct:
                f1 = p1.fsum(fts, fpref, e1_ts, bt + M15_MS) * 100.0
                f2 = p1.fsum(fts, fpref, e2_ts, bt + M15_MS) * 100.0
                r1 = max(-100.0, ((e1_px - c) / e1_px) * 100.0 + f1 - 0.40)
                r2 = max(-100.0, ((e2_px - c) / e2_px) * 100.0 + f2 - 0.40)
                r_blend = 0.60 * r1 + 0.40 * r2
                eb_blend = f + 1
                reason_blend = "T2_STAG"
                break

    if r_blend is None:
        last_idx = min(n - 1, e_idx + max_bars - 1)
        bt, _, _, _, cl, _, _ = rows[last_idx]
        f1 = p1.fsum(fts, fpref, e1_ts, bt + M15_MS) * 100.0
        f2 = p1.fsum(fts, fpref, e2_ts, bt + M15_MS) * 100.0
        r1 = max(-100.0, ((e1_px - cl) / e1_px) * 100.0 + f1 - 0.40)
        r2 = max(-100.0, ((e2_px - cl) / e2_px) * 100.0 + f2 - 0.40)
        r_blend = 0.60 * r1 + 0.40 * r2
        eb_blend = last_idx - e_idx + 1
        reason_blend = "T2_TIME"

    return {
        "r_t1": r_base, "eb_t1": eb_base, "reason_t1": reason_base,
        "has_t2": True, "t2_bar_offset": f_start,
        "r_blend": r_blend, "eb_blend": eb_blend, "reason_blend": reason_blend,
        "e1_px": e1_px, "e2_px": e2_px,
    }


def run_unified_ih3(
    df_pool: pd.DataFrame,
    trades_59,
    fee_58: float,
    fee_59: float,
    delay1: bool,
    grid: np.ndarray,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    col_prefix: str = "ih3",
):
    """
    Exact `v9-UNIFIED-C3M2` portfolio simulator with causal 2-tranche `SQ_BLEED` (`IH3` / `IH3b`)
    strictly enforcing the 150% gross portfolio exposure cap at both tranche-1 and tranche-2 timestamps.
    """
    rng = np.random.default_rng(seed)
    ret_fl_col = "ret_stag1" if delay1 else "ret_stag0"
    eb_fl_col = "eb_stag1" if delay1 else "eb_stag0"
    t1_ret_col = f"{col_prefix}_r_t1_d1" if delay1 else f"{col_prefix}_r_t1"
    t1_eb_col = f"{col_prefix}_eb_t1_d1" if delay1 else f"{col_prefix}_eb_t1"
    has_t2_col = f"{col_prefix}_has_t2_d1" if delay1 else f"{col_prefix}_has_t2"
    t2_off_col = f"{col_prefix}_t2_off_d1" if delay1 else f"{col_prefix}_t2_off"
    bl_ret_col = f"{col_prefix}_r_bl_d1" if delay1 else f"{col_prefix}_r_bl"
    bl_eb_col = f"{col_prefix}_eb_bl_d1" if delay1 else f"{col_prefix}_eb_bl"

    df_s = df_pool[np.isfinite(df_pool[ret_fl_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    fee_delta_58 = (fee_58 - 40.0) / 100.0
    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        if is_l:
            mult = (1.40 if row.is_deep_flush == 1 else 0.85) * ov
            eb = max(1, int(getattr(row, eb_fl_col)))
            events.append({
                "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
                "src": "H2B_F3", "sym": row.sym, "side": "LONG", "ym": row.ym,
                "mult": mult, "exit_ts": int(row.ts) + eb * M15_MS,
                "ret": max(-100.0, float(getattr(row, ret_fl_col)) - fee_delta_58),
                "bucket": "FLUSH_L", "has_t2": False,
            })
        else:
            r_t1 = float(getattr(row, t1_ret_col))
            if not np.isfinite(r_t1):
                continue
            eb_t1 = max(1, int(getattr(row, t1_eb_col)))
            has_t2 = bool(getattr(row, has_t2_col))
            t2_off = int(getattr(row, t2_off_col))
            r_bl = float(getattr(row, bl_ret_col))
            eb_bl = max(1, int(getattr(row, bl_eb_col)))
            full_mult = 1.50 * ov
            events.append({
                "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
                "src": "H2B_F3", "sym": row.sym, "side": "SQ_BLEED", "ym": row.ym,
                "mult": 0.60 * full_mult, "add_mult": 0.40 * full_mult,
                "exit_ts": int(row.ts) + eb_t1 * M15_MS,
                "ret": max(-100.0, r_t1 - fee_delta_58),
                "bucket": "SQ_BLEED",
                "has_t2": has_t2,
                "t2_ts": int(row.ts) + t2_off * M15_MS if has_t2 else 0,
                "ret_bl": max(-100.0, r_bl - fee_delta_58),
                "exit_ts_bl": int(row.ts) + eb_bl * M15_MS,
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
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_59 / 100.0)),
            "bucket": "INV8H", "has_t2": False,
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
    t2_fired = 0
    t2_cap_blocked = 0

    def process_t2_before(ts_now):
        nonlocal max_gross_lev, gross_trims, t2_fired, t2_cap_blocked
        # Fire any pending tranche-2 add-ons whose t2_ts <= ts_now (before position exit)
        pending_t2 = [p for p in active if p.get("t2_pending") and p["t2_ts"] <= ts_now]
        pending_t2.sort(key=lambda x: x["t2_ts"])
        for p in pending_t2:
            p["t2_pending"] = False
            cur_gross = sum(x["notional"] for x in active)
            headroom = max(0.0, 1.50 * eq - cur_gross)
            desired_add = p["desired_add_notional"]
            if headroom <= 10.0:
                t2_cap_blocked += 1
                continue
            actual_add = min(headroom, desired_add)
            if actual_add < desired_add - 1e-6:
                gross_trims += 1
            # Upgrade position to blended 2-tranche outcome
            p["notional"] += actual_add
            p["ret"] = p["ret_bl"]
            p["exit_ts"] = p["exit_ts_bl"]
            t2_fired += 1
            if eq > 0:
                lev = sum(x["notional"] for x in active) / eq
                if lev > max_gross_lev:
                    max_gross_lev = lev

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        process_t2_before(ts_now)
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
            gross_trims += 1
            notional = headroom
        if notional <= 10.0:
            continue

        pos = {
            "sym": ev["sym"], "src": ev["src"], "bucket": ev["bucket"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
            "t2_pending": bool(ev.get("has_t2", False)),
            "t2_ts": ev.get("t2_ts", 0),
            "desired_add_notional": (eq / 10.0) * ev.get("add_mult", 0.0),
            "ret_bl": ev.get("ret_bl", ev["ret"]),
            "exit_ts_bl": ev.get("exit_ts_bl", ev["exit_ts"]),
        }
        active.append(pos)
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
        "t2_fired": t2_fired,
        "t2_cap_blocked": t2_cap_blocked,
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 8: PHASE 2 POKER PLAY — IN-HAND ACTIVE POSITION MANAGEMENT ===")

    # 1. Reconstruct exact locked `v9-UNIFIED-C3M2` (`IH0`) OOS pool & Poker-8 causal overlay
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

    # 2. Enrich `df_c3m2` with exact causal in-hand paths for IH1, IH2, IH3 (0-bar and +1-bar delay)
    t_sim = time.time()
    btc4h_map = build_btc4h_map()
    syms = sorted(df_c3m2["sym"].unique())
    cache = {s: (*p1.load_klines_15m_map(s), *p1.load_funding(s)) for s in syms}
    n = len(df_c3m2)

    ih1_r0, ih1_eb0, ih1_rs0 = np.full(n, np.nan), np.ones(n, dtype=np.int64), np.array(["NA"] * n, dtype=object)
    ih1_r1, ih1_eb1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)

    ih2_r0, ih2_eb0, ih2_rs0 = np.full(n, np.nan), np.ones(n, dtype=np.int64), np.array(["NA"] * n, dtype=object)
    ih2_r1, ih2_eb1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)

    ih3_r_t1, ih3_eb_t1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    ih3_has_t2, ih3_t2_off = np.zeros(n, dtype=bool), np.zeros(n, dtype=np.int64)
    ih3_r_bl, ih3_eb_bl, ih3_rs_bl = np.full(n, np.nan), np.ones(n, dtype=np.int64), np.array(["NA"] * n, dtype=object)
    ih3_r_t1_d1, ih3_eb_t1_d1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    ih3_has_t2_d1, ih3_t2_off_d1 = np.zeros(n, dtype=bool), np.zeros(n, dtype=np.int64)
    ih3_r_bl_d1, ih3_eb_bl_d1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)

    ih3b_r_t1, ih3b_eb_t1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    ih3b_has_t2, ih3b_t2_off = np.zeros(n, dtype=bool), np.zeros(n, dtype=np.int64)
    ih3b_r_bl, ih3b_eb_bl, ih3b_rs_bl = np.full(n, np.nan), np.ones(n, dtype=np.int64), np.array(["NA"] * n, dtype=object)
    ih3b_r_t1_d1, ih3b_eb_t1_d1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    ih3b_has_t2_d1, ih3b_t2_off_d1 = np.zeros(n, dtype=bool), np.zeros(n, dtype=np.int64)
    ih3b_r_bl_d1, ih3b_eb_bl_d1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)

    for i, row in enumerate(df_c3m2.itertuples()):
        rows, idx_map, fts, fpref = cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        is_long = (row.side == "LONG")
        sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)

        # IH1
        o1 = sim_ih1_pot_bank(rows, fts, fpref, k + 1, is_long, sl, tp, max_h, 3.0)
        if o1 is not None:
            ih1_r0[i], ih1_eb0[i], ih1_rs0[i] = o1
        o1d = sim_ih1_pot_bank(rows, fts, fpref, k + 2, is_long, sl, tp, max_h, 3.0)
        if o1d is not None:
            ih1_r1[i], ih1_eb1[i], _ = o1d

        # IH2
        o2 = sim_ih2_btc_fold(rows, fts, fpref, btc4h_map, k + 1, is_long, sl, tp, max_h, 3.0)
        if o2 is not None:
            ih2_r0[i], ih2_eb0[i], ih2_rs0[i] = o2
        o2d = sim_ih2_btc_fold(rows, fts, fpref, btc4h_map, k + 2, is_long, sl, tp, max_h, 3.0)
        if o2d is not None:
            ih2_r1[i], ih2_eb1[i], _ = o2d

        # IH3 (exact spec: frBps > 0) & IH3b (diagnostic: without frBps > 0 since SQUEEZE_TRAP enters on negative funding)
        if not is_long:
            o3 = sim_ih3_sq_tranche_info(rows, fts, fpref, k + 1, sl, tp, max_h, 3.0, require_pos_fr=True)
            if o3 is not None:
                ih3_r_t1[i], ih3_eb_t1[i] = o3["r_t1"], o3["eb_t1"]
                ih3_has_t2[i], ih3_t2_off[i] = o3["has_t2"], o3["t2_bar_offset"]
                ih3_r_bl[i], ih3_eb_bl[i], ih3_rs_bl[i] = o3["r_blend"], o3["eb_blend"], o3["reason_blend"]
            o3d = sim_ih3_sq_tranche_info(rows, fts, fpref, k + 2, sl, tp, max_h, 3.0, require_pos_fr=True)
            if o3d is not None:
                ih3_r_t1_d1[i], ih3_eb_t1_d1[i] = o3d["r_t1"], o3d["eb_t1"]
                ih3_has_t2_d1[i], ih3_t2_off_d1[i] = o3d["has_t2"], o3d["t2_bar_offset"]
                ih3_r_bl_d1[i], ih3_eb_bl_d1[i] = o3d["r_blend"], o3d["eb_blend"]

            o3b = sim_ih3_sq_tranche_info(rows, fts, fpref, k + 1, sl, tp, max_h, 3.0, require_pos_fr=False)
            if o3b is not None:
                ih3b_r_t1[i], ih3b_eb_t1[i] = o3b["r_t1"], o3b["eb_t1"]
                ih3b_has_t2[i], ih3b_t2_off[i] = o3b["has_t2"], o3b["t2_bar_offset"]
                ih3b_r_bl[i], ih3b_eb_bl[i], ih3b_rs_bl[i] = o3b["r_blend"], o3b["eb_blend"], o3b["reason_blend"]
            o3bd = sim_ih3_sq_tranche_info(rows, fts, fpref, k + 2, sl, tp, max_h, 3.0, require_pos_fr=False)
            if o3bd is not None:
                ih3b_r_t1_d1[i], ih3b_eb_t1_d1[i] = o3bd["r_t1"], o3bd["eb_t1"]
                ih3b_has_t2_d1[i], ih3b_t2_off_d1[i] = o3bd["has_t2"], o3bd["t2_bar_offset"]
                ih3b_r_bl_d1[i], ih3b_eb_bl_d1[i] = o3bd["r_blend"], o3bd["eb_blend"]

    df_c3m2["ih1_r0"], df_c3m2["ih1_eb0"], df_c3m2["ih1_rs0"] = ih1_r0, ih1_eb0, ih1_rs0
    df_c3m2["ih1_r1"], df_c3m2["ih1_eb1"] = ih1_r1, ih1_eb1
    df_c3m2["ih2_r0"], df_c3m2["ih2_eb0"], df_c3m2["ih2_rs0"] = ih2_r0, ih2_eb0, ih2_rs0
    df_c3m2["ih2_r1"], df_c3m2["ih2_eb1"] = ih2_r1, ih2_eb1
    df_c3m2["ih3_r_t1"], df_c3m2["ih3_eb_t1"] = ih3_r_t1, ih3_eb_t1
    df_c3m2["ih3_has_t2"], df_c3m2["ih3_t2_off"] = ih3_has_t2, ih3_t2_off
    df_c3m2["ih3_r_bl"], df_c3m2["ih3_eb_bl"], df_c3m2["ih3_rs_bl"] = ih3_r_bl, ih3_eb_bl, ih3_rs_bl
    df_c3m2["ih3_r_t1_d1"], df_c3m2["ih3_eb_t1_d1"] = ih3_r_t1_d1, ih3_eb_t1_d1
    df_c3m2["ih3_has_t2_d1"], df_c3m2["ih3_t2_off_d1"] = ih3_has_t2_d1, ih3_t2_off_d1
    df_c3m2["ih3_r_bl_d1"], df_c3m2["ih3_eb_bl_d1"] = ih3_r_bl_d1, ih3_eb_bl_d1
    df_c3m2["ih3b_r_t1"], df_c3m2["ih3b_eb_t1"] = ih3b_r_t1, ih3b_eb_t1
    df_c3m2["ih3b_has_t2"], df_c3m2["ih3b_t2_off"] = ih3b_has_t2, ih3b_t2_off
    df_c3m2["ih3b_r_bl"], df_c3m2["ih3b_eb_bl"], df_c3m2["ih3b_rs_bl"] = ih3b_r_bl, ih3b_eb_bl, ih3b_rs_bl
    df_c3m2["ih3b_r_t1_d1"], df_c3m2["ih3b_eb_t1_d1"] = ih3b_r_t1_d1, ih3b_eb_t1_d1
    df_c3m2["ih3b_has_t2_d1"], df_c3m2["ih3b_t2_off_d1"] = ih3b_has_t2_d1, ih3b_t2_off_d1
    df_c3m2["ih3b_r_bl_d1"], df_c3m2["ih3b_eb_bl_d1"] = ih3b_r_bl_d1, ih3b_eb_bl_d1
    print(f"Simulated IH1/IH2/IH3/IH3b trade paths across {n} OOS candidates in {time.time()-t_sim:.1f}s")

    # 3. Trade-level autopsy diagnostics
    fl_sub = df_c3m2[df_c3m2["side"] == "LONG"]
    sq_sub = df_c3m2[df_c3m2["side"] == "SQ_BLEED"]

    ih1_banked_fl = fl_sub[fl_sub["ih1_rs0"].str.startswith("BANK_")]
    ih1_banked_sq = sq_sub[sq_sub["ih1_rs0"].str.startswith("BANK_")]
    ih2_folded = fl_sub[fl_sub["ih2_rs0"] == "FOLD"]
    ih3_t2 = sq_sub[sq_sub["ih3_has_t2"]]
    ih3b_t2 = sq_sub[sq_sub["ih3b_has_t2"]]

    autopsy = {
        "IH1_pot_bank": {
            "fl_banked_n": int(len(ih1_banked_fl)),
            "fl_banked_pct": round(100.0 * len(ih1_banked_fl) / max(1, len(fl_sub)), 1),
            "fl_on_banked_base_avg": round(float(ih1_banked_fl["ret_stag0"].mean()), 2) if len(ih1_banked_fl) else 0.0,
            "fl_on_banked_ih1_avg": round(float(ih1_banked_fl["ih1_r0"].mean()), 2) if len(ih1_banked_fl) else 0.0,
            "fl_be_stopped_n": int((ih1_banked_fl["ih1_rs0"] == "BANK_BE").sum()),
            "fl_tp_reached_n": int((ih1_banked_fl["ih1_rs0"] == "BANK_TP").sum()),
            "sq_banked_n": int(len(ih1_banked_sq)),
            "sq_banked_pct": round(100.0 * len(ih1_banked_sq) / max(1, len(sq_sub)), 1),
            "sq_on_banked_base_avg": round(float(ih1_banked_sq["ret_stag0"].mean()), 2) if len(ih1_banked_sq) else 0.0,
            "sq_on_banked_ih1_avg": round(float(ih1_banked_sq["ih1_r0"].mean()), 2) if len(ih1_banked_sq) else 0.0,
            "sq_be_stopped_n": int((ih1_banked_sq["ih1_rs0"] == "BANK_BE").sum()),
            "sq_tp_reached_n": int((ih1_banked_sq["ih1_rs0"] == "BANK_TP").sum()),
        },
        "IH2_btc_fold": {
            "fl_folded_n": int(len(ih2_folded)),
            "fl_folded_pct": round(100.0 * len(ih2_folded) / max(1, len(fl_sub)), 1),
            "on_folded_base_avg": round(float(ih2_folded["ret_stag0"].mean()), 2) if len(ih2_folded) else 0.0,
            "on_folded_ih2_avg": round(float(ih2_folded["ih2_r0"].mean()), 2) if len(ih2_folded) else 0.0,
            "folded_that_would_have_sl": int((ih2_folded["stag_reason0"] == "SL").sum()),
            "folded_that_would_have_tp": int((ih2_folded["stag_reason0"] == "TP").sum()),
        },
        "IH3_sq_tranche2": {
            "sq_total_n": int(len(sq_sub)),
            "sq_t2_triggered_n": int(len(ih3_t2)),
            "sq_t2_triggered_pct": round(100.0 * len(ih3_t2) / max(1, len(sq_sub)), 1),
            "on_t2_base_avg": round(float(ih3_t2["ret_stag0"].mean()), 2) if len(ih3_t2) else 0.0,
            "on_t2_blended_avg": round(float(ih3_t2["ih3_r_bl"].mean()), 2) if len(ih3_t2) else 0.0,
            "t2_reason_counts": ih3_t2["ih3_rs_bl"].value_counts().to_dict(),
        },
        "IH3b_sq_tranche2_no_fr": {
            "sq_total_n": int(len(sq_sub)),
            "sq_t2_triggered_n": int(len(ih3b_t2)),
            "sq_t2_triggered_pct": round(100.0 * len(ih3b_t2) / max(1, len(sq_sub)), 1),
            "on_t2_base_avg": round(float(ih3b_t2["ret_stag0"].mean()), 2) if len(ih3b_t2) else 0.0,
            "on_t2_blended_avg": round(float(ih3b_t2["ih3b_r_bl"].mean()), 2) if len(ih3b_t2) else 0.0,
            "t2_reason_counts": ih3b_t2["ih3b_rs_bl"].value_counts().to_dict(),
        },
    }

    # 4. Run full portfolio evaluation + 20-seed MC (seeds 100..119) for IH0, IH1, IH2, IH3, IH3b
    def eval_variant(name, mode):
        if mode in ("IH3", "IH3b"):
            pref = "ih3" if mode == "IH3" else "ih3b"
            r_real = run_unified_ih3(df_c3m2, tr_59_0, 40.0, 25.0, False, grid, seed=123, col_prefix=pref)
            r_str  = run_unified_ih3(df_c3m2, tr_59_0, 70.0, 50.0, False, grid, seed=123, col_prefix=pref)
            r_120  = run_unified_ih3(df_c3m2, tr_59_0, 120.0, 120.0, False, grid, seed=123, col_prefix=pref)
            r_d120 = run_unified_ih3(df_c3m2, tr_59_1, 120.0, 120.0, True, grid, seed=123, col_prefix=pref)
            r_no1m = run_unified_ih3(df_c3m2, tr_59_0, 70.0, 50.0, False, grid, drop_months=[r_str["top_months"][0][0]], seed=123, col_prefix=pref)
            r_no3c = run_unified_ih3(df_c3m2, tr_59_0, 70.0, 50.0, False, grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123, col_prefix=pref)
            mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
            for sd in range(100, 120):
                rs = run_unified_ih3(df_c3m2, tr_59_0, 70.0, 50.0, False, grid, seed=sd, col_prefix=pref)
                rb = run_unified_ih3(df_c3m2, tr_59_0, 120.0, 120.0, False, grid, seed=sd, col_prefix=pref)
                mc_str.append(rs["net_pct"]); mc_dd.append(rs["max_dd"]); mc_calm.append(rs["calmar"]); mc_120.append(rb["net_pct"])
        else:
            r0, eb0, r1, eb1 = {
                "IH0": ("ret_stag0", "eb_stag0", "ret_stag1", "eb_stag1"),
                "IH1": ("ih1_r0",    "ih1_eb0",  "ih1_r1",    "ih1_eb1"),
                "IH2": ("ih2_r0",    "ih2_eb0",  "ih2_r1",    "ih2_eb1"),
            }[mode]
            kw = dict(use_poker_overlay=True, overlay_sq=True, overlay_mode="normal")
            r_real = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 40.0, 25.0, r0, eb0, grid, seed=123, **kw)
            r_str  = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 70.0, 50.0, r0, eb0, grid, seed=123, **kw)
            r_120  = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 120.0, 120.0, r0, eb0, grid, seed=123, **kw)
            r_d120 = p7.run_unified_v9_meta(df_c3m2, tr_59_1, 120.0, 120.0, r1, eb1, grid, seed=123, **kw)
            r_no1m = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 70.0, 50.0, r0, eb0, grid, drop_months=[r_str["top_months"][0][0]], seed=123, **kw)
            r_no3c = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 70.0, 50.0, r0, eb0, grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123, **kw)
            mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
            for sd in range(100, 120):
                rs = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 70.0, 50.0, r0, eb0, grid, seed=sd, **kw)
                rb = p7.run_unified_v9_meta(df_c3m2, tr_59_0, 120.0, 120.0, r0, eb0, grid, seed=sd, **kw)
                mc_str.append(rs["net_pct"]); mc_dd.append(rs["max_dd"]); mc_calm.append(rs["calmar"]); mc_120.append(rb["net_pct"])
        return r_real, r_str, r_120, r_d120, r_no1m, r_no3c, mc_str, mc_dd, mc_calm, mc_120

    variants = [
        ("IH0: v9-UNIFIED-C3M2 Control",      "IH0"),
        ("IH1: 50% Pot-Banking + BE Ratchet", "IH1"),
        ("IH2: Early Fold on BTC Breakdown",  "IH2"),
        ("IH3: 2-Tranche SQ_BLEED (fr>0)",    "IH3"),
        ("IH3b: 2-Tranche SQ_BLEED (no fr)",  "IH3b"),
    ]

    results = []
    ih0_mc_str = ih0_mc_calm = ih0_mc_120 = None
    ih0_calm_anchor = ih0_120_anchor = ih0_str_anchor = None

    for name, mode in variants:
        r_real, r_str, r_120, r_d120, r_no1m, r_no3c, mc_str, mc_dd, mc_calm, mc_120 = eval_variant(name, mode)
        if ih0_mc_str is None:
            ih0_mc_str, ih0_mc_calm, ih0_mc_120 = mc_str, mc_calm, mc_120
            ih0_str_anchor, ih0_calm_anchor, ih0_120_anchor = r_str["net_pct"], r_str["calmar"], r_120["net_pct"]
            w_str = w_calm = w_120 = None
            gate_pass = False
        else:
            w_str  = sum(1 for a, b in zip(mc_str, ih0_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, ih0_mc_calm) if a > b)
            w_120  = sum(1 for a, b in zip(mc_120, ih0_mc_120) if a > b)
            gate_pass = bool(
                r_str["net_pct"] > ih0_str_anchor
                and r_str["calmar"] > ih0_calm_anchor
                and r_120["net_pct"] > ih0_120_anchor
                and r_d120["net_pct"] > 0.0
                and r_str["max_dd"] <= 12.5
                and w_str == 20
                and w_calm == 20
                and w_120 == 20
            )
        results.append({
            "name": name, "mode": mode, "gate_pass": gate_pass,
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

    # Print console summary
    print("\n=== IN-HAND POSITION MANAGEMENT AUTOPSY (RAW OOS POOL, 40b BASE) ===")
    a1, a2, a3, a3b = autopsy["IH1_pot_bank"], autopsy["IH2_btc_fold"], autopsy["IH3_sq_tranche2"], autopsy["IH3b_sq_tranche2_no_fr"]
    print(f"  IH1 FLUSH_L banked={a1['fl_banked_n']} ({a1['fl_banked_pct']}%): base avg {a1['fl_on_banked_base_avg']:+.2f}% -> IH1 {a1['fl_on_banked_ih1_avg']:+.2f}% (BE stops={a1['fl_be_stopped_n']}, full TP={a1['fl_tp_reached_n']})")
    print(f"  IH1 SQ_BLEED banked={a1['sq_banked_n']} ({a1['sq_banked_pct']}%): base avg {a1['sq_on_banked_base_avg']:+.2f}% -> IH1 {a1['sq_on_banked_ih1_avg']:+.2f}% (BE stops={a1['sq_be_stopped_n']}, full TP={a1['sq_tp_reached_n']})")
    print(f"  IH2 FLUSH_L folded={a2['fl_folded_n']} ({a2['fl_folded_pct']}%): base avg {a2['on_folded_base_avg']:+.2f}% -> IH2 {a2['on_folded_ih2_avg']:+.2f}% (would-be SL={a2['folded_that_would_have_sl']}, would-be TP={a2['folded_that_would_have_tp']})")
    print(f"  IH3 (fr>0) SQ_BLEED T2 triggered={a3['sq_t2_triggered_n']}/{a3['sq_total_n']} ({a3['sq_t2_triggered_pct']}%): base avg {a3['on_t2_base_avg']:+.2f}% -> blended {a3['on_t2_blended_avg']:+.2f}% | reasons={a3['t2_reason_counts']}")
    print(f"  IH3b (no fr) SQ_BLEED T2 triggered={a3b['sq_t2_triggered_n']}/{a3b['sq_total_n']} ({a3b['sq_t2_triggered_pct']}%): base avg {a3b['on_t2_base_avg']:+.2f}% -> blended {a3b['on_t2_blended_avg']:+.2f}% | reasons={a3b['t2_reason_counts']}")

    print("\n=== PHASE 2 POKER IN-HAND PORTFOLIO TABLE (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':36s} | {'Gate':4s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'D1+120':7s} | {'No1M':6s} | {'No3C':6s} | {'Lev':4s}")
    print("-" * 136)
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRU_120b"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["mode"] == "IH0" else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:36s} | {gp:4s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}% | {rs['max_gross_lev_pct']:3.0f}%")

    print("\n=== 20-SEED MONTE CARLO DISTRIBUTION (seeds 100..119) ===")
    print(f"{'Variant':36s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm Med':8s} | {'120b Med':8s} | {'vs IH0 (STR/Calm/120b)':21s}")
    print("-" * 126)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 | {m['wins_calm_seeds']}/20 | {m['wins_120b_seeds']}/20"
        print(f"{r['name']:36s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_min_med_max'][1]:5.2f}% [{m['dd_min_med_max'][2]:5.2f}] | {m['calm_min_med_max'][1]:+6.2f}   | {m['b120_min_med_max'][1]:+6.1f}%  | {vs:21s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"autopsy": autopsy, "results": results}, f, indent=2)

    winners = [r for r in results if r["mode"] != "IH0" and r["gate_pass"]]
    verdict = (
        f"UPGRADE APPROVED ({', '.join(w['mode'] for w in winners)})"
        if winners
        else "REJECT ALL — KEEP LOCKED `v9-UNIFIED-C3M2` UNCHANGED"
    )

    lines = [
        "# Red-Team Part 8: Phase 2 Poker Play — In-Hand Active Position Management Report",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  ",
        "**Control Anchor (`IH0`):** Locked `v9-UNIFIED-C3M2` (`+174.8%` REAL / `+135.7%` STRESS, `11.95%` MaxDD, `+8.70` Calmar, `+78.8%` at `120b`, `390` trades).  ",
        "**Mandatory Gates:** Must beat `IH0` on `STRESS Net% > +135.7%`, `STRESS Calmar > +8.70`, and `120b Net% > +78.8%`, stay profitable on `D1+120b > 0%`, keep `STRESS MaxDD <= 12.5%`, and win **20/20 random seeds** across STRESS Net%, Calmar, and `120b` Net%.",
        "",
        "## 1. Portfolio Performance & Adversarial Stress Comparison (`seed=123`)",
        "",
        "| Variant | Gate | N | REAL (40b) | STRESS (70b) | MaxDD | Calmar | Sharpe | BRUTAL (120b) | D1+120b | Drop Top-1M | Drop Top-3C | Peak Lev |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRU_120b"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["mode"] == "IH0" else ("PASS" if r["gate_pass"] else "FAIL")
        lines.append(
            f"| {r['name']} | **{gp}** | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | "
            f"{n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | {rs['max_gross_lev_pct']:.0f}% |"
        )

    lines += [
        "",
        "## 2. 20-Seed Monte Carlo Tie-Break Stability (`seeds 100..119`)",
        "",
        "| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | 120b Med | Seed Wins vs IH0 (STR / Calm / 120b) |",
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
        "## 3. Trade-Level In-Hand Autopsy (40b Base Pool)",
        "",
        f"- **`IH1` (50% Pot-Banking + Entry+0.5% BE Ratchet):**",
        f"  - `FLUSH_L`: triggered on `{a1['fl_banked_n']}` trades (`{a1['fl_banked_pct']}%`), changing average return on those trades from `{a1['fl_on_banked_base_avg']:+.2f}%` to `{a1['fl_on_banked_ih1_avg']:+.2f}%` (BE-stopped={a1['fl_be_stopped_n']}, reached full TP={a1['fl_tp_reached_n']}).",
        f"  - `SQ_BLEED`: triggered on `{a1['sq_banked_n']}` trades (`{a1['sq_banked_pct']}%`), changing average return on those trades from `{a1['sq_on_banked_base_avg']:+.2f}%` to `{a1['sq_on_banked_ih1_avg']:+.2f}%` (BE-stopped={a1['sq_be_stopped_n']}, reached full TP={a1['sq_tp_reached_n']}).",
        f"- **`IH2` (Turn/River Early Fold on Fresh `btc4h < -3.5%` Breakdown while `< -2.0%` Underwater):**",
        f"  - `FLUSH_L`: folded `{a2['fl_folded_n']}` trades (`{a2['fl_folded_pct']}%`), changing average return on folded trades from `{a2['on_folded_base_avg']:+.2f}%` to `{a2['on_folded_ih2_avg']:+.2f}%` (of folded trades, `{a2['folded_that_would_have_sl']}` would have hit `-12%` SL and `{a2['folded_that_would_have_tp']}` would have recovered to `+25%` TP).",
        f"- **`IH3` (2-Tranche `SQ_BLEED` 60/40 Scaling Into Trapped Squeezes, exact `frBps > 0` gate):**",
        f"  - `SQ_BLEED`: Tranche 2 triggered on `{a3['sq_t2_triggered_n']}/{a3['sq_total_n']}` (`{a3['sq_t2_triggered_pct']}%`) candidates because `SQUEEZE_TRAP` enters exclusively on deeply negative funding (`min -200.0 bps`, `median -36.7 bps`, `max -20.1 bps`), so funding never flips `> 0` within 4 hours. Effectively ran `SQ_BLEED` at 60% size (`0.90x`).",
        f"- **`IH3b` (Diagnostic — 2-Tranche `SQ_BLEED` 60/40 without `frBps > 0` gate):**",
        f"  - `SQ_BLEED`: Tranche 2 triggered on `{a3b['sq_t2_triggered_n']}/{a3b['sq_total_n']}` (`{a3b['sq_t2_triggered_pct']}%`) candidates (changing raw average on triggered trades from `{a3b['on_t2_base_avg']:+.2f}%` to `{a3b['on_t2_blended_avg']:+.2f}%`; outcomes: `{a3b['t2_reason_counts']}`).",
        f"  - Portfolio `seed=123` STRESS: Tranche 2 fired `{results[4]['STRESS'].get('t2_fired', 0)}` times (`{results[4]['STRESS'].get('t2_cap_blocked', 0)}` blocked by 150% gross cap).",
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
