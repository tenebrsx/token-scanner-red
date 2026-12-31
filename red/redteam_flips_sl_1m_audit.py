#!/usr/bin/env python3
"""
RED-TEAM PART 19: Native 1-Minute Queue-Clearance (>= 5 bps) & `v10-B` Overlap Audit
for `FLIPS_INVERTED_8H_LIM` & `SL_V0_48H_LIM_0.5ATR`

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server, never touches port 3040 / 3045, and keeps sealed
`v10-B` (`V10-Q5-N100-MTP`) untouched as the control anchor.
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
OUT_JSON = os.path.join(OUT_DIR, "flips_sl_1m_audit_results.json")
OUT_MD = os.path.join(OUT_DIR, "FLIPS_SL_1M_AUDIT_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p16 = SourceFileLoader("p16", os.path.join(OUT_DIR, "redteam_v10_n100_makertp.py")).load_module()
p17 = SourceFileLoader("p17", os.path.join(OUT_DIR, "redteam_v10_funding_carry.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


def sim_1m_long_limit_audit(
    cands,
    bars_by_sym: dict,
    fund_merged_by_sym: dict,
    *,
    lim_atr: float = 0.50,
    max_h: int = 8,
    sl_d: float = 0.10,
    tp_d: float = 0.20,
    ttl_min: int = 240,
    entry_q_bps: float = 5.0,
    tp_q_bps: float = 5.0,
    delay_15m: bool = False,
    sl_slip: float = 0.02,
):
    """
    Native 1-minute closed-bar replay for LONG `-lim_atr * ATR` Buy-Limit orders:
      - Active starting minute `t+1` (`start_ts = eTs + 60_000`, or `+ 15m + 60_000` if delay_15m).
      - Entry queue clearance: `low <= lim_px * (1 - entry_q_bps / 10000)`.
      - Exact minute-by-minute SL ordering (`low <= stop_px` checked on and after fill minute).
      - Post-Only Maker TP (`TP-Q5`): `high >= tp_px * (1 + tp_q_bps / 10000)` required for Maker TP credit.
      - Net of 100% real 1h/4h/8h perpetual funding settlements from merged 6-vault funding cache.
    Returns `(trades, diag)`.
    """
    trades = []
    n_total = len(cands)
    n_has_1m = 0
    n_touch_only = 0
    n_filled = 0
    n_same_min_sl = 0
    n_same_hr_sl = 0
    n_tp_q5 = 0
    n_tp_touch_bounceback = 0

    q_entry_mult = 1.0 - (entry_q_bps / 10_000.0)
    q_tp_mult = 1.0 + (tp_q_bps / 10_000.0)

    for c in cands:
        sym = c["sym"]
        bars = bars_by_sym.get(sym, [])
        if not bars:
            continue
        fts_all, fpref_all, _, _ = fund_merged_by_sym[sym]

        base_ts = int(c["eTs"]) + (M15_MS if delay_15m else 0)
        # Anchor price = open of minute t (exact bar at base_ts), limit active starting minute t+1
        ts_arr = [int(b[0]) for b in bars]
        t0_idx = int(np.searchsorted(ts_arr, base_ts, side="left"))
        if t0_idx >= len(bars) or int(bars[t0_idx][0]) > base_ts + 5 * M1_MS:
            continue
        n_has_1m += 1

        ref_px = float(bars[t0_idx][1])
        if not (ref_px > 0):
            continue
        pb = min(0.08, float(c["atrFrac"]) * lim_atr)
        lim_px = ref_px * (1.0 - pb)

        active_start_ts = int(bars[t0_idx][0]) + M1_MS  # strictly minute t+1
        wait_end_ts = active_start_ts + ttl_min * M1_MS

        touched = False
        f_idx = -1
        for i in range(t0_idx + 1, len(bars)):
            bt = int(bars[i][0])
            if bt >= wait_end_ts:
                break
            lo = float(bars[i][3])
            if lo <= lim_px:
                touched = True
            if lo <= lim_px * q_entry_mult:
                f_idx = i
                break

        if f_idx < 0:
            if touched:
                n_touch_only += 1
            continue

        n_filled += 1
        e_ts = int(bars[f_idx][0])
        e_px = lim_px
        stop_px = e_px * (1.0 - sl_d)
        tp_px = e_px * (1.0 + tp_d)
        end_ms = e_ts + max_h * HOUR_MS

        raw_ret_0b = None
        exit_ts = end_ms
        rsn = "TIME"
        is_maker_tp = False
        tp_touched_not_cleared = False
        last_b = bars[f_idx]

        for i in range(f_idx, len(bars)):
            b = bars[i]
            bt = int(b[0])
            if bt >= end_ms:
                break
            last_b = b
            o, h, l = float(b[1]), float(b[2]), float(b[3])

            # Conservative SL-first ordering on and after fill minute
            if l <= stop_px:
                f_acc = -p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
                ref_o = stop_px if i == f_idx else o
                xp = min(stop_px, ref_o) * (1.0 - sl_slip)
                raw_ret_0b = max(-100.0, ((xp - e_px) / e_px) * 100.0 + f_acc)
                exit_ts = bt + M1_MS
                rsn = "SL"
                if i == f_idx:
                    n_same_min_sl += 1
                if (bt - e_ts) < HOUR_MS:
                    n_same_hr_sl += 1
                break

            if h >= tp_px:
                if h >= tp_px * q_tp_mult:
                    f_acc = -p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
                    raw_ret_0b = tp_d * 100.0 + f_acc
                    exit_ts = bt + M1_MS
                    rsn = "TP"
                    is_maker_tp = True
                    n_tp_q5 += 1
                    break
                else:
                    tp_touched_not_cleared = True

        if raw_ret_0b is None:
            bt = int(last_b[0])
            f_end = -p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
            raw_ret_0b = max(-100.0, ((float(last_b[4]) - e_px) / e_px) * 100.0 + f_end)
            exit_ts = bt + M1_MS
            rsn = "TIME"

        if tp_touched_not_cleared and not is_maker_tp:
            n_tp_touch_bounceback += 1

        ym = datetime.fromtimestamp(e_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
        trades.append({
            "sym": sym,
            "sig_ts": int(c["sigTs"]),
            "ts": e_ts,
            "exit_ts": exit_ts,
            "ym": ym,
            "raw_ret_0b": raw_ret_0b,
            "is_maker_tp": is_maker_tp,
            "rsn": rsn,
            "fund_bps": round(-p1.fsum(fts_all, fpref_all, e_ts, exit_ts) * 10_000.0, 2),
        })

    diag = {
        "n_total": n_total,
        "n_has_1m": n_has_1m,
        "n_filled": n_filled,
        "fill_rate_pct": round(100.0 * n_filled / max(1, n_has_1m), 1),
        "n_touch_only_missed_q5": n_touch_only,
        "n_same_min_sl": n_same_min_sl,
        "n_same_hr_sl": n_same_hr_sl,
        "n_tp_q5": n_tp_q5,
        "n_tp_touch_bounceback": n_tp_touch_bounceback,
    }
    return trades, diag


def summarize_standalone(trades, regime="STRESS"):
    if not trades:
        return {"n": 0, "coins": 0, "wr": 0.0, "pf": 0.0, "avg_pct": 0.0, "mean_fund_bps": 0.0, "ex3c_avg": 0.0, "eras": {}}
    fee_pct = FEE_SCHED[regime]["inv59"] / 100.0
    mtp_save = MAKER_TP_SAVING_PCT[regime]
    rets = np.array([
        max(-100.0, tr["raw_ret_0b"] - fee_pct + (mtp_save if tr["is_maker_tp"] else 0.0))
        for tr in trades
    ], dtype=np.float64)
    w, l = rets[rets > 0], rets[rets <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(rets)

    c_sum = {}
    eras = {"Q4_25": [], "H1_26": [], "H2_26": []}
    for tr, r in zip(trades, rets):
        c_sum[tr["sym"]] = c_sum.get(tr["sym"], 0.0) + float(r)
        ym = tr["ym"]
        ek = "Q4_25" if ym <= "2025-12" else ("H1_26" if ym <= "2026-06" else "H2_26")
        eras[ek].append(float(r))
    top3 = {k for k, _ in sorted(c_sum.items(), key=lambda x: x[1], reverse=True)[:3]}
    ex3 = [float(r) for tr, r in zip(trades, rets) if tr["sym"] not in top3]

    return {
        "n": len(trades),
        "coins": len(c_sum),
        "wr": round(wr, 1),
        "pf": round(pf, 2),
        "avg_pct": round(float(rets.mean()), 2),
        "mean_fund_bps": round(float(np.mean([tr["fund_bps"] for tr in trades])), 2),
        "ex3c_avg": round(float(np.mean(ex3)), 2) if ex3 else 0.0,
        "eras": {k: (f"{np.mean(v):+.2f}% ({len(v)})" if v else "n=0") for k, v in eras.items()},
    }


def compute_overlap(src_trades, ref_items, ref_ts_key="ts"):
    """Count exact, <=4h, <=8h, and <=24h same-symbol timestamp overlap."""
    ref_by_sym = {}
    for x in ref_items:
        ref_by_sym.setdefault(x["sym"], []).append(int(x[ref_ts_key]))
    exact = w4 = w8 = w24 = 0
    for tr in src_trades:
        ts_list = ref_by_sym.get(tr["sym"], [])
        if not ts_list:
            continue
        t = int(tr["ts"])
        diffs = [abs(t - rt) for rt in ts_list]
        mn = min(diffs)
        if mn == 0:
            exact += 1
        if mn <= 4 * HOUR_MS:
            w4 += 1
        if mn <= 8 * HOUR_MS:
            w8 += 1
        if mn <= 24 * HOUR_MS:
            w24 += 1
    n = max(1, len(src_trades))
    return {
        "n_src": len(src_trades),
        "exact": exact,
        "within_4h": w4,
        "within_8h": w8,
        "within_24h": w24,
        "pct_within_8h": round(100.0 * w8 / n, 1),
    }


def run_v10b_integrated(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4_mtp,
    extra_legs: list,  # list of (bucket_name, trades_list, mult)
    regime: str,
    grid: np.ndarray,
    delayed: bool = False,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    """Exact sealed `v10-B` (`V10-Q5-N100-MTP`) simulator with optional extra LONG legs under N100 + 150% gross cap."""
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[regime]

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

        info = getattr(row, "EX1_S5_MTP")
        if info is None or not info["active"]:
            continue
        if delayed:
            raw_r = float(row.ret_stag1) + 0.40  # strip 40b base to re-apply regime fee
            if not np.isfinite(raw_r):
                continue
            net_ret = max(-100.0, raw_r - f_taker_pct)
            eb = max(1, int(row.eb_stag1))
        else:
            base_fee = f_maker_pct if info["is_maker_t1"] else f_taker_pct
            tp_credit = mtp_save_pct if info.get("is_maker_tp", False) else 0.0
            net_ret = max(-100.0, info["r0_t1"] - base_fee + tp_credit)
            eb = max(1, int(info["eb"]))

        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT",
            "ym": row.ym, "mult": base_mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "dir": "LONG", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H",
        })

    for tr in trades_s4_mtp:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit),
            "bucket": "EUPHORIA_S4",
        })

    for bname, tr_list, mult in extra_legs:
        for tr in tr_list:
            if drop_months and tr["ym"] in drop_months:
                continue
            if drop_coins and tr["sym"] in drop_coins:
                continue
            tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": bname, "sym": tr["sym"], "side": bname, "dir": "LONG", "ym": tr["ym"],
                "mult": mult, "exit_ts": int(tr["exit_ts"]),
                "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit),
                "bucket": bname,
            })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    exec_rets = []
    m_pnl, c_pnl = {}, {}
    leg_exec = {}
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
                leg_exec.setdefault(p["bucket"], []).append(p["ret"])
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
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)

    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "leg_counts": {k: len(v) for k, v in leg_exec.items()},
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 19: NATIVE 1M QUEUE-CLEARANCE & v10-B OVERLAP AUDIT ===")

    # 1. Load FLIP_SHORT & STRONG_LONG OOS candidates and preload their 1m bars + merged 6-vault funding
    raw_fs = json.load(open(CAND_FLIPS_SL_PATH))
    flips_cands = raw_fs["flipShort"]
    sl_cands = raw_fs["strongLong"]

    yms_fs = {}
    for c in flips_cands + sl_cands:
        tc = int(c["eTs"])
        s = yms_fs.setdefault(c["sym"], set())
        for d_h in (0, 24, 56):
            s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_fs = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_fs.items()}
    fund_fs = {sym: p17.load_funding_merged(sym) for sym in yms_fs}

    # Replay native 1m bars: Touch (0 bps) vs. Strict Q5 (5 bps) + D1 (+15m delay)
    flips_touch, diag_flips_touch = sim_1m_long_limit_audit(
        flips_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=0.0, tp_q_bps=5.0
    )
    flips_q5, diag_flips_q5 = sim_1m_long_limit_audit(
        flips_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0
    )
    flips_q5_d1, _ = sim_1m_long_limit_audit(
        flips_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True
    )

    sl48_touch, diag_sl48_touch = sim_1m_long_limit_audit(
        sl_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=0.0, tp_q_bps=5.0
    )
    sl48_q5, diag_sl48_q5 = sim_1m_long_limit_audit(
        sl_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0
    )
    sl48_q5_d1, _ = sim_1m_long_limit_audit(
        sl_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True
    )

    st_flips_touch = summarize_standalone(flips_touch, "STRESS")
    st_flips_q5_str = summarize_standalone(flips_q5, "STRESS")
    st_flips_q5_real = summarize_standalone(flips_q5, "REAL")
    st_flips_q5_bru = summarize_standalone(flips_q5, "BRUTAL")

    st_sl48_touch = summarize_standalone(sl48_touch, "STRESS")
    st_sl48_q5_str = summarize_standalone(sl48_q5, "STRESS")
    st_sl48_q5_real = summarize_standalone(sl48_q5, "REAL")
    st_sl48_q5_bru = summarize_standalone(sl48_q5, "BRUTAL")

    print("\n=== 1. NATIVE 1-MINUTE QUEUE-CLEARANCE & FILL-BAR SL AUDIT ===")
    for label, d, st_r, st_s, st_b in [
        ("FLIPS_INVERTED_8H_LIM (1M-TOUCH)", diag_flips_touch, summarize_standalone(flips_touch, "REAL"), st_flips_touch, summarize_standalone(flips_touch, "BRUTAL")),
        ("FLIPS_INVERTED_8H_LIM (1M-Q5)",    diag_flips_q5,    st_flips_q5_real, st_flips_q5_str, st_flips_q5_bru),
        ("SL_V0_48H_LIM_0.5ATR  (1M-TOUCH)", diag_sl48_touch,  summarize_standalone(sl48_touch, "REAL"),  st_sl48_touch,  summarize_standalone(sl48_touch, "BRUTAL")),
        ("SL_V0_48H_LIM_0.5ATR  (1M-Q5)",    diag_sl48_q5,     st_sl48_q5_real,  st_sl48_q5_str,  st_sl48_q5_bru),
    ]:
        print(
            f"  {label:34s} | filled={d['n_filled']:2d}/{d['n_has_1m']:3d} ({d['fill_rate_pct']:4.1f}%) | "
            f"missQ5={d['n_touch_only_missed_q5']:2d} | 1mSL={d['n_same_min_sl']} 1hSL={d['n_same_hr_sl']} | "
            f"TPQ5={d['n_tp_q5']} tpBnc={d['n_tp_touch_bounceback']} | "
            f"WR={st_s['wr']:4.1f}% PF={st_s['pf']:4.2f} REAL={st_r['avg_pct']:+.2f}% STR={st_s['avg_pct']:+.2f}% BRU={st_b['avg_pct']:+.2f}% Ex3C={st_s['ex3c_avg']:+.2f}% Fund={st_s['mean_fund_bps']:+.1f}b"
        )
        print(f"    Eras (STRESS): {st_s['eras']}")

    # 2. Reconstruct exact sealed `v10-B` (`V10-Q5-N100-MTP`) control anchor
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
    tr_59_1, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=True)

    # 3. Overlap & Redundancy Audit
    flush_l_items = [{"sym": r.sym, "ts": int(r.ts)} for r in df_c3m2[df_c3m2["side"] == "LONG"].itertuples()]
    overlaps = {
        "FLIPS_vs_INV8H": compute_overlap(flips_q5, tr_59_0),
        "FLIPS_vs_FLUSH_L": compute_overlap(flips_q5, flush_l_items),
        "SL48_vs_INV8H": compute_overlap(sl48_q5, tr_59_0),
        "SL48_vs_FLUSH_L": compute_overlap(sl48_q5, flush_l_items),
        "FLIPS_vs_SL48": compute_overlap(flips_q5, sl48_q5),
    }
    print("\n=== 2. OVERLAP & REDUNDANCY AUDIT AGAINST v10-B LEGS ===")
    for k, v in overlaps.items():
        print(f"  {k:20s} | n={v['n_src']:2d} | exact={v['exact']:2d} | <=4h={v['within_4h']:2d} | <=8h={v['within_8h']:2d} ({v['pct_within_8h']:4.1f}%) | <=24h={v['within_24h']:2d}")

    # 4. Strict 20-Seed Integration Gate Against Sealed `v10-B`
    variants = [
        ("V10B-0: Sealed v10-B Control",       [], []),
        ("V10B+FLIPS (1.0x)",                  [("FLIPS_INV8H", flips_q5, 1.0)], [("FLIPS_INV8H", flips_q5_d1, 1.0)]),
        ("V10B+FLIPS (1.5x)",                  [("FLIPS_INV8H", flips_q5, 1.5)], [("FLIPS_INV8H", flips_q5_d1, 1.5)]),
        ("V10B+SL48  (1.0x)",                  [("SL48_LIM", sl48_q5, 1.0)],     [("SL48_LIM", sl48_q5_d1, 1.0)]),
        ("V10B+BOTH  (1.0x / 1.0x)",           [("FLIPS_INV8H", flips_q5, 1.0), ("SL48_LIM", sl48_q5, 1.0)], [("FLIPS_INV8H", flips_q5_d1, 1.0), ("SL48_LIM", sl48_q5_d1, 1.0)]),
    ]

    results = []
    base_mc_str = base_mc_calm = base_mc_bru = None

    for name, ex0, ex1 in variants:
        rr = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "REAL",   grid, seed=123)
        rs = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, seed=123)
        rb = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "BRUTAL", grid, seed=123)
        rd = run_v10b_integrated(df_c3m2, tr_59_1, tr_s4_q5_mtp, ex1, "BRUTAL", grid, delayed=True, seed=123)
        n1 = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, drop_months=[rs["top_months"][0][0]], seed=123)
        n3 = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, seed=sd)
            b_i = run_v10b_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "BRUTAL", grid, seed=sd)
            mc_str.append(s_i["net_pct"])
            mc_dd.append(s_i["max_dd"])
            mc_calm.append(s_i["calmar"])
            mc_bru.append(b_i["net_pct"])

        if base_mc_str is None:
            base_mc_str, base_mc_calm, base_mc_bru = mc_str, mc_calm, mc_bru
            w_str = w_calm = w_bru = None
            gate_pass = False
        else:
            w_str = sum(1 for a, b in zip(mc_str, base_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, base_mc_calm) if a > b)
            w_bru = sum(1 for a, b in zip(mc_bru, base_mc_bru) if a > b)
            gate_pass = bool(w_calm == 20 and w_str >= 18 and w_bru >= 18 and rd["net_pct"] > 0 and n3["net_pct"] > 0)

        results.append({
            "name": name, "gate_pass": gate_pass,
            "REAL": rr, "STRESS": rs, "BRUTAL": rb, "D1_120b": rd, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_med_max": [round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_med": round(float(np.median(mc_calm)), 2),
                "bru_med": round(float(np.median(mc_bru)), 1),
                "wins_str": w_str, "wins_calm": w_calm, "wins_bru": w_bru,
            },
        })

    print("\n=== 3. PORTFOLIO INTEGRATION TABLE (`seed=123`, N100 + 150% Gross Cap) ===")
    print(f"{'Configuration':30s} | {'Gate':4s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT':7s} | {'D1+120':7s} | {'No1M':7s} | {'No3C':7s}")
    print("-" * 124)
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["name"].startswith("V10B-0") else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:30s} | {gp:4s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n1['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}%")

    print("\n=== 4. 20-SEED MONTE CARLO (`seeds 100..119`) ===")
    print(f"{'Configuration':30s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm':6s} | {'BRUT':7s} | {'Wins vs v10-B (STR/Calm/BRU)':28s}")
    print("-" * 122)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str"] is None else f"{m['wins_str']}/20 | {m['wins_calm']}/20 | {m['wins_bru']}/20"
        print(f"{r['name']:30s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_med_max'][0]:5.2f}% [{m['dd_med_max'][1]:5.2f}] | {m['calm_med']:+6.2f} | {m['bru_med']:+6.1f}% | {vs:28s}")

    with open(OUT_JSON, "w") as f:
        json.dump({
            "standalone_1m": {
                "flips_touch": {"diag": diag_flips_touch, "stress": st_flips_touch},
                "flips_q5": {"diag": diag_flips_q5, "real": st_flips_q5_real, "stress": st_flips_q5_str, "brutal": st_flips_q5_bru},
                "sl48_touch": {"diag": diag_sl48_touch, "stress": st_sl48_touch},
                "sl48_q5": {"diag": diag_sl48_q5, "real": st_sl48_q5_real, "stress": st_sl48_q5_str, "brutal": st_sl48_q5_bru},
            },
            "overlaps": overlaps,
            "results": results,
        }, f, indent=2)

    any_pass = any(r["gate_pass"] for r in results)
    verdict = "UPGRADE APPROVED" if any_pass else "REJECT INTEGRATION — KEEP SEALED `v10-B` (`V10-Q5-N100-MTP`) UNCHANGED"

    md = [
        "# Red-Team Part 19: Native 1-Minute Queue-Clearance & `v10-B` Overlap Audit (`FLIPS_INVERTED_8H_LIM` & `SL_V0_48H_LIM_0.5ATR`)",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native 1-minute closed bars (`240m` TTL, active starting minute `t+1`, `low <= limitPrice * 0.9995`, minute-by-minute SL ordering, `TP-Q5` `>= 5 bps` Maker TP, 100% real `1h/4h/8h` perpetual funding).  ",
        "**Control Anchor (`V10B-0`):** Sealed `v10-B` (`V10-Q5-N100-MTP`: `N=455`, `+255.5%` REAL / `+217.0%` STRESS, `9.83%` MaxDD, `+16.37` Calmar, `+143.4%` BRUTAL).  ",
        "**Strict Gate:** Must achieve **20/20 Calmar wins** and **`>= 18/20` STRESS & BRUTAL return wins** over `v10-B` across 20 random tie-break seeds (`100..119`).",
        "",
        "## 1. Native 1-Minute Queue-Clearance (`>= 5 bps`) & Fill-Bar SL Audit",
        "",
        "| Signal (1m Replay) | Filled / 1m-Cov | Miss Q5 (0-4b) | 1m / 1h SL Whipsaw | TP-Q5 / Bounceback | WR% | PF | REAL | STRESS | BRUTAL | Ex-Top3C | Mean Funding | Eras (STRESS) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
    ]
    for label, d, st_r, st_s, st_b in [
        ("`FLIPS_INVERTED_8H_LIM` (`1M-TOUCH`)", diag_flips_touch, summarize_standalone(flips_touch, "REAL"), st_flips_touch, summarize_standalone(flips_touch, "BRUTAL")),
        ("`FLIPS_INVERTED_8H_LIM` (`1M-Q5`)",    diag_flips_q5,    st_flips_q5_real, st_flips_q5_str, st_flips_q5_bru),
        ("`SL_V0_48H_LIM_0.5ATR` (`1M-TOUCH`)",  diag_sl48_touch,  summarize_standalone(sl48_touch, "REAL"),  st_sl48_touch,  summarize_standalone(sl48_touch, "BRUTAL")),
        ("`SL_V0_48H_LIM_0.5ATR` (`1M-Q5`)",     diag_sl48_q5,     st_sl48_q5_real,  st_sl48_q5_str,  st_sl48_q5_bru),
    ]:
        e_str = f"Q4_25 {st_s['eras']['Q4_25']} / H1_26 {st_s['eras']['H1_26']} / H2_26 {st_s['eras']['H2_26']}"
        md.append(
            f"| {label} | {d['n_filled']}/{d['n_has_1m']} ({d['fill_rate_pct']}%) | {d['n_touch_only_missed_q5']} | "
            f"{d['n_same_min_sl']} / {d['n_same_hr_sl']} | {d['n_tp_q5']} / {d['n_tp_touch_bounceback']} | "
            f"{st_s['wr']}% | {st_s['pf']} | {st_r['avg_pct']:+.2f}% | {st_s['avg_pct']:+.2f}% | {st_b['avg_pct']:+.2f}% | "
            f"{st_s['ex3c_avg']:+.2f}% | {st_s['mean_fund_bps']:+.1f}b | {e_str} |"
        )

    md += [
        "",
        "## 2. Overlap & Redundancy Audit Against `v10-B`'s Existing Legs",
        "",
        "| Pair | Source N | Exact Same Ts | Within <= 4h | Within <= 8h | Within <= 24h |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for k, v in overlaps.items():
        md.append(f"| `{k}` | {v['n_src']} | {v['exact']} | {v['within_4h']} | {v['within_8h']} ({v['pct_within_8h']}%) | {v['within_24h']} |")

    md += [
        "",
        "## 3. `v10-B` Integration Results (`seed=123`, `N100` Net Cap + `150%` Gross Cap)",
        "",
        "| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | D1+120b | Drop Top-1M | Drop Top-3C |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "**BASE**" if r["name"].startswith("V10B-0") else ("**PASS**" if r["gate_pass"] else "**FAIL**")
        md.append(
            f"| {r['name']} | {gp} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | "
            f"{n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% |"
        )

    md += [
        "",
        "## 4. 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs `v10-B` (STR / Calm / BRU) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        m = r["MC20"]
        vs = "**BASE**" if m["wins_str"] is None else f"**{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_bru']}/20**"
        md.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_med_max'][0]:.2f}% [{m['dd_med_max'][1]:.2f}%] | {m['calm_med']:+.2f} | {m['bru_med']:+.1f}% | {vs} |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
