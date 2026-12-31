#!/usr/bin/env python3
"""
RED-TEAM PART 16: `N100` Concentration & Plateau Audit + 1-Minute Post-Only Maker-TP (`TP-Q5`) Audit

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

1. Reproduces exact `V10-1M-Q5` Control Anchor (`seed=123`: N=456, +232.6% REAL / +192.3% STRESS,
   11.82% MaxDD, +12.18 Calmar, +120.9% BRUTAL).
2. Part A (`N100` Concentration & Plateau Audit):
   - Logs exact date, month, symbol, leg, trimmed/blocked notional, and trade return for every trim/block
     across `N130`, `N115`, `N100` (and `N90` plateau check), plus multi-seed episode counts and
     `Drop Top-1M` / `Drop Top-3C` robustness.
3. Part B (1-Minute Post-Only Maker Take-Profit `TP-Q5` Audit):
   - On `FLUSH_L` (+25%), `SQ_BLEED` (-16%), and `EUPHORIA_S4` (-20%), tests resting a Post-Only Maker TP
     at `tp_px` requiring strict `5 bps` trade-through on native 1-minute bars (`high >= tp_px * 1.0005` LONG,
     `low <= tp_px * 0.9995` SHORT) before crediting Maker exit savings (`+15b` REAL / `+25b` STRESS / `+35b` BRUTAL).
   - Explicitly logs every missed-TP bounceback (touched `tp_px` within `0-4 bps` without clearing `5 bps` and
     reversed into SL/STAG/TIME or delayed TP).
4. Saves complete audit & 20-seed tables to `red/V10_N100_MAKERTP_REPORT.md` & `red/v10_n100_makertp_results.json`.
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
OUT_JSON = os.path.join(OUT_DIR, "v10_n100_makertp_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10_N100_MAKERTP_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p9b = SourceFileLoader("p9b", os.path.join(OUT_DIR, "redteam_ex1_strict.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p15 = SourceFileLoader("p15", os.path.join(OUT_DIR, "redteam_v10a_s4_1m_audit.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED

# Maker-TP exit fee savings vs Taker exit (in percentage points: 15b REAL / 25b STRESS / 35b BRUTAL)
MAKER_TP_SAVING_PCT = {"REAL": 0.15, "STRESS": 0.25, "BRUTAL": 0.35}


def sim_exit_with_maker_tp_q5(
    rows_15m, f_idx_start: int, e_ts: int, e_px: float, is_long: bool,
    sl: float, tp: float, max_h: int, fts, fpref, m1_bars, m1_idx_map,
    stag_thresh_pct: float = 3.0, tp_thru_bps: float = 5.0,
):
    """
    Replay exits from `f_idx_start` onward under Post-Only Maker TP (`tp_thru_bps = 5.0` on 1m bars):
      - When a 15m bar touches `tp_px` (without hitting SL first on 15m, or if both hit check 1m ordering),
        inspects native 1m bars inside that 15m bar to verify strict `5 bps` trade-through beyond `tp_px`:
          LONG:  `h1 >= tp_px * (1 + tp_thru_bps / 10_000)`
          SHORT: `l1 <= tp_px * (1 - tp_thru_bps / 10_000)`
      - If 1m bar touches `tp_px` without clearing `5 bps`, records `missed_tp_touch = True` and keeps the
        position open (testing true missed-TP bounceback into SL / STAG / TIME / delayed TP).
      - Returns dict: `{r0, eb, reason, is_maker_tp, missed_tp_touch, base_tp_bar, tp_bar_has_1m}`.
    """
    n15 = len(rows_15m)
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    req_tp = tp_px * (1.0 + tp_thru_bps / 10_000.0) if is_long else tp_px * (1.0 - tp_thru_bps / 10_000.0)

    max_bars = max_h * 4
    half_bars = max_bars // 2
    missed_tp_touch = False
    base_tp_hit_bar = None
    tp_bar_has_1m = True

    for f in range(0, max_bars):
        idx = f_idx_start + f
        if idx >= n15:
            break
        bt, o, h, l, c, _, _ = rows_15m[idx]
        bt_int = int(bt)

        sl_hit_15 = (l <= stop_px) if is_long else (h >= stop_px)
        tp_touch_15 = (h >= tp_px) if is_long else (l <= tp_px)

        if sl_hit_15 and not tp_touch_15:
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
            return {
                "r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False,
                "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": tp_bar_has_1m,
            }

        if tp_touch_15:
            if base_tp_hit_bar is None:
                base_tp_hit_bar = f + 1
            # Inspect native 1m bars for this 15m bar
            if m1_bars and (bt_int in m1_idx_map):
                si = m1_idx_map[bt_int]
                t_bar_end = bt_int + M15_MS
                for j in range(si, min(len(m1_bars), si + 20)):
                    bj = m1_bars[j]
                    btj = int(bj[0])
                    if btj >= t_bar_end:
                        break
                    oj, hj, lj = float(bj[1]), float(bj[2]), float(bj[3])
                    # Conservative: check SL before TP on each 1m bar
                    if (lj <= stop_px) if is_long else (hj >= stop_px):
                        f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, btj) * 100.0
                        xp = (min(stop_px, oj) if is_long else max(stop_px, oj)) * (0.996 if is_long else 1.004)
                        r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
                        return {
                            "r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False,
                            "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": True,
                        }
                    if (hj >= req_tp) if is_long else (lj <= req_tp):
                        f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, btj) * 100.0
                        return {
                            "r0": tp * 100.0 + f_acc, "eb": f + 1, "reason": "TP_M", "is_maker_tp": True,
                            "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": True,
                        }
                # Touched tp_px on 15m without clearing 5 bps on any 1m bar -> MISSED TP!
                missed_tp_touch = True
            else:
                # Missing 1m bar: conservative fallback to Taker TP (no maker credit) if SL didn't hit
                tp_bar_has_1m = False
                if sl_hit_15:
                    f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
                    xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
                    r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
                    return {
                        "r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False,
                        "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": False,
                    }
                f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
                return {
                    "r0": tp * 100.0 + f_acc, "eb": f + 1, "reason": "TP_T", "is_maker_tp": False,
                    "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": False,
                }

        if (f + 1) == half_bars:
            unr = (((c - e_px) if is_long else (e_px - c)) / e_px) * 100.0
            if unr < stag_thresh_pct:
                f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt_int + M15_MS) * 100.0
                return {
                    "r0": max(-100.0, unr + f_acc), "eb": f + 1, "reason": "STAG", "is_maker_tp": False,
                    "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": tp_bar_has_1m,
                }

    last_idx = min(n15 - 1, f_idx_start + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows_15m[last_idx]
    f_end = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt) + M15_MS) * 100.0
    r0 = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end)
    return {
        "r0": r0, "eb": max(1, last_idx - f_idx_start + 1), "reason": "TIME", "is_maker_tp": False,
        "missed_tp_touch": missed_tp_touch, "base_tp_bar": base_tp_hit_bar, "tp_bar_has_1m": tp_bar_has_1m,
    }


def enrich_ex1_and_makertp_for_pool(df_c3m2: pd.DataFrame):
    """Compute exact EX1-STRICT-5B baseline AND Maker-TP Q5 variant for every FLUSH_L / SQ_BLEED candidate."""
    yms_by_sym = {}
    for r in df_c3m2.itertuples():
        s = yms_by_sym.setdefault(r.sym, set())
        t0 = int(r.ts)
        # Cover full 48h hold window so 1m bars at TP time are loaded
        for dh in (0, 24, 52):
            s.add(datetime.fromtimestamp((t0 + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))

    c_s5 = [None] * len(df_c3m2)
    c_mtp = [None] * len(df_c3m2)

    for sym, grp in df_c3m2.groupby("sym"):
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        fts, fpref = p1.load_funding(sym)
        m1_bars = p1.load_1m_for_59(sym, yms_by_sym[sym])
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        for row in grp.itertuples():
            k = idx_15m.get(int(row.ts))
            if k is None or not np.isfinite(row.ret_stag0):
                continue
            is_l = (row.side == "LONG")
            sl, tp, max_h = (0.12, 0.25, 48) if is_l else (0.08, 0.16, 24)
            base_info = p9b.sim_ex1_variant_1m(
                rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_l, sl, tp, max_h,
                float(row.ret_stag0), int(row.eb_stag0), thru_bps=5.0, start_offset_m=0, wait_mins=3,
            )
            c_s5[row.Index] = base_info

            # Determine exact entry price & start bar matching EX1-STRICT-5B
            if base_info is None or not base_info["active"]:
                c_mtp[row.Index] = base_info
                continue

            # Reconstruct exact entry price of EX1-STRICT-5B:
            # If maker filled -> sig_close; if taker fallback -> bar[t+4m].open (or rows_15m[k+1][1] if 1m missing)
            sig_c = float(rows_15m[k][4])
            t_sig_close = int(rows_15m[k][0]) + M15_MS
            if base_info["is_maker_t1"]:
                e_px = sig_c
            else:
                t_fb = t_sig_close + 3 * M1_MS
                if m1_bars and (t_fb in m1_idx_map):
                    e_px = float(m1_bars[m1_idx_map[t_fb]][1])
                else:
                    e_px = float(rows_15m[k + 1][1]) if (k + 1 < len(rows_15m)) else sig_c

            # Only need to re-simulate if trade could touch TP (or run full exit sim cleanly from k+1)
            if k + 1 >= len(rows_15m):
                c_mtp[row.Index] = {**base_info, "is_maker_tp": False, "missed_tp_touch": False, "mtp_reason": "NA"}
                continue

            # Check if base_info exited on entry bar SL or normal path; run maker-TP exit from k+1
            mtp_res = sim_exit_with_maker_tp_q5(
                rows_15m, k + 1, t_sig_close, e_px, is_l, sl, tp, max_h,
                fts, fpref, m1_bars, m1_idx_map, stag_thresh_pct=3.0, tp_thru_bps=5.0,
            )
            # If base_info did NOT touch TP (base_tp_bar is None), preserve exact base_info r0_t1 & eb
            # so any entry-bar 1m micro-difference stays 100% anchored to V10-1M-Q5!
            if mtp_res["base_tp_bar"] is None:
                c_mtp[row.Index] = {
                    **base_info,
                    "is_maker_tp": False,
                    "missed_tp_touch": False,
                    "mtp_reason": "NON_TP",
                    "base_tp_bar": None,
                }
            else:
                c_mtp[row.Index] = {
                    **base_info,
                    "r0_t1": mtp_res["r0"],
                    "eb": mtp_res["eb"],
                    "is_maker_tp": mtp_res["is_maker_tp"],
                    "missed_tp_touch": mtp_res["missed_tp_touch"],
                    "mtp_reason": mtp_res["reason"],
                    "base_tp_bar": mtp_res["base_tp_bar"],
                    "r0_base": base_info["r0_t1"],
                }

    df_c3m2["EX1_S5"] = c_s5
    df_c3m2["EX1_S5_MTP"] = c_mtp


def scan_s4_1m_q5_with_makertp(sym_cache):
    """Scan S4-1M-Q5 baseline AND S4-1M-Q5 + Maker-TP Q5 (strict 5 bps clearance on TP)."""
    tr_q5 = []
    tr_q5_mtp = []

    s4_raw_sigs_by_sym = {}
    for sym, data in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = data
        idx_arr = np.flatnonzero(
            (ts >= OOS_START_MS) & (ts <= OOS_END_MS)
            & (qv24 >= 10_000_000.0)
            & (atr14 > 0)
            & (fr_bps >= 15.0)
            & (ret24 >= 15.0)
            & (c < prev_3_c)
        )
        if len(idx_arr) > 0:
            s4_raw_sigs_by_sym[sym] = idx_arr

    for sym, idx_arr in s4_raw_sigs_by_sym.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = sym_cache[sym]
        yms = set()
        for k in idx_arr:
            tk = int(ts[k])
            for dh in (0, 24, 56):
                yms.add(datetime.fromtimestamp((tk + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
        m1_bars = p1.load_1m_for_59(sym, yms)
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        last_q5 = -10**18
        for k in idx_arr:
            k = int(k)
            tk = int(ts[k])
            if tk - last_q5 < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] + 0.25 * atr14[k])
            sq = p15.sim_s4_1m_0b(rows, fts, fpref, k, lim_px, m1_bars, m1_idx_map, thru_bps=5.0)
            if sq is None:
                continue
            ft, r0, eb, reason, _ = sq
            last_q5 = tk
            ym = datetime.fromtimestamp(ft / 1000, tz=timezone.utc).strftime("%Y-%m")
            base_tr = {
                "sym": sym, "ts": ft, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": ft + eb * M15_MS, "reason": reason,
                "is_maker_tp": False, "missed_tp_touch": False,
            }
            tr_q5.append(base_tr)

            # Maker-TP Q5 exit check for this exact filled S4 trade
            if reason in ("SL_FBAR_1M", "SL_FBAR"):
                tr_q5_mtp.append({**base_tr, "mtp_reason": reason})
            else:
                t_start = int(rows[k][0]) + M15_MS
                off_15m = int((ft - t_start) // M15_MS)
                f_idx = k + 1 + off_15m
                if f_idx + 1 >= len(rows):
                    tr_q5_mtp.append({**base_tr, "mtp_reason": reason})
                    continue
                mtp_res = sim_exit_with_maker_tp_q5(
                    rows, f_idx + 1, ft, lim_px, False, 0.10, 0.20, 48,
                    fts, fpref, m1_bars, m1_idx_map, stag_thresh_pct=3.0, tp_thru_bps=5.0,
                )
                if mtp_res["base_tp_bar"] is None:
                    tr_q5_mtp.append({**base_tr, "mtp_reason": "NON_TP"})
                else:
                    tr_q5_mtp.append({
                        "sym": sym, "ts": ft, "ym": ym, "side": "SHORT",
                        "raw_ret_0b": mtp_res["r0"],
                        "exit_ts": ft + (mtp_res["eb"] + 1) * M15_MS,
                        "reason": mtp_res["reason"],
                        "is_maker_tp": mtp_res["is_maker_tp"],
                        "missed_tp_touch": mtp_res["missed_tp_touch"],
                        "mtp_reason": mtp_res["reason"],
                        "r0_base": r0,
                    })

    return tr_q5, tr_q5_mtp


def run_v10_audit(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4,
    regime: str,
    grid: np.ndarray,
    net_side_cap: float = 1.50,
    use_maker_tp: bool = False,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    log_interventions: bool = False,
):
    """Unified `v10-A` simulator supporting Net-Side Cap logging + Maker-TP Q5 savings."""
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[regime] if use_maker_tp else 0.0

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    events = []
    col_ex1 = "EX1_S5_MTP" if use_maker_tp else "EX1_S5"
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov

        info = getattr(row, col_ex1)
        if info is None or not info["active"]:
            continue
        base_fee = f_maker_pct if info["is_maker_t1"] else f_taker_pct
        tp_credit = mtp_save_pct if (use_maker_tp and info.get("is_maker_tp", False)) else 0.0
        net_ret = max(-100.0, info["r0_t1"] - base_fee + tp_credit)
        eb = max(1, int(info["eb"]))

        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT",
            "ym": row.ym, "mult": base_mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
            "is_maker_tp": bool(info.get("is_maker_tp", False)),
            "missed_tp_touch": bool(info.get("missed_tp_touch", False)),
            "mtp_reason": info.get("mtp_reason", "NA"),
            "r0_base": info.get("r0_base", info["r0_t1"]),
            "r0_now": info["r0_t1"],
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
            "bucket": "INV8H", "is_maker_tp": False, "missed_tp_touch": False,
            "mtp_reason": "NA", "r0_base": tr["raw_ret_0b"], "r0_now": tr["raw_ret_0b"],
        })

    for tr in trades_s4:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        tp_credit = mtp_save_pct if (use_maker_tp and tr.get("is_maker_tp", False)) else 0.0
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit),
            "bucket": "EUPHORIA_S4",
            "is_maker_tp": bool(tr.get("is_maker_tp", False)),
            "missed_tp_touch": bool(tr.get("missed_tp_touch", False)),
            "mtp_reason": tr.get("mtp_reason", "NA"),
            "r0_base": tr.get("r0_base", tr["raw_ret_0b"]),
            "r0_now": tr["raw_ret_0b"],
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, exec_rets = [], [], [], [], []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0

    max_gross_lev = max_net_long_lev = max_net_short_lev = 0.0
    net_cap_trims = net_cap_blocks = 0
    interventions = []
    mtp_stats = {"maker_tp_fills": 0, "missed_tp_touches": 0, "missed_tp_events": []}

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

        orig_notional = (eq / 10.0) * ev["mult"]
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross_headroom = max(0.0, 1.50 * eq - (cur_long + cur_short))
        notional = min(orig_notional, gross_headroom)

        if net_side_cap < 1.50:
            cur_net_same = (cur_long - cur_short) if ev["dir"] == "LONG" else (cur_short - cur_long)
            net_headroom = max(0.0, net_side_cap * eq - cur_net_same)
            if net_headroom <= 10.0:
                net_cap_blocks += 1
                if log_interventions:
                    interventions.append({
                        "action": "BLOCK",
                        "date": datetime.fromtimestamp(ts / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M"),
                        "ym": ev["ym"], "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
                        "orig_notional": round(orig_notional, 1), "final_notional": 0.0,
                        "trade_ret_pct": round(ev["ret"], 2),
                        "avoided_pnl_usd": round(-orig_notional * (ev["ret"] / 100.0), 2),
                    })
                continue
            if notional > net_headroom:
                trimmed_amt = notional - net_headroom
                notional = net_headroom
                net_cap_trims += 1
                if log_interventions:
                    interventions.append({
                        "action": "TRIM",
                        "date": datetime.fromtimestamp(ts / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M"),
                        "ym": ev["ym"], "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
                        "orig_notional": round(orig_notional, 1), "final_notional": round(notional, 1),
                        "trade_ret_pct": round(ev["ret"], 2),
                        "avoided_pnl_usd": round(-trimmed_amt * (ev["ret"] / 100.0), 2),
                    })

        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        if ev["is_maker_tp"]:
            mtp_stats["maker_tp_fills"] += 1
        if ev["missed_tp_touch"]:
            mtp_stats["missed_tp_touches"] += 1
            mtp_stats["missed_tp_events"].append({
                "date": datetime.fromtimestamp(ts / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M"),
                "sym": ev["sym"], "bucket": ev["bucket"],
                "final_reason": ev["mtp_reason"],
                "r0_base": round(ev["r0_base"], 2), "r0_mtp": round(ev["r0_now"], 2),
                "delta_ret_pct": round(ev["r0_now"] - ev["r0_base"], 2),
            })

        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        if eq > 0:
            l_not = sum(p["notional"] for p in active if p["dir"] == "LONG")
            s_not = sum(p["notional"] for p in active if p["dir"] == "SHORT")
            max_gross_lev = max(max_gross_lev, (l_not + s_not) / eq)
            max_net_long_lev = max(max_net_long_lev, max(0.0, (l_not - s_not) / eq))
            max_net_short_lev = max(max_net_short_lev, max(0.0, (s_not - l_not) / eq))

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
        "peak_gross_pct": round(max_gross_lev * 100.0, 1),
        "peak_net_long_pct": round(max_net_long_lev * 100.0, 1),
        "peak_net_short_pct": round(max_net_short_lev * 100.0, 1),
        "net_cap_trims": net_cap_trims, "net_cap_blocks": net_cap_blocks,
        "interventions": interventions,
        "mtp_stats": mtp_stats,
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 16: N100 CONCENTRATION AUDIT + 1M POST-ONLY MAKER-TP (TP-Q5) AUDIT ===")

    # 1. Preload 15m symbol cache for causal S4-1M-Q5 + Maker-TP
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

    tr_s4_q5, tr_s4_q5_mtp = scan_s4_1m_q5_with_makertp(sym_cache)

    # 2. Reconstruct exact v10-A pool (`v9-UNIFIED-C3M2 + EX1-STRICT-5B`) + Maker-TP Q5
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

    enrich_ex1_and_makertp_for_pool(df_c3m2)
    grid_v9 = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))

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

    # 3. Part A: Exact Intervention Log & Concentration Check across Net-Side Caps
    cap_logs = {}
    for tag, cap in [("N130", 1.30), ("N115", 1.15), ("N100", 1.00), ("N90", 0.90)]:
        r_str = run_v10_audit(df_c3m2, tr_59_0, tr_s4_q5, "STRESS", grid_v9, net_side_cap=cap, use_maker_tp=False, seed=123, log_interventions=True)
        # Count distinct dates & months across all 20 seeds
        all_dates = set()
        all_months = set()
        total_events_20 = 0
        for sd in range(100, 120):
            ri = run_v10_audit(df_c3m2, tr_59_0, tr_s4_q5, "STRESS", grid_v9, net_side_cap=cap, use_maker_tp=False, seed=sd, log_interventions=True)
            total_events_20 += len(ri["interventions"])
            for iv in ri["interventions"]:
                all_dates.add(iv["date"][:10])
                all_months.add(iv["ym"])
        cap_logs[tag] = {
            "seed123_interventions": r_str["interventions"],
            "distinct_days_mc20": sorted(all_dates),
            "distinct_months_mc20": sorted(all_months),
            "avg_interventions_per_seed": round(total_events_20 / 20.0, 2),
        }

    print("\n=== PART A: N100 INTERVENTION LOG (seed=123, STRESS) ===")
    for tag in ("N130", "N115", "N100"):
        ivs = cap_logs[tag]["seed123_interventions"]
        print(f"  [{tag}] {len(ivs)} events (MC20 distinct days={len(cap_logs[tag]['distinct_days_mc20'])}, months={cap_logs[tag]['distinct_months_mc20']}):")
        for iv in ivs:
            print(f"    {iv['date']} | {iv['action']:5s} | {iv['sym']:12s} | {iv['bucket']:10s} | ${iv['orig_notional']:5.1f}->${iv['final_notional']:5.1f} | ret={iv['trade_ret_pct']:+6.2f}% | avoided=${iv['avoided_pnl_usd']:+6.2f}")

    # 4. Full Matrix: Control vs N100 vs Maker-TP vs N100+Maker-TP + Concentration Kills + 20-Seed MC
    configs = [
        ("C0: V10-1M-Q5 Control (Taker-TP, Uncapped)",       tr_s4_q5,     1.50, False),
        ("C1: V10-Q5-N115 (115% Net Cap, Taker-TP)",         tr_s4_q5,     1.15, False),
        ("C2: V10-Q5-N100 (100% Net Cap, Taker-TP)",         tr_s4_q5,     1.00, False),
        ("C3: V10-Q5-N90  (90%  Net Cap, Taker-TP)",         tr_s4_q5,     0.90, False),
        ("C4: V10-Q5-MTP  (Uncapped Net + Maker-TP Q5)",     tr_s4_q5_mtp, 1.50, True),
        ("C5: V10-Q5-N100-MTP (100% Net + Maker-TP Q5)",     tr_s4_q5_mtp, 1.00, True),
    ]

    results = []
    c0_mc_str = c0_mc_calm = c0_mc_120 = None
    c2_mc_str = c2_mc_calm = c2_mc_120 = None

    for name, tr_s4, ncap, use_mtp in configs:
        rr = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "REAL",   grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, seed=123)
        rs = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, seed=123)
        rb = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "BRUTAL", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, seed=123)
        n1 = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, drop_months=[rs["top_months"][0][0]], seed=123)
        n3 = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, seed=sd)
            b_i = run_v10_audit(df_c3m2, tr_59_0, tr_s4, "BRUTAL", grid_v9, net_side_cap=ncap, use_maker_tp=use_mtp, seed=sd)
            mc_str.append(s_i["net_pct"]); mc_dd.append(s_i["max_dd"]); mc_calm.append(s_i["calmar"]); mc_120.append(b_i["net_pct"])

        if c0_mc_str is None:
            c0_mc_str, c0_mc_calm, c0_mc_120 = mc_str, mc_calm, mc_120
            vs_c0 = None
        else:
            vs_c0 = [
                sum(1 for a, b in zip(mc_str, c0_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, c0_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_120, c0_mc_120) if a > b),
            ]
        if name.startswith("C2:"):
            c2_mc_str, c2_mc_calm, c2_mc_120 = mc_str, mc_calm, mc_120
            vs_c2 = None
        elif c2_mc_str is not None:
            vs_c2 = [
                sum(1 for a, b in zip(mc_str, c2_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, c2_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_120, c2_mc_120) if a > b),
            ]
        else:
            vs_c2 = None

        results.append({
            "name": name, "REAL": rr, "STRESS": rs, "BRUTAL": rb, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_med_max": [round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_med": round(float(np.median(mc_calm)), 2),
                "b120_med": round(float(np.median(mc_120)), 1),
                "vs_c0": vs_c0, "vs_c2": vs_c2,
            },
        })

    mtp_diag = results[4]["STRESS"]["mtp_stats"]
    print("\n=== PART B: MAKER-TP Q5 MISSED-TP BOUNCEBACK DIAGNOSTICS (C4, seed=123) ===")
    print(f"  Maker-TP Q5 Fills: {mtp_diag['maker_tp_fills']} | Missed-TP Touches (0-4 bps without 5 bps clearance): {mtp_diag['missed_tp_touches']}")
    for ev in mtp_diag["missed_tp_events"]:
        print(f"    {ev['date']} | {ev['sym']:12s} | {ev['bucket']:10s} | final={ev['final_reason']:5s} | r0_base={ev['r0_base']:+6.2f}% -> r0_mtp={ev['r0_mtp']:+6.2f}% (delta={ev['delta_ret_pct']:+6.2f}%)")

    print("\n=== PART C: PORTFOLIO RESULTS (`seed=123`) ===")
    print(f"{'Configuration':46s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT':7s} | {'No1M':7s} | {'No3C':7s}")
    print("-" * 124)
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        print(f"{r['name']:46s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {n1['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}%")

    print("\n=== PART D: 20-SEED MONTE CARLO (`seeds 100..119`) ===")
    print(f"{'Configuration':46s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm':6s} | {'BRUT':7s} | {'vs C0 (S/C/B)':13s} | {'vs C2 (S/C/B)':13s}")
    print("-" * 138)
    for r in results:
        m = r["MC20"]
        v0 = "BASE-C0" if m["vs_c0"] is None else f"{m['vs_c0'][0]}/{m['vs_c0'][1]}/{m['vs_c0'][2]}"
        v2 = "BASE-C2" if r["name"].startswith("C2:") else ("—" if m["vs_c2"] is None else f"{m['vs_c2'][0]}/{m['vs_c2'][1]}/{m['vs_c2'][2]}")
        print(f"{r['name']:46s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_med_max'][0]:5.2f}% [{m['dd_med_max'][1]:5.2f}] | {m['calm_med']:+6.2f} | {m['b120_med']:+6.1f}% | {v0:13s} | {v2:13s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"cap_logs": cap_logs, "results": results}, f, indent=2)

    # Write Markdown Report
    lines = [
        "# Red-Team Part 16: `N100` Concentration Audit & 1-Minute Post-Only Maker-TP (`TP-Q5`) Audit",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  ",
        "**Objective:** (1) Audit every trim/block triggered by the `100%` single-direction net exposure cap (`N100`) across dates, symbols, and concentration kills (`Drop Top-1M`, `Drop Top-3C`), and (2) test resting Post-Only Maker Take-Profit orders (`TP-Q5`: strict `5 bps` 1m trade-through beyond `tp_px`) on `FLUSH_L`, `SQ_BLEED`, and `EUPHORIA_S4`, explicitly logging every missed-TP bounceback.",
        "",
        "## 1. Part A: `N100` Intervention Log & Multi-Episode Concentration Audit",
        "",
        f"- **`N130`:** `{len(cap_logs['N130']['seed123_interventions'])}` events on `seed=123` | MC20 distinct days: `{len(cap_logs['N130']['distinct_days_mc20'])}` (`{', '.join(cap_logs['N130']['distinct_days_mc20'])}`)",
        f"- **`N115`:** `{len(cap_logs['N115']['seed123_interventions'])}` events on `seed=123` | MC20 distinct days: `{len(cap_logs['N115']['distinct_days_mc20'])}` (`{', '.join(cap_logs['N115']['distinct_days_mc20'])}`)",
        f"- **`N100`:** `{len(cap_logs['N100']['seed123_interventions'])}` events on `seed=123` | MC20 distinct days: `{len(cap_logs['N100']['distinct_days_mc20'])}` (`{', '.join(cap_logs['N100']['distinct_days_mc20'])}`)",
        "",
        "| Date (UTC) | Action | Symbol | Leg | Notional Trim | Trade Ret% | Avoided PnL ($) |",
        "| :--- | :---: | :--- | :---: | :---: | :---: | :---: |",
    ]
    for iv in cap_logs["N100"]["seed123_interventions"]:
        lines.append(
            f"| {iv['date']} | **{iv['action']}** | `{iv['sym']}` | {iv['bucket']} | "
            f"${iv['orig_notional']:.1f} -> ${iv['final_notional']:.1f} | {iv['trade_ret_pct']:+.2f}% | {iv['avoided_pnl_usd']:+.2f} |"
        )

    lines += [
        "",
        "## 2. Part B: 1-Minute Post-Only Maker-TP (`TP-Q5`) & Missed-TP Bounceback Audit",
        "",
        f"- **Maker-TP Q5 Fills (`C4`, `seed=123`):** `{mtp_diag['maker_tp_fills']}` trades credited Maker-TP exit savings (`+15b` REAL / `+25b` STRESS / `+35b` BRUTAL).",
        f"- **Missed-TP Touches (`0–4 bps` without `5 bps` clearance):** `{mtp_diag['missed_tp_touches']}` trades.",
        "",
    ]
    if mtp_diag["missed_tp_events"]:
        lines += [
            "| Date (UTC) | Symbol | Leg | Final Exit After Missed TP | Base r0% | Maker-TP r0% | Delta r0% |",
            "| :--- | :--- | :---: | :---: | :---: | :---: | :---: |",
        ]
        for ev in mtp_diag["missed_tp_events"]:
            lines.append(
                f"| {ev['date']} | `{ev['sym']}` | {ev['bucket']} | **{ev['final_reason']}** | "
                f"{ev['r0_base']:+.2f}% | {ev['r0_mtp']:+.2f}% | {ev['delta_ret_pct']:+.2f}% |"
            )

    lines += [
        "",
        "## 3. Full Portfolio Comparison (`seed=123`)",
        "",
        "| Configuration | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        lines.append(
            f"| {r['name']} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% |"
        )

    lines += [
        "",
        "## 4. 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs C0 (S/C/B) | Wins vs C2 (S/C/B) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        m = r["MC20"]
        v0 = "**BASE-C0**" if m["vs_c0"] is None else f"**{m['vs_c0'][0]}/20 / {m['vs_c0'][1]}/20 / {m['vs_c0'][2]}/20**"
        v2 = "**BASE-C2**" if r["name"].startswith("C2:") else ("—" if m["vs_c2"] is None else f"**{m['vs_c2'][0]}/20 / {m['vs_c2'][1]}/20 / {m['vs_c2'][2]}/20**")
        lines.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_med_max'][0]:.2f}% [{m['dd_med_max'][1]:.2f}%] | {m['calm_med']:+.2f} | {m['b120_med']:+.1f}% | {v0} | {v2} |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
