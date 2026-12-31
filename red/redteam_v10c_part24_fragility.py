#!/usr/bin/env python3
"""
RED-TEAM PART 24: Pre-Shadow Operational & Execution-Fragility Audit on Sealed `v10-C` (`V10C-0`)
  1. Complete 15-Month Calendar Attribution (2025-10 to 2026-12) + 6-Leg Attribution:
       - N, WR%, PF, STRESS Net PnL ($ and %), 100% Real Merged Funding Carry ($ and bps),
         Maker-TP Hit Rate, and Contribution %.
       - Underwater & Operational Cadence: Longest drawdown duration (days + exact peak/trough/recovery dates),
         worst 7-day rolling & ISO calendar-week loss, worst month, green-month ratio, longest losing streak,
         peak & average gross/net exposure.
  2. Real-World Queue-Priority Stress (20% & 35% Random Missed Maker Fills, 20 MC Queue-Miss Seeds):
       - Passive limit legs (INV8H, EUPHORIA_S4, SL48_LIM, FLIPS_INV8H): missed fill = trade skipped (slot stays free).
       - EX1 hybrid legs (FLUSH_L, SQ_BLEED): missed maker fill = falls back to Taker fee & conservative entry price.
       - Maker TPs (TP-Q5 on all legs): missed Maker TP = falls back to Taker exit (forfeits Maker-TP saving).
       - Quantifies exact STRESS and BRUTAL (120b) expectancy decay (Min / Med / Max & % retention vs V10C-0).

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Never starts a live server, never touches port 3040 / 3045. Zero lookahead leakage.
"""

import os
import json
import math
import time
import hashlib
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
ENGINE_JS_PATH = os.path.join(OUT_DIR, "v10UnifiedEngine.js")
OUT_JSON = os.path.join(OUT_DIR, "v10c_part24_fragility_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART24_FRAGILITY_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p16 = SourceFileLoader("p16", os.path.join(OUT_DIR, "redteam_v10_n100_makertp.py")).load_module()
p17 = SourceFileLoader("p17", os.path.join(OUT_DIR, "redteam_v10_funding_carry.py")).load_module()
p19 = SourceFileLoader("p19", os.path.join(OUT_DIR, "redteam_flips_sl_1m_audit.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT

LEG_ORDER = ["FLUSH_L", "SQ_BLEED", "INV8H", "EUPHORIA_S4", "SL48_LIM", "FLIPS_INV8H"]
ALL_OOS_MONTHS = [
    "2025-10", "2025-11", "2025-12",
    "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
    "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
]


def calc_real_funding_pct(fund_cache: dict, sym: str, dir_side: str, entry_ts: int, exit_ts: int) -> float:
    """Exact real merged 1h/4h/8h perpetual funding impact in % (positive = received, negative = paid)."""
    if sym not in fund_cache:
        fts, fpref, _, _ = p17.load_funding_merged(sym)
        fund_cache[sym] = (fts, fpref)
    fts, fpref = fund_cache[sym]
    sign = -1.0 if dir_side == "LONG" else 1.0
    return sign * p1.fsum(fts, fpref, entry_ts, exit_ts) * 100.0


def fmt_date(ts_ms: int) -> str:
    return datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


def compute_underwater_and_weekly(grid: np.ndarray, daily_eq: np.ndarray):
    """Compute longest underwater streak (calendar days) + worst 7-day rolling & ISO weekly loss."""
    n = len(daily_eq)
    peak_val = 1000.0
    peak_idx = -1
    cur_start_idx = None
    cur_trough_val = 1000.0
    cur_trough_idx = -1

    best_uw_days = 0
    best_uw = {
        "days": 0, "peak_date": fmt_date(int(grid[0])),
        "trough_date": fmt_date(int(grid[0])), "recovery_date": fmt_date(int(grid[0])),
        "trough_dd_pct": 0.0, "recovered": True,
    }

    for i in range(n):
        eq_i = float(daily_eq[i])
        if eq_i >= peak_val - 1e-9:
            if cur_start_idx is not None:
                dur = i - cur_start_idx
                if dur > best_uw_days:
                    best_uw_days = dur
                    dd_p = ((peak_val - cur_trough_val) / peak_val) * 100.0
                    best_uw = {
                        "days": int(dur),
                        "peak_date": fmt_date(int(grid[max(0, peak_idx)])),
                        "trough_date": fmt_date(int(grid[cur_trough_idx])),
                        "recovery_date": fmt_date(int(grid[i])),
                        "trough_dd_pct": round(dd_p, 2),
                        "recovered": True,
                    }
                cur_start_idx = None
            peak_val = eq_i
            peak_idx = i
            cur_trough_val = eq_i
            cur_trough_idx = i
        else:
            if cur_start_idx is None:
                cur_start_idx = i
                cur_trough_val = eq_i
                cur_trough_idx = i
            elif eq_i < cur_trough_val:
                cur_trough_val = eq_i
                cur_trough_idx = i

    if cur_start_idx is not None:
        dur = n - cur_start_idx
        if dur > best_uw_days:
            dd_p = ((peak_val - cur_trough_val) / peak_val) * 100.0
            best_uw = {
                "days": int(dur),
                "peak_date": fmt_date(int(grid[max(0, peak_idx)])),
                "trough_date": fmt_date(int(grid[cur_trough_idx])),
                "recovery_date": "UNRECOVERED_END",
                "trough_dd_pct": round(dd_p, 2),
                "recovered": False,
            }

    # Worst 7-day rolling loss
    eq_full = np.concatenate([[1000.0], daily_eq])
    worst_7d = {"pct": 0.0, "usd": 0.0, "start_date": "", "end_date": ""}
    for i in range(7, len(eq_full)):
        e0 = float(eq_full[i - 7])
        e1 = float(eq_full[i])
        ret7 = ((e1 - e0) / e0) * 100.0 if e0 > 0 else 0.0
        if ret7 < worst_7d["pct"]:
            worst_7d = {
                "pct": round(ret7, 2),
                "usd": round(e1 - e0, 2),
                "start_date": fmt_date(int(grid[max(0, i - 8)])),
                "end_date": fmt_date(int(grid[i - 1])),
            }

    # Worst ISO calendar week loss
    week_bounds = {}
    for i in range(n):
        dt = datetime.fromtimestamp(int(grid[i]) / 1000, tz=timezone.utc)
        wk = f"{dt.isocalendar().year}-W{dt.isocalendar().week:02d}"
        if wk not in week_bounds:
            week_bounds[wk] = {"start_eq": float(eq_full[i]), "end_eq": float(daily_eq[i]), "start_date": fmt_date(int(grid[i])), "end_date": fmt_date(int(grid[i]))}
        else:
            week_bounds[wk]["end_eq"] = float(daily_eq[i])
            week_bounds[wk]["end_date"] = fmt_date(int(grid[i]))

    worst_iso_wk = {"week": "", "pct": 0.0, "usd": 0.0, "start_date": "", "end_date": ""}
    for wk, d in week_bounds.items():
        r_wk = ((d["end_eq"] - d["start_eq"]) / d["start_eq"]) * 100.0 if d["start_eq"] > 0 else 0.0
        if r_wk < worst_iso_wk["pct"]:
            worst_iso_wk = {
                "week": wk, "pct": round(r_wk, 2), "usd": round(d["end_eq"] - d["start_eq"], 2),
                "start_date": d["start_date"], "end_date": d["end_date"],
            }

    return best_uw, worst_7d, worst_iso_wk


def run_v10c_fragility(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4_mtp,
    flips_tr,
    sl48_tr,
    regime: str,
    grid: np.ndarray,
    *,
    seed: int = 123,
    queue_miss_prob: float = 0.0,
    queue_seed: int = 200,
    force_taker_tp: bool = False,
    detailed: bool = False,
    fund_cache: dict = None,
):
    """
    Exact sealed `v10-C` (6-leg) simulator with optional Real-World Queue-Priority Stress:
      - `queue_miss_prob` (0.0 / 0.20 / 0.35):
          * Passive limit entries (`INV8H`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`):
              missed fill -> event skipped completely (0 PnL, slot remains free).
          * `EX1` hybrid entries (`FLUSH_L`, `SQ_BLEED`) where `is_maker_t1 == True`:
              missed maker fill -> falls back to Taker fee (`f_taker_pct`) + conservative taker return
              (`min(info["r0_t1"], float(row.ret_stag0) + 0.40)` so missed maker never improves entry).
          * Maker TPs (`is_maker_tp == True` on any leg):
              missed Maker TP (or `force_taker_tp=True`) -> forfeits `MAKER_TP_SAVING_PCT[regime]`.
    """
    rng = np.random.default_rng(seed)
    q_rng = np.random.default_rng(queue_seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[regime]

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()

    events = []
    q_stats = {"passive_missed": 0, "ex1_maker_to_taker": 0, "tp_maker_to_taker": 0}

    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov

        info = getattr(row, "EX1_S5_MTP")
        if info is None or not info["active"]:
            continue

        is_maker_entry = bool(info["is_maker_t1"])
        r0_use = float(info["r0_t1"])
        if is_maker_entry and queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob:
            # EX1 maker limit missed in queue -> falls back to taker
            is_maker_entry = False
            taker_r0 = float(row.ret_stag0) + 0.40
            if np.isfinite(taker_r0):
                r0_use = min(r0_use, taker_r0)
            q_stats["ex1_maker_to_taker"] += 1

        base_fee = f_maker_pct if is_maker_entry else f_taker_pct
        is_mtp = bool(info.get("is_maker_tp", False))
        if is_mtp and (force_taker_tp or (queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob)):
            is_mtp = False
            q_stats["tp_maker_to_taker"] += 1

        tp_credit = mtp_save_pct if is_mtp else 0.0
        net_ret = max(-100.0, r0_use - base_fee + tp_credit)
        eb = max(1, int(info["eb"]))
        ev_ts = int(row.ts)

        events.append({
            "ts": ev_ts, "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT",
            "ym": row.ym, "mult": base_mult, "exit_ts": ev_ts + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
            "is_maker_tp": is_mtp,
        })

    for tr in trades_59:
        if queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob:
            q_stats["passive_missed"] += 1
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "dir": "LONG",
            "ym": tr["ym"], "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H", "is_maker_tp": False,
        })

    for tr in trades_s4_mtp:
        if queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob:
            q_stats["passive_missed"] += 1
            continue
        is_mtp = bool(tr.get("is_maker_tp", False))
        if is_mtp and (force_taker_tp or (queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob)):
            is_mtp = False
            q_stats["tp_maker_to_taker"] += 1
        tp_credit = mtp_save_pct if is_mtp else 0.0
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT",
            "ym": tr["ym"], "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit),
            "bucket": "EUPHORIA_S4", "is_maker_tp": is_mtp,
        })

    for bname, tr_list in [("FLIPS_INV8H", flips_tr), ("SL48_LIM", sl48_tr)]:
        for tr in tr_list:
            if queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob:
                q_stats["passive_missed"] += 1
                continue
            is_mtp = bool(tr.get("is_maker_tp", False))
            if is_mtp and (force_taker_tp or (queue_miss_prob > 0.0 and q_rng.random() < queue_miss_prob)):
                is_mtp = False
                q_stats["tp_maker_to_taker"] += 1
            tp_credit = mtp_save_pct if is_mtp else 0.0
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": bname, "sym": tr["sym"], "side": bname, "dir": "LONG",
                "ym": tr["ym"], "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
                "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit),
                "bucket": bname, "is_maker_tp": is_mtp,
            })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    exec_trades = []
    daily_eq = np.empty(len(grid), dtype=np.float64)
    daily_gross = np.zeros(len(grid), dtype=np.float64)
    daily_net = np.zeros(len(grid), dtype=np.float64)
    daily_open_n = np.zeros(len(grid), dtype=np.int32)
    gi = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                if eq > peak:
                    peak = eq
                max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                exit_ym = datetime.fromtimestamp(p["exit_ts"] / 1000, tz=timezone.utc).strftime("%Y-%m")
                rec = {
                    "sym": p["sym"], "bucket": p["bucket"], "dir": p["dir"],
                    "entry_ts": p["entry_ts"], "exit_ts": p["exit_ts"],
                    "ym": p["ym"], "exit_ym": exit_ym,
                    "notional": p["notional"], "ret": p["ret"], "pnl_usd": pnl,
                    "is_maker_tp": p["is_maker_tp"], "eq_after": eq,
                }
                if detailed and fund_cache is not None:
                    fpct = calc_real_funding_pct(fund_cache, p["sym"], p["dir"], p["entry_ts"], p["exit_ts"])
                    rec["fund_pct"] = fpct
                    rec["fund_usd"] = p["notional"] * (fpct / 100.0)
                exec_trades.append(rec)
            else:
                keep.append(p)
        active = keep

    for ev in events:
        ts = ev["ts"]
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            if eq > 0:
                l_exp = sum(p["notional"] for p in active if p["dir"] == "LONG")
                s_exp = sum(p["notional"] for p in active if p["dir"] == "SHORT")
                daily_gross[gi] = ((l_exp + s_exp) / eq) * 100.0
                daily_net[gi] = ((l_exp - s_exp) / eq) * 100.0
                daily_open_n[gi] = len(active)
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
            "entry_ts": ts, "exit_ts": ev["exit_ts"], "notional": notional,
            "ret": ev["ret"], "ym": ev["ym"], "is_maker_tp": ev["is_maker_tp"],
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
        if eq > 0:
            l_exp = sum(p["notional"] for p in active if p["dir"] == "LONG")
            s_exp = sum(p["notional"] for p in active if p["dir"] == "SHORT")
            daily_gross[gi] = ((l_exp + s_exp) / eq) * 100.0
            daily_net[gi] = ((l_exp - s_exp) / eq) * 100.0
            daily_open_n[gi] = len(active)
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array([t["ret"] for t in exec_trades], dtype=np.float64)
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

    out = {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "end_eq": round(eq, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "q_stats": q_stats,
    }

    if detailed:
        # Longest losing trade streak
        max_l_streak = cur_l_streak = 0
        max_l_usd = cur_l_usd = 0.0
        for t in exec_trades:
            if t["pnl_usd"] <= 0:
                cur_l_streak += 1
                cur_l_usd += t["pnl_usd"]
                if cur_l_streak > max_l_streak:
                    max_l_streak = cur_l_streak
                    max_l_usd = cur_l_usd
            else:
                cur_l_streak = 0
                cur_l_usd = 0.0

        uw, worst_7d, worst_iso_wk = compute_underwater_and_weekly(grid, daily_eq)
        total_pnl_usd = eq - 1000.0

        # 15-Month Calendar Attribution (grouped by trade entry month `ym` matching portfolio attribution,
        # plus calendar equity start/end for exact monthly % return)
        month_eq_end = {}
        for i, ts_g in enumerate(grid):
            ym_g = datetime.fromtimestamp(int(ts_g) / 1000, tz=timezone.utc).strftime("%Y-%m")
            month_eq_end[ym_g] = float(daily_eq[i])

        monthly_rows = []
        prev_eq = 1000.0
        green_months = 0
        for ym in ALL_OOS_MONTHS:
            mtrs = [t for t in exec_trades if t["ym"] == ym]
            m_arr = np.array([t["ret"] for t in mtrs], dtype=np.float64)
            mw, ml = m_arr[m_arr > 0], m_arr[m_arr <= 0]
            m_pf = float(mw.sum() / np.abs(ml.sum())) if len(ml) and np.abs(ml.sum()) > 0 else (99.0 if len(mw) else 0.0)
            m_wr = (100.0 * len(mw) / len(m_arr)) if len(m_arr) else 0.0
            m_pnl = sum(t["pnl_usd"] for t in mtrs)
            m_fund = sum(t.get("fund_usd", 0.0) for t in mtrs)
            end_eq_m = month_eq_end.get(ym, prev_eq + m_pnl)
            m_ret_pct = ((end_eq_m - prev_eq) / prev_eq) * 100.0 if prev_eq > 0 else 0.0
            contrib_pct = (m_pnl / total_pnl_usd) * 100.0 if abs(total_pnl_usd) > 1e-6 else 0.0
            if m_pnl > 0:
                green_months += 1
            monthly_rows.append({
                "ym": ym, "n": len(mtrs), "wr": round(m_wr, 1), "pf": round(m_pf, 2),
                "pnl_usd": round(m_pnl, 1), "m_ret_pct": round(m_ret_pct, 2),
                "fund_usd": round(m_fund, 1), "end_eq": round(end_eq_m, 1),
                "contrib_pct": round(contrib_pct, 1),
            })
            prev_eq = end_eq_m

        # 6-Leg Attribution
        leg_rows = []
        for leg in LEG_ORDER:
            ltrs = [t for t in exec_trades if t["bucket"] == leg]
            l_arr = np.array([t["ret"] for t in ltrs], dtype=np.float64)
            lw, ll = l_arr[l_arr > 0], l_arr[l_arr <= 0]
            l_pf = float(lw.sum() / np.abs(ll.sum())) if len(ll) and np.abs(ll.sum()) > 0 else (99.0 if len(lw) else 0.0)
            l_wr = (100.0 * len(lw) / len(l_arr)) if len(l_arr) else 0.0
            l_pnl = sum(t["pnl_usd"] for t in ltrs)
            l_fund_usd = sum(t.get("fund_usd", 0.0) for t in ltrs)
            l_fund_bps = float(np.mean([t.get("fund_pct", 0.0) * 100.0 for t in ltrs])) if ltrs else 0.0
            l_mtp_n = sum(1 for t in ltrs if t["is_maker_tp"])
            contrib_pct = (l_pnl / total_pnl_usd) * 100.0 if abs(total_pnl_usd) > 1e-6 else 0.0
            leg_rows.append({
                "leg": leg, "dir": ltrs[0]["dir"] if ltrs else "",
                "n": len(ltrs), "wr": round(l_wr, 1), "pf": round(l_pf, 2),
                "avg_ret_pct": round(float(l_arr.mean()), 2) if len(l_arr) else 0.0,
                "pnl_usd": round(l_pnl, 1),
                "fund_usd": round(l_fund_usd, 1), "avg_fund_bps": round(l_fund_bps, 1),
                "mtp_n": l_mtp_n, "mtp_pct": round(100.0 * l_mtp_n / len(ltrs), 1) if ltrs else 0.0,
                "contrib_pct": round(contrib_pct, 1),
            })

        out["monthly"] = monthly_rows
        out["legs"] = leg_rows
        out["cadence"] = {
            "green_months": f"{green_months}/{len(ALL_OOS_MONTHS)}",
            "worst_month": min(monthly_rows, key=lambda x: x["m_ret_pct"]),
            "best_month": max(monthly_rows, key=lambda x: x["m_ret_pct"]),
            "longest_underwater": uw,
            "worst_7d_rolling": worst_7d,
            "worst_iso_week": worst_iso_wk,
            "longest_losing_streak": {"trades": max_l_streak, "pnl_usd": round(max_l_usd, 1)},
            "avg_open_positions": round(float(np.mean(daily_open_n)), 2),
            "max_open_positions": int(np.max(daily_open_n)),
            "avg_gross_pct": round(float(np.mean(daily_gross)), 1),
            "peak_gross_pct": round(float(np.max(daily_gross)), 1),
            "avg_net_pct": round(float(np.mean(daily_net)), 1),
            "peak_net_long_pct": round(float(np.max(daily_net)), 1),
            "peak_net_short_pct": round(float(np.min(daily_net)), 1),
        }

    return out


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 24: PRE-SHADOW OPERATIONAL & EXECUTION-FRAGILITY AUDIT (SEALED v10-C) ===")

    # 1. Reconstruct exact sealed V10C-0 6-leg universe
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

    _, tr_s4_q5_mtp = p16.scan_s4_1m_q5_with_makertp(sym_cache)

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

    p16.enrich_ex1_and_makertp_for_pool(df_c3m2)
    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))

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
    sl48_q5, _ = p19.sim_1m_long_limit_audit(raw_fs["strongLong"], bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0)

    # 2. Exact Baseline Attribution (`STRESS` & `BRUTAL`)
    fund_cache = {}
    base_real = run_v10c_fragility(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, "REAL", grid, seed=123)
    base_str = run_v10c_fragility(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, "STRESS", grid, seed=123, detailed=True, fund_cache=fund_cache)
    base_bru = run_v10c_fragility(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, "BRUTAL", grid, seed=123, detailed=True, fund_cache=fund_cache)

    assert base_str["n"] == 562 and abs(base_str["net_pct"] - 297.7) < 0.2, f"Baseline mismatch: {base_str}"
    print(f"\nVerified Sealed V10C-0 Anchor: N={base_str['n']} | REAL {base_real['net_pct']:+.1f}% | STRESS {base_str['net_pct']:+.1f}% (DD {base_str['max_dd']:.2f}%, Calmar {base_str['calmar']:+.2f}) | BRUTAL {base_bru['net_pct']:+.1f}% (DD {base_bru['max_dd']:.2f}%)")

    print("\n=== 1. COMPLETE 15-MONTH CALENDAR ATTRIBUTION (STRESS, seed=123) ===")
    print(f"{'Month':8s} | {'N':3s} | {'WR%':5s} | {'PF':5s} | {'Net PnL$':9s} | {'Mo Ret%':8s} | {'Fund$':7s} | {'End Eq$':8s} | {'Contrib%'}")
    print("-" * 86)
    for m in base_str["monthly"]:
        print(f"{m['ym']:8s} | {m['n']:3d} | {m['wr']:4.1f}% | {m['pf']:5.2f} | ${m['pnl_usd']:+8.1f} | {m['m_ret_pct']:+7.2f}% | ${m['fund_usd']:+6.1f} | ${m['end_eq']:7.1f} | {m['contrib_pct']:+6.1f}%")

    print("\n=== 2. 6-LEG ATTRIBUTION BREAKDOWN (STRESS, seed=123) ===")
    print(f"{'Leg':14s} | {'Dir':5s} | {'N':3s} | {'WR%':5s} | {'PF':5s} | {'Avg%':6s} | {'Net PnL$':9s} | {'Fund$':7s} | {'AvgF(b)':7s} | {'MTP%':5s} | {'Contrib%'}")
    print("-" * 106)
    for lg in base_str["legs"]:
        print(
            f"{lg['leg']:14s} | {lg['dir']:5s} | {lg['n']:3d} | {lg['wr']:4.1f}% | {lg['pf']:5.2f} | "
            f"{lg['avg_ret_pct']:+5.2f}% | ${lg['pnl_usd']:+8.1f} | ${lg['fund_usd']:+6.1f} | "
            f"{lg['avg_fund_bps']:+6.1f}b | {lg['mtp_pct']:4.1f}% | {lg['contrib_pct']:+6.1f}%"
        )

    c_s, c_b = base_str["cadence"], base_bru["cadence"]
    print("\n=== 3. UNDERWATER & OPERATIONAL CADENCE ===")
    print(f"  STRESS: Green Months={c_s['green_months']} | Longest UW={c_s['longest_underwater']['days']}d "
          f"({c_s['longest_underwater']['peak_date']} -> {c_s['longest_underwater']['trough_date']} -> {c_s['longest_underwater']['recovery_date']}, trough -{c_s['longest_underwater']['trough_dd_pct']:.2f}%)")
    print(f"          Worst 7d={c_s['worst_7d_rolling']['pct']:+.2f}% (${c_s['worst_7d_rolling']['usd']:+.1f}, {c_s['worst_7d_rolling']['start_date']}..{c_s['worst_7d_rolling']['end_date']}) | "
          f"Worst ISO Week={c_s['worst_iso_week']['week']} ({c_s['worst_iso_week']['pct']:+.2f}%) | Max Lose Streak={c_s['longest_losing_streak']['trades']} (${c_s['longest_losing_streak']['pnl_usd']:+.1f})")
    print(f"          Exposure: Avg Open={c_s['avg_open_positions']} (Max {c_s['max_open_positions']}) | Avg Gross={c_s['avg_gross_pct']}% (Peak {c_s['peak_gross_pct']}%) | Net Range=[{c_s['peak_net_short_pct']:+.1f}%, {c_s['peak_net_long_pct']:+.1f}%]")
    print(f"  BRUTAL: Green Months={c_b['green_months']} | Longest UW={c_b['longest_underwater']['days']}d "
          f"({c_b['longest_underwater']['peak_date']} -> {c_b['longest_underwater']['trough_date']} -> {c_b['longest_underwater']['recovery_date']}, trough -{c_b['longest_underwater']['trough_dd_pct']:.2f}%) | "
          f"Worst 7d={c_b['worst_7d_rolling']['pct']:+.2f}%")

    # 3. Queue-Priority Stress (20 MC Queue-Miss Seeds: 200..219)
    q_scenarios = [
        ("Q0: Sealed V10C-0 (0% Queue Miss)",                 0.00, False),
        ("Q20: 20% Random Missed Maker Fills & TPs",          0.20, False),
        ("Q35: 35% Random Missed Maker Fills & TPs",          0.35, False),
        ("Q20-TakerTP: 20% Entry Miss + 100% Taker TP",       0.20, True),
        ("Q35-TakerTP: 35% Entry Miss + 100% Taker TP",       0.35, True),
    ]

    q_results = []
    print("\n=== 4. REAL-WORLD QUEUE-PRIORITY STRESS (20 MC QUEUE-MISS SEEDS, STRESS & BRUTAL 120b) ===")
    print(f"{'Scenario':44s} | {'N_med':5s} | {'STR Med [Min..Max]':24s} | {'Retain':6s} | {'DD Med[Max]':12s} | {'Calm':6s} | {'BRUT Med [Min..Max]':24s} | {'B_Ret':6s} | {'B_DD[Max]'}")
    print("-" * 150)

    for sname, qprob, force_ttp in q_scenarios:
        seeds = [200] if qprob == 0.0 else list(range(200, 220))
        s_nets, s_dds, s_calms, s_shrps, s_ns = [], [], [], [], []
        b_nets, b_dds, b_calms = [], [], []
        pm_list, ex_list, tp_list = [], [], []

        for qsd in seeds:
            rs = run_v10c_fragility(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, "STRESS", grid, seed=123, queue_miss_prob=qprob, queue_seed=qsd, force_taker_tp=force_ttp)
            rb = run_v10c_fragility(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, "BRUTAL", grid, seed=123, queue_miss_prob=qprob, queue_seed=qsd, force_taker_tp=force_ttp)
            s_nets.append(rs["net_pct"]); s_dds.append(rs["max_dd"]); s_calms.append(rs["calmar"]); s_shrps.append(rs["sharpe"]); s_ns.append(rs["n"])
            b_nets.append(rb["net_pct"]); b_dds.append(rb["max_dd"]); b_calms.append(rb["calmar"])
            pm_list.append(rs["q_stats"]["passive_missed"])
            ex_list.append(rs["q_stats"]["ex1_maker_to_taker"])
            tp_list.append(rs["q_stats"]["tp_maker_to_taker"])

        s_med = float(np.median(s_nets))
        b_med = float(np.median(b_nets))
        s_ret_ratio = (s_med / base_str["net_pct"]) * 100.0
        b_ret_ratio = (b_med / base_bru["net_pct"]) * 100.0
        row_q = {
            "name": sname, "queue_miss_prob": qprob, "force_taker_tp": force_ttp, "n_seeds": len(seeds),
            "n_med": int(round(float(np.median(s_ns)))),
            "str_min_med_max": [round(float(np.min(s_nets)), 1), round(s_med, 1), round(float(np.max(s_nets)), 1)],
            "str_retain_pct": round(s_ret_ratio, 1),
            "str_dd_med_max": [round(float(np.median(s_dds)), 2), round(float(np.max(s_dds)), 2)],
            "str_calm_med": round(float(np.median(s_calms)), 2),
            "str_sharpe_med": round(float(np.median(s_shrps)), 2),
            "bru_min_med_max": [round(float(np.min(b_nets)), 1), round(b_med, 1), round(float(np.max(b_nets)), 1)],
            "bru_retain_pct": round(b_ret_ratio, 1),
            "bru_dd_med_max": [round(float(np.median(b_dds)), 2), round(float(np.max(b_dds)), 2)],
            "bru_calm_med": round(float(np.median(b_calms)), 2),
            "avg_missed_passive": round(float(np.mean(pm_list)), 1),
            "avg_ex1_to_taker": round(float(np.mean(ex_list)), 1),
            "avg_tp_to_taker": round(float(np.mean(tp_list)), 1),
            "prob_bru_dd_gt_25": round(100.0 * sum(1 for d in b_dds if d > 25.0) / len(b_dds), 1),
        }
        q_results.append(row_q)
        print(
            f"{sname:44s} | {row_q['n_med']:5d} | "
            f"{row_q['str_min_med_max'][1]:+6.1f}% [{row_q['str_min_med_max'][0]:+5.1f}..{row_q['str_min_med_max'][2]:+5.1f}] | "
            f"{row_q['str_retain_pct']:5.1f}% | {row_q['str_dd_med_max'][0]:5.2f}%[{row_q['str_dd_med_max'][1]:5.2f}] | "
            f"{row_q['str_calm_med']:+6.2f} | "
            f"{row_q['bru_min_med_max'][1]:+6.1f}% [{row_q['bru_min_med_max'][0]:+5.1f}..{row_q['bru_min_med_max'][2]:+5.1f}] | "
            f"{row_q['bru_retain_pct']:5.1f}% | {row_q['bru_dd_med_max'][0]:5.2f}%[{row_q['bru_dd_med_max'][1]:5.2f}]"
        )

    engine_sha256 = sha256_file(ENGINE_JS_PATH) if os.path.exists(ENGINE_JS_PATH) else "MISSING"

    with open(OUT_JSON, "w") as f:
        json.dump({
            "baseline_real": base_real,
            "baseline_stress": base_str,
            "baseline_brutal": base_bru,
            "queue_stress": q_results,
            "engine_sha256": engine_sha256,
        }, f, indent=2)

    # Write Markdown Pre-Shadow Dossier
    md = [
        "# Red-Team Part 24: Pre-Shadow Operational & Execution-Fragility Dossier (`v10-C` / `V10C-0`)",
        "",
        "**Status:** **READY TO FREEZE OFFLINE FOR LIVE SHADOW SLOT `#61` (`LIVE_TRADING: false` HARD-LOCKED)**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`.  ",
        f"**Sealed Anchor (`seed=123`):** `N={base_str['n']}` | `REAL {base_real['net_pct']:+.1f}%` | `STRESS {base_str['net_pct']:+.1f}%` (`MaxDD {base_str['max_dd']:.2f}%`, `Calmar {base_str['calmar']:+.2f}`, `Sharpe {base_str['sharpe']:+.2f}`) | `BRUTAL (120b) {base_bru['net_pct']:+.1f}%` (`MaxDD {base_bru['max_dd']:.2f}%`).  ",
        f"**Engine Artifact SHA-256 (`red/v10UnifiedEngine.js`):** `{engine_sha256}`",
        "",
        "## 1. Complete 15-Month Calendar Attribution (`STRESS`, `seed=123`)",
        "",
        "| Month | N | WR% | PF | STRESS Net PnL ($) | Mo Return% | Real Funding ($) | End Equity ($) | Contrib% |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for m in base_str["monthly"]:
        md.append(
            f"| `{m['ym']}` | {m['n']} | {m['wr']:.1f}% | {m['pf']:.2f} | ${m['pnl_usd']:+.1f} | "
            f"{m['m_ret_pct']:+.2f}% | ${m['fund_usd']:+.1f} | ${m['end_eq']:.1f} | {m['contrib_pct']:+.1f}% |"
        )

    md += [
        "",
        "## 2. 6-Leg Attribution & Real Funding Carry (`STRESS`, `seed=123`)",
        "",
        "| Leg | Dir | N | WR% | PF | Avg Trade% | STRESS Net PnL ($) | Real Funding ($) | Avg Fund (bps) | Maker-TP Hit | Contrib% |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for lg in base_str["legs"]:
        md.append(
            f"| `{lg['leg']}` | {lg['dir']} | {lg['n']} | {lg['wr']:.1f}% | {lg['pf']:.2f} | {lg['avg_ret_pct']:+.2f}% | "
            f"${lg['pnl_usd']:+.1f} | ${lg['fund_usd']:+.1f} | {lg['avg_fund_bps']:+.1f}b | "
            f"{lg['mtp_n']} ({lg['mtp_pct']:.1f}%) | {lg['contrib_pct']:+.1f}% |"
        )

    md += [
        "",
        "## 3. Underwater Streaks, Worst-Week Tail & Exposure Cadence",
        "",
        "| Operational Metric | `STRESS` (`seed=123`) | `BRUTAL (120b)` (`seed=123`) |",
        "| :--- | :--- | :--- |",
        f"| Green Months | **{c_s['green_months']}** | **{c_b['green_months']}** |",
        f"| Best / Worst Month | `{c_s['best_month']['ym']}` ({c_s['best_month']['m_ret_pct']:+.2f}%) / `{c_s['worst_month']['ym']}` ({c_s['worst_month']['m_ret_pct']:+.2f}%) | `{c_b['best_month']['ym']}` ({c_b['best_month']['m_ret_pct']:+.2f}%) / `{c_b['worst_month']['ym']}` ({c_b['worst_month']['m_ret_pct']:+.2f}%) |",
        f"| Longest Underwater Streak | **{c_s['longest_underwater']['days']} days** (`{c_s['longest_underwater']['peak_date']}` -> `{c_s['longest_underwater']['trough_date']}` -> `{c_s['longest_underwater']['recovery_date']}`, trough `-{c_s['longest_underwater']['trough_dd_pct']:.2f}%`) | **{c_b['longest_underwater']['days']} days** (`{c_b['longest_underwater']['peak_date']}` -> `{c_b['longest_underwater']['trough_date']}` -> `{c_b['longest_underwater']['recovery_date']}`, trough `-{c_b['longest_underwater']['trough_dd_pct']:.2f}%`) |",
        f"| Worst 7-Day Rolling Loss | **{c_s['worst_7d_rolling']['pct']:+.2f}%** (${c_s['worst_7d_rolling']['usd']:+.1f}, `{c_s['worst_7d_rolling']['start_date']}`..`{c_s['worst_7d_rolling']['end_date']}`) | **{c_b['worst_7d_rolling']['pct']:+.2f}%** (${c_b['worst_7d_rolling']['usd']:+.1f}, `{c_b['worst_7d_rolling']['start_date']}`..`{c_b['worst_7d_rolling']['end_date']}`) |",
        f"| Worst ISO Calendar Week | `{c_s['worst_iso_week']['week']}` (**{c_s['worst_iso_week']['pct']:+.2f}%**, ${c_s['worst_iso_week']['usd']:+.1f}) | `{c_b['worst_iso_week']['week']}` (**{c_b['worst_iso_week']['pct']:+.2f}%**, ${c_b['worst_iso_week']['usd']:+.1f}) |",
        f"| Longest Losing Trade Streak | **{c_s['longest_losing_streak']['trades']} trades** (${c_s['longest_losing_streak']['pnl_usd']:+.1f}) | **{c_b['longest_losing_streak']['trades']} trades** (${c_b['longest_losing_streak']['pnl_usd']:+.1f}) |",
        f"| Concurrent Positions | Avg `{c_s['avg_open_positions']}` / Max `{c_s['max_open_positions']}` (Cap `10`) | Avg `{c_b['avg_open_positions']}` / Max `{c_b['max_open_positions']}` (Cap `10`) |",
        f"| Gross / Net Exposure | Avg Gross `{c_s['avg_gross_pct']}%` (Peak `{c_s['peak_gross_pct']}%`) / Net `[{c_s['peak_net_short_pct']:+.1f}%, {c_s['peak_net_long_pct']:+.1f}%]` | Avg Gross `{c_b['avg_gross_pct']}%` (Peak `{c_b['peak_gross_pct']}%`) / Net `[{c_b['peak_net_short_pct']:+.1f}%, {c_b['peak_net_long_pct']:+.1f}%]` |",
        "",
        "## 4. Real-World Queue-Priority Stress (`20%` & `35%` Random Missed Maker Fills, 20 MC Seeds)",
        "",
        "- **Passive limit legs (`INV8H`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`):** Queue-missed entry = trade skipped completely (slot remains open for subsequent signals).",
        "- **`EX1` hybrid legs (`FLUSH_L`, `SQ_BLEED`):** Queue-missed maker entry = falls back to Taker fee and conservative taker entry price.",
        "- **Maker TPs (`TP-Q5`):** Queue-missed Maker TP = falls back to Taker exit (forfeiting `+25b` STRESS / `+35b` BRUTAL exit savings).",
        "",
        "| Queue-Stress Scenario (20 MC Seeds) | Med N | STRESS Med [Min .. Max] | % Retained | STRESS DD Med [Max] | Calmar Med | BRUTAL Med [Min .. Max] | % Retained | BRUTAL DD Med [Max] |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for q in q_results:
        md.append(
            f"| {q['name']} | {q['n_med']} | **{q['str_min_med_max'][1]:+.1f}%** [{q['str_min_med_max'][0]:+.1f}% .. {q['str_min_med_max'][2]:+.1f}%] | "
            f"{q['str_retain_pct']:.1f}% | {q['str_dd_med_max'][0]:.2f}% [{q['str_dd_med_max'][1]:.2f}%] | {q['str_calm_med']:+.2f} | "
            f"**{q['bru_min_med_max'][1]:+.1f}%** [{q['bru_min_med_max'][0]:+.1f}% .. {q['bru_min_med_max'][2]:+.1f}%] | "
            f"{q['bru_retain_pct']:.1f}% | {q['bru_dd_med_max'][0]:.2f}% [{q['bru_dd_med_max'][1]:.2f}%] |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
